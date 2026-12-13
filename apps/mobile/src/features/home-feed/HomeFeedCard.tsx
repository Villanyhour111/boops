import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import { SNOOZE_CHOICES, snoozeUntil } from "@t3tools/client-runtime/state/homeFeed";
import type {
  HomeFeedCard as Card,
  HomeFeedCardContent,
  HomeFeedChange,
  HomeFeedTone,
  HomeFeedTrend,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Haptics from "expo-haptics";
import { useId, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeOut, ReduceMotion, ZoomIn } from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { useResolveClassNames } from "uniwind";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAllArtifacts } from "../../state/artifacts";
import { useUpdateHomeFeedCard, type EnvironmentHomeFeedCard } from "../../state/homeFeed";
import { ArtifactThumbnail } from "../artifacts/ArtifactThumbnail";
import { BotAvatarSlot } from "../bots/BotAvatarSlot";
import { dueLabel, feedAge, linkDomain } from "./homeFeedPresentation";

/** Resolves true when the server applied the change. */
type Send = (change: HomeFeedChange) => Promise<boolean>;
/** Shows the undo notice for a change that hid the card. */
type OfferUndo = (message: string, undo: () => void) => void;

const TONES: Record<
  HomeFeedTone,
  { readonly surface: string; readonly icon: AppSymbolName; readonly tint: string }
> = {
  info: {
    surface: "bg-adaptive-sky-500-a12-a16",
    icon: "info.circle",
    tint: "accent-adaptive-sky-600-400",
  },
  warning: {
    surface: "bg-adaptive-amber-500-a12-a16",
    icon: "exclamationmark.triangle",
    tint: "accent-adaptive-amber-700-400",
  },
  success: {
    surface: "bg-adaptive-emerald-500-a12-a16",
    icon: "checkmark.circle",
    tint: "accent-adaptive-emerald-600-400",
  },
  celebrate: {
    surface: "bg-adaptive-violet-500-a12-a16",
    icon: "sparkles",
    tint: "accent-adaptive-violet-600-400",
  },
};

const TREND_ICONS: Record<HomeFeedTrend, AppSymbolName> = {
  up: "arrow.up",
  down: "arrow.down",
  flat: "arrow.right",
};

const CHECK_IN = ZoomIn.duration(140).reduceMotion(ReduceMotion.System);
const CARD_EXIT = FadeOut.duration(160).reduceMotion(ReduceMotion.System);
const HAIRLINE_TOP = { borderTopWidth: StyleSheet.hairlineWidth } as const;
const HAIRLINE = { borderWidth: StyleSheet.hairlineWidth } as const;
const BUTTON_HIT_SLOP = { top: 5, bottom: 5 } as const;
const CHIP_HIT_SLOP = { top: 4, bottom: 4 } as const;

const nowZoned = () => DateTime.setZone(DateTime.nowUnsafe(), DateTime.zoneMakeLocal());

