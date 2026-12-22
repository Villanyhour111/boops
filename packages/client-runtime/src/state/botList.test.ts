import {
  botHeartbeatThreadId,
  botRoutineThreadId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  botAttention,
  botConversationHeading,
  botMessagePreview,
  botMonogram,
  deriveBotActivity,
  deriveBotConversations,
  deriveBotList,
  liveBotDescendants,
  resolveBotMainThreadId,
  splitPinnedBots,
} from "./botList.ts";
import { presentThreadShell, scopeProject } from "./models.ts";
import { v2Project, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const laptop = EnvironmentId.make("environment-laptop");
const vps = EnvironmentId.make("environment-vps");
const machineLabels = new Map([
  [laptop, "Laptop"],
  [vps, "VPS"],
]);

function at(iso: string) {
  return DateTime.makeUnsafe(iso);
}

function project(environmentId: EnvironmentId, id: string, title = id) {
  return scopeProject(environmentId, {
    ...v2Project,
    id: ProjectId.make(id),
    title,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  });
}

function thread(
  environmentId: EnvironmentId,
  projectId: string,
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
) {
  const threadId = ThreadId.make(id);
  return presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: threadId,
    projectId: ProjectId.make(projectId),
    title: id,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    createdAt: at("2026-06-02T00:00:00.000Z"),
    updatedAt: at("2026-06-02T00:00:00.000Z"),
    ...overrides,
  });
}

function pendingRequest(kind: "command" | "user_input") {
  return {
    pendingRuntimeRequest: {
      id: RuntimeRequestId.make(`request-${kind}`),
      kind,
      createdAt: at("2026-06-02T00:00:00.000Z"),
    },
  };
}

function message(text: string, updatedAt: string, role: "user" | "assistant" = "assistant") {
  return {
    latestVisibleMessage: {
      id: MessageId.make(`message-${updatedAt}`),
      role,
      text,
      updatedAt: at(updatedAt),
    },
  };
}

describe("botMessagePreview", () => {
  it.each([
    ["**Habits:** 2 litres of _water_ a day", "Habits: 2 litres of water a day"],
    ["## Today\n\n- [x] ran 5 km\n- read `Dune`\n1. sleep", "Today ran 5 km read Dune sleep"],
    ["> quoted *idea* and ~~old~~ new", "quoted idea and old new"],
    [
      "See [the plan](https://x.test/plan) and ![chart](c.png) <https://x.test>",
      "See the plan and chart https://x.test",
    ],
    ["```ts\nconst a = 1;\n```\n---\ndone", "const a = 1; done"],
    ["| day | km |\n| --- | --- |\n| Mon | 5 |", "day km Mon 5"],
    ["snake_case_name and 2 * 3 * 4 stay", "snake_case_name and 2 * 3 * 4 stay"],
    ["**", "**"],
    ["  \n\n ", null],
  ])("turns %j into plain text", (markdown, preview) => {
    expect(botMessagePreview(markdown)).toBe(preview);
  });
});

describe("resolveBotMainThreadId", () => {
  it("reads the recorded main thread, else this environment's oldest live thread", () => {
    const bot = project(laptop, "bot");
    const archived = thread(laptop, "bot", "archived", {
      createdAt: at("2026-06-02T00:00:00.000Z"),
      archivedAt: at("2026-06-03T00:00:00.000Z"),
    });
    const oldest = thread(laptop, "bot", "oldest", { createdAt: at("2026-06-03T00:00:00.000Z") });
    const newer = thread(laptop, "bot", "newer", { createdAt: at("2026-06-04T00:00:00.000Z") });
    const otherEnvironment = thread(vps, "bot", "elsewhere", {
      createdAt: at("2026-05-01T00:00:00.000Z"),
    });
    const threads = [newer, archived, otherEnvironment, oldest];

    expect(resolveBotMainThreadId(bot, threads)).toBe(oldest.id);
    expect(resolveBotMainThreadId({ ...bot, mainThreadId: newer.id }, threads)).toBe(newer.id);
    expect(resolveBotMainThreadId(bot, [archived])).toBeNull();
  });
});

