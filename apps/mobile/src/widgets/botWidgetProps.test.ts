import { describe, expect, it } from "vite-plus/test";

import {
  type BotWidgetEntry,
  type BotWidgetProps,
  botWidgetTimelineDates,
  pendingTogglesOf,
  withPendingToggles,
} from "./botWidgetProps";

const entry = (overrides: Partial<BotWidgetEntry>): BotWidgetEntry => ({
  title: "Todo",
  bot: "Bot",
  layouts: {},
  data: null,
  updatedAt: 0,
  url: "boops://",
  promptUrl: "boops://?prompt=",
  ...overrides,
});

describe("bot widget props", () => {
  it("keeps unsaved Home Screen taps on screen over a fresh snapshot", () => {
    const fresh: BotWidgetProps = {
      order: ["e/w"],
      widgets: { "e/w": entry({ data: { tasks: [{ text: "Milk", done: false }] } }) },
    };
    const taps = pendingTogglesOf([
      { props: { pending: [{ ref: "e/w", path: "tasks", index: 0, done: true, at: 2 }] } },
      { props: { pending: [{ ref: "e/w", path: "tasks", index: 0, done: true, at: 2 }] } },
    ]);
    expect(taps).toHaveLength(1);
    const shown = withPendingToggles(fresh, taps);
    expect(shown.widgets["e/w"]!.data).toEqual({ tasks: [{ text: "Milk", done: true }] });
    expect(shown.pending).toEqual(taps);
  });

  it("adds a timeline entry when each widget turns stale", () => {
    const props: BotWidgetProps = {
      order: ["e/a", "e/b"],
      widgets: {
        "e/a": entry({ updatedAt: 0, staleAfterMinutes: 60 }),
        "e/b": entry({ updatedAt: 0, staleAfterMinutes: 5 }),
        "e/c": entry({ updatedAt: 0 }),
      },
    };
    expect(botWidgetTimelineDates(props, 10 * 60_000).map((date) => date.getTime())).toEqual([
      10 * 60_000,
      60 * 60_000 + 1_000,
    ]);
  });
});
