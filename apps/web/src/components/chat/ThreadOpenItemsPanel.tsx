import { botOpenItems, type BotOpenItem } from "@t3tools/client-runtime/bot-details";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { HomeFeedCardContent } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  BellIcon,
  CalendarIcon,
  LightbulbIcon,
  ListChecksIcon,
  MessageCircleQuestionIcon,
  type LucideIcon,
} from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useHomeFeed, useHomeFeedCommands, type HomeFeedEntry } from "../../state/homeFeed";
import { timeUntilLabel } from "../homeFeed/homeFeed.logic";
import { homeFeedCardAnchor, useChecklistTicks } from "../homeFeed/useChecklistTicks";
import { Checkbox } from "../ui/checkbox";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "./threadDetailsPanelStyles";

const ICON: Partial<Record<HomeFeedCardContent["type"], LucideIcon>> = {
  checklist: ListChecksIcon,
  reminder: BellIcon,
  event: CalendarIcon,
  question: MessageCircleQuestionIcon,
  suggestion: LightbulbIcon,
};

function itemMeta(item: BotOpenItem<HomeFeedEntry>, nowMs: number) {
  const { content } = item.entry.card;
  if (item.remaining !== null) return `${item.remaining} left`;
  if (item.dueAt !== null) {
    return timeUntilLabel(item.dueAt, nowMs) ?? (content.type === "event" ? "Now" : "Overdue");
  }
  return content.type === "question" ? "Needs your answer" : "Waiting on you";
}

/** The bot's home feed cards that still wait on the user; each opens its card on Home. */
export function ThreadOpenItemsPanel(props: { readonly project: EnvironmentProject }) {
  const feed = useHomeFeed();
  const items = botOpenItems(feed.entries, {
    environmentId: props.project.environmentId,
    projectId: props.project.id,
  });
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const navigate = useNavigate();
  const commands = useHomeFeedCommands();

  if (items.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-open-items-heading"
      title="Open items"
      data-thread-open-items-panel
    >
      <ul className="m-0 flex max-h-[18rem] list-none flex-col gap-0.5 overflow-y-auto p-0">
        {items.map((item) => {
          const { card } = item.entry;
          const Icon = ICON[card.content.type] ?? BellIcon;
          const overdue =
            item.dueAt !== null &&
            card.content.type === "reminder" &&
            Date.parse(item.dueAt) <= nowMs;
          return (
            <li key={`${item.entry.environmentId}:${card.id}`}>
              <ThreadDetailsControl
                size="xs"
                variant="ghost"
                part="row"
                multiline
                onClick={() => void navigate({ to: "/", hash: homeFeedCardAnchor(item.entry) })}
              >
                <Icon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn("truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                    {card.content.title}
                  </span>
                  <span
                    className={cn(
                      "truncate text-2xs font-normal",
                      overdue || card.priority === "high"
                        ? "text-warning-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {itemMeta(item, nowMs)}
                  </span>
                </span>
              </ThreadDetailsControl>
              {card.content.type === "checklist" ? (
                <ChecklistItems
                  entry={item.entry}
                  items={card.content.items}
                  update={commands.update}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </ThreadDetailsSection>
  );
}

function ChecklistItems(props: {
  readonly entry: HomeFeedEntry;
  readonly items: ReadonlyArray<string>;
  readonly update: ReturnType<typeof useHomeFeedCommands>["update"];
}) {
  const { checked, toggle } = useChecklistTicks(props.entry, props.items.length, props.update);
  return (
    <ul className="m-0 list-none p-0 ps-7">
      {props.items.map((item, index) => (
        <li key={item}>
          <label
            className={cn(
              "flex items-start gap-2 rounded-md px-1.5 py-1 text-xs text-foreground/80",
              props.entry.canAct && "cursor-pointer hover:bg-accent/50",
            )}
          >
            <Checkbox
              className="mt-px"
              checked={checked.has(index)}
              disabled={!props.entry.canAct}
              onCheckedChange={(on) => toggle(index, on)}
            />
            <span
              className={cn("min-w-0", checked.has(index) && "text-muted-foreground line-through")}
            >
              {item}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
