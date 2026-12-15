/**
 * Home Screen widgets bots build: a declarative spec of native blocks, optionally reading an
 * artifact's data. The phone's widget extension renders the spec; this service stores specs,
 * resolves and prunes the data they read, and tells bots whether an app that renders them exists.
 */
import {
  ArtifactId,
  BOT_WIDGET_CLIENT_SUPPORT_WINDOW_DAYS,
  BOT_WIDGET_MAX_PER_BOT,
  BOT_WIDGET_MAX_PER_ENVIRONMENT,
  BOT_WIDGET_MAX_SENT_DATA_CHARS,
  BOT_WIDGET_SPEC_VERSION,
  type BotWidget,
  type BotWidgetId,
  type BotWidgetKey,
  BotWidgetSpec,
  BotWidgetsError,
  type BotWidgetsSnapshot,
  type BotWidgetsToggleInput,
  type ProjectId,
} from "@t3tools/contracts";
import {
  missingPaths,
  placeholderPaths,
  previewText,
  pruneData,
  readPath,
  specProblems,
} from "@t3tools/shared/botWidgets";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as Artifacts from "../artifacts/Artifacts.ts";
import * as ProjectService from "../project/ProjectService.ts";

export interface BotWidgetCheck {
  readonly spec: BotWidgetSpec;
  /** The layouts as text with the data filled in. */
  readonly preview: string;
  /** Placeholders the data does not have, which render blank. */
  readonly missing: ReadonlyArray<string>;
}

export class BotWidgets extends Context.Service<
  BotWidgets,
  {
    /** Every active bot's widgets now, then again after any change to them or their data. */
    readonly subscribe: (input: {
      readonly renderer: number;
    }) => Stream.Stream<BotWidgetsSnapshot, BotWidgetsError>;
    /** The same snapshots, for the server itself: reading them says nothing about apps. */
    readonly observe: Stream.Stream<BotWidgetsSnapshot, BotWidgetsError>;
    /** Whether an app that renders widgets synced recently. */
    readonly supported: Effect.Effect<boolean, BotWidgetsError>;
    readonly listForBot: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<BotWidget>, BotWidgetsError>;
    /** Validates a spec and renders it as text without saving. */
    readonly check: (input: {
      readonly projectId: ProjectId;
      readonly spec: unknown;
    }) => Effect.Effect<BotWidgetCheck, BotWidgetsError>;
    /** Adds a widget, or updates the bot's widget with the same key. */
    readonly publish: (input: {
      readonly projectId: ProjectId;
      readonly key: BotWidgetKey;
      readonly spec: unknown;
    }) => Effect.Effect<BotWidgetCheck & { readonly widget: BotWidget }, BotWidgetsError>;
    /** Deletes the bot's widgets with these keys; returns how many existed. */
    readonly remove: (input: {
      readonly projectId: ProjectId;
      readonly keys: ReadonlyArray<BotWidgetKey>;
    }) => Effect.Effect<number, BotWidgetsError>;
    /** The user deletes a widget from the app. */
    readonly removeById: (widgetId: BotWidgetId) => Effect.Effect<void, BotWidgetsError>;
    /** The user ticks a checklist item; it saves to the data the checklist reads. */
    readonly toggle: (input: BotWidgetsToggleInput) => Effect.Effect<void, BotWidgetsError>;
  }
>()("boops/botWidgets/BotWidgets") {}

interface WidgetRow {
  readonly widget_id: string;
  readonly project_id: string;
  readonly widget_key: string;
  readonly spec_json: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly data_json: string | null;
  readonly data_revision: number | null;
  readonly data_updated_at: string | null;
}

const failure = (message: string) => (cause: unknown) => new BotWidgetsError({ message, cause });
const invalid = (message: string) => new BotWidgetsError({ message });
const isBotWidgetsError = Schema.is(BotWidgetsError);

