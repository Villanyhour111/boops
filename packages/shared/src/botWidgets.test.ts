import { BOT_WIDGET_MAX_ARRAY_ITEMS } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { pruneData, resolveValue } from "./botWidgets.ts";

describe("pruneData", () => {
  it("keeps only read paths, whole arrays under a read prefix, and caps long arrays", () => {
    const data = {
      score: { us: 3, them: 2, history: [1, 2] },
      tasks: [{ text: "a", done: false }],
      points: Array.from({ length: 100 }, (_, index) => index),
      secret: "unused",
    };
    const pruned = pruneData(data, ["score.us", "tasks", "tasks.0.text", "points", "missing.x"]);
    expect(pruned).toEqual({
      score: { us: 3 },
      tasks: [{ text: "a", done: false }],
      points: data.points.slice(0, BOT_WIDGET_MAX_ARRAY_ITEMS),
    });
    expect(resolveValue("{tasks.0.text}", pruned)).toBe("a");
  });
});
