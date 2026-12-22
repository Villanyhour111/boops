import { useAtomValue } from "@effect/atom-react";
import {
  createHomeFeedEnvironmentAtoms,
  mergeHomeFeeds,
} from "@t3tools/client-runtime/state/homeFeed";
import type { EnvironmentId, HomeFeedCard, HomeFeedChange } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { useAtomCommand } from "./use-atom-command";

const homeFeedEnvironment = createHomeFeedEnvironmentAtoms(connectionAtomRuntime);

export interface EnvironmentHomeFeedCard {
  readonly environmentId: EnvironmentId;
  readonly card: HomeFeedCard;
}

const allHomeFeedsAtom = Atom.make((get) => {
  const feeds: EnvironmentHomeFeedCard[][] = [];
  const environmentIds: EnvironmentId[] = [];
  const errors: string[] = [];
  let lastRefreshAt: string | null = null;
  let nextRefreshAt: string | null = null;
  let pending = false;
  for (const environmentId of get(environmentPresentations.presentationsAtom).keys()) {
    const result = get(homeFeedEnvironment.feed({ environmentId, input: {} }));
    if (result._tag === "Failure") {
      const error = Cause.squash(result.cause);
      errors.push(
        error instanceof Error && error.message.trim()
          ? error.message
          : "The environment request failed.",
      );
    }
    const snapshot = AsyncResult.getOrElse(result, () => null);
    if (snapshot === null) {
      pending ||= result._tag !== "Failure";
      continue;
    }
    environmentIds.push(environmentId);
    feeds.push(snapshot.cards.map((card) => ({ environmentId, card })));
    if (snapshot.lastRefreshAt !== null && (lastRefreshAt ?? "") < snapshot.lastRefreshAt)
      lastRefreshAt = snapshot.lastRefreshAt;
    if (
      snapshot.nextRefreshAt !== null &&
      (nextRefreshAt === null || snapshot.nextRefreshAt < nextRefreshAt)
    )
      nextRefreshAt = snapshot.nextRefreshAt;
  }
  const cards = mergeHomeFeeds(feeds);
  return {
    cards,
    lastRefreshAt,
    nextRefreshAt,
    environmentIds,
    loaded: !pending,
    // Only when no environment could answer; one that can't is left out of the others' feeds.
    error: feeds.length === 0 && !pending ? (errors[0] ?? null) : null,
  };
}).pipe(Atom.withLabel("mobile-home-feed:all"));

/** Every connected environment's home feed as one list, live from `homeFeed.subscribe`. */
export function useAllHomeFeeds() {
  return useAtomValue(allHomeFeedsAtom);
}

const updatableEnvironmentIdsAtom = Atom.make(
  (get) =>
    new Set(
      get(allHomeFeedsAtom).environmentIds.filter((environmentId) =>
        get(homeFeedEnvironment.update.permissionAtom(environmentId)),
      ),
    ),
).pipe(Atom.withLabel("mobile-home-feed:updatable"));

/** Acts on cards, each on its own environment; `update` resolves true once the server applied it. */
export function useHomeFeedUpdates() {
  const updatable = useAtomValue(updatableEnvironmentIdsAtom);
  const run = useAtomCommand(homeFeedEnvironment.update, "Could not update the card");
  return {
    canUpdate: (environmentId: EnvironmentId) => updatable.has(environmentId),
    update: async (item: EnvironmentHomeFeedCard, change: HomeFeedChange) => {
      const { environmentId, card } = item;
      const result = await run({ environmentId, input: { cardId: card.id, change } });
      return result._tag === "Success";
    },
  };
}

// Only environments whose feed loaded; an older server has no home feed to refresh or schedule.
const refreshableEnvironmentIdsAtom = Atom.make((get) =>
  get(allHomeFeedsAtom).environmentIds.filter((environmentId) =>
    get(homeFeedEnvironment.refresh.permissionAtom(environmentId)),
  ),
).pipe(Atom.withLabel("mobile-home-feed:refreshable"));

/**
 * Asks every bot on each environment for cards now, or null when no environment allows it.
 * Resolves the number of bots asked, or null when every environment failed.
 */
export function useRefreshHomeFeeds() {
  const environmentIds = useAtomValue(refreshableEnvironmentIdsAtom);
  const run = useAtomCommand(homeFeedEnvironment.refresh, "Could not check in with the bots");
  return environmentIds.length === 0
    ? null
    : async () => {
        const results = await Promise.all(
          environmentIds.map((environmentId) => run({ environmentId, input: {} })),
        );
        const asked = results.flatMap((result) =>
          result._tag === "Success" ? [result.value.pinged] : [],
        );
        return asked.length === 0 ? null : asked.reduce((sum, pinged) => sum + pinged, 0);
      };
}

const checkInSettingsAtom = Atom.make((get) => {
  const feedEnvironmentIds = new Set(get(allHomeFeedsAtom).environmentIds);
  return [...get(environmentServerConfigsAtom)].flatMap(([environmentId, config]) =>
    feedEnvironmentIds.has(environmentId) &&
    get(serverEnvironment.updateSettings.permissionAtom(environmentId))
      ? [{ environmentId, times: config.settings.homeFeedRefreshTimes }]
      : [],
  );
}).pipe(Atom.withLabel("mobile-home-feed:check-in-settings"));

/** The check-in times of each environment this client may change, and the way to set them all. */
export function useHomeFeedCheckIns() {
  const environments = useAtomValue(checkInSettingsAtom);
  const updateSettings = useAtomCommand(
    serverEnvironment.updateSettings,
    "Could not save check-ins",
  );
  return {
    times: environments.map((environment) => environment.times),
    setTimes: (times: ReadonlyArray<string>) => {
      for (const { environmentId } of environments)
        void updateSettings({ environmentId, input: { patch: { homeFeedRefreshTimes: times } } });
    },
  };
}
