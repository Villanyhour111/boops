import { AnimatedLegendList } from "@legendapp/list/reanimated";
import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useEffect, useState } from "react";
import { Platform, Pressable, RefreshControl, View } from "react-native";
import { Easing, LinearTransition, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { Toast } from "../../components/ui/Toast";
import { useNowMinuteMs } from "../../lib/clock";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { relativeTime } from "../../lib/time";
import { uuidv4 } from "../../lib/uuid";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import {
  useAllHomeFeeds,
  useHomeFeedCheckIns,
  useRefreshHomeFeeds,
  type EnvironmentHomeFeedCard,
} from "../../state/homeFeed";
import { botRowDetail } from "../bots/bot-destinations";
import { ConnectSignedOutState, useConnectSignIn } from "../cloud/ConnectSignedOutState";
import { useBotRows } from "../bots/useBotRows";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useWorkspaceMenuNavigation } from "../workspace/useSystemWorkspaceTabBar";
import { useSelectWorkspaceDetail } from "../workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../workspace/WorkspaceTabsContext";
import { HomeFeedCard } from "./HomeFeedCard";
import { CHECK_IN_SCHEDULES, checkInSchedule } from "./homeFeedPresentation";

const MAX_WIDTH = 640;
const UNDO_MS = 5_000;
// Closes the gap a hidden card leaves; the list skips it while scrolling.
const CARD_LAYOUT = LinearTransition.duration(180)
  .easing(Easing.out(Easing.quad))
  .reduceMotion(ReduceMotion.System);

interface Notice {
  readonly message: string;
  readonly undo?: () => void;
}

/** Home: what every bot posted for the user, across the connected environments. */
export function HomeFeedScreen() {
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const menuNavigation = useWorkspaceMenuNavigation();
  const feed = useAllHomeFeeds();
  const refresh = useRefreshHomeFeeds();
  const { rows } = useBotRows();
  const signIn = useConnectSignIn();
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expires the undo notice on a wall-clock timer
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(
      () => setNotice((current) => (current === notice ? null : current)),
      UNDO_MS,
    );
    return () => clearTimeout(timer);
  }, [notice]);

  const bots = new Map(
    rows.map((row) => [scopedProjectKey(row.environmentId, row.projectId), row]),
  );
  const bottomInset = workspace?.bottomClearance ?? Math.max(insets.bottom, 16) + 16;
  const openBot = (row: BotRow) =>
    selectDetail(botRowDetail(row, uuidv4(), { menuRoot: menuNavigation }));
  const openArtifact = (item: EnvironmentHomeFeedCard, artifactId: string) =>
    navigation.dispatch(
      StackActions.push("Artifact", {
        environmentId: String(item.environmentId),
        projectId: String(item.card.projectId),
        artifactId,
      }),
    );
  const pullToRefresh = refresh
    ? async () => {
        setRefreshing(true);
        const pinged = await refresh();
        setRefreshing(false);
        // Cards arrive a minute later as bots reply, so say that something happened.
        if (pinged !== null)
          setNotice({
            message:
              pinged === 0
                ? "Bots were asked moments ago"
                : `Asked ${pinged} ${pinged === 1 ? "bot" : "bots"} for updates`,
          });
      }
    : null;

  return (
    <SettingsScreen title="Home" workspaceRoot>
      <View className="flex-1">
        <AnimatedLegendList
          itemLayoutAnimation={CARD_LAYOUT}
          renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
          data={feed.cards}
          keyExtractor={(item) => `${item.environmentId}:${item.card.id}`}
          renderItem={({ item }) => (
            <View className="w-full self-center pb-3" style={{ maxWidth: MAX_WIDTH }}>
              <HomeFeedCard
                item={item}
                bot={bots.get(scopedProjectKey(item.environmentId, item.card.projectId))}
                onOpenBot={openBot}
                onOpenArtifact={openArtifact}
                offerUndo={(message, undo) => setNotice({ message, undo })}
              />
            </View>
          )}
          estimatedItemSize={200}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 4,
            paddingBottom: bottomInset,
          }}
          style={{ flex: 1 }}
          ListHeaderComponent={
            signIn === null ? (
              <FeedHeader lastRefreshAt={feed.lastRefreshAt} nextRefreshAt={feed.nextRefreshAt} />
            ) : feed.cards.length > 0 ? (
              <View className="w-full self-center pb-3" style={{ maxWidth: MAX_WIDTH }}>
                <ConnectSignedOutState variant="card" onSignIn={signIn} />
              </View>
            ) : null
          }
          ListEmptyComponent={
            signIn !== null ? (
              <ConnectSignedOutState variant="plain" onSignIn={signIn} />
            ) : feed.error !== null ? (
              <EmptyState title="Home is unavailable" detail={feed.error} variant="plain" />
            ) : feed.loaded ? (
              <EmptyState
                title="Nothing new"
                detail="Your bots post here when something needs you."
                variant="plain"
              />
            ) : (
              <View className="items-center py-16">
                <AppActivityIndicator colorClassName="accent-icon" />
              </View>
            )
          }
          refreshControl={
            pullToRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void pullToRefresh()}
                tintColorClassName={String("accent-icon")}
              />
            ) : undefined
          }
        />
        {notice ? (
          <View
            pointerEvents="box-none"
            className="absolute inset-x-3"
            style={{ bottom: bottomInset }}
          >
            <Toast
              singleLine
              message={notice.message}
              dismissMode="swipe"
              onDismiss={() => setNotice(null)}
              action={
                notice.undo
                  ? {
                      label: "Undo",
                      onPress: () => {
                        setNotice(null);
                        notice.undo?.();
                      },
                    }
                  : undefined
              }
            />
          </View>
        ) : null}
      </View>
    </SettingsScreen>
  );
}

