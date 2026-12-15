import * as Schema from "effect/Schema";

import { ArtifactId } from "./artifacts.ts";
import { IsoDateTime, NonNegativeInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const BOT_WIDGET_TOOL_NAME = "widget";

/** The spec version this build writes. Renderers show newer specs as "update Boops". */
export const BOT_WIDGET_SPEC_VERSION = 1;
export const BOT_WIDGET_MAX_PER_BOT = 4;
/** Every bot's widgets share one App Group store the widget extension loads into memory. */
export const BOT_WIDGET_MAX_PER_ENVIRONMENT = 12;
export const BOT_WIDGET_MAX_SPEC_CHARS = 8_000;
export const BOT_WIDGET_MAX_INLINE_DATA_CHARS = 8_000;
/** Data sent to a phone after pruning to the paths a spec reads. */
export const BOT_WIDGET_MAX_SENT_DATA_CHARS = 16_000;
export const BOT_WIDGET_MAX_BLOCKS = 40;
export const BOT_WIDGET_MAX_DEPTH = 4;
/** Arrays a spec reads are cut to this many items before they reach a phone. */
export const BOT_WIDGET_MAX_ARRAY_ITEMS = 60;
/** How long a widget-capable app counts as installed after it last synced. */
export const BOT_WIDGET_CLIENT_SUPPORT_WINDOW_DAYS = 60;

export const BotWidgetId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("BotWidgetId"),
);
export type BotWidgetId = typeof BotWidgetId.Type;

export const BotWidgetKey = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/),
).annotate({ description: "Lowercase letters, digits, - and _." });
export type BotWidgetKey = typeof BotWidgetKey.Type;

const Short = Schema.String.check(Schema.isMaxLength(200));
const Label = Schema.String.check(Schema.isMaxLength(60));
/** A literal, or a `{path}` placeholder that reads the widget's data. */
const NumberValue = Schema.Union([Schema.Finite, Short]);

export const BotWidgetTone = Schema.Literals([
  "primary",
  "secondary",
  "accent",
  "positive",
  "negative",
  "warning",
]);
export type BotWidgetTone = typeof BotWidgetTone.Type;

const tone = { tone: Schema.optional(BotWidgetTone) };

export const BotWidgetTextBlock = Schema.Struct({
  type: Schema.Literal("text"),
  text: Short,
  style: Schema.optional(Schema.Literals(["title", "headline", "body", "caption", "footnote"])),
  lines: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))),
  align: Schema.optional(Schema.Literals(["leading", "center", "trailing"])),
  ...tone,
});

export const BotWidgetMetricBlock = Schema.Struct({
  type: Schema.Literal("metric"),
  value: NumberValue,
  label: Schema.optional(Label),
  unit: Schema.optional(Label),
  delta: Schema.optional(Label),
  trend: Schema.optional(Schema.Literals(["up", "down", "flat"])),
  ...tone,
});

export const BotWidgetListItem = Schema.Struct({
  title: Short,
  detail: Schema.optional(Short),
  value: Schema.optional(Label),
  symbol: Schema.optional(Label),
});
export type BotWidgetListItem = typeof BotWidgetListItem.Type;

const maxItems = Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })));

export const BotWidgetListBlock = Schema.Struct({
  type: Schema.Literal("list"),
  /** Items, or `{path}` to an array of items or strings. */
  items: Schema.Union([Schema.Array(BotWidgetListItem).check(Schema.isMaxLength(12)), Short]),
  max: maxItems,
});

export const BotWidgetChecklistBlock = Schema.Struct({
  type: Schema.Literal("checklist"),
  /** `{path}` to an array of `{ text, done }` in the widget's data, so a tap can save. */
  items: Short,
  max: maxItems,
});

export const BotWidgetProgressBlock = Schema.Struct({
  type: Schema.Literal("progress"),
  value: NumberValue,
  total: Schema.optional(NumberValue),
  label: Schema.optional(Label),
  style: Schema.optional(Schema.Literals(["bar", "ring"])),
  ...tone,
});

export const BotWidgetChartBlock = Schema.Struct({
  type: Schema.Literal("chart"),
  points: Schema.Union([
    Schema.Array(Schema.Finite).check(Schema.isMaxLength(BOT_WIDGET_MAX_ARRAY_ITEMS)),
    Short,
  ]),
  style: Schema.optional(Schema.Literals(["line", "bar"])),
  ...tone,
});

export const BotWidgetImageBlock = Schema.Struct({
  type: Schema.Literal("image"),
  url: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000), Schema.isPattern(/^https:\/\//)),
  height: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 16, maximum: 240 }))),
  fit: Schema.optional(Schema.Literals(["fill", "fit"])),
});

export const BotWidgetIconBlock = Schema.Struct({
  type: Schema.Literal("icon"),
  /** An SF Symbol name; unknown names render nothing. */
  symbol: TrimmedNonEmptyString.check(Schema.isMaxLength(60), Schema.isPattern(/^[a-z0-9.]+$/)),
  size: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 8, maximum: 64 }))),
  ...tone,
});

export const BotWidgetCountdownBlock = Schema.Struct({
  type: Schema.Literal("countdown"),
  /** ISO time, or `{path}` to one. */
  to: Short,
  label: Schema.optional(Label),
  style: Schema.optional(Schema.Literals(["timer", "relative"])),
  ...tone,
});

export const BotWidgetButtonBlock = Schema.Struct({
  type: Schema.Literal("button"),
  label: Label,
  symbol: Schema.optional(Label),
  /** Drafted in the bot's conversation when tapped. */
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
});

