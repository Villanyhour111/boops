import type { FurClip } from "@t3tools/contracts";
import { FUR_CLIP_TIMING, FUR_FPS } from "@t3tools/shared/furAvatar";

import type { BotStatus } from "./state/botList.ts";

export interface FurPlay {
  readonly clip: FurClip;
  readonly loop: boolean;
}

/**
 * What a status change plays. Working loops until it ends; needs-you waves once; finishing a
 * turn hops once. Everything else rests on the poster.
 */
export function furPlayForStatus(before: BotStatus | undefined, after: BotStatus): FurPlay | null {
  if (after === "working") return { clip: "working", loop: true };
  if (after === before) return null;
  if (after === "needs-you") return { clip: "hello", loop: false };
  if (after === "idle" && (before === "working" || before === "needs-you")) {
    return { clip: "hop", loop: false };
  }
  return null;
}

/** Idle bots breathe and blink every so often; this many milliseconds apart, give or take half. */
const FUR_IDLE_GAP_MS = 9_000;

export const furIdleGap = (random: () => number = Math.random) =>
  FUR_IDLE_GAP_MS * (0.5 + random());

/** The frame to show `elapsedMs` into a play, or null once a one-shot has ended. */
export function furFrameAt(play: FurPlay, elapsedMs: number): number | null {
  const { frames } = FUR_CLIP_TIMING[play.clip];
  const frame = Math.max(0, Math.floor((elapsedMs * FUR_FPS) / 1000));
  if (play.loop) return frame % frames;
  return frame < frames ? frame : null;
}
