import { WS_METHODS, type HomeFeedCard } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The home feed of an environment, and the ways a person acts on its cards. */
export function createHomeFeedEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Read as `feed({ environmentId, input: {} })`. */
    feed: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:home-feed",
      tag: WS_METHODS.homeFeedSubscribe,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:home-feed:update",
      tag: WS_METHODS.homeFeedUpdate,
    }),
    refresh: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:home-feed:refresh",
      tag: WS_METHODS.homeFeedRefresh,
    }),
  };
}

export type SnoozeChoice = "hour" | "evening" | "tomorrow";

export const SNOOZE_CHOICES: ReadonlyArray<{
  readonly choice: SnoozeChoice;
  readonly label: string;
}> = [
  { choice: "hour", label: "In an hour" },
  { choice: "evening", label: "This evening" },
  { choice: "tomorrow", label: "Tomorrow morning" },
];

/** When a snoozed card comes back, in the viewer's local time. */
export function snoozeUntil(choice: SnoozeChoice, now: DateTime.Zoned): string {
  if (choice === "hour") return DateTime.formatIso(DateTime.toUtc(DateTime.add(now, { hours: 1 })));
  const today = DateTime.toParts(now);
  const at =
    choice === "evening" && today.hour < 18
      ? DateTime.setParts(now, { hour: 18, minute: 0, second: 0, millisecond: 0 })
      : DateTime.setParts(DateTime.add(now, { days: 1 }), {
          hour: 8,
          minute: 0,
          second: 0,
          millisecond: 0,
        });
  return DateTime.formatIso(DateTime.toUtc(at));
}

/** Cards from several environments in one feed: high priority first, then newest change. */
export function mergeHomeFeeds<T extends { readonly card: HomeFeedCard }>(
  feeds: ReadonlyArray<ReadonlyArray<T>>,
): ReadonlyArray<T> {
  return feeds
    .flat()
    .sort(
      (a, b) =>
        (a.card.priority === "high" ? 0 : 1) - (b.card.priority === "high" ? 0 : 1) ||
        Date.parse(b.card.updatedAt) - Date.parse(a.card.updatedAt),
    );
}
