import { expect, it } from "vite-plus/test";

import {
  type ComposerSingleRowMeasurement,
  resolveComposerSingleRow,
} from "./useComposerSingleRow";

const base: ComposerSingleRowMeasurement = {
  singleRow: true,
  plainParagraph: true,
  textWidth: 100,
  textHeight: 17,
  lineHeight: 22,
  editorWidth: 400,
  surfaceWidth: 600,
};

it("stacks once the text wraps beside the controls and stays stacked at that width", () => {
  const wrapped = resolveComposerSingleRow({ ...base, textHeight: 40 }, null);
  expect(wrapped).toEqual({ fits: false, reserve: 200 });

  // Stacked, the same text is one line in the wider editor, but would wrap again beside the controls.
  const stacked = resolveComposerSingleRow(
    { ...base, singleRow: false, textWidth: 420, editorWidth: 580 },
    wrapped.reserve,
  );
  expect(stacked.fits).toBe(false);
});

it("returns to one row when the stacked text fits beside the controls", () => {
  expect(
    resolveComposerSingleRow({ ...base, singleRow: false, textWidth: 300, editorWidth: 580 }, 200)
      .fits,
  ).toBe(true);
});

it("stacks anything but one plain paragraph", () => {
  expect(resolveComposerSingleRow({ ...base, plainParagraph: false }, null).fits).toBe(false);
});
