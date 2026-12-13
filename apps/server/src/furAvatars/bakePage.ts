import type { FurClip } from "@t3tools/contracts";
import {
  FUR_CELLS,
  FUR_CLIP_TIMING,
  FUR_SHEET_COLUMNS,
  furSheetGrid,
} from "@t3tools/shared/furAvatar";
import { createFurRenderer, type FurSpec } from "@t3tools/shared/furRenderer";

const WEBP_QUALITY = 0.86;

// Each frame renders once, at twice the large cell, and scales down into both sizes.
// Every call resolves to JSON: base64 WebP for each size.
export const FUR_BAKE_PAGE = `<!doctype html><html><body style="margin:0">
<canvas id="fur" width="${FUR_CELLS.large * 2}" height="${FUR_CELLS.large * 2}"></canvas>
<script>
const createFurRenderer = (${createFurRenderer.toString()});
const CELLS = ${JSON.stringify(FUR_CELLS)};
const COLUMNS = ${FUR_SHEET_COLUMNS};
const canvas = document.getElementById("fur");
const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: true });
const renderer = gl ? createFurRenderer(gl) : null;
const encode = (surface) => new Promise((resolve, reject) => surface.toBlob((blob) => {
  if (!blob || blob.type !== "image/webp") return reject(new Error("This browser cannot encode WebP."));
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
}, "image/webp", ${WEBP_QUALITY}));
const sheets = (columns, rows) => Object.entries(CELLS).map(([size, cell]) => {
  const next = document.createElement("canvas");
  next.width = columns * cell;
  next.height = rows * cell;
  const context = next.getContext("2d");
  context.imageSmoothingQuality = "high";
  return { size, cell, next, context };
});
const draw = (targets, index) => {
  for (const { cell, context } of targets) {
    context.drawImage(canvas, (index % COLUMNS) * cell, Math.floor(index / COLUMNS) * cell, cell, cell);
  }
};
const finish = async (targets) =>
  JSON.stringify(Object.fromEntries(await Promise.all(targets.map(async ({ size, next }) => [size, await encode(next)]))));
window.furBake = {
  async poster(spec) {
    if (!renderer) throw new Error("WebGL 2 is unavailable.");
    renderer.render(spec);
    const targets = sheets(1, 1);
    draw(targets, 0);
    return finish(targets);
  },
  async clip(spec, motion, frames, loop, columns, rows) {
    if (!renderer) throw new Error("WebGL 2 is unavailable.");
    const targets = sheets(columns, rows);
    for (let i = 0; i < frames; i++) {
      renderer.render(spec, renderer.pose(motion, loop ? i / frames : i / (frames - 1), spec));
      draw(targets, i);
      // Software rendering takes about a second a frame; yielding keeps the page responsive.
      if (i % 4 === 3) await new Promise((resolve) => setTimeout(resolve));
    }
    return finish(targets);
  },
};
</script></body></html>`;

export const posterExpression = (spec: FurSpec) => `window.furBake.poster(${JSON.stringify(spec)})`;

export function clipExpression(spec: FurSpec, clip: FurClip): string {
  const { frames, loop } = FUR_CLIP_TIMING[clip];
  const { columns, rows } = furSheetGrid(clip);
  return `window.furBake.clip(${JSON.stringify(spec)}, ${JSON.stringify(clip)}, ${frames}, ${loop}, ${columns}, ${rows})`;
}
