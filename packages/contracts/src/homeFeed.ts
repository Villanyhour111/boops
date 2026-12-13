import * as Schema from "effect/Schema";

import { ArtifactId } from "./artifacts.ts";
import { IsoDateTime, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const HOME_FEED_TOOL_NAME = "home_feed";

/** Live cards one bot may have on the feed at once, so no bot floods it. */
export const HOME_FEED_MAX_LIVE_CARDS_PER_BOT = 3;
/** New cards one bot may post in a rolling day; updating a card by its key is free. */
export const HOME_FEED_MAX_NEW_CARDS_PER_DAY = 6;
export const HOME_FEED_DEFAULT_TTL_HOURS = 72;
export const HOME_FEED_MAX_TTL_HOURS = 14 * 24;

export const HomeFeedCardId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("HomeFeedCardId"),
);
export type HomeFeedCardId = typeof HomeFeedCardId.Type;

/** The bot's own name for a card, so posting the same key again updates it. */
export const HomeFeedCardKey = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/),
).annotate({ description: "Lowercase letters, digits, - and _." });
export type HomeFeedCardKey = typeof HomeFeedCardKey.Type;

const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(140));
const Body = Schema.String.check(Schema.isMaxLength(600));
const Label = TrimmedNonEmptyString.check(Schema.isMaxLength(40));
const Url = TrimmedNonEmptyString.check(
  Schema.isMaxLength(2_000),
  Schema.isPattern(/^https?:\/\//),
);

export const HomeFeedTone = Schema.Literals(["info", "warning", "success", "celebrate"]);
export type HomeFeedTone = typeof HomeFeedTone.Type;

export const HomeFeedTrend = Schema.Literals(["up", "down", "flat"]);
export type HomeFeedTrend = typeof HomeFeedTrend.Type;

const optionalBody = { body: Schema.optional(Body) };

/** A heads-up: something the user should know, nothing to do. */
export const HomeFeedNoteCard = Schema.Struct({
  type: Schema.Literal("note"),
  title: Title,
  ...optionalBody,
  tone: Schema.optional(HomeFeedTone),
});

/** Something only the user can answer. The answer goes to the bot's conversation. */
export const HomeFeedQuestionCard = Schema.Struct({
  type: Schema.Literal("question"),
  title: Title,
  ...optionalBody,
  options: Schema.optional(Schema.Array(Label).check(Schema.isMaxLength(6))),
  /** Offer a free-text answer. On when there are no options. */
  allowText: Schema.optional(Schema.Boolean),
});

/** Work the bot offers to do; accepting or declining goes to the bot's conversation. */
export const HomeFeedSuggestionCard = Schema.Struct({
  type: Schema.Literal("suggestion"),
  title: Title,
  ...optionalBody,
  acceptLabel: Schema.optional(Label),
  declineLabel: Schema.optional(Label),
});

export const HomeFeedReminderCard = Schema.Struct({
  type: Schema.Literal("reminder"),
  title: Title,
  ...optionalBody,
  at: Schema.optional(IsoDateTime),
});

export const HomeFeedEventCard = Schema.Struct({
  type: Schema.Literal("event"),
  title: Title,
  ...optionalBody,
  at: IsoDateTime,
  endsAt: Schema.optional(IsoDateTime),
  location: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});

export const HomeFeedChecklistCard = Schema.Struct({
  type: Schema.Literal("checklist"),
  title: Title,
  ...optionalBody,
  items: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(200))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(12),
  ),
});

export const HomeFeedMetricCard = Schema.Struct({
  type: Schema.Literal("metric"),
  title: Title,
  ...optionalBody,
  value: TrimmedNonEmptyString.check(Schema.isMaxLength(40)),
  change: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(40))),
  trend: Schema.optional(HomeFeedTrend),
  /** Recent values, oldest first, drawn as a sparkline. */
  points: Schema.optional(Schema.Array(Schema.Finite).check(Schema.isMaxLength(60))),
});

export const HomeFeedDigestEntry = Schema.Struct({
  title: Title,
  body: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
  url: Schema.optional(Url),
});
export type HomeFeedDigestEntry = typeof HomeFeedDigestEntry.Type;