const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** One bot post on the home feed: who posted it, what it says, and what the user can do with it. */
export function HomeFeedCard(props: {
  readonly item: EnvironmentHomeFeedCard;
  readonly bot: BotRow | undefined;
  readonly onOpenBot: ((row: BotRow) => void) | null;
  readonly onOpenArtifact: (item: EnvironmentHomeFeedCard, artifactId: string) => void;
  readonly offerUndo: OfferUndo;
}) {
  const { item, bot } = props;
  const { card } = item;
  const update = useUpdateHomeFeedCard(item.environmentId);
  const reduceMotion = useReduceMotionEnabled();
  // Held through success too: the card stays dimmed until the feed drops it.
  const [pending, setPending] = useState(false);
  const [pressed, setPressed] = useState(false);
  const send: Send | null = update
    ? async (change) => {
        const message = hidingMessage(change);
        if (message) setPending(true);
        const result = await update(card, change);
        const applied = result._tag === "Success";
        if (!applied) setPending(false);
        else if (message) props.offerUndo(message, () => void update(card, { type: "restore" }));
        return applied;
      }
    : null;
  const tone = card.content.type === "note" && card.content.tone ? TONES[card.content.tone] : null;
  const pressAction = cardPressAction(card.content, item, props.onOpenArtifact);
  const showPriority =
    card.priority === "high" && !(card.content.type === "note" && card.content.tone === "warning");

  const body = (
    <View
      className="gap-3 overflow-hidden rounded-[22px] border-foreground/6 bg-grouped-card p-4"
      style={HAIRLINE}
    >
      {tone ? (
        <View className={cn("absolute inset-0 opacity-50", tone.surface)} pointerEvents="none" />
      ) : null}
      <View className="flex-row items-center gap-2.5">
        {bot ? (
          <BotAvatarSlot avatar={bot.avatar} name={bot.name} status={bot.status} size={28} />
        ) : (
          <View className="h-[28px] w-[28px] rounded-full bg-foreground/8" />
        )}
        <Byline name={bot?.name ?? "A bot"} timestamp={card.updatedAt} />
        {showPriority ? (
          <View className="flex-row items-center gap-1.5">
            <View className="h-1.5 w-1.5 rounded-full bg-adaptive-amber-700-400" />
            <Text textRole="caption" className="font-t3-medium text-adaptive-amber-700-400">
              Important
            </Text>
          </View>
        ) : null}
        <CardMenu bot={bot} send={send} onOpenBot={props.onOpenBot} title={card.content.title} />
      </View>
      <CardMain item={item} tone={tone} send={send} />
    </View>
  );

  const motion = {
    opacity: pending ? 0.6 : 1,
    transform: [{ scale: pressed ? 0.985 : 1 }],
    transitionProperty: ["opacity", "transform"],
    transitionDuration: reduceMotion ? 0 : 120,
    transitionTimingFunction: "ease-out",
  } as const;

  return (
    <Animated.View exiting={CARD_EXIT}>
      <Animated.View
        style={motion}
        pointerEvents={pending ? "none" : "auto"}
        accessibilityState={{ busy: pending }}
      >
        {pressAction ? (
          <Pressable
            accessibilityRole={card.content.type === "link" ? "link" : "button"}
            accessibilityLabel={card.content.title}
            accessibilityActions={[
              ...(send ? [{ name: "dismiss", label: "Dismiss" }] : []),
              ...(bot && props.onOpenBot ? [{ name: "open", label: "Open conversation" }] : []),
            ]}
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "dismiss") void send?.({ type: "dismiss" });
              if (nativeEvent.actionName === "open" && bot) props.onOpenBot?.(bot);
            }}
            unstable_pressDelay={100}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
            onPress={pressAction}
          >
            {body}
          </Pressable>
        ) : (
          body
        )}
      </Animated.View>
    </Animated.View>
  );
}

function Byline(props: { readonly name: string; readonly timestamp: string }) {
  const now = useNowMinuteMs();
  return (
    <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
      <Text numberOfLines={1} textRole="footnote" className="shrink font-t3-medium">
        {props.name}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        ·
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {feedAge(props.timestamp, now)}
      </Text>
    </View>
  );
}

function hidingMessage(change: HomeFeedChange) {
  if (change.type === "dismiss") return "Dismissed";
  if (change.type === "snooze") return "Snoozed";
  if (change.type === "respond" && change.response.type === "done") return "Marked done";
  return null;
}

function cardPressAction(
  content: HomeFeedCardContent,
  item: EnvironmentHomeFeedCard,
  onOpenArtifact: (item: EnvironmentHomeFeedCard, artifactId: string) => void,
) {
  if (content.type === "link") return () => void tryOpenExternalUrl(content.url, "markdown-link");
  if (content.type === "artifact") return () => onOpenArtifact(item, content.artifactId);
  return null;
}

