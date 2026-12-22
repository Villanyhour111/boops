import { describe, expect, it } from "vite-plus/test";

import {
  checkInSchedule,
  feedAge,
  linkDomain,
  taskTimeLabel,
  workingLabel,
} from "./homeFeedPresentation";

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

describe("taskTimeLabel", () => {
  // Local wall-clock times, so the day words hold in any time zone.
  const local = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
  const now = Date.parse(local(13, 10));
  it.each([
    ["reminder", local(13, 9), /^Overdue$/],
    ["event", local(13, 9), /^Now$/],
    ["reminder", local(13, 23), /^Today .*11/],
    ["reminder", local(14, 1), /^Tomorrow /],
    ["event", local(16, 9), /^Wednesday /],
    ["event", local(20, 9), /^Dec 20 /],
  ])("labels a %s at %s", (type, at, label) => {
    expect(taskTimeLabel({ type, at }, now)).toMatch(label);
  });
});

describe("workingLabel", () => {
  it.each([
    [[], null],
    [["Ledger"], "Ledger is working"],
    [["Ledger", "Domino"], "Ledger and Domino are working"],
    [["Ledger", "Domino", "Hearth"], "Ledger and 2 more are working"],
  ])("reads %j as %s", (names, label) => {
    expect(workingLabel(names)).toBe(label);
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
