import {
  FUR_EXTRAS,
  FUR_FACES,
  FUR_SHAPES,
  type FurLook,
  type ProjectAvatar,
} from "@t3tools/contracts";
import { familySpec } from "@t3tools/shared/botAvatar";
import {
  FUR_CLIP_TIMING,
  FUR_FPS,
  FUR_OPTION_LABELS,
  FUR_PALETTE,
  furBakeKey,
  furLookFor,
  furSpec,
  randomFurLook,
} from "@t3tools/shared/furAvatar";
import { createFurRenderer, type FurRenderer, type FurSpec } from "@t3tools/shared/furRenderer";
import { DicesIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Toggle } from "~/components/ui/toggle";
import { cn } from "~/lib/utils";
import { useFurBake } from "~/state/furAvatars";

import { BotAvatar } from "./BotAvatar";
import { reducedMotion } from "./furSprite";

export interface BotAvatarPickerProps {
  readonly name: string;
  /** Null previews the look the server would pick for this name, until the user changes it. */
  readonly value: ProjectAvatar | null;
  /** Looks of the user's other bots on this environment, which the server's pick avoids. */
  readonly siblings: ReadonlyArray<ProjectAvatar>;
  readonly onChange: (avatar: ProjectAvatar) => void;
}

const PREVIEW_SIZE = 120;
const HOP_MS = (FUR_CLIP_TIMING.hop.frames / FUR_FPS) * 1000;

/** A live WebGL view of a look: drawn once per change, animated only through a short hop. */
class FurStage {
  private spec: FurSpec | null = null;
  private hopStart: number | null = null;
  private frame = 0;

  private constructor(private readonly renderer: FurRenderer) {}

  static create(canvas: HTMLCanvasElement): FurStage | null {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    if (!gl) return null;
    try {
      return new FurStage(createFurRenderer(gl));
    } catch {
      return null;
    }
  }

  show(spec: FurSpec) {
    this.spec = spec;
    if (this.hopStart === null) this.renderer.render(spec);
  }

  hop() {
    if (this.spec === null || reducedMotion()) return;
    this.hopStart = performance.now();
    if (this.frame === 0) this.frame = requestAnimationFrame(this.step);
  }

  private step = (now: number) => {
    this.frame = 0;
    const spec = this.spec;
    if (spec === null || this.hopStart === null) return;
    const t = Math.max(0, (now - this.hopStart) / HOP_MS);
    if (t >= 1) {
      this.hopStart = null;
      this.renderer.render(spec);
      return;
    }
    this.renderer.render(spec, this.renderer.pose("hop", t, spec));
    this.frame = requestAnimationFrame(this.step);
  };

  // Leaves the context alive: a StrictMode remount gets the same canvas and context back.
  dispose() {
    cancelAnimationFrame(this.frame);
  }
}

