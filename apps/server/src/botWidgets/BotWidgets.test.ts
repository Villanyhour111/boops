import { assert, it } from "@effect/vitest";
import {
  type ArtifactId,
  BOT_WIDGET_CLIENT_SUPPORT_WINDOW_DAYS,
  BOT_WIDGET_MAX_PER_BOT,
  BotWidgetKey,
  type BotWidgetsSnapshot,
  ProjectId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Artifacts from "../artifacts/Artifacts.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as BotWidgets from "./BotWidgets.ts";

const bot = ProjectId.make("bot-1");
const archivedBot = ProjectId.make("bot-2");
const key = (value: string) => BotWidgetKey.make(value);
const START = Date.parse("2026-12-15T12:00:00Z");

const scoreSpec = {
  title: "Pickleball",
  artifactId: "scores",
  layouts: { small: { type: "metric", value: "{us}", label: "Us vs {them}" } },
};

const run = <A, E>(
  body: Effect.Effect<A, E, BotWidgets.BotWidgets | Artifacts.Artifacts | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    const shells = [
      { id: bot, title: "Bot", archivedAt: null },
      { id: archivedBot, title: "Old", archivedAt: "2026-01-01T00:00:00.000Z" },
    ];
    const artifacts = Layer.effect(
      Artifacts.Artifacts,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const changes = yield* PubSub.unbounded<ArtifactId>();
        return Artifacts.Artifacts.of({
          readData: (artifactId: ArtifactId) =>
            sql<{ readonly revision: number; readonly json: string }>`
              SELECT data_revision AS revision, data_json AS json FROM artifacts
              WHERE artifact_id = ${artifactId}
            `.pipe(
              Effect.map((rows) => rows[0]!),
              Effect.orDie,
            ),
          writeData: ({
            artifactId,
            revision,
            json,
          }: {
            readonly artifactId: ArtifactId;
            readonly revision: number;
            readonly json: string;
          }) =>
            sql`
              UPDATE artifacts SET data_json = ${json}, data_revision = data_revision + 1
              WHERE artifact_id = ${artifactId} AND data_revision = ${revision}
            `.pipe(
              Effect.andThen(PubSub.publish(changes, artifactId)),
              Effect.as(revision + 1),
              Effect.orDie,
            ),
          subscribeDataChanges: PubSub.subscribe(changes),
        } as never);
      }),
    );
    const layer = BotWidgets.layer.pipe(
      Layer.provideMerge(artifacts),
      Layer.provideMerge(
        Layer.mergeAll(
          SqlitePersistence.layerMemory,
          SecureRandom.layerWebCrypto,
          Layer.mock(ProjectService.ProjectService)({
            listShells: () => Effect.succeed(shells as never),
          }),
        ),
      ),
    );
    return yield* body.pipe(Effect.provide(layer));
  });

