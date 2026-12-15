import { describe, expect, it } from "@effect/vitest";

import { bareUrlLinkLabel } from "./bareLinkLabel.ts";

describe("bareUrlLinkLabel", () => {
  it.each([
    ["https://mail.google.com/mail/u/?authuser=me@example.com#all/1a274019d65c93ca", "Gmail"],
    ["https://docs.google.com/document/d/abc/edit", "Google Docs"],
    ["https://docs.google.com/spreadsheets/d/abc/edit#gid=0", "Google Sheets"],
    ["https://docs.google.com/presentation/d/abc", "Google Slides"],
    ["https://drive.google.com/drive/folders/abc", "Google Drive"],
    ["https://calendar.google.com/calendar/r/eventedit/abc", "Google Calendar"],
    ["https://github.com", "GitHub"],
    ["https://github.com/pingdotgg", "GitHub pingdotgg"],
    ["https://github.com/pingdotgg/t3code/blob/main/README.md", "GitHub pingdotgg/t3code"],
    ["https://github.com/pingdotgg/t3code/pull/123", "pingdotgg/t3code#123"],
    ["https://github.com/pingdotgg/t3code/issues/45#issuecomment-1", "pingdotgg/t3code#45"],
    ["https://www.example.com/a/very/long/path?with=query", "example.com"],
    ["http://localhost:5173/app", "localhost:5173"],
  ])("labels the bare URL %s as %s", (url, label) => {
    expect(bareUrlLinkLabel(url, url)).toBe(label);
  });

  it.each([
    ["GFM www autolink", "www.example.com/docs", "http://www.example.com/docs", "example.com"],
    ["trailing slash", "https://example.com", "https://example.com/", "example.com"],
    [
      "percent-encoded href",
      "https://example.com/café",
      "https://example.com/caf%C3%A9",
      "example.com",
    ],
  ])("treats a %s as bare", (_, text, href, label) => {
    expect(bareUrlLinkLabel(text, href)).toBe(label);
  });

  it.each([
    ["written label", "the inbox", "https://mail.google.com/mail/u/0"],
    ["different URL as text", "https://example.com/a", "https://example.com/b"],
    ["mailto autolink", "me@example.com", "mailto:me@example.com"],
    ["unparseable href", "not a url", "not a url"],
  ])("keeps a %s", (_, text, href) => {
    expect(bareUrlLinkLabel(text, href)).toBeNull();
  });
});
