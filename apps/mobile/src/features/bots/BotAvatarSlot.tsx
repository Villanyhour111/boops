import {
  AVATAR_ACCESSORY_MIN_SIZE,
  AVATAR_CANVAS,
  type AvatarShape,
  avatarShapeKey,
  avatarShapes,
  hatchShapes,
  workingDotsBox,
  workingDotsDataUrl,
} from "@t3tools/client-runtime/bot-avatar";
import {
  type FurPlay,
  furIdleGap,
  furPlayForStatus,
} from "@t3tools/client-runtime/fur-avatar-playback";
import type { BotStatus } from "@t3tools/client-runtime/state/bot-list";
import type {
  AssetResource,
  EnvironmentId,
  FurAvatarBake,
  ProjectAvatar,
} from "@t3tools/contracts";
import { lookFor } from "@t3tools/shared/botAvatar";
import {
  FUR_CLIP_TIMING,
  FUR_FPS,
  FUR_SHEET_COLUMNS,
  furBakeKey,
  furLookFor,
  furSheetGrid,
  furSizeFor,
} from "@t3tools/shared/furAvatar";
import { Image } from "expo-image";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PixelRatio, View } from "react-native";
import Reanimated, {
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";

import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { assetImageSource } from "../../lib/assetImageSource";
import { cn } from "../../lib/cn";
import { useAssetUrl, useRefreshAssetUrl } from "../../state/assets";
import { useFurBake } from "../../state/furAvatars";

const STATUS_DOT_CLASS: Partial<Record<BotStatus, string>> = {
  "needs-you": "bg-warning-foreground",
  working: "bg-adaptive-sky-600-400",
};

function Shape({ shape }: { readonly shape: AvatarShape }) {
  switch (shape.kind) {
    case "rect":
      return (
        <Rect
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
      return <Circle cx={shape.cx} cy={shape.cy} r={shape.r} fill={shape.fill} />;
    case "path":
      return (
        <Path
          d={shape.d}
          fill={shape.fill ?? "none"}
          stroke={shape.stroke}
          strokeWidth={shape.strokeWidth}
          strokeLinecap={shape.linecap}
          strokeLinejoin="round"
          opacity={shape.opacity}
          {...(shape.transform ? { transform: shape.transform } : {})}
        />
      );
  }
}

/** The bot's fur look once the server has baked it; until then, and while hatching, its blob. */
export function BotAvatarSlot(props: {
  readonly avatar: ProjectAvatar | null;
  readonly name: string;
  readonly status: BotStatus;
  /** Points square. Below 24 the accessory drops and a dot carries the status. */
  readonly size: number;
  /** False holds the avatar still; defaults to following Reduce Motion. */
  readonly animate?: boolean;
}) {
  const { avatar, name, status, size } = props;
  const reduceMotion = useReduceMotionEnabled();
  const animate = props.animate ?? !reduceMotion;
  const fur = useFurBake(useMemo(() => furBakeKey(furLookFor(avatar, name)), [avatar, name]));
  const blob = (
    <BlobAvatar avatar={avatar} name={name} status={status} size={size} animate={animate} />
  );
  const dotClass = size < AVATAR_ACCESSORY_MIN_SIZE ? STATUS_DOT_CLASS[status] : undefined;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      {fur !== null && status !== "hatching" ? (
        <FurAvatar
          key={fur.bake.key}
          environmentId={fur.environmentId}
          bake={fur.bake}
          status={status}
          size={size}
          animate={animate}
          fallback={blob}
        />
      ) : (
        blob
      )}
      {dotClass ? (
        <View
          className={cn("absolute rounded-full", dotClass)}
          style={{ right: -2, bottom: -2, width: 6, height: 6 }}
        />
      ) : null}
    </View>
  );
}

/** The drawn blob; the face carries the status and the working dots are an APNG over it. */
function BlobAvatar(props: {
  readonly avatar: ProjectAvatar | null;
  readonly name: string;
  readonly status: BotStatus;
  readonly size: number;
  readonly animate: boolean;
}) {
  const { avatar, name, status, size, animate } = props;
  const look = useMemo(() => lookFor(avatar, name), [avatar, name]);
  const shapes = useMemo(
    () =>
      status === "hatching" ? hatchShapes(look, "egg", size) : avatarShapes(look, status, size),
    [look, status, size],
  );
  return (
    <>
      <Svg width={size} height={size} viewBox={`0 0 ${AVATAR_CANVAS} ${AVATAR_CANVAS}`}>
        {shapes.map((shape) => (
          <Shape key={avatarShapeKey(shape)} shape={shape} />
        ))}
      </Svg>
      {status === "working" ? (
        <Image
          // expo-image reads autoplay only when the image is set, so a change remounts it.
          key={animate ? "play" : "still"}
          source={{ uri: workingDotsDataUrl() }}
          autoplay={animate}
          style={{ position: "absolute", ...workingDotsBox(look, size) }}
        />
      ) : null}
    </>
  );
}

/** A baked attachment's image source, re-minting its signed URL once if it fails to load. */
function useFurSource(environmentId: EnvironmentId, attachmentId: string) {
  const resource: AssetResource = { _tag: "attachment", attachmentId, mimeType: "image/webp" };
  const uri = useAssetUrl(environmentId, resource);
  const refreshUrl = useRefreshAssetUrl(environmentId, resource);
  const retried = useRef(false);
  return {
    source: uri === null ? null : assetImageSource(environmentId, resource, uri),
    onLoad: () => {
      retried.current = false;
    },
    onError: () => {
      if (retried.current) return;
      retried.current = true;
      void refreshUrl();
    },
  };
}

const FILL = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const;

/**
 * The poster at rest; status changes and the odd idle breath play sprite clips over it. Frames
 * advance on the UI thread only while a clip plays, so a resting avatar costs nothing per frame.
 */
function FurAvatar(props: {
  readonly environmentId: EnvironmentId;
  readonly bake: FurAvatarBake;
  readonly status: BotStatus;
  readonly size: number;
  readonly animate: boolean;
  readonly fallback: ReactNode;
}) {
  const { environmentId, bake, status, size, animate } = props;
  const tier = furSizeFor(size, PixelRatio.get());
  const poster = useFurSource(environmentId, bake.poster[tier]);
  const appActive = useAppActive();
  const baked = (play: FurPlay | null) =>
    play !== null && (play.loop || bake.clips[play.clip] !== undefined) ? play : null;
  // On mount only a loop resumes; a wave or hop belongs to the change that caused it.
  const [seenStatus, setSeenStatus] = useState(status);
  const [play, setPlay] = useState(() => baked(furPlayForStatus(status, status)));
  if (seenStatus !== status) {
    setSeenStatus(status);
    setPlay(baked(furPlayForStatus(seenStatus, status)));
  }
  const clipId = animate && play !== null ? (bake.clips[play.clip]?.[tier] ?? null) : null;
  const breathes =
    animate &&
    appActive &&
    play === null &&
    status === "idle" &&
    size >= AVATAR_ACCESSORY_MIN_SIZE &&
    bake.clips.idle !== undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules the next idle breath on a timer
  useEffect(() => {
    if (!breathes) return;
    const timer = setTimeout(() => setPlay({ clip: "idle", loop: false }), furIdleGap());
    return () => clearTimeout(timer);
  }, [breathes]);

  const frame = useSharedValue(-1);
  const frames = useSharedValue(0);
  const loops = useSharedValue(false);
  // Timed here rather than from the callback's first frame, which restarts if it re-registers.
  const startedAt = useSharedValue(-1);
  // A loop that took over as the one-shot ended keeps playing.
  const finish = () => setPlay((current) => (current?.loop ? current : null));
  const ticker = useFrameCallback((info) => {
    "worklet";
    if (startedAt.get() < 0) startedAt.set(info.timestamp);
    const next = Math.floor(((info.timestamp - startedAt.get()) * FUR_FPS) / 1000);
    if (loops.get()) {
      if (frame.get() !== next % frames.get()) frame.set(next % frames.get());
    } else if (next < frames.get()) {
      if (frame.get() !== next) frame.set(next);
    } else if (frame.get() >= 0) {
      frame.set(-1);
      scheduleOnRN(finish);
    }
  }, false);

  const posterStyle = useAnimatedStyle(() => ({ opacity: frame.get() < 0 ? 1 : 0 }));
  const sheetStyle = useAnimatedStyle(() => {
    const index = Math.max(frame.get(), 0);
    return {
      opacity: frame.get() < 0 ? 0 : 1,
      transform: [
        { translateX: -(index % FUR_SHEET_COLUMNS) * size },
        { translateY: -Math.floor(index / FUR_SHEET_COLUMNS) * size },
      ],
    };
  });

  if (poster.source === null) return props.fallback;
  return (
    <>
      <Reanimated.View style={[FILL, posterStyle]}>
        <Image
          source={poster.source}
          cachePolicy="memory-disk"
          style={{ width: size, height: size }}
          onLoad={poster.onLoad}
          onError={poster.onError}
        />
      </Reanimated.View>
      {play !== null && clipId !== null ? (
        <View style={[FILL, { overflow: "hidden" }]}>
          <FurClipSheet
            key={clipId}
            environmentId={environmentId}
            attachmentId={clipId}
            size={size}
            {...furSheetGrid(play.clip)}
            style={sheetStyle}
            onStop={() => {
              ticker.setActive(false);
              frame.set(-1);
            }}
            onReady={() => {
              frames.set(FUR_CLIP_TIMING[play.clip].frames);
              loops.set(play.loop);
              startedAt.set(-1);
              ticker.setActive(true);
            }}
          />
        </View>
      ) : null}
    </>
  );
}

/** One clip's sprite sheet, hidden until it has loaded so the poster never gives way to a blank. */
function FurClipSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly size: number;
  readonly columns: number;
  readonly rows: number;
  readonly style: ReturnType<typeof useAnimatedStyle>;
  readonly onReady: () => void;
  readonly onStop: () => void;
}) {
  const { size, columns, rows, onStop } = props;
  const sheet = useFurSource(props.environmentId, props.attachmentId);
  // Before paint, so the hidden poster comes back as the sheet goes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the UI-thread frame callback once this clip is gone
  useLayoutEffect(() => onStop, [onStop]);
  if (sheet.source === null) return null;
  return (
    <Reanimated.View style={[{ width: columns * size, height: rows * size }, props.style]}>
      <Image
        source={sheet.source}
        cachePolicy="memory-disk"
        style={{ width: columns * size, height: rows * size }}
        onLoad={() => {
          sheet.onLoad();
          props.onReady();
        }}
        onError={sheet.onError}
      />
    </Reanimated.View>
  );
}
