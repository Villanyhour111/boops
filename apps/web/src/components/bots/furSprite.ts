import { type FurPlay, furFrameAt } from "@t3tools/client-runtime/fur-avatar-playback";
import { furSheetCell, furSheetGrid } from "@t3tools/shared/furAvatar";

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Running {
  readonly player: FurSpritePlayer;
  readonly play: FurPlay;
  readonly start: number;
  frame: number;
}

// One frame loop steps every playing avatar, and stops when none is.
const running = new Set<Running>();
let tickFrame = 0;

function tick(now: number) {
  tickFrame = 0;
  for (const entry of running) {
    const frame = furFrameAt(entry.play, now - entry.start);
    if (frame === null) {
      entry.player.clear();
    } else if (frame !== entry.frame) {
      entry.frame = frame;
      entry.player.show(entry.play, frame);
    }
  }
  if (running.size > 0) tickFrame = requestAnimationFrame(tick);
}

/**
 * Plays baked clips over an avatar's poster. The stage gets `data-playing` while a sheet shows,
 * so the poster can hide beneath it; the sheet's background is never set by React.
 */
export class FurSpritePlayer {
  private current: Running | null = null;
  private token = 0;

  constructor(
    private readonly stage: HTMLElement,
    private readonly sheet: HTMLElement,
  ) {}

  get busy() {
    return this.current !== null;
  }

  /** Starts once the sheet has decoded, so the poster never gives way to a blank frame. */
  play(play: FurPlay, url: string) {
    if (reducedMotion()) return;
    const current = this.current;
    if (current?.play.loop && current.play.clip === play.clip) return;
    const token = ++this.token;
    const image = new Image();
    image.src = url;
    image.decode().then(
      () => {
        if (token !== this.token) return;
        this.clear();
        const { columns, rows } = furSheetGrid(play.clip);
        this.sheet.style.backgroundImage = `url("${url}")`;
        this.sheet.style.backgroundSize = `${columns * 100}% ${rows * 100}%`;
        this.show(play, 0);
        this.stage.dataset.playing = "";
        const entry: Running = { player: this, play, start: performance.now(), frame: 0 };
        this.current = entry;
        running.add(entry);
        if (tickFrame === 0) tickFrame = requestAnimationFrame(tick);
      },
      () => {},
    );
  }

  show(play: FurPlay, frame: number) {
    const { columns, rows } = furSheetGrid(play.clip);
    const { column, row } = furSheetCell(frame);
    const x = columns > 1 ? (column / (columns - 1)) * 100 : 0;
    const y = rows > 1 ? (row / (rows - 1)) * 100 : 0;
    this.sheet.style.backgroundPosition = `${x}% ${y}%`;
  }

  stop() {
    this.token += 1;
    this.clear();
  }

  /** Back to the poster, leaving a sheet that is still decoding to start. */
  clear() {
    if (this.current) running.delete(this.current);
    this.current = null;
    delete this.stage.dataset.playing;
    this.sheet.style.backgroundImage = "";
  }
}
