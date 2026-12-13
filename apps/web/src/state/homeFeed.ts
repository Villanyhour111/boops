import { useAtomValue } from "@effect/atom-react";
import {
  createHomeFeedEnvironmentAtoms,
  mergeHomeFeeds,
} from "@t3tools/client-runtime/state/homeFeed";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type HomeFeedCard,
  type HomeFeedChange,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { useServerConfigs } from "./entities";
import { environmentPresentations } from "./presentation";
import { formatEnvironmentQueryError } from "./query";
import { serverEnvironment } from "./server";
import { useEnvironmentsWithScope } from "./session";
import { useAtomCommand } from "./use-atom-command";

const homeFeedEnvironment = createHomeFeedEnvironmentAtoms(connectionAtomRuntime);

export interface HomeFeedEntry {
  readonly environmentId: EnvironmentId;
  /** Whether this client may act on the card's environment. */
  readonly canAct: boolean;
  readonly card: HomeFeedCard;
}

export interface HomeFeedState {
  readonly entries: ReadonlyArray<HomeFeedEntry>;
  /** Every environment answered, with cards or an error. */
  readonly loaded: boolean;
  readonly errors: ReadonlyArray<{ readonly label: string; readonly message: string }>;
  readonly lastRefreshAt: string | null;
  readonly nextRefreshAt: string | null;
  /** Environments this client may ask for a check-in. */
  readonly refreshableEnvironmentIds: ReadonlyArray<EnvironmentId>;
}

const latest = (a: string | null, b: string | null) =>
  a === null ? b : b === null ? a : Date.parse(a) >= Date.parse(b) ? a : b;
const earliest = (a: string | null, b: string | null) =>
  a === null ? b : b === null ? a : Date.parse(a) <= Date.parse(b) ? a : b;

const homeFeedStateAtom = Atom.make((get): HomeFeedState => {
  const feeds: Array<ReadonlyArray<HomeFeedEntry>> = [];
  const errors: Array<{ label: string; message: string }> = [];
  const refreshableEnvironmentIds: Array<EnvironmentId> = [];
  let loaded = true;
  let lastRefreshAt: string | null = null;
  let nextRefreshAt: string | null = null;
  for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
    const canAct = get(homeFeedEnvironment.update.permissionAtom(environmentId));
    const result = get(homeFeedEnvironment.feed({ environmentId, input: {} }));
    const snapshot = AsyncResult.getOrElse(result, () => null);
    if (snapshot === null) {
      if (result._tag === "Failure") {
        errors.push({
          label: presentation.entry.target.label,
          message: formatEnvironmentQueryError(result.cause),
        });
      } else {
        loaded = false;
      }
      continue;
    }
    if (canAct) refreshableEnvironmentIds.push(environmentId);
    feeds.push(snapshot.cards.map((card) => ({ environmentId, canAct, card })));
    lastRefreshAt = latest(lastRefreshAt, snapshot.lastRefreshAt);
    nextRefreshAt = earliest(nextRefreshAt, snapshot.nextRefreshAt);
  }
  return {
    entries: mergeHomeFeeds(feeds),
    loaded,
    errors,
    lastRefreshAt,
    nextRefreshAt,
    refreshableEnvironmentIds,
  };
}).pipe(Atom.withLabel("web-home-feed"));

/** Cards from every environment this client knows, in one feed. */
export function useHomeFeed(): HomeFeedState {
  return useAtomValue(homeFeedStateAtom);
}

function reportFailure(title: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
  const error = squashAtomCommandFailure(result);
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : "An error occurred.",
    }),
  );
}

/** Acting on cards and asking bots for new ones; each toasts its own failure. */
export function useHomeFeedCommands() {
  const runUpdate = useAtomCommand(homeFeedEnvironment.update, { reportFailure: false });
  const runRefresh = useAtomCommand(homeFeedEnvironment.refresh, { reportFailure: false });

  const update = async (entry: HomeFeedEntry, change: HomeFeedChange) => {
    const result = await runUpdate({
      environmentId: entry.environmentId,
      input: { cardId: entry.card.id, change },
    });
    reportFailure("Could not update the card", result);
    return result._tag === "Success";
  };

  /** Hides the card with a way to bring it back. */
  const hide = async (entry: HomeFeedEntry, change: HomeFeedChange, title: string) => {
    if (!(await update(entry, change))) return;
    const id = toastManager.add({
      type: "success",
      title,
      actionProps: {
        children: "Undo",
        onClick: () => {
          toastManager.close(id);
          void update(entry, { type: "restore" });
        },
      },
    });
  };

  /** Resolves the number of bots asked, or null when every environment failed. */
  const refresh = async (environmentIds: ReadonlyArray<EnvironmentId>) => {
    const results = await Promise.all(
      environmentIds.map((environmentId) => runRefresh({ environmentId, input: {} })),
    );
    let pinged = 0;
    let succeeded = false;
    for (const result of results) {
      if (result._tag === "Success") {
        succeeded = true;
        pinged += result.value.pinged;
      } else {
        reportFailure("Could not ask for updates", result);
      }
    }
    return succeeded ? pinged : null;
  };

  return { update, hide, refresh };
}

/** Check-in times of each environment showing a feed, and a way to set them on all of them. */
export function useHomeFeedRefreshTimes(environmentIds: ReadonlyArray<EnvironmentId>) {
  const configs = useServerConfigs();
  const runUpdateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const canWrite = useEnvironmentsWithScope(
    environmentIds.map((environmentId) => ({ environmentId })),
    AuthSettingsWriteScope,
  );
  const writable = environmentIds.filter(
    (environmentId) => configs.has(environmentId) && canWrite.has(environmentId),
  );
  const times = writable.flatMap((environmentId) => {
    const settings = configs.get(environmentId)?.settings;
    return settings ? [settings.homeFeedRefreshTimes] : [];
  });
  const setTimes = async (homeFeedRefreshTimes: ReadonlyArray<string>) => {
    const results = await Promise.all(
      writable.map((environmentId) =>
        runUpdateSettings({ environmentId, input: { patch: { homeFeedRefreshTimes } } }),
      ),
    );
    for (const result of results) reportFailure("Could not change check-in times", result);
  };
  return { times, setTimes, editable: writable.length > 0 };
}
