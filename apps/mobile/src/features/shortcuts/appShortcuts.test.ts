import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { buildShortcutActions, shortcutHref } from "./appShortcuts";

function bot(
  suffix: string,
  overrides: { pinnedAt?: string | null; mainThreadId?: string | null } = {},
) {
  const mainThreadId =
    overrides.mainThreadId === undefined ? `thread-${suffix}` : overrides.mainThreadId;
  return {
    environmentId: EnvironmentId.make(`env-${suffix}`),
    name: `Bot ${suffix}`,
    mainThreadId: mainThreadId === null ? null : ThreadId.make(mainThreadId),
    pinnedAt: overrides.pinnedAt ?? null,
  };
}

const titles = (actions: ReturnType<typeof buildShortcutActions>) =>
  actions.slice(1).map((action) => action.title);

describe("buildShortcutActions", () => {
  it("lists pinned bots in pin order ahead of activity", () => {
    const actions = buildShortcutActions([
      bot("a"),
      bot("b", { pinnedAt: "2026-02-01T00:00:00.000Z" }),
      bot("c", { pinnedAt: "2026-01-01T00:00:00.000Z" }),
    ]);
    expect(titles(actions)).toEqual(["Bot c", "Bot b"]);
  });

  it("falls back to the most recent bots with a conversation", () => {
    const actions = buildShortcutActions([
      bot("a"),
      bot("b", { mainThreadId: null }),
      bot("c"),
      bot("d"),
      bot("e"),
    ]);
    expect(actions[0]?.params?.href).toBe("/new");
    expect(titles(actions)).toEqual(["Bot a", "Bot c", "Bot d"]);
  });

  it("deep-links the main thread with encoded route params", () => {
    const actions = buildShortcutActions([
      { ...bot("x", { mainThreadId: "thread/2" }), environmentId: EnvironmentId.make("env 1") },
    ]);
    expect(actions[1]?.params?.href).toBe("/threads/env%201/thread%2F2");
    expect(shortcutHref(actions[1]!)).toBe("/threads/env%201/thread%2F2");
  });
});

describe("shortcutHref", () => {
  it("accepts exactly the destinations shortcuts can produce", () => {
    expect(shortcutHref({ id: "x", title: "x", params: { href: "/new" } })).toBe("/new");
    expect(shortcutHref({ id: "x", title: "x", params: { href: "/threads/env-1/thread-2" } })).toBe(
      "/threads/env-1/thread-2",
    );
    expect(
      shortcutHref({ id: "x", title: "x", params: { href: "/threads/env%201/thread%2F2" } }),
    ).toBe("/threads/env%201/thread%2F2");
  });

  it("rejects everything else", () => {
    for (const href of [
      "https://evil.example",
      "//evil.example",
      "/settings",
      "/threads/only-one-segment",
      "/threads/a/b/c",
      "/threads//x",
      "/threads/a/b?x=1",
      "/threads/a/b#frag",
      "/new/extra",
    ]) {
      expect(shortcutHref({ id: "x", title: "x", params: { href } })).toBe(null);
    }
    expect(shortcutHref({ id: "x", title: "x", params: { href: 3 } })).toBe(null);
    expect(shortcutHref({ id: "x", title: "x" })).toBe(null);
  });
});

describe("launcher shortcut ids", () => {
  it("cannot collide across different env/thread pairs", () => {
    const a = buildShortcutActions([
      { ...bot("x", { mainThreadId: "c" }), environmentId: EnvironmentId.make("a-b") },
    ]);
    const b = buildShortcutActions([
      { ...bot("x", { mainThreadId: "b-c" }), environmentId: EnvironmentId.make("a") },
    ]);
    expect(a[1]?.id).not.toBe(b[1]?.id);
  });
});
