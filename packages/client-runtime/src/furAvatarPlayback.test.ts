import { describe, expect, it } from "vite-plus/test";

import { furFrameAt, furPlayForStatus } from "./furAvatarPlayback.ts";

describe("furPlayForStatus", () => {
  it.each([
    [undefined, "working", { clip: "working", loop: true }],
    ["idle", "working", { clip: "working", loop: true }],
    ["working", "needs-you", { clip: "hello", loop: false }],
    ["working", "idle", { clip: "hop", loop: false }],
    ["needs-you", "idle", { clip: "hop", loop: false }],
    [undefined, "idle", null],
    ["dozing", "idle", null],
    ["idle", "dozing", null],
    ["needs-you", "needs-you", null],
  ] as const)("%s → %s", (before, after, play) => {
    expect(furPlayForStatus(before, after)).toEqual(play);
  });
});

describe("furFrameAt", () => {
  it("wraps loops and ends one-shots after their last frame", () => {
    expect(furFrameAt({ clip: "working", loop: true }, 1_250)).toBe(0);
    expect(furFrameAt({ clip: "hop", loop: false }, 1_000)).toBe(24);
    expect(furFrameAt({ clip: "hop", loop: false }, 1_125)).toBeNull();
  });
});
