import {
  type BotCallEndInput,
  type BotCallLanguage,
  DEFAULT_BOT_CALL_VOICE,
  BotCallError,
  type BotCallStartInput,
  type BotCallStartResult,
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { subagentResultForRun } from "@t3tools/provider-core/server/subagentProjection";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { PERSONA_FILE } from "./BotPersona.ts";
import { openaiApiKey } from "./openaiApiKey.ts";
import {
  type CallEffect,
  type CallState,
  type CallTransport,
  type RecentMessage,
  appendEvent,
  callInstructions,
  callSessionConfig,
  initialCallState,
  onServerEvent,
  recapText,
  releaseDelegation,
  requestMessage,
  spokenResult,
} from "./botCallLive.ts";
import {
  type ItemOrigin,
  clearNews,
  initialProgressState,
  isTerminal,
  observe,
  tick,
} from "./botCallProgress.ts";

const OPENAI_LIVE_SESSIONS = "https://api.openai.com/v1/live/sessions";
const LIVE_SOCKET = OPENAI_LIVE_SESSIONS.replace(/^https:/, "wss:");
// Only frees a call whose end never arrived; OpenAI expires sessions well before this.
const MAX_CALL = "65 minutes";
const RECENT_MESSAGES = 16;
const RECENT_MESSAGE_CHARS = 700;
const PERSONA_CHARS = 8_000;
const MEMORY_INDEX_CHARS = 4_000;
const RECAP_CHARS = 30_000;
// How long a delegation waits for the user's words to reach the transcript.
const TRANSCRIPT_GRACE = "1500 millis";
// How long hanging up waits for OpenAI to confirm the session closed.
const CLOSE_GRACE = "5 seconds";
const PROGRESS_TICK = "1 second";

type LiveEvent = Readonly<Record<string, unknown>>;

/** A call with no WebRTC on the client: its audio runs through the server's own Live session. */
interface AudioBridge {
  readonly session: ReturnType<typeof callSessionConfig>;
  /** The bot's speech, as it arrives. */
  readonly onAudio: (pcm: Uint8Array) => Effect.Effect<void>;
  /** Succeeds with the session's writer once OpenAI starts it. */
  readonly ready: Deferred.Deferred<(event: LiveEvent) => Effect.Effect<void>, BotCallError>;
}

export interface BotCallConnectInput {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
}

/** A call whose audio the server carries, as 24 kHz mono 16-bit PCM both ways. */
export interface ServerAudioCall {
  readonly callId: string;
  readonly sendAudio: (pcm: Uint8Array) => Effect.Effect<void>;
  readonly setMuted: (muted: boolean) => Effect.Effect<void>;
  /** Completes once the call is over, whoever ended it. */
  readonly ended: Effect.Effect<void>;
}

export class BotCalls extends Context.Service<
  BotCalls,
  {
    /**
     * Opens a voice call with a bot: sends the client's WebRTC offer to OpenAI's Live API with
     * the bot's voice, persona and recent conversation, and returns OpenAI's answer. The server
     * then follows the call over OpenAI's sideband socket, handing what the voice delegates to
     * the conversation. A new call to the same bot ends the one before it.
     */
    readonly start: (input: BotCallStartInput) => Effect.Effect<BotCallStartResult, BotCallError>;
    /**
     * Opens a call for a client without WebRTC, such as the watch: the server holds the Live
     * session and relays its audio, `onAudio` getting the bot's speech. End it with `end`.
     */
    readonly connect: (
      input: BotCallConnectInput,
      onAudio: (pcm: Uint8Array) => Effect.Effect<void>,
    ) => Effect.Effect<ServerAudioCall, BotCallError>;
    /** Hangs up. The conversation gets the call's transcript. */
    readonly end: (input: BotCallEndInput) => Effect.Effect<void>;
    /** Hangs up the call this conversation is on, for the bot itself; false when none is live. */
    readonly endForThread: (threadId: ThreadId) => Effect.Effect<boolean>;
  }
>()("boops/bots/BotCalls") {}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const callError = (reason: BotCallError["reason"], message: string) =>
  new BotCallError({ reason, message });

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;

const PROGRESS: Record<ThreadManagementService.ThreadManagementSendResult["delivery"], string> = {
  started: "You are working on the request now.",
  queued: "You will start on the request once you finish your current task.",
  steered: "You folded the request into the task you are working on.",
  restarted: "You restarted your work with the request.",
};

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* SecretResolver.SecretResolver;
  const makeWebSocket = yield* Socket.WebSocketConstructor;
  const random = yield* SecureRandom.SecureRandom;
  const sessions = yield* FiberMap.make<string>();
  const ownerOfCall = new Map<
    string,
    { readonly projectId: ProjectId; readonly threadId: ThreadId }
  >();

  const apiKey = Effect.gen(function* () {
    const key = yield* openaiApiKey(settings, secrets);
    if (key === "") {
      return yield* callError(
        "not-configured",
        "Add an OpenAI API key in Settings to call your bots.",
      );
    }
    return key;
  }).pipe(
    Effect.catchTags({
      SettingsSecretUnresolvedError: (error) =>
        Effect.fail(callError("not-configured", error.message)),
      ConfigError: () => Effect.fail(callError("not-configured", "Could not read the API key.")),
      ServerSettingsError: () =>
        Effect.fail(callError("unavailable", "Could not read the settings.")),
    }),
  );

  const readText = (file: string, max: number) =>
    fileSystem.readFileString(file).pipe(
      Effect.map((text) => (text.trim() === "" ? null : clip(text.trim(), max))),
      Effect.orElseSucceed(() => null),
    );

  // Asks OpenAI to close each call's session; the call's fiber ends once it has.
  const closers = new Map<string, Effect.Effect<void>>();

  const end: BotCalls["Service"]["end"] = Effect.fn("BotCalls.end")(function* (input) {
    ownerOfCall.delete(input.callId);
    const close = closers.get(input.callId);
    const fiber = yield* FiberMap.get(sessions, input.callId);
    if (close !== undefined && Option.isSome(fiber)) {
      yield* close;
      yield* Fiber.await(fiber.value).pipe(Effect.timeout(CLOSE_GRACE), Effect.ignore);
    }
    yield* FiberMap.remove(sessions, input.callId);
  });

  const endForThread: BotCalls["Service"]["endForThread"] = Effect.fn("BotCalls.endForThread")(
    function* (threadId) {
      const calls = [...ownerOfCall].filter(([, owner]) => owner.threadId === threadId);
      for (const [callId] of calls) yield* end({ callId });
      return calls.length > 0;
    },
  );

  // The bot, its conversation and the Live session a call to it opens with.
  const prepare = Effect.fn("BotCalls.prepare")(function* (
    input: BotCallConnectInput,
    transport: CallTransport,
  ) {
    const key = yield* apiKey;
    const bot = Option.getOrUndefined(
      yield* projects
        .getById(input.projectId)
        .pipe(Effect.mapError(() => callError("unavailable", "Could not read the bot."))),
    );
    if (bot === undefined || bot.mainThreadId == null) {
      return yield* callError("not-found", "That bot no longer exists.");
    }
    const thread = yield* threads
      .getThreadShell(input.threadId)
      .pipe(Effect.mapError(() => callError("unavailable", "Could not read the conversation.")));
    if (thread === null || thread.deletedAt !== null || thread.projectId !== bot.id) {
      return yield* callError("not-found", `That conversation is not ${bot.title}'s.`);
    }

    const recent = yield* threads
      .getThreadRecords(input.threadId, ["messages"], { messageRoles: ["user", "assistant"] })
      .pipe(
        Effect.map((records) =>
          records.messages
            .filter((message) => message.text.trim() !== "")
            .slice(-RECENT_MESSAGES)
            .map((message): RecentMessage => ({
              role:
                message.role === "assistant"
                  ? "assistant"
                  : message.createdBy === "user"
                    ? "user"
                    : "note",
              text: clip(message.text.trim(), RECENT_MESSAGE_CHARS),
            })),
        ),
        Effect.orElseSucceed(() => []),
      );
    const [persona, memoryIndex] = yield* Effect.all([
      readText(path.join(bot.workspaceRoot, PERSONA_FILE), PERSONA_CHARS),
      readText(path.join(bot.workspaceRoot, "memory", "INDEX.md"), MEMORY_INDEX_CHARS),
    ]);
    const language = bot.callSettings?.language ?? null;
    const session = callSessionConfig({
      instructions: callInstructions({
        name: bot.title,
        persona,
        memoryIndex,
        working: thread.activeRunId !== null,
        language,
      }),
      voice: bot.callSettings?.voice ?? DEFAULT_BOT_CALL_VOICE,
      language,
      recent,
      transport,
    });
    return {
      key,
      session,
      call: {
        projectId: bot.id,
        threadId: input.threadId,
        botName: bot.title,
        language,
        activeRunId: thread.activeRunId,
      },
    };
  });

  // Hangs up the bot's other call, then follows this one until it ends.
  const follow = Effect.fn("BotCalls.follow")(function* (
    callId: string,
    call: Omit<Parameters<typeof followCall>[0], "callId">,
  ) {
    for (const [otherCall, owner] of ownerOfCall) {
      if (owner.projectId === call.projectId) yield* end({ callId: otherCall });
    }
    ownerOfCall.set(callId, { projectId: call.projectId, threadId: call.threadId });
    return yield* FiberMap.run(
      sessions,
      callId,
      followCall({ ...call, callId }).pipe(
        Effect.timeout(MAX_CALL),
        Effect.catchCause((cause) =>
          Effect.logWarning("Voice call ended with an error", { cause }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            ownerOfCall.delete(callId);
            closers.delete(callId);
          }),
        ),
      ),
    );
  });

  const start: BotCalls["Service"]["start"] = Effect.fn("BotCalls.start")(function* (input) {
    const { key, session, call } = yield* prepare(input, "webrtc");
    const response = yield* http
      .execute(
        HttpClientRequest.post(OPENAI_LIVE_SESSIONS).pipe(
          HttpClientRequest.setHeader("Authorization", `Bearer ${key}`),
          HttpClientRequest.bodyJsonUnsafe({
            session,
            transport: { type: "webrtc", sdp: input.sdpOffer },
          }),
        ),
      )
      .pipe(
        Effect.timeout("20 seconds"),
        Effect.mapError(() => callError("unavailable", "Could not reach OpenAI.")),
      );
    const body = parseEvent(yield* response.text.pipe(Effect.orElseSucceed(() => "")));
    if (response.status < 200 || response.status >= 300) {
      return yield* callError(
        "rejected",
        openAiErrorMessage(body) ?? `OpenAI refused the call (HTTP ${response.status}).`,
      );
    }
    const created = body as {
      readonly session?: { readonly id?: unknown };
      readonly transport?: { readonly sdp?: unknown };
    } | null;
    const callId = created?.session?.id;
    const sdpAnswer = created?.transport?.sdp;
    if (typeof callId !== "string" || callId === "" || typeof sdpAnswer !== "string") {
      return yield* callError("rejected", "OpenAI did not return a call.");
    }

    yield* follow(callId, {
      ...call,
      key,
      url: `${LIVE_SOCKET}/${encodeURIComponent(callId)}/attach`,
      bridge: null,
    });
    return { callId, sdpAnswer };
  });

  const connect: BotCalls["Service"]["connect"] = Effect.fn("BotCalls.connect")(
    function* (input, onAudio) {
      const { key, session, call } = yield* prepare(input, "websocket");
      const callId = `server-audio:${yield* random.uuidV4()}`;
      const ready = yield* Deferred.make<(event: LiveEvent) => Effect.Effect<void>, BotCallError>();
      const fiber = yield* follow(callId, {
        ...call,
        key,
        url: LIVE_SOCKET,
        bridge: { session, onAudio, ready },
      });
      const send = yield* Deferred.await(ready).pipe(
        Effect.timeoutOrElse({
          duration: "20 seconds",
          orElse: () => Effect.fail(callError("unavailable", "OpenAI did not start the call.")),
        }),
        Effect.tapError(() => end({ callId })),
      );
      return {
        callId,
        sendAudio: (pcm: Uint8Array) =>
          send({ type: "session.input_audio.append", audio: Buffer.from(pcm).toString("base64") }),
        setMuted: (muted: boolean) =>
          send({ type: muted ? "session.input_audio.mute" : "session.input_audio.unmute" }),
        ended: Fiber.await(fiber).pipe(Effect.asVoid),
      };
    },
  );

  const followCall = Effect.fn("BotCalls.followCall")(function* (call: {
    readonly callId: string;
    readonly key: string;
    /** OpenAI's socket for the call: the sideband of a WebRTC call, or the server's own session. */
    readonly url: string;
    /** Set when the server carries the call's audio over its own session. */
    readonly bridge: AudioBridge | null;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly botName: string;
    readonly language: BotCallLanguage | null;
    readonly activeRunId: RunId | null;
  }) {
    const startedAt = yield* Clock.currentTimeMillis;
    const state = yield* Ref.make(initialCallState(call.language));
    // Requests and run watchers end with the call.
    const tasks = yield* FiberSet.make();
    const socket = yield* Socket.makeWebSocket(call.url, {
      openTimeout: "10 seconds",
      headers: { Authorization: `Bearer ${call.key}` },
    }).pipe(Effect.provideService(Socket.WebSocketConstructor, makeWebSocket));
    const writer = yield* socket.writer;
    const send = (event: Readonly<Record<string, unknown>>) =>
      writer.write(encodeJson(event)).pipe(Effect.ignore);
    closers.set(call.callId, send({ type: "session.close", event_id: "hang-up" }));
    const watchedRuns = new Set<RunId>();
    // The delegation a run's result answers: the latest one the run took on.
    const delegationOfRun = new Map<RunId, string>();
    let appends = 0;
    const append = (
      kind: "commentary" | "thinking",
      delegationId: string | null,
      content: string,
    ) => send(appendEvent(kind, delegationId, content, `${kind}-${++appends}`));

    const progress = yield* Ref.make(initialProgressState);
    // On the server's clock: when the call last heard each side, and last prompted the voice.
    let userSpokeAt = startedAt;
    let voiceSpokeAt = startedAt;
    let promptedAt = startedAt;
    // Runs whose result the call still owes the user, delegated work included.
    let runsInFlight = 0;
    const helpers = yield* FiberMap.make<ThreadId>();
    const activeHelpers = new Set<ThreadId>();

    const followThread = Effect.fn("BotCalls.followThread")(
      function* (threadId: ThreadId, origin: ItemOrigin) {
        const afterSequence = yield* threads.getThreadEventSequence(threadId);
        yield* threads
          .streamStoredEventsFrom({ threadId, afterSequence, eventType: "turn-item.updated" })
          .pipe(
            Stream.runForEach((stored) =>
              stored.event.type === "turn-item.updated"
                ? onItem(stored.event.payload, origin)
                : Effect.void,
            ),
          );
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not follow the bot's work on a call", { cause }),
      ),
    );

    // Helpers are followed one level down; theirs show only through a helper's own items.
    const followHelper = (
      threadId: ThreadId,
      title: string | null,
      status: string,
    ): Effect.Effect<void> => {
      if (isTerminal(status)) {
        activeHelpers.delete(threadId);
        return FiberMap.remove(helpers, threadId);
      }
      if (activeHelpers.has(threadId)) return Effect.void;
      activeHelpers.add(threadId);
      const helper = title?.trim() || "a helper";
      return FiberMap.run(helpers, threadId, followThread(threadId, { helper })).pipe(
        Effect.asVoid,
      );
    };

    // Runs for every streamed work item; spans would be too frequent.
    const onItem = Effect.fnUntraced(function* (item: OrchestrationV2TurnItem, origin: ItemOrigin) {
      const now = yield* Clock.currentTimeMillis;
      yield* Ref.update(progress, (current) => observe(current, item, origin, now));
      if (origin.helper === null && item.type === "subagent" && item.childThreadId !== null) {
        yield* followHelper(item.childThreadId, item.title, item.status);
      }
    });

    // Runs every second of the call; spans would only add noise.
    const tickProgress = Effect.fnUntraced(function* () {
      const now = yield* Clock.currentTimeMillis;
      const { waiting } = yield* Ref.get(state);
      const effects = yield* Ref.modify(progress, (current) => {
        const step = tick(current, {
          now,
          working: runsInFlight > 0 || activeHelpers.size > 0,
          answerOwed: runsInFlight > 0,
          quietMs: now - Math.max(userSpokeAt, voiceSpokeAt, promptedAt),
          voiceQuietMs: now - Math.max(voiceSpokeAt, promptedAt),
          holding: waiting.length > 0,
        });
        return [step.effects, step.state];
      });
      for (const effect of effects) {
        if (effect.type === "say") promptedAt = now;
        yield* append(effect.type === "say" ? "commentary" : "thinking", null, effect.content);
      }
    });

    const apply = (step: (current: CallState) => readonly [ReadonlyArray<CallEffect>, CallState]) =>
      Ref.modify(state, step).pipe(Effect.flatMap(runEffects));

    const runEffects = (effects: ReadonlyArray<CallEffect>): Effect.Effect<void> =>
      Effect.forEach(
        effects,
        (effect) => {
          switch (effect.type) {
            case "send":
              return send(effect.event);
            case "delegate":
              return FiberSet.run(
                tasks,
                delegate(effect.delegationId, effect.request, effect.context),
              ).pipe(Effect.asVoid);
            case "await-transcript":
              return FiberSet.run(
                tasks,
                Effect.sleep(TRANSCRIPT_GRACE).pipe(
                  Effect.andThen(
                    apply((current) => {
                      const step = releaseDelegation(current, effect.delegationId);
                      return [step.effects, step.state];
                    }),
                  ),
                ),
              ).pipe(Effect.asVoid);
          }
        },
        { discard: true },
      );

    const spokenRuns = new Set<RunId>();
    const speak = Effect.fn("BotCalls.speak")(function* (
      run: OrchestrationV2Run,
      delegationId: string | null,
    ) {
      if (spokenRuns.has(run.id)) return;
      spokenRuns.add(run.id);
      const records = yield* threads.getThreadRecords(call.threadId, ["messages", "turnItems"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
        turnItemRunIds: [run.id],
        turnItemTypes: ["assistant_message", "error"],
      });
      const result = subagentResultForRun(records, run);
      promptedAt = yield* Clock.currentTimeMillis;
      yield* Ref.update(progress, clearNews);
      yield* append(
        "commentary",
        delegationId,
        spokenResult(
          run.status === "completed" || run.status === "failed" ? run.status : "stopped",
          result.text,
        ),
      );
    });

    // Speaks a run's reply as soon as it ends, then the final answer of any work it delegated.
    // Delegated work is thread-wide, so waiting for it first would hold back a reply that is
    // ready while unrelated helpers keep running. Each run is watched once.
    const watchRun = (runId: RunId): Effect.Effect<void> => {
      if (watchedRuns.has(runId)) return Effect.void;
      watchedRuns.add(runId);
      const wait = (untilDelegatedWorkSettled: boolean) =>
        threads.waitForThread({
          projectId: call.projectId,
          threadId: call.threadId,
          runId,
          timeoutMs: 60 * 60_000,
          untilDelegatedWorkSettled,
        });
      return Effect.gen(function* () {
        runsInFlight += 1;
        const ended = yield* wait(false);
        if (ended.timedOut || ended.run === null) return;
        yield* speak(ended.run, delegationOfRun.get(runId) ?? null);
        if (ended.run.status !== "completed") return;
        const settled = yield* wait(true);
        const final = settled.resultRun ?? settled.run;
        if (settled.timedOut || final === null) return;
        yield* speak(final, null);
      }).pipe(
        Effect.ensuring(Effect.sync(() => (runsInFlight -= 1))),
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not follow a call's request", { cause }),
        ),
        (effect) => FiberSet.run(tasks, effect),
        Effect.asVoid,
      );
    };

    const delegate = Effect.fn("BotCalls.delegate")(
      function* (
        delegationId: string,
        request: string,
        context: Parameters<typeof requestMessage>[1],
      ) {
        if (request === "") {
          return yield* append(
            "commentary",
            delegationId,
            "You did not catch the request, so you could not start on it. Ask the user to say it again.",
          );
        }
        const sent = yield* threads.sendToThread({
          projectId: call.projectId,
          threadId: call.threadId,
          commandId: CommandId.make(`bot-call:${call.callId}:${delegationId}`),
          messageId: MessageId.make(`bot-call:${call.callId}:${delegationId}`),
          text: requestMessage(request, context, call.botName),
          call: { callId: call.callId, kind: "request" },
          attachments: [],
          mode: "auto",
          createdBy: "user",
          creationSource: "server",
        });
        delegationOfRun.set(sent.run.id, delegationId);
        yield* append("thinking", delegationId, PROGRESS[sent.delivery]);
        yield* watchRun(sent.run.id);
      },
      (effect, delegationId) =>
        effect.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("A call's request did not reach the conversation", { cause }).pipe(
              Effect.andThen(
                append(
                  "commentary",
                  delegationId,
                  "You could not start on that request. Say so, and offer to try again.",
                ),
              ),
            ),
          ),
        ),
    );

    const recap = Effect.gen(function* () {
      const { fragments } = yield* Ref.get(state);
      if (!fragments.some((fragment) => fragment.speaker === "user")) return;
      const text = recapText(fragments, call.botName);
      yield* threads.sendToThread({
        projectId: call.projectId,
        threadId: call.threadId,
        commandId: CommandId.make(`bot-call-recap:${call.callId}`),
        messageId: MessageId.make(`bot-call-recap:${call.callId}`),
        text: text.length > RECAP_CHARS ? `…${text.slice(-RECAP_CHARS)}` : text,
        call: {
          callId: call.callId,
          kind: "recap",
          durationSeconds: Math.round(((yield* Clock.currentTimeMillis) - startedAt) / 1000),
        },
        attachments: [],
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      });
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not save the call's transcript", { cause }),
      ),
    );

    const bridge = call.bridge;
    yield* FiberSet.run(tasks, followThread(call.threadId, { helper: null }));
    const helpersAtStart = yield* threads.getThreadRecords(call.threadId, ["subagents"]).pipe(
      Effect.map((records) => records.subagents),
      Effect.orElseSucceed(() => []),
    );
    for (const helper of helpersAtStart) {
      if (helper.childThreadId !== null) {
        yield* followHelper(helper.childThreadId, helper.title, helper.status);
      }
    }
    yield* FiberSet.run(
      tasks,
      Effect.forever(Effect.sleep(PROGRESS_TICK).pipe(Effect.andThen(tickProgress()))),
    );
    if (call.activeRunId !== null) yield* watchRun(call.activeRunId);
    const decoder = new TextDecoder();
    const reader = yield* socket.reader;
    if (bridge !== null) {
      yield* send({ type: "session.start", event_id: "start", session: bridge.session });
    }
    yield* Effect.gen(function* () {
      while (true) {
        for (const frame of yield* reader.pull) {
          const event = parseEvent(typeof frame === "string" ? frame : decoder.decode(frame));
          if (event === null) continue;
          if (event.type === "session.closed") return;
          if (bridge !== null) {
            if (event.type === "session.output_audio.delta") {
              if (typeof event.delta === "string") {
                yield* bridge.onAudio(Buffer.from(event.delta, "base64"));
              }
              continue;
            }
            if (event.type === "session.started") yield* Deferred.succeed(bridge.ready, send);
            if (event.type === "error" && !(yield* Deferred.isDone(bridge.ready))) {
              const message = openAiErrorMessage(event) ?? "OpenAI refused the call.";
              return yield* Deferred.fail(bridge.ready, callError("rejected", message));
            }
          }
          if (event.type === "error") {
            yield* Effect.logWarning("OpenAI reported a call error", { error: event.error });
            continue;
          }
          if (event.type === "session.input_transcript.delta") {
            userSpokeAt = yield* Clock.currentTimeMillis;
          } else if (event.type === "session.output_transcript.delta") {
            voiceSpokeAt = yield* Clock.currentTimeMillis;
          }
          yield* apply((current) => {
            const step = onServerEvent(current, event);
            return [step.effects, step.state];
          });
        }
      }
    }).pipe(
      // OpenAI may close the socket without a final event; that ends the call too.
      Effect.catchTags({ SocketError: () => Effect.void }),
      Effect.ensuring(
        bridge === null
          ? Effect.void
          : Deferred.fail(bridge.ready, callError("unavailable", "Could not reach OpenAI.")),
      ),
      Effect.ensuring(recap),
    );
  }, Effect.scoped);

  return BotCalls.of({ start, connect, end, endForThread });
});

function parseEvent(raw: string): Readonly<Record<string, unknown>> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function openAiErrorMessage(body: Readonly<Record<string, unknown>> | null): string | null {
  const error = body?.error as { readonly message?: unknown } | undefined;
  return typeof error?.message === "string" && error.message.trim() !== ""
    ? error.message.trim()
    : null;
}

export const layer = Layer.effect(BotCalls, make);
