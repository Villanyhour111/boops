import type { EnvironmentId } from "@t3tools/contracts";
import { ChevronDownIcon, ClockIcon, InboxIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useBotRows } from "~/hooks/useBotRows";
import { useNowMinute } from "~/hooks/useNowMinute";
import { usePrimarySettings } from "~/hooks/useSettings";
import { useHomeFeed, useHomeFeedCommands, useHomeFeedRefreshTimes } from "~/state/homeFeed";
import { formatRelativeTimeLabel, formatUpcomingTimestamp } from "~/timestampFormat";

import { useOpenBot } from "../bots/BotSidebar";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { HomeFeedCardView } from "./HomeFeedCard";
import { CHECK_IN_SCHEDULES, checkInScheduleOf } from "./homeFeed.logic";

/** Every bot's cards from every environment, newest and most important first. */
export function HomeFeed() {
  const feed = useHomeFeed();
  const commands = useHomeFeedCommands();
  const openBot = useOpenBot();
  const bots = new Map(useBotRows().map((row) => [row.key, row]));
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);

  const upcoming =
    feed.nextRefreshAt === null
      ? null
      : formatUpcomingTimestamp(feed.nextRefreshAt, timestampFormat, nowMs);
  const nextCheckIn =
    feed.nextRefreshAt === null || upcoming === null
      ? "Check-ins are off"
      : new Date(feed.nextRefreshAt).toDateString() === new Date(nowMs).toDateString()
        ? `Next check-in at ${upcoming}`
        : `Next check-in ${upcoming}`;
  const actions = { update: commands.update, hide: commands.hide, openBot };

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-5 pb-16 sm:px-6">
        <header className="flex flex-col gap-0.5 pb-2">
          <div className="flex items-center justify-between gap-3">
            <h1 className="min-w-0 truncate font-semibold text-2xl tracking-tight">Home</h1>
            <div className="flex shrink-0 items-center gap-1">
              <CheckInScheduleMenu environmentIds={feed.refreshableEnvironmentIds} />
              {feed.refreshableEnvironmentIds.length > 0 ? (
                <RefreshButton refresh={() => commands.refresh(feed.refreshableEnvironmentIds)} />
              ) : null}
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {nextCheckIn}
            {feed.lastRefreshAt !== null
              ? ` · checked ${formatRelativeTimeLabel(feed.lastRefreshAt, nowMs)}`
              : null}
          </p>
        </header>
        {feed.errors.map((error) => (
          <p key={error.label} className="text-muted-foreground text-sm">
            {error.label}: {error.message}
          </p>
        ))}
        {feed.entries.length === 0 ? (
          feed.loaded ? (
            <Empty size="compact">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <InboxIcon />
                </EmptyMedia>
                <EmptyTitle>Nothing new</EmptyTitle>
                <EmptyDescription>
                  Your bots post here when something needs you. {nextCheckIn}.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null
        ) : (
          feed.entries.map((entry) => (
            <HomeFeedCardView
              key={`${entry.environmentId}:${entry.card.id}`}
              entry={entry}
              bot={bots.get(`${entry.environmentId}:${entry.card.projectId}`) ?? null}
              actions={actions}
              timestampFormat={timestampFormat}
            />
          ))
        )}
      </div>
    </ScrollArea>
  );
}

function RefreshButton(props: { readonly refresh: () => Promise<number | null> }) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    const pinged = await props.refresh();
    setRefreshing(false);
    if (pinged === null) return;
    toastManager.add({
      type: "success",
      title:
        pinged === 0
          ? "Bots were asked moments ago"
          : `Asked ${pinged} ${pinged === 1 ? "bot" : "bots"} for updates`,
    });
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh"
            disabled={refreshing}
            onClick={() => void refresh()}
          />
        }
      >
        <RefreshCwIcon />
      </TooltipTrigger>
      <TooltipPopup>Ask bots for updates</TooltipPopup>
    </Tooltip>
  );
}

function CheckInScheduleMenu(props: { readonly environmentIds: ReadonlyArray<EnvironmentId> }) {
  const { times, setTimes, editable } = useHomeFeedRefreshTimes(props.environmentIds);
  const schedule = checkInScheduleOf(times);
  if (!editable || schedule === null) return null;
  const current = CHECK_IN_SCHEDULES.find((entry) => entry.id === schedule);
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost" size="sm" aria-label="Check-in schedule" />}>
        <ClockIcon />
        {current?.label ?? "Custom"}
        <ChevronDownIcon className="text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={schedule}
          onValueChange={(value) => {
            const next = CHECK_IN_SCHEDULES.find((entry) => entry.id === value);
            if (next && next.id !== schedule) void setTimes(next.times);
          }}
        >
          {CHECK_IN_SCHEDULES.map((entry) => (
            <MenuRadioItem key={entry.id} value={entry.id} closeOnClick>
              {entry.label}
              {entry.times.length > 0 ? (
                <span className="ms-2 text-muted-foreground">{entry.times.join(", ")}</span>
              ) : null}
            </MenuRadioItem>
          ))}
          {schedule === "custom" ? (
            <MenuRadioItem value="custom" disabled>
              Custom
            </MenuRadioItem>
          ) : null}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
