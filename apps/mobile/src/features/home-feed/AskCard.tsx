import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import type { HomeFeedResponse } from "@t3tools/contracts";
import { furLookFor } from "@t3tools/shared/furAvatar";
import * as Haptics from "expo-haptics";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, LinearTransition, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import type { EnvironmentHomeFeedCard } from "../../state/homeFeed";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { CardMenu, type CardActions } from "./CardMenu";
import { feedAge } from "./homeFeedPresentation";
import type { Answering, Ask, LineBot } from "./useHomeBriefing";

const SWAP = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const RESIZE = LinearTransition.duration(240).reduceMotion(ReduceMotion.System);
const FADE_MS = 180;

/** The card in the asking bot's own colour, light enough that text on it stays readable. */
function useBotTint() {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const card = themeVariables["--color-grouped-card"];
  const dark = themeAppearance === "dark";
  const amount = dark ? 0.16 : 0.2;
  const mix = (bot: BotRow | null, strength: number) =>
    bot === null
      ? card
      : flattenThemeColor(
          themeColorWithAlpha(furLookFor(bot.avatar, bot.name).coat, amount * strength),
          card,
        );
  return {
    card: (bot: BotRow | null) => mix(bot, 1),
    peek: (bot: BotRow | null) => mix(bot, 0.55),
    option: dark
      ? themeColorWithAlpha(themeVariables["--color-foreground"], 0.09)
      : "rgba(255, 255, 255, 0.72)",
  };
}

/** What a bot asks, in one line. */
export function askTitle(ask: Ask): string {
  return ask.type === "card"
    ? ask.entry.card.content.title
    : (ask.waiting.preview ?? "Waiting for you in its conversation");
}

/** The one open question, with the next one tucked under it. */
export function AskCard(props: {
  readonly order: readonly [LineBot, ...LineBot[]];
  readonly answering: Answering | null;
  readonly actions: CardActions;
  readonly canAnswer: (item: EnvironmentHomeFeedCard) => boolean;
  readonly onAnswer: (
    item: EnvironmentHomeFeedCard,
    response: HomeFeedResponse,
    text: string,
  ) => void;
  readonly onOpen: (bot: LineBot, ask: Ask) => void;
  readonly onPass: () => void;
}) {
  const tint = useBotTint();
  const reduceMotion = useReduceMotionEnabled();
  const [front, next] = props.order;
  const [ask] = front.asks;
  return (
    <View className="px-4">
      <Animated.View
        layout={RESIZE}
        className="overflow-hidden rounded-[26px] p-4"
        style={{ zIndex: 1 }}
      >
        <Animated.View
          // Taller than any card, so the colour is there while the card is still resizing.
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 2_000,
            backgroundColor: tint.card(front.bot),
            transitionProperty: "backgroundColor",
            transitionDuration: reduceMotion ? 0 : 300,
          }}
        />
        <Animated.View key={ask.key} entering={SWAP} className="gap-3">
          <AskHeader bot={front} ask={ask} actions={props.actions} />
          <AskBody
            bot={front}
            ask={ask}
            optionColor={tint.option}
            answering={props.answering}
            canAnswer={ask.type === "card" && props.canAnswer(ask.entry)}
            onAnswer={props.onAnswer}
            onOpen={() => props.onOpen(front, ask)}
          />
        </Animated.View>
      </Animated.View>
      {next ? (
        <Animated.View layout={RESIZE} style={{ marginTop: -22 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Next: ${next.bot?.name ?? "A bot"}, ${askTitle(next.asks[0])}`}
            disabled={props.answering !== null}
            className="flex-row items-baseline gap-2 rounded-b-[24px] px-4 pt-[34px] pb-3 active:opacity-80"
            style={{ backgroundColor: tint.peek(next.bot) }}
            onPress={props.onPass}
          >
            <Text textRole="footnote" className="font-t3-semibold text-foreground/75">
              Next
            </Text>
            <Text textRole="footnote" numberOfLines={1} className="min-w-0 flex-1">
              {askTitle(next.asks[0])}
            </Text>
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}

function AskHeader(props: {
  readonly bot: LineBot;
  readonly ask: Ask;
  readonly actions: CardActions;
}) {
  const { bot, ask } = props;
  const now = useNowMinuteMs();
  const body = ask.type === "card" ? ask.entry.card.content.body : undefined;
  return (
    <>
      <View className="min-h-6 flex-row items-center gap-2">
        <Text textRole="footnote" numberOfLines={1} className="shrink font-t3-semibold">
          {bot.bot?.name ?? "A bot"}
        </Text>
        <Text textRole="label" className="text-foreground/75">
          {feedAge(ask.type === "card" ? ask.entry.card.updatedAt : ask.waiting.since, now)}
        </Text>
        {ask.type === "card" && ask.entry.card.priority === "high" ? (
          <View className="flex-row items-center gap-1.5">
            <View className="size-1.5 rounded-full bg-warning-foreground" />
            <Text textRole="label" className="font-t3-semibold">
              Important
            </Text>
          </View>
        ) : null}
        {bot.asks.length > 1 ? (
          <Text textRole="label" className="text-foreground/75">
            1 of {bot.asks.length}
          </Text>
        ) : null}
        <View className="flex-1" />
        {ask.type === "card" ? (
          <CardMenu item={ask.entry} bot={bot.bot} actions={props.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Actions for ${askTitle(ask)}`}
              hitSlop={8}
              className="-my-1 -mr-1.5 size-8 items-center justify-center active:opacity-60"
            >
              <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground/65" />
            </Pressable>
          </CardMenu>
        ) : null}
      </View>
      <View className="gap-1">
        <Text textRole="title" numberOfLines={6} className="font-t3-bold tracking-[-0.2px]">
          {askTitle(ask)}
        </Text>
        {body ? <ExpandableText text={body} /> : null}
      </View>
    </>
  );
}

