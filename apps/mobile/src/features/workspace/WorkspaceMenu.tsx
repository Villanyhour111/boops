import { splitPinnedBots, type BotRow } from "@t3tools/client-runtime/state/bot-list";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { BlurView } from "expo-blur";
import { GlassView } from "expo-glass-effect";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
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
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useKeyboardState, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";
import { withUniwind } from "uniwind";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { useAllArtifacts, type EnvironmentArtifact } from "../../state/artifacts";
import { ArtifactThumbnail } from "../artifacts/ArtifactThumbnail";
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
const MenuGlass = withUniwind(GlassView, {
  style: { fromClassName: "className" },
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

const MAX_BLUR = 60;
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

type Pin =
  | { readonly kind: "bot"; readonly pinnedAt: string; readonly row: BotRow }
  | { readonly kind: "artifact"; readonly pinnedAt: string; readonly item: EnvironmentArtifact };

/** The phone's navigation: home, the workspace sections, pinned bots and artifacts, then every bot. */
export function WorkspaceMenu(props: {
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}) {
  // Stays mounted through the closing slide, then unmounts so the pinned lists stop subscribing.
  const [mounted, setMounted] = useState(props.open);
  // While the finger drags it in from the edge, the gesture owns the slide instead of the timing.
  const [dragging, setDragging] = useState(false);
  if (props.open && !mounted) setMounted(true);
  const progress = useSharedValue(0);
  // Screens under the top one stay mounted; only the visible one may take the edge drag.
  const focused = useIsFocused();
  const window = useWindowDimensions();
  const panelWidth = Math.min(window.width * 0.82, 380);
  const width = useDerivedValue(() => panelWidth);
  const beginDrag = useEffectEvent(() => {
    setDragging(true);
    props.onOpen();
  });
  const endDrag = useEffectEvent((open: boolean) => {
    setDragging(false);
    if (!open) props.onClose();
  });
  const [edgeDrag] = useState(() =>
    Gesture.Pan()
      .activeOffsetX(8)
      .failOffsetY([-16, 16])
      .onStart(() => runOnJS(beginDrag)())
      .onUpdate((event) => {
        progress.set(Math.min(1, Math.max(0, event.translationX / width.get())));
      })
      // Finalize also runs when the drag is cancelled, so the menu never stays half open.
      .onFinalize((event) => {
        runOnJS(endDrag)(event.velocityX > 500 || (progress.get() > 0.4 && event.velocityX > -500));
      }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the native slide from the open prop and unmounts once the closing slide settles
  useEffect(() => {
    if (!mounted || dragging) return;
    progress.set(
      props.open
        ? withTiming(1, OPEN_TIMING)
        : withTiming(0, CLOSE_TIMING, (finished) => {
            if (finished) runOnJS(setMounted)(false);
          }),
    );
  }, [props.open, mounted, dragging, progress]);

  const content = mounted ? (
    <WorkspaceMenuContent progress={progress} panelWidth={panelWidth} onClose={props.onClose} />
  ) : null;

  return (
    <>
      {/* Stays mounted while open: unmounting it would cancel the drag that opened the menu. */}
      {focused || mounted ? (
        <GestureDetector gesture={edgeDrag}>
          <View
            accessible={false}
            style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: 18, zIndex: 20 }}
          />
        </GestureDetector>
      ) : null}
      {Platform.OS === "ios" ? (
        // A native modal would cancel the finger mid-drag; the overlay keeps the touch.
        mounted ? (
          <FullWindowOverlay unstable_accessibilityContainerViewIsModal>
            {content}
          </FullWindowOverlay>
        ) : null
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
  readonly panelWidth: number;
  readonly onClose: () => void;
}) {
  const { progress, panelWidth, onClose } = props;
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const screen = themeVariables["--color-screen"];
  const selectTab = useSelectWorkspaceTab();
  const selectDetail = useSelectWorkspaceDetail();
  const enabled = useEnabledNavigationTabs();
  const { addBot } = useAdaptiveWorkspaceLayout();
  const botNavigation = useBotNavigation();
  const setMainBot = useSetMainBot();
  const { rows } = useBotRows();
  const mainBot = useMainBot(rows);
  const { artifacts } = useAllArtifacts();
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
  // Liquid glass stops rendering under a fading ancestor, so the buttons only slide.
  const keyboard = useReanimatedKeyboardAnimation();
  const keyboardHeight = useKeyboardState((state) => state.height);
  const bottomInset = insets.bottom;
  const barStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: (progress.get() - 1) * width.get() },
      { translateY: Math.min(0, keyboard.height.get() + bottomInset) },
    ],
  }));
  const fadeStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: Math.min(0, keyboard.height.get() + bottomInset) }],
  }));
  const close = useEffectEvent(() => onClose());
  // Dragging the panel left follows the finger; a short or slow drag springs back open.
  const [swipeToClose] = useState(() =>
    Gesture.Pan()
      .activeOffsetX(-12)
      .failOffsetY([-14, 14])
      .onUpdate((event) => {
        progress.set(Math.min(1, Math.max(0, 1 + event.translationX / width.get())));
      })
      .onEnd((event) => {
        if (progress.get() < 0.65 || event.velocityX < -600) runOnJS(close)();
        else progress.set(withTiming(1, OPEN_TIMING));
      }),
  );

  const run = (action: () => void) => {
    onClose();
    action();
  };
  const openHome = () => {
    selectTab("threads");
    if (mainBot) selectDetail(botRowDetail(mainBot, uuidv4(), { menuRoot: true }));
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
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.name}
        className="max-w-full flex-row items-center gap-3 py-2 pr-4 active:opacity-60"
        onPress={() => entryActions.onOpen(row)}
      >
        <BotAvatarSlot avatar={row.avatar} name={row.name} status={row.status} size={36} />
        <Text
          numberOfLines={1}
          className={`shrink text-[17px] text-foreground ${row.unread ? "font-t3-bold" : ""}`}
        >
          {row.name}
        </Text>
      </Pressable>
    </BotEntryMenu>
  );

  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
      {Platform.OS === "ios" ? (
        <AnimatedBlurView
          animatedProps={blurProps}
          tint={themeAppearance === "dark" ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, dimStyle]}>
        {/* Plain View: Animated.View drops experimental_backgroundImage on Android. */}
        <View
          style={{
            flex: 1,
            ...(Platform.OS === "ios"
              ? {
                  experimental_backgroundImage: `linear-gradient(to bottom, ${themeColorWithAlpha(screen, 0.85)} 0%, ${themeColorWithAlpha(screen, 0.5)} 55%, ${themeColorWithAlpha(screen, 0.25)} 100%)`,
                }
              : { backgroundColor: themeColorWithAlpha(screen, 0.95) }),
          }}
        />
      </Animated.View>
      <GestureDetector gesture={swipeToClose}>
        {/* Taps that reach this layer landed on empty space, inside the panel or beside it. */}
        <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose}>
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            style={[
              {
                width: panelWidth,
                flex: 1,
                paddingTop: insets.top + 12,
                paddingLeft: insets.left + 20,
                paddingRight: 12,
              },
              panelStyle,
            ]}
          >
            <View accessibilityRole="menu" className="gap-1 self-start">
              {mainBot ? <MenuRow icon="house" label="Home" onPress={() => run(openHome)} /> : null}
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
                className="mt-6 mr-2 rounded-full bg-foreground/10 px-4 py-2.5 text-[16px] text-foreground"
              />
            ) : null}
            <ScrollView
              className="mt-6 flex-1"
              contentContainerStyle={{
                paddingBottom: Math.max(insets.bottom, keyboardHeight) + BAR_HEIGHT + 28,
                alignItems: "flex-start",
              }}
              alwaysBounceVertical={false}
              keyboardShouldPersistTaps="handled"
            >
              {pins.length > 0 ? <SectionLabel>Pinned</SectionLabel> : null}
              {pins.map((pin) =>
                pin.kind === "bot" ? (
                  botRow(pin.row, "pin")
                ) : (
                  <Pressable
                    key={`artifact:${pin.item.environmentId}:${pin.item.artifact.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={pin.item.artifact.title}
                    className="max-w-full flex-row items-center gap-3 py-2 pr-4 active:opacity-60"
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
                    <View className="w-9 items-center">
                      <ArtifactThumbnail
                        environmentId={pin.item.environmentId}
                        thumbnails={pin.item.artifact.versions.at(-1)?.thumbnails}
                        iconSize={16}
                        className="w-9 rounded-md border border-border/60"
                      />
                    </View>
                    <Text numberOfLines={1} className="shrink text-[17px] text-foreground">
                      {pin.item.artifact.title}
                    </Text>
                  </Pressable>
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
              experimental_backgroundImage: `linear-gradient(to bottom, ${themeColorWithAlpha(screen, 0)} 0%, ${themeColorWithAlpha(screen, 0.55)} 45%, ${themeColorWithAlpha(screen, 0.9)} 100%)`,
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
    </GestureHandlerRootView>
  );
}

function GlassButton(props: {
  readonly label: string;
  readonly tinted?: boolean;
  readonly className: string;
  readonly style?: { readonly width: number };
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const shape = cn("rounded-full", props.className);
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
          glassEffectStyle="regular"
          colorScheme={themeAppearance === "dark" ? "dark" : "light"}
          tintColorClassName={props.tinted ? "accent-primary" : undefined}
          className={shape}
          style={[{ height: BAR_HEIGHT }, props.style]}
        >
          {props.children}
        </MenuGlass>
      ) : (
        <View
          className={cn(shape, props.tinted ? "bg-primary" : "bg-foreground/10")}
          style={[{ height: BAR_HEIGHT }, props.style]}
        >
          {props.children}
        </View>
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
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={props.label}
      className="flex-row items-center gap-3.5 py-2.5 pr-4 active:opacity-60"
      onPress={props.onPress}
    >
      <SymbolView
        name={props.icon}
        size={22}
        tintColorClassName="accent-foreground"
        type="monochrome"
      />
      <Text className="font-t3-medium text-[22px] text-foreground">{props.label}</Text>
    </Pressable>
  );
}

function SectionLabel(props: { readonly children: string; readonly spaced?: boolean }) {
  return (
    <Text
      className={`mb-1 font-t3-medium text-[15px] text-foreground-muted ${props.spaced ? "mt-5" : ""}`}
    >
      {props.children}
    </Text>
  );
}
