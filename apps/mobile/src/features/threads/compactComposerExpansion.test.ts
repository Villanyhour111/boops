import { describe, expect, it } from "vite-plus/test";

import { isCompactComposerExpanded, nextCompactWrapLength } from "./compactComposerExpansion";

const lineHeight = 20;

describe("isCompactComposerExpanded", () => {
  it("stays expanded for a quote chip line the compact slot wrapped", () => {
    // Compact slot: the chip plus text wraps onto two lines.
    const compact = { valueLength: 12, contentWidth: 0, contentHeight: 46, compactWidth: 180 };
    let wrap = nextCompactWrapLength({
      expanded: false,
      lineHeight,
      compactWrapLength: null,
      ...compact,
    });
    expect(isCompactComposerExpanded({ ...compact, lineHeight, compactWrapLength: wrap })).toBe(
      true,
    );
    // Expanded: one chip-tall line, which reports no width.
    const expanded = { valueLength: 12, contentWidth: 0, contentHeight: 24, compactWidth: 180 };
    wrap = nextCompactWrapLength({
      expanded: true,
      lineHeight,
      compactWrapLength: wrap,
      ...expanded,
    });
    expect(isCompactComposerExpanded({ ...expanded, lineHeight, compactWrapLength: wrap })).toBe(
      true,
    );
  });

  it("re-measures once the text is shorter than where the slot wrapped", () => {
    const measure = { valueLength: 11, contentWidth: 0, contentHeight: 24, compactWidth: 180 };
    expect(isCompactComposerExpanded({ ...measure, lineHeight, compactWrapLength: 12 })).toBe(
      false,
    );
    expect(
      nextCompactWrapLength({ ...measure, expanded: false, lineHeight, compactWrapLength: 12 }),
    ).toBe(12);
  });

  it("forgets the wrap once the composer is emptied", () => {
    expect(
      nextCompactWrapLength({
        valueLength: 0,
        contentHeight: 0,
        expanded: false,
        lineHeight,
        compactWrapLength: 12,
      }),
    ).toBeNull();
  });
});
