import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildWatchContext, needsNewWatchCredential } from "./watchContext";

const home = EnvironmentId.make("home");
const work = EnvironmentId.make("work");
const DAY = 24 * 60 * 60 * 1_000;

const bot = (environmentId: EnvironmentId, id: string, main: string | null) =>
  ({
    environmentId,
    projectId: ProjectId.make(id),
    name: id,
    mainThreadId: main === null ? null : ThreadId.make(main),
  }) as BotRow;

describe("buildWatchContext", () => {
  it("lists each credentialed environment's callable bots in the given order", () => {
    const context = buildWatchContext({
      environments: [
        { environmentId: home, label: "Home", httpBaseUrl: null, viaConnect: true },
        {
          environmentId: work,
          label: "Work",
          httpBaseUrl: "https://work.example",
          viaConnect: false,
        },
      ],
      bots: [
        bot(home, "wren", "wren-main"),
        bot(work, "ada", "ada-main"),
        bot(home, "hatching", null),
        ...Array.from({ length: 14 }, (_, index) => bot(home, `b${index}`, `t${index}`)),
      ],
      credentials: new Map([
        [
          home,
          {
            httpBaseUrl: "https://home.tailnet",
            connectUrl: "https://home.tunnel",
            token: "tok",
            expiresAt: 0,
          },
        ],
      ]),
    });
    expect(context.environments).toHaveLength(1);
    const [environment] = context.environments;
    expect(environment?.httpBaseUrl).toBe("https://home.tailnet");
    expect(environment?.connectUrl).toBe("https://home.tunnel");
    expect(environment?.bots).toHaveLength(12);
    expect(environment?.bots[0]).toEqual({
      projectId: "wren",
      threadId: "wren-main",
      name: "wren",
      avatar: null,
    });
    expect(environment?.bots.map((entry) => entry.projectId)).not.toContain("hatching");
  });
});

describe("needsNewWatchCredential", () => {
  it.each([
    [null, null, false, true],
    [10 * DAY, null, false, false],
    [2 * DAY, null, false, true],
    [10 * DAY, null, true, true],
    [10 * DAY, "https://tunnel", true, false],
  ] as const)(
    "credential expiring at %j with Connect URL %j (expected: %j) needs renewal: %j",
    (expiresAt, connectUrl, expectConnectUrl, expected) => {
      expect(
        needsNewWatchCredential(
          expiresAt === null
            ? null
            : { httpBaseUrl: "https://x", connectUrl, token: "t", expiresAt },
          0,
          expectConnectUrl,
        ),
      ).toBe(expected);
    },
  );
});
