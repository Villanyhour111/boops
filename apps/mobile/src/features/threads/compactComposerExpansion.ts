export interface CompactComposerMeasure {
  readonly valueLength: number;
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly compactWidth: number;
  readonly lineHeight: number;
  /** The text length the compact slot last wrapped at, or null. */
  readonly compactWrapLength: number | null;
}

/**
 * A line that fits the expanded editor may still overflow its compact slot. A line taller than
 * text (a quote chip) reports no width, so the length the compact slot wrapped at keeps it
 * expanded; otherwise widening collapses it, the slot wraps it again, and the composer loops.
 */
export function isCompactComposerExpanded(measure: CompactComposerMeasure): boolean {
  return (
    measure.valueLength > 0 &&
    (measure.contentHeight > measure.lineHeight * 1.5 ||
      (measure.compactWidth > 0 && measure.contentWidth > measure.compactWidth) ||
      (measure.compactWrapLength !== null && measure.valueLength >= measure.compactWrapLength))
  );
}

/** The wrap length to remember after the editor reports a content size. */
export function nextCompactWrapLength(input: {
  readonly expanded: boolean;
  readonly valueLength: number;
  readonly contentHeight: number;
  readonly lineHeight: number;
  readonly compactWrapLength: number | null;
}): number | null {
  if (input.valueLength === 0) return null;
  return !input.expanded && input.contentHeight > input.lineHeight * 1.5
    ? input.valueLength
    : input.compactWrapLength;
}