function CardMenu(props: {
  readonly bot: BotRow | undefined;
  readonly send: Send | null;
  readonly onOpenBot: ((row: BotRow) => void) | null;
  readonly title: string;
}) {
  const { bot, send, onOpenBot } = props;
  const actions = [
    ...(send
      ? [
          {
            id: "snooze",
            title: "Snooze",
            image: "clock",
            subactions: SNOOZE_CHOICES.map((choice) => ({
              id: `snooze:${choice.choice}`,
              title: choice.label,
            })),
          },
          { id: "dismiss", title: "Dismiss", image: "xmark", attributes: { destructive: true } },
        ]
      : []),
    ...(bot && onOpenBot ? [{ id: "open", title: "Open conversation", image: "bubble.left" }] : []),
  ];
  if (actions.length === 0) return null;
  return (
    <Menu
      title={props.title}
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        const id = nativeEvent.event;
        if (id === "dismiss") void send?.({ type: "dismiss" });
        if (id === "open" && bot) onOpenBot?.(bot);
        const choice = SNOOZE_CHOICES.find((option) => id === `snooze:${option.choice}`);
        if (choice) void send?.({ type: "snooze", until: snoozeUntil(choice.choice, nowZoned()) });
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Actions for ${props.title}`}
        hitSlop={8}
        className="-my-1 -mr-1.5 h-8 w-8 items-center justify-center rounded-full active:opacity-60"
      >
        <SymbolView name="ellipsis" size={18} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </Menu>
  );
}

function Title(props: {
  readonly title: string;
  readonly body?: string | undefined;
  readonly tone?: (typeof TONES)[HomeFeedTone] | null;
  readonly trailing?: ReactNode;
}) {
  return (
    <View className="flex-row gap-2.5">
      {props.tone ? (
        <View className="w-[28px] items-center pt-0.5">
          <SymbolView name={props.tone.icon} size={17} tintColorClassName={props.tone.tint} />
        </View>
      ) : null}
      <View className="min-w-0 flex-1 gap-1">
        <Text textRole="headline" className="font-t3-semibold">
          {props.title}
        </Text>
        {props.body ? <Body text={props.body} /> : null}
      </View>
      {props.trailing}
    </View>
  );
}

function Body(props: { readonly text: string }) {
  return (
    <Text textRole="footnote" className="text-foreground/75">
      {props.text}
    </Text>
  );
}

function CardMain(props: {
  readonly item: EnvironmentHomeFeedCard;
  readonly tone: (typeof TONES)[HomeFeedTone] | null;
  readonly send: Send | null;
}) {
  const { card } = props.item;
  const { content } = card;
  switch (content.type) {
    case "note":
      return <Title title={content.title} body={content.body} tone={props.tone} />;
    case "link":
      return (
        <>
          <Title title={content.title} body={content.body} />
          <View className="flex-row items-center gap-1.5">
            <SymbolView name="link" size={12} tintColorClassName="accent-icon-muted" />
            <View className="min-w-0 shrink flex-row items-center gap-1">
              <Text textRole="caption" numberOfLines={1} className="shrink text-foreground-muted">
                {linkDomain(content.url)}
              </Text>
              <SymbolView name="arrow.up.right" size={11} tintColorClassName="accent-icon-muted" />
            </View>
          </View>
        </>
      );
    case "question":
      return (
        <>
          <Title title={content.title} body={content.body} />
          <QuestionControls card={card} content={content} send={props.send} />
        </>
      );
    case "suggestion": {
      const accept = content.acceptLabel ?? "Do it";
      const decline = content.declineLabel ?? "Not now";
      const { send } = props;
      return (
        <>
          <Title title={content.title} body={content.body} />
          {card.response?.type === "decision" ? (
            <Answered text={`You chose: ${card.response.accepted ? accept : decline}`} />
          ) : send ? (
            <SuggestionControls accept={accept} decline={decline} send={send} />
          ) : null}
        </>
      );
    }
    case "reminder":
      return (
        <>
          <Title title={content.title} body={content.body} />
          <ReminderControls at={content.at ?? null} send={props.send} />
        </>
      );
    case "event":
      return <EventDetails content={content} send={props.send} />;
    case "checklist":
      return <Checklist card={card} content={content} send={props.send} />;
    case "metric":
      return <MetricValue content={content} />;
    case "digest":
      return (
        <>
          <Title title={content.title} body={content.body} />
          <View>
            {content.entries.map((entry, index) => {
              const url = entry.url;
              const row = (
                <View
                  className={cn(
                    "flex-row items-start gap-2 py-2.5",
                    index === 0 ? "pt-0" : "border-foreground/10",
                    index === content.entries.length - 1 && "pb-0",
                  )}
                  style={index > 0 ? HAIRLINE_TOP : undefined}
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text textRole="footnote" className="font-t3-medium">
                      {entry.title}
                    </Text>
                    {entry.body ? (
                      <Text textRole="label" className="text-foreground/75">
                        {entry.body}
                      </Text>
                    ) : null}
                  </View>
                  {url ? (
                    <View className="pt-1">
                      <SymbolView
                        name="arrow.up.right"
                        size={12}
                        tintColorClassName="accent-icon-muted"
                      />
                    </View>
                  ) : null}
                </View>
              );
              return url ? (
                <Pressable
                  key={`${entry.title}:${url}`}
                  accessibilityRole="link"
                  className="active:opacity-60"
                  onPress={() => void tryOpenExternalUrl(url, "markdown-link")}
                >
                  {row}
                </Pressable>
              ) : (
                <View key={entry.title}>{row}</View>
              );
            })}
          </View>
        </>
      );
    case "artifact":
      return (
        <ArtifactPreview
          environmentId={props.item.environmentId}
          artifactId={content.artifactId}
          title={content.title}
          body={content.body}
        />
      );
  }
}

function SuggestionControls(props: {
  readonly accept: string;
  readonly decline: string;
  readonly send: Send;
}) {
  const [deciding, setDeciding] = useState<boolean | null>(null);
  const decide = (accepted: boolean) => {
    void Haptics.selectionAsync();
    setDeciding(accepted);
    void props
      .send({ type: "respond", response: { type: "decision", accepted } })
      .then(() => setDeciding(null));
  };
  return (
    <Actions>
      <CardButton
        primary
        label={props.accept}
        busy={deciding}
        choice
        onPress={() => decide(true)}
      />
      <CardButton
        label={props.decline}
        busy={deciding}
        choice={false}
        onPress={() => decide(false)}
      />
    </Actions>
  );
}

function Actions(props: { readonly children: ReactNode }) {
  return <View className="flex-row flex-wrap items-center gap-2">{props.children}</View>;
}

/** The kit's compact button look with a 44pt hit area; secondary sits raised off the card. */
function CardButton(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly icon?: AppSymbolName;
  /** The choice in flight among sibling buttons; this button's own is `choice`. */
  readonly busy?: boolean | null;
  readonly choice?: boolean;
  readonly onPress?: () => void;
}) {
  const busy = props.busy !== undefined && props.busy !== null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy: busy && props.busy === props.choice }}
      disabled={busy}
      hitSlop={BUTTON_HIT_SLOP}
      onPress={props.onPress}
      className={cn(
        "max-w-full flex-row items-center justify-center gap-2 self-start rounded-full px-5 py-1.5",
        Platform.OS === "android" ? "min-h-[48px]" : "min-h-10",
        props.primary ? "bg-foreground" : "bg-foreground/8",
        busy ? (props.busy === props.choice ? "opacity-70" : "opacity-40") : "active:opacity-70",
      )}
    >
      {props.icon ? (
        <SymbolView
          name={props.icon}
          size={16}
          tintColorClassName={props.primary ? "accent-screen" : "accent-foreground"}
        />
      ) : null}
      <Text className={cn("shrink text-center font-t3-medium", props.primary && "text-screen")}>
        {props.label}
      </Text>
    </Pressable>
  );
}

function Answered(props: { readonly text: string }) {
  return (
    <View className="flex-row items-start gap-2 rounded-2xl bg-foreground/6 px-3 py-2.5">
      <SymbolView name="checkmark.circle.fill" size={16} tintColorClassName="accent-icon-muted" />
      <Text textRole="footnote" className="min-w-0 flex-1 text-foreground/75">
        {props.text}
      </Text>
    </View>
  );
}

function QuestionControls(props: {
  readonly card: Card;
  readonly content: Extract<HomeFeedCardContent, { type: "question" }>;
  readonly send: Send | null;
}) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const { content, send } = props;
  if (props.card.response?.type === "answer")
    return <Answered text={`You answered: ${props.card.response.text}`} />;
  if (!send) return null;
  const options = content.options ?? [];
  const answer = (value: string) => {
    void Haptics.selectionAsync();
    setSubmitting(value);
    void send({ type: "respond", response: { type: "answer", text: value } }).then(() =>
      setSubmitting(null),
    );
  };
  const busy = submitting !== null;
  const trimmed = text.trim();
  return (
    <View className="gap-2">
      {options.length > 0 ? (
        <Actions>
          {options.map((option) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, busy: submitting === option }}
              disabled={busy}
              hitSlop={CHIP_HIT_SLOP}
              onPress={() => answer(option)}
              className={cn(
                "min-h-[36px] max-w-full justify-center rounded-[18px] bg-foreground/8 px-3.5 py-1.5",
                busy ? (submitting === option ? "opacity-70" : "opacity-40") : "active:opacity-70",
              )}
            >
              <Text textRole="footnote" className="text-center font-t3-medium">
                {option}
              </Text>
            </Pressable>
          ))}
        </Actions>
      ) : null}
      {content.allowText || options.length === 0 ? (
        <View className={cn(busy && submitting !== trimmed && "opacity-40")}>
          <AppTextInput
            value={text}
            onChangeText={setText}
            placeholder="Your answer"
            multiline
            editable={!busy}
            maxLength={2_000}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholderTextColorClassName="accent-foreground/55"
            style={HAIRLINE}
            className={cn(
              "max-h-[120px] min-h-[40px] bg-foreground/4 py-[9px] pr-[44px] text-[15px]",
              focused ? "border-foreground/30" : "border-foreground/10",
            )}
          />
          {trimmed !== "" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send answer"
              accessibilityState={{ disabled: busy, busy: submitting === trimmed }}
              disabled={busy}
              hitSlop={4}
              className="absolute right-[2px] bottom-[2px] h-[36px] w-[36px] items-center justify-center rounded-full bg-foreground active:opacity-70"
              onPress={() => answer(trimmed)}
            >
              <SymbolView name="arrow.up" size={16} tintColorClassName="accent-screen" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

async function markDone(send: Send) {
  if (await send({ type: "respond", response: { type: "done" } }))
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
}

function SnoozeButton(props: { readonly send: Send }) {
  return (
    <Menu
      actions={SNOOZE_CHOICES.map((choice) => ({ id: choice.choice, title: choice.label }))}
      onPressAction={({ nativeEvent }) => {
        const choice = SNOOZE_CHOICES.find((option) => option.choice === nativeEvent.event);
        if (choice)
          void props.send({ type: "snooze", until: snoozeUntil(choice.choice, nowZoned()) });
      }}
    >
      <CardButton icon="clock" label="Snooze" />
    </Menu>
  );
}

function ReminderControls(props: { readonly at: string | null; readonly send: Send | null }) {
  const now = useNowMinuteMs();
  const due = props.at ? dueLabel(props.at, now) : null;
  const { send } = props;
  return (
    <>
      {due ? (
        <View className="flex-row items-center gap-1.5">
          <SymbolView
            name="clock"
            size={12}
            tintColorClassName={
              due === "overdue" ? "accent-warning-foreground" : "accent-foreground/65"
            }
          />
          <Text
            textRole="caption"
            className={due === "overdue" ? "text-warning-foreground" : "text-foreground/65"}
          >
            {due === "overdue" ? "Overdue" : `Due ${due}`}
          </Text>
        </View>
      ) : null}
      {send ? (
        <Actions>
          <CardButton primary icon="checkmark" label="Done" onPress={() => void markDone(send)} />
          <SnoozeButton send={send} />
        </Actions>
      ) : null}
    </>
  );
}

function EventDetails(props: {
  readonly content: Extract<HomeFeedCardContent, { type: "event" }>;
  readonly send: Send | null;
}) {
  const { content, send } = props;
  const start = new Date(content.at);
  const time = content.endsAt
    ? `${clockTime(content.at)} – ${clockTime(content.endsAt)}`
    : clockTime(content.at);
  return (
    <>
      <Text textRole="headline" className="font-t3-semibold">
        {content.title}
      </Text>
      <View className="flex-row items-center gap-3">
        <View className="w-[52px] items-center rounded-xl bg-foreground/6 pt-1.5 pb-1">
          <Text
            textRole="micro"
            className="font-t3-semibold tracking-wide text-foreground/65 uppercase"
          >
            {start.toLocaleDateString([], { month: "short" })}
          </Text>
          <Text textRole="title" className="font-t3-semibold tabular-nums">
            {start.getDate()}
          </Text>
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="footnote" className="font-t3-medium">
            {start.toLocaleDateString([], { weekday: "long" })} · {time}
          </Text>
          {content.location ? (
            <Text textRole="label" numberOfLines={2} className="text-foreground/65">
              {content.location}
            </Text>
          ) : null}
        </View>
      </View>
      {content.body ? <Body text={content.body} /> : null}
      {send ? (
        <Actions>
          <CardButton label="Got it" onPress={() => void markDone(send)} />
        </Actions>
      ) : null}
    </>
  );
}

function Checklist(props: {
  readonly card: Card;
  readonly content: Extract<HomeFeedCardContent, { type: "checklist" }>;
  readonly send: Send | null;
}) {
  const { card, content, send } = props;
  const { items } = content;
  const saved = card.response?.type === "checked" ? card.response.items : [];
  // Held until the server's answer replaces the response it was based on.
  const [optimistic, setOptimistic] = useState<{
    readonly base: string | null;
    readonly items: ReadonlyArray<number>;
  } | null>(null);
  const [toggled, setToggled] = useState<number | null>(null);
  const checked = optimistic?.base === card.respondedAt ? optimistic.items : saved;
  const toggle = (index: number) => {
    if (!send) return;
    void Haptics.selectionAsync();
    const next = checked.includes(index)
      ? checked.filter((candidate) => candidate !== index)
      : [...checked, index].sort((left, right) => left - right);
    setToggled(index);
    setOptimistic({ base: card.respondedAt, items: next });
    void send({ type: "respond", response: { type: "checked", items: next } });
  };
  return (
    <>
      <Title
        title={content.title}
        body={content.body}
        trailing={
          <Text
            textRole="caption"
            accessibilityLabel={`${checked.length} of ${items.length} done`}
            className="pt-1 text-foreground-muted tabular-nums"
          >
            {checked.length}/{items.length}
          </Text>
        }
      />
      <View className="-my-[11px]">
        {items.map((label, index) => {
          const done = checked.includes(index);
          return (
            <Pressable
              // oxlint-disable-next-line react/no-array-index-key -- the response addresses items by index
              key={index}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done, disabled: !send }}
              disabled={!send}
              className="min-h-[44px] flex-row items-center gap-2.5 active:opacity-60"
              onPress={() => toggle(index)}
            >
              <Animated.View
                key={done ? "done" : "open"}
                entering={done && toggled === index ? CHECK_IN : undefined}
                className="w-[28px] items-center"
              >
                <SymbolView
                  name={done ? "checkmark.circle.fill" : "circle"}
                  size={22}
                  tintColorClassName={done ? "accent-foreground" : "accent-icon-subtle"}
                />
              </Animated.View>
              <Text
                textRole="footnote"
                className={cn("min-w-0 flex-1", done && "text-foreground-muted line-through")}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

function MetricValue(props: {
  readonly content: Extract<HomeFeedCardContent, { type: "metric" }>;
}) {
  const { content } = props;
  return (
    <>
      <View className="gap-1">
        <Text textRole="footnote" className="font-t3-medium text-foreground/65">
          {content.title}
        </Text>
        <View className="flex-row flex-wrap items-end gap-x-3 gap-y-1">
          <Text textRole="display" className="font-t3-bold tabular-nums">
            {content.value}
          </Text>
          {content.change ? (
            <View className="max-w-full shrink flex-row items-center gap-1 pb-1.5">
              {content.trend ? (
                <SymbolView
                  name={TREND_ICONS[content.trend]}
                  size={12}
                  tintColorClassName="accent-foreground/65"
                />
              ) : null}
              <Text
                textRole="label"
                className="shrink font-t3-medium text-foreground/65 tabular-nums"
              >
                {content.change}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {content.points && content.points.length > 1 ? <Sparkline points={content.points} /> : null}
      {content.body ? <Body text={content.body} /> : null}
    </>
  );
}

const SPARKLINE_HEIGHT = 44;
const SPARKLINE_LEFT = 1;
const SPARKLINE_DOT = 3;
const SPARKLINE_VERTICAL = 4;

function Sparkline(props: { readonly points: ReadonlyArray<number> }) {
  const [width, setWidth] = useState(0);
  const gradientId = `home-feed-spark-${useId().replaceAll(":", "")}`;
  const color = StyleSheet.flatten(useResolveClassNames("text-foreground"))?.color;
  const stroke = typeof color === "string" ? color : "#888";
  const min = Math.min(...props.points);
  const range = Math.max(...props.points) - min || 1;
  const last = props.points.length - 1;
  const plotWidth = Math.max(0, width - SPARKLINE_LEFT - SPARKLINE_DOT);
  const plotHeight = SPARKLINE_HEIGHT - SPARKLINE_VERTICAL * 2;
  const coordinates = props.points.map(
    (value, index) =>
      [
        SPARKLINE_LEFT + (index / last) * plotWidth,
        SPARKLINE_VERTICAL + (1 - (value - min) / range) * plotHeight,
      ] as const,
  );
  const line = coordinates.map(([x, y], index) => `${index === 0 ? "M" : "L"}${x},${y}`).join(" ");
  const [endX, endY] = coordinates[last] ?? [0, 0];
  const area = `${line} L${width},${endY} L${width},${SPARKLINE_HEIGHT} L${SPARKLINE_LEFT},${SPARKLINE_HEIGHT} Z`;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height: SPARKLINE_HEIGHT }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {width > 0 ? (
        <Svg width={width} height={SPARKLINE_HEIGHT}>
          <Defs>
            <LinearGradient id={gradientId} x1="0%" x2="0%" y1="0%" y2="100%">
              <Stop offset={0} stopColor={stroke} stopOpacity={0.1} />
              <Stop offset={1} stopColor={stroke} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d={area} fill={`url(#${gradientId})`} />
          <Path
            d={line}
            fill="none"
            stroke={stroke}
            strokeOpacity={0.6}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <Circle cx={endX} cy={endY} r={SPARKLINE_DOT} fill={stroke} />
        </Svg>
      ) : null}
    </View>
  );
}

