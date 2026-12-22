import {
  EnvironmentId,
  HomeFeedCardId,
  ProjectId,
  ThreadId,
  type HomeFeedCard,
  type HomeFeedCardContent,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { BotRow } from "./botList.ts";
import {
  deriveHomeBriefing,
  FIRST_HOME_TURN,
  orderHomeLine,
  passHomeTurn,
} from "./homeBriefing.ts";

const laptop = EnvironmentId.make("laptop");
const now = Date.parse("2026-12-20T12:00:00.000Z");

const entry = (
  id: string,
  bot: string,
  content: HomeFeedCardContent,
  overrides: Partial<HomeFeedCard> = {},
) => ({
  environmentId: laptop,
  card: {
    id: HomeFeedCardId.make(id),
    projectId: ProjectId.make(bot),
    key: id,
    content,
    priority: "normal",
    createdAt: "2026-12-20T08:00:00.000Z",
    updatedAt: "2026-12-20T08:00:00.000Z",
    expiresAt: "2026-12-22T08:00:00.000Z",
    snoozedUntil: null,
    dismissedAt: null,
    response: null,
    respondedAt: null,
    ...overrides,
  } as HomeFeedCard,
});

const bot = (id: string, overrides: Partial<BotRow> = {}): BotRow => ({
  key: `laptop:${id}`,
  environmentId: laptop,
  machineLabel: null,
  projectId: ProjectId.make(id),
  name: id,
  avatar: null,
  mainThreadId: null,
  lastMessagePreview: null,
  lastMessageFromUser: false,
  status: "idle",
  waiting: null,
  unread: false,
  lastActivityAt: "2026-12-20T08:00:00.000Z",
  activityThreadCount: 0,
  madeBy: null,
  pinnedAt: null,
  ...overrides,
});

const question = { type: "question", title: "Which one?" } as const;

describe("deriveHomeBriefing", () => {
  it("sorts cards into what to answer, do and read", () => {
    const briefing = deriveHomeBriefing({
      now,
      bots: [],
      entries: [
        entry("q", "a", question),
        entry("offer", "b", { type: "suggestion", title: "Shall I?" }),
        entry("event", "a", { type: "event", title: "Run", at: "2026-12-21T08:00:00.000Z" }),
        entry("note", "a", { type: "note", title: "FYI" }),
        entry("link", "a", { type: "link", title: "Read", url: "https://x.test" }),
        entry("metric", "a", { type: "metric", title: "Bills", value: "9" }),
      ],
    });
    expect(briefing.line.map((standing) => standing.key)).toEqual(["laptop:a", "laptop:b"]);
    expect(briefing.tasks.map((task) => task.entry.card.id)).toEqual(["event"]);
    expect(briefing.notes.map((note) => note.card.id)).toEqual(["note", "link"]);
    expect(briefing.tiles.map((tile) => tile.card.id)).toEqual(["metric"]);
  });

  it("lines bots up by importance, then by who has waited longest", () => {
    const { line, working } = deriveHomeBriefing({
      now,
      bots: [
        bot("blocked", {
          status: "needs-you",
          waiting: {
            threadId: ThreadId.make("t"),
            preview: "Merge it?",
            since: "2026-12-20T07:00:00.000Z",
          },
        }),
        bot("asker", { status: "working" }),
        bot("busy", { status: "working" }),
      ],
      entries: [
        entry("late", "asker", question, { createdAt: "2026-12-20T09:00:00.000Z" }),
        entry("early", "asker", question, { createdAt: "2026-12-20T06:00:00.000Z" }),
        entry("urgent", "unknown", question, { priority: "high" }),
      ],
    });
    expect(
      line.map((standing) => [
        standing.bot?.name ?? null,
        standing.asks.map((ask) => (ask.type === "card" ? ask.entry.card.id : ask.waiting.preview)),
      ]),
    ).toEqual([
      [null, ["urgent"]],
      ["asker", ["early", "late"]],
      ["blocked", ["Merge it?"]],
    ]);
    // A bot in line is not also announced as working.
    expect(working.map((row) => row.name)).toEqual(["busy"]);
  });

  it("puts overdue tasks first, then important ones, then the next due, and drops ticked lists", () => {
    const checklist = { type: "checklist", title: "Bills", items: ["one", "two"] } as const;
    const reminder = (at?: string) =>
      ({ type: "reminder", title: "Do it", ...(at ? { at } : {}) }) as const;
    const { tasks } = deriveHomeBriefing({
      now,
      bots: [],
      entries: [
        entry("undated", "a", reminder()),
        entry("half", "a", checklist, { response: { type: "checked", items: [1] } }),
        entry("ticked", "a", checklist, { response: { type: "checked", items: [0, 1] } }),
        entry("later", "a", reminder("2026-12-25T08:00:00.000Z")),
        entry("soon", "a", reminder("2026-12-21T08:00:00.000Z")),
        entry("important", "a", reminder(), { priority: "high" }),
        entry("overdue", "a", reminder("2026-12-19T08:00:00.000Z")),
      ],
    });
    expect(tasks.map((task) => task.entry.card.id)).toEqual([
      "overdue",
      "important",
      "soon",
      "later",
      "undated",
      "half",
    ]);
  });
});

describe("the turn in line", () => {
  const line = ["a", "b", "c"].map((key) => ({ key }));
  const keys = (order: ReadonlyArray<{ readonly key: string }>) =>
    order.map((standing) => standing.key).join("");

  it("reaches every bot by passing, and starts over", () => {
    let turn = FIRST_HOME_TURN;
    const seen = [keys(orderHomeLine(line, turn))];
    for (let step = 0; step < 3; step += 1) {
      turn = passHomeTurn(turn, orderHomeLine(line, turn));
      seen.push(keys(orderHomeLine(line, turn)));
    }
    expect(seen).toEqual(["abc", "bca", "cab", "abc"]);
  });

  it("keeps the front bot when a more important one arrives, and moves on when it is done", () => {
    const turn = { front: "b", skipped: [] };
    expect(keys(orderHomeLine([{ key: "new" }, ...line], turn))).toBe("bnewac");
    expect(keys(orderHomeLine([{ key: "a" }, { key: "c" }], turn))).toBe("ac");
  });
});
