import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type Project,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as ConfigProvider from "effect/ConfigProvider";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BotCalls from "./BotCalls.ts";

const botId = ProjectId.make("wren");
const threadId = ThreadId.make("wren-main");
const runId = RunId.make("run-1");
const followUpRunId = RunId.make("run-2");
const replies: Record<string, string> = {
  [runId]: "Booked for 3pm Tuesday. I asked a helper to find a parking spot too.",
  [followUpRunId]: "Parking is at the Kálvin tér garage.",
};

/** OpenAI's side of the sideband socket: what the server sent, and a way to send it events. */
class FakeLiveSocket extends EventTarget {
  readyState = 0;
  readonly url: string;
  readonly sent: Queue.Queue<Record<string, unknown>>;
  constructor(url: string, sent: Queue.Queue<Record<string, unknown>>) {
    super();
    this.url = url;
    this.sent = sent;
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    });
  }
  send(data: string) {
    const event = JSON.parse(data) as Record<string, unknown>;
    Queue.offerUnsafe(this.sent, event);
    if (event.type === "session.close") {
      queueMicrotask(() => {
        this.emit({ type: "session.closed", reason: "close_requested" });
        this.close();
      });
    }
  }
  emit(event: Record<string, unknown>) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
  }
  close() {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code: 1000 }));
  }
}

const helperThreadId = ThreadId.make("wren-helper");

const harness = Effect.fn(function* (
  openaiApiKey: string,
  options: { readonly activeRunId?: RunId } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.makeTempDirectoryScoped();
  yield* fs.writeFileString(`${home}/PERSONA.md`, "Wren: dry humour, keeps it short.");
  const sent = yield* Queue.unbounded<Record<string, unknown>>();
  const socket = yield* Deferred.make<FakeLiveSocket>();
  const messages = yield* Queue.unbounded<ThreadManagementService.ThreadManagementSendInput>();
  const runSettled = yield* Deferred.make<OrchestrationV2Run>();
  // The thread's delegated work, which can outlast the run a call request started.
  const delegatedWorkSettled = yield* Deferred.make<OrchestrationV2Run>();
  const sessions: Array<Record<string, unknown>> = [];
  // Work items the bot's thread and its helper's thread stream to the call.
  const mainItems = yield* Queue.unbounded<OrchestrationV2TurnItem>();
  const helperItems = yield* Queue.unbounded<OrchestrationV2TurnItem>();

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const bytes = (request.body as { readonly body?: Uint8Array }).body;
      const body = JSON.parse(new TextDecoder().decode(bytes)) as {
        session: Record<string, unknown>;
        transport: { sdp: string };
      };
      sessions.push(body.session);
      return HttpClientResponse.fromWeb(
        request,
        Response.json(
          {
            session: { id: "live_1" },
            transport: { type: "webrtc", sdp: `answer-for:${body.transport.sdp}` },
          },
          { status: 201 },
        ),
      );
    }),
  );
  const bot = {
    id: botId,
    title: "Wren",
    workspaceRoot: home,
    mainThreadId: threadId,
    callSettings: { voice: "stone", language: "Hungarian" },
  } as Project;
  const run = (status: OrchestrationV2Run["status"]) =>
    ({ id: runId, status }) as OrchestrationV2Run;

  const layer = BotCalls.layer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    Layer.provide(
      Layer.succeed(Socket.WebSocketConstructor, (url) => {
        const fake = new FakeLiveSocket(url, sent);
        Deferred.doneUnsafe(socket, Effect.succeed(fake));
        return fake as unknown as globalThis.WebSocket;
      }),
    ),
    Layer.provide(
      Layer.mock(ProjectService.ProjectService)({
        getById: (id) => Effect.succeed(id === botId ? Option.some(bot) : Option.none()),
      }),
    ),
    Layer.provide(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: () =>
          Effect.succeed({
            projectId: botId,
            deletedAt: null,
            activeRunId: options.activeRunId ?? null,
          } as never),
        getThreadEventSequence: () => Effect.succeed(0),
        streamStoredEventsFrom: (input) =>
          Stream.fromQueue(input?.threadId === helperThreadId ? helperItems : mainItems).pipe(
            Stream.map(
              (item, index) =>
                ({
                  sequence: index + 1,
                  event: { type: "turn-item.updated", payload: item },
                }) as never,
            ),
          ),
        getThreadRecords: (_threadId, fields, options) =>
          Effect.succeed(
            ((fields as ReadonlyArray<string>).includes("subagents")
              ? { subagents: [] }
              : (fields as ReadonlyArray<string>).includes("turnItems")
                ? {
                    messages: (options?.messageRunIds ?? []).map((id) => ({
                      runId: id,
                      role: "assistant",
                      text: replies[id],
                      createdAt: DateTime.makeUnsafe(0),
                      updatedAt: DateTime.makeUnsafe(0),
                    })),
                    turnItems: [],
                  }
                : {
                    messages: [{ role: "user", createdBy: "user", text: "Find me a dentist" }],
                  }) as never,
          ),
        sendToThread: (input) =>
          Queue.offer(messages, input).pipe(
            Effect.as({ delivery: "started", run: run("running") } as never),
          ),
        waitForThread: (input) =>
          input.untilDelegatedWorkSettled === true
            ? Effect.all([Deferred.await(runSettled), Deferred.await(delegatedWorkSettled)]).pipe(
                Effect.map(([settled, resultRun]) => ({
                  threadId,
                  run: settled,
                  timedOut: false,
                  resultRun,
                })),
              )
            : Deferred.await(runSettled).pipe(
                Effect.map((settled) => ({ threadId, run: settled, timedOut: false })),
              ),
      }),
    ),
    Layer.provide(ServerSettings.layerTest({ voiceCalls: { openaiApiKey } })),
    Layer.provide(SecureRandom.layerWebCrypto),
    Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
    // The server's own OPENAI_API_KEY is the fallback; tests must not pick up the machine's.
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord({}))),
  );
  return {
    layer,
    sent,
    socket,
    messages,
    runSettled,
    delegatedWorkSettled,
    sessions,
    run,
    mainItems,
    helperItems,
  };
});

