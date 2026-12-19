import { useMemo } from "react";
import { Platform } from "react-native";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenHeaderButton } from "../../components/ui/ScreenHeaderButton";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useThreadHeaderOptions } from "./useThreadHeaderOptions";
import { useWorkspaceBackNavigation } from "../workspace/useAndroidWorkspaceNavigation";
import {
  BOT_CONVERSATION_FLOATING_HEADER,
  BotConversationHeader,
  BotConversationTitle,
} from "../bots/BotConversationTitle";
import { useOtherBotsAttentionCount } from "../bots/useOtherBotsAttentionCount";
import { useHasMenuButton, useMenuRootHeaderOptions } from "../workspace/MenuRootHeader";

export function ThreadHeader(
  props: Parameters<typeof useThreadHeaderOptions>[0] & {
    readonly hasThreadCwd: boolean;
    readonly hasWorkspaceRoot: boolean;
    readonly fileInspectorSupported: boolean;
    readonly inspectorMode: ThreadInspectorMode | null;
    readonly onToggleInspector: () => void;
    readonly onOpenFilesInspector: () => void;
  },
) {
  const goBack = useWorkspaceBackNavigation("threads");
  const hasMenuButton = useHasMenuButton();
  const unreadElsewhere = useOtherBotsAttentionCount(
    {
      environmentId: String(props.controls.environmentId),
      threadId: String(props.controls.threadId),
    },
    // Android's app bar has no menu button to carry the count.
    Platform.OS === "ios" && hasMenuButton,
  );
  const menuRootOptions = useMenuRootHeaderOptions(unreadElsewhere);
  const menuRoot = menuRootOptions !== null;
  const { layout, panes, toggleAuxiliaryPane, composerKeyboardActive } =
    useAdaptiveWorkspaceLayout();
  const { onOpenTerminal, sideChats } = props.controls;
  const native = useThreadHeaderOptions(props);
  const androidHeaderActions = useMemo<ReadonlyArray<AppBarAction>>(() => {
    const actions: AppBarAction[] = [];
    if (props.onReturnToThread) {
      actions.push({
        accessibilityLabel: "Return to chat",
        icon: "chevron.left",
        onPress: props.onReturnToThread,
      });
    }
    if (props.hasThreadCwd) {
      const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
      actions.push({
        accessibilityLabel: filesVisible ? "Close files" : "Open files",
        selected: filesVisible,
        icon: "folder",
        overflowOnly: true,
        onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
      });
    }
    if (props.hasWorkspaceRoot && props.controls.canOpenTerminal) {
      actions.push({
        accessibilityLabel: "Open terminal",
        icon: "terminal",
        overflowOnly: true,
        onPress: () => onOpenTerminal(null),
      });
    }
    for (const sideChat of sideChats ?? []) {
      actions.push({
        accessibilityLabel: `Side chat: ${sideChat.title}`,
        icon: "bubble.left.and.bubble.right",
        overflowOnly: true,
        onPress: sideChat.onPress,
        ...(sideChat.needs === null ? {} : { subtitle: `Needs ${sideChat.needs}` }),
      });
    }
    return actions;
  }, [
    sideChats,
    props.inspectorMode,
    panes.auxiliaryPaneVisible,
    props.onOpenFilesInspector,
    onOpenTerminal,
    toggleAuxiliaryPane,
    props.onReturnToThread,
    props.hasThreadCwd,
    props.hasWorkspaceRoot,
    props.controls.canOpenTerminal,
  ]);

  return (
    <>
      <AppBar
        title={props.title}
        titleContent={props.bot ? <BotConversationTitle bot={props.bot} /> : undefined}
        subtitle={props.subtitle}
        options={menuRootOptions ? { ...native.options, ...menuRootOptions } : native.options}
        optionsVersion={[...native.optionsVersion, unreadElsewhere]}
        trailing={
          props.fileInspectorSupported && props.hasThreadCwd ? (
            <ScreenHeaderButton
              accessibilityLabel={
                props.inspectorMode !== null && panes.auxiliaryPaneVisible
                  ? "Hide inspector"
                  : "Show inspector"
              }
              icon="sidebar.right"
              selected={props.inspectorMode !== null && panes.auxiliaryPaneVisible}
              onPress={props.onToggleInspector}
            />
          ) : null
        }
        onBack={layout.usesSplitView || menuRoot ? undefined : goBack}
        actions={androidHeaderActions}
        hideBottomBorder
        compact={composerKeyboardActive}
      />
      {native.fallback}
      {BOT_CONVERSATION_FLOATING_HEADER && props.bot ? (
        <BotConversationHeader bot={props.bot} />
      ) : null}
    </>
  );
}
