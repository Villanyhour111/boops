import { useWorkspaceSidebarHeaderItem } from "../layout/useWorkspaceSidebarHeaderItem";
import {
  BOT_CONVERSATION_FLOATING_HEADER,
  BotConversationHeaderHitTarget,
  BotConversationTitle,
  type ConversationHeaderBot,
} from "../bots/BotConversationTitle";
import { StackActions, useNavigation } from "@react-navigation/native";
import { threadHeaderAppearance } from "./thread-header-appearance";
import { isDuoDevice } from "../../lib/device-type";
import type { AppNativeStackNavigationOptions } from "../../native/StackHeader";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { withNativeGlassHeaderItem } from "../layout/native-glass-header-items";
import { useBotCallHeaderAction } from "../bot-call/useBotCallHeaderAction";
import {
  ThreadHeaderControls,
  useThreadCenterHeaderItems,
  useThreadOverflowHeaderItems,
  type ThreadHeaderControlsProps,
} from "./ThreadHeaderControls";

type NativeHeaderItems = ReadonlyArray<Record<string, unknown>>;

export function useThreadHeaderOptions(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly headerColor: string;
  readonly usesNativeHeaderGlass: boolean;
  readonly controls: ThreadHeaderControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  /** A bot's conversation is headed by the bot. */
  readonly bot?: ConversationHeaderBot | null;
}) {
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const usesDuoHeader = usesNativeWorkspaceColumns && isDuoDevice(deviceType);
  const navigation = useNavigation();
  const { layout, addBot } = useAdaptiveWorkspaceLayout();
  const sidebarHeaderItem = useWorkspaceSidebarHeaderItem();
  const call = useBotCallHeaderAction(props.bot ?? null);
  const controls: ThreadHeaderControlsProps =
    call === null ? props.controls : { ...props.controls, call };
  const threadCenterHeaderItems = useThreadCenterHeaderItems(controls);
  const bot = props.bot;
  const floatingBotHeader = BOT_CONVERSATION_FLOATING_HEADER && Boolean(bot);
  const compactRightHeaderItems = useThreadOverflowHeaderItems(controls);
  const splitLeftHeaderItems: NativeHeaderItems = [
    ...(!usesDuoHeader
      ? [
          {
            spacing: 18,
            type: "spacing" as const,
          },
        ]
      : []),
    ...(props.onReturnToThread
      ? [
          withNativeGlassHeaderItem({
            accessibilityLabel: "Return to chat",
            icon: { name: "chevron.left", type: "sfSymbol" as const },
            identifier: "thread-left-return",
            onPress: props.onReturnToThread,
            type: "button" as const,
          }),
        ]
      : []),
    ...(sidebarHeaderItem ? [sidebarHeaderItem] : []),
    ...(!usesDuoHeader && !props.draft
      ? [
          withNativeGlassHeaderItem({
            accessibilityLabel: "Add bot",
            icon: { name: "plus", type: "sfSymbol" as const },
            identifier: "thread-left-add-bot",
            label: "Add bot",
            onPress: addBot,
            type: "button" as const,
          }),
        ]
      : []),
  ];
  const canGoBack = navigation.canGoBack();
  const compactHomeHeaderItems: NativeHeaderItems = [
    withNativeGlassHeaderItem({
      accessibilityLabel: "Go to threads list",
      icon: { name: "list.bullet", type: "sfSymbol" as const },
      identifier: "thread-left-home",
      onPress: () => navigation.dispatch(StackActions.replace("Home")),
      type: "button" as const,
    }),
  ];

  const options: AppNativeStackNavigationOptions = {
    ...threadHeaderAppearance(props.usesNativeHeaderGlass),
    // The floating header names the bot; the bar's own title stays empty.
    headerTitle: bot
      ? floatingBotHeader
        ? () => <BotConversationHeaderHitTarget bot={bot} />
        : () => <BotConversationTitle bot={bot} />
      : props.title,
    // Centres the title slot under the floating avatar; the editor style leads with it.
    ...(floatingBotHeader
      ? {
          unstable_navigationItemStyle: "navigator" as const,
          // The blur reaches down past the name pill; automatic picks UIKit's hard edge for it,
          // which reads as a bar. Soft fades out like Messages.
          scrollEdgeEffects: {
            top: "soft" as const,
            bottom: "hidden" as const,
            left: "hidden" as const,
            right: "hidden" as const,
          },
        }
      : {}),
    title: props.title,
    headerBackVisible: !layout.usesSplitView,
    unstable_headerLeftItems: layout.usesSplitView
      ? () => splitLeftHeaderItems
      : canGoBack
        ? undefined
        : () => compactHomeHeaderItems,
    // The workspace navigator adds compose to the Duo detail column's bar.
    unstable_headerRightItems: () =>
      usesDuoHeader || layout.usesSplitView ? threadCenterHeaderItems : compactRightHeaderItems,
    unstable_headerToolbarItems: () => [],
    unstable_headerSubtitle: props.usesNativeHeaderGlass && !bot ? props.subtitle : undefined,
    contentStyle: undefined,
  };
  const { environmentId, threadId } = controls;
  return {
    options,
    // Factories re-read only on version changes; include displayed items and hidden callback state.
    optionsVersion: [
      splitLeftHeaderItems,
      threadCenterHeaderItems,
      compactRightHeaderItems,
      usesDuoHeader,
      environmentId,
      threadId,
      bot?.name,
      bot?.avatar,
      bot?.threadId,
      call?.icon,
    ],
    fallback:
      !layout.usesSplitView && !props.usesNativeHeaderGlass ? (
        <ThreadHeaderControls {...controls} showActionControls />
      ) : null,
  };
}