function ArtifactPreview(props: {
  readonly environmentId: EnvironmentHomeFeedCard["environmentId"];
  readonly artifactId: string;
  readonly title: string;
  readonly body: string | undefined;
}) {
  const { artifacts } = useAllArtifacts();
  const artifact = artifacts.find(
    (candidate) =>
      candidate.environmentId === props.environmentId && candidate.artifact.id === props.artifactId,
  )?.artifact;
  return (
    <>
      <Title
        title={props.title}
        body={props.body}
        trailing={
          <View
            className="self-start overflow-hidden rounded-xl border-foreground/10"
            style={HAIRLINE}
          >
            <ArtifactThumbnail
              environmentId={props.environmentId}
              thumbnails={artifact?.versions.at(-1)?.thumbnails}
              iconSize={20}
              className="w-[104px]"
            />
          </View>
        }
      />
      <View className="flex-row items-center gap-1.5">
        <SymbolView name="doc.text" size={12} tintColorClassName="accent-icon-muted" />
        <View className="min-w-0 shrink flex-row items-center gap-1">
          <Text textRole="caption" numberOfLines={1} className="shrink text-foreground-muted">
            {artifact?.title ?? "Artifact"}
          </Text>
          <SymbolView name="chevron.right" size={10} tintColorClassName="accent-icon-muted" />
        </View>
      </View>
    </>
  );
}
