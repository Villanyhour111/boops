import {
  HOME_FEED_DEFAULT_TTL_HOURS,
  HOME_FEED_MAX_LIVE_CARDS_PER_BOT,
  HOME_FEED_TOOL_NAME,
  HomeFeedCard,
  HomeFeedCardKey,
  HomeFeedPriority,
  HomeFeedTone,
  HomeFeedTrend,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as HomeFeed from "../../../homeFeed/HomeFeed.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const described = <S extends Schema.Top>(schema: S, description: string) =>
  Schema.optional(schema.annotate({ description }));

/** One flat shape for every card type keeps the advertised schema small; the handler checks it. */
const PostedCard = Schema.Struct({
  key: HomeFeedCardKey.annotate({ description: "Your id for it; posting a key again updates it." }),
  type: Schema.Literals([
    "note",
    "question",
    "suggestion",
    "reminder",
    "event",
    "checklist",
    "metric",
    "digest",
    "link",
    "artifact",
  ]),
  title: Schema.String.annotate({ description: "Max 140. The question, for question." }),
  body: described(Schema.String, "Max 600, plain text."),
  priority: Schema.optional(HomeFeedPriority),
  expiresAt: described(
    Schema.String,
    `ISO with offset. Default ${HOME_FEED_DEFAULT_TTL_HOURS} hours from each post, max 14 days. Events come off when they end.`,
  ),
  tone: Schema.optional(HomeFeedTone),
  options: described(Schema.Array(Schema.String), "question: up to 6 short choices."),
  allowText: described(Schema.Boolean, "question: also take a typed answer."),
  acceptLabel: described(Schema.String, "suggestion"),
  declineLabel: described(Schema.String, "suggestion"),
  at: described(Schema.String, "reminder, event (required): ISO with offset."),
  endsAt: described(Schema.String, "event"),
  location: described(Schema.String, "event"),
  items: described(Schema.Array(Schema.String), "checklist: 1-12 items."),
  value: described(Schema.String, "metric (required), e.g. '72 kg'."),
  change: described(Schema.String, "metric, e.g. '-1.2 this week'."),
  trend: Schema.optional(HomeFeedTrend),
  points: described(Schema.Array(Schema.Number), "metric: up to 60 values, oldest first."),
  entries: described(
    Schema.Array(
      Schema.Struct({
        title: Schema.String,
        body: Schema.optional(Schema.String),
        url: Schema.optional(Schema.String),
      }),
    ),
    "digest: 1-8 items.",
  ),
  url: described(Schema.String, "link (required): http(s)."),
  artifactId: described(Schema.String, "artifact (required): one of your artifacts."),
});
export type PostedCard = typeof PostedCard.Type;

const HomeFeedTool = Tool.make(HOME_FEED_TOOL_NAME, {
  description: [
    "Cards on the user's home feed, the screen their app opens on, shared by all their bots.",
    `Post only what is timely, specific and worth a glance today; most check-ins post nothing. You may keep ${HOME_FEED_MAX_LIVE_CARDS_PER_BOT} open cards and post a few new ones a day. Never repost a card the user dismissed.`,
    "Types: note (heads-up, tone), question (options and/or allowText; the answer arrives in your conversation), suggestion (work you offer; accept or decline arrives there), reminder (Done or snooze), event (at, endsAt, location), checklist (items the user ticks), metric (value, change, trend, points), digest (entries), link (url), artifact (artifactId).",
    "list: your cards with the user's responses. post: add or update by key. remove: take cards off by key once stale or handled.",
  ].join(" "),
  parameters: Schema.Struct({
    action: Schema.Literals(["list", "post", "remove"]),
    cards: Schema.optional(Schema.Array(PostedCard)),
    keys: Schema.optional(Schema.Array(HomeFeedCardKey)),
  }),
  success: Schema.Struct({
    cards: Schema.optional(Schema.Array(HomeFeedCard)),
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    HomeFeed.HomeFeed,
  ],
})
  .annotate(Tool.Title, "Home feed")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false);

export const HomeFeedToolkit = Toolkit.make(HomeFeedTool);
