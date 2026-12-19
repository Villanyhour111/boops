/**
 * How far open the menu is for a drag, from 0 to 1. A non-finite ratio (a zero-width panel on the
 * first layout pass) reads as closed rather than reaching an animated style as NaN.
 */
export function menuDragProgress(ratio: number) {
  "worklet";
  return Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
}
