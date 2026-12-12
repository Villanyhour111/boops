import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botRowDetail } from "./bot-destinations";
import { resolveMainBot } from "./main-bot";

const environmentId = EnvironmentId.make("environment-vps");
const projectId = ProjectId.make("scout");

describe("botRowDetail", () => {
  it("opens the bot's main thread, or starts a conversation in its project when it has none", () => {
    expect(
      botRowDetail(
        { environmentId, projectId, name: "Scout", mainThreadId: ThreadId.make("scout-main") },
        "request-1",
      ),
    ).toEqual({
      name: "Thread",
      params: { environmentId: "environment-vps", threadId: "scout-main" },
    });
    expect(
      botRowDetail({ environmentId, projectId, name: "Scout", mainThreadId: null }, "request-1"),
    ).toEqual({
      name: "Thread",
      params: {
        draft: {
          requestId: "request-1",
          environmentId: "environment-vps",
          projectId: "scout",
          title: "Scout",
        },
      },
    });
  });
});

describe("resolveMainBot", () => {
  const vps = EnvironmentId.make("environment-vps");
  const laptop = EnvironmentId.make("environment-laptop");
  const row = (environment: EnvironmentId, id: string, pinnedAt: string | null = null) => ({
    key: `${environment}:${id}`,
    environmentId: environment,
    projectId: ProjectId.make(id),
    pinnedAt,
  });
  const scout = row(vps, "scout");
  const pinnedOffline = row(laptop, "jarvis", "2026-01-01T00:00:00.000Z");
  const pinnedOnline = row(vps, "hearth", "2026-02-01T00:00:00.000Z");
  const rows = [scout, pinnedOffline, pinnedOnline];

  it.each([
    {
      name: "the latest mark wins, even offline",
      marks: [
        { environmentId: vps, projectId: scout.projectId, setAt: "2026-03-01T00:00:00.000Z" },
        {
          environmentId: laptop,
          projectId: pinnedOffline.projectId,
          setAt: "2026-04-01T00:00:00.000Z",
        },
      ],
      connected: [vps],
      expected: pinnedOffline,
    },
    {
      name: "a mark for a deleted bot falls back to the first reachable pinned bot",
      marks: [{ environmentId: vps, projectId: ProjectId.make("gone"), setAt: "2026-03-01" }],
      connected: [vps],
      expected: pinnedOnline,
    },
    {
      name: "with nothing reachable, any pinned bot",
      marks: [],
      connected: [],
      expected: pinnedOffline,
    },
  ])("$name", ({ marks, connected, expected }) => {
    expect(resolveMainBot({ rows, marks, connected })).toBe(expected);
  });
});
