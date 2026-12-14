import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";

import { decodeIntentMessage, planIntentMessage, type IntentMessage } from "./botMessageIntents";

const environmentId = EnvironmentId.make("env-1");
const projectId = ProjectId.make("project-1");

function message(overrides: Partial<IntentMessage> = {}): IntentMessage {
  return {
    id: "m-1",
    botId: "env-1:project-1",
    environmentId,
    projectId,
    threadId: "thread-written",
    botName: "Scout",
    text: "  Turn the lights off  ",
    ...overrides,
  };
}

const connected = new Map([[environmentId, { label: "Studio", connected: true }]]);

describe("decodeIntentMessage", () => {
  it("reads what the Swift intent writes and rejects incomplete payloads", () => {
    const raw = JSON.stringify(message());
    expect(Option.getOrNull(decodeIntentMessage(raw))?.threadId).toBe("thread-written");
    expect(Option.isNone(decodeIntentMessage(JSON.stringify({ ...message(), threadId: "" })))).toBe(
      true,
    );
    expect(Option.isNone(decodeIntentMessage("not json"))).toBe(true);
  });
});

describe("planIntentMessage", () => {
  it("sends trimmed text to the bot's live main thread", () => {
    const plan = planIntentMessage(message(), {
      bots: [{ environmentId, projectId, mainThreadId: ThreadId.make("thread-live") }],
      environments: connected,
    });
    expect(plan).toEqual({
      _tag: "send",
      environmentId,
      threadId: "thread-live",
      text: "Turn the lights off",
      notice: null,
    });
  });

  it("falls back to the written thread when the cache no longer has the bot", () => {
    const plan = planIntentMessage(message(), { bots: [], environments: connected });
    expect(plan._tag === "send" && plan.threadId).toBe("thread-written");
  });

  it("queues with a notice when the environment is offline", () => {
    const plan = planIntentMessage(message(), {
      bots: [],
      environments: new Map([[environmentId, { label: "Studio", connected: false }]]),
    });
    expect(plan._tag === "send" && plan.notice).toContain("Studio is offline");
  });

  it("fails visibly, keeping the text, when the environment is no longer paired", () => {
    const plan = planIntentMessage(message(), { bots: [], environments: new Map() });
    expect(plan._tag).toBe("fail");
    expect(plan._tag === "fail" && plan.message).toContain("Turn the lights off");
  });

  it("refuses an empty message", () => {
    const plan = planIntentMessage(message({ text: "   " }), {
      bots: [],
      environments: connected,
    });
    expect(plan._tag).toBe("fail");
  });
});
