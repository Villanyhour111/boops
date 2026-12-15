import { botAttention, type BotRow } from "@t3tools/client-runtime/state/bot-list";
import type { EnvironmentId, EnvironmentMachineKind } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { HistoryIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

import { cn } from "~/lib/utils";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { RelativeTime } from "../RelativeTime";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { BotAvatar } from "./BotAvatar";
import { BOT_ATTENTION_DOT, BotStatusLabel } from "./BotStatusLabel";
import { type SidebarEntryDnd, sidebarEntryDndClassName } from "./sidebarDnd";

export interface BotListProps {
  /** Shown as avatars above the list, in this order. */
  readonly pinnedRows: ReadonlyArray<BotRow>;
  readonly rows: ReadonlyArray<BotRow>;
  readonly activeKey: string | null;
  /** Badges only tell bots apart when they run on more than one machine. */
  readonly showMachineBadges: boolean;
  readonly machineKindById: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly jumpLabelByKey?: ReadonlyMap<string, string>;
  /** Runs after a row or its activity link navigates, such as closing the mobile sheet. */
  readonly onNavigate?: () => void;
  /** Opens a bot that has no conversation yet. */
  readonly onStartConversation: (row: BotRow) => void;
  readonly onContextMenu?: (row: BotRow, event: MouseEvent) => void;
}

// Selected rows and tiles share one raised look that hover never matches.
const ENTRY_CLASS =
  "cursor-pointer rounded-xl outline-hidden hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[active=true]:bg-sidebar-row-active data-[active=true]:shadow-xs data-[active=true]:hover:bg-sidebar-row-active";

const ROW_CLASS = cn(ENTRY_CLASS, "flex w-full items-center gap-3 px-2 py-2 text-left");

const TILE_CLASS = cn(ENTRY_CLASS, "flex size-full flex-col items-center px-1 pt-2 pb-1.5");

export function BotList(props: BotListProps) {
  return (
    <div className="flex flex-col gap-3">
      {props.pinnedRows.length > 0 ? (
        <ul
          aria-label="Pinned bots"
          className={cn("flex flex-wrap", props.pinnedRows.length < 3 && "justify-center")}
        >
          {props.pinnedRows.map((row) => (
            <PinnedBotTile
              key={row.key}
              row={row}
              isActive={props.activeKey === row.key}
              jumpLabel={props.jumpLabelByKey?.get(row.key) ?? null}
              onNavigate={props.onNavigate}
              onStartConversation={props.onStartConversation}
              onContextMenu={props.onContextMenu}
            />
          ))}
        </ul>
      ) : null}
      {props.rows.length > 0 ? (
        <ul aria-label="Bots" className="flex flex-col gap-px">
          {props.rows.map((row) => (
            <BotListRow
              key={row.key}
              row={row}
              isActive={props.activeKey === row.key}
              showMachineBadge={props.showMachineBadges}
              machineKind={props.machineKindById.get(row.environmentId) ?? "server"}
              jumpLabel={props.jumpLabelByKey?.get(row.key) ?? null}
              onNavigate={props.onNavigate}
              onStartConversation={props.onStartConversation}
              onContextMenu={props.onContextMenu}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function botRowLabel(row: BotRow): string {
  const status =
    row.status === "needs-you" ? "needs you" : row.status === "working" ? "working" : null;
  const madeBy = row.madeBy === null ? null : `made by ${row.madeBy}`;
  return [row.name, madeBy, status, row.unread ? "unread" : null, row.lastMessagePreview]
    .filter((part) => part !== null)
    .join(", ");
}

export interface BotEntryProps {
  readonly row: BotRow;
  readonly isActive: boolean;
  readonly jumpLabel: string | null;
  readonly onNavigate: (() => void) | undefined;
  readonly onStartConversation: (row: BotRow) => void;
  readonly onContextMenu: ((row: BotRow, event: MouseEvent) => void) | undefined;
}

/** Opens the bot's conversation, or starts one when it has none yet. */
function BotEntryTarget(props: BotEntryProps & { className: string; children: ReactNode }) {
  const { row } = props;
  const onContextMenu = props.onContextMenu
    ? (event: MouseEvent) => props.onContextMenu?.(row, event)
    : undefined;
  return row.mainThreadId === null ? (
    <button
      type="button"
      className={props.className}
      aria-label={botRowLabel(row)}
      data-active={props.isActive}
      onClick={() => props.onStartConversation(row)}
      onContextMenu={onContextMenu}
    >
      {props.children}
    </button>
  ) : (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId: row.environmentId, threadId: row.mainThreadId }}
      className={props.className}
      aria-label={botRowLabel(row)}
      data-active={props.isActive}
      aria-current={props.isActive ? "page" : undefined}
      onClick={props.onNavigate}
      onContextMenu={onContextMenu}
    >
      {props.children}
    </Link>
  );
}

function rowAvatarProps(row: BotRow) {
  return row.status === "hatching"
    ? ({ status: "idle", hatchStage: "egg" } as const)
    : ({ status: row.status } as const);
}

function PinnedBotTile(props: BotEntryProps) {
  const { row } = props;
  const attention = botAttention(row);
  return (
    <li className="w-1/3 list-none">
      <BotEntryTarget {...props} className={TILE_CLASS}>
        <span className="relative">
          <BotAvatar avatar={row.avatar} name={row.name} size={48} {...rowAvatarProps(row)} />
          {attention === null ? null : (
            <span
              aria-hidden
              data-attention={attention}
              className={cn(
                "absolute top-0 right-0 size-2.5 rounded-full ring-2 ring-sidebar",
                BOT_ATTENTION_DOT[attention].className,
              )}
            />
          )}
        </span>
        <span
          className={cn(
            "-mt-1 line-clamp-2 w-full text-center text-xs leading-tight wrap-break-word text-sidebar-foreground",
            attention === null ? "font-medium" : "font-semibold",
          )}
        >
          {props.jumpLabel ?? row.name}
        </span>
      </BotEntryTarget>
    </li>
  );
}

export function BotListRow(
  props: BotEntryProps & {
    readonly showMachineBadge: boolean;
    readonly machineKind: EnvironmentMachineKind;
    readonly dnd?: SidebarEntryDnd;
  },
) {
  const { row } = props;
  const attention = botAttention(row);
  return (
    <li
      ref={props.dnd?.setNodeRef}
      {...props.dnd?.listeners}
      className={cn("group/bot relative list-none", sidebarEntryDndClassName(props.dnd))}
    >
      <BotEntryTarget {...props} className={ROW_CLASS}>
        <BotAvatar avatar={row.avatar} name={row.name} size={44} {...rowAvatarProps(row)} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-sm text-sidebar-foreground",
                attention === null ? "font-medium" : "font-semibold",
              )}
            >
              {row.name}
            </span>
            {props.showMachineBadge ? (
              <MachineBadge label={row.machineLabel} kind={props.machineKind} />
            ) : null}
            <span className="shrink-0 text-2xs text-sidebar-muted-foreground tabular-nums">
              {props.jumpLabel ?? <RelativeTime timestamp={row.lastActivityAt} />}
            </span>
            {attention === null ? null : (
              <span
                aria-hidden
                data-attention={attention}
                className={cn(
                  "size-2 shrink-0 self-center rounded-full",
                  BOT_ATTENTION_DOT[attention].className,
                )}
              />
            )}
          </span>
          <span
            className={cn(
              "flex min-w-0 items-baseline gap-1.5 text-sm text-sidebar-muted-foreground",
              attention !== null && "text-sidebar-foreground",
              row.activityThreadCount > 0 &&
                "group-hover/bot:pr-6 group-focus-within/bot:pr-6 pointer-coarse:pr-6",
            )}
          >
            {row.status === "needs-you" ? <BotStatusLabel status={row.status} /> : null}
            <span className="min-w-0 truncate">
              {row.lastMessagePreview === null
                ? "No messages yet"
                : row.lastMessageFromUser
                  ? `You: ${row.lastMessagePreview}`
                  : row.lastMessagePreview}
            </span>
          </span>
        </span>
      </BotEntryTarget>
      {row.activityThreadCount > 0 ? (
        <BotActivityLink row={row} onNavigate={props.onNavigate} />
      ) : null}
    </li>
  );
}

function BotActivityLink(props: {
  readonly row: BotRow;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const label = `${props.row.name} activity (${props.row.activityThreadCount})`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/bots/$environmentId/$projectId/activity"
            params={{ environmentId: props.row.environmentId, projectId: props.row.projectId }}
            aria-label={label}
            onClick={props.onNavigate}
            className="absolute right-2 bottom-2.5 inline-flex size-5 items-center justify-center rounded-md text-sidebar-muted-foreground opacity-0 hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-hidden group-hover/bot:opacity-100 group-focus-within/bot:opacity-100 pointer-coarse:opacity-100"
          />
        }
      >
        <HistoryIcon aria-hidden className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">Activity ({props.row.activityThreadCount})</TooltipPopup>
    </Tooltip>
  );
}

function MachineBadge(props: {
  readonly label: string | null;
  readonly kind: EnvironmentMachineKind;
}): ReactNode {
  const label = props.label ?? "Unknown machine";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={`On ${label}`}
            className="inline-flex shrink-0 items-center self-center text-sidebar-muted-foreground/70"
          />
        }
      >
        <EnvironmentMachineIcon aria-hidden kind={props.kind} className="size-3" />
      </TooltipTrigger>
      <TooltipPopup side="top">On {label}</TooltipPopup>
    </Tooltip>
  );
}
