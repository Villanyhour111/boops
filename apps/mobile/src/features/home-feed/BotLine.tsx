import type { BotRow, BotStatus } from "@t3tools/client-runtime/state/bot-list";
import { furLookFor } from "@t3tools/shared/furAvatar";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  cubicBezier,
  FadeIn,
  ReduceMotion,
  withTiming,
  type ExitAnimationsValues,
} from "react-native-reanimated";

import { useReduceMotionEnabled } from "../../lib/appState";
import { BotAvatarSlot } from "../bots/BotAvatarSlot";
import type { LineBot } from "./useHomeBriefing";

const FACE = 96;
const WAITING_SCALE = 0.58;
const CROWDED_SCALE = 0.5;
/** How far above the bottom of its square canvas a bot's feet are drawn, as a share of it. */
function feetOf(bot: Pick<BotRow, "avatar" | "name"> | null): number {
  const look = furLookFor(bot?.avatar, bot?.name ?? "");
  return 0.1 + (look.shape === "flame" ? 0.03 : 0) + (look.extra === "wings" ? 0.035 : 0);
}
// How far the feet overlap the card, so a bot stands on it rather than above it.
const STANCE = 3;
const EDGE = 14;
const STEP_UP = cubicBezier(0.2, 0.85, 0.25, 1);

const LEAVE = (values: ExitAnimationsValues) => {
  "worklet";
  const timing = { duration: 220, reduceMotion: ReduceMotion.System };
  return {
    initialValues: { opacity: 1, originX: values.currentOriginX },
    animations: {
      opacity: withTiming(0, timing),
      originX: withTiming(values.currentOriginX - 60, timing),
    },
  };
};

/** Moves a face scaled about its centre so its left edge and its feet land where asked. */
const standAt = (left: number, scale: number, feet: number) => [
  { translateX: left - (FACE * (1 - scale)) / 2 },
  { translateY: (FACE * (1 - scale)) / 2 + FACE * feet * scale + STANCE },
  { scale },
];

function Line(props: { readonly height: number; readonly children: ReactNode }) {
  return (
    <View pointerEvents="box-none" style={{ height: props.height, zIndex: 2 }}>
      {props.children}
    </View>
  );
}

/** The bots waiting on the user, standing on the card: the one asking in front, full size. */
export function WaitingLine(props: {
  readonly order: ReadonlyArray<LineBot>;
  readonly width: number;
  /** The front bot's answer has gone out, so it cheers. */
  readonly answered: boolean;
  readonly questionOf: (bot: LineBot) => string;
  readonly onPressBot: (bot: LineBot, front: boolean) => void;
}) {
  const reduceMotion = useReduceMotionEnabled();
  const small = props.order.length > 5 ? CROWDED_SCALE : WAITING_SCALE;
  const room = (props.width - EDGE * 2 - FACE - FACE * small) / Math.max(1, props.order.length - 2);
  const step = Math.min(room, FACE * small + 2);
  return (
    <Line height={FACE}>
      {props.order.map((bot, index) => {
        const front = index === 0;
        const name = bot.bot?.name ?? "A bot";
        const feet = feetOf(bot.bot);
        return (
          <Animated.View
            key={bot.key}
            exiting={LEAVE}
            style={{
              position: "absolute",
              left: 0,
              bottom: 0,
              width: FACE,
              height: FACE,
              transform: front
                ? standAt(EDGE, 1, feet)
                : standAt(EDGE + FACE + (index - 1) * step, small, feet),
              transitionProperty: "transform",
              transitionDuration: reduceMotion ? 0 : 420,
              transitionTimingFunction: STEP_UP,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${name}: ${props.questionOf(bot)}`}
              accessibilityState={{ selected: front }}
              accessibilityHint={front ? "Opens the conversation" : "Shows this question"}
              className="active:opacity-80"
              onPress={() => props.onPressBot(bot, front)}
            >
              <BotAvatarSlot
                avatar={bot.bot?.avatar ?? null}
                name={name}
                // Stepping up waves and an answer hops; the rest of the line stands still.
                status={front && !props.answered ? "needs-you" : "idle"}
                size={FACE}
                {...(front ? {} : { animate: false })}
              />
            </Pressable>
          </Animated.View>
        );
      })}
    </Line>
  );
}

const CREW_FACE = 58;
const CREW_MAX = 8;
const CREW_RANK: Partial<Record<BotStatus, number>> = { working: 0, dozing: 2 };

/** Every bot, each doing what it is really doing, for when none of them is waiting. */
export function CrewLine(props: {
  readonly bots: ReadonlyArray<BotRow>;
  readonly width: number;
  /** None can be reached, so none claims to be doing anything. */
  readonly unreachable?: boolean;
  readonly onPressBot: (bot: BotRow) => void;
}) {
  const crew = [...props.bots]
    .sort((a, b) => (CREW_RANK[a.status] ?? 1) - (CREW_RANK[b.status] ?? 1))
    .slice(0, CREW_MAX);
  const step = Math.min(
    (props.width - EDGE * 2 - CREW_FACE) / Math.max(1, crew.length - 1),
    CREW_FACE + 6,
  );
  const start = (props.width - CREW_FACE - step * (crew.length - 1)) / 2;
  return (
    <Animated.View
      entering={FadeIn.duration(200).reduceMotion(ReduceMotion.System)}
      style={{ zIndex: 2, opacity: props.unreachable ? 0.45 : 1 }}
    >
      <Line height={CREW_FACE + 14}>
        {crew.map((bot, index) => (
          <Pressable
            key={bot.key}
            accessibilityRole="button"
            accessibilityLabel={
              bot.status === "working" && !props.unreachable ? `${bot.name}, working` : bot.name
            }
            accessibilityHint="Opens the conversation"
            className="absolute active:opacity-80"
            style={{ left: start + index * step, bottom: -(CREW_FACE * feetOf(bot) + STANCE) }}
            onPress={() => props.onPressBot(bot)}
          >
            <BotAvatarSlot
              avatar={bot.avatar}
              name={bot.name}
              status={props.unreachable ? "idle" : bot.status}
              size={CREW_FACE}
              {...(bot.status === "working" && !props.unreachable ? {} : { animate: false })}
            />
          </Pressable>
        ))}
      </Line>
    </Animated.View>
  );
}