function FeedHeader(props: {
  readonly lastRefreshAt: string | null;
  readonly nextRefreshAt: string | null;
}) {
  const now = useNowMinuteMs();
  const checkIns = useHomeFeedCheckIns();
  const schedule = checkInSchedule(checkIns.times);
  const next = props.nextRefreshAt === null ? null : new Date(props.nextRefreshAt);
  const nextLabel =
    next === null
      ? null
      : `Next ${next.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}${next.toDateString() === new Date(now).toDateString() ? "" : " tomorrow"}`;
  const ago = props.lastRefreshAt === null ? null : relativeTime(props.lastRefreshAt, now);
  const agoLabel = ago === null ? null : ago === "<1m" ? "just now" : `${ago} ago`;
  const off = schedule === null && next === null ? "Check-ins off" : null;
  const status = sentence([off, nextLabel, agoLabel]);
  const spoken = sentence([off, nextLabel, agoLabel === null ? null : `checked ${agoLabel}`]);
  return (
    <View
      className="w-full flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1.5 self-center pb-3"
      style={{ maxWidth: MAX_WIDTH }}
    >
      {schedule !== null ? (
        <Menu
          title="Check-ins"
          actions={[
            ...CHECK_IN_SCHEDULES.map((preset) => ({
              id: preset.schedule,
              title: preset.label,
              state: schedule === preset.schedule ? ("on" as const) : ("off" as const),
            })),
            ...(schedule === "custom"
              ? [
                  {
                    id: "custom",
                    title: "Custom",
                    state: "on" as const,
                    attributes: { disabled: true },
                  },
                ]
              : []),
          ]}
          onPressAction={({ nativeEvent }) => {
            const preset = CHECK_IN_SCHEDULES.find(
              (option) => option.schedule === nativeEvent.event,
            );
            if (preset) checkIns.setTimes(preset.times);
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Check-in schedule"
            hitSlop={{ top: 8, bottom: 8 }}
            className="min-h-8 flex-row items-center gap-1.5 rounded-full bg-foreground/8 px-3 active:opacity-70"
          >
            <SymbolView name="clock" size={13} tintColorClassName="accent-foreground" />
            <Text textRole="label" className="font-t3-medium">
              {schedule === "custom"
                ? "Custom check-ins"
                : schedule === "off"
                  ? "Check-ins off"
                  : schedule === "morning"
                    ? "Every morning"
                    : "Morning and evening"}
            </Text>
            <SymbolView name="chevron.down" size={10} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </Menu>
      ) : null}
      {status !== "" ? (
        <Text
          textRole="caption"
          numberOfLines={1}
          accessibilityLabel={spoken}
          className="shrink text-foreground-muted"
        >
          {status}
        </Text>
      ) : null}
    </View>
  );
}

function sentence(parts: ReadonlyArray<string | null>) {
  const text = parts.filter((part) => part !== null).join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
