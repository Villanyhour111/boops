/**
 * The home feed: short cards bots post for the user. A check-in at the configured times of day
 * asks every bot for cards in a background thread; bots may also post on their own. Per-bot caps
 * keep any one bot from flooding the feed.
 */
import {
  CommandId,
  HOME_FEED_DEFAULT_TTL_HOURS,
  HOME_FEED_MAX_LIVE_CARDS_PER_BOT,
  HOME_FEED_MAX_NEW_CARDS_PER_DAY,
  HOME_FEED_MAX_TTL_HOURS,
  HOME_FEED_TOOL_NAME,
  type HomeFeedCard,
  HomeFeedCardContent,
  type HomeFeedCardId,
  type HomeFeedCardKey,
  HomeFeedError,
  type HomeFeedPriority,
  type HomeFeedRefreshResult,
  HomeFeedResponse,
  type HomeFeedSnapshot,
  type HomeFeedUpdateInput,
  MessageId,
  type OrchestrationProjectShell,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { nextScheduledRunAt } from "../scheduledTasks/Schedule.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";

/** Under the `routine:` prefix, so clients list it with the bot's background work. */
export const homeFeedThreadId = (projectId: ProjectId) =>
  ThreadId.make(`routine:home-feed:${projectId}`);

export const HOME_FEED_CHECK_IN_PROMPT = `Home feed check-in. This background thread is not read by the user. Their app opens on a feed of short cards from all their bots. Call ${HOME_FEED_TOOL_NAME} with action "list" to see your cards and how the user answered them. Then decide whether anything from your purpose, notes and commitments deserves a card right now: timely, specific, and worth a glance today. Usually that is nothing or one card. Update or remove your stale cards, never repost one the user dismissed, and act on answers you have not handled. If nothing is worth a card, post nothing and end in one short line.`;

const HOME_FEED_THREAD_TITLE = "Home feed";
const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;
/** A manual refresh right after a check-in would only spend turns again. */
const REFRESH_COOLDOWN_MS = 10 * 60 * 1_000;
/** A server that wakes this soon after a missed check-in still runs it. */
const MISSED_CHECK_IN_GRACE_MS = 3 * HOUR_MS;
const PURGE_AFTER_MS = 7 * DAY_MS;
/** How long an event without `endsAt` stays up after it starts. */
const EVENT_WITHOUT_END_MS = HOUR_MS;

export interface HomeFeedPostCard {
  readonly key: HomeFeedCardKey;
  readonly content: HomeFeedCardContent;
  readonly priority?: HomeFeedPriority;
  readonly expiresAt?: string;
}

export class HomeFeed extends Context.Service<
  HomeFeed,
  {
    /** The user's feed now, then again after any change or when a snooze or expiry passes. */
    readonly subscribe: Stream.Stream<HomeFeedSnapshot, HomeFeedError>;
    /** The bot's unexpired cards, dismissed and answered ones included. */
    readonly listForBot: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<HomeFeedCard>, HomeFeedError>;
    /** Adds cards, or updates the bot's card with the same key. All or none are saved. */
    readonly post: (input: {
      readonly projectId: ProjectId;
      readonly cards: ReadonlyArray<HomeFeedPostCard>;
    }) => Effect.Effect<ReadonlyArray<HomeFeedCard>, HomeFeedError>;
    /** Takes the bot's cards with these keys off the feed; returns how many were live. */
    readonly remove: (input: {
      readonly projectId: ProjectId;
      readonly keys: ReadonlyArray<HomeFeedCardKey>;
    }) => Effect.Effect<number, HomeFeedError>;
    /** The user acts on a card. Answers and decisions go to the bot's main conversation. */
    readonly update: (input: HomeFeedUpdateInput) => Effect.Effect<void, HomeFeedError>;
    /** Asks every active bot for cards now. A manual refresh soon after a check-in pings none. */
    readonly refresh: (
      trigger: "manual" | "scheduled",
    ) => Effect.Effect<HomeFeedRefreshResult, HomeFeedError>;
  }
>()("boops/homeFeed/HomeFeed") {}

interface CardRow {
  readonly card_id: string;
  readonly project_id: string;
  readonly card_key: string;
  readonly content_json: string;
  readonly priority: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly expires_at: string;
  readonly snoozed_until: string | null;
  readonly dismissed_at: string | null;
  readonly response_json: string | null;
  readonly responded_at: string | null;
}

const failure = (message: string) => (cause: unknown) => new HomeFeedError({ message, cause });
const invalid = (message: string) => new HomeFeedError({ message });

const decodeContent = Schema.decodeUnknownOption(Schema.fromJsonString(HomeFeedCardContent));
const decodeResponse = Schema.decodeUnknownOption(Schema.fromJsonString(HomeFeedResponse));
const encodeContent = Schema.encodeEffect(Schema.fromJsonString(HomeFeedCardContent));
const encodeResponse = Schema.encodeEffect(Schema.fromJsonString(HomeFeedResponse));
const isHomeFeedError = Schema.is(HomeFeedError);

const iso = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));
const ms = (value: string) => Date.parse(value);
const toLocal = (value: DateTime.DateTime) => DateTime.setZone(value, DateTime.zoneMakeLocal());

