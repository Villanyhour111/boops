// Packs rendered frames into what the site loads:
// `node render/encode.mjs lineup|films|story|night|share [name ...]`.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import sharp from "sharp";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const frames = process.env.BOOPS_RENDER_OUT ?? NodePath.join(here, "out");
const media = NodePath.join(here, "../public/media");
const cast = Object.keys(JSON.parse(NodeFS.readFileSync(NodePath.join(here, "cast.json"), "utf8")));

const STILL = 960;
const BOOP = 640;
const BOOP_SHADOW = 192;
const COLUMNS = 7;
const ROWS = 5;
const BOOP_COLUMNS = 5;
const FEATHER = 9;
const CHANGED = 12;
const EYES_QUALITY = 76;
const GROUND = 0.85;
// Shadows land on whatever colour the page paints, so they are plum rather than grey.
const SHADE = { r: 52, g: 14, b: 44 };

const clear = (width, height) =>
  sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });

/** A bot's shadow, which fades out before the cell ends. */
async function shadow(folder, name, size) {
  const { data } = await sharp(NodePath.join(folder, `${name}-shadow.png`))
    .extractChannel("alpha")
    .resize(size, size, { kernel: "cubic" })
    .blur(Math.max(0.5, size / 320))
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const across = (x / size - 0.5) / 0.48;
      const down = (y / size - GROUND) / (y / size < GROUND ? 0.2 : 0.14);
      const fade = Math.max(0, 1 - Math.hypot(across, down) ** 2);
      const shade = Math.max(0, data[y * size + x] - 14) * 0.98;
      data[y * size + x] = shade * fade * fade * (3 - 2 * fade);
    }
  }
  return sharp({ create: { width: size, height: size, channels: 3, background: SHADE } })
    .joinChannel(data, { raw: { width: size, height: size, channels: 1 } })
    .png()
    .toBuffer();
}

const pixels = (file, width, height) =>
  sharp(file).resize(width, height).ensureAlpha().raw().toBuffer();

const smooth = (file, width, height) =>
  sharp(file).resize(width, height).removeAlpha().blur(2.5).raw().toBuffer();

/**
 * One eye cell with only what changed since the still: fur that never moves would fill the atlas and
 * could show a seam. Comparing smoothed copies ignores render noise.
 */
async function moved(file, still, width, height) {
  const [cell, now, before] = await Promise.all([
    pixels(file, width, height),
    smooth(file, width, height),
    smooth(still, width, height),
  ]);
  const changed = Buffer.alloc(width * height);
  for (let i = 0; i < changed.length; i++) {
    const at = i * 3;
    const difference = Math.max(
      Math.abs(now[at] - before[at]),
      Math.abs(now[at + 1] - before[at + 1]),
      Math.abs(now[at + 2] - before[at + 2]),
    );
    if (difference > CHANGED) changed[i] = 255;
  }
  // Blurring and boosting grows the area by about FEATHER pixels; the second blur softens its edge.
  const raw = { raw: { width, height, channels: 1 } };
  const grown = await sharp(changed, raw)
    .blur(FEATHER / 2)
    .linear(24, 0)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const mask = await sharp(grown, raw).blur(2).extractChannel(0).raw().toBuffer();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const edge = Math.min(x, y, width - 1 - x, height - 1 - y);
      cell[i * 4 + 3] *= (mask[i] / 255) * Math.min(1, (edge + 0.5) / FEATHER);
    }
  }
  return cell;
}

async function lineup(name) {
  const folder = NodePath.join(frames, "lineup", name);
  const out = NodePath.join(media, "bots");
  NodeFS.mkdirSync(out, { recursive: true });
  const [left, top, right, bottom] = JSON.parse(
    NodeFS.readFileSync(NodePath.join(folder, "box.json"), "utf8"),
  );
  const width = Math.round((right - left) * STILL);
  const height = Math.round((bottom - top) * STILL);

  const still = await sharp(await shadow(folder, "still", STILL))
    .composite([{ input: NodePath.join(folder, "still.png") }])
    .png()
    .toBuffer();
  await sharp(still)
    .webp({ quality: 90, alphaQuality: 90, effort: 6 })
    .toFile(`${out}/${name}.webp`);

  // The chat list shows a face in a circle.
  const face = Math.round(STILL * 0.56);
  await sharp(still)
    .extract({
      left: Math.round(((left + right) / 2) * STILL - face / 2),
      top: Math.round(((top + bottom) / 2) * STILL - face * 0.56),
      width: face,
      height: face,
    })
    .resize(144, 144)
    .webp({ quality: 88, effort: 6 })
    .toFile(`${out}/${name}-face.webp`);

  const cells = [];
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      cells.push({ file: `gaze-${column}${row}.png`, column, row });
    }
  }
  cells.push({ file: "blink.png", column: 0, row: ROWS });
  const box = { left: Math.round(left * STILL), top: Math.round(top * STILL), width, height };
  const rested = await sharp(NodePath.join(folder, "still.png")).extract(box).png().toBuffer();
  await clear(width * COLUMNS, height * (ROWS + 1))
    .composite(
      await Promise.all(
        cells.map(async ({ file, column, row }) => ({
          input: await moved(NodePath.join(folder, file), rested, width, height),
          raw: { width, height, channels: 4 },
          left: column * width,
          top: row * height,
        })),
      ),
    )
    .webp({ quality: EYES_QUALITY, alphaQuality: 90, effort: 6 })
    .toFile(`${out}/${name}-eyes.webp`);

  const boops = NodeFS.readdirSync(folder)
    .filter((file) => /^boop-\d+\.png$/.test(file))
    .toSorted();
  const strip = async (size, draw, options, file) =>
    clear(size * BOOP_COLUMNS, size * Math.ceil(boops.length / BOOP_COLUMNS))
      .composite(
        await Promise.all(
          boops.map(async (boop, index) => ({
            input: await draw(boop),
            left: (index % BOOP_COLUMNS) * size,
            top: Math.floor(index / BOOP_COLUMNS) * size,
          })),
        ),
      )
      .webp({ effort: 6, ...options })
      .toFile(`${out}/${name}-${file}.webp`);
  // Few alpha levels keep the furry edge small but would band a soft shadow, so that has its own
  // little strip.
  const bot = (boop) => sharp(NodePath.join(folder, boop)).resize(BOOP, BOOP).toBuffer();
  await strip(BOOP, bot, { quality: 68, alphaQuality: 50 }, "boop");
  const under = (boop) => shadow(folder, boop.slice(0, -".png".length), BOOP_SHADOW);
  await strip(BOOP_SHADOW, under, { quality: 60, alphaQuality: 100 }, "boop-shadow");

  const boxes = NodePath.join(here, "../src/scripts/boxes.json");
  const known = JSON.parse(NodeFS.readFileSync(boxes, "utf8"));
  known[name] = { x: left, y: top, w: right - left, h: bottom - top };
  const sorted = Object.fromEntries(cast.filter((id) => known[id]).map((id) => [id, known[id]]));
  NodeFS.writeFileSync(boxes, `${JSON.stringify(sorted, null, 2)}\n`);
}

