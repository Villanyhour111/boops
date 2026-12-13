/**
 * A bearer credential for the Apple Watch, minted on an environment with this client's session
 * there. The watch reaches the server on its own, without DPoP, so it gets a plain 30-day bearer
 * session limited to reading and operating conversations.
 */
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthGrantScope,
} from "@t3tools/contracts";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import type { Atom } from "effect/reactivity";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { bootstrapRemoteBearerSession } from "../authorization/remote.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import { createEnvironmentCommand } from "./runtime.ts";

const MINT_TIMEOUT_MS = 8_000;
const WATCH_LABEL = "Apple Watch";
const WATCH_SCOPES: ReadonlyArray<AuthGrantScope> = [
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
];

class WatchCredentialError extends Data.TaggedError("WatchCredentialError")<{
  readonly cause: unknown;
}> {
  override get message(): string {
    return "Could not create a credential for the watch.";
  }
}

export interface WatchCredential {
  readonly httpBaseUrl: string;
  /** Reachable off the tailnet and LAN; null when the environment has no T3 Connect tunnel. */
  readonly connectUrl: string | null;
  readonly token: string;
  /** Epoch milliseconds. */
  readonly expiresAt: number;
}

export function createWatchCredentialCommand<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  return createEnvironmentCommand(runtime, {
    label: "environment-data:watch-credential:mint",
    execute: Effect.fn(
      function* (_: void) {
        const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        const prepared = yield* SubscriptionRef.get(supervisor.prepared);
        if (Option.isNone(prepared)) {
          return yield* new WatchCredentialError({ cause: "The environment is not connected." });
        }
        const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
        const remoteAuthorization = yield* Effect.serviceOption(
          RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
        );
        const httpBaseUrl = prepared.value.httpBaseUrl;
        const minted = yield* executeAuthenticatedEnvironmentHttpRequest({
          prepared: prepared.value,
          signer,
          remoteAuthorization,
          group: "auth",
          method: "POST",
          url: (urls) => urls.pairingCredential(),
          timeoutMs: MINT_TIMEOUT_MS,
          request: ({ client, headers }) =>
            client.pairingCredential({
              headers,
              payload: { label: WATCH_LABEL, scopes: WATCH_SCOPES },
            }),
        });
        const session = yield* bootstrapRemoteBearerSession({
          httpBaseUrl,
          credential: minted.credential,
          scopes: WATCH_SCOPES,
          clientMetadata: { label: WATCH_LABEL, deviceType: "unknown" },
          timeoutMs: MINT_TIMEOUT_MS,
        });
        const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
        return {
          httpBaseUrl,
          connectUrl: minted.connectUrl ?? null,
          token: session.access_token,
          expiresAt: now + session.expires_in * 1000,
        } satisfies WatchCredential;
      },
      Effect.mapError((cause) => new WatchCredentialError({ cause })),
    ),
  });
}
