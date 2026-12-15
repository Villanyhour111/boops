import { botOpenItems, type BotOpenItem } from "@t3tools/client-runtime/bot-details";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { HomeFeedCardContent } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  AlarmClockIcon,
  BellIcon,
  CalendarIcon,
  CheckIcon,
  LightbulbIcon,
  ListChecksIcon,
  MessageCircleQuestionIcon,
  type LucideIcon,
} from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useHomeFeed, useHomeFeedCommands, type HomeFeedEntry } from "../../state/homeFeed";
import { questionChoices, suggestionLabels, timeUntilLabel } from "../homeFeed/homeFeed.logic";
import {
  markDone,
  SnoozeItems,
  useRespond,
  type HomeFeedUpdateActions,
} from "../homeFeed/homeFeedActions";
import { homeFeedCardAnchor, useChecklistTicks } from "../homeFeed/useChecklistTicks";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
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

/** The bot's home feed cards that still wait on the user, actionable in place; titles open Home. */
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
          const completable =
            item.entry.canAct &&
            (card.content.type === "reminder" || card.content.type === "event");
          return (
            <li key={`${item.entry.environmentId}:${card.id}`} className="group relative">
              <ThreadDetailsControl
                size="xs"
                variant="ghost"
                part="row"
                multiline
                onClick={() => void navigate({ to: "/", hash: homeFeedCardAnchor(item.entry) })}
              >
                <Icon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                {/* The end padding keeps text clear of the row actions. */}
                <span
                  className={cn(
                    "flex min-w-0 flex-1 flex-col",
                    completable && (card.content.type === "reminder" ? "pe-12" : "pe-6"),
                  )}
                >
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
              {completable ? (
                <CompleteActions
                  entry={item.entry}
                  hide={commands.hide}
                  snoozable={card.content.type === "reminder"}
                />
              ) : null}
              {card.content.type === "checklist" ? (
                <ChecklistItems
                  entry={item.entry}
                  items={card.content.items}
                  update={commands.update}
                />
              ) : null}
              {item.entry.canAct && card.content.type === "question" ? (
                <QuestionOptions
                  entry={item.entry}
                  options={questionChoices(card.content).options}
                  update={commands.update}
                />
              ) : null}
              {item.entry.canAct && card.content.type === "suggestion" ? (
                <SuggestionChoices
                  entry={item.entry}
                  labels={suggestionLabels(card.content)}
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

/** Done, and Snooze for reminders; revealed on hover or focus, always on touch. */
function CompleteActions(props: {
  readonly entry: HomeFeedEntry;
  readonly hide: HomeFeedUpdateActions["hide"];
  readonly snoozable: boolean;
}) {
  const doneLabel = props.snoozable ? "Done" : "Got it";
  return (
    <div className="pointer-events-none absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
      {props.snoozable ? (
        <Menu>
          <Tooltip>
            <TooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <ThreadDetailsControl
                      size="icon-xs"
                      variant="ghost"
                      part="icon"
                      aria-label="Snooze"
                    />
                  }
                />
              }
            >
              <AlarmClockIcon aria-hidden className="size-3.5" />
            </TooltipTrigger>
            <TooltipPopup side="top">Snooze</TooltipPopup>
          </Tooltip>
          <MenuPopup align="end">
            <SnoozeItems entry={props.entry} hide={props.hide} />
          </MenuPopup>
        </Menu>
      ) : null}
      <Tooltip>
        <TooltipTrigger
          render={
            <ThreadDetailsControl
              size="icon-xs"
              variant="ghost"
              part="icon"
              aria-label={doneLabel}
              onClick={() => void markDone(props.entry, props.hide)}
            />
          }
        >
          <CheckIcon aria-hidden className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup side="top">{doneLabel}</TooltipPopup>
      </Tooltip>
    </div>
  );
}

function QuestionOptions(props: {
  readonly entry: HomeFeedEntry;
  readonly options: ReadonlyArray<string>;
  readonly update: HomeFeedUpdateActions["update"];
}) {
  const { sending, respond } = useRespond(props.entry, props.update);
  if (props.options.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 ps-7 pe-1 pt-0.5 pb-1.5">
      {props.options.map((option) => (
        <Button
          key={option}
          variant="secondary"
          size="sm-multiline"
          disabled={sending}
          onClick={() => void respond({ type: "answer", text: option })}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}

function SuggestionChoices(props: {
  readonly entry: HomeFeedEntry;
  readonly labels: ReturnType<typeof suggestionLabels>;
  readonly update: HomeFeedUpdateActions["update"];
}) {
  const { sending, respond } = useRespond(props.entry, props.update);
  return (
    <div className="flex flex-wrap gap-1.5 ps-7 pe-1 pt-0.5 pb-1.5">
      <Button
        size="sm-multiline"
        disabled={sending}
        onClick={() => void respond({ type: "decision", accepted: true })}
      >
        {props.labels.accept}
      </Button>
      <Button
        variant="secondary"
        size="sm-multiline"
        disabled={sending}
        onClick={() => void respond({ type: "decision", accepted: false })}
      >
        {props.labels.decline}
      </Button>
    </div>
  );
}

function ChecklistItems(props: {
  readonly entry: HomeFeedEntry;
  readonly items: ReadonlyArray<string>;
  readonly update: HomeFeedUpdateActions["update"];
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
