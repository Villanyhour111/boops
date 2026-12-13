import {
  AVATAR_ACCESSORY_MIN_SIZE,
  AVATAR_CANVAS,
  type AvatarShape,
  avatarEyeLine,
  avatarParts,
  avatarShapeKey,
  type BotAvatarFace,
  type BotAvatarStatus,
  type BotHatchStage,
  hatchShapes,
  workingDotsBox,
  workingDotsDataUrl,
} from "@t3tools/client-runtime/bot-avatar";
import { furIdleGap, furPlayForStatus } from "@t3tools/client-runtime/fur-avatar-playback";
import {
  type AssetResource,
  FUR_CLIPS,
  type FurClip,
  type ProjectAvatar,
} from "@t3tools/contracts";
import { lookFor } from "@t3tools/shared/botAvatar";
import { furBakeKey, furLookFor, furSizeFor } from "@t3tools/shared/furAvatar";
import { type ReactNode, type Ref, type RefObject, useEffect, useRef, useState } from "react";

import { useAssetUrls } from "~/assets/assetUrls";
import { cn } from "~/lib/utils";
import { type FurBakeSource, useFurBake } from "~/state/furAvatars";

import { watchPointer } from "./avatarGaze";
import { FurSpritePlayer, reducedMotion } from "./furSprite";

export interface BotAvatarProps {
  /** Null falls back to the look the name seeds. */
  readonly avatar: ProjectAvatar | null;
  readonly name: string;
  readonly status: BotAvatarStatus;
  /** Pixels square. Below 24 the accessory drops and a dot carries the status. */
  readonly size: number;
  /** While hatching, the stage replaces the status look. */
  readonly hatchStage?: BotHatchStage | undefined;
  readonly className?: string;
}

const STATUS_LABEL: Readonly<Record<BotAvatarStatus, string>> = {
  idle: "idle",
  working: "working",
  "needs-you": "needs you",
  dozing: "dozing",
};

/** Eyes follow the pointer, and a click squints or hops, only where they're big enough to read. */
const LIVELY_MIN_SIZE = 32;
const HAPPY_MS = 700;

function Shape({ shape }: { readonly shape: AvatarShape }) {
  switch (shape.kind) {
    case "rect":
      return (
        <rect
          x={shape.x}
          y={shape.y}
          width={shape.w}
          height={shape.h}
          rx={shape.r}
          fill={shape.fill}
          opacity={shape.opacity}
        />
      );
    case "circle":
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} fill={shape.fill} />;
    case "path":
      return (
        <path
          d={shape.d}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.linecap}
          strokeLinejoin="round"
          opacity={shape.opacity}
          transform={shape.transform}
        />
      );
  }
}

function Shapes({ shapes }: { readonly shapes: ReadonlyArray<AvatarShape> }) {
  return shapes.map((shape) => <Shape key={avatarShapeKey(shape)} shape={shape} />);
}

type Moment = { readonly status: BotAvatarStatus; readonly hatchStage: BotHatchStage | undefined };

function hop(unit: number): Keyframe[] {
  return [
    { transform: "translateY(0) scale(1, 1)" },
    { transform: "translateY(0) scale(1.08, 0.9)", offset: 0.15 },
    { transform: `translateY(${-2 * unit}px) scale(0.95, 1.06)`, offset: 0.4 },
    { transform: "translateY(0) scale(1.06, 0.94)", offset: 0.7 },
    { transform: "translateY(0) scale(1, 1)" },
  ];
}

function wobble(unit: number): Keyframe[] {
  return [
    { transform: "rotate(0)" },
    { transform: `rotate(${-3 * unit}deg)`, offset: 0.25 },
    { transform: `rotate(${3 * unit}deg)`, offset: 0.6 },
    { transform: "rotate(0)" },
  ];
}

const BLINK: Keyframe[] = [
  { transform: "scaleY(1)" },
  { transform: "scaleY(0.08)", offset: 0.45 },
  { transform: "scaleY(1)" },
];

const HOP_MS = 520;

/** The one-shot motion an event plays; nothing ever loops here. */
function transitionMotion(
  before: Moment,
  after: Moment,
  size: number,
): {
  readonly target: "body" | "eyes";
  readonly keyframes: Keyframe[];
  readonly ms: number;
} | null {
  if (after.hatchStage !== before.hatchStage && after.hatchStage !== undefined) {
    return after.hatchStage === "cap"
      ? { target: "body", keyframes: hop(size / 16), ms: HOP_MS }
      : { target: "body", keyframes: wobble(1), ms: 360 };
  }
  if (after.hatchStage !== undefined || after.status === before.status) return null;
  if (after.status === "needs-you") {
    return { target: "body", keyframes: hop(size / 16), ms: HOP_MS };
  }
  if (after.status === "idle") return { target: "eyes", keyframes: BLINK, ms: 190 };
  return null;
}

