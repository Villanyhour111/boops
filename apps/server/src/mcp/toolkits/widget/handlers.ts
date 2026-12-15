import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as BotWidgets from "../../../botWidgets/BotWidgets.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { WidgetToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const UNSUPPORTED =
  "No iPhone with widget support has synced with Boops here. Tell the user widgets need the latest Boops on their iPhone, opened once while connected to this machine; don't publish until then.";

const missingNote = (missing: ReadonlyArray<string>) =>
  missing.length === 0
    ? ""
    : ` These placeholders have no data and render blank: ${missing.join(", ")}. Fix the data or the paths.`;

export const layer = McpToolAccess.toLayer(WidgetToolkit, {
  widget: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const caller = yield* loadCaller();
      yield* assertNotLinked(caller, "make widgets for this machine's user");
      if (caller.caller === undefined) {
        return yield* invalid("Only a bot's own thread can make widgets.");
      }
      const projectId = caller.caller.projectId;
      const widgets = yield* BotWidgets.BotWidgets;
      switch (input.action) {
        case "list": {
          const [list, supported] = yield* Effect.all([
            widgets.listForBot(projectId),
            widgets.supported,
          ]);
          return {
            widgets: list.map((widget) => ({
              key: widget.key,
              title: widget.spec.title,
              updated_at: widget.updatedAt,
              spec: widget.spec,
            })),
            supported,
            message: supported
              ? list.length === 0
                ? "You have no widgets."
                : "Your widgets. Specs omit inline data."
              : UNSUPPORTED,
          };
        }
        case "preview": {
          if (input.spec === undefined) return yield* invalid("preview needs spec.");
          const checked = yield* widgets.check({ projectId, spec: input.spec });
          return {
            preview: checked.preview,
            missing: checked.missing,
            message: `The spec is valid.${missingNote(checked.missing)}`,
          };
        }
        case "publish": {
          if (input.key === undefined) return yield* invalid("publish needs key.");
          if (input.spec === undefined) return yield* invalid("publish needs spec.");
          if (!(yield* widgets.supported)) return yield* invalid(UNSUPPORTED);
          const saved = yield* widgets.publish({ projectId, key: input.key, spec: input.spec });
          return {
            widget: { widgetId: saved.widget.id, key: saved.widget.key, title: saved.spec.title },
            missing: saved.missing,
            message: `Published ${saved.widget.key}. The thread shows its preview card; don't describe it.${missingNote(saved.missing)}`,
          };
        }
        case "delete": {
          if (input.key === undefined) return yield* invalid("delete needs key.");
          const removed = yield* widgets.remove({ projectId, keys: [input.key] });
          return {
            message: removed === 0 ? `You have no widget ${input.key}.` : `Deleted ${input.key}.`,
          };
        }
      }
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "OrchestratorMcpFailure"
          ? error
          : new OrchestratorMcpFailure({
              code: error._tag === "BotWidgetsError" ? "invalid_request" : "orchestration_error",
              message: error.message,
            }),
      ),
    ),
  ),
});
