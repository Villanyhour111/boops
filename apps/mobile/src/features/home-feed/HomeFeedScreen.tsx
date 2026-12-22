import { HeaderHeightContext } from "@react-navigation/elements";
import { StackActions, useNavigation } from "@react-navigation/native";
import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import type { HomeFeedChange } from "@t3tools/contracts";
import { use, useEffect, useState, type ReactNode } from "react";
import { Platform, Pressable, RefreshControl, useWindowDimensions, View } from "react-native";
import Animated, {
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { createNativeHeaderMenu } from "../../components/ui/nativeHeaderMenu.ios";
import { Toast } from "../../components/ui/Toast";
import { Toolbar } from "../../components/ui/Toolbar";
import { useNowMinuteMs } from "../../lib/clock";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import {
  useHomeFeedCheckIns,
  useHomeFeedUpdates,
  useRefreshHomeFeeds,
  type EnvironmentHomeFeedCard,
} from "../../state/homeFeed";
import { useWorkspaceState } from "../../state/workspace";
import { BotAvatarSlot } from "../bots/BotAvatarSlot";
import { botRowDetail } from "../bots/bot-destinations";
import { ConnectSignedOutState, useConnectSignIn } from "../cloud/ConnectSignedOutState";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceDetail } from "../workspace/useSelectWorkspaceDetail";
import { useWorkspaceMenuNavigation } from "../workspace/useSystemWorkspaceTabBar";
import { useWorkspaceTabs } from "../workspace/WorkspaceTabsContext";
import { AskCard, askTitle } from "./AskCard";
import { CrewLine, WaitingLine } from "./BotLine";
import { snoozeTime, type CardActions } from "./CardMenu";
import {
  CHECK_IN_SCHEDULES,
  checkInSchedule,
  feedAge,
  homeHeadline,
  nextCheckInLabel,
  workingLabel,
} from "./homeFeedPresentation";
import { NewsTile, NoteRow } from "./NewsCards";
import { TaskRow } from "./TaskRow";
import { useHomeBriefing, type Ask, type LineBot } from "./useHomeBriefing";

const MAX_WIDTH = 640;
const NOTICE_MS = 5_000;
const FOLDED_TASKS = 4;
// The headline's bottom edge; past it, the header takes over saying who waits.
const HEADLINE_HEIGHT = 56;
const SETTLE = LinearTransition.duration(240).reduceMotion(ReduceMotion.System);
const LEAVE = FadeOut.duration(160).reduceMotion(ReduceMotion.System);

interface Notice {
  readonly message: string;
  readonly failed?: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void };
}

const itemKey = (item: EnvironmentHomeFeedCard) => `${item.environmentId}:${item.card.id}`;