export const BotWidgetSpacerBlock = Schema.Struct({ type: Schema.Literal("spacer") });
export const BotWidgetDividerBlock = Schema.Struct({ type: Schema.Literal("divider") });

export type BotWidgetBlock =
  | typeof BotWidgetTextBlock.Type
  | typeof BotWidgetMetricBlock.Type
  | typeof BotWidgetListBlock.Type
  | typeof BotWidgetChecklistBlock.Type
  | typeof BotWidgetProgressBlock.Type
  | typeof BotWidgetChartBlock.Type
  | typeof BotWidgetImageBlock.Type
  | typeof BotWidgetIconBlock.Type
  | typeof BotWidgetCountdownBlock.Type
  | typeof BotWidgetButtonBlock.Type
  | typeof BotWidgetSpacerBlock.Type
  | typeof BotWidgetDividerBlock.Type
  | BotWidgetStackBlock;

export interface BotWidgetStackBlock {
  readonly type: "stack" | "row";
  readonly children: ReadonlyArray<BotWidgetBlock>;
  readonly spacing?: number | undefined;
  readonly align?: "start" | "center" | "end" | undefined;
}

const BotWidgetBlockRef = Schema.suspend((): Schema.Codec<BotWidgetBlock> => BotWidgetBlock);

export const BotWidgetStackBlock = Schema.Struct({
  type: Schema.Literals(["stack", "row"]),
  children: Schema.Array(BotWidgetBlockRef).check(Schema.isMaxLength(BOT_WIDGET_MAX_BLOCKS)),
  spacing: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 24 }))),
  align: Schema.optional(Schema.Literals(["start", "center", "end"])),
});

export const BotWidgetBlock = Schema.Union([
  BotWidgetTextBlock,
  BotWidgetMetricBlock,
  BotWidgetListBlock,
  BotWidgetChecklistBlock,
  BotWidgetProgressBlock,
  BotWidgetChartBlock,
  BotWidgetImageBlock,
  BotWidgetIconBlock,
  BotWidgetCountdownBlock,
  BotWidgetButtonBlock,
  BotWidgetSpacerBlock,
  BotWidgetDividerBlock,
  BotWidgetStackBlock,
]);

export const BotWidgetFamily = Schema.Literals([
  "small",
  "medium",
  "large",
  "rectangular",
  "circular",
  "inline",
]);
export type BotWidgetFamily = typeof BotWidgetFamily.Type;

export const BotWidgetLayouts = Schema.Struct({
  small: Schema.optional(BotWidgetBlock),
  medium: Schema.optional(BotWidgetBlock),
  large: Schema.optional(BotWidgetBlock),
  /** Lock Screen. */
  rectangular: Schema.optional(BotWidgetBlock),
  circular: Schema.optional(BotWidgetBlock),
  inline: Schema.optional(BotWidgetTextBlock),
});
export type BotWidgetLayouts = typeof BotWidgetLayouts.Type;

export const BotWidgetSpec = Schema.Struct({
  v: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(60)),
  accent: Schema.optional(Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/))),
  /** After this long without a data or spec change the widget shows when it was updated. */
  staleAfterMinutes: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 14 * 24 * 60 })),
  ),
  /** The artifact whose data `{path}` placeholders read. */
  artifactId: Schema.optional(ArtifactId),
  /** Inline data for placeholders when no artifact is bound. */
  data: Schema.optional(Schema.Unknown),
  layouts: BotWidgetLayouts,
});
export type BotWidgetSpec = typeof BotWidgetSpec.Type;

/** A bot's widget as clients receive it, with the data its placeholders read. */
export const BotWidget = Schema.Struct({
  id: BotWidgetId,
  projectId: ProjectId,
  key: BotWidgetKey,
  spec: BotWidgetSpec,
  /** The data placeholders read, pruned to the paths the spec uses; JSON text. */
  dataJson: Schema.NullOr(Schema.String),
  /** The bound artifact's data revision, for checklist saves. */
  dataRevision: Schema.NullOr(NonNegativeInt),
  createdAt: IsoDateTime,
  /** The later of the spec's and the data's last change. */
  updatedAt: IsoDateTime,
});
export type BotWidget = typeof BotWidget.Type;

export const BotWidgetsSnapshot = Schema.Struct({
  widgets: Schema.Array(BotWidget),
});
export type BotWidgetsSnapshot = typeof BotWidgetsSnapshot.Type;

/** The spec version the subscribing app renders; subscribing tells bots widgets are available. */
export const BotWidgetsSubscribeInput = Schema.Struct({
  renderer: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});
export type BotWidgetsSubscribeInput = typeof BotWidgetsSubscribeInput.Type;

/** A checklist tap on the widget or its preview. */
export const BotWidgetsToggleInput = Schema.Struct({
  widgetId: BotWidgetId,
  /** The checklist block's `{path}`, without braces. */
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  index: NonNegativeInt,
  done: Schema.Boolean,
});
export type BotWidgetsToggleInput = typeof BotWidgetsToggleInput.Type;

export const BotWidgetsRemoveInput = Schema.Struct({ widgetId: BotWidgetId });
export type BotWidgetsRemoveInput = typeof BotWidgetsRemoveInput.Type;

/** What a thread shows for a `widget` publish: a card with a preview. */
export const BotWidgetReference = Schema.Struct({
  widgetId: BotWidgetId,
  key: BotWidgetKey,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(60)),
});
export type BotWidgetReference = typeof BotWidgetReference.Type;

export class BotWidgetsError extends Schema.TaggedError<BotWidgetsError>()("BotWidgetsError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