/** Two lines, or all of it after a tap. */
function ExpandableText(props: { readonly text: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Text
      textRole="footnote"
      numberOfLines={expanded ? undefined : 2}
      className="text-foreground/80"
      onPress={() => setExpanded(!expanded)}
      suppressHighlighting
    >
      {props.text}
    </Text>
  );
}

function AskBody(props: {
  readonly bot: LineBot;
  readonly ask: Ask;
  readonly optionColor: string;
  readonly answering: Answering | null;
  readonly canAnswer: boolean;
  readonly onAnswer: (
    item: EnvironmentHomeFeedCard,
    response: HomeFeedResponse,
    text: string,
  ) => void;
  readonly onOpen: () => void;
}) {
  const { ask, answering, optionColor } = props;
  const [typing, setTyping] = useState(false);
  if (answering?.phase === "sent")
    return (
      <Animated.View entering={SWAP} className="items-end gap-1" accessibilityLiveRegion="polite">
        <View className="max-w-[84%] rounded-[19px] rounded-br-md bg-foreground px-3.5 py-2">
          <Text className="text-screen">{answering.text}</Text>
        </View>
        <Text textRole="caption" className="text-foreground/75">
          Sent to {props.bot.bot?.name ?? "the bot"}
        </Text>
      </Animated.View>
    );
  const open = (
    <Button tone="contrast" fullWidth label="Open conversation" onPress={props.onOpen} />
  );
  if (ask.type === "conversation") return open;
  if (!props.canAnswer) return props.bot.bot ? open : null;
  const { entry } = ask;
  const { content } = entry.card;
  const respond = (response: HomeFeedResponse, text: string) => {
    void Haptics.selectionAsync();
    props.onAnswer(entry, response, text);
  };
  if (content.type === "suggestion") {
    const accept = content.acceptLabel ?? "Do it";
    const decline = content.declineLabel ?? "Not now";
    return (
      <View className="flex-row flex-wrap gap-2">
        {[
          { label: accept, accepted: true },
          { label: decline, accepted: false },
        ].map(({ label, accepted }) => (
          <Option
            key={String(accepted)}
            label={label}
            color={optionColor}
            filled={accepted}
            centered
            answering={answering}
            onPress={() => respond({ type: "decision", accepted }, label)}
          />
        ))}
      </View>
    );
  }
  if (content.type !== "question") return null;
  const options = content.options ?? [];
  if (options.length === 0 || typing)
    return (
      <AnswerField
        autoFocus={typing}
        busy={answering !== null}
        color={optionColor}
        onSend={(text) => respond({ type: "answer", text }, text)}
        onLeave={() => setTyping(false)}
      />
    );
  return (
    <View className="gap-1.5">
      {options.map((option) => (
        <Option
          key={option}
          label={option}
          color={optionColor}
          answering={answering}
          onPress={() => respond({ type: "answer", text: option }, option)}
        />
      ))}
      {content.allowText ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Something else"
          disabled={answering !== null}
          className={cn(
            "-mb-2 min-h-11 flex-row items-center gap-2.5 px-3.5 active:opacity-60",
            answering !== null && "opacity-30",
          )}
          onPress={() => setTyping(true)}
        >
          <SymbolView name="pencil" size={16} tintColorClassName="accent-foreground/75" />
          <Text className="text-foreground/75">Something else…</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** One answer as a row. Once one is tapped it fills and the others step back. */
function Option(props: {
  readonly label: string;
  readonly color: string;
  readonly filled?: boolean;
  readonly centered?: boolean;
  readonly answering: Answering | null;
  readonly onPress: () => void;
}) {
  const { answering } = props;
  const reduceMotion = useReduceMotionEnabled();
  const chosen = answering !== null && answering.text === props.label;
  const filled = answering === null ? props.filled === true : chosen;
  return (
    <Animated.View
      className={props.centered ? "min-w-[40%] flex-1" : undefined}
      style={{
        opacity: answering === null || chosen ? 1 : 0.3,
        transitionProperty: "opacity",
        transitionDuration: reduceMotion ? 0 : FADE_MS,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: answering !== null, busy: chosen }}
        disabled={answering !== null}
        className={cn(
          "min-h-11 flex-row items-center gap-2.5 rounded-[15px] px-3.5 py-2 active:opacity-70",
          props.centered && "justify-center",
          filled && "bg-foreground",
        )}
        style={filled ? undefined : { backgroundColor: props.color }}
        onPress={props.onPress}
      >
        <Text
          className={cn(
            "shrink font-t3-medium",
            props.centered ? "text-center" : "flex-1",
            filled && "text-screen",
          )}
        >
          {props.label}
        </Text>
        {chosen ? (
          <SymbolView name="checkmark" size={15} tintColorClassName="accent-screen" />
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

function AnswerField(props: {
  readonly autoFocus: boolean;
  readonly busy: boolean;
  readonly color: string;
  readonly onSend: (text: string) => void;
  /** Left empty, so the choices come back. */
  readonly onLeave: () => void;
}): ReactNode {
  const [text, setText] = useState("");
  const trimmed = text.trim();
  return (
    <View className={cn(props.busy && "opacity-60")}>
      <AppTextInput
        value={text}
        onChangeText={setText}
        accessibilityLabel="Your answer"
        placeholder="Your answer"
        autoFocus={props.autoFocus}
        multiline
        editable={!props.busy}
        maxLength={2_000}
        onBlur={() => {
          if (trimmed === "") props.onLeave();
        }}
        placeholderTextColorClassName="accent-foreground/65"
        className="max-h-[120px] min-h-11 rounded-[22px] border-0 py-[10px] pr-[48px] pl-4"
        style={{ backgroundColor: props.color }}
      />
      {trimmed === "" ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send answer"
          accessibilityState={{ disabled: props.busy, busy: props.busy }}
          disabled={props.busy}
          hitSlop={4}
          className="absolute right-1 bottom-1 size-9 items-center justify-center rounded-full bg-foreground active:opacity-70"
          onPress={() => props.onSend(trimmed)}
        >
          <SymbolView name="arrow.up" size={16} tintColorClassName="accent-screen" />
        </Pressable>
      )}
    </View>
  );
}