/** Home: what every bot needs from the user, then what to do, then what to read. */
export function HomeFeedScreen() {
  const insets = useSafeAreaInsets();
  // UIKit rests the scroll view this far above zero, under the bar.
  const headerHeight = use(HeaderHeightContext) ?? insets.top;
  const workspace = useWorkspaceTabs();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const menuRoot = useWorkspaceMenuNavigation();
  const { addBot } = useAdaptiveWorkspaceLayout();
  const { state: connection, environments } = useWorkspaceState();
  const refresh = useRefreshHomeFeeds();
  const signIn = useConnectSignIn();
  const { canUpdate, update } = useHomeFeedUpdates();
  const now = useNowMinuteMs();
  const width = Math.min(useWindowDimensions().width, MAX_WIDTH);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [allTasks, setAllTasks] = useState(false);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const scrolled = useSharedValue(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expires the notice on a wall-clock timer
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(
      () => setNotice((current) => (current === notice ? null : current)),
      NOTICE_MS,
    );
    return () => clearTimeout(timer);
  }, [notice]);

  const openBot = (row: BotRow) => selectDetail(botRowDetail(row, uuidv4(), { menuRoot }));
  const home = useHomeBriefing((bot, applied) => {
    const row = bot.bot;
    setNotice({
      message: `${applied ? "Sent" : "Couldn’t send that"} to ${row?.name ?? "the bot"}`,
      failed: !applied,
      ...(row ? { action: { label: "Open", onPress: () => openBot(row) } } : {}),
    });
  });
  const { feed, rows, briefing, order } = home;
  const [front] = order;

  const change = async (
    item: EnvironmentHomeFeedCard,
    applied: HomeFeedChange,
    message: string,
  ) => {
    const ok = await update(item, applied);
    setNotice(
      ok
        ? {
            message,
            action: { label: "Undo", onPress: () => void update(item, { type: "restore" }) },
          }
        : { message: "Couldn’t update the card", failed: true },
    );
    return ok;
  };
  const updatable = feed.environmentIds.some(canUpdate);
  const actions: CardActions = {
    dismiss: updatable ? (item) => void change(item, { type: "dismiss" }, "Dismissed") : null,
    snooze: updatable
      ? (item, choice) => {
          const until = snoozeTime(choice);
          void change(
            item,
            { type: "snooze", until },
            `Back ${nextCheckInLabel(until, Date.now())}`,
          );
        }
      : null,
    openBot,
  };
  const openArtifact = (item: EnvironmentHomeFeedCard, artifactId: string) =>
    navigation.dispatch(
      StackActions.push("Artifact", {
        environmentId: String(item.environmentId),
        projectId: String(item.card.projectId),
        artifactId,
      }),
    );
  const openAsk = (bot: LineBot, ask: Ask) => {
    if (bot.bot === null) return;
    openBot(
      ask.type === "conversation" ? { ...bot.bot, mainThreadId: ask.waiting.threadId } : bot.bot,
    );
  };
  const askNow = refresh
    ? async () => {
        const pinged = await refresh();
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

  const bots = new Map(
    rows.map((row) => [scopedProjectKey(row.environmentId, row.projectId), row]),
  );
  const botOf = (item: EnvironmentHomeFeedCard) =>
    bots.get(scopedProjectKey(item.environmentId, item.card.projectId)) ?? null;
  const names = order.map((bot) => bot.bot?.name ?? "A bot");
  const next = feed.nextRefreshAt === null ? null : nextCheckInLabel(feed.nextRefreshAt, now);
  const unreachable = environments.find(
    (environment) => environment.isEnabled && environment.connectionState !== "connected",
  );
  const trying = `${unreachable?.environmentLabel ?? "Your computer"} isn’t answering. Trying again.`;
  const failed =
    connection.connectionState === "offline" ||
    connection.connectionState === "error" ||
    connection.connectionState === "unsupported" ||
    connection.connectionError !== null;
  const hasFeed = feed.environmentIds.length > 0;
  const tasks =
    allTasks || briefing.tasks.length <= FOLDED_TASKS + 1
      ? briefing.tasks
      : briefing.tasks.slice(0, FOLDED_TASKS);
  const bottomInset = workspace?.bottomClearance ?? Math.max(insets.bottom, 16) + 16;

  const onScroll = useAnimatedScrollHandler((event) => {
    const past = event.contentOffset.y + headerHeight > HEADLINE_HEIGHT;
    if (past !== scrolled.get()) scrolled.set(past);
  });

  const opening = (() => {
    if (signIn !== null && !hasFeed)
      return (
        <>
          <Headline
            title="Signed out"
            detail="Sign in to Boops Connect to reach your bots again."
          />
          <View className="px-4 pt-5">
            <Button tone="contrast" fullWidth label="Sign in" onPress={signIn} />
          </View>
        </>
      );
    if (!connection.isLoadingConnections && !connection.hasConnections)
      return (
        <>
          <Headline title="No computer yet" detail="Your bots run on a computer you connect." />
          <View className="px-4 pt-5">
            <Button
              tone="contrast"
              fullWidth
              label="Add environment"
              onPress={() => openSettings(navigation, "SettingsEnvironmentNew")}
            />
          </View>
        </>
      );
    if (!hasFeed && failed)
      return (
        <>
          <Headline title="Can’t reach your bots" detail={trying} />
          <CrewLine bots={rows} width={width} unreachable onPressBot={openBot} />
          <RestCard
            title="Home comes back when it does"
            detail="Your answers and ticks need that computer. Conversations you have opened are still readable."
          />
        </>
      );
    if (!hasFeed && feed.error !== null)
      return <Headline title="Home is unavailable" detail={feed.error} />;
    if (!hasFeed)
      return (
        <View className="items-center py-24">
          <AppActivityIndicator colorClassName="accent-icon" />
        </View>
      );
    const reachable = connection.hasReadyEnvironment || !failed;
    const working = reachable ? workingLabel(briefing.working.map((bot) => bot.name)) : null;
    const status = reachable ? (working ?? (next && `Next check-in ${next}`)) : trying;
    if (front)
      return (
        <>
          <Headline
            date={now}
            title={homeHeadline(names)}
            detail={status}
            working={working !== null}
          />
          <View className="-mt-1">
            <WaitingLine
              order={order}
              width={width}
              answered={home.answering?.phase === "sent"}
              questionOf={(bot) => askTitle(bot.asks[0])}
              onPressBot={(bot, isFront) => {
                if (home.answering !== null) return;
                if (isFront) openAsk(bot, bot.asks[0]);
                else home.ask(bot.key);
              }}
            />
            <AskCard
              order={[front, ...order.slice(1)]}
              answering={home.answering}
              actions={actions}
              canAnswer={(item) => canUpdate(item.environmentId)}
              onAnswer={(item, response, text) => void home.answer(item, response, text)}
              onOpen={openAsk}
              onPass={home.pass}
            />
          </View>
        </>
      );
    const [only] = rows;
    if (only === undefined)
      return (
        <>
          <Headline
            title="No bots yet"
            detail="Add one, and what it needs from you shows up here."
          />
          <View className="px-4 pt-5">
            <Button tone="contrast" fullWidth label="Add bot" onPress={addBot} />
          </View>
        </>
      );
    // A lone bot that has never said a word is somebody's first.
    if (rows.length === 1 && only.lastMessagePreview === null)
      return (
        <>
          <Headline date={now} title={`Meet ${only.name}`} detail="Your first bot is ready" />
          <CrewLine bots={rows} width={width} onPressBot={openBot} />
          <RestCard
            title="Nothing to show yet"
            detail={`When ${only.name} has a question or a task for you, this is where it waits.`}
          >
            <Button
              tone="contrast"
              size="compact"
              label={`Talk to ${only.name}`}
              onPress={() => openBot(only)}
            />
          </RestCard>
        </>
      );
    return (
      <>
        <Headline
          date={now}
          title={homeHeadline([])}
          detail={reachable ? working : trying}
          working={working !== null}
        />
        <CrewLine bots={rows} width={width} onPressBot={openBot} />
        <RestCard
          title="Nothing needs you"
          detail={next === null ? "Check-ins are off." : `Your bots check in again ${next}.`}
        >
          {askNow ? (
            <Button size="compact" label="Ask them now" onPress={() => void askNow()} />
          ) : null}
        </RestCard>
      </>
    );
  })();

  const renderTitle = () => (
    <ScrolledTitle
      scrolled={scrolled}
      order={order}
      title={hasFeed && rows.length > 0 ? homeHeadline(names) : "Home"}
      onPress={() => scrollRef.current?.scrollTo({ y: -headerHeight, animated: true })}
    />
  );

  return (
    <SettingsScreen
      title="Home"
      workspaceRoot
      options={{
        headerTitle: renderTitle,
      }}
    >
      <CheckInMenu lastRefreshAt={feed.lastRefreshAt} next={next} now={now} onAskNow={askNow} />
      <View className="flex-1">
        <HomeScrollMarker>
          <Animated.ScrollView
            ref={scrollRef}
            onScroll={onScroll}
            scrollEventThrottle={16}
            className="flex-1 bg-screen"
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={{
              width: "100%",
              maxWidth: MAX_WIDTH,
              alignSelf: "center",
              paddingTop: 4,
              paddingBottom: bottomInset,
            }}
            refreshControl={
              askNow ? (
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => {
                    setRefreshing(true);
                    void askNow().then(() => setRefreshing(false));
                  }}
                  tintColorClassName={String("accent-icon")}
                />
              ) : undefined
            }
          >
            {signIn !== null && hasFeed ? (
              <View className="px-4 pb-3">
                <ConnectSignedOutState variant="card" onSignIn={signIn} />
              </View>
            ) : null}
            {opening}
            {tasks.length > 0 ? (
              <Section title="To do">
                {tasks.map((task, index) => (
                  <Animated.View key={itemKey(task.entry)} layout={SETTLE} exiting={LEAVE}>
                    <TaskRow
                      task={task}
                      bot={botOf(task.entry)}
                      actions={actions}
                      last={index === tasks.length - 1}
                      onChange={canUpdate(task.entry.environmentId) ? update : null}
                      onDone={(item) =>
                        change(item, { type: "respond", response: { type: "done" } }, "Marked done")
                      }
                    />
                  </Animated.View>
                ))}
                {tasks.length < briefing.tasks.length ? (
                  <Pressable
                    accessibilityRole="button"
                    className="min-h-11 justify-center pl-[57px] active:opacity-60"
                    onPress={() => setAllTasks(true)}
                  >
                    <Text className="font-t3-medium text-foreground-muted">
                      Show {briefing.tasks.length - tasks.length} more
                    </Text>
                  </Pressable>
                ) : null}
              </Section>
            ) : null}
            {briefing.notes.length + briefing.tiles.length > 0 ? (
              <Section title="Good to know">
                {briefing.notes.map((item) => (
                  <Animated.View key={itemKey(item)} layout={SETTLE} exiting={LEAVE}>
                    <NoteRow item={item} bot={botOf(item)} actions={actions} />
                  </Animated.View>
                ))}
                {briefing.tiles.length > 0 ? (
                  <View className="flex-row flex-wrap gap-2.5 px-4 pt-1.5">
                    {briefing.tiles.map((item) => (
                      <Animated.View
                        key={itemKey(item)}
                        layout={SETTLE}
                        exiting={LEAVE}
                        className="min-w-[45%] flex-1"
                      >
                        <NewsTile
                          item={item}
                          bot={botOf(item)}
                          actions={actions}
                          onOpenArtifact={openArtifact}
                        />
                      </Animated.View>
                    ))}
                  </View>
                ) : null}
              </Section>
            ) : null}
          </Animated.ScrollView>
        </HomeScrollMarker>
        {notice ? (
          <View
            pointerEvents="box-none"
            className="absolute inset-x-3"
            style={{ bottom: bottomInset }}
          >
            <Toast
              singleLine
              message={notice.message}
              tone={notice.failed ? "danger" : "default"}
              dismissMode="swipe"
              onDismiss={() => setNotice(null)}
              {...(notice.action
                ? {
                    action: {
                      label: notice.action.label,
                      onPress: () => {
                        setNotice(null);
                        notice.action?.onPress();
                      },
                    },
                  }
                : {})}
            />
          </View>
        ) : null}
      </View>
    </SettingsScreen>
  );
}

