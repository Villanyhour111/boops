import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import { SNOOZE_CHOICES, snoozeUntil } from "@t3tools/client-runtime/state/homeFeed";
import type {
  HomeFeedCardContent,
  HomeFeedChange,
  HomeFeedResponse,
  HomeFeedTone,
} from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import {
  ArrowDownRightIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  BellIcon,
  CheckIcon,
  CircleCheckIcon,
  EllipsisIcon,
  InfoIcon,
  MapPinIcon,
  MessageCircleIcon,
  PartyPopperIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { useArtifacts } from "~/state/artifacts";
import type { HomeFeedEntry } from "~/state/homeFeed";
import { formatDayAwareTimestamp, resolveHour12 } from "~/timestampFormat";

import { ArtifactThumbnail, useArtifactThumbnailUrls } from "../artifacts/ArtifactThumbnail";
import { artifactThumbnailId } from "../artifacts/artifactThumbnails";
import { BotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { linkDomain, sparkline, timeUntilLabel } from "./homeFeed.logic";

export interface HomeFeedCardActions {
  readonly update: (entry: HomeFeedEntry, change: HomeFeedChange) => Promise<boolean>;
  readonly hide: (entry: HomeFeedEntry, change: HomeFeedChange, title: string) => Promise<void>;
  readonly openBot: (row: BotRow) => unknown;
}

type ContentOf<T extends HomeFeedCardContent["type"]> = Extract<HomeFeedCardContent, { type: T }>;

interface BodyProps<T extends HomeFeedCardContent["type"]> {
  readonly entry: HomeFeedEntry;
  readonly content: ContentOf<T>;
  readonly actions: HomeFeedCardActions;
  readonly timestampFormat: TimestampFormat;
}

/** One post on the home feed: who sent it, what it says, and what you can do about it. */
export function HomeFeedCardView(props: {
  readonly entry: HomeFeedEntry;
  readonly bot: BotRow | null;
  readonly actions: HomeFeedCardActions;
  readonly timestampFormat: TimestampFormat;
}) {
  const { entry, bot, actions } = props;
  const { card } = entry;
  const { content } = card;
  const opensSomething = content.type === "link" || content.type === "artifact";
  const tone = content.type === "note" ? content.tone : undefined;
  const important = card.priority === "high" && tone !== "warning";
  const bodyProps = { entry, actions, timestampFormat: props.timestampFormat };
  return (
    <article
      className={cn(
        "relative flex flex-col gap-3 rounded-2xl border bg-card p-4 text-card-foreground shadow-xs/5 sm:p-5",
        tone && cn("bg-linear-to-b", TONE_TINT[tone]),
        opensSomething && "transition-colors hover:bg-accent/40",
      )}
    >
      <header className="flex min-w-0 items-center gap-2">
        <BotAvatar
          avatar={bot?.avatar ?? null}
          name={bot?.name ?? "Bot"}
          status={bot === null || bot.status === "hatching" ? "idle" : bot.status}
          size={24}
        />
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="truncate font-medium text-sm">{bot?.name ?? "Unknown bot"}</span>
          <span aria-hidden className="text-muted-foreground text-xs">
            ·
          </span>
          <span className="shrink-0 text-muted-foreground text-xs">
            <CardTime timestamp={card.updatedAt} />
          </span>
        </div>
        {/* Above the stretched link of cards that open something. */}
        <div className="relative z-10 flex shrink-0 items-center gap-2">
          {important ? (
            <span className="flex items-center gap-1.5 text-warning-foreground text-xs">
              <span aria-hidden className="size-1.5 rounded-full bg-warning" />
              Important
            </span>
          ) : null}
          <CardMenu entry={entry} bot={bot} actions={actions} />
        </div>
      </header>
      {content.type === "note" ? (
        <NoteBody {...bodyProps} content={content} />
      ) : content.type === "question" ? (
        <QuestionBody {...bodyProps} content={content} />
      ) : content.type === "suggestion" ? (
        <SuggestionBody {...bodyProps} content={content} />
      ) : content.type === "reminder" ? (
        <ReminderBody {...bodyProps} content={content} />
      ) : content.type === "event" ? (
        <EventBody {...bodyProps} content={content} />
      ) : content.type === "checklist" ? (
        <ChecklistBody {...bodyProps} content={content} />
      ) : content.type === "metric" ? (
        <MetricBody {...bodyProps} content={content} />
      ) : content.type === "digest" ? (
        <DigestBody {...bodyProps} content={content} />
      ) : content.type === "link" ? (
        <LinkBody {...bodyProps} content={content} />
      ) : (
        <ArtifactBody {...bodyProps} content={content} />
      )}
    </article>
  );
}

function snoozeChange(choice: (typeof SNOOZE_CHOICES)[number]["choice"]): HomeFeedChange {
  const now = DateTime.makeZonedUnsafe(Date.now(), { timeZone: DateTime.zoneMakeLocal() });
  return { type: "snooze", until: snoozeUntil(choice, now) };
}

function SnoozeItems(props: {
  readonly entry: HomeFeedEntry;
  readonly actions: HomeFeedCardActions;
}) {
  return SNOOZE_CHOICES.map(({ choice, label }) => (
    <MenuItem
      key={choice}
      onClick={() => void props.actions.hide(props.entry, snoozeChange(choice), "Snoozed")}
    >
      {label}
    </MenuItem>
  ));
}

function CardMenu(props: {
  readonly entry: HomeFeedEntry;
  readonly bot: BotRow | null;
  readonly actions: HomeFeedCardActions;
}) {
  const { entry, bot, actions } = props;
  if (!entry.canAct && bot === null) return null;
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost-muted" size="icon-xs" aria-label="Card options" />}
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {entry.canAct ? (
          <>
            <MenuSub>
              <MenuSubTrigger>
                <BellIcon />
                Snooze
              </MenuSubTrigger>
              <MenuSubPopup>
                <SnoozeItems entry={entry} actions={actions} />
              </MenuSubPopup>
            </MenuSub>
            <MenuItem onClick={() => void actions.hide(entry, { type: "dismiss" }, "Dismissed")}>
              <XIcon />
              Dismiss
            </MenuItem>
          </>
        ) : null}
        {entry.canAct && bot !== null ? <MenuSeparator /> : null}
        {bot !== null ? (
          <MenuItem onClick={() => void actions.openBot(bot)}>
            <MessageCircleIcon />
            Open conversation
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

function CardTime(props: { readonly timestamp: string }) {
  const relative = useRelativeTimeState(props.timestamp);
  if (relative.status !== "relative") return null;
  if (relative.value === "just now") return "now";
  return relative.suffix ? `${relative.value} ${relative.suffix}` : relative.value;
}

const TITLE = "text-pretty font-semibold text-base leading-snug tracking-tight";
const BODY = "whitespace-pre-wrap text-pretty text-foreground/80 text-sm";

function CardText(props: {
  readonly title: string;
  readonly body?: string | undefined;
  readonly glyph?: ReactNode;
  readonly meta?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h3 className={cn(TITLE, props.glyph && "flex gap-2")}>
        {props.glyph ? (
          <span className="flex h-lh shrink-0 items-center">{props.glyph}</span>
        ) : null}
        {props.title}
      </h3>
      {props.body ? <p className={BODY}>{props.body}</p> : null}
      {props.meta}
    </div>
  );
}

function Outcome(props: { readonly children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-muted-foreground text-sm">
      <CheckIcon className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 whitespace-pre-wrap">{props.children}</span>
    </p>
  );
}

/** Sends a response once at a time; the card shows the server's record once it lands. */
function useRespond(entry: HomeFeedEntry, actions: HomeFeedCardActions) {
  const [sending, setSending] = useState(false);
  const respond = async (response: HomeFeedResponse) => {
    setSending(true);
    const sent = await actions.update(entry, { type: "respond", response });
    setSending(false);
    return sent;
  };
  return { sending, respond };
}

const TONE_ICON: Record<HomeFeedTone, ReactNode> = {
  info: <InfoIcon className="size-4 text-info-foreground" />,
  warning: <TriangleAlertIcon className="size-4 text-warning-foreground" />,
  success: <CircleCheckIcon className="size-4 text-success-foreground" />,
  celebrate: <PartyPopperIcon className="size-4 text-primary" />,
};

const TONE_TINT: Record<HomeFeedTone, string> = {
  info: "from-info/4 to-info/4",
  warning: "from-warning/5 to-warning/5",
  success: "from-success/4 to-success/4",
  celebrate: "from-primary/4 to-primary/4",
};

function NoteBody({ content }: BodyProps<"note">) {
  return (
    <CardText
      title={content.title}
      body={content.body}
      glyph={content.tone ? TONE_ICON[content.tone] : null}
    />
  );
}

function QuestionBody({ entry, content, actions }: BodyProps<"question">) {
  const { sending, respond } = useRespond(entry, actions);
  const [draft, setDraft] = useState("");
  const options = content.options ?? [];
  const allowText = content.allowText === true || options.length === 0;
  const answer = entry.card.response?.type === "answer" ? entry.card.response.text : null;
  const send = async (text: string) => {
    if (await respond({ type: "answer", text })) setDraft("");
  };
  return (
    <>
      <CardText title={content.title} body={content.body} />
      {answer !== null ? (
        <Outcome>You answered: {answer}</Outcome>
      ) : entry.canAct ? (
        <div className="flex flex-col gap-2">
          {options.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {options.map((option) => (
                <Button
                  key={option}
                  variant="secondary"
                  size="sm-multiline"
                  disabled={sending}
                  onClick={() => void send(option)}
                >
                  {option}
                </Button>
              ))}
            </div>
          ) : null}
          {allowText ? (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const text = draft.trim();
                if (text !== "") void send(text);
              }}
            >
              <Input
                size="sm"
                aria-label="Your answer"
                placeholder={options.length > 0 ? "Or write an answer…" : "Write an answer…"}
                value={draft}
                maxLength={2_000}
                disabled={sending}
                onChange={(event) => setDraft(event.target.value)}
              />
              <Button type="submit" size="sm" disabled={sending || draft.trim() === ""}>
                Send
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function SuggestionBody({ entry, content, actions }: BodyProps<"suggestion">) {
  const { sending, respond } = useRespond(entry, actions);
  const acceptLabel = content.acceptLabel ?? "Do it";
  const declineLabel = content.declineLabel ?? "Not now";
  const decision = entry.card.response?.type === "decision" ? entry.card.response : null;
  return (
    <>
      <CardText title={content.title} body={content.body} />
      {decision !== null ? (
        <Outcome>You said: {decision.accepted ? acceptLabel : declineLabel}</Outcome>
      ) : entry.canAct ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={sending}
            onClick={() => void respond({ type: "decision", accepted: true })}
          >
            {acceptLabel}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={sending}
            onClick={() => void respond({ type: "decision", accepted: false })}
          >
            {declineLabel}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function DoneButton(props: {
  readonly entry: HomeFeedEntry;
  readonly actions: HomeFeedCardActions;
  readonly label: string;
  readonly variant: "default" | "secondary";
}) {
  return (
    <Button
      variant={props.variant}
      size="sm"
      onClick={() =>
        void props.actions.hide(
          props.entry,
          { type: "respond", response: { type: "done" } },
          "Marked done",
        )
      }
    >
      <CheckIcon />
      {props.label}
    </Button>
  );
}

function ReminderBody({ entry, content, actions, timestampFormat }: BodyProps<"reminder">) {
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const due =
    content.at === undefined
      ? null
      : (timeUntilLabel(content.at, nowMs) ??
        `Overdue since ${formatDayAwareTimestamp(content.at, timestampFormat, nowMs)}`);
  const overdue = content.at !== undefined && Date.parse(content.at) <= nowMs;
  return (
    <>
      <CardText
        title={content.title}
        body={content.body}
        meta={
          due !== null ? (
            <span
              className={cn(
                "flex items-center gap-1 text-xs",
                overdue ? "text-warning-foreground" : "text-muted-foreground",
              )}
            >
              <BellIcon className="size-3" />
              {due}
            </span>
          ) : null
        }
      />
      {entry.canAct ? (
        <div className="flex flex-wrap items-center gap-2">
          <DoneButton entry={entry} actions={actions} label="Done" variant="default" />
          <Menu>
            <MenuTrigger render={<Button variant="secondary" size="sm" />}>Snooze</MenuTrigger>
            <MenuPopup align="start">
              <SnoozeItems entry={entry} actions={actions} />
            </MenuPopup>
          </Menu>
        </div>
      ) : null}
    </>
  );
}

function timeFormatter(timestampFormat: TimestampFormat) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    ...(timestampFormat === "locale" ? {} : { hour12: resolveHour12(timestampFormat) }),
  });
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const eventDateFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

function EventBody({ entry, content, actions, timestampFormat }: BodyProps<"event">) {
  const start = new Date(content.at);
  const end = content.endsAt === undefined ? null : new Date(content.endsAt);
  const time = timeFormatter(timestampFormat);
  const range =
    end === null
      ? time.format(start)
      : sameDay(start, end)
        ? `${time.format(start)} – ${time.format(end)}`
        : `${time.format(start)} – ${eventDateFormatter.format(end)}, ${time.format(end)}`;
  const parts = eventDateFormatter.formatToParts(start);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return (
    <>
      <div className="flex min-w-0 gap-3.5">
        <div className="flex w-13 shrink-0 flex-col items-center self-start rounded-xl bg-muted py-2 leading-none">
          <span className="font-semibold text-2xs text-primary uppercase tracking-wide">
            {part("month")}
          </span>
          <span className="mt-1 font-semibold text-2xl tabular-nums tracking-tight">
            {part("day")}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className={TITLE}>{content.title}</h3>
          <p className="text-muted-foreground text-sm tabular-nums">
            {part("weekday")} · {range}
          </p>
          {content.location ? (
            <p className="flex min-w-0 items-center gap-1 text-muted-foreground text-sm">
              <MapPinIcon className="size-3.5 shrink-0" />
              <span className="truncate">{content.location}</span>
            </p>
          ) : null}
          {content.body ? <p className={cn(BODY, "mt-1")}>{content.body}</p> : null}
        </div>
      </div>
      {entry.canAct ? (
        <div className="flex">
          <DoneButton entry={entry} actions={actions} label="Got it" variant="secondary" />
        </div>
      ) : null}
    </>
  );
}

function ChecklistBody({ entry, content, actions }: BodyProps<"checklist">) {
  const response = entry.card.response;
  // A tick shows at once; the next snapshot replaces it with the server's record.
  const [pending, setPending] = useState<{
    readonly over: HomeFeedResponse | null;
    readonly items: ReadonlyArray<number>;
  } | null>(null);
  const checked = new Set(
    pending !== null && pending.over === response
      ? pending.items
      : response?.type === "checked"
        ? response.items
        : [],
  );
  const toggle = (index: number, on: boolean) => {
    const items = content.items
      .map((_, itemIndex) => itemIndex)
      .filter((itemIndex) => (itemIndex === index ? on : checked.has(itemIndex)));
    setPending({ over: response, items });
    void actions.update(entry, { type: "respond", response: { type: "checked", items } });
  };
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={TITLE}>{content.title}</h3>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {checked.size}/{content.items.length}
        </span>
      </div>
      {content.body ? <p className={cn(BODY, "-mt-1")}>{content.body}</p> : null}
      <ul className="flex flex-col gap-0.5">
        {content.items.map((item, index) => (
          <li key={item}>
            <label
              className={cn(
                "flex items-start gap-2.5 rounded-md px-1 py-1.5 text-sm",
                entry.canAct && "cursor-pointer hover:bg-accent/50",
              )}
            >
              <Checkbox
                className="mt-0.5"
                checked={checked.has(index)}
                disabled={!entry.canAct}
                onCheckedChange={(on) => toggle(index, on)}
              />
              <span className={cn(checked.has(index) && "text-muted-foreground line-through")}>
                {item}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}

const TREND_ICON = {
  up: ArrowUpRightIcon,
  down: ArrowDownRightIcon,
  flat: ArrowRightIcon,
} as const;

const SPARKLINE_WIDTH = 120;
const SPARKLINE_HEIGHT = 40;

function MetricBody({ content }: BodyProps<"metric">) {
  const gradientId = useId();
  const line = content.points ? sparkline(content.points, SPARKLINE_WIDTH, SPARKLINE_HEIGHT) : null;
  const TrendIcon = content.trend ? TREND_ICON[content.trend] : null;
  return (
    <>
      <div className="flex items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm text-muted-foreground">{content.title}</span>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-semibold text-3xl tabular-nums tracking-tight">
              {content.value}
            </span>
            {content.change || TrendIcon ? (
              <span className="flex items-center gap-0.5 text-muted-foreground text-sm tabular-nums">
                {TrendIcon ? <TrendIcon className="size-4" /> : null}
                {content.change}
              </span>
            ) : null}
          </div>
        </div>
        {line !== null ? (
          <svg
            width={SPARKLINE_WIDTH}
            height={SPARKLINE_HEIGHT}
            viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
            aria-hidden
            className="mb-1 shrink-0 overflow-visible text-foreground"
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity={0.1} />
                <stop offset="1" stopColor="currentColor" stopOpacity={0} />
              </linearGradient>
            </defs>
            <path d={line.area} fill={`url(#${gradientId})`} />
            <polyline
              points={line.line}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.6}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx={line.end[0]} cy={line.end[1]} r={3} fill="currentColor" />
          </svg>
        ) : null}
      </div>
      {content.body ? <p className={BODY}>{content.body}</p> : null}
    </>
  );
}

function DigestBody({ content }: BodyProps<"digest">) {
  return (
    <>
      <CardText title={content.title} body={content.body} />
      <ul className="flex flex-col divide-y">
        {content.entries.map((digestEntry) => {
          const text = (
            <>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-pretty font-medium text-sm">{digestEntry.title}</span>
                {digestEntry.body ? (
                  <span className="text-pretty text-muted-foreground text-sm">
                    {digestEntry.body}
                  </span>
                ) : null}
              </span>
              {digestEntry.url ? (
                <ArrowUpRightIcon className="mt-1 size-3 shrink-0 text-muted-foreground" />
              ) : null}
            </>
          );
          return (
            <li key={`${digestEntry.title}\n${digestEntry.url ?? ""}`} className="py-1">
              {digestEntry.url ? (
                <a
                  href={digestEntry.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-1.5 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  {text}
                </a>
              ) : (
                <div className="flex items-start gap-3 py-1.5">{text}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

const STRETCHED_LINK =
  "outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset";

function LinkBody({ content }: BodyProps<"link">) {
  return (
    <a href={content.url} target="_blank" rel="noreferrer noopener" className={STRETCHED_LINK}>
      <CardText title={content.title} body={content.body} />
      <span className="mt-2 flex items-center gap-1 text-muted-foreground text-xs">
        {linkDomain(content.url)}
        <ArrowUpRightIcon className="size-3" />
      </span>
    </a>
  );
}

function ArtifactBody({ entry, content }: BodyProps<"artifact">) {
  const { resolvedTheme } = useTheme();
  const { artifacts } = useArtifacts(entry.environmentId);
  const artifact = artifacts.find((candidate) => candidate.id === content.artifactId) ?? null;
  const thumbnailId = artifact === null ? null : artifactThumbnailId(artifact, resolvedTheme);
  const thumbnailUrls = useArtifactThumbnailUrls(
    entry.environmentId,
    thumbnailId === null ? [] : [thumbnailId],
  );
  return (
    <Link
      to="/artifacts/$environmentId/$artifactId"
      params={{ environmentId: entry.environmentId, artifactId: content.artifactId }}
      className={cn("flex min-w-0 items-start gap-4", STRETCHED_LINK)}
    >
      <div className="min-w-0 flex-1">
        <CardText title={content.title} body={content.body} />
      </div>
      <ArtifactThumbnail
        url={thumbnailId === null ? null : (thumbnailUrls.get(thumbnailId) ?? null)}
        className="w-24 sm:w-32"
      />
    </Link>
  );
}
