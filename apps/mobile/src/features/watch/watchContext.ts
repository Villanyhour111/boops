import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import type { EnvironmentId } from "@t3tools/contracts";

const MAX_BOTS = 12;
const DAY_MS = 24 * 60 * 60 * 1_000;
// Re-mint well before expiry: the watch may not hear from the phone for days.
const RENEW_BEFORE_MS = 3 * DAY_MS;

export interface StoredWatchCredential {
  readonly httpBaseUrl: string;
  readonly connectUrl: string | null;
  readonly token: string;
  /** Epoch milliseconds. */
  readonly expiresAt: number;
}

export interface WatchEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** The URL the phone currently reaches the environment at; null when only relay knows it. */
  readonly httpBaseUrl: string | null;
}

/** What the watch app decodes from the application context. Keep in step with the Swift side. */
export interface WatchContext {
  readonly version: 1;
  readonly environments: ReadonlyArray<{
    readonly environmentId: string;
    readonly label: string;
    readonly httpBaseUrl: string;
    /** Tried first: it reaches the environment from any network. */
    readonly connectUrl: string | null;
    readonly token: string;
    readonly bots: ReadonlyArray<{
      readonly projectId: string;
      readonly threadId: string;
      readonly name: string;
      readonly avatar: string | null;
    }>;
  }>;
}

export function needsNewWatchCredential(
  stored: StoredWatchCredential | null,
  now: number,
): boolean {
  return stored === null || stored.expiresAt - now < RENEW_BEFORE_MS;
}

/**
 * Each environment the watch can call into, with its bots most recently active first. `bots`
 * arrives sorted by activity; environments without a credential are left out.
 */
export function buildWatchContext(input: {
  readonly environments: ReadonlyArray<WatchEnvironment>;
  readonly bots: ReadonlyArray<BotRow>;
  readonly credentials: ReadonlyMap<EnvironmentId, StoredWatchCredential>;
}): WatchContext {
  return {
    version: 1,
    environments: input.environments.flatMap((environment) => {
      const credential = input.credentials.get(environment.environmentId);
      if (credential === undefined) return [];
      const bots = input.bots
        .filter((bot) => bot.environmentId === environment.environmentId)
        .flatMap((bot) =>
          bot.mainThreadId === null
            ? []
            : [
                {
                  projectId: bot.projectId,
                  threadId: bot.mainThreadId,
                  name: bot.name,
                  avatar: null,
                },
              ],
        )
        .slice(0, MAX_BOTS);
      return [
        {
          environmentId: environment.environmentId,
          label: environment.label,
          httpBaseUrl: environment.httpBaseUrl ?? credential.httpBaseUrl,
          connectUrl: credential.connectUrl,
          token: credential.token,
          bots,
        },
      ];
    }),
  };
}