const decodeSpec = Schema.decodeUnknownEffect(BotWidgetSpec);
const decodeStoredSpec = Schema.decodeUnknownOption(Schema.fromJsonString(BotWidgetSpec));
const encodeSpec = Schema.encodeEffect(Schema.fromJsonString(BotWidgetSpec));
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const parseJson = (json: string | null): unknown => {
  if (json === null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

const iso = (value: DateTime.DateTime) => DateTime.formatIso(DateTime.toUtc(value));
const later = (a: string, b: string | null) =>
  b !== null && Date.parse(b) > Date.parse(a) ? b : a;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectService.ProjectService;
  const artifacts = yield* Artifacts.Artifacts;
  const random = yield* SecureRandom.SecureRandom;
  const changes = yield* PubSub.unbounded<void>();
  const notify = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

  const selectRows = (where: { readonly projectId?: ProjectId; readonly widgetId?: string }) =>
    sql<WidgetRow>`
      SELECT w.*, a.data_json, a.data_revision, a.data_updated_at
      FROM bot_widgets w
      LEFT JOIN artifacts a
        ON a.artifact_id = json_extract(w.spec_json, '$.artifactId') AND a.project_id = w.project_id
      WHERE ${where.projectId === undefined ? sql`1 = 1` : sql`w.project_id = ${where.projectId}`}
        AND ${where.widgetId === undefined ? sql`1 = 1` : sql`w.widget_id = ${where.widgetId}`}
      ORDER BY w.updated_at DESC
    `.pipe(NodeSqliteClient.readOnly, Effect.mapError(failure("Could not read the widgets.")));

  const fullData = (row: WidgetRow, spec: BotWidgetSpec): unknown =>
    spec.artifactId === undefined ? (spec.data ?? null) : parseJson(row.data_json);

  const toWidget = (row: WidgetRow): BotWidget | null => {
    const spec = decodeStoredSpec(row.spec_json);
    if (Option.isNone(spec)) return null;
    const data = fullData(row, spec.value);
    const pruned =
      data === null ? null : JSON.stringify(pruneData(data, placeholderPaths(spec.value)));
    // The widget can still render its layout when its data is too large to send.
    const dataJson =
      pruned !== null && pruned.length <= BOT_WIDGET_MAX_SENT_DATA_CHARS ? pruned : null;
    const { data: _, ...specWithoutData } = spec.value;
    return {
      id: row.widget_id as BotWidgetId,
      projectId: row.project_id as ProjectId,
      key: row.widget_key as BotWidgetKey,
      spec: specWithoutData,
      dataJson,
      dataRevision: spec.value.artifactId === undefined ? null : row.data_revision,
      createdAt: row.created_at,
      updatedAt: later(row.updated_at, row.data_updated_at),
    };
  };

  const activeBots = projects.listShells().pipe(
    Effect.map((shells) => new Set(shells.filter((s) => s.archivedAt == null).map((s) => s.id))),
    Effect.mapError(failure("Could not read the bots.")),
  );

  const readSnapshot = Effect.gen(function* () {
    const [rows, active] = yield* Effect.all([selectRows({}), activeBots]);
    return {
      widgets: rows.flatMap((row) =>
        active.has(row.project_id as ProjectId) ? (toWidget(row) ?? []) : [],
      ),
    } satisfies BotWidgetsSnapshot;
  });

  const recordClient = Effect.fn("BotWidgets.recordClient")(function* (renderer: number) {
    const now = iso(yield* DateTime.now);
    yield* sql`
      INSERT INTO bot_widget_state (id, renderer, last_client_at) VALUES (1, ${renderer}, ${now})
      ON CONFLICT (id) DO UPDATE SET
        renderer = MAX(renderer, excluded.renderer),
        last_client_at = excluded.last_client_at
    `.pipe(Effect.mapError(failure("Could not record the widget app.")));
  });

  const observe: BotWidgets["Service"]["observe"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before the first read so no change between them is missed.
      const signals = yield* PubSub.subscribe(changes);
      const dataSignals = yield* artifacts.subscribeDataChanges;
      return Stream.concat(
        Stream.fromEffect(readSnapshot),
        Stream.merge(
          Stream.fromSubscription(signals),
          Stream.fromSubscription(dataSignals).pipe(Stream.as(undefined)),
        ).pipe(Stream.mapEffect(() => readSnapshot)),
      ).pipe(
        Stream.changesWith((previous, next) => JSON.stringify(previous) === JSON.stringify(next)),
      );
    }),
  );

  const subscribe: BotWidgets["Service"]["subscribe"] = ({ renderer }) =>
    Stream.unwrap(recordClient(renderer).pipe(Effect.as(observe)));

  const supported: BotWidgets["Service"]["supported"] = Effect.gen(function* () {
    const [state] = yield* sql<{ readonly last_client_at: string }>`
      SELECT last_client_at FROM bot_widget_state WHERE id = 1
    `.pipe(Effect.mapError(failure("Could not read the widget app state.")));
    if (state === undefined) return false;
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    return (
      nowMs - Date.parse(state.last_client_at) < BOT_WIDGET_CLIENT_SUPPORT_WINDOW_DAYS * 86_400_000
    );
  });

  const listForBot: BotWidgets["Service"]["listForBot"] = Effect.fn("BotWidgets.listForBot")(
    function* (projectId) {
      return (yield* selectRows({ projectId })).flatMap((row) => toWidget(row) ?? []);
    },
  );

  const readArtifactData = (projectId: ProjectId, artifactId: string) =>
    sql<{ readonly data_json: string }>`
      SELECT data_json FROM artifacts WHERE artifact_id = ${artifactId} AND project_id = ${projectId}
    `.pipe(NodeSqliteClient.readOnly, Effect.mapError(failure("Could not read the artifact.")));

  const check: BotWidgets["Service"]["check"] = Effect.fn("BotWidgets.check")(function* (input) {
    const withVersion =
      input.spec !== null && typeof input.spec === "object" && !("v" in input.spec)
        ? { v: BOT_WIDGET_SPEC_VERSION, ...input.spec }
        : input.spec;
    const spec = yield* decodeSpec(withVersion).pipe(
      Effect.mapError((error) =>
        invalid(`The spec does not match the widget format: ${error.message}`),
      ),
    );
    const problems = specProblems(spec);
    if (problems.length > 0) return yield* invalid(problems.join(" "));
    let data: unknown = spec.data ?? null;
    if (spec.artifactId !== undefined) {
      const [row] = yield* readArtifactData(input.projectId, spec.artifactId);
      if (row === undefined) {
        return yield* invalid(
          `No artifact ${spec.artifactId} in this bot. List your artifacts to find its id.`,
        );
      }
      data = parseJson(row.data_json);
    }
    return { spec, preview: previewText(spec, data), missing: missingPaths(spec, data) };
  });

  const publish: BotWidgets["Service"]["publish"] = Effect.fn("BotWidgets.publish")(
    function* (input) {
      const checked = yield* check(input);
      const now = iso(yield* DateTime.now);
      const specJson = yield* encodeSpec(checked.spec).pipe(
        Effect.mapError(failure("Could not save the widget.")),
      );
      const id = `widget-${yield* random.uuidV4().pipe(Effect.mapError(failure("Could not save the widget.")))}`;
      const active = yield* activeBots;
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const existing = yield* sql<{
              readonly project_id: string;
              readonly widget_key: string;
            }>`
              SELECT project_id, widget_key FROM bot_widgets
            `;
            const isNew = !existing.some(
              (row) => row.project_id === input.projectId && row.widget_key === input.key,
            );
            if (isNew) {
              const own = existing.filter((row) => row.project_id === input.projectId).length;
              if (own >= BOT_WIDGET_MAX_PER_BOT) {
                return yield* invalid(
                  `You have ${own} widgets, the most a bot may have. Update one by its key or remove one first.`,
                );
              }
              const all = existing.filter((row) => active.has(row.project_id as ProjectId)).length;
              if (all >= BOT_WIDGET_MAX_PER_ENVIRONMENT) {
                return yield* invalid(
                  `The user already has ${all} bot widgets, the most Boops keeps. Ask which one to replace.`,
                );
              }
            }
            yield* sql`
              INSERT INTO bot_widgets (widget_id, project_id, widget_key, spec_json, created_at, updated_at)
              VALUES (${id}, ${input.projectId}, ${input.key}, ${specJson}, ${now}, ${now})
              ON CONFLICT (project_id, widget_key) DO UPDATE SET
                spec_json = excluded.spec_json,
                updated_at = CASE WHEN spec_json = excluded.spec_json THEN updated_at ELSE excluded.updated_at END
            `;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            isBotWidgetsError(cause) ? cause : failure("Could not save the widget.")(cause),
          ),
        );
      const [row] = yield* selectRows({ projectId: input.projectId }).pipe(
        Effect.map((rows) => rows.filter((candidate) => candidate.widget_key === input.key)),
      );
      const widget = row === undefined ? null : toWidget(row);
      if (widget === null) return yield* invalid("Could not read the saved widget.");
      yield* notify;
      return { ...checked, widget };
    },
  );

  const remove: BotWidgets["Service"]["remove"] = Effect.fn("BotWidgets.remove")(function* (input) {
    if (input.keys.length === 0) return 0;
    const removed = yield* sql`
      DELETE FROM bot_widgets
      WHERE project_id = ${input.projectId} AND widget_key IN ${sql.in(input.keys)}
      RETURNING widget_id
    `.pipe(Effect.mapError(failure("Could not remove the widgets.")));
    if (removed.length > 0) yield* notify;
    return removed.length;
  });

  const removeById: BotWidgets["Service"]["removeById"] = Effect.fn("BotWidgets.removeById")(
    function* (widgetId) {
      const removed = yield* sql`
        DELETE FROM bot_widgets WHERE widget_id = ${widgetId} RETURNING widget_id
      `.pipe(Effect.mapError(failure("Could not remove the widget.")));
      if (removed.length > 0) yield* notify;
    },
  );

  /** `data` with item `index` of the array at `path` marked done or not, or null if it has none. */
  const withToggled = (data: unknown, path: string, index: number, done: boolean): unknown => {
    const items = readPath(data, path);
    const item = Array.isArray(items) ? items[index] : undefined;
    if (item === null || typeof item !== "object" || Array.isArray(item)) return null;
    const next = structuredClone(data);
    (readPath(next, path) as Array<Record<string, unknown>>)[index] = { ...item, done };
    return next;
  };

  const toggle: BotWidgets["Service"]["toggle"] = Effect.fn("BotWidgets.toggle")(
    function* (input) {
      const [row] = yield* selectRows({ widgetId: input.widgetId });
      const spec = row === undefined ? Option.none() : decodeStoredSpec(row.spec_json);
      if (row === undefined || Option.isNone(spec))
        return yield* invalid("This widget was removed.");
      if (!placeholderPaths(spec.value).includes(input.path)) {
        return yield* invalid("This widget has no such checklist.");
      }
      const artifactId = spec.value.artifactId;
      if (artifactId === undefined) {
        const next = withToggled(spec.value.data, input.path, input.index, input.done);
        if (next === null) return yield* invalid("That checklist item is gone.");
        const specJson = yield* encodeSpec({ ...spec.value, data: next });
        yield* sql`
          UPDATE bot_widgets SET spec_json = ${specJson}, updated_at = ${iso(yield* DateTime.now)}
          WHERE widget_id = ${input.widgetId}
        `;
        yield* notify;
        return;
      }
      // Read the latest data here, not the widget's possibly older copy, and save from its revision.
      const current = yield* artifacts.readData(ArtifactId.make(artifactId));
      const next = withToggled(parseJson(current.json), input.path, input.index, input.done);
      if (next === null) return yield* invalid("That checklist item is gone.");
      yield* artifacts.writeData({
        artifactId: ArtifactId.make(artifactId),
        revision: current.revision,
        json: yield* encodeJson(next),
      });
    },
    Effect.mapError((cause) =>
      isBotWidgetsError(cause) ? cause : failure("Could not save the checklist.")(cause),
    ),
  );

  return BotWidgets.of({
    subscribe,
    observe,
    supported,
    listForBot,
    check,
    publish,
    remove,
    removeById,
    toggle,
  });
});

export const layer = Layer.effect(BotWidgets, make);
