import { useRef, useState } from "react";
import { observeResize } from "../../lib/observeResize";

// Attach, model, mic and send beside the text, used until a single-row render measures them.
const FALLBACK_SINGLE_ROW_RESERVE_PX = 200;
const SINGLE_ROW_SLACK_PX = 4;

export interface ComposerSingleRowMeasurement {
  /** Whether the composer is currently rendered as one row. */
  readonly singleRow: boolean;
  /** The prompt is one plain paragraph. */
  readonly plainParagraph: boolean;
  readonly textWidth: number;
  readonly textHeight: number;
  readonly lineHeight: number;
  readonly editorWidth: number;
  readonly surfaceWidth: number;
}

/**
 * Whether the prompt fits beside the controls. A single row reports what the controls take
 * (`reserve`), and the stacked layout returns to one row only when the text fits in what is left,
 * so text that wrapped beside the controls never flips back and forth.
 */
export function resolveComposerSingleRow(
  measurement: ComposerSingleRowMeasurement,
  reserve: number | null,
): { readonly fits: boolean; readonly reserve: number | null } {
  const oneLine =
    measurement.plainParagraph && measurement.textHeight <= measurement.lineHeight + 1;
  if (measurement.singleRow) {
    return { fits: oneLine, reserve: measurement.surfaceWidth - measurement.editorWidth };
  }
  const singleRowWidth =
    measurement.surfaceWidth - (reserve ?? FALLBACK_SINGLE_ROW_RESERVE_PX) - SINGLE_ROW_SLACK_PX;
  return { fits: oneLine && measurement.textWidth <= singleRowWidth, reserve };
}

function measureComposerSingleRow(body: HTMLElement): ComposerSingleRowMeasurement | null {
  const surface = body.closest<HTMLElement>('[data-chat-composer-surface="true"]');
  const editor = body.querySelector<HTMLElement>('[data-testid="composer-editor"]');
  if (!surface || !editor || editor.clientWidth === 0) return null;
  const blocks = Array.from(editor.children).filter(
    (child) => !child.classList.contains("ProseMirror-gapcursor"),
  );
  const paragraph = blocks.length === 1 && blocks[0]!.tagName === "P" ? blocks[0]! : null;
  const editorStyle = getComputedStyle(editor);
  let textWidth = 0;
  let textHeight = 0;
  if (paragraph) {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const bounds = range.getBoundingClientRect();
    textWidth = bounds.width;
    textHeight = bounds.height;
  }
  return {
    singleRow: surface.dataset.composerSingleRow === "true",
    plainParagraph: paragraph !== null,
    textWidth,
    textHeight,
    lineHeight: Number.parseFloat(editorStyle.lineHeight),
    editorWidth:
      editor.clientWidth -
      Number.parseFloat(editorStyle.paddingLeft) -
      Number.parseFloat(editorStyle.paddingRight),
    surfaceWidth: surface.clientWidth,
  };
}

/** Whether the prompt fits on one row beside the controls, and the ref callback for the composer body. */
export function useComposerSingleRow(): readonly [
  boolean,
  (body: HTMLElement | null) => (() => void) | undefined,
] {
  const [fits, setFits] = useState(true);
  const reserveRef = useRef<number | null>(null);
  const observeBody = (body: HTMLElement | null) => {
    if (!body) return;
    // One layout read per frame, after the frame's DOM writes.
    let frame: number | null = null;
    const measure = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        const measurement = measureComposerSingleRow(body);
        if (!measurement) return;
        const next = resolveComposerSingleRow(measurement, reserveRef.current);
        reserveRef.current = next.reserve;
        setFits(next.fits);
      });
    };
    measure();
    const surface = body.closest<HTMLElement>('[data-chat-composer-surface="true"]');
    const editor = body.querySelector<HTMLElement>('[data-testid="composer-editor"]');
    const stopObserving = observeResize(
      [body, ...(surface ? [surface] : []), ...(editor ? [editor] : [])],
      measure,
    );
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(body, { childList: true, characterData: true, subtree: true });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      stopObserving();
      mutationObserver.disconnect();
    };
  };
  return [fits, observeBody] as const;
}
