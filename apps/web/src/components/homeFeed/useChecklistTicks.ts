import type { HomeFeedChange, HomeFeedResponse } from "@t3tools/contracts";
import { useState } from "react";

import type { HomeFeedEntry } from "~/state/homeFeed";

/** A checklist card's ticked items, and a way to tick one that shows before the server answers. */
export function useChecklistTicks(
  entry: HomeFeedEntry,
  itemCount: number,
  update: (entry: HomeFeedEntry, change: HomeFeedChange) => Promise<boolean>,
) {
  const response = entry.card.response;
  // The next snapshot replaces a pending tick with the server's record.
  const [pending, setPending] = useState<{
    readonly over: HomeFeedResponse | null;
    readonly items: ReadonlyArray<number>;
  } | null>(null);
  const checked = new Set(
    pending !== null && pending.over === response
      ? pending.items
      : response?.type === "checked"
        ? response.items
        : [],
  );
  const toggle = (index: number, on: boolean) => {
    const items = Array.from({ length: itemCount }, (_, itemIndex) => itemIndex).filter(
      (itemIndex) => (itemIndex === index ? on : checked.has(itemIndex)),
    );
    setPending({ over: response, items });
    void update(entry, { type: "respond", response: { type: "checked", items } });
  };
  return { checked, toggle };
}

/** Where a card sits on the home feed, so other views can link straight to it. */
export function homeFeedCardAnchor(entry: Pick<HomeFeedEntry, "environmentId" | "card">) {
  return `home-card-${entry.environmentId}-${entry.card.id}`;
}