describe("deriveBotList", () => {
  const runId = RunId.make("run-1");

  it("maps thread states to bot statuses, taking the most urgent thread", () => {
    const projects = [
      project(laptop, "idle"),
      project(laptop, "working"),
      project(laptop, "approval"),
      project(laptop, "input"),
      project(laptop, "background"),
      project(laptop, "new"),
      project(laptop, "empty"),
      project(laptop, "dozing"),
      // Servers that record the persona: replies alone do not finish hatching.
      { ...project(laptop, "interviewing"), personaReady: false },
      { ...project(laptop, "hatched"), personaReady: true },
    ];
    const lastWord = message("see you", "2026-06-10T00:00:00.000Z");
    const threads = [
      thread(laptop, "idle", "idle-main", {
        latestRunId: runId,
        status: "completed",
        ...message("done", "2026-06-11T00:00:00.000Z"),
      }),
      thread(laptop, "new", "new-main"),
      thread(laptop, "dozing", "dozing-main", {
        latestRunId: runId,
        status: "completed",
        ...lastWord,
      }),
      thread(laptop, "working", "working-main", {
        latestRunId: runId,
        activeRunId: runId,
        status: "running",
      }),
      thread(laptop, "approval", "approval-main", pendingRequest("command")),
      thread(laptop, "input", "input-main", pendingRequest("user_input")),
      thread(laptop, "background", "background-main", { latestRunId: runId, status: "completed" }),
      thread(laptop, "interviewing", "interviewing-main", {
        latestRunId: runId,
        status: "completed",
        ...message("what should I call myself?", "2026-06-11T00:00:00.000Z"),
      }),
      thread(laptop, "hatched", "hatched-main", message("hi", "2026-06-11T00:00:00.000Z")),
      thread(laptop, "background", "background-run", {
        createdAt: at("2026-06-05T00:00:00.000Z"),
        ...pendingRequest("command"),
      }),
    ];

    const statusByBot = Object.fromEntries(
      deriveBotList({
        projects,
        threads,
        machineLabels,
        now: Date.parse("2026-06-11T00:00:00.000Z") + 1,
      }).map((row) => [row.projectId, row.status]),
    );

    expect(statusByBot).toEqual({
      idle: "idle",
      working: "working",
      approval: "needs-you",
      input: "needs-you",
      background: "needs-you",
      new: "hatching",
      empty: "hatching",
      dozing: "dozing",
      interviewing: "hatching",
      hatched: "idle",
    });
  });

  it("badges a child with its maker, and its pending approval stays on the child", () => {
    const childOf = (id: string, title: string, parent: string) => ({
      ...project(laptop, id, title),
      parentBotProjectId: ProjectId.make(parent),
    });
    const rows = deriveBotList({
      projects: [
        project(laptop, "wren", "Wren"),
        childOf("pace", "Pace", "wren"),
        childOf("orphan", "Orphan", "deleted-parent"),
        // Project ids are per environment: the VPS's "wren" is another bot.
        childOf("stride", "Stride", "wren-on-vps"),
        project(vps, "wren-on-vps", "VPS Wren"),
      ],
      threads: [
        thread(laptop, "pace", "pace-main", {
          ...pendingRequest("command"),
          ...message("Merge **it**?", "2026-06-02T01:00:00.000Z"),
        }),
        thread(laptop, "orphan", "orphan-main", {
          ...pendingRequest("user_input"),
          ...message("go", "2026-06-02T01:00:00.000Z", "user"),
        }),
      ],
      machineLabels,
    });
    const byId = Object.fromEntries(rows.map((row) => [row.projectId, row]));
    expect(byId.wren).toMatchObject({ madeBy: null, status: "hatching" });
    expect(byId.pace).toMatchObject({ madeBy: "Wren", status: "needs-you" });
    expect(byId.pace?.waiting).toMatchObject({ threadId: "pace-main", preview: "Merge it?" });
    // The user's own words are not what the bot is asking.
    expect(byId.orphan?.waiting).toMatchObject({ threadId: "orphan-main", preview: null });
    expect(byId.wren?.waiting).toBeNull();
    expect(byId.orphan?.madeBy).toBeNull();
    expect(byId.stride?.madeBy).toBeNull();
    // Archiving Wren with its children takes Pace and Pace's own child, not the VPS's bots.
    const projects = [
      project(laptop, "wren", "Wren"),
      childOf("pace", "Pace", "wren"),
      childOf("lap", "Lap", "pace"),
      { ...childOf("old", "Old", "wren"), archivedAt: "2026-06-02T00:00:00.000Z" },
      childOf("stride", "Stride", "wren-on-vps"),
    ];
    expect(
      liveBotDescendants(projects, { environmentId: laptop, projectId: ProjectId.make("wren") }),
    ).toEqual(["pace", "lap"]);
  });

  it("orders bots by their main thread's latest message across environments", () => {
    const projects = [
      project(laptop, "quiet", "Quiet"),
      project(vps, "chatty", "Chatty"),
      project(laptop, "empty", "Empty"),
      { ...project(vps, "archived"), archivedAt: "2026-06-01T00:00:00.000Z" },
      { ...project(laptop, "scratch"), isScratch: true as const },
    ];
    const threads = [
      thread(laptop, "quiet", "quiet-main", message("old news", "2026-06-03T00:00:00.000Z")),
      thread(
        vps,
        "chatty",
        "chatty-main",
        message("  hello\n\n  there ", "2026-06-09T00:00:00.000Z", "user"),
      ),
      // A newer background run does not move the bot; only the conversation does.
      thread(laptop, "quiet", botHeartbeatThreadId(ProjectId.make("quiet")), {
        createdAt: at("2026-06-04T00:00:00.000Z"),
        ...message("routine", "2026-06-10T00:00:00.000Z"),
      }),
      thread(vps, "archived", "archived-main"),
    ];

    const rows = deriveBotList({ projects, threads, machineLabels });

    expect(
      rows.map((row) => ({
        key: row.key,
        machineLabel: row.machineLabel,
        mainThreadId: row.mainThreadId,
        lastMessagePreview: row.lastMessagePreview,
        lastMessageFromUser: row.lastMessageFromUser,
        activityThreadCount: row.activityThreadCount,
        lastActivityAt: row.lastActivityAt,
      })),
    ).toEqual([
      {
        key: `${vps}:chatty`,
        machineLabel: "VPS",
        mainThreadId: "chatty-main",
        lastMessagePreview: "hello there",
        lastMessageFromUser: true,
        activityThreadCount: 0,
        lastActivityAt: "2026-06-09T00:00:00.000Z",
      },
      {
        key: `${laptop}:quiet`,
        machineLabel: "Laptop",
        mainThreadId: "quiet-main",
        lastMessagePreview: "old news",
        lastMessageFromUser: false,
        activityThreadCount: 1,
        lastActivityAt: "2026-06-03T00:00:00.000Z",
      },
      {
        key: `${laptop}:empty`,
        machineLabel: "Laptop",
        mainThreadId: null,
        lastMessagePreview: null,
        lastMessageFromUser: false,
        activityThreadCount: 0,
        lastActivityAt: "2026-06-01T00:00:00.000Z",
      },
    ]);

    // Pins lead in the order they were made, whatever the activity.
    const pinnedAt = (row: (typeof rows)[number], iso: string | null) => ({
      ...row,
      pinnedAt: iso,
    });
    const { pinned, unpinned } = splitPinnedBots([
      pinnedAt(rows[0]!, "2026-06-05T00:00:00.000Z"),
      rows[1]!,
      pinnedAt(rows[2]!, "2026-06-04T00:00:00.000Z"),
    ]);
    expect(pinned.map((row) => row.key)).toEqual([`${laptop}:empty`, `${vps}:chatty`]);
    expect(unpinned.map((row) => row.key)).toEqual([`${laptop}:quiet`]);
  });

  it("marks a bot unread when its main thread finished after the last visit", () => {
    const projects = [project(laptop, "seen"), project(laptop, "unseen"), project(laptop, "local")];
    const finished = {
      latestRunId: runId,
      status: "completed" as const,
      latestRunCompletedAt: at("2026-06-05T00:00:00.000Z"),
    };
    // Servers without visit tracking leave lastVisitedAt out; the client's watermark counts.
    const { lastVisitedAt: _serverVisit, ...untracked } = thread(
      laptop,
      "local",
      "local-main",
      finished,
    );
    const threads = [
      thread(laptop, "seen", "seen-main", {
        ...finished,
        lastVisitedAt: at("2026-06-06T00:00:00.000Z"),
      }),
      thread(laptop, "unseen", "unseen-main", {
        ...finished,
        lastVisitedAt: at("2026-06-04T00:00:00.000Z"),
      }),
      untracked,
    ];

    const unreadByBot = Object.fromEntries(
      deriveBotList({
        projects,
        threads,
        machineLabels,
        localLastVisitedAt: { [`${laptop}:local-main`]: "2026-06-04T00:00:00.000Z" },
      }).map((row) => [row.projectId, row.unread]),
    );

    expect(unreadByBot).toEqual({ seen: false, unseen: true, local: true });
  });

  it("flags a pending question over an unread reply", () => {
    expect(botAttention({ status: "needs-you", unread: true })).toBe("needs-you");
    expect(botAttention({ status: "working", unread: true })).toBe("unread");
    expect(botAttention({ status: "idle", unread: false })).toBeNull();
  });
});