/** The earliest of today's and later check-in times after `from`. */
function nextCheckInAt(
  times: ReadonlyArray<string>,
  from: DateTime.DateTime,
): DateTime.DateTime | null {
  let next: DateTime.DateTime | null = null;
  for (const timeOfDay of times) {
    const candidate = nextScheduledRunAt({ type: "fixed_time", timeOfDay }, toLocal(from));
    if (
      candidate !== null &&
      (next === null || DateTime.toEpochMillis(candidate) < DateTime.toEpochMillis(next))
    ) {
      next = candidate;
    }
  }
  return next;
}

const toCard = (row: CardRow): HomeFeedCard | null => {
  const content = decodeContent(row.content_json);
  if (Option.isNone(content)) return null;
  const response = row.response_json === null ? null : decodeResponse(row.response_json);
  return {
    id: row.card_id as HomeFeedCardId,
    projectId: row.project_id as ProjectId,
    key: row.card_key as HomeFeedCardKey,
    content: content.value,
    priority: row.priority === "high" ? "high" : "normal",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    snoozedUntil: row.snoozed_until,
    dismissedAt: row.dismissed_at,
    response: response === null ? null : Option.getOrNull(response),
    respondedAt: row.responded_at,
  };
};

/** A card the user still has to deal with; answered and done ones no longer take a bot's slot. */
const takesSlot = (card: HomeFeedCard) =>
  card.dismissedAt === null && (card.response === null || card.response.type === "checked");

/** Done, answered or decided: answers and decisions already went to the bot's conversation. */
const isFinished = (response: HomeFeedResponse | null) =>
  response?.type === "done" || response?.type === "answer" || response?.type === "decision";

const isShown = (card: HomeFeedCard, nowMs: number) =>
  card.dismissedAt === null &&
  ms(card.expiresAt) > nowMs &&
  (card.snoozedUntil === null || ms(card.snoozedUntil) <= nowMs) &&
  !isFinished(card.response);

const eventEndMs = (content: HomeFeedCardContent) =>
  content.type !== "event"
    ? null
    : content.endsAt === undefined
      ? ms(content.at) + EVENT_WITHOUT_END_MS
      : ms(content.endsAt);

const responseFits = (card: HomeFeedCard, response: HomeFeedResponse) => {
  switch (response.type) {
    case "answer":
      return card.content.type === "question";
    case "decision":
      return card.content.type === "suggestion";
    case "done":
      return card.content.type === "reminder" || card.content.type === "event";
    case "checked": {
      const content = card.content;
      return (
        content.type === "checklist" &&
        response.items.every((index) => index < content.items.length)
      );
    }
  }
};

