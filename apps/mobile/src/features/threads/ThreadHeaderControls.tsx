import type { ColorValue } from "react-native";

import { Toolbar } from "../../components/ui/Toolbar";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";

import {
  basename,
  getTerminalStatusLabel,
  type TerminalMenuSession,
} from "../terminal/terminalMenu";

type HeaderItem = Record<string, unknown>;
type HeaderItems = HeaderItem[];

export type ThreadHeaderControlsProps = {
  readonly environmentId: EnvironmentId | string;
  readonly threadId: ThreadId | string;
  readonly onOpenFilesInspector?: () => void;
  readonly auxiliaryPaneControl?: {
    readonly accessibilityLabel: string;
    readonly onPress: () => void;
  };
  readonly canOpenTerminal: boolean;
  readonly canOperateTerminal: boolean;
  readonly canOpenFiles: boolean;
  readonly terminalSessions: ReadonlyArray<TerminalMenuSession>;
  readonly showActionControls?: boolean;
  readonly showDirectFileControl?: boolean;
  readonly onOpenTerminal: (terminalId?: string | null) => void;
  readonly onOpenNewTerminal: () => void;
  /** Side chats started on web or desktop; each opens as a normal conversation. */
  readonly sideChats?: ReadonlyArray<ThreadHeaderSideChat>;
  /** Calls the bot heading this conversation, or returns to the call already on. */
  readonly call?: {
    readonly accessibilityLabel: string;
    readonly icon: "phone" | "phone.fill";
    readonly tintColor?: ColorValue;
    readonly onPress: () => void;
  };
};

export type ThreadHeaderSideChat = {
  readonly id: string;
  readonly title: string;
  readonly needs: "approval" | "input" | null;
  readonly onPress: () => void;
};

const SIDE_CHATS_ICON = "bubble.left.and.bubble.right";

function sideChatSubtitle(sideChat: ThreadHeaderSideChat) {
  return sideChat.needs === null ? undefined : `Needs ${sideChat.needs}`;
}

function sideChatMenuItems(sideChats: ReadonlyArray<ThreadHeaderSideChat>) {
  return sideChats.map((sideChat) => ({
    ...(sideChat.needs === null ? {} : { description: sideChatSubtitle(sideChat) }),
    label: sideChat.title,
    onPress: sideChat.onPress,
    type: "action" as const,
  }));
}

function callHeaderItem(call: NonNullable<ThreadHeaderControlsProps["call"]>): HeaderItem {
  return {
    accessibilityLabel: call.accessibilityLabel,
    icon: { name: call.icon, type: "sfSymbol" },
    identifier: "thread-right-call",
    onPress: call.onPress,
    sharesBackground: true,
    ...(call.tintColor === undefined ? {} : { tintColor: call.tintColor }),
    type: "button",
    variant: "plain",
  };
}

function useOpenFiles(props: ThreadHeaderControlsProps) {
  const navigation = useNavigation();
  return () => {
    if (props.onOpenFilesInspector) {
      props.onOpenFilesInspector();
      return;
    }
    navigation.navigate("ThreadFiles", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
    });
  };
}

function terminalSessionSubtitle(session: TerminalMenuSession) {
  return [
    getTerminalStatusLabel({
      status: session.status,
      hasRunningSubprocess: session.hasRunningSubprocess,
    }),
    basename(session.cwd),
  ]
    .filter(Boolean)
    .join(" · ");
}

function useThreadHeaderActionItems(props: ThreadHeaderControlsProps) {
  const openFiles = useOpenFiles(props);

  return {
    terminal: {
      accessibilityLabel: "Open terminal",
      disabled: !props.canOpenTerminal,
      icon: { name: "terminal", type: "sfSymbol" },
      identifier: "thread-right-terminal",
      label: "Terminal",
      menu: {
        items: [
          ...props.terminalSessions.map((session) => ({
            description: terminalSessionSubtitle(session),
            icon: { name: "terminal", type: "sfSymbol" as const },
            label: session.displayLabel,
            onPress: () => props.onOpenTerminal(session.terminalId),
            type: "action" as const,
          })),
          {
            description: "Start another shell for this thread",
            disabled: !props.canOperateTerminal,
            icon: { name: "plus", type: "sfSymbol" },
            label: "Open new terminal",
            onPress: props.onOpenNewTerminal,
            type: "action",
          },
        ],
        title: "Terminal",
      },
      sharesBackground: true,
      type: "menu",
      variant: "plain",
    },
    files: {
      accessibilityLabel: "Open files",
      disabled: !props.canOpenFiles,
      icon: { name: "folder", type: "sfSymbol" },
      identifier: "thread-right-files",
      label: "Files",
      onPress: openFiles,
      sharesBackground: true,
      type: "button",
      variant: "plain",
    },
  } satisfies Record<string, HeaderItem>;
}

