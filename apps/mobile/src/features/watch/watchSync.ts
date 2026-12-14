import { deriveBotList } from "@t3tools/client-runtime/state/bot-list";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { createWatchCredentialCommand } from "@t3tools/client-runtime/state/watch-credential";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as SecureStore from "expo-secure-store";
import { AppState, Platform } from "react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { isWatchSupported, updateWatchContext } from "../../native/watchBridge";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import {
  buildWatchContext,
  needsNewWatchCredential,
  type StoredWatchCredential,
  type WatchEnvironment,
} from "./watchContext";

// Thread shells change on every reply; the watch only cares about bots and environments.
const SYNC_DEBOUNCE_MS = 2_000;
const PROBE_TIMEOUT_MS = 5_000;

const mintWatchCredential = createWatchCredentialCommand(connectionAtomRuntime);

const credentialKey = (environmentId: EnvironmentId) =>
  `t3code.watch-credential.${environmentId.replace(/[^A-Za-z0-9._-]/g, "_")}`;

async function readCredential(environmentId: EnvironmentId): Promise<StoredWatchCredential | null> {
  const raw = await SecureStore.getItemAsync(credentialKey(environmentId));
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredWatchCredential>;
    // Credentials stored before `connectUrl` existed are re-minted to learn it.
    return typeof parsed.token === "string" &&
      typeof parsed.httpBaseUrl === "string" &&
      typeof parsed.expiresAt === "number" &&
      (typeof parsed.connectUrl === "string" || parsed.connectUrl === null)
      ? {
          token: parsed.token,
          httpBaseUrl: parsed.httpBaseUrl,
          connectUrl: parsed.connectUrl,
          expiresAt: parsed.expiresAt,
        }
      : null;
  } catch {
    return null;
  }
}

/** False only when the server says the token is no longer a session; offline keeps it. */
async function stillAccepted(credential: StoredWatchCredential): Promise<boolean> {
  try {
    const response = await fetch(new URL("/api/auth/session", credential.httpBaseUrl), {
      headers: { authorization: `Bearer ${credential.token}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.status !== 401;
  } catch {
    return true;
  }
}

function connectedEnvironments(): ReadonlyArray<WatchEnvironment> {
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  return [...presentations.entries()].flatMap(([environmentId, presentation]) =>
    presentation.connection.phase === "connected"
      ? [
          {
            environmentId,
            label: presentation.entry.target.label,
            httpBaseUrl: Option.match(presentation.entry.profile, {
              onNone: () => null,
              onSome: (profile) =>
                profile._tag === "BearerConnectionProfile" ? profile.httpBaseUrl : null,
            }),
            viaConnect:
              presentation.entry.target._tag === "RelayConnectionTarget" ||
              Option.exists(
                presentation.entry.profile,
                (profile) =>
                  profile._tag === "BearerConnectionProfile" &&
                  profile.authorization === "t3-connect",
              ),
          },
        ]
      : [],
  );
}

/**
 * Keeps the paired Apple Watch's application context current: each connected environment, a
 * watch-only bearer credential for it, and its bots. App-lifetime; iOS with a watch only.
 */
export function installWatchSync(): () => void {
  if (Platform.OS !== "ios") return () => {};
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let rerun = false;
  let lastSent: string | null = null;
  // Each credential is probed once per launch; a revoked one is re-minted.
  const probed = new Set<EnvironmentId>();
  // A tunnel that is down at mint time gives no Connect URL either; ask once per launch.
  const askedForConnectUrl = new Set<EnvironmentId>();

  const credentialFor = async ({
    environmentId,
    viaConnect,
  }: WatchEnvironment): Promise<StoredWatchCredential | null> => {
    let stored = await readCredential(environmentId);
    if (stored !== null && !probed.has(environmentId)) {
      probed.add(environmentId);
      if (!(await stillAccepted(stored))) stored = null;
    }
    const expectConnectUrl = viaConnect && !askedForConnectUrl.has(environmentId);
    if (!needsNewWatchCredential(stored, Date.now(), expectConnectUrl)) return stored;
    askedForConnectUrl.add(environmentId);
    const minted = await mintWatchCredential.run(appAtomRegistry, {
      environmentId,
      input: undefined,
    });
    if (minted._tag !== "Success") {
      // Member sessions cannot mint; the watch just does not get this environment.
      if (__DEV__) console.warn("[watch] no credential", squashAtomCommandFailure(minted));
      return stored;
    }
    await SecureStore.setItemAsync(credentialKey(environmentId), JSON.stringify(minted.value));
    probed.add(environmentId);
    return minted.value;
  };

  const run = async () => {
    if (!isWatchSupported()) return;
    const environments = connectedEnvironments();
    const credentials = new Map<EnvironmentId, StoredWatchCredential>();
    for (const environment of environments) {
      const credential = await credentialFor(environment);
      if (credential !== null) credentials.set(environment.environmentId, credential);
    }
    if (disposed) return;
    const bots = deriveBotList({
      projects: appAtomRegistry.get(environmentProjects.projectsAtom),
      threads: appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom),
      machineLabels: new Map(),
    });
    const json = JSON.stringify(buildWatchContext({ environments, bots, credentials }));
    if (json === lastSent) return;
    await updateWatchContext(json);
    lastSent = json;
  };

  const flush = () => {
    timer = null;
    if (disposed) return;
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    void run()
      .catch((error: unknown) => {
        if (__DEV__) console.warn("[watch] sync failed", error);
      })
      .finally(() => {
        running = false;
        if (rerun) {
          rerun = false;
          schedule();
        }
      });
  };

  function schedule() {
    if (disposed || AppState.currentState !== "active") return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, SYNC_DEBOUNCE_MS);
  }

  const unsubscribers = [
    appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, schedule, {
      immediate: true,
    }),
    appAtomRegistry.subscribe(environmentProjects.projectsAtom, schedule),
    appAtomRegistry.subscribe(environmentThreadShells.quietThreadShellsAtom, schedule),
  ];
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") schedule();
  });
  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    for (const unsubscribe of unsubscribers) unsubscribe();
    appState.remove();
  };
}