function Figure({
  look,
  face,
  hatchStage,
  size,
  eyesRef,
}: {
  readonly look: ProjectAvatar;
  readonly face: BotAvatarFace;
  readonly hatchStage: BotHatchStage | undefined;
  readonly size: number;
  readonly eyesRef: Ref<SVGGElement>;
}) {
  const parts = hatchStage
    ? { body: hatchShapes(look, hatchStage, size), gaze: [], overlay: [] }
    : avatarParts(look, face, size);
  return (
    <svg
      aria-hidden
      className="block overflow-visible"
      width={size}
      height={size}
      viewBox={`0 0 ${AVATAR_CANVAS} ${AVATAR_CANVAS}`}
    >
      <Shapes shapes={parts.body} />
      <g
        ref={eyesRef}
        className="transition-[translate] duration-150 ease-out"
        style={{ transformBox: "view-box", transformOrigin: `0 ${avatarEyeLine(look)}px` }}
      >
        <Shapes shapes={parts.gaze} />
      </g>
      <Shapes shapes={parts.overlay} />
    </svg>
  );
}

export function BotAvatar(props: BotAvatarProps) {
  const fur = useFurBake(
    props.hatchStage === undefined ? furBakeKey(furLookFor(props.avatar, props.name)) : null,
  );
  return fur ? <FurBotAvatar {...props} {...fur} /> : <FigureBotAvatar {...props} />;
}

