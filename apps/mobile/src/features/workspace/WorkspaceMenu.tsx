import { splitPinnedBots, type BotRow } from "@t3tools/client-runtime/state/bot-list";
import { StackActions, useNavigation } from "@react-navigation/native";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import { GlassView } from "expo-glass-effect";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import { OverKeyboardView, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { withUniwind } from "uniwind";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { NativePageRecede } from "../../native/NativePageRecede";
import { menuDragProgress } from "./menu-drag-progress";
import { useAllArtifacts, type EnvironmentArtifact } from "../../state/artifacts";
import { ArtifactThumbnail } from "../artifacts/ArtifactThumbnail";
import { CallButton, callColor, openCallScreen, useCallStatus } from "../bot-call/BotCallPill";
import { callAudioLevel, useBotCall } from "../bot-call/BotCallProvider";
import type { ActiveBotCall } from "../bot-call/botCallSession";
import { CallEqualizer } from "../bot-call/CallEqualizer";
import { BotAvatarSlot } from "../bots/BotAvatarSlot";
import { botRowDetail } from "../bots/bot-destinations";
import { BotEntryMenu } from "../bots/BotListRow";
import { useBotNavigation } from "../bots/useBotNavigation";
import { useMainBot, useSetMainBot } from "../bots/useMainBot";
import { useBotRows } from "../bots/useBotRows";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useEnabledNavigationTabs,
} from "./navigation-tabs";
import { useSelectWorkspaceDetail } from "./useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { uuidv4 } from "../../lib/uuid";
import type { WorkspaceTab } from "./workspace-tabs-state";

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);
const AnimatedGestureRoot = Animated.createAnimatedComponent(GestureHandlerRootView);
const MenuGlass = withUniwind(GlassView, {
  style: { fromClassName: "className" },
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

const MAX_BLUR = 60;
const PAGE_RECEDE = 0.06;
const BAR_APPEARS_AT = 0.3;
const BAR_FADE = { duration: 120, reduceMotion: ReduceMotion.System };
const ROW_CLASS_NAME = "min-h-13 gap-3 px-3 py-1.5";
// Every row's icon, avatar, or thumbnail is centred in this width, so all labels start at one x.
const LEADING_SLOT = 46;
const NAV_ICON_SIZE = 25;
const THUMBNAIL_WIDTH = 42;
const BAR_HEIGHT = 52;
const OPEN_TIMING = {
  duration: 340,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};
const CLOSE_TIMING = {
  duration: 240,
  easing: Easing.in(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};

const MenuRecedeContext = createContext<SharedValue<number> | null>(null);
const AnimatedPageRecede = NativePageRecede
  ? Animated.createAnimatedComponent(NativePageRecede)
  : null;

/** Wraps the app's navigator so the open phone menu zooms the whole screen out, header and all. */
export function MenuRecedeRoot(props: { readonly children: ReactNode }) {
  const recede = useSharedValue(0);
  const nativeProps = useAnimatedProps(() => ({ progress: recede.get() }));
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - recede.get() * PAGE_RECEDE }],
  }));
  // iOS never scales the live navigator; see T3PageRecedeView. A build without it doesn't zoom.
  const page =
    Platform.OS !== "ios" ? (
      <Animated.View style={[{ flex: 1 }, style]}>{props.children}</Animated.View>
    ) : AnimatedPageRecede ? (
      <AnimatedPageRecede
        style={{ flex: 1 }}
        amount={PAGE_RECEDE}
        progress={0}
        animatedProps={nativeProps}
      >
        {props.children}
      </AnimatedPageRecede>
    ) : (
      props.children
    );
  return <MenuRecedeContext value={recede}>{page}</MenuRecedeContext>;
}

type Pin =
  | { readonly kind: "bot"; readonly pinnedAt: string; readonly row: BotRow }
  | { readonly kind: "artifact"; readonly pinnedAt: string; readonly item: EnvironmentArtifact };

