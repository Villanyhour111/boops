// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's Crypto has no generateKeyPairSync.
import * as NodeCrypto from "node:crypto";

import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  RelayAgentActivityRequest,
  type RelayAgentActivityAggregateState,
} from "@t3tools/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { ApnsCredentials } from "../Config.ts";
import * as ApnsClient from "./ApnsClient.ts";
import {
  sanitizeAgentActivityAggregateState,
  sanitizeApnsNotificationPayload,
} from "./agentActivityPayloads.ts";
import * as ApnsProviderTokens from "./ApnsProviderTokens.ts";

const decodeRequest = Schema.decodeUnknownSync(RelayAgentActivityRequest);

const layerTest = ApnsClient.layer.pipe(
  Layer.provide(ApnsProviderTokens.layer),
  Layer.provide(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("unexpected APNs HTTP request")),
    ),
  ),
);

describe("ApnsClient", () => {
  const now = DateTime.makeUnsafe(0);
  const state: RelayAgentActivityAggregateState = {
    title: "Boops",
    subtitle: "Agent work in progress",
    activeCount: 1,
    updatedAt: DateTime.formatIso(now),
    activities: [
      {
        environmentId: EnvironmentId.make("env"),
        threadId: ThreadId.make("thread"),
        projectTitle: "Project",
        threadTitle: "Thread",
        modelTitle: "gpt-5.4",
        phase: "running" as const,
        status: "Working",
        updatedAt: DateTime.formatIso(now),
        deepLink: "/",
      },
    ],
  };

  it.effect("builds a high-priority alerting update payload when an alert is attached", () =>
    Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const request = apns.makeLiveActivityRequest({
        event: "update",
        token: "token",
        state,
        alert: { title: "Thread", body: "Approval: Project" },
        nowEpochSeconds: Math.floor(now.epochMilliseconds / 1_000),
        nowIso: DateTime.formatIso(now),
      });

      expect(request.priority).toBe("10");
      expect(request.payload).toMatchObject({
        aps: {
          event: "update",
          alert: {
            title: "Thread",
            body: "Approval: Project",
            sound: "default",
          },
        },
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("builds an end payload with a dismissal date", () =>
    Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const request = apns.makeLiveActivityRequest({
        event: "end",
        token: "token",
        state,
        nowEpochSeconds: Math.floor(now.epochMilliseconds / 1_000),
        nowIso: DateTime.formatIso(now),
      });

      expect(request.priority).toBe("10");
      expect(request.payload).toMatchObject({
        aps: {
          event: "end",
          "dismissal-date": 300,
        },
      });

      const contentless = apns.makeLiveActivityRequest({
        event: "end",
        token: "token",
        state: null,
        nowEpochSeconds: Math.floor(now.epochMilliseconds / 1_000),
        nowIso: DateTime.formatIso(now),
      });
      expect(contentless.payload).toMatchObject({
        aps: {
          event: "end",
          "dismissal-date": 15,
        },
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("puts remote routing metadata only in Expo's body field", () =>
    Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const request = apns.makePushNotificationRequest({
        token: "push-token",
        notification: {
          title: "Thread",
          body: "Input: Project",
          environmentId: "env",
          threadId: "thread",
          deepLink: "/threads/env/thread",
        },
      });

      expect(request.priority).toBe("10");
      expect(request.payload).toEqual({
        aps: {
          alert: {
            title: "Thread",
            body: "Input: Project",
          },
          sound: "default",
          "thread-id": "env/thread",
          "content-available": 1,
        },
        body: {
          environmentId: "env",
          threadId: "thread",
          deepLink: "/threads/env/thread",
        },
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("wakes the app only for pushes that open a thread", () =>
    Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const request = apns.makePushNotificationRequest({
        token: "push-token",
        notification: {
          title: "Boops",
          body: "Something changed",
          environmentId: "env",
          threadId: "relay-other-thread",
          deepLink: "/settings",
        },
      });

      expect(request.payload).toMatchObject({
        aps: expect.not.objectContaining({ "content-available": 1 }),
      });
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect.each([
    { request: undefined, category: undefined },
    { request: { kind: "approval", requestId: "request-1" }, category: "boops_approval" },
    {
      request: { kind: "text", requestId: "request-1", questionId: "q1" },
      category: "boops_reply",
    },
  ] as const)(
    "marks a bot message push mutable, hands the extension its ciphertext, and categorizes $category",
    ({ request, category }) =>
      Effect.gen(function* () {
        const apns = yield* ApnsClient.ApnsClient;
        const message = {
          senderId: "bot-ada",
          senderName: "Ada",
          ciphertext: "sealed-for-device-1",
          ...(request === undefined ? {} : { request: decodeRequest(request) }),
        };
        const pushRequest = apns.makePushNotificationRequest({
          token: "push-token",
          notification: {
            title: "Ada",
            body: "Sent you a message",
            environmentId: "env",
            threadId: "thread",
            deepLink: "/threads/env/thread",
            phase: "completed",
            updatedAt: DateTime.formatIso(now),
            message,
          },
        });

        expect(pushRequest.payload).toEqual({
          aps: {
            alert: { title: "Ada", body: "Sent you a message" },
            sound: "default",
            "thread-id": "env/thread",
            "content-available": 1,
            "mutable-content": 1,
            "interruption-level": "active",
            ...(category === undefined ? {} : { category }),
          },
          body: {
            environmentId: "env",
            threadId: "thread",
            deepLink: "/threads/env/thread",
            message,
          },
        });
      }).pipe(Effect.provide(layerTest)),
  );

  it.effect.each([
    { label: "a status alert", message: undefined },
    {
      label: "a bot message, dropping its ciphertext",
      message: { senderId: "bot-ada", senderName: "界".repeat(200), ciphertext: "c".repeat(2_048) },
    },
    {
      label: "an answerable bot question, dropping its ciphertext",
      message: {
        senderId: "bot-ada",
        senderName: "界".repeat(200),
        ciphertext: "c".repeat(2_048),
        request: decodeRequest({
          kind: "text",
          requestId: "r".repeat(256),
          questionId: "q".repeat(256),
        }),
      },
    },
  ])("fits long routing metadata in $label within the APNs 4096-byte limit", ({ message }) =>
    Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const environmentId = "é".repeat(191);
      const threadId = "t".repeat(512);
      const notification = sanitizeApnsNotificationPayload({
        title: "界".repeat(120),
        body: "界".repeat(120),
        environmentId,
        threadId,
        deepLink: `/threads/${encodeURIComponent(environmentId)}/${threadId}`,
        ...(message === undefined ? {} : { message }),
      });
      const request = apns.makePushNotificationRequest({ token: "push-token", notification });

      expect(
        new TextEncoder().encode(JSON.stringify(request.payload)).byteLength,
      ).toBeLessThanOrEqual(4096);
      expect(request.payload).toMatchObject({
        body: {
          environmentId,
          threadId,
          deepLink: notification.deepLink,
          ...(message === undefined
            ? {}
            : { message: { senderId: "bot-ada", senderName: notification.message?.senderName } }),
        },
      });
      expect(
        (request.payload as { body: { message?: { ciphertext?: string } } }).body.message
          ?.ciphertext,
      ).toBeUndefined();
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("shortens multibyte row titles so Live Activity updates fit within 4096 bytes", () =>
    Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const longState = sanitizeAgentActivityAggregateState({
        ...state,
        activeCount: 5,
        activities: ["a", "b", "c", "d", "e"].map((id) => ({
          ...state.activities[0]!,
          threadId: ThreadId.make(id),
          projectTitle: "界".repeat(200),
          threadTitle: "界".repeat(200),
        })),
      });
      const request = apns.makeLiveActivityRequest({
        event: "update",
        token: "token",
        state: longState,
        alert: { title: "界".repeat(120), body: "界".repeat(120) },
        nowEpochSeconds: Math.floor(now.epochMilliseconds / 1_000),
        nowIso: DateTime.formatIso(now),
      });

      expect(
        new TextEncoder().encode(JSON.stringify(request.payload)).byteLength,
      ).toBeLessThanOrEqual(4096);
      const payload = request.payload as { aps: { "content-state": { props: string } } };
      const sent = JSON.parse(payload.aps["content-state"].props) as typeof longState;
      expect(sent.activities.map((row) => row.threadId)).toEqual(["a", "b", "c", "d", "e"]);
      expect(sent.activities[0]?.threadTitle).toMatch(/^界+\.\.\.$/);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("fits Live Activity updates at every sanitizer cap within 4096 bytes", () =>
    Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const ids = ["a", "b", "c", "d", "e"];
      const cappedState = sanitizeAgentActivityAggregateState({
        ...state,
        activeCount: 5,
        activities: ids.map((id) => ({
          ...state.activities[0]!,
          threadId: ThreadId.make(id),
          projectTitle: "界".repeat(120),
          threadTitle: "界".repeat(120),
          deepLink: `/${"d".repeat(511)}`,
        })),
      });
      const alert = {
        title: "界".repeat(120),
        body: `Working: ${"界".repeat(120)}`,
      };

      for (const event of ["update"] as const) {
        const request = apns.makeLiveActivityRequest({
          event,
          token: "token",
          state: cappedState,
          alert,
          nowEpochSeconds: Math.floor(now.epochMilliseconds / 1_000),
          nowIso: DateTime.formatIso(now),
        });

        expect(
          new TextEncoder().encode(JSON.stringify(request.payload)).byteLength,
        ).toBeLessThanOrEqual(4096);
        const payload = request.payload as { aps: { "content-state": { props: string } } };
        const sent = JSON.parse(payload.aps["content-state"].props) as typeof cappedState;
        expect(sent.activities.length).toBeGreaterThan(0);
        expect(sent.activities.map((row) => row.threadId)).toEqual(
          ids.slice(0, sent.activities.length),
        );
      }
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("reuses the signed provider JWT across pushes within the reuse window", () => {
    ApnsProviderTokens.__resetApnsProviderTokenCacheForTest();
    const { privateKey } = NodeCrypto.generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const credentials = {
      teamId: "team-jwt-cache",
      keyId: "key-jwt-cache",
      privateKey: Redacted.make(privateKey),
      bundleId: "com.t3tools.test",
      environment: "sandbox",
    } satisfies ApnsCredentials;
    const authorizations: Array<string> = [];
    const pushTypes: Array<string> = [];
    const capturingHttpClient = HttpClient.make((request) => {
      authorizations.push(request.headers.authorization ?? "");
      pushTypes.push(request.headers["apns-push-type"] ?? "");
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response("", { status: 200, headers: { "apns-id": "apns-id-1" } }),
        ),
      );
    });
    const layer = ApnsClient.layer.pipe(
      Layer.provide(ApnsProviderTokens.layer),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, capturingHttpClient)),
    );

    return Effect.gen(function* () {
      const apns = yield* ApnsClient.ApnsClient;
      const request = apns.makePushNotificationRequest({
        token: "push-token",
        notification: {
          title: "Thread",
          body: "Input: Project",
          environmentId: "env",
          threadId: "thread",
          deepLink: "/threads/env/thread",
        },
      });
      const send = (issuedAtUnixSeconds: number) =>
        apns.sendPushNotificationRequest({ credentials, request, issuedAtUnixSeconds });

      const window = ApnsProviderTokens.APNS_JWT_REUSE_SECONDS;
      yield* send(window + 10);
      yield* send(window * 2 - 1);
      yield* send(window * 2);

      expect(authorizations).toHaveLength(3);
      expect(authorizations[1]).toBe(authorizations[0]);
      expect(authorizations[2]).not.toBe(authorizations[0]);
      // A bot widget refresh wakes the app silently.
      yield* apns.sendPushNotificationRequest({
        credentials,
        request: { token: "push-token", priority: "5", pushType: "background", payload: {} },
        issuedAtUnixSeconds: window * 2,
      });
      expect(pushTypes).toEqual(["alert", "alert", "alert", "background"]);
      ApnsProviderTokens.__resetApnsProviderTokenCacheForTest();
    }).pipe(Effect.provide(layer));
  });
});