const scene = (name) => NodePath.join(frames, "scenes", name);
const numbered = (folder, index) => NodePath.join(folder, `${String(index).padStart(3, "0")}.png`);

function video(folder, first, count, crf, file) {
  for (let index = first; index < first + count; index++) {
    if (!NodeFS.existsSync(numbered(folder, index)))
      throw new Error(`${folder} has no frame ${index}.`);
  }
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  // The films seek to the boop, so they need more keyframes than the default.
  const input = [
    "-framerate",
    "24",
    "-start_number",
    String(first),
    "-i",
    NodePath.join(folder, "%03d.png"),
  ];
  const options = {
    v: "error",
    "frames:v": String(count),
    vf: "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
    "c:v": "libx264",
    preset: "veryslow",
    crf: String(crf),
    "profile:v": "high",
    g: "48",
    colorspace: "bt709",
    color_primaries: "bt709",
    color_trc: "bt709",
    color_range: "tv",
    movflags: "+faststart",
  };
  const args = Object.entries(options).flatMap(([name, value]) => [`-${name}`, value]);
  NodeChildProcess.execFileSync("ffmpeg", ["-y", ...input, ...args, "-an", file]);
}

async function picture(source, file, quality) {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  await sharp(source).removeAlpha().webp({ quality, effort: 6 }).toFile(file);
}

async function film(name) {
  const folder = scene(`film-${name}`);
  video(folder, 0, 96, 26, `${media}/films/${name}.mp4`);
  await picture(numbered(folder, 0), `${media}/films/${name}.webp`, 84);
}

async function story(shape) {
  const folder = scene(`story-${shape}`);
  for (let index = 0; index < 67; index++) {
    const file = `${media}/story/${shape}/${String(index).padStart(2, "0")}.webp`;
    await picture(numbered(folder, index), file, 52);
  }
  video(folder, 67, 145, 27, `${media}/story/sorted-${shape}.mp4`);
  await picture(numbered(folder, 211), `${media}/story/end-${shape}.webp`, 84);
}

async function night(shape) {
  const folder = scene(`night-${shape}`);
  video(folder, 0, 96, 24, `${media}/night/${shape}.mp4`);
  await picture(numbered(folder, 0), `${media}/night/${shape}.webp`, 82);
}

/** Photographs share.html, which lays out the finished stills under the headline. */
async function share() {
  const shot = NodePath.join(frames, "share.png");
  NodeFS.mkdirSync(frames, { recursive: true });
  NodeChildProcess.execFileSync(
    process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [
      "--headless=new",
      "--allow-file-access-from-files",
      "--hide-scrollbars",
      "--window-size=1200,630",
      "--virtual-time-budget=5000",
      `--user-data-dir=${NodePath.join(frames, "chrome")}`,
      `--screenshot=${shot}`,
      NodeURL.pathToFileURL(NodePath.join(here, "share.html")).href,
    ],
    { stdio: "ignore", timeout: 60_000 },
  );
  await sharp(shot)
    .removeAlpha()
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(NodePath.join(here, "../public/og.jpg"));
}

const tasks = {
  lineup: [lineup, cast],
  films: [film, cast],
  story: [story, ["wide", "tall"]],
  night: [night, ["wide", "tall"]],
  share: [share, ["share"]],
};
const [task, ...names] = process.argv.slice(2);
if (!tasks[task]) throw new Error(`Say what to encode: ${Object.keys(tasks).join(", ")}.`);
const [encode, everything] = tasks[task];
for (const name of names.length ? names : everything) await encode(name);