/** One "…" menu for phones, where the conversation keeps the bar to itself. */
export function useThreadOverflowHeaderItems(
  props: ThreadHeaderControlsProps,
  options: { readonly separate?: boolean } = {},
): HeaderItems {
  const { files, terminal } = useThreadHeaderActionItems(props);
  const call = props.call === undefined ? [] : [callHeaderItem(props.call)];
  const sideChats = props.sideChats ?? [];
  return [
    ...call,
    // A fixed space, even an empty one, ends UIKit's shared glass group.
    ...(options.separate && call.length > 0 ? [{ type: "spacing", spacing: 0 }] : []),
    {
      accessibilityLabel: "More",
      icon: { name: "ellipsis", type: "sfSymbol" },
      identifier: "thread-right-more",
      menu: {
        items: [
          {
            disabled: files.disabled,
            icon: files.icon,
            label: files.label,
            onPress: files.onPress,
            type: "action",
          },
          ...(terminal.disabled
            ? []
            : [
                {
                  icon: terminal.icon,
                  items: terminal.menu.items,
                  title: "Terminal",
                  type: "submenu",
                },
              ]),
          ...(sideChats.length === 0
            ? []
            : [
                {
                  icon: { name: SIDE_CHATS_ICON, type: "sfSymbol" },
                  items: sideChatMenuItems(sideChats),
                  title: "Side chats",
                  type: "submenu",
                },
              ]),
        ],
      },
      sharesBackground: true,
      type: "menu",
      variant: "plain",
    },
  ];
}

export function useThreadCenterHeaderItems(props: ThreadHeaderControlsProps): HeaderItems {
  const actionItems = useThreadHeaderActionItems(props);
  const call = props.call === undefined ? [] : [callHeaderItem(props.call)];
  const sideChats = props.sideChats ?? [];
  const sideChatsItem =
    sideChats.length === 0
      ? []
      : [
          {
            accessibilityLabel: "Side chats",
            icon: { name: SIDE_CHATS_ICON, type: "sfSymbol" },
            identifier: "thread-right-side-chats",
            menu: { items: sideChatMenuItems(sideChats), title: "Side chats" },
            sharesBackground: true,
            type: "menu",
            variant: "plain",
          },
        ];
  return [...call, actionItems.files, actionItems.terminal, ...sideChatsItem];
}

export function ThreadHeaderControls(props: ThreadHeaderControlsProps) {
  const openFiles = useOpenFiles(props);

  const callButton = props.call ? (
    <Toolbar.Button
      accessibilityLabel={props.call.accessibilityLabel}
      icon={props.call.icon}
      onPress={props.call.onPress}
      separateBackground
      {...(props.call.tintColor === undefined ? {} : { tintColor: props.call.tintColor })}
    />
  ) : null;

  if (!(props.showActionControls ?? true)) return null;

  return (
    <Toolbar placement="right">
      {callButton}
      {props.auxiliaryPaneControl ? (
        <Toolbar.Button
          accessibilityLabel={props.auxiliaryPaneControl.accessibilityLabel}
          icon="sidebar.right"
          onPress={props.auxiliaryPaneControl.onPress}
          separateBackground
        />
      ) : null}
      <Toolbar.Menu
        accessibilityLabel="Open terminal"
        icon="terminal"
        disabled={!props.canOpenTerminal}
        separateBackground
      >
        {props.terminalSessions.map((session) => (
          <Toolbar.MenuAction
            key={session.terminalId}
            icon="terminal"
            onPress={() => props.onOpenTerminal(session.terminalId)}
            subtitle={terminalSessionSubtitle(session)}
          >
            <Toolbar.Label>{session.displayLabel}</Toolbar.Label>
          </Toolbar.MenuAction>
        ))}
        <Toolbar.MenuAction
          icon="plus"
          disabled={!props.canOperateTerminal}
          onPress={props.onOpenNewTerminal}
          subtitle="Start another shell for this thread"
        >
          <Toolbar.Label>Open new terminal</Toolbar.Label>
        </Toolbar.MenuAction>
      </Toolbar.Menu>
      {props.sideChats !== undefined && props.sideChats.length > 0 ? (
        <Toolbar.Menu accessibilityLabel="Side chats" icon={SIDE_CHATS_ICON} separateBackground>
          {props.sideChats.map((sideChat) => (
            <Toolbar.MenuAction
              key={sideChat.id}
              onPress={sideChat.onPress}
              subtitle={sideChatSubtitle(sideChat)}
            >
              <Toolbar.Label>{sideChat.title}</Toolbar.Label>
            </Toolbar.MenuAction>
          ))}
        </Toolbar.Menu>
      ) : null}
      {props.showDirectFileControl ? (
        <Toolbar.Button
          accessibilityLabel="Open files"
          disabled={!props.canOpenFiles}
          icon="folder"
          onPress={openFiles}
          separateBackground
        />
      ) : null}
    </Toolbar>
  );
}
