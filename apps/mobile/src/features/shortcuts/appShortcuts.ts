import type { Action } from "expo-quick-actions";
import type { BotRow } from "@t3tools/client-runtime/state/bot-list";

const MAX_BOT_SHORTCUTS = 3;

const NEW_TASK_SHORTCUT_ID = "new-task";
const NEW_TASK_SHORTCUT_HREF = "/new";

const SHORTCUT_ICON = "shortcut_icon";

const THREAD_SHORTCUT_HREF_PATTERN = /^\/threads\/[^/?#]+\/[^/?#]+$/;

type ShortcutBot = Pick<BotRow, "environmentId" | "name" | "mainThreadId" | "pinnedAt">;

/** Launcher shortcuts survive updates; allowlist destinations so malformed or stale paths cannot navigate. */
export function shortcutHref(action: Action): string | null {
  const href = action.params?.href;
  if (typeof href !== "string") {
    return null;
  }

  return href === NEW_TASK_SHORTCUT_HREF || THREAD_SHORTCUT_HREF_PATTERN.test(href) ? href : null;
}

/**
 * "New task", then pinned bots in pin order, or the most recently active when none is pinned.
 * `bots` arrives sorted by activity; a bot without a conversation yet has no thread to open.
 */
export function buildShortcutActions(bots: ReadonlyArray<ShortcutBot>): Action[] {
  const reachable = bots.flatMap((bot) =>
    bot.mainThreadId === null ? [] : [{ ...bot, mainThreadId: bot.mainThreadId }],
  );
  const pinned = reachable
    .filter((bot) => bot.pinnedAt !== null)
    .sort((a, b) => (a.pinnedAt ?? "").localeCompare(b.pinnedAt ?? ""));
  return [
    {
      id: NEW_TASK_SHORTCUT_ID,
      title: "New task",
      icon: SHORTCUT_ICON,
      params: { href: NEW_TASK_SHORTCUT_HREF },
    },
    ...(pinned.length > 0 ? pinned : reachable).slice(0, MAX_BOT_SHORTCUTS).map((bot): Action => {
      const href = `/threads/${encodeURIComponent(bot.environmentId)}/${encodeURIComponent(bot.mainThreadId)}`;
      // URI-encoded hrefs avoid env/thread id collisions that plain hyphen joins allow.
      return {
        id: `thread:${href}`,
        title: bot.name.trim() || "Bot",
        icon: SHORTCUT_ICON,
        params: { href },
      };
    }),
  ];
}