/** What the bot reads in its conversation when the user answers a card. */
function answerText(card: HomeFeedCard, response: HomeFeedResponse): string | null {
  if (response.type === "answer") {
    return `[Home feed] You asked: "${card.content.title}"\n\n${response.text}`;
  }
  if (response.type === "decision" && card.content.type === "suggestion") {
    const label = response.accepted
      ? (card.content.acceptLabel ?? "Do it")
      : (card.content.declineLabel ?? "Not now");
    return `[Home feed] You suggested: "${card.content.title}"\n\nI tapped "${label}". ${
      response.accepted ? "Go ahead." : "Leave it for now."
    }`;
  }
  return null;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const scheduler = yield* Scheduler.Scheduler;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<void>();
  const notify = PubSub.publish(changes, undefined).pipe(Effect.asVoid);
  // When the shown feed next changes on its own, as a snooze ends or a card expires.
  const nextBoundaryMs = yield* Ref.make<number | null>(null);

  const [state] = yield* sql<{ readonly last_refresh_at: string | null }>`
    SELECT last_refresh_at FROM home_feed_state WHERE id = 1
  `.pipe(Effect.orDie);
  const lastRefreshAt = yield* Ref.make<string | null>(state?.last_refresh_at ?? null);
  // Where the schedule counts from when no check-in has run since this start. It is not a
  // check-in itself, so it never shows as one or holds back a manual refresh.
  const scheduleFromMs = yield* Ref.make<number | null>(null);

  const selectCards = (where: { readonly projectId?: ProjectId; readonly cardId?: string }) =>
    sql<CardRow>`
      SELECT * FROM home_feed_cards
      WHERE ${where.projectId === undefined ? sql`1 = 1` : sql`project_id = ${where.projectId}`}
        AND ${where.cardId === undefined ? sql`1 = 1` : sql`card_id = ${where.cardId}`}
      ORDER BY updated_at DESC
    `.pipe(
      Effect.map((rows) => rows.flatMap((row) => toCard(row) ?? [])),
      Effect.mapError(failure("Could not read the home feed.")),
    );

  const checkInTimes = settings.getSettings.pipe(
    Effect.map((current) => current.homeFeedRefreshTimes),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );

  const readSnapshot = Effect.gen(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const [cards, shells, times, last] = yield* Effect.all([
      selectCards({}),
      projects.listShells().pipe(Effect.mapError(failure("Could not read the bots."))),
      checkInTimes,
      Ref.get(lastRefreshAt),
    ]);
    const active = new Set(shells.filter((shell) => shell.archivedAt == null).map((s) => s.id));
    const live = cards.filter((card) => active.has(card.projectId) && ms(card.expiresAt) > nowMs);
    const boundaries = live.flatMap((card) => [
      ms(card.expiresAt),
      ...(card.snoozedUntil !== null && ms(card.snoozedUntil) > nowMs
        ? [ms(card.snoozedUntil)]
        : []),
    ]);
    yield* Ref.set(nextBoundaryMs, boundaries.length === 0 ? null : Math.min(...boundaries));
    const next = nextCheckInAt(times, now);
    return {
      cards: live
        .filter((card) => isShown(card, nowMs))
        .toSorted(
          (a, b) =>
            (a.priority === "high" ? 0 : 1) - (b.priority === "high" ? 0 : 1) ||
            ms(b.updatedAt) - ms(a.updatedAt),
        ),
      lastRefreshAt: last,
      nextRefreshAt: next === null ? null : iso(next),
    } satisfies HomeFeedSnapshot;
  });

  const subscribe: HomeFeed["Service"]["subscribe"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before the first read so no change between them is missed.
      const signals = yield* PubSub.subscribe(changes);
      return Stream.concat(
        Stream.fromEffect(readSnapshot),
        Stream.merge(
          Stream.fromSubscription(signals),
          settings.streamChanges.pipe(Stream.as(undefined)),
        ).pipe(Stream.mapEffect(() => readSnapshot)),
      );
    }),
  );

  const listForBot: HomeFeed["Service"]["listForBot"] = Effect.fn("HomeFeed.listForBot")(
    function* (projectId) {
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const cards = yield* selectCards({ projectId });
      return cards.filter((card) => ms(card.expiresAt) > nowMs);
    },
  );

  const ownsArtifact = (projectId: ProjectId, artifactId: string) =>
    sql`SELECT 1 FROM artifacts WHERE artifact_id = ${artifactId} AND project_id = ${projectId}`.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => rows.length > 0),
      Effect.mapError(failure("Could not check the artifact.")),
    );

  const post: HomeFeed["Service"]["post"] = Effect.fn("HomeFeed.post")(function* (input) {
    if (input.cards.length === 0) return yield* invalid("Pass at least one card.");
    const keys = new Set(input.cards.map((card) => card.key));
    if (keys.size !== input.cards.length) return yield* invalid("Each card needs its own key.");
    for (const card of input.cards) {
      if (
        card.content.type === "artifact" &&
        !(yield* ownsArtifact(input.projectId, card.content.artifactId))
      ) {
        return yield* invalid(`No artifact ${card.content.artifactId} in this bot.`);
      }
    }
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const ids = yield* Effect.forEach(input.cards, () => random.uuidV4()).pipe(
      Effect.mapError(failure("Could not post the cards.")),
    );
    const saved = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const existing = (yield* selectCards({ projectId: input.projectId })).filter(
            (card) => ms(card.expiresAt) > nowMs,
          );
          const byKey = new Map(existing.map((card) => [card.key, card]));
          const newCount = input.cards.filter((card) => !byKey.has(card.key)).length;
          const postedToday = (yield* sql<{ readonly n: number }>`
            SELECT COUNT(*) AS n FROM home_feed_cards
            WHERE project_id = ${input.projectId} AND created_at > ${iso(DateTime.subtract(now, { days: 1 }))}
          `.pipe(Effect.mapError(failure("Could not read the home feed."))))[0]?.n;
          if (newCount > 0 && (postedToday ?? 0) + newCount > HOME_FEED_MAX_NEW_CARDS_PER_DAY) {
            return yield* invalid(
              `You posted ${postedToday} new cards in the last day; the limit is ${HOME_FEED_MAX_NEW_CARDS_PER_DAY}. Update an existing card by its key instead, or wait.`,
            );
          }
          const slotsTaken = existing.filter(
            (card) => takesSlot(card) && !keys.has(card.key),
          ).length;
          if (slotsTaken + input.cards.length > HOME_FEED_MAX_LIVE_CARDS_PER_BOT) {
            return yield* invalid(
              `You can have ${HOME_FEED_MAX_LIVE_CARDS_PER_BOT} open cards on the feed and have ${slotsTaken}. Remove or replace one first; post only what matters most.`,
            );
          }
          const results: Array<HomeFeedCard> = [];
          for (const [index, card] of input.cards.entries()) {
            const previous = byKey.get(card.key);
            if (previous?.dismissedAt != null) {
              return yield* invalid(
                `The user dismissed "${card.key}". Do not post it again; use a new key only for something new.`,
              );
            }
            const requestedExpiry = card.expiresAt === undefined ? null : ms(card.expiresAt);
            if (requestedExpiry !== null && !(requestedExpiry > nowMs)) {
              return yield* invalid(`expiresAt for "${card.key}" must be in the future.`);
            }
            const endMs = eventEndMs(card.content);
            if (endMs !== null && !(endMs > nowMs)) {
              return yield* invalid(`The event "${card.key}" has already ended.`);
            }
            const expiresAt = iso(
              DateTime.makeUnsafe(
                Math.min(
                  requestedExpiry ?? nowMs + HOME_FEED_DEFAULT_TTL_HOURS * HOUR_MS,
                  nowMs + HOME_FEED_MAX_TTL_HOURS * HOUR_MS,
                  endMs ?? Number.POSITIVE_INFINITY,
                ),
              ),
            );
            const priority = card.priority ?? "normal";
            const contentJson = yield* encodeContent(card.content);
            const unchanged =
              previous !== undefined &&
              previous.priority === priority &&
              (yield* encodeContent(previous.content)) === contentJson;
            // An answer stays only while it still fits the card it answered.
            const keptResponse =
              previous?.response != null &&
              previous.content.type === card.content.type &&
              responseFits({ ...previous, content: card.content }, previous.response)
                ? previous.response
                : null;
            const next: HomeFeedCard = {
              id: previous?.id ?? (`card-${ids[index]}` as HomeFeedCardId),
              projectId: input.projectId,
              key: card.key,
              content: card.content,
              priority,
              createdAt: previous?.createdAt ?? iso(now),
              // Reposting the same card keeps it alive without moving it up the feed.
              updatedAt: unchanged ? previous.updatedAt : iso(now),
              expiresAt,
              snoozedUntil: previous?.snoozedUntil ?? null,
              dismissedAt: null,
              response: keptResponse,
              respondedAt: keptResponse === null ? null : (previous?.respondedAt ?? null),
            };
            const responseJson =
              next.response === null ? null : yield* encodeResponse(next.response);
            // A key whose card expired starts over as a new card.
            yield* sql`
              INSERT INTO home_feed_cards (
                card_id, project_id, card_key, content_json, priority, created_at, updated_at,
                expires_at, snoozed_until, dismissed_at, response_json, responded_at
              ) VALUES (
                ${next.id}, ${next.projectId}, ${next.key}, ${contentJson},
                ${next.priority}, ${next.createdAt}, ${next.updatedAt}, ${next.expiresAt},
                ${next.snoozedUntil}, NULL,
                ${responseJson}, ${next.respondedAt}
              )
              ON CONFLICT (project_id, card_key) DO UPDATE SET
                card_id = excluded.card_id,
                content_json = excluded.content_json,
                priority = excluded.priority,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at,
                expires_at = excluded.expires_at,
                snoozed_until = excluded.snoozed_until,
                dismissed_at = NULL,
                response_json = excluded.response_json,
                responded_at = excluded.responded_at
            `.pipe(Effect.mapError(failure("Could not post the cards.")));
            results.push(next);
          }
          return results;
        }),
      )
      .pipe(
        Effect.mapError((cause) =>
          isHomeFeedError(cause) ? cause : failure("Could not post the cards.")(cause),
        ),
      );
    yield* notify;
    return saved;
  });

  const remove: HomeFeed["Service"]["remove"] = Effect.fn("HomeFeed.remove")(function* (input) {
    if (input.keys.length === 0) return 0;
    const now = iso(yield* DateTime.now);
    const removed = yield* sql`
      UPDATE home_feed_cards SET expires_at = ${now}, updated_at = ${now}
      WHERE project_id = ${input.projectId}
        AND card_key IN ${sql.in(input.keys)}
        AND expires_at > ${now}
      RETURNING card_id
    `.pipe(Effect.mapError(failure("Could not remove the cards.")));
    if (removed.length > 0) yield* notify;
    return removed.length;
  });

  const sendAnswer = Effect.fn("HomeFeed.sendAnswer")(function* (card: HomeFeedCard, text: string) {
    const bot = yield* projects
      .getShell(card.projectId)
      .pipe(Effect.mapError(failure("Could not read the bot.")));
    const threadId = Option.isSome(bot) ? (bot.value.mainThreadId ?? null) : null;
    if (threadId === null) return yield* invalid("This bot has no conversation to answer in.");
    // A fixed id makes a double tap deliver one answer.
    yield* threads
      .sendToThread({
        projectId: card.projectId,
        threadId,
        commandId: CommandId.make(`home-feed-answer:${card.id}`),
        messageId: MessageId.make(`home-feed-answer:${card.id}`),
        text,
        attachments: [],
        mode: "queue",
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(Effect.mapError(failure("Could not send your answer to the bot.")));
  });

  const update: HomeFeed["Service"]["update"] = Effect.fn("HomeFeed.update")(
    function* (input) {
      const now = yield* DateTime.now;
      const nowMs = DateTime.toEpochMillis(now);
      const [card] = yield* selectCards({ cardId: input.cardId });
      if (card === undefined || ms(card.expiresAt) <= nowMs) {
        return yield* invalid("This card is no longer on the feed.");
      }
      const at = iso(now);
      const change = input.change;
      switch (change.type) {
        case "dismiss":
          yield* sql`UPDATE home_feed_cards SET dismissed_at = ${at} WHERE card_id = ${card.id}`;
          break;
        case "snooze":
          if (!(ms(change.until) > nowMs)) return yield* invalid("Snooze until a later time.");
          yield* sql`UPDATE home_feed_cards SET snoozed_until = ${change.until} WHERE card_id = ${card.id}`;
          break;
        case "restore":
          yield* sql`
          UPDATE home_feed_cards SET
            dismissed_at = NULL,
            snoozed_until = NULL,
            response_json = CASE WHEN json_extract(response_json, '$.type') = 'done' THEN NULL ELSE response_json END,
            responded_at = CASE WHEN json_extract(response_json, '$.type') = 'done' THEN NULL ELSE responded_at END
          WHERE card_id = ${card.id}
        `;
          break;
        case "respond": {
          const response = change.response;
          if (!responseFits(card, response)) {
            return yield* invalid("That answer does not fit this card.");
          }
          if (
            (response.type === "answer" || response.type === "decision") &&
            card.response !== null
          ) {
            return yield* invalid("You already answered this card.");
          }
          const text = answerText(card, response);
          if (text !== null) yield* sendAnswer(card, text);
          const responseJson = yield* encodeResponse(response);
          yield* sql`
          UPDATE home_feed_cards SET response_json = ${responseJson}, responded_at = ${at}
          WHERE card_id = ${card.id}
        `;
          break;
        }
      }
      yield* notify;
    },
    Effect.mapError((cause) =>
      isHomeFeedError(cause) ? cause : failure("Could not update the card.")(cause),
    ),
  );

  const ensureFeedThread = Effect.fn("HomeFeed.ensureFeedThread")(function* (
    bot: OrchestrationProjectShell & { readonly mainThreadId: ThreadId },
  ) {
    const threadId = homeFeedThreadId(bot.id);
    const existing = yield* threads.getThreadShell(threadId);
    if (existing !== null) {
      return existing.deletedAt === null && existing.projectId === bot.id ? threadId : null;
    }
    const main = yield* threads.getThreadShell(bot.mainThreadId);
    if (main === null || main.deletedAt !== null) return null;
    // A fixed id makes a retried create find the thread instead of adding a second one.
    yield* threads.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`home-feed-thread:${bot.id}`),
      threadId,
      projectId: bot.id,
      title: HOME_FEED_THREAD_TITLE,
      modelSelection: main.modelSelection,
      runtimeMode: main.runtimeMode,
      interactionMode: main.interactionMode,
      branch: null,
      worktreePath: null,
      createdBy: "system",
      creationSource: "server",
    });
    return threadId;
  });

  const pingBot = Effect.fn("HomeFeed.pingBot")(function* (
    bot: OrchestrationProjectShell & { readonly mainThreadId: ThreadId },
    atMs: number,
  ) {
    const threadId = yield* ensureFeedThread(bot);
    if (threadId === null) return false;
    yield* threads.sendToThread({
      projectId: bot.id,
      threadId,
      commandId: CommandId.make(`home-feed:${bot.id}:${atMs}`),
      messageId: MessageId.make(`home-feed:${bot.id}:${atMs}`),
      // Each check-in starts fresh; the cards and the bot's notes carry what matters.
      sessionRollover: { reason: "heartbeat" },
      text: HOME_FEED_CHECK_IN_PROMPT,
      attachments: [],
      mode: "queue",
      createdBy: "system",
      creationSource: "server",
    });
    return true;
  });

  const refresh: HomeFeed["Service"]["refresh"] = Effect.fn("HomeFeed.refresh")(
    function* (trigger) {
      const now = yield* DateTime.now;
      const nowMs = DateTime.toEpochMillis(now);
      const last = yield* Ref.get(lastRefreshAt);
      if (trigger === "manual" && last !== null && nowMs - ms(last) < REFRESH_COOLDOWN_MS) {
        return { pinged: 0 };
      }
      // Record first, so a slow round of pings is never started twice by the scheduler.
      yield* sql`
        INSERT INTO home_feed_state (id, last_refresh_at) VALUES (1, ${iso(now)})
        ON CONFLICT (id) DO UPDATE SET last_refresh_at = excluded.last_refresh_at
      `.pipe(Effect.mapError(failure("Could not record the check-in.")));
      yield* Ref.set(lastRefreshAt, iso(now));
      yield* sql`DELETE FROM home_feed_cards WHERE expires_at < ${iso(DateTime.subtract(now, { milliseconds: PURGE_AFTER_MS }))}`.pipe(
        Effect.ignore,
      );
      const shells = yield* projects
        .listShells()
        .pipe(Effect.mapError(failure("Could not read the bots.")));
      const bots = shells.flatMap((shell) =>
        shell.archivedAt == null && shell.mainThreadId != null
          ? [{ ...shell, mainThreadId: shell.mainThreadId }]
          : [],
      );
      const pinged = yield* Effect.forEach(
        bots,
        (bot) =>
          pingBot(bot, nowMs).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Home feed check-in could not reach a bot", {
                projectId: bot.id,
                cause,
              }).pipe(Effect.as(false)),
            ),
          ),
        { concurrency: 4 },
      );
      yield* notify;
      return { pinged: pinged.filter(Boolean).length };
    },
  );

  const runDue = Effect.gen(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const boundary = yield* Ref.get(nextBoundaryMs);
    if (boundary !== null && boundary <= nowMs) {
      yield* Ref.set(nextBoundaryMs, null);
      yield* notify;
    }
    const last = yield* Ref.get(lastRefreshAt);
    const scheduleFrom = yield* Ref.get(scheduleFromMs);
    if (last === null && scheduleFrom === null) {
      // The first start waits for the next check-in time instead of pinging every bot at once.
      yield* Ref.set(scheduleFromMs, nowMs);
      return;
    }
    const fromMs = Math.max(last === null ? 0 : ms(last), scheduleFrom ?? 0);
    const due = nextCheckInAt(yield* checkInTimes, DateTime.makeUnsafe(fromMs));
    if (due === null || DateTime.toEpochMillis(due) > nowMs) return;
    if (nowMs - DateTime.toEpochMillis(due) > MISSED_CHECK_IN_GRACE_MS) {
      yield* Effect.logInfo("Skipping a missed home feed check-in", { dueAt: iso(due) });
      yield* Ref.set(scheduleFromMs, nowMs);
      return;
    }
    yield* refresh("scheduled");
  });
  yield* scheduler.register("home-feed", runDue);

  return HomeFeed.of({ subscribe, listForBot, post, remove, update, refresh });
});

export const layer = Layer.effect(HomeFeed, make);
