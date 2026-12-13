import {
  BOT_AVATAR_SHAPES,
  FUR_EXTRAS,
  FUR_FACES,
  FUR_SHAPES,
  type BotAvatarShape,
  type FurClip,
  type FurLook,
  type FurSize,
  type ProjectAvatar,
} from "@t3tools/contracts";

import { lookFor } from "./botAvatar.ts";
import type { FurSpec } from "./furRenderer.ts";

/** Bump when the renderer or a clip changes, so every look bakes again. */
const FUR_BAKE_VERSION = 3;
export const FUR_FPS = 24;
/** Pixels square per baked frame at each size. */
export const FUR_CELLS: Readonly<Record<FurSize, number>> = { small: 128, large: 384 };
export const FUR_SHEET_COLUMNS = 8;

export interface FurClipTiming {
  readonly frames: number;
  readonly loop: boolean;
}

/** Frame counts at FUR_FPS. A loop's last frame leads back into its first. */
export const FUR_CLIP_TIMING: Readonly<Record<FurClip, FurClipTiming>> = {
  idle: { frames: 58, loop: true },
  working: { frames: 30, loop: true },
  hello: { frames: 42, loop: false },
  hop: { frames: 27, loop: false },
};

/** The baked size that covers a slot of `points` without stretching it far. */
export const furSizeFor = (points: number, pixelRatio: number): FurSize =>
  points * pixelRatio > FUR_CELLS.small * 1.25 ? "large" : "small";

/** Where frame `index` of a clip sits in its sheet, in cells. */
export function furSheetCell(index: number): { readonly column: number; readonly row: number } {
  return { column: index % FUR_SHEET_COLUMNS, row: Math.floor(index / FUR_SHEET_COLUMNS) };
}

export function furSheetGrid(clip: FurClip): { readonly columns: number; readonly rows: number } {
  const { frames } = FUR_CLIP_TIMING[clip];
  const columns = Math.min(frames, FUR_SHEET_COLUMNS);
  return { columns, rows: Math.ceil(frames / columns) };
}

/** Editor names for each option, in contract order. */
export const FUR_OPTION_LABELS = {
  shape: {
    round: "Round",
    flame: "Flame",
    box: "Box",
    pear: "Pear",
    wild: "Wild",
    pillow: "Pillow",
  },
  face: {
    classic: "Classic",
    wonky: "Wonky",
    sleepy: "Sleepy",
    button: "Button",
    mono: "Mono",
    specs: "Specs",
  },
  extra: {
    none: "None",
    antennae: "Antennae",
    ears: "Ears",
    sprout: "Sprout",
    wings: "Wings",
    star: "Star",
  },
} as const satisfies {
  readonly shape: Readonly<Record<FurLook["shape"], string>>;
  readonly face: Readonly<Record<FurLook["face"], string>>;
  readonly extra: Readonly<Record<FurLook["extra"], string>>;
};

/** The coat colours the editors offer; any `#rrggbb` is valid. */
export const FUR_PALETTE = [
  "#201e2e",
  "#fff0d6",
  "#ff6742",
  "#ffcf33",
  "#99df2c",
  "#38d8a4",
  "#56dcff",
  "#3062ff",
  "#bb76ff",
  "#ff66ad",
] as const;

const HUE_COATS: Readonly<Record<ProjectAvatar["hue"], string>> = {
  tomato: "#ff6742",
  tangerine: "#ff8a3d",
  butter: "#ffcf33",
  lime: "#99df2c",
  mint: "#38d8a4",
  teal: "#2bbfb3",
  sky: "#56dcff",
  periwinkle: "#7b8cff",
  lavender: "#bb76ff",
  grape: "#8a4fd8",
  bubblegum: "#ff66ad",
  rose: "#ff5c7a",
};

const SHAPE_BODIES: Readonly<Record<BotAvatarShape, FurLook["shape"]>> = {
  gumdrop: "pear",
  round: "round",
  box: "box",
  onigiri: "flame",
  bean: "pillow",
  mochi: "round",
  ghost: "wild",
  drop: "flame",
};

const ACCESSORY_EXTRAS: Readonly<Record<ProjectAvatar["accessory"], FurLook["extra"]>> = {
  none: "none",
  rabbit: "ears",
  antenna: "antennae",
  handle: "antennae",
  sprout: "sprout",
  bow: "star",
  phones: "wings",
  crown: "star",
};

const ACCENTS = ["#ffcf33", "#fff0d6", "#56dcff", "#ff66ad", "#99df2c"] as const;

function seed(text: string, salt: string): number {
  let h = 2166136261;
  for (const char of `${text}#${salt}`) {
    h ^= char.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The fur look a legacy avatar becomes: its hue, body and accessory, with eyes seeded from the name. */
function furFromLegacy(avatar: ProjectAvatar, name: string): FurLook {
  const coat = HUE_COATS[avatar.hue];
  const accents = ACCENTS.filter((accent) => accent !== coat);
  return {
    shape:
      SHAPE_BODIES[
        avatar.shape ?? BOT_AVATAR_SHAPES[seed(name, "shape") % BOT_AVATAR_SHAPES.length]!
      ],
    face: FUR_FACES[seed(name, "face") % FUR_FACES.length]!,
    extra: ACCESSORY_EXTRAS[avatar.accessory],
    coat,
    accent: accents[seed(name, "accent") % accents.length]!,
  };
}

/** The bot's fur look; avatars saved before fur, and bots with none, derive one. */
export function furLookFor(avatar: ProjectAvatar | null | undefined, name: string): FurLook {
  return avatar?.fur ?? furFromLegacy(lookFor(avatar, name), name);
}

/** A random look, for rerolls. */
export function randomFurLook(random: () => number = Math.random): FurLook {
  const any = <T>(options: ReadonlyArray<T>): T => options[Math.floor(random() * options.length)]!;
  const coat = any(FUR_PALETTE);
  return {
    shape: any(FUR_SHAPES),
    face: any(FUR_FACES),
    extra: any(FUR_EXTRAS),
    coat,
    accent: any(FUR_PALETTE.filter((color) => color !== coat)),
  };
}

const rgb = (hex: string): readonly [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16) / 255,
  Number.parseInt(hex.slice(3, 5), 16) / 255,
  Number.parseInt(hex.slice(5, 7), 16) / 255,
];

export function furSpec(look: FurLook): FurSpec {
  return {
    shape: FUR_SHAPES.indexOf(look.shape),
    face: FUR_FACES.indexOf(look.face),
    extra: FUR_EXTRAS.indexOf(look.extra),
    coat: rgb(look.coat),
    accent: rgb(look.accent),
  };
}

/** Names a bake: equal looks share one, and any change to the look or the renderer makes a new one. */
export function furBakeKey(look: FurLook): string {
  const text = [FUR_BAKE_VERSION, look.shape, look.face, look.extra, look.coat, look.accent].join(
    "|",
  );
  return `v${FUR_BAKE_VERSION}-${seed(text, "bake").toString(36)}${seed(text, "check").toString(36)}`;
}
