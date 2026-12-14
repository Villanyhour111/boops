import type { AuthSessionId } from "@t3tools/contracts";
import { AuthOrchestrationOperateScope, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { authenticateRequestScope } from "../auth/http.ts";
import { requestUrl } from "../requestUrl.ts";
import * as BotCalls from "./BotCalls.ts";

// Plain HTTP because watchOS blocks WebSockets for most apps (TN3135). The start response
// streams `[kind: u8][length: u32 BE][payload]` frames: 0 JSON control, 1 bot audio, 2 padding.
// 24 kHz mono 16-bit PCM both ways; `/audio` and `/control` take the client's side by `callId`.
const ROUTE = "/api/bots/call-audio";
// Cloudflare drops a proxied response that sends nothing for 100 seconds.
const KEEPALIVE_INTERVAL = Duration.seconds(10);
// URLSession holds back the first bytes of a response (512 for content sniffing), and a call's
// first frames are smaller than that until the bot speaks; padding pushes them through.
const PRIMER = new Uint8Array(2048);
// About ten seconds of audio; the watch sends a fraction of a second at a time.
const AUDIO_MAX_BODY_BYTES = 512 * 1024;

const STATUS_BY_REASON = {
  "not-configured": 409,
  "not-found": 404,
  rejected: 422,
  unavailable: 503,
} as const;

const CONTROL = 0;
const AUDIO = 1;
/** Ignored by clients. */
const PADDING = 2;

const frame = (kind: number, payload: Uint8Array): Uint8Array => {
  const framed = new Uint8Array(5 + payload.byteLength);
  framed[0] = kind;
  new DataView(framed.buffer).setUint32(1, payload.byteLength);
  framed.set(payload, 5);
  return framed;
};

const controlFrame = (json: string) => frame(CONTROL, new TextEncoder().encode(json));

const parseControl = (
  text: string,
): { readonly type?: unknown; readonly muted?: unknown; readonly status?: unknown } => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
};

interface LiveCall {
  readonly call: BotCalls.ServerAudioCall;
  readonly sessionId: AuthSessionId;
  /** Microphone chunks received, for the end-of-call log. */
  chunksUp: number;
}

const searchParam = (name: string) =>
  HttpServerRequest.HttpServerRequest.pipe(
    Effect.map((request) =>
      Option.flatMap(requestUrl(request), (url) =>
        Option.fromNullishOr(url.searchParams.get(name)),
      ).pipe(Option.getOrElse(() => "")),
    ),
  );

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const calls = yield* BotCalls.BotCalls;
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const live = new Map<string, LiveCall>();

    // Request middleware owns tracing, including the long-lived audio stream.
    const start = Effect.fnUntraced(function* () {
      const session = yield* authenticateRequestScope(AuthOrchestrationOperateScope);
      const projectId = yield* searchParam("projectId");
      const threadId = yield* searchParam("threadId");
      if (projectId === "" || threadId === "") {
        return HttpServerResponse.text("Bad Request", { status: 400 });
      }
      const audio = yield* Queue.unbounded<Uint8Array>();
      let framesDown = 0;
      const connected = yield* calls
        .connect(
          { projectId: ProjectId.make(projectId), threadId: ThreadId.make(threadId) },
          (pcm) => {
            framesDown += 1;
            return Queue.offer(audio, frame(AUDIO, pcm)).pipe(Effect.asVoid);
          },
        )
        .pipe(Effect.result);
      if (connected._tag === "Failure") {
        const error = connected.failure;
        return HttpServerResponse.text(error.message, { status: STATUS_BY_REASON[error.reason] });
      }
      const call = connected.success;
      const entry: LiveCall = { call, sessionId: session.sessionId, chunksUp: 0 };
      live.set(call.callId, entry);
      let endedByCall = false;
      // Call ids are `server-audio:<uuid>`, so they need no JSON escaping.
      const hello = controlFrame(`{"type":"connected","callId":"${call.callId}"}`);
      const keepalive = Stream.tick(KEEPALIVE_INTERVAL).pipe(
        Stream.drop(1),
        Stream.map(() => controlFrame(`{"type":"keepalive"}`)),
      );
      const body = Stream.make(hello, frame(PADDING, PRIMER)).pipe(
        Stream.concat(Stream.fromQueue(audio)),
        Stream.merge(keepalive, { haltStrategy: "left" }),
        Stream.interruptWhen(
          call.ended.pipe(Effect.tap(() => Effect.sync(() => (endedByCall = true)))),
        ),
        // The client hanging up its request ends the call as well.
        Stream.ensuring(
          Effect.suspend(() => {
            live.delete(call.callId);
            return Effect.logInfo("server audio call stream closed", {
              callId: call.callId,
              endedBy: endedByCall ? "call" : "client",
              audioFramesDown: framesDown,
              audioChunksUp: entry.chunksUp,
            }).pipe(Effect.andThen(calls.end({ callId: call.callId })));
          }),
        ),
      );
      // An event-stream type, though the body is binary: proxies and URLSession stream it as
      // it arrives instead of buffering or sniffing it.
      return HttpServerResponse.stream(body, {
        contentType: "text/event-stream",
        headers: {
          "cache-control": "no-store, no-transform",
          "x-accel-buffering": "no",
          "x-content-type-options": "nosniff",
        },
      });
    });

    /** The live call named by `callId`, if this session started it. */
    const ownCall = Effect.fnUntraced(function* () {
      const session = yield* authenticateRequestScope(AuthOrchestrationOperateScope);
      const entry = live.get(yield* searchParam("callId"));
      return entry !== undefined && entry.sessionId === session.sessionId
        ? Option.some(entry)
        : Option.none();
    });

    const sendAudio = Effect.fnUntraced(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const call = yield* ownCall();
      if (Option.isNone(call)) return HttpServerResponse.text("Not Found", { status: 404 });
      if (Number(request.headers["content-length"] ?? "0") > AUDIO_MAX_BODY_BYTES) {
        return HttpServerResponse.text("Payload Too Large", { status: 413 });
      }
      const body = yield* request.arrayBuffer.pipe(Effect.option);
      if (Option.isNone(body) || body.value.byteLength > AUDIO_MAX_BODY_BYTES) {
        return HttpServerResponse.text("Bad Request", { status: 400 });
      }
      call.value.chunksUp += 1;
      yield* call.value.call.sendAudio(new Uint8Array(body.value));
      return HttpServerResponse.empty({ status: 204 });
    });

    const control = Effect.fnUntraced(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const call = yield* ownCall();
      if (Option.isNone(call)) return HttpServerResponse.text("Not Found", { status: 404 });
      const message = parseControl(yield* request.text.pipe(Effect.orElseSucceed(() => "")));
      if (message.type === "mute") {
        yield* call.value.call.setMuted(message.muted === true);
      } else if (message.type === "end") {
        yield* calls.end({ callId: call.value.call.callId });
      } else if (message.type === "status" && typeof message.status === "string") {
        yield* Effect.logInfo("server audio call client status", {
          callId: call.value.call.callId,
          status: message.status.slice(0, 200),
        });
      }
      return HttpServerResponse.empty({ status: 204 });
    });

    const withAuth = Effect.provideService(EnvironmentAuth.EnvironmentAuth, auth);
    yield* router.add("POST", ROUTE, withAuth(start()));
    yield* router.add("POST", `${ROUTE}/audio`, withAuth(sendAudio()));
    yield* router.add("POST", `${ROUTE}/control`, withAuth(control()));
  }),
);
