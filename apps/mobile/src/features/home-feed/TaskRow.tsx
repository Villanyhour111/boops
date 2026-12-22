import type { BotOpenItem } from "@t3tools/client-runtime/bot-details";
import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import type { HomeFeedChange } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { ReduceMotion, ZoomIn } from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import type { EnvironmentHomeFeedCard } from "../../state/homeFeed";
import { BotAvatarSlot } from "../bots/BotAvatarSlot";
import { CardMenu, type CardActions } from "./CardMenu";
import { taskTimeLabel } from "./homeFeedPresentation";
import { SwipeRow } from "./SwipeRow";

const CHECK_IN = ZoomIn.duration(140).reduceMotion(ReduceMotion.System);
const TICK = 25;

/** Something to do: tick it, swipe it away, or tap it for the details. */
export function TaskRow(props: {
  readonly task: BotOpenItem<EnvironmentHomeFeedCard>;
  readonly bot: BotRow | null;
  readonly actions: CardActions;
  readonly last: boolean;
  /** Null where this client may not change the feed. */
  readonly onChange:
    | ((item: EnvironmentHomeFeedCard, change: HomeFeedChange) => Promise<boolean>)
    | null;
  readonly onDone: (item: EnvironmentHomeFeedCard) => Promise<boolean>;
}) {
  const { bot, onChange } = props;
  const item = props.task.entry;
  const { card } = item;
  const { content } = card;
  const now = useNowMinuteMs();
  const [expanded, setExpanded] = useState(false);
  const [done, setDone] = useState(false);
  const ticks = useChecklistTicks(item, onChange);
  const items = content.type === "checklist" ? content.items : null;
  const time =
    content.type === "event" || (content.type === "reminder" && content.at !== undefined)
      ? taskTimeLabel(
          {
            type: content.type,
            at: content.at!,
            ...("endsAt" in content && content.endsAt ? { endsAt: content.endsAt } : {}),
          },
          now,
        )
      : null;
  const details = [
    items === null ? null : `${ticks.checked.length} of ${items.length} done`,
    content.type === "event" ? (content.location ?? null) : null,
    bot?.name ?? "A bot",
  ].filter((part) => part !== null);
  const urgent = time === "Overdue" ? time : card.priority === "high" ? "Important" : null;
  const body = "body" in content ? content.body : undefined;
  const finish = () => {
    setDone(true);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void props.onDone(item).then((applied) => {
      if (!applied) setDone(false);
    });
  };
  return (
    <SwipeRow item={item} actions={props.actions}>
      <View className="flex-row items-start gap-3 px-5 pt-2.5">
        {items === null ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={`Mark ${content.title} done`}
            accessibilityState={{ checked: done, disabled: onChange === null }}
            disabled={onChange === null || done}
            hitSlop={10}
            className="pt-0.5 active:opacity-60"
            onPress={finish}
          >
            <Tick key={done ? "done" : "open"} done={done} pop={done} />
          </Pressable>
        ) : (
          <View className="pt-0.5">
            <ProgressRing part={ticks.checked.length / items.length} />
          </View>
        )}
        <View
          className={cn(
            "min-w-0 flex-1 flex-row items-start gap-3 pb-2.5",
            !props.last && items === null && "border-b border-foreground/8",
          )}
        >
          <CardMenu item={item} bot={bot} actions={props.actions} longPress fill>
            <Pressable
              accessibilityRole="button"
              accessibilityHint={body ? "Shows the details" : undefined}
              accessibilityState={body ? { expanded } : undefined}
              className="min-w-0 flex-1 active:opacity-70"
              onPress={() => setExpanded(!expanded)}
            >
              <Text
                className={cn(
                  "font-t3-semibold leading-snug",
                  done && "text-foreground-muted line-through",
                )}
              >
                {content.title}
              </Text>
              <Text textRole="label" className="mt-0.5 text-foreground-muted">
                {urgent ? (
                  <Text textRole="label" className="font-t3-semibold text-warning-foreground">
                    {urgent}
                  </Text>
                ) : null}
                {urgent ? " · " : ""}
                {[time === "Overdue" ? null : time, ...details]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </Text>
              {body ? (
                <Text
                  textRole="label"
                  numberOfLines={expanded ? undefined : 1}
                  className="mt-0.5 text-foreground/75"
                >
                  {body}
                </Text>
              ) : null}
            </Pressable>
          </CardMenu>
          {bot ? (
            <BotAvatarSlot
              avatar={bot.avatar}
              name={bot.name}
              status="idle"
              size={32}
              animate={false}
            />
          ) : null}
        </View>
      </View>
      {items === null ? null : (
        <View className="pr-5 pb-2 pl-[57px]">
          {items.map((label, index) => {
            const checked = ticks.checked.includes(index);
            return (
              <Pressable
                // oxlint-disable-next-line react/no-array-index-key -- the response addresses items by index
                key={index}
                accessibilityRole="checkbox"
                accessibilityLabel={label}
                accessibilityState={{ checked, disabled: onChange === null }}
                disabled={onChange === null}
                className="min-h-11 flex-row items-center gap-2.5 active:opacity-60"
                onPress={() => ticks.toggle(index)}
              >
                <Tick
                  key={checked ? "done" : "open"}
                  done={checked}
                  pop={checked && ticks.toggled === index}
                  size={21}
                />
                <Text
                  textRole="footnote"
                  className={cn("min-w-0 flex-1", checked && "text-foreground-muted line-through")}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </SwipeRow>
  );
}

function Tick(props: { readonly done: boolean; readonly pop: boolean; readonly size?: number }) {
  return (
    <Animated.View entering={props.pop ? CHECK_IN : undefined}>
      <SymbolView
        name={props.done ? "checkmark.circle.fill" : "circle"}
        size={props.size ?? TICK}
        tintColorClassName={props.done ? "accent-foreground" : "accent-icon-subtle"}
      />
    </Animated.View>
  );
}

function ProgressRing(props: { readonly part: number }) {
  const color = StyleSheet.flatten(useResolveClassNames("text-foreground"))?.color;
  const stroke = typeof color === "string" ? color : "#888";
  const radius = 9.2;
  const length = 2 * Math.PI * radius;
  return (
    <Svg width={TICK} height={TICK} viewBox="0 0 24 24">
      <Circle
        cx={12}
        cy={12}
        r={radius}
        fill="none"
        stroke={stroke}
        strokeOpacity={0.16}
        strokeWidth={2.4}
      />
      {props.part > 0 ? (
        <Circle
          cx={12}
          cy={12}
          r={radius}
          fill="none"
          stroke={stroke}
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeDasharray={[length * props.part, length]}
          transform="rotate(-90 12 12)"
        />
      ) : null}
    </Svg>
  );
}

/** The ticked items, showing a tick before the server confirms it. */
function useChecklistTicks(
  item: EnvironmentHomeFeedCard,
  onChange: ((item: EnvironmentHomeFeedCard, change: HomeFeedChange) => Promise<boolean>) | null,
) {
  const { card } = item;
  const saved = card.response?.type === "checked" ? card.response.items : [];
  // Held until the server's answer replaces the response it was based on.
  const [optimistic, setOptimistic] = useState<{
    readonly base: string | null;
    readonly items: ReadonlyArray<number>;
  } | null>(null);
  const [toggled, setToggled] = useState<number | null>(null);
  const checked = optimistic?.base === card.respondedAt ? optimistic.items : saved;
  const toggle = (index: number) => {
    if (onChange === null) return;
    void Haptics.selectionAsync();
    const items = checked.includes(index)
      ? checked.filter((candidate) => candidate !== index)
      : [...checked, index].sort((left, right) => left - right);
    setToggled(index);
    setOptimistic({ base: card.respondedAt, items });
    void onChange(item, { type: "respond", response: { type: "checked", items } }).then(
      (applied) => {
        if (!applied) setOptimistic(null);
      },
    );
  };
  return { checked, toggled, toggle };
}
