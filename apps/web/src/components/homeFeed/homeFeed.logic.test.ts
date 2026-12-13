import { describe, expect, it } from "vite-plus/test";

import { checkInScheduleOf, sparkline, timeUntilLabel } from "./homeFeed.logic";

describe("checkInScheduleOf", () => {
  it.each([
    [[], null],
    [[[]], "off"],
    [[["08:00"]], "morning"],
    [[["18:00", "08:00"]], "twice"],
    [[["09:30"]], "custom"],
    [[["08:00"], ["08:00"]], "morning"],
    [[["08:00"], []], "custom"],
  ] as const)("reads %j as %s", (times, expected) => {
    expect(checkInScheduleOf(times)).toBe(expected);
  });
});

describe("sparkline", () => {
  it("scales values into the box with the highest at the top", () => {
    expect(sparkline([0, 5, 10], 100, 20)).toEqual({
      line: "0,20 50,10 100,0",
      area: "M0,20 L0,20 L50,10 L100,0 L100,20 Z",
      end: [100, 0],
    });
  });

  it("centers a flat line and needs two points", () => {
    expect(sparkline([3, 3], 10, 20)?.line).toBe("0,10 10,10");
    expect(sparkline([3], 10, 20)).toBeNull();
  });
});

describe("timeUntilLabel", () => {
  const now = Date.parse("2026-01-01T12:00:00.000Z");
  it.each([
    ["2026-01-01T12:00:20.000Z", "in 1 min"],
    ["2026-01-01T12:45:00.000Z", "in 45 min"],
    ["2026-01-01T14:00:00.000Z", "in 2 h"],
    ["2026-01-02T12:00:00.000Z", "in 1 day"],
    ["2026-01-04T12:00:00.000Z", "in 3 days"],
    ["2026-01-01T11:00:00.000Z", null],
  ])("labels %s as %s", (at, expected) => {
    expect(timeUntilLabel(at, now)).toBe(expected);
  });
});
