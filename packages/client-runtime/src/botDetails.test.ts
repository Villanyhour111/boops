import {
  EnvironmentId,
  HomeFeedCardId,
  ProjectId,
  ThreadId,
  type HomeFeedCard,
  type HomeFeedCardContent,
  type ScheduledTask,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botOpenItems, botRoutines } from "./botDetails.ts";

const domino = ProjectId.make("project-domino");
const jarvis = ProjectId.make("project-jarvis");
const dominoMain = ThreadId.make("thread-domino-main");
const laptop = EnvironmentId.make("environment-laptop");
const vps = EnvironmentId.make("environment-vps");

type Routine = Parameters<typeof botRoutines>[0][number] & { readonly id: string };

const routine = (id: string, overrides: Partial<Omit<Routine, "id">> = {}): Routine => ({
  id,
  title: id,
  projectId: domino,
  threadId: ThreadId.make(`routine:scheduled-task:${id}`),
  schedule: { type: "interval", everyMs: 3_600_000 } as ScheduledTask["schedule"],
  enabled: true,
  nextRunAt: "2026-12-15T18:00:00.000Z",
  runCount: 3,
  ...overrides,
});

describe("botRoutines", () => {
  it("matches the bot's routines that run in their own threads, next to run first", () => {
    const tasks = [
      routine("end-of-day", { nextRunAt: "2026-12-15T17:00:00.000Z" }),
      routine("heartbeat", {
        threadId: ThreadId.make("heartbeat:project-domino"),
        nextRunAt: "2026-12-15T16:00:00.000Z",
      }),
      routine("paused", { enabled: false, nextRunAt: null }),
      routine("jarvis-briefing", { projectId: jarvis }),
      routine("bound-here", { projectId: jarvis, threadId: dominoMain }),
    ];
    expect(
      botRoutines(tasks, { projectId: domino, threadId: dominoMain }).map((task) => task.id),
    ).toEqual(["heartbeat", "end-of-day", "bound-here", "paused"]);
  });

  it("drops one-off routines that already ran", () => {
    const once = { type: "once", runAt: "2026-12-01T08:00:00.000Z" } as ScheduledTask["schedule"];
    const tasks = [
      routine("ran", { schedule: once, nextRunAt: null, runCount: 1 }),
      routine("upcoming", { schedule: once, nextRunAt: "2027-01-01T08:00:00.000Z", runCount: 0 }),
    ];
    expect(
      botRoutines(tasks, { projectId: domino, threadId: dominoMain }).map((task) => task.id),
    ).toEqual(["upcoming"]);
  });
});

const card = (
  id: string,
  content: HomeFeedCardContent,
  overrides: Partial<HomeFeedCard> = {},
): HomeFeedCard => ({
  id: HomeFeedCardId.make(id),
  projectId: domino,
  key: id,
  content,
  priority: "normal",
  createdAt: "2026-12-14T08:00:00.000Z",
  updatedAt: "2026-12-14T08:00:00.000Z",
  expiresAt: "2026-12-20T08:00:00.000Z",
  snoozedUntil: null,
  dismissedAt: null,
  response: null,
  respondedAt: null,
  ...overrides,
});

describe("botOpenItems", () => {
  it("keeps the bot's cards that wait on the user, important and soonest due first", () => {
    const entries = [
      { environmentId: laptop, card: card("note", { type: "note", title: "FYI" }) },
      {
        environmentId: laptop,
        card: card(
          "todo",
          { type: "checklist", title: "Due this week", items: ["Invoice", "Deploy", "Call"] },
          { response: { type: "checked", items: [0] } },
        ),
      },
      {
        environmentId: laptop,
        card: card(
          "done-list",
          { type: "checklist", title: "Finished", items: ["One"] },
          { response: { type: "checked", items: [0] } },
        ),
      },
      {
        environmentId: laptop,
        card: card("later", { type: "reminder", title: "Later", at: "2026-12-18T08:00:00.000Z" }),
      },
      {
        environmentId: laptop,
        card: card("soon", { type: "reminder", title: "Soon", at: "2026-12-15T08:00:00.000Z" }),
      },
      {
        environmentId: laptop,
        card: card("ask", { type: "question", title: "Which?" }, { priority: "high" }),
      },
      { environmentId: vps, card: card("other-machine", { type: "question", title: "Elsewhere" }) },
      {
        environmentId: laptop,
        card: card("other-bot", { type: "question", title: "Not mine" }, { projectId: jarvis }),
      },
    ];
    const items = botOpenItems(entries, { environmentId: laptop, projectId: domino });
    expect(items.map((item) => [item.entry.card.id, item.remaining, item.dueAt] as const)).toEqual([
      ["ask", null, null],
      ["soon", null, "2026-12-15T08:00:00.000Z"],
      ["later", null, "2026-12-18T08:00:00.000Z"],
      ["todo", 2, null],
    ]);
  });
});
