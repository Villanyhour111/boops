import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  botConversationHeading,
  deriveBotConversations,
} from "@t3tools/client-runtime/state/bot-list";
import type { EnvironmentId, ProjectAvatar, ProjectId, ThreadId } from "@t3tools/contracts";
import { HeaderHeightContext } from "@react-navigation/elements";
import { useNavigation } from "@react-navigation/native";
import { useContext } from "react";
import { Platform, Pressable, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { NativeScrollEdgeBand } from "../../native/NativeScrollEdgeBand";
import { useChatThreadIds } from "../../state/chatChannels";
import { useProject } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";
import { useBotCall } from "../bot-call/BotCallProvider";
import { formatCallDuration } from "../bot-call/botCallPresentation";
import { useCallClock } from "../bot-call/callClock";
import { CALL_LIVE_GREEN } from "../bot-call/callColors";
import { isOnCallWith } from "../bot-call/botCallSession";
import { BotAvatarSlot } from "./BotAvatarSlot";

export interface ConversationBot {
  readonly name: string;
  readonly avatar: ProjectAvatar | null;
}

/** The bot heading one of its conversations; `threadId` is null while a new one is written. */
export interface ConversationHeaderBot extends ConversationBot {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
}

function useOpenBotProfile(bot: ConversationHeaderBot) {
  const navigation = useNavigation();
  return () =>
    // navigate, not push: a quick double tap must not open two profiles.
    navigation.navigate("BotProfile", {
      environmentId: String(bot.environmentId),
      projectId: String(bot.projectId),
      ...(bot.threadId === null ? {} : { threadId: String(bot.threadId) }),
    });
}

/** What heads a bot's conversation, shared by the inline title and the floating header. */
function useBotConversationHeading(bot: ConversationHeaderBot) {
  const project = useProject(scopeProjectRef(bot.environmentId, bot.projectId));
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const openProfile = useOpenBotProfile(bot);
  const { call } = useBotCall();
  const onCall = isOnCallWith(call, bot) ? call : null;
  const now = useCallClock(onCall?.state.phase === "live");
  const callLine =
    onCall === null
      ? null
      : onCall.state.phase === "live"
        ? `On a call · ${formatCallDuration((now - (onCall.state.connectedAt ?? now)) / 1000)}`
        : "Calling…";
  const chatThreadIds = useChatThreadIds(bot.environmentId);
  const conversations =
    project === null
      ? []
      : deriveBotConversations({ project, threads, chatThreadIds, openThreadId: bot.threadId });
  const open = conversations.find((conversation) => conversation.threadId === bot.threadId);
  const subtitle = botConversationHeading({
    project: { title: bot.name },
    conversation: open ?? null,
    drafting: bot.threadId === null,
  }).detail;
  const elsewhere = conversations.filter((conversation) => conversation.threadId !== bot.threadId);
  const attention = elsewhere.some((conversation) => conversation.status === "needs-you")
    ? { label: "Another conversation needs you", className: "bg-warning-foreground" }
    : elsewhere.some((conversation) => conversation.unread)
      ? { label: "Unread reply in another conversation", className: "bg-primary" }
      : null;
  return {
    status: open?.status ?? "idle",
    subtitle,
    callLine,
    attention,
    accessibilityLabel: [bot.name, onCall === null ? subtitle : "On a call", attention?.label]
      .filter(Boolean)
      .join(", "),
    openProfile,
  };
}

function AttentionDot(props: { readonly className: string | undefined }) {
  return props.className === undefined ? null : (
    <View className={`absolute -top-0.5 -right-0.5 size-2.5 rounded-full ${props.className}`} />
  );
}

/**
 * Heads a bot's conversation like a DM: the bot, not the project and thread. Tapping it opens
 * the bot's profile, where its conversations live; a dot on the avatar says another needs you.
 */
export function BotConversationTitle(props: { readonly bot: ConversationHeaderBot }) {
  const { bot } = props;
  const heading = useBotConversationHeading(bot);
  const { subtitle, callLine } = heading;
  return (
    <Pressable
      onPress={heading.openProfile}
      accessibilityRole="button"
      accessibilityHint="Opens the bot's profile"
      accessibilityLabel={heading.accessibilityLabel}
      hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
      className="min-h-[44px] justify-center active:opacity-70"
    >
      <View className="flex-row items-center gap-2">
        <View>
          <BotAvatarSlot avatar={bot.avatar} name={bot.name} status={heading.status} size={38} />
          <AttentionDot className={heading.attention?.className} />
        </View>
        <View className="shrink">
          <View className="flex-row items-center gap-1">
            <Text className="shrink font-t3-bold text-base text-foreground" numberOfLines={1}>
              {bot.name}
            </Text>
            {/* Says the pill opens something, now that it leads to the profile. */}
            <SymbolView
              name="chevron.right"
              size={10}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </View>
          {callLine !== null ? (
            <Text
              className="text-xs tabular-nums"
              numberOfLines={1}
              style={{ color: CALL_LIVE_GREEN }}
            >
              {callLine}
            </Text>
          ) : subtitle === null ? null : (
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {subtitle}
            </Text>
          )}
        </View>
      </View>
    </Pressable>
  );
}

const HEADER_AVATAR_SIZE = 56;
const HEADER_PILL_HEIGHT = 30;
// The pill tucks under the avatar's chin, as in Messages.
const HEADER_PILL_OVERLAP = 4;
// Room under the pill before the first message.
const HEADER_GAP = 6;
// Keeps the pill clear of the round buttons at the bar's ends.
const HEADER_SIDE_CLEARANCE = 112;
// iOS 26 centres bar buttons in a 44pt row and keeps 10pt of the bar below it.
const BAR_BUTTON_CENTRE_ABOVE_BOTTOM = 32;

/**
 * The floating header's geometry from the native bar's bottom edge, the one number a screen
 * knows for sure: inside the screen the safe area's top already includes the bar.
 */
export function botConversationHeaderLayout(headerBottom: number) {
  // A little below the buttons' centre, so they line up with the avatar's upper half.
  const avatarTop = headerBottom - BAR_BUTTON_CENTRE_ABOVE_BOTTOM - HEADER_AVATAR_SIZE / 2 + 4;
  const pillTop = avatarTop + HEADER_AVATAR_SIZE - HEADER_PILL_OVERLAP;
  return {
    avatarTop,
    bottom: pillTop + HEADER_PILL_HEIGHT,
    /** How far the floating header reaches below the native bar. */
    extension: Math.max(0, pillTop + HEADER_PILL_HEIGHT + HEADER_GAP - headerBottom),
  };
}

/** Whether a bot's conversation is headed by the floating avatar and name pill. */
export const BOT_CONVERSATION_FLOATING_HEADER =
  Platform.OS === "ios" && NATIVE_LIQUID_GLASS_SUPPORTED;

/**
 * How far below the native bar the floating header reaches, so the feed and floats start under
 * it; 0 where a bot's conversation keeps the inline title.
 */
export function useBotConversationHeaderExtension(hasBot: boolean) {
  const insets = useSafeAreaInsets();
  const headerHeight = useContext(HeaderHeightContext) ?? insets.top + 44;
  if (!BOT_CONVERSATION_FLOATING_HEADER || !hasBot) return 0;
  return botConversationHeaderLayout(headerHeight).extension;
}

/**
 * The bot as a Messages-style header: its avatar centred over the bar, its name in a glass pill
 * under it. It floats over the feed in the page, not in the native bar, which is one row tall;
 * `BotConversationHeaderHitTarget` takes taps on the avatar inside the bar.
 */
export function BotConversationHeader(props: { readonly bot: ConversationHeaderBot }) {
  const { bot } = props;
  const heading = useBotConversationHeading(bot);
  const insets = useSafeAreaInsets();
  const headerHeight = useContext(HeaderHeightContext) ?? insets.top + 44;
  const { width } = useWindowDimensions();
  const layout = botConversationHeaderLayout(headerHeight);
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 }}
    >
      {/* Stretches the scroll-edge blur down to the pill's bottom. */}
      <NativeScrollEdgeBand
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: layout.bottom + HEADER_GAP,
        }}
      />
      <View
        pointerEvents="box-none"
        className="items-center"
        style={{ position: "absolute", top: layout.avatarTop, left: 0, right: 0 }}
      >
        <Pressable onPress={heading.openProfile} accessible={false} className="active:opacity-70">
          {/* A glass disc, like a contact photo: fur avatars are cut out and need a ground. */}
          <GlassSurface
            className="items-center justify-center"
            style={{
              width: HEADER_AVATAR_SIZE,
              height: HEADER_AVATAR_SIZE,
              borderRadius: HEADER_AVATAR_SIZE / 2,
            }}
          >
            <BotAvatarSlot
              avatar={bot.avatar}
              name={bot.name}
              status={heading.status}
              size={HEADER_AVATAR_SIZE}
            />
          </GlassSurface>
          <AttentionDot className={heading.attention?.className} />
        </Pressable>
        <Pressable
          onPress={heading.openProfile}
          accessibilityRole="button"
          accessibilityHint="Opens the bot's profile"
          accessibilityLabel={heading.accessibilityLabel}
          className="active:opacity-70"
          style={{ marginTop: -HEADER_PILL_OVERLAP }}
        >
          <GlassSurface
            className="flex-row items-center gap-1 px-3"
            style={{
              height: HEADER_PILL_HEIGHT,
              borderRadius: HEADER_PILL_HEIGHT / 2,
              maxWidth: Math.max(120, width - HEADER_SIDE_CLEARANCE * 2),
            }}
          >
            <Text className="shrink font-t3-bold text-base text-foreground" numberOfLines={1}>
              {bot.name}
            </Text>
            {heading.subtitle === null ? null : (
              // The conversation's name gives way before the bot's.
              <Text
                className="text-sm text-foreground-muted"
                numberOfLines={1}
                style={{ flexShrink: 100 }}
              >
                {heading.subtitle}
              </Text>
            )}
            <SymbolView
              name="chevron.right"
              size={10}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </GlassSurface>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * The native bar's title under the floating header: an invisible stand-in for the avatar's upper
 * half, which the bar would otherwise take taps from.
 */
export function BotConversationHeaderHitTarget(props: { readonly bot: ConversationHeaderBot }) {
  const openProfile = useOpenBotProfile(props.bot);
  return (
    <Pressable
      accessible={false}
      importantForAccessibility="no"
      onPress={openProfile}
      style={{ width: HEADER_AVATAR_SIZE, height: 44 }}
    />
  );
}