export const HomeFeedDigestCard = Schema.Struct({
  type: Schema.Literal("digest"),
  title: Title,
  ...optionalBody,
  entries: Schema.Array(HomeFeedDigestEntry).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});

export const HomeFeedLinkCard = Schema.Struct({
  type: Schema.Literal("link"),
  title: Title,
  ...optionalBody,
  url: Url,
});

/** Points at one of the bot's artifacts; opening the card opens it. */
export const HomeFeedArtifactCard = Schema.Struct({
  type: Schema.Literal("artifact"),
  title: Title,
  ...optionalBody,
  artifactId: ArtifactId,
});

export const HomeFeedCardContent = Schema.Union([
  HomeFeedNoteCard,
  HomeFeedQuestionCard,
  HomeFeedSuggestionCard,
  HomeFeedReminderCard,
  HomeFeedEventCard,
  HomeFeedChecklistCard,
  HomeFeedMetricCard,
  HomeFeedDigestCard,
  HomeFeedLinkCard,
  HomeFeedArtifactCard,
]);
export type HomeFeedCardContent = typeof HomeFeedCardContent.Type;
export type HomeFeedCardType = HomeFeedCardContent["type"];

export const HomeFeedPriority = Schema.Literals(["normal", "high"]);
export type HomeFeedPriority = typeof HomeFeedPriority.Type;

/** What the user did with a card's controls. */
export const HomeFeedResponse = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("answer"),
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  }),
  Schema.Struct({ type: Schema.Literal("decision"), accepted: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("done") }),
  Schema.Struct({
    type: Schema.Literal("checked"),
    /** Indexes into the checklist's items. */
    items: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 11 }))),
  }),
]);
export type HomeFeedResponse = typeof HomeFeedResponse.Type;

export const HomeFeedCard = Schema.Struct({
  id: HomeFeedCardId,
  projectId: ProjectId,
  key: HomeFeedCardKey,
  content: HomeFeedCardContent,
  priority: HomeFeedPriority,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  snoozedUntil: Schema.NullOr(IsoDateTime),
  dismissedAt: Schema.NullOr(IsoDateTime),
  response: Schema.NullOr(HomeFeedResponse),
  respondedAt: Schema.NullOr(IsoDateTime),
});
export type HomeFeedCard = typeof HomeFeedCard.Type;

/** The feed: unexpired cards the user has not dismissed or snoozed, high priority first. */
export const HomeFeedSnapshot = Schema.Struct({
  cards: Schema.Array(HomeFeedCard),
  /** When the last scheduled or manual check-in pinged the bots. */
  lastRefreshAt: Schema.NullOr(IsoDateTime),
  /** The next scheduled check-in, or null when check-ins are off. */
  nextRefreshAt: Schema.NullOr(IsoDateTime),
});
export type HomeFeedSnapshot = typeof HomeFeedSnapshot.Type;

export const HomeFeedChange = Schema.Union([
  Schema.Struct({ type: Schema.Literal("respond"), response: HomeFeedResponse }),
  Schema.Struct({ type: Schema.Literal("dismiss") }),
  Schema.Struct({ type: Schema.Literal("snooze"), until: IsoDateTime }),
  /** Undoes a dismiss, snooze or done. */
  Schema.Struct({ type: Schema.Literal("restore") }),
]);
export type HomeFeedChange = typeof HomeFeedChange.Type;

export const HomeFeedUpdateInput = Schema.Struct({
  cardId: HomeFeedCardId,
  change: HomeFeedChange,
});
export type HomeFeedUpdateInput = typeof HomeFeedUpdateInput.Type;

export const HomeFeedRefreshResult = Schema.Struct({
  /** Bots asked for cards; 0 when a check-in ran moments ago. */
  pinged: Schema.Int,
});
export type HomeFeedRefreshResult = typeof HomeFeedRefreshResult.Type;

export class HomeFeedError extends Schema.TaggedError<HomeFeedError>()("HomeFeedError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