describe("deriveBotActivity and deriveBotConversations", () => {
  const bot = project(laptop, "bot");
  const helper = (id: string) => ({
    lineage: {
      rootThreadId: ThreadId.make("main"),
      parentThreadId: ThreadId.make("main"),
      relationshipToParent: "subagent" as const,
    },
    title: id,
  });
  const threads = [
    thread(laptop, "bot", "main", message("hi", "2026-06-20T00:00:00.000Z")),
    thread(laptop, "bot", botHeartbeatThreadId(ProjectId.make("bot")), {
      createdAt: at("2026-06-03T00:00:00.000Z"),
      ...message("nothing due", "2026-06-04T00:00:00.000Z"),
    }),
    thread(laptop, "bot", botRoutineThreadId("check-in"), {
      createdAt: at("2026-06-02T00:00:00.000Z"),
      ...message("nothing new", "2026-06-02T00:00:00.000Z"),
    }),
    thread(laptop, "bot", "helper", {
      ...helper("helper"),
      createdAt: at("2026-06-05T00:00:00.000Z"),
      latestRunId: RunId.make("run-2"),
      activeRunId: RunId.make("run-2"),
      status: "running",
      ...message("working on it", "2026-06-06T00:00:00.000Z"),
    }),
    thread(laptop, "bot", "newer-chat", {
      createdAt: at("2026-06-09T00:00:00.000Z"),
      ...message("sure", "2026-06-09T00:00:00.000Z"),
    }),
    thread(laptop, "bot", "older-chat", {
      createdAt: at("2026-06-08T00:00:00.000Z"),
      ...message("later reply", "2026-06-21T00:00:00.000Z"),
    }),
    thread(laptop, "bot", "archived-chat", {
      createdAt: at("2026-06-05T00:00:00.000Z"),
      archivedAt: at("2026-06-07T00:00:00.000Z"),
    }),
    thread(laptop, "other-bot", "foreign"),
  ];

  it("Activity lists the bot's background threads, most recent first", () => {
    expect(
      deriveBotActivity({ project: bot, threads }).map((row) => [row.threadId, row.status]),
    ).toEqual([
      ["helper", "working"],
      [`heartbeat:bot`, "idle"],
      ["routine:check-in", "idle"],
    ]);
  });

  it("tabs lead with the main conversation, then the user's by when they started", () => {
    expect(
      deriveBotConversations({ project: bot, threads }).map((tab) => [tab.threadId, tab.main]),
    ).toEqual([
      ["main", true],
      ["older-chat", false],
      ["newer-chat", false],
    ]);
  });

  it("puts outside chats in Activity, tabbing one only while it is open", () => {
    const chatThreadIds = new Set([ThreadId.make("older-chat")]);
    const tabs = (openThreadId?: ThreadId) =>
      deriveBotConversations({ project: bot, threads, chatThreadIds, openThreadId }).map(
        (tab) => tab.threadId,
      );
    expect(tabs()).toEqual(["main", "newer-chat"]);
    expect(tabs(ThreadId.make("older-chat"))).toEqual(["main", "older-chat", "newer-chat"]);
    expect(
      deriveBotActivity({ project: bot, threads, chatThreadIds }).map((row) => row.threadId),
    ).toContain("older-chat");
  });

  it("heads a conversation with the bot's name, adding only a side conversation's title", () => {
    const named = project(laptop, "bot", "Domino");
    const [main, side] = deriveBotConversations({
      project: named,
      threads: threads.map((candidate) =>
        candidate.id === "main" ? { ...candidate, title: "Domino Chief" } : candidate,
      ),
    });
    const heading = (conversation: typeof main | null, drafting = false) =>
      botConversationHeading({ project: named, conversation: conversation ?? null, drafting });

    expect(heading(main)).toEqual({ name: "Domino", detail: null });
    expect(heading(side)).toEqual({ name: "Domino", detail: "older-chat" });
    expect(heading(null, true)).toEqual({ name: "Domino", detail: "New conversation" });
  });

  it("a bot reads unread from any conversation, and counts only background work", () => {
    const [row] = deriveBotList({
      projects: [bot],
      threads: threads.map((candidate) =>
        candidate.id === "older-chat"
          ? thread(laptop, "bot", "older-chat", {
              latestRunId: RunId.make("run-1"),
              status: "completed",
              latestRunCompletedAt: at("2026-06-21T00:00:00.000Z"),
              lastVisitedAt: at("2026-06-20T00:00:00.000Z"),
            })
          : candidate,
      ),
      machineLabels,
    });
    expect(row).toMatchObject({ unread: true, activityThreadCount: 3 });
  });
});

describe("botMonogram", () => {
  it("uses two initials, or the first two letters of one word", () => {
    expect(botMonogram("Daily Digest")).toBe("DD");
    expect(botMonogram("scout")).toBe("SC");
    expect(botMonogram("  ")).toBe("?");
  });
});
