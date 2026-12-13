import { describe, expect, it } from "vite-plus/test";

import { checkInSchedule, dueLabel, feedAge, linkDomain } from "./homeFeedPresentation";

describe("checkInSchedule", () => {
  it.each([
    [[], null],
    [[[]], "off"],
    [[["08:00"]], "morning"],
    [[["18:00", "08:00"]], "twice"],
    [[["09:30"]], "custom"],
    [[["08:00"], ["08:00"]], "morning"],
    [[["08:00"], []], "custom"],
  ] as const)("reads %j as %s", (times, schedule) => {
    expect(checkInSchedule(times)).toBe(schedule);
  });
});

describe("dueLabel", () => {
  const now = Date.parse("2026-12-13T10:00:00.000Z");
  it.each([
    ["2026-12-13T09:59:00.000Z", "overdue"],
    ["2026-12-13T10:00:00.000Z", "overdue"],
    ["2026-12-13T10:44:30.000Z", "in 45 min"],
    ["2026-12-13T12:10:00.000Z", "in 2 h"],
    ["2026-12-14T10:00:00.000Z", "tomorrow"],
    ["2026-12-16T09:00:00.000Z", "in 3 days"],
  ])("labels %s as %s", (at, label) => {
    expect(dueLabel(at, now)).toBe(label);
  });
});

describe("linkDomain", () => {
  it.each([
    ["https://www.example.com/path?q=1", "example.com"],
    ["http://user@news.site.org:8080#top", "news.site.org"],
  ])("reads %s as %s", (url, domain) => {
    expect(linkDomain(url)).toBe(domain);
  });
});

describe("feedAge", () => {
  const now = Date.parse("2026-12-13T10:00:00.000Z");
  it.each([
    ["2026-12-13T09:59:30.000Z", "now"],
    ["2026-12-13T10:00:20.000Z", "now"],
    ["2026-12-13T09:55:00.000Z", "5m"],
    ["2026-12-13T07:00:00.000Z", "3h"],
  ])("labels %s as %s", (timestamp, label) => {
    expect(feedAge(timestamp, now)).toBe(label);
  });
});
