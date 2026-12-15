import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import {
  type ProgressState,
  type TickInput,
  commandActivity,
  initialProgressState,
  observe,
  tick,
  topic,
} from "./botCallProgress.ts";

const item = (fields: Record<string, unknown>) =>
  ({ status: "completed", title: null, ...fields }) as unknown as OrchestrationV2TurnItem;

const own = { helper: null };
const helper = { helper: "Voice fix" };

const seeAll = (
  items: ReadonlyArray<readonly [OrchestrationV2TurnItem, { readonly helper: string | null }]>,
  from: ProgressState = initialProgressState,
) => items.reduce((state, [next, origin]) => observe(state, next, origin, 0), from);

describe("commandActivity", () => {
  it.each([
    ["cd ~/code; rg -n reply logs/", "searching through the files", "investigating"],
    ["date; cat memory/open-issues.md | head -20", "reading open issues", "investigating"],
    ["cd apps/server && vp test run src/bots/", "running the tests", "testing"],
    ["vp run typecheck", "checking the build", "testing"],
    ["git log --oneline -5", "looking at the change history", "investigating"],
    ['git commit -m "fix"', "committing the change", "wrapping up"],
    ["sqlite3 state.sqlite 'select 1'", "looking at the database", "investigating"],
    ["FOO=1 node script.js", "running a command", null],
  ] as const)("%s → %s", (input, text, phase) => {
    expect(commandActivity(input)).toEqual({ text, phase });
  });

  it("never reads a path aloud", () => {
    expect(topic("/Users/me/code/apps/server/src/bots/BotCalls.ts")).toBe("BotCalls");
  });
});

describe("observe", () => {
  it("counts a helper's interim notes, a helper finishing and progress lines as news", () => {
    const state = seeAll([
      [
        item({
          id: "a",
          type: "assistant_message",
          streaming: false,
          text: "Found it. Long tail.",
        }),
        helper,
      ],
      [
        item({
          id: "s",
          type: "subagent",
          status: "running",
          title: "Logs",
          progress: "Reading logs",
        }),
        own,
      ],
      [
        item({
          id: "s",
          type: "subagent",
          status: "running",
          title: "Logs",
          progress: "Reading logs",
        }),
        own,
      ],
      [item({ id: "s", type: "subagent", status: "completed", title: "Logs" }), own],
    ]);
    expect(state.news).toEqual([
      "Voice fix: Found it.",
      'helper "Logs": Reading logs',
      'helper "Logs": finished',
    ]);
  });

  it("keeps the bot's own replies and routine tool calls out of the news", () => {
    const state = seeAll([
      [
        item({ id: "a", type: "assistant_message", streaming: false, text: "Here's the answer." }),
        own,
      ],
      [item({ id: "c1", type: "command_execution", input: "rg reply" }), own],
      [item({ id: "c2", type: "command_execution", input: "cat notes.md" }), own],
    ]);
    expect(state.news).toEqual([]);
    expect(state.current).toBe("reading notes");
  });

  it("announces a phase change and newly finished to-dos, not ones done before the call", () => {
    const todo = (statuses: ReadonlyArray<string>) =>
      item({
        id: "todo",
        type: "todo_list",
        steps: statuses.map((status, index) => ({ id: `${index}`, text: `Step ${index}`, status })),
      });
    const state = seeAll([
      [todo(["completed", "running"]), own],
      [item({ id: "c1", type: "command_execution", input: "rg reply" }), own],
      [item({ id: "f1", type: "file_change", fileName: "src/bots/BotCalls.ts" }), own],
      [todo(["completed", "completed"]), own],
    ]);
    expect(state.news).toEqual(["moved on to fixing: editing BotCalls", "done: Step 1"]);
  });
});

describe("tick", () => {
  const quiet: TickInput = {
    now: 100_000,
    working: true,
    answerOwed: true,
    quietMs: 30_000,
    voiceQuietMs: 30_000,
    holding: false,
  };
  const withNews: ProgressState = {
    ...initialProgressState,
    news: ["Voice fix: Found it."],
    newsSince: 90_000,
  };
  const said = (state: ProgressState, input: TickInput) =>
    tick(state, input).effects.filter((effect) => effect.type === "say");

  it("speaks bundled news in a pause, once the voice has been quiet long enough", () => {
    expect(said(withNews, quiet)).toHaveLength(1);
    expect(tick(withNews, quiet).state.news).toEqual([]);
    for (const held of [
      { quietMs: 1_000 },
      { voiceQuietMs: 10_000 },
      { holding: true },
      { now: 92_000 },
    ]) {
      expect(said(withNews, { ...quiet, ...held })).toEqual([]);
    }
  });

  it("drops news once the work is done", () => {
    const step = tick(withNews, { ...quiet, working: false, answerOwed: false });
    expect(step.effects).toEqual([]);
    expect(step.state.news).toEqual([]);
  });

  it("checks in after long silences while an answer is owed, offering to hang up once", () => {
    let state: ProgressState = { ...initialProgressState, current: "reading the logs" };
    expect(said(state, { ...quiet, quietMs: 74_000 })).toEqual([]);
    expect(said(state, { ...quiet, quietMs: 75_000, answerOwed: false })).toEqual([]);
    const contents: string[] = [];
    for (const quietMs of [75_000, 120_000, 240_000, 600_000]) {
      const step = tick(state, { ...quiet, quietMs });
      for (const effect of step.effects) if (effect.type === "say") contents.push(effect.content);
      state = step.state;
    }
    expect(contents).toHaveLength(3);
    expect(contents.map((content) => content.includes("offer to hang up"))).toEqual([
      false,
      true,
      false,
    ]);
    expect(contents[0]).toContain("reading the logs");
  });

  it("tells the voice what the bot is doing at most every ten seconds", () => {
    const state = observe(
      initialProgressState,
      item({ id: "c", type: "command_execution", input: "rg reply" }),
      own,
      0,
    );
    const first = tick(state, { ...quiet, quietMs: 0 });
    expect(first.effects).toEqual([
      { type: "note", content: expect.stringContaining("searching through the files") },
    ]);
    const changed = observe(
      first.state,
      item({ id: "c2", type: "command_execution", input: "cat a.md" }),
      own,
      0,
    );
    expect(tick(changed, { ...quiet, quietMs: 0, now: quiet.now + 5_000 }).effects).toEqual([]);
    expect(tick(changed, { ...quiet, quietMs: 0, now: quiet.now + 10_000 }).effects).toHaveLength(
      1,
    );
  });
});
