import type { ClientSettings } from "@t3tools/contracts";

// Ids are stored in client settings, so never rename one. Order is the card's and the menu's.
export const THREAD_DETAILS_ITEMS = [
  { id: "identity", label: "Bot", defaultVisible: true },
  { id: "openItems", label: "Open items", defaultVisible: true },
  { id: "automations", label: "Routines", defaultVisible: true },
  { id: "sources", label: "Connected sources", defaultVisible: true },
  { id: "notifications", label: "Notifications", defaultVisible: true },
  { id: "servers", label: "Servers", defaultVisible: true },
  { id: "lineage", label: "Lineage", defaultVisible: true },
  { id: "sideChats", label: "Side chats", defaultVisible: true },
  { id: "usage", label: "Usage limits", defaultVisible: false },
  { id: "context", label: "Context window", defaultVisible: false },
] as const;

export type ThreadDetailsItemId = (typeof THREAD_DETAILS_ITEMS)[number]["id"];
export type ThreadDetailsVisibility = Readonly<Record<ThreadDetailsItemId, boolean>>;

type ThreadDetailsItem = (typeof THREAD_DETAILS_ITEMS)[number];
type ThreadDetailsItemSettings = Pick<
  ClientSettings,
  "threadDetailsItems" | "threadDetailsUsageEnabled"
>;

// People who turned on the retired Labs toggle keep Usage and Context until they change them here.
function defaultVisible(item: ThreadDetailsItem, settings: ThreadDetailsItemSettings) {
  return item.id === "usage" || item.id === "context"
    ? settings.threadDetailsUsageEnabled
    : item.defaultVisible;
}

export function resolveThreadDetailsVisibility(
  settings: ThreadDetailsItemSettings,
): ThreadDetailsVisibility {
  return Object.fromEntries(
    THREAD_DETAILS_ITEMS.map((item) => [
      item.id,
      settings.threadDetailsItems[item.id] ?? defaultVisible(item, settings),
    ]),
  ) as Record<ThreadDetailsItemId, boolean>;
}

/**
 * Whether the bot's identity and call button are on screen in the details card. The header shows
 * them only when they are not, so exactly one of each is visible.
 */
export function threadDetailsShowsIdentity(input: {
  /** The card sits beside the chat; a closed card or one that only opens as a popover does not count. */
  readonly cardShown: boolean;
  readonly visibility: Pick<ThreadDetailsVisibility, "identity">;
  /** A draft has no thread yet, so the card has no bot row for it. */
  readonly isServerThread: boolean;
}) {
  return input.cardShown && input.visibility.identity && input.isServerThread;
}

/** Stores only choices that differ from the default, so a later default change reaches everyone else. */
export function setThreadDetailsItem(
  settings: ThreadDetailsItemSettings,
  item: ThreadDetailsItem,
  visible: boolean,
): ClientSettings["threadDetailsItems"] {
  const { [item.id]: _previous, ...rest } = settings.threadDetailsItems;
  return visible === defaultVisible(item, settings) ? rest : { ...rest, [item.id]: visible };
}

export function isDefaultThreadDetailsVisibility(visibility: ThreadDetailsVisibility) {
  return THREAD_DETAILS_ITEMS.every((item) => visibility[item.id] === item.defaultVisible);
}

/** Also clears the retired Labs flag, so Usage and Context return to off. */
export const RESET_THREAD_DETAILS_ITEMS = {
  threadDetailsItems: {},
  threadDetailsUsageEnabled: false,
} satisfies Partial<ClientSettings>;