/**
 * The phone's navigation: the home feed, the workspace sections, pinned bots and artifacts, then every bot.
 * Swiping right anywhere on `children`, the page it is the root of, drags it open.
 */
export function WorkspaceMenu(props: {
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  /** Off where the page has its own navigation, such as the iPad sidebar. */
  readonly enabled?: boolean;
  readonly children: ReactNode;
}) {
  // Stays mounted through the closing slide, then unmounts so the pinned lists stop subscribing.
  const [mounted, setMounted] = useState(props.open);
  // While the finger drags it in from the edge, the gesture owns the slide instead of the timing.
  const [dragging, setDragging] = useState(false);
  if (props.open && !mounted) setMounted(true);
  const progress = useSharedValue(0);
  // The open/closed state the user last felt. A drag holds `open` true from its first move, so
  // the tap waits for it to settle, and a drag that springs back closed never ticks.
  const settledOpen = useRef(props.open);
  // The bottom buttons leave as soon as a close starts, instead of trailing the slide out.
  const barHidden = useSharedValue(0);
  const window = useWindowDimensions();
  const panelWidth = Math.min(window.width * 0.82, 380);
  const width = useDerivedValue(() => panelWidth);
  const beginDrag = useEffectEvent(() => {
    setDragging(true);
    barHidden.set(0);
    props.onOpen();
  });
  const endDrag = useEffectEvent((open: boolean) => {
    setDragging(false);
    if (!open) props.onClose();
  });
  // Only a rightward drag opens it, so vertical scrolling and leftward swipes stay with the page.
  const openDrag = usePanGesture({
    enabled: props.enabled ?? true,
    activeOffsetX: 14,
    failOffsetY: [-12, 12],
    onActivate: () => runOnJS(beginDrag)(),
    onUpdate: (event) => {
      progress.set(menuDragProgress(event.translationX / width.get()));
    },
    // Runs when an active drag ends or is cancelled, so the menu never stays half open.
    onDeactivate: (event) => {
      runOnJS(endDrag)(
        !event.canceled &&
          (event.velocityX > 500 || (progress.get() > 0.4 && event.velocityX > -500)),
      );
    },
  });
  // The whole app zooms out behind the blur as the menu comes in, following the same swipe.
  const recede = use(MenuRecedeContext);
  // The floating call pill would cover the menu, so it steps aside and the menu shows the call.
  const { session: callSession } = useBotCall();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the app-wide call pill, outside this tree, that the menu is up
  useEffect(() => {
    if (!props.open) return;
    callSession.setMenuOpen(true);
    return () => callSession.setMenuOpen(false);
  }, [props.open, callSession]);
  useAnimatedReaction(
    () => progress.get(),
    (value, previous) => {
      if (previous !== null) recede?.set(value);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a page leaving mid-slide (opening another bot replaces it) would otherwise leave the app zoomed out and skip the close tap
  useEffect(
    () => () => {
      recede?.set(withTiming(0, CLOSE_TIMING));
      // Picking a destination can replace this page before the close effect runs.
      if (settledOpen.current) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    [recede],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the native slide from the open prop and unmounts once the closing slide settles
  useEffect(() => {
    if (!mounted || dragging) return;
    if (settledOpen.current !== props.open) {
      settledOpen.current = props.open;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    barHidden.set(props.open ? 0 : withTiming(1, BAR_FADE));
    progress.set(
      props.open
        ? withTiming(1, OPEN_TIMING)
        : withTiming(0, CLOSE_TIMING, (finished) => {
            if (finished) runOnJS(setMounted)(false);
          }),
    );
  }, [props.open, mounted, dragging, progress, barHidden]);

  const content = mounted ? (
    <WorkspaceMenuContent
      progress={progress}
      barHidden={barHidden}
      panelWidth={panelWidth}
      onClose={props.onClose}
    />
  ) : null;

  return (
    <>
      <GestureDetector gesture={openDrag}>
        <View collapsable={false} style={{ flex: 1 }}>
          {props.children}
        </View>
      </GestureDetector>
      {Platform.OS === "ios" ? (
        // Over the keyboard, so an open composer keyboard sits under the menu. A native modal
        // would also cancel the finger mid-drag; this overlay keeps the touch.
        <OverKeyboardView visible={mounted}>{content}</OverKeyboardView>
      ) : (
        <Modal
          visible={mounted}
          transparent
          animationType="none"
          statusBarTranslucent
          navigationBarTranslucent
          onRequestClose={props.onClose}
        >
          {content}
        </Modal>
      )}
    </>
  );
}

function WorkspaceMenuContent(props: {
  readonly progress: SharedValue<number>;
  readonly barHidden: SharedValue<number>;
  readonly panelWidth: number;
  readonly onClose: () => void;
}) {
  const { progress, barHidden, panelWidth, onClose } = props;
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const screen = themeVariables["--color-screen"];
  const foreground = themeVariables["--color-foreground"];
  const selectTab = useSelectWorkspaceTab();
  const selectDetail = useSelectWorkspaceDetail();
  const enabled = useEnabledNavigationTabs();
  const { addBot } = useAdaptiveWorkspaceLayout();
  const botNavigation = useBotNavigation();
  const setMainBot = useSetMainBot();
  const { rows } = useBotRows();
  const mainBot = useMainBot(rows);
  const { artifacts } = useAllArtifacts();
  const { call } = useBotCall();
  const [query, setQuery] = useState<string | null>(null);
  const matches = (text: string) =>
    query === null || text.toLowerCase().includes(query.trim().toLowerCase());
  const { pinned, unpinned } = splitPinnedBots(rows);
  const pins: Pin[] = [
    ...pinned.map((row): Pin => ({ kind: "bot", pinnedAt: row.pinnedAt!, row })),
    ...artifacts.flatMap((item): Pin[] =>
      item.artifact.pinnedAt ? [{ kind: "artifact", pinnedAt: item.artifact.pinnedAt, item }] : [],
    ),
  ]
    .filter((pin) => matches(pin.kind === "bot" ? pin.row.name : pin.item.artifact.title))
    .sort((left, right) => left.pinnedAt.localeCompare(right.pinnedAt));
  const bots = unpinned.filter((row) => matches(row.name));

  const width = useDerivedValue(() => panelWidth);
  const blurProps = useAnimatedProps(() => ({ intensity: progress.get() * MAX_BLUR }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const panelStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, progress.get() * 1.6),
    transform: [{ translateX: (progress.get() - 1) * width.get() }],
  }));
  // The menu covers the page's keyboard, except while its own search types: then it ends above it.
  const keyboard = useReanimatedKeyboardAnimation();
  const searching = query !== null;
  const bottomInset = insets.bottom;
  const keyboardLift = useDerivedValue(() => (searching ? -keyboard.height.get() : 0));
  const rootStyle = useAnimatedStyle(() => ({ bottom: keyboardLift.get() }));
  // Over the keyboard the home indicator's inset is hidden, so the bar drops back down by it.
  const barStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.min(bottomInset, keyboardLift.get()) }],
  }));
  // The buttons stay put and appear once the menu is partly in. Glass can't fade under an
  // animating opacity, so it materializes natively while only its contents follow the swipe.
  const [barShown, setBarShown] = useState(false);
  useAnimatedReaction(
    () => progress.get() > BAR_APPEARS_AT && barHidden.get() === 0,
    (shown, previous) => {
      if (shown !== previous) runOnJS(setBarShown)(shown);
    },
  );
  const fadeStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: Math.min(bottomInset, keyboardLift.get()) }],
  }));
  const close = useEffectEvent(() => onClose());
  // Dragging the panel left follows the finger; a short or slow drag springs back open.
  // The overlay's own touch handler isn't cancelled when this drag takes over, so a row the
  // drag started on would still fire on release; presses check this instead.
  const swiped = useRef(false);
  const setSwiped = useEffectEvent((value: boolean) => {
    swiped.current = value;
  });
  const [swipeToClose] = useState(() =>
    Gesture.Pan()
      .activeOffsetX(-12)
      .failOffsetY([-14, 14])
      .onBegin(() => runOnJS(setSwiped)(false))
      .onStart(() => {
        barHidden.set(withTiming(1, BAR_FADE));
        runOnJS(setSwiped)(true);
      })
      .onUpdate((event) => {
        progress.set(menuDragProgress(1 + event.translationX / width.get()));
      })
      .onEnd((event) => {
        if (progress.get() < 0.65 || event.velocityX < -600) runOnJS(close)();
        else {
          progress.set(withTiming(1, OPEN_TIMING));
          barHidden.set(withTiming(0, BAR_FADE));
        }
      }),
  );

  const run = (action: () => void) => {
    if (swiped.current) return;
    onClose();
    action();
  };
  // Each destination replaces the page under the menu, so it shows the menu instead of Back.
  const openBot = (row: BotRow) => selectDetail(botRowDetail(row, uuidv4(), { menuRoot: true }));
  const openSection = (key: Exclude<WorkspaceTab, "threads"> | "settings") => {
    if (navigation.canGoBack()) navigation.dispatch(StackActions.popToTop());
    selectTab(key);
  };
  const entryActions = {
    onOpen: (row: BotRow) => run(() => openBot(row)),
    onOpenActivity: (row: BotRow) => run(() => botNavigation.onOpenActivity(row)),
    onSetPinned: botNavigation.onSetPinned,
    onMakeMain: setMainBot,
  };
  const sections: ReadonlyArray<{
    readonly key: Exclude<WorkspaceTab, "threads"> | "settings";
    readonly label: string;
    readonly icon: AppSymbolName;
  }> = [
    ...enabled.flatMap((tab) =>
      tab === "threads"
        ? []
        : [{ key: tab, label: WORKSPACE_TAB_LABELS[tab], icon: NAVIGATION_TAB_ICONS[tab] }],
    ),
    { key: "settings", label: "Settings", icon: "gearshape" },
  ];
  const botRow = (row: BotRow, keyPrefix: string) => (
    <BotEntryMenu
      key={`${keyPrefix}:${row.key}`}
      {...entryActions}
      row={row}
      isMain={row.key === mainBot?.key}
    >
      <MenuPressable
        accessibilityRole="button"
        accessibilityLabel={
          row.status === "needs-you"
            ? `${row.name}, needs you`
            : row.unread
              ? `${row.name}, unread`
              : row.name
        }
        className={ROW_CLASS_NAME}
        onPress={() => entryActions.onOpen(row)}
      >
        <MenuLeading>
          <BotAvatarSlot
            avatar={row.avatar}
            name={row.name}
            status={row.status}
            size={LEADING_SLOT}
          />
        </MenuLeading>
        <Text
          numberOfLines={1}
          className={cn(
            "shrink text-[17px] text-foreground",
            (row.unread || row.status === "needs-you") && "font-t3-bold",
          )}
        >
          {row.name}
        </Text>
        {row.status === "needs-you" || row.unread ? (
          <View
            className={cn(
              "size-2 rounded-full",
              row.status === "needs-you" ? "bg-warning-foreground" : "bg-primary",
            )}
          />
        ) : null}
      </MenuPressable>
    </BotEntryMenu>
  );

  return (
    <AnimatedGestureRoot style={[{ position: "absolute", top: 0, left: 0, right: 0 }, rootStyle]}>
      {Platform.OS === "ios" ? (
        <AnimatedBlurView
          animatedProps={blurProps}
          tint={themeAppearance === "dark" ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, dimStyle]}>
        <View style={{ flex: 1, backgroundColor: themeColorWithAlpha(screen, 0.96) }} />
        {/* A faint glow behind the panel that fades out before mid-screen. Plain View: Animated.View
            drops experimental_backgroundImage on Android. */}
        {Platform.OS === "ios" ? (
          <View
            style={{
              ...StyleSheet.absoluteFill,
              experimental_backgroundImage: `linear-gradient(to right, ${themeColorWithAlpha(foreground, 0.065)} 0%, ${themeColorWithAlpha(foreground, 0.035)} 25%, ${themeColorWithAlpha(foreground, 0.01)} 50%, ${themeColorWithAlpha(foreground, 0)} 65%)`,
            }}
          />
        ) : null}
      </Animated.View>
      <GestureDetector gesture={swipeToClose}>
        {/* Taps that reach this layer landed on empty space, inside the panel or beside it. */}
        <Pressable
          accessible={false}
          style={StyleSheet.absoluteFill}
          onPress={() => {
            if (!swiped.current) onClose();
          }}
        >
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            style={[
              {
                width: panelWidth,
                flex: 1,
                paddingLeft: insets.left + 8,
                paddingRight: 8,
              },
              panelStyle,
            ]}
          >
            {/* One scroll for the whole menu: sections, search, pins, and bots. */}
            <ScrollView
              className="flex-1"
              contentContainerStyle={{
                paddingTop: insets.top + 12,
                paddingBottom: insets.bottom + BAR_HEIGHT + 28,
              }}
              alwaysBounceVertical={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {call !== null ? (
                <MenuCallRow call={call} onOpen={() => run(openCallScreen)} />
              ) : null}
              <View accessibilityRole="menu" className="mb-6">
                <MenuRow icon="house" label="Home" onPress={() => run(() => openSection("feed"))} />
                {sections.map((section) => (
                  <MenuRow
                    key={section.key}
                    icon={section.icon}
                    label={section.label}
                    onPress={() => run(() => openSection(section.key))}
                  />
                ))}
              </View>
              {query !== null ? (
                <TextInput
                  autoFocus
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search bots and pins"
                  placeholderTextColorClassName="accent-placeholder"
                  returnKeyType="search"
                  className="mx-3 mb-6 rounded-full bg-foreground/10 px-4 py-2.5 text-[16px] text-foreground"
                />
              ) : null}
              {pins.length > 0 ? <SectionLabel>Pinned</SectionLabel> : null}
              {pins.map((pin) =>
                pin.kind === "bot" ? (
                  botRow(pin.row, "pin")
                ) : (
                  <MenuPressable
                    key={`artifact:${pin.item.environmentId}:${pin.item.artifact.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={pin.item.artifact.title}
                    className={ROW_CLASS_NAME}
                    onPress={() =>
                      run(() =>
                        navigation.dispatch(
                          StackActions.push("Artifact", {
                            environmentId: String(pin.item.environmentId),
                            projectId: String(pin.item.artifact.projectId),
                            artifactId: String(pin.item.artifact.id),
                          }),
                        ),
                      )
                    }
                  >
                    <MenuLeading>
                      <View style={{ width: THUMBNAIL_WIDTH }}>
                        <ArtifactThumbnail
                          environmentId={pin.item.environmentId}
                          thumbnails={pin.item.artifact.versions.at(-1)?.thumbnails}
                          iconSize={18}
                          className="rounded-md border border-border/60"
                        />
                      </View>
                    </MenuLeading>
                    <Text numberOfLines={1} className="shrink text-[17px] text-foreground">
                      {pin.item.artifact.title}
                    </Text>
                  </MenuPressable>
                ),
              )}
              {bots.length > 0 ? <SectionLabel spaced={pins.length > 0}>Bots</SectionLabel> : null}
              {bots.map((row) => botRow(row, "bot"))}
              {pins.length === 0 && bots.length === 0 ? (
                <Text className="py-2 text-[15px] text-foreground-muted">
                  {query === null ? "No bots yet." : "Nothing matches."}
                </Text>
              ) : null}
            </ScrollView>
          </Animated.View>
        </Pressable>
      </GestureDetector>
      {Platform.OS === "ios" ? (
        // Rows scrolled up fade out under the status bar instead of running into it.
        <Animated.View
          pointerEvents="none"
          style={[
            { position: "absolute", left: 0, right: 0, top: 0, height: insets.top + 28 },
            dimStyle,
          ]}
        >
          <View
            style={{
              flex: 1,
              experimental_backgroundImage: `linear-gradient(to bottom, ${themeColorWithAlpha(screen, 0.95)} 0%, ${themeColorWithAlpha(screen, 0.8)} 60%, ${themeColorWithAlpha(screen, 0)} 100%)`,
            }}
          />
        </Animated.View>
      ) : null}
      {Platform.OS === "ios" ? (
        <Animated.View
          pointerEvents="none"
          style={[
            { position: "absolute", left: 0, right: 0, bottom: 0, height: insets.bottom + 110 },
            fadeStyle,
          ]}
        >
          <View
            style={{
              flex: 1,
              experimental_backgroundImage: `linear-gradient(to bottom, ${themeColorWithAlpha(screen, 0)} 0%, ${themeColorWithAlpha(screen, 0.4)} 50%, ${themeColorWithAlpha(screen, 0.6)} 100%)`,
            }}
          />
        </Animated.View>
      ) : null}
      <Animated.View
        pointerEvents="box-none"
        className="absolute right-0 bottom-0 left-0 flex-row items-center justify-between"
        style={[
          {
            paddingLeft: insets.left + 20,
            paddingRight: insets.right + 20,
            paddingBottom: insets.bottom + 12,
          },
          barStyle,
        ]}
      >
        <GlassButton
          label="New bot"
          tinted
          shown={barShown}
          progress={progress}
          hidden={barHidden}
          className="flex-row items-center gap-2 px-5"
          onPress={() => run(addBot)}
        >
          <SymbolView
            name="square.and.pencil"
            size={18}
            tintColorClassName="accent-primary-foreground"
            type="monochrome"
          />
          <Text className="font-t3-semibold text-[17px] text-primary-foreground">New</Text>
        </GlassButton>
        <GlassButton
          label={query === null ? "Search" : "Close search"}
          shown={barShown}
          progress={progress}
          hidden={barHidden}
          className="items-center justify-center"
          style={{ width: BAR_HEIGHT }}
          onPress={() => setQuery(query === null ? "" : null)}
        >
          <SymbolView
            name={query === null ? "magnifyingglass" : "xmark"}
            size={20}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </GlassButton>
      </Animated.View>
    </AnimatedGestureRoot>
  );
}

function GlassButton(props: {
  readonly label: string;
  readonly tinted?: boolean;
  readonly shown: boolean;
  readonly progress: SharedValue<number>;
  readonly hidden: SharedValue<number>;
  readonly className: string;
  readonly style?: { readonly width: number };
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const { progress, hidden } = props;
  const contentStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, (progress.get() - BAR_APPEARS_AT) / 0.4)) * (1 - hidden.get()),
  }));
  const content = (
    <Animated.View
      className={cn("flex-1", props.className)}
      style={NATIVE_LIQUID_GLASS_SUPPORTED ? contentStyle : undefined}
    >
      {props.children}
    </Animated.View>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      className={NATIVE_LIQUID_GLASS_SUPPORTED ? undefined : "active:opacity-70"}
      onPress={props.onPress}
    >
      {NATIVE_LIQUID_GLASS_SUPPORTED ? (
        <MenuGlass
          isInteractive
          glassEffectStyle={{ style: props.shown ? "regular" : "none", animate: true }}
          colorScheme={themeAppearance === "dark" ? "dark" : "light"}
          tintColorClassName={props.tinted ? "accent-primary" : undefined}
          className="rounded-full"
          style={[{ height: BAR_HEIGHT }, props.style]}
        >
          {content}
        </MenuGlass>
      ) : (
        <Animated.View
          className={cn("rounded-full", props.tinted ? "bg-primary" : "bg-foreground/10")}
          style={[{ height: BAR_HEIGHT }, props.style, contentStyle]}
        >
          {content}
        </Animated.View>
      )}
    </Pressable>
  );
}

function MenuRow(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <MenuPressable
      accessibilityRole="menuitem"
      accessibilityLabel={props.label}
      className="min-h-14 gap-3 px-3"
      onPress={props.onPress}
    >
      <MenuLeading>
        <SymbolView
          name={props.icon}
          size={NAV_ICON_SIZE}
          tintColorClassName="accent-foreground"
          type="monochrome"
        />
      </MenuLeading>
      <Text className="font-t3-medium text-[22px] text-foreground">{props.label}</Text>
    </MenuPressable>
  );
}

/** The live call, first in the menu and on the same leading edge as every row below it. */
function MenuCallRow(props: { readonly call: ActiveBotCall; readonly onOpen: () => void }) {
  const { call } = props;
  const { session } = useBotCall();
  const { live, working, status } = useCallStatus(call);
  const { state } = call;
  return (
    <View className="mb-4 min-h-14 flex-row items-center gap-2 rounded-full bg-foreground/10 py-1.5 ps-3 pe-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Call with ${call.botName}, ${status}. Show call`}
        onPress={props.onOpen}
        className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
      >
        <MenuLeading>
          <BotAvatarSlot
            avatar={call.botAvatar}
            name={call.botName}
            status={working ? "working" : "idle"}
            size={LEADING_SLOT}
          />
        </MenuLeading>
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-[17px] text-foreground">
            {call.botName}
          </Text>
          {state.phase === "live" && !working ? (
            <CallEqualizer levels={callAudioLevel} color={callColor(call)} height={18} bars={18} />
          ) : (
            <Text
              accessibilityLiveRegion="polite"
              numberOfLines={1}
              className={cn(
                "text-[13px] tabular-nums",
                state.phase === "failed" ? "text-danger-foreground" : "text-foreground-muted",
              )}
            >
              {status}
            </Text>
          )}
        </View>
      </Pressable>
      {live ? (
        <>
          <CallButton
            compact
            label={state.muted ? "Unmute" : "Mute"}
            icon={state.muted ? "mic.slash.fill" : "mic.fill"}
            active={state.muted}
            onPress={() => session.setMuted(!state.muted)}
          />
          <CallButton
            compact
            label="End call"
            icon="phone.down.fill"
            tone="end"
            onPress={() => session.hangUp()}
          />
        </>
      ) : state.phase === "failed" ? (
        <CallButton
          compact
          label="Close"
          icon="xmark.circle.fill"
          onPress={() => session.dismiss()}
        />
      ) : null}
    </View>
  );
}

function MenuLeading(props: { readonly children: ReactNode }) {
  return (
    <View className="items-center justify-center" style={{ width: LEADING_SLOT }}>
      {props.children}
    </View>
  );
}

// The whole row width takes the tap, but the pressed highlight hugs the content.
function MenuPressable(props: {
  readonly accessibilityRole: "button" | "menuitem";
  readonly accessibilityLabel: string;
  readonly className: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={props.accessibilityRole}
      accessibilityLabel={props.accessibilityLabel}
      className="flex-row"
      onPress={props.onPress}
    >
      {({ pressed }) => (
        <View
          className={cn(
            "shrink flex-row items-center rounded-full",
            props.className,
            pressed && "bg-foreground/10",
          )}
        >
          {props.children}
        </View>
      )}
    </Pressable>
  );
}

function SectionLabel(props: { readonly children: string; readonly spaced?: boolean }) {
  return (
    <Text
      className={cn(
        "mb-1 px-3 font-t3-medium text-[15px] text-foreground-muted",
        props.spaced && "mt-5",
      )}
    >
      {props.children}
    </Text>
  );
}
