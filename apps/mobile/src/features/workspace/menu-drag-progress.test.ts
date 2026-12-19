import { expect, it } from "vite-plus/test";

import { menuDragProgress } from "./menu-drag-progress";

it.each([
  [0.5, 0.5],
  [-0.2, 0],
  [1.4, 1],
  [Number.NaN, 0],
  [Number.POSITIVE_INFINITY, 0],
  [Number.NEGATIVE_INFINITY, 0],
])("menuDragProgress(%d) is %d", (ratio, progress) => {
  expect(menuDragProgress(ratio)).toBe(progress);
});
