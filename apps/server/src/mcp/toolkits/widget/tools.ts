import {
  BOT_WIDGET_MAX_PER_BOT,
  BOT_WIDGET_TOOL_NAME,
  BotWidgetKey,
  BotWidgetReference,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as BotWidgets from "../../../botWidgets/BotWidgets.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const WidgetTool = Tool.make(BOT_WIDGET_TOOL_NAME, {
  description: [
    "Home Screen and Lock Screen widgets on the user's iPhone, built from native blocks you arrange in a JSON spec. Make one only when the user asks for a widget.",
    `publish: key and spec; publishing a key again updates that widget. preview: check a spec without saving; returns each layout as text and the placeholders its data lacks. list: your widgets and whether the user's app can show them. delete: by key, only when the user asks. You may keep ${BOT_WIDGET_MAX_PER_BOT} widgets.`,
    "After publish the thread shows a preview card; don't describe it. The user adds it by long-pressing the Home Screen, tapping +, choosing Boops, then Bot widget, then picking it under Edit Widget.",
    "spec: {title, layouts: {small?, medium?, large?, rectangular?, circular?, inline?}, artifactId? or data?, accent?: '#RRGGBB', staleAfterMinutes?}. rectangular, circular and inline are Lock Screen sizes; inline is one text block. Give at least small and medium. Widgets are tiny: small fits a title and one metric or about three short lines.",
    "Blocks, each with type: stack and row {children, spacing?, align?: start|center|end}; text {text, style?: title|headline|body|caption|footnote, lines?, align?, tone?}; metric {value, label?, unit?, delta?, trend?: up|down|flat}; list {items: [{title, detail?, value?, symbol?}] or '{path}', max?}; checklist {items: '{path}' to [{text, done}], max?}, whose taps save to the data; progress {value, total? (default 1), label?, style?: bar|ring}; chart {points: numbers or '{path}', style?: line|bar}; countdown {to: ISO time or '{path}', label?, style?: timer|relative}, which ticks by itself; icon {symbol: SF Symbol name, size?}; image {url: https}; button {label, symbol?, text?}, which opens your conversation with text drafted; spacer; divider. tone: primary|secondary|accent|positive|negative|warning.",
    "Data: '{path}' in any string reads the data, with dots and numeric indices like '{tasks.0.text}'; a value that is only '{path}' takes the raw number or array. Bind artifactId to keep it fresh: artifact write_data on it, or a schedule_task with that artifactId, updates the widget without publishing again. Inline data changes only when you publish again. Refresh only as often as the data really changes, since every scheduled run spends the user's subscription, and set staleAfterMinutes to that interval so old values look old.",
  ].join(" "),
  parameters: Schema.Struct({
    action: Schema.Literals(["publish", "preview", "list", "delete"]),
    key: Schema.optional(
      BotWidgetKey.annotate({ description: "publish, delete: your id for the widget." }),
    ),
    spec: Schema.optional(
      Schema.Unknown.annotate({ description: "publish, preview: the widget spec object." }),
    ),
  }),
  success: Schema.Struct({
    widget: Schema.optional(BotWidgetReference),
    widgets: Schema.optional(
      Schema.Array(
        Schema.Struct({
          key: BotWidgetKey,
          title: Schema.String,
          updated_at: Schema.String,
          spec: Schema.Unknown,
        }),
      ),
    ),
    supported: Schema.optional(Schema.Boolean),
    preview: Schema.optional(Schema.String),
    missing: Schema.optional(Schema.Array(Schema.String)),
    message: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotWidgets.BotWidgets,
  ],
})
  .annotate(Tool.Title, "Widget")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false);

export const WidgetToolkit = Toolkit.make(WidgetTool);
