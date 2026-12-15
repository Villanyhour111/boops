import { describe, expect, it } from "vite-plus/test";

import { collectThreadFindRanges } from "./threadFindHighlights";

function row(html: string) {
  const container = document.createElement("div");
  container.innerHTML = `<div data-timeline-row-id="row"><div data-thread-find-text>${html}</div></div>`;
  return container;
}

describe("collectThreadFindRanges", () => {
  it("finds matches split across inline token spans, in order", () => {
    const container = row(
      "<pre><code><span>con</span><span>st</span> a = <span>c</span>onst; const</code></pre>",
    );
    const ranges = collectThreadFindRanges(container, "const");
    expect(ranges.map((match) => [match.occurrence, match.range.toString()])).toEqual([
      [0, "const"],
      [1, "const"],
      [2, "const"],
    ]);
  });

  it("counts a fold's text toward the entry it shows, apart from the row", () => {
    const container = document.createElement("div");
    container.innerHTML = `<div data-timeline-row-id="fold"><div data-thread-find-text>run</div><div data-thread-find-text data-thread-find-entry="reply-1">run run</div></div>`;
    expect(
      collectThreadFindRanges(container, "run").map((match) => [match.rowId, match.occurrence]),
    ).toEqual([
      ["fold", 0],
      ["reply-1", 0],
      ["reply-1", 1],
    ]);
  });
});