function HomeScrollMarker(props: { readonly children: ReactNode }) {
  return Platform.OS === "ios" ? (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <>{props.children}</>
    </NativeScrollViewMarker>
  ) : (
    props.children
  );
}

function Headline(props: {
  readonly date?: number;
  readonly title: string;
  readonly detail: string | null;
  readonly working?: boolean;
}) {
  return (
    <View className="px-5">
      {props.date === undefined ? null : (
        <Text textRole="label" className="font-t3-semibold text-foreground-muted">
          {new Date(props.date).toLocaleDateString([], {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
        </Text>
      )}
      <Text
        textRole="display"
        accessibilityRole="header"
        className="font-t3-bold tracking-[-0.5px]"
        numberOfLines={2}
      >
        {props.title}
      </Text>
      {props.detail === null ? null : (
        <View className="mt-0.5 flex-row items-center gap-2">
          {props.working ? (
            <View className="size-1.5 rounded-full bg-adaptive-sky-600-400" />
          ) : null}
          <Text textRole="footnote" className="shrink text-foreground-muted">
            {props.detail}
          </Text>
        </View>
      )}
    </View>
  );
}

function RestCard(props: {
  readonly title: string;
  readonly detail: string;
  readonly children?: ReactNode;
}) {
  return (
    <View className="mx-4 items-center rounded-[26px] bg-grouped-card px-6 py-6">
      <Text textRole="headline" className="text-center font-t3-bold">
        {props.title}
      </Text>
      <Text textRole="footnote" className="mt-1 text-center text-foreground-muted">
        {props.detail}
      </Text>
      {props.children ? <View className="mt-4 items-center">{props.children}</View> : null}
    </View>
  );
}

function Section(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <Animated.View layout={SETTLE} className="pt-7">
      <Text textRole="title" accessibilityRole="header" className="px-5 pb-1 font-t3-bold">
        {props.title}
      </Text>
      {props.children}
    </Animated.View>
  );
}

/** Who waits, in the header once the headline has scrolled under it. Tapping it goes back up. */
function ScrolledTitle(props: {
  readonly scrolled: SharedValue<boolean>;
  readonly order: ReadonlyArray<LineBot>;
  readonly title: string;
  readonly onPress: () => void;
}) {
  const { scrolled } = props;
  const style = useAnimatedStyle(() => {
    const shown = scrolled.get();
    const timing = { duration: 160, reduceMotion: ReduceMotion.System };
    return {
      opacity: withTiming(shown ? 1 : 0, timing),
      transform: [{ translateY: withTiming(shown ? 0 : 6, timing) }],
      pointerEvents: shown ? ("auto" as const) : ("none" as const),
    };
  });
  return (
    <Animated.View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.title}
        accessibilityHint="Scrolls to the top"
        className="min-h-11 flex-row items-center gap-2 active:opacity-70"
        onPress={props.onPress}
      >
        <View className="flex-row">
          {props.order.slice(0, 3).map((bot, index) => (
            <View key={bot.key} style={{ marginLeft: index === 0 ? 0 : -8 }}>
              <BotAvatarSlot
                avatar={bot.bot?.avatar ?? null}
                name={bot.bot?.name ?? "A bot"}
                status="idle"
                size={28}
                animate={false}
              />
            </View>
          ))}
        </View>
        <Text className="font-t3-semibold" numberOfLines={1}>
          {props.title}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

/** When the bots check in, and asking them now, behind the header's clock. */
function CheckInMenu(props: {
  readonly lastRefreshAt: string | null;
  readonly next: string | null;
  readonly now: number;
  readonly onAskNow: (() => Promise<void>) | null;
}) {
  const checkIns = useHomeFeedCheckIns();
  const schedule = checkInSchedule(checkIns.times);
  if (Platform.OS !== "ios" || (schedule === null && props.onAskNow === null)) return null;
  const age = props.lastRefreshAt === null ? null : feedAge(props.lastRefreshAt, props.now);
  const status = [
    age === null ? null : `Checked in ${age === "now" ? "just now" : `${age} ago`}`,
    props.next === null ? null : `next ${props.next}`,
  ]
    .filter((part) => part !== null)
    .join(", ");
  return (
    <Toolbar placement="right">
      {createNativeHeaderMenu({
        title: "Check-ins",
        icon: "clock",
        items: [
          ...(props.onAskNow
            ? [
                {
                  id: "ask-now",
                  title: "Ask bots now",
                  icon: "arrow.clockwise",
                  onPress: () => void props.onAskNow?.(),
                },
              ]
            : []),
          ...(schedule === null
            ? []
            : [
                {
                  id: "schedule",
                  // An untitled group is headed by its options' names run together.
                  title:
                    status === "" ? "Schedule" : status.charAt(0).toUpperCase() + status.slice(1),
                  inline: true,
                  items: [
                    ...CHECK_IN_SCHEDULES.map((preset) => ({
                      id: preset.schedule,
                      title: preset.label,
                      selected: preset.schedule === schedule,
                      onPress: () => checkIns.setTimes(preset.times),
                    })),
                    ...(schedule === "custom"
                      ? [
                          {
                            id: "custom",
                            title: "Custom",
                            selected: true,
                            disabled: true,
                            onPress: () => {},
                          },
                        ]
                      : []),
                  ],
                },
              ]),
        ],
      })}
    </Toolbar>
  );
}
