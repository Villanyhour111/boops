import {
  botAttention,
  botConversationHeading,
  deriveBotConversations,
  type BotConversationTab,
} from "@t3tools/client-runtime/state/bot-list";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { ThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useChatThreadIds } from "../../state/chatChannels";
import { useQuietThreadShells } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import { BOT_ATTENTION_DOT } from "./BotStatusLabel";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const MAIN_TAB_LABEL = "Chat";

const TAB_CLASS_NAME =
  "flex h-6 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * The bot's name, then its conversations as tabs once it has more than its main one or a new one
 * is being written. The header renders the active tab, so it keeps its title menu. Without the
 * name, which the details card shows instead, a lone conversation shows no tab and the main one reads "Chat".
 */
export function BotConversationTabs(props: {
  readonly project: EnvironmentProject;
  readonly activeThreadId: ThreadId;
  readonly showName?: boolean;
  /** A new conversation being written, not yet on the server. */
  readonly drafting: boolean;
  /** Renders the active tab; without a label it shows the thread's title. */
  readonly renderActiveTab: (label?: ReactNode) => ReactNode;
  readonly onNewConversation: () => void;
}) {
  const showName = props.showName ?? true;
  const threads = useQuietThreadShells();
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById);
  const chatThreadIds = useChatThreadIds(props.project.environmentId);
  const tabs = deriveBotConversations({
    project: props.project,
    threads,
    localLastVisitedAt,
    chatThreadIds,
    openThreadId: props.activeThreadId,
  });
  const heading = botConversationHeading({
    project: props.project,
    conversation: tabs.find((tab) => tab.threadId === props.activeThreadId) ?? null,
    drafting: props.drafting,
  });
  if (showName && tabs.length + (props.drafting ? 1 : 0) < 2) {
    return props.renderActiveTab(
      <>
        <WorkspaceBreadcrumbText>{heading.name}</WorkspaceBreadcrumbText>
        {heading.detail === null ? null : (
          <WorkspaceBreadcrumbText className="font-normal text-muted-foreground">
            {heading.detail}
          </WorkspaceBreadcrumbText>
        )}
      </>,
    );
  }
  const newConversationButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={`New conversation with ${props.project.title}`}
            onClick={props.onNewConversation}
            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <PlusIcon aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="bottom">New conversation</TooltipPopup>
    </Tooltip>
  );
  // A lone "Chat" tab says nothing the details card does not.
  if (!showName && tabs.length + (props.drafting ? 1 : 0) < 2) return newConversationButton;
  const activeIsMain = tabs.some((tab) => tab.threadId === props.activeThreadId && tab.main);
  const activeTab = props.renderActiveTab(
    !showName && activeIsMain ? (
      <WorkspaceBreadcrumbText>{MAIN_TAB_LABEL}</WorkspaceBreadcrumbText>
    ) : undefined,
  );
  return (
    <>
      {showName ? <span className="me-2 max-w-40 shrink-0 truncate">{heading.name}</span> : null}
      <ScrollArea radius="none" hideScrollbars scrollFade className="min-w-0 flex-1">
        <nav
          aria-label={`${props.project.title} conversations`}
          className="flex h-full w-max min-w-full items-center gap-1"
        >
          {tabs.map((tab) =>
            tab.threadId === props.activeThreadId ? (
              <ActiveTab key={tab.threadId}>{activeTab}</ActiveTab>
            ) : (
              <ConversationTab
                key={tab.threadId}
                tab={tab}
                title={!showName && tab.main ? MAIN_TAB_LABEL : tab.title}
              />
            ),
          )}
          {props.drafting ? <ActiveTab>{activeTab}</ActiveTab> : null}
          {newConversationButton}
        </nav>
      </ScrollArea>
    </>
  );
}

function ActiveTab(props: { readonly children: ReactNode }) {
  return (
    <div aria-current="page" className={cn(TAB_CLASS_NAME, "bg-accent text-foreground")}>
      {props.children}
    </div>
  );
}

function ConversationTab(props: { readonly tab: BotConversationTab; readonly title: string }) {
  const { tab } = props;
  const attention = botAttention(tab);
  const marker = attention === null ? null : BOT_ATTENTION_DOT[attention];
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId: tab.environmentId, threadId: tab.threadId }}
      className={cn(
        TAB_CLASS_NAME,
        "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        tab.unread && "font-medium text-foreground",
      )}
    >
      <span className="min-w-0 truncate">{props.title}</span>
      {marker === null ? null : (
        <span
          role="img"
          aria-label={marker.label}
          className={cn("size-1.5 shrink-0 rounded-full", marker.className)}
        />
      )}
    </Link>
  );
}