function AvatarFrame({
  name,
  status,
  hatching,
  size,
  className,
  onPointerDown,
  children,
}: {
  readonly name: string;
  readonly status: BotAvatarStatus;
  readonly hatching: boolean;
  readonly size: number;
  readonly className: string | undefined;
  readonly onPointerDown: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  const dot =
    !hatching &&
    size < AVATAR_ACCESSORY_MIN_SIZE &&
    (status === "needs-you" || status === "working");
  return (
    <span
      role="img"
      aria-label={hatching ? `${name}, hatching` : `${name}, ${STATUS_LABEL[status]}`}
      data-status={hatching ? "hatching" : status}
      className={cn("relative inline-block shrink-0", className)}
      style={{ width: size, height: size }}
      onPointerDown={onPointerDown}
    >
      {children}
      {dot ? (
        <span
          data-slot="bot-avatar-dot"
          // The cutout matches the surface behind; a surface other than background sets the token.
          className={cn(
            "-right-[3px] -bottom-[3px] absolute size-[7px] rounded-full outline-2 outline-bot-avatar-cutout",
            status === "needs-you" ? "bg-bot-needs-you" : "bg-bot-working",
          )}
        />
      ) : null}
    </span>
  );
}

const attachment = (attachmentId: string): AssetResource => ({ _tag: "attachment", attachmentId });

function spritePlayer(
  playerRef: RefObject<FurSpritePlayer | null>,
  stageRef: RefObject<HTMLSpanElement | null>,
  sheetRef: RefObject<HTMLSpanElement | null>,
) {
  if (playerRef.current === null && stageRef.current && sheetRef.current) {
    playerRef.current = new FurSpritePlayer(stageRef.current, sheetRef.current);
  }
  return playerRef.current;
}

/** The baked look: its poster at rest, and a clip over it when something happens. */
function FurBotAvatar({
  name,
  status,
  size,
  className,
  environmentId,
  bake,
}: BotAvatarProps & FurBakeSource) {
  const tier = furSizeFor(size, window.devicePixelRatio);
  const clips = FUR_CLIPS.flatMap((clip) => {
    const attachmentId = bake.clips[clip]?.[tier];
    return attachmentId === undefined ? [] : [{ clip, attachmentId }];
  });
  const [posterUrl = null, ...clipUrls] = useAssetUrls(
    environmentId,
    [bake.poster[tier], ...clips.map((entry) => entry.attachmentId)].map(attachment),
  );
  const urlOf = (clip: FurClip) =>
    clipUrls[clips.findIndex((entry) => entry.clip === clip)] ?? null;
  const idleUrl = urlOf("idle");
  const workingUrl = urlOf("working");
  const helloUrl = urlOf("hello");
  const hopUrl = urlOf("hop");
  const lively = size >= LIVELY_MIN_SIZE;

  const stageRef = useRef<HTMLSpanElement>(null);
  const sheetRef = useRef<HTMLSpanElement>(null);
  const playerRef = useRef<FurSpritePlayer>(null);

  const previous = useRef(status);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the sprite player when the status changes, or when a clip it needs arrives mid-turn
  useEffect(() => {
    const before = previous.current;
    previous.current = status;
    const next = furPlayForStatus(before, status);
    const url =
      next && { idle: idleUrl, working: workingUrl, hello: helloUrl, hop: hopUrl }[next.clip];
    const player = spritePlayer(playerRef, stageRef, sheetRef);
    if (next && url) player?.play(next, url);
    else if (before !== status) player?.stop();
  }, [status, idleUrl, workingUrl, helloUrl, hopUrl]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an idle bot breathes on a timer while the page is visible
  useEffect(() => {
    if (status !== "idle" || idleUrl === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const breathe = () => {
      timer = setTimeout(() => {
        const player = spritePlayer(playerRef, stageRef, sheetRef);
        if (document.visibilityState === "visible" && player && !player.busy) {
          player.play({ clip: "idle", loop: false }, idleUrl);
        }
        breathe();
      }, furIdleGap());
    };
    breathe();
    return () => clearTimeout(timer);
  }, [status, idleUrl]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaves the shared frame loop on unmount
  useEffect(() => () => playerRef.current?.stop(), []);

  const tap = () => {
    if (status === "working" || hopUrl === null) return;
    spritePlayer(playerRef, stageRef, sheetRef)?.play({ clip: "hop", loop: false }, hopUrl);
  };

  return (
    <AvatarFrame
      name={name}
      status={status}
      hatching={false}
      size={size}
      className={className}
      onPointerDown={lively ? tap : undefined}
    >
      <span ref={stageRef} className="group absolute inset-0">
        {posterUrl === null ? null : (
          <img
            alt=""
            src={posterUrl}
            draggable={false}
            decoding="async"
            className="block size-full group-data-playing:invisible"
          />
        )}
        <span ref={sheetRef} aria-hidden className="absolute inset-0 bg-no-repeat" />
      </span>
    </AvatarFrame>
  );
}

function FigureBotAvatar({ avatar, name, status, size, hatchStage, className }: BotAvatarProps) {
  const look = lookFor(avatar, name);
  const hatching = hatchStage !== undefined;
  const working = !hatching && status === "working";
  const lively = !hatching && size >= LIVELY_MIN_SIZE;
  const [happy, setHappy] = useState(false);
  const face: BotAvatarFace = happy && status === "idle" ? "happy" : status;
  const watching = lively && (face === "idle" || face === "needs-you");

  const bodyRef = useRef<HTMLSpanElement>(null);
  const eyesRef = useRef<SVGGElement>(null);
  const happyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const previous = useRef<Moment>({ status, hatchStage });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays a one-shot DOM animation when the status or hatch stage changes, never on mount
  useEffect(() => {
    const before = previous.current;
    previous.current = { status, hatchStage };
    if (reducedMotion()) return;
    const motion = transitionMotion(before, { status, hatchStage }, size);
    const target = motion?.target === "eyes" ? eyesRef.current : bodyRef.current;
    if (!motion || !target) return;
    const animation = target.animate(motion.keyframes, { duration: motion.ms });
    return () => animation.cancel();
  }, [status, hatchStage, size]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the eyes to the window's pointer moves while they can look
  useEffect(() => {
    const eyes = eyesRef.current;
    if (!watching || !eyes || reducedMotion()) return;
    return watchPointer(eyes);
  }, [watching]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a pending squint timer on unmount
  useEffect(() => () => clearTimeout(happyTimer.current), []);

  const squint = () => {
    if (!lively || status !== "idle" || reducedMotion()) return;
    setHappy(true);
    clearTimeout(happyTimer.current);
    happyTimer.current = setTimeout(() => setHappy(false), HAPPY_MS);
    bodyRef.current?.animate(hop(size / 16), { duration: HOP_MS });
  };

  return (
    <AvatarFrame
      name={name}
      status={status}
      hatching={hatching}
      size={size}
      className={className}
      onPointerDown={lively ? squint : undefined}
    >
      <span ref={bodyRef} className="absolute inset-0 origin-bottom">
        <Figure look={look} face={face} hatchStage={hatchStage} size={size} eyesRef={eyesRef} />
        {working ? (
          <img
            alt=""
            data-slot="bot-avatar-dots"
            src={workingDotsDataUrl()}
            className="absolute block"
            style={workingDotsBox(look, size)}
          />
        ) : null}
      </span>
    </AvatarFrame>
  );
}