/** Takes what the server sent OpenAI until one event of `type` arrives. */
const nextSent = (
  sent: Queue.Queue<Record<string, unknown>>,
  type: string,
  skipped: Array<Record<string, unknown>> = [],
) =>
  Effect.gen(function* () {
    while (true) {
      const event = yield* Queue.take(sent);
      if (event.type === type) return event;
      skipped.push(event);
    }
  });

it.effect(
  "a call hands what the voice delegates to the conversation, speaks results, and leaves a recap",
  () =>
    Effect.gen(function* () {
      const { layer, sent, socket, messages, runSettled, delegatedWorkSettled, sessions, run } =
        yield* harness("sk-test");
      yield* Effect.gen(function* () {
        const calls = yield* BotCalls.BotCalls;
        const started = yield* calls.start({ projectId: botId, threadId, sdpOffer: "offer" });
        assert.deepStrictEqual(started, { callId: "live_1", sdpAnswer: "answer-for:offer" });
        const session = sessions[0]!;
        assert.strictEqual(session.model, "gpt-live-1.1");
        assert.deepStrictEqual(session.audio, { output: { voice: "stone" } });
        assert.include(String(session.instructions), "Always speak Hungarian");
        assert.include(String(session.instructions), "Wren: dry humour");
        assert.include(JSON.stringify(session.input), "Find me a dentist");

        const openai = yield* Deferred.await(socket);
        assert.include(openai.url, "/v1/live/sessions/live_1/attach");
        // The voice greets from the session's input, once; nothing repeats it mid-call.
        assert.include(JSON.stringify(session.input), "greeting in character, in Hungarian");
        openai.emit({ type: "session.started" });

        openai.emit({
          type: "session.output_transcript.delta",
          delta: "Hey!",
          start_ms: 0,
          end_ms: 400,
        });
        openai.emit({
          type: "session.input_transcript.delta",
          delta: "Book the dentist for Tuesday",
          start_ms: 600,
          end_ms: 1500,
        });
        openai.emit({
          type: "session.delegation.created",
          offset_ms: 1400,
          delegation: { id: "del_1", type: "delegation", target: "client" },
        });
        openai.emit({
          type: "session.output_transcript.delta",
          delta: "On it.",
          start_ms: 1600,
          end_ms: 2300,
        });
        const request = yield* Queue.take(messages);
        assert.deepStrictEqual(
          {
            text: request.text,
            call: request.call,
            createdBy: request.createdBy,
            mode: request.mode,
          },
          {
            text: "Book the dentist for Tuesday\n\nJust before, on the call:\nWren: Hey!",
            call: { callId: "live_1", kind: "request" },
            createdBy: "user",
            mode: "auto",
          },
        );
        const beforeProgress: Array<Record<string, unknown>> = [];
        const progress = yield* nextSent(sent, "session.thinking.append", beforeProgress);
        assert.strictEqual(progress.delegation_id, "del_1");

        // The reply is spoken once its run ends, while work it delegated is still going.
        yield* Deferred.succeed(runSettled, run("completed"));
        // The first thing the voice is given to say is the result, not a greeting.
        const result = yield* nextSent(sent, "session.commentary.append", beforeProgress);
        assert.deepStrictEqual(
          beforeProgress.filter((event) => event.type === "session.commentary.append"),
          [],
        );
        assert.strictEqual(result.delegation_id, "del_1");
        assert.include(String(result.content), "Booked for 3pm Tuesday.");

        yield* Deferred.succeed(delegatedWorkSettled, {
          id: followUpRunId,
          status: "completed",
        } as OrchestrationV2Run);
        const followUp = yield* nextSent(sent, "session.commentary.append");
        assert.strictEqual(followUp.delegation_id, null);
        assert.include(String(followUp.content), "Kálvin tér garage");

        // The bot hangs up from its conversation.
        assert.strictEqual(yield* calls.endForThread(threadId), true);
        yield* nextSent(sent, "session.close");
        const recap = yield* Queue.take(messages);
        assert.strictEqual(
          recap.text,
          "Wren: Hey!\nUser: Book the dentist for Tuesday\nWren: On it.",
        );
        assert.strictEqual(recap.call?.kind, "recap");
        assert.strictEqual(recap.mode, "queue");
        assert.strictEqual(yield* calls.endForThread(threadId), false);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a call without WebRTC runs over the server's own session and relays its audio", () =>
  Effect.gen(function* () {
    const { layer, sent, socket, messages } = yield* harness("sk-test");
    yield* Effect.gen(function* () {
      const calls = yield* BotCalls.BotCalls;
      const heard = yield* Queue.unbounded<Uint8Array>();
      const connecting = yield* calls
        .connect({ projectId: botId, threadId }, (pcm) => Queue.offer(heard, pcm))
        .pipe(Effect.forkChild);
      const openai = yield* Deferred.await(socket);
      assert.isTrue(openai.url.endsWith("/v1/live/sessions"));
      const start = yield* nextSent(sent, "session.start");
      const session = start.session as Record<string, unknown>;
      assert.deepStrictEqual(session.audio, {
        format: { type: "audio/pcm", rate: 24_000 },
        output: { voice: "stone" },
      });
      assert.include(String(session.instructions), "Wren: dry humour");

      openai.emit({ type: "session.started", session: { id: "live_9" } });
      const call = yield* Fiber.join(connecting);

      openai.emit({
        type: "session.output_audio.delta",
        delta: Buffer.from([1, 2]).toString("base64"),
      });
      assert.deepStrictEqual([...(yield* Queue.take(heard))], [1, 2]);
      yield* call.sendAudio(new Uint8Array([3, 4]));
      const append = yield* nextSent(sent, "session.input_audio.append");
      assert.strictEqual(append.audio, Buffer.from([3, 4]).toString("base64"));
      yield* call.setMuted(true);
      yield* nextSent(sent, "session.input_audio.mute");

      openai.emit({
        type: "session.input_transcript.delta",
        delta: "Thanks, bye",
        start_ms: 0,
        end_ms: 600,
      });
      yield* calls.end({ callId: call.callId });
      yield* nextSent(sent, "session.close");
      yield* call.ended;
      const recap = yield* Queue.take(messages);
      assert.strictEqual(recap.text, "User: Thanks, bye");
      assert.strictEqual(recap.call?.callId, call.callId);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a relayed call OpenAI refuses fails with its reason", () =>
  Effect.gen(function* () {
    const { layer, sent, socket } = yield* harness("sk-test");
    yield* Effect.gen(function* () {
      const calls = yield* BotCalls.BotCalls;
      const connecting = yield* calls
        .connect({ projectId: botId, threadId }, () => Effect.void)
        .pipe(Effect.flip, Effect.forkChild);
      const openai = yield* Deferred.await(socket);
      yield* nextSent(sent, "session.start");
      openai.emit({ type: "error", error: { message: "Voice not available." } });
      const error = yield* Fiber.join(connecting);
      assert.deepStrictEqual([error.reason, error.message], ["rejected", "Voice not available."]);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("refuses a call without an OpenAI API key", () =>
  Effect.gen(function* () {
    const { layer } = yield* harness("");
    const error = yield* Effect.flip(
      BotCalls.BotCalls.use((calls) =>
        calls.start({ projectId: botId, threadId, sdpOffer: "offer" }),
      ).pipe(Effect.provide(layer)),
    );
    assert.strictEqual(error._tag === "BotCallError" && error.reason, "not-configured");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const item = (fields: Record<string, unknown>) =>
  ({
    runId: null,
    nodeId: null,
    status: "completed",
    title: null,
    updatedAt: DateTime.makeUnsafe(0),
    ...fields,
  }) as unknown as OrchestrationV2TurnItem;

it.effect("while the bot works, the call speaks a helper's progress, then checks in", () =>
  Effect.gen(function* () {
    const { layer, sent, socket, mainItems, helperItems } = yield* harness("sk-test", {
      activeRunId: runId,
    });
    yield* Effect.gen(function* () {
      const calls = yield* BotCalls.BotCalls;
      yield* calls.start({ projectId: botId, threadId, sdpOffer: "offer" });
      const openai = yield* Deferred.await(socket);
      openai.emit({ type: "session.started" });

      yield* Queue.offer(
        mainItems,
        item({
          id: "helper-task",
          threadId,
          type: "subagent",
          status: "running",
          title: "Voice fix",
          childThreadId: helperThreadId,
        }),
      );
      yield* Queue.offer(
        helperItems,
        item({
          id: "grep",
          threadId: helperThreadId,
          type: "command_execution",
          status: "running",
          input: "cd ~/code; rg -n reply logs/",
        }),
      );
      yield* Queue.offer(
        helperItems,
        item({
          id: "note",
          threadId: helperThreadId,
          type: "assistant_message",
          streaming: false,
          text: "Found the cause: the reply waits on helpers. Writing the fix now.",
        }),
      );

      yield* TestClock.adjust("30 seconds");
      const note = yield* nextSent(sent, "session.thinking.append");
      assert.include(String(note.content), "searching through the files");
      const update = yield* nextSent(sent, "session.commentary.append");
      assert.strictEqual(update.delegation_id, null);
      assert.include(
        String(update.content),
        "Voice fix: Found the cause: the reply waits on helpers.",
      );

      yield* TestClock.adjust("75 seconds");
      const firstCheckIn = yield* nextSent(sent, "session.commentary.append");
      assert.include(String(firstCheckIn.content), "searching through the files");
      assert.notInclude(String(firstCheckIn.content), "hang up");
      yield* TestClock.adjust("120 seconds");
      const secondCheckIn = yield* nextSent(sent, "session.commentary.append");
      assert.include(String(secondCheckIn.content), "offer to hang up");
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