const addArtifact = (artifactId: string, data: unknown, projectId = bot) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO artifacts (artifact_id, project_id, title, created_at, updated_at, data_json)
      VALUES (${artifactId}, ${projectId}, 'Scores', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', ${JSON.stringify(data)})
    `;
  });

it.effect("publishing a key again updates the widget in place, up to a per-bot cap", () =>
  run(
    Effect.gen(function* () {
      const widgets = yield* BotWidgets.BotWidgets;
      const spec = (title: string) => ({
        title,
        layouts: { small: { type: "text", text: title } },
      });
      const first = yield* widgets.publish({ projectId: bot, key: key("w0"), spec: spec("A") });
      const again = yield* widgets.publish({ projectId: bot, key: key("w0"), spec: spec("B") });
      assert.strictEqual(again.widget.id, first.widget.id);
      assert.strictEqual(again.widget.spec.title, "B");
      for (let index = 1; index < BOT_WIDGET_MAX_PER_BOT; index += 1) {
        yield* widgets.publish({ projectId: bot, key: key(`w${index}`), spec: spec("C") });
      }
      const over = yield* widgets
        .publish({ projectId: bot, key: key("extra"), spec: spec("D") })
        .pipe(Effect.flip);
      assert.include(over.message, "Update one by its key");
      assert.strictEqual((yield* widgets.listForBot(bot)).length, BOT_WIDGET_MAX_PER_BOT);
    }),
  ),
);

it.effect("rejects specs the renderer cannot save from, and artifacts of other bots", () =>
  run(
    Effect.gen(function* () {
      const widgets = yield* BotWidgets.BotWidgets;
      yield* addArtifact("theirs", { us: 1 }, archivedBot);
      const literalChecklist = yield* widgets
        .check({
          projectId: bot,
          spec: {
            title: "Todo",
            data: { tasks: [] },
            layouts: { small: { type: "checklist", items: "tasks" } },
          },
        })
        .pipe(Effect.flip);
      assert.include(literalChecklist.message, "checklist items must be one {path}");
      const foreign = yield* widgets
        .check({ projectId: bot, spec: { ...scoreSpec, artifactId: "theirs" } })
        .pipe(Effect.flip);
      assert.include(foreign.message, "No artifact theirs in this bot");
    }),
  ),
);

it.effect("sends only the data a spec reads, and follows the bound artifact's data", () =>
  run(
    Effect.gen(function* () {
      const widgets = yield* BotWidgets.BotWidgets;
      const artifacts = yield* Artifacts.Artifacts;
      yield* addArtifact("scores", { us: 7, them: "Ana", notes: "x".repeat(20_000) });
      const published = yield* widgets.publish({
        projectId: bot,
        key: key("score"),
        spec: scoreSpec,
      });
      assert.deepStrictEqual(published.missing, []);
      assert.include(published.preview, "[metric] 7 (Us vs Ana)");

      const snapshots = yield* Queue.unbounded<BotWidgetsSnapshot>();
      yield* widgets.subscribe({ renderer: 1 }).pipe(
        Stream.runForEach((snapshot) => Queue.offer(snapshots, snapshot)),
        Effect.forkChild,
      );
      const before = yield* Queue.take(snapshots);
      yield* artifacts.writeData({
        artifactId: "scores" as ArtifactId,
        revision: 0,
        json: JSON.stringify({ us: 8, them: "Ana", notes: "" }),
      });
      const after = yield* Queue.take(snapshots);
      assert.deepStrictEqual(JSON.parse(before.widgets[0]!.dataJson!), { us: 7, them: "Ana" });
      assert.deepStrictEqual(JSON.parse(after.widgets[0]!.dataJson!), { us: 8, them: "Ana" });
      assert.strictEqual(after.widgets[0]!.dataRevision, 1);
    }),
  ),
);

it.effect("a checklist tap saves to the bound artifact from its latest revision", () =>
  run(
    Effect.gen(function* () {
      const widgets = yield* BotWidgets.BotWidgets;
      const sql = yield* SqlClient.SqlClient;
      yield* addArtifact("todo", {
        tasks: [
          { text: "Milk", done: false },
          { text: "Eggs", done: false },
        ],
      });
      const { widget } = yield* widgets.publish({
        projectId: bot,
        key: key("todo"),
        spec: {
          title: "Groceries",
          artifactId: "todo",
          layouts: { small: { type: "checklist", items: "{tasks}" } },
        },
      });
      yield* widgets.toggle({ widgetId: widget.id, path: "tasks", index: 1, done: true });
      const [row] = yield* sql<{ readonly data_json: string }>`
        SELECT data_json FROM artifacts WHERE artifact_id = 'todo'
      `;
      assert.deepStrictEqual(JSON.parse(row!.data_json).tasks, [
        { text: "Milk", done: false },
        { text: "Eggs", done: true },
      ]);
      const unknownPath = yield* widgets
        .toggle({ widgetId: widget.id, path: "other", index: 0, done: true })
        .pipe(Effect.flip);
      assert.include(unknownPath.message, "no such checklist");
    }),
  ),
);

it.effect("bots can offer widgets only after a renderer synced recently", () =>
  run(
    Effect.gen(function* () {
      const widgets = yield* BotWidgets.BotWidgets;
      assert.isFalse(yield* widgets.supported);
      yield* widgets.subscribe({ renderer: 1 }).pipe(Stream.take(1), Stream.runDrain);
      assert.isTrue(yield* widgets.supported);
      yield* TestClock.adjust(`${BOT_WIDGET_CLIENT_SUPPORT_WINDOW_DAYS + 1} days`);
      assert.isFalse(yield* widgets.supported);
    }),
  ),
);

it.effect("hides archived bots' widgets from the phone", () =>
  run(
    Effect.gen(function* () {
      const widgets = yield* BotWidgets.BotWidgets;
      const spec = { title: "A", layouts: { small: { type: "text", text: "A" } } };
      yield* widgets.publish({ projectId: bot, key: key("a"), spec });
      yield* widgets.publish({ projectId: archivedBot, key: key("b"), spec });
      const [snapshot] = yield* widgets
        .subscribe({ renderer: 1 })
        .pipe(Stream.take(1), Stream.runCollect);
      assert.deepStrictEqual(
        snapshot!.widgets.map((widget) => widget.projectId),
        [bot],
      );
    }),
  ),
);
