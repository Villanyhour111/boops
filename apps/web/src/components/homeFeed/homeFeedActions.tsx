import { SNOOZE_CHOICES, snoozeUntil } from "@t3tools/client-runtime/state/homeFeed";
import type { HomeFeedChange, HomeFeedResponse } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useState } from "react";

import type { HomeFeedEntry } from "~/state/homeFeed";

import { MenuItem } from "../ui/menu";

/** What a card's controls need; `hide` offers an undo toast that restores the card. */
export interface HomeFeedUpdateActions {
  readonly update: (entry: HomeFeedEntry, change: HomeFeedChange) => Promise<boolean>;
  readonly hide: (entry: HomeFeedEntry, change: HomeFeedChange, title: string) => Promise<void>;
}

export function markDone(entry: HomeFeedEntry, hide: HomeFeedUpdateActions["hide"]) {
  return hide(entry, { type: "respond", response: { type: "done" } }, "Marked done");
}

function snoozeChange(choice: (typeof SNOOZE_CHOICES)[number]["choice"]): HomeFeedChange {
  const now = DateTime.makeZonedUnsafe(Date.now(), { timeZone: DateTime.zoneMakeLocal() });
  return { type: "snooze", until: snoozeUntil(choice, now) };
}

export function SnoozeItems(props: {
  readonly entry: HomeFeedEntry;
  readonly hide: HomeFeedUpdateActions["hide"];
}) {
  return SNOOZE_CHOICES.map(({ choice, label }) => (
    <MenuItem
      key={choice}
      onClick={() => void props.hide(props.entry, snoozeChange(choice), "Snoozed")}
    >
      {label}
    </MenuItem>
  ));
}

/** Sends a response once at a time; the card shows the server's record once it lands. */
export function useRespond(entry: HomeFeedEntry, update: HomeFeedUpdateActions["update"]) {
  const [sending, setSending] = useState(false);
  const respond = async (response: HomeFeedResponse) => {
    setSending(true);
    const sent = await update(entry, { type: "respond", response });
    setSending(false);
    return sent;
  };
  return { sending, respond };
}