function FurPreview({
  look,
  bounce,
  avatar,
  name,
}: {
  readonly look: FurLook;
  /** Bumped by the changes that should hop; colour drags only redraw. */
  readonly bounce: number;
  readonly avatar: ProjectAvatar;
  readonly name: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<FurStage | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const baked = useFurBake(unavailable ? furBakeKey(look) : null) !== null;
  const { shape, face, extra, coat, accent } = look;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the canvas's WebGL context, released on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = FurStage.create(canvas);
    if (!stage) {
      setUnavailable(true);
      return;
    }
    stageRef.current = stage;
    return () => {
      stageRef.current = null;
      stage.dispose();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- redraws the WebGL canvas when the look changes
  useEffect(() => {
    stageRef.current?.show(furSpec({ shape, face, extra, coat, accent }));
  }, [shape, face, extra, coat, accent]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the canvas's hop when an option is picked
  useEffect(() => {
    if (bounce > 0) stageRef.current?.hop();
  }, [bounce]);

  if (unavailable) {
    return baked ? (
      <BotAvatar avatar={avatar} name={name} status="idle" size={PREVIEW_SIZE} />
    ) : (
      <p
        className="flex items-center justify-center text-center text-muted-foreground text-xs"
        style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
      >
        This browser cannot show the 3D preview.
      </p>
    );
  }
  const pixels = Math.round(PREVIEW_SIZE * window.devicePixelRatio);
  return (
    <canvas
      ref={canvasRef}
      aria-label={`${name}'s look`}
      role="img"
      width={pixels}
      height={pixels}
      style={{ width: PREVIEW_SIZE, height: PREVIEW_SIZE }}
    />
  );
}

function OptionGroup<T extends string>({
  label,
  options,
  labels,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: ReadonlyArray<T>;
  readonly labels: Readonly<Record<T, string>>;
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1.5">
      <span id={id} className="font-medium text-muted-foreground text-xs">
        {label}
      </span>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => (
          <Toggle
            key={option}
            variant="outline"
            size="sm"
            pressed={value === option}
            onPressedChange={(pressed) => {
              if (pressed) onChange(option);
            }}
          >
            {labels[option]}
          </Toggle>
        ))}
      </div>
    </div>
  );
}

const SWATCH =
  "size-6 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const CUSTOM_SWATCH =
  "conic-gradient(#ff5454, #ffdf40, #63ee97, #3ed5fb, #756afe, #ea6ce5, #ff5454)";
const PICKED = "ring-2 ring-foreground ring-offset-2 ring-offset-background";

function ColorGroup({
  label,
  value,
  onPick,
  onCustom,
}: {
  readonly label: string;
  readonly value: string;
  readonly onPick: (color: string) => void;
  readonly onCustom: (color: string) => void;
}) {
  const id = useId();
  const custom = !FUR_PALETTE.some((color) => color === value);
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-1.5">
      <span id={id} className="font-medium text-muted-foreground text-xs">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {FUR_PALETTE.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            aria-pressed={value === color}
            className={cn(SWATCH, "border border-foreground/10", value === color && PICKED)}
            style={{ backgroundColor: color }}
            onClick={() => onPick(color)}
          />
        ))}
        <label
          className={cn(
            SWATCH,
            "relative overflow-hidden border border-foreground/10 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring",
            custom && PICKED,
          )}
          style={{ background: custom ? value : CUSTOM_SWATCH }}
        >
          <input
            type="color"
            aria-label={`Custom ${label.toLowerCase()} colour`}
            value={value}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={(event) => {
              const color = event.target.value.toLowerCase();
              if (/^#[0-9a-f]{6}$/.test(color)) onCustom(color);
            }}
          />
        </label>
      </div>
    </div>
  );
}

export function BotAvatarPicker({ name, value, siblings, onChange }: BotAvatarPickerProps) {
  const current = value ?? familySpec(name, siblings);
  const look = furLookFor(current, name);
  const [bounce, setBounce] = useState(0);
  const edit = (fur: FurLook, hop = true) => {
    onChange({ ...current, fur });
    if (hop) setBounce((count) => count + 1);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <FurPreview look={look} bounce={bounce} avatar={{ ...current, fur: look }} name={name} />
        <Button variant="outline" size="sm" onClick={() => edit(randomFurLook())}>
          <DicesIcon />
          Reroll
        </Button>
      </div>
      <OptionGroup
        label="Shape"
        options={FUR_SHAPES}
        labels={FUR_OPTION_LABELS.shape}
        value={look.shape}
        onChange={(shape) => edit({ ...look, shape })}
      />
      <OptionGroup
        label="Eyes"
        options={FUR_FACES}
        labels={FUR_OPTION_LABELS.face}
        value={look.face}
        onChange={(face) => edit({ ...look, face })}
      />
      <OptionGroup
        label="Accessory"
        options={FUR_EXTRAS}
        labels={FUR_OPTION_LABELS.extra}
        value={look.extra}
        onChange={(extra) => edit({ ...look, extra })}
      />
      <ColorGroup
        label="Coat"
        value={look.coat}
        onPick={(coat) => edit({ ...look, coat })}
        onCustom={(coat) => edit({ ...look, coat }, false)}
      />
      <ColorGroup
        label="Accent"
        value={look.accent}
        onPick={(accent) => edit({ ...look, accent })}
        onCustom={(accent) => edit({ ...look, accent }, false)}
      />
    </div>
  );
}
