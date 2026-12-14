import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthSessionId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as BotCallAudioRoute from "./BotCallAudioRoute.ts";
import * as BotCalls from "./BotCalls.ts";

const CALL_ID = "server-audio:1";

const handlerFor = (sent: Array<number>, ended: Deferred.Deferred<void>) =>
  HttpRouter.toWebHandler(
    BotCallAudioRoute.routeLayer.pipe(
      Layer.provide(
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          // The bearer token names the session: "Bearer a" is session a.
          authenticateHttpRequest: (request) =>
            Effect.succeed({
              sessionId: AuthSessionId.make(request.headers.authorization?.slice(7) ?? "none"),
              subject: "watch",
              method: "bearer-access-token" as const,
              scopes: [AuthOrchestrationOperateScope],
            }),
        }),
      ),
      Layer.provide(
        Layer.mock(BotCalls.BotCalls)({
          connect: (_input, onAudio) =>
            onAudio(new Uint8Array([7, 8])).pipe(
              Effect.as({
                callId: CALL_ID,
                sendAudio: (pcm) => Effect.sync(() => void sent.push(...pcm)),
                setMuted: () => Effect.void,
                ended: Deferred.await(ended),
              }),
            ),
          end: () => Deferred.succeed(ended, undefined).pipe(Effect.asVoid),
        }),
      ),
      Layer.provide(
        HttpPlatform.layer.pipe(
          Layer.provideMerge(NodeServices.layer),
          Layer.provideMerge(Etag.layerWeak),
        ),
      ),
    ),
    { disableLogger: true },
  );

const post = (path: string, session: string, body?: Uint8Array<ArrayBuffer> | string) =>
  new Request(`http://env.local${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${session}` },
    ...(body === undefined ? {} : { body }),
  });

describe("bot call audio route", () => {
  it.live(
    "streams the call and takes audio and hang-up only from the session that started it",
    () =>
      Effect.gen(function* () {
        const sent: Array<number> = [];
        const ended = yield* Deferred.make<void>();
        const { handler, dispose } = handlerFor(sent, ended);
        yield* Effect.promise(async () => {
          const started = await handler(post("/api/bots/call-audio?projectId=p&threadId=t", "a"));
          expect(started.status).toBe(200);
          // Buffering proxies and URLSession's content sniffing would hold small frames back.
          expect(started.headers.get("content-type")).toBe("text/event-stream");
          const reader = started.body!.getReader();
          const received: Array<number> = [];
          // Reads whole frames: [kind][u32 length][payload].
          const frames: Array<{ kind: number; payload: Array<number> }> = [];
          while (frames.length < 3) {
            const chunk = await reader.read();
            if (chunk.done) break;
            received.push(...chunk.value);
            while (received.length >= 5) {
              const length = new DataView(new Uint8Array(received.slice(1, 5)).buffer).getUint32(0);
              if (received.length < 5 + length) break;
              frames.push({ kind: received[0]!, payload: received.slice(5, 5 + length) });
              received.splice(0, 5 + length);
            }
          }
          expect(frames[0]?.kind).toBe(0);
          expect(JSON.parse(new TextDecoder().decode(new Uint8Array(frames[0]!.payload)))).toEqual({
            type: "connected",
            callId: CALL_ID,
          });
          expect(frames[1]?.kind).toBe(2);
          expect(frames[1]!.payload.length).toBeGreaterThanOrEqual(512);
          expect(frames[2]).toEqual({ kind: 1, payload: [7, 8] });

          const audio = `/api/bots/call-audio/audio?callId=${encodeURIComponent(CALL_ID)}`;
          const control = `/api/bots/call-audio/control?callId=${encodeURIComponent(CALL_ID)}`;
          expect((await handler(post(audio, "b", new Uint8Array([9])))).status).toBe(404);
          expect((await handler(post(control, "b", `{"type":"end"}`))).status).toBe(404);
          expect((await handler(post(audio, "a", new Uint8Array([1, 2])))).status).toBe(204);
          expect(sent).toEqual([1, 2]);

          expect((await handler(post(control, "a", `{"type":"end"}`))).status).toBe(204);
          while (!(await reader.read()).done) {}
          expect((await handler(post(audio, "a", new Uint8Array([3])))).status).toBe(404);
        });
        yield* Effect.promise(dispose);
      }),
  );
});
