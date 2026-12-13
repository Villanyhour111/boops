import type { FurClip } from "@t3tools/contracts";
import {
  FUR_CELL,
  FUR_CLIP_TIMING,
  FUR_SHEET_COLUMNS,
  furSheetGrid,
} from "@t3tools/shared/furAvatar";
import { createFurRenderer, type FurSpec } from "@t3tools/shared/furRenderer";

const WEBP_QUALITY = 0.86;

// Renders at twice the cell size and scales down, which smooths the strands' edges.
export const FUR_BAKE_PAGE = `<!doctype html><html><body style="margin:0">
<canvas id="fur" width="${FUR_CELL * 2}" height="${FUR_CELL * 2}"></canvas>
<script>
const createFurRenderer = (${createFurRenderer.toString()});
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
const surface = (width, height) => {
  const next = document.createElement("canvas");
  next.width = width;
  next.height = height;
  const context = next.getContext("2d");
  context.imageSmoothingQuality = "high";
  return [next, context];
};
window.furBake = {
  async poster(spec) {
    if (!renderer) throw new Error("WebGL 2 is unavailable.");
    renderer.render(spec);
    const [still, context] = surface(${FUR_CELL}, ${FUR_CELL});
    context.drawImage(canvas, 0, 0, ${FUR_CELL}, ${FUR_CELL});
    return encode(still);
  },
  async clip(spec, motion, frames, loop, columns, rows) {
    if (!renderer) throw new Error("WebGL 2 is unavailable.");
    const [sheet, context] = surface(columns * ${FUR_CELL}, rows * ${FUR_CELL});
    for (let i = 0; i < frames; i++) {
      renderer.render(spec, renderer.pose(motion, loop ? i / frames : i / (frames - 1), spec));
      const x = (i % ${FUR_SHEET_COLUMNS}) * ${FUR_CELL}, y = Math.floor(i / ${FUR_SHEET_COLUMNS}) * ${FUR_CELL};
      context.drawImage(canvas, x, y, ${FUR_CELL}, ${FUR_CELL});
      // Software rendering takes about a second a frame; yielding keeps the page responsive.
      if (i % 4 === 3) await new Promise((resolve) => setTimeout(resolve));
    }
    return encode(sheet);
  },
};
</script></body></html>`;

export const posterExpression = (spec: FurSpec) => `window.furBake.poster(${JSON.stringify(spec)})`;

export function clipExpression(spec: FurSpec, clip: FurClip): string {
  const { frames, loop } = FUR_CLIP_TIMING[clip];
  const { columns, rows } = furSheetGrid(clip);
  return `window.furBake.clip(${JSON.stringify(spec)}, ${JSON.stringify(clip)}, ${frames}, ${loop}, ${columns}, ${rows})`;
}
