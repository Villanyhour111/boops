import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ARTIFACT_DATA_MAX_LENGTH,
  type Artifact,
  type ArtifactData,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { createAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Artifacts from "./Artifacts.ts";

const bot = ProjectId.make("bot-1");
const otherBot = ProjectId.make("bot-2");
const thread = ThreadId.make("thread-1");

interface ProjectDeleted {
  readonly type: "project.deleted";
  readonly aggregateId: ProjectId;
}

const harness = Effect.gen(function* () {
  const events = yield* Queue.unbounded<ProjectDeleted>();
  const layer = Artifacts.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        SqlitePersistence.layerMemory,
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({ onArtifactDeleted: Effect.void }),
        Layer.mock(HtmlRender.HtmlRender)({
          prepare: (html) => Effect.succeed(`<!--prepared-->${html}`),
          thumbnails: (html) =>
            Effect.succeedSome({
              light: Buffer.from(`light:${html}`).toString("base64"),
              dark: Buffer.from(`dark:${html}`).toString("base64"),
            }),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () => Effect.succeedSome({ deletedAt: null } as never),
        }),
        Layer.mock(Orchestrator.OrchestratorV2)({
          getThreadShell: (threadId) =>
            Effect.succeed(
              threadId === thread ? ({ projectId: bot, deletedAt: null } as never) : null,
            ),
        }),
        Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({
          latestApplicationSequence: Effect.succeed(0),
          streamApplicationEvents: () => Stream.fromQueue(events) as never,
        }),
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "artifacts-test-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  return { events, layer };
});

const run = <A, E>(
  body: (
    events: Queue.Queue<ProjectDeleted>,
  ) => Effect.Effect<
    A,
    E,
    | Artifacts.Artifacts
    | ServerConfig.ServerConfig
    | FileSystem.FileSystem
    | Path.Path
    | Scope.Scope
  >,
) =>
  Effect.gen(function* () {
    const { events, layer } = yield* harness;
    return yield* Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      return yield* body(events);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped);

it.effect("republishing a file adds versions, and read hands back the file to edit", () =>
  run(() =>
    Effect.gen(function* () {
      const artifacts = yield* Artifacts.Artifacts;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const report = path.join(dir, "report.html");
      const publish = (filePath: string, extra: Partial<{ artifactId: Artifact["id"] }> = {}) =>
        artifacts.publishFile({
          projectId: bot,
          threadId: thread,
          filePath,
          title: undefined,
          description: undefined,
          artifactId: extra.artifactId,
        });

      yield* fs.writeFileString(report, "<title>Q3 report</title>v1");
      const first = yield* publish(report);
      assert.strictEqual(first.title, "Q3 report");
      const changes = yield* Queue.unbounded<ArtifactData>();
      yield* artifacts.subscribeData(first.id).pipe(
        Stream.runForEach((data) => Queue.offer(changes, data)),
        Effect.forkScoped,
      );
      assert.deepEqual(yield* Queue.take(changes), { revision: 0, json: "null" });
      const update = { artifactId: first.id, revision: 0, json: '[{"done":true}]' };
      const writes = yield* Effect.forEach(
        [
          { ...update, attachmentId: first.versions[0]!.attachmentId },
          { ...update, json: "[]" },
        ],
        (input) => artifacts.writeData(input).pipe(Effect.option),
        { concurrency: "unbounded" },
      );
      assert.strictEqual(writes.filter((result) => result._tag === "Some").length, 1);
      const saved = yield* Queue.take(changes);
      assert.strictEqual(saved.revision, 1);
      assert.strictEqual(saved.json, writes[0]!._tag === "Some" ? update.json : "[]");
      yield* fs.writeFileString(report, "<title>Q3 report</title>v2");
      assert.isNull(first.pinnedAt);
      yield* artifacts.setPinned({ artifactId: first.id, pinned: true });
      const pinnedAt = (yield* artifacts.get(first.id)).pinnedAt;
      assert.isString(pinnedAt);
      yield* artifacts.setPinned({ artifactId: first.id, pinned: true });
      const second = yield* publish(report);
      assert.strictEqual(second.id, first.id);
      assert.strictEqual(second.pinnedAt, pinnedAt);
      yield* artifacts.setPinned({ artifactId: first.id, pinned: false });
      assert.isNull((yield* artifacts.get(first.id)).pinnedAt);
      yield* artifacts
        .setPinned({ artifactId: "missing" as Artifact["id"], pinned: true })
        .pipe(Effect.flip);
      assert.deepEqual(yield* artifacts.readData(first.id), saved);
      for (const json of ["bad", JSON.stringify("x".repeat(ARTIFACT_DATA_MAX_LENGTH))]) {
        yield* artifacts.writeData({ ...update, revision: 1, json }).pipe(Effect.flip);
      }
      yield* artifacts
        .writeData({ ...update, revision: 1, attachmentId: first.versions[0]!.attachmentId })
        .pipe(Effect.flip);
      assert.deepEqual(yield* artifacts.readData(first.id), saved);
      assert.deepEqual(
        second.versions.map((version) => version.version),
        [1, 2],
      );
      const served = yield* fs.readFileString(
        `${(yield* ServerConfig.ServerConfig).attachmentsDir}/${second.versions[1]!.attachmentId}.html`,
      );
      assert.strictEqual(served, "<!--prepared--><title>Q3 report</title>v2");

      assert.deepEqual(yield* artifacts.source(first.id), { path: report, isOriginal: true });
      // Edited since its last publish: read offers the published copy, not the edit.
      yield* fs.writeFileString(report, "half-done edit");
      const copy = yield* artifacts.source(first.id);
      assert.isFalse(copy.isOriginal);
      assert.strictEqual(yield* fs.readFileString(copy.path), "<title>Q3 report</title>v2");

      // Publishing another file to the artifact moves it to that file.
      const draft = path.join(dir, "draft.html");
      yield* fs.writeFileString(draft, "v3");
      const third = yield* publish(draft, { artifactId: first.id });
      assert.strictEqual(third.versions.length, 3);
      assert.strictEqual(third.title, "Q3 report");
      assert.strictEqual(third.sourcePath, draft);

      const racing = yield* Effect.all([publish(draft), publish(draft)], {
        concurrency: "unbounded",
      });
      assert.deepEqual(racing.map((artifact) => artifact.versions.length).toSorted(), [4, 5]);
      assert.strictEqual((yield* artifacts.list(bot)).length, 1);
      assert.strictEqual((yield* artifacts.list(otherBot)).length, 0);
    }),
  ),
);

it.effect("saves a thread's inline page as is, and only that thread's", () =>
  run(() =>
    Effect.gen(function* () {
      const artifacts = yield* Artifacts.Artifacts;
      const fs = yield* FileSystem.FileSystem;
      const config = yield* ServerConfig.ServerConfig;
      const attachmentId = createAttachmentId(thread, "html")!;
      yield* fs.writeFileString(`${config.attachmentsDir}/${attachmentId}.html`, "<p>chart</p>");

      const saved = yield* artifacts.saveRender({ threadId: thread, attachmentId, title: "Chart" });
      assert.strictEqual(saved.projectId, bot);
      assert.strictEqual(
        yield* fs.readFileString(
          `${config.attachmentsDir}/${saved.versions[0]!.attachmentId}.html`,
        ),
        "<p>chart</p>",
      );

      const foreign = yield* artifacts
        .saveRender({ threadId: ThreadId.make("thread-2"), attachmentId, title: "Chart" })
        .pipe(Effect.flip);
      assert.strictEqual(foreign.message, "That page is no longer available.");
    }),
  ),
);

it.effect(
  "thumbnails are captured after publishing, and deleting an artifact or its bot removes its versions and files",
  () =>
    run((events) =>
      Effect.gen(function* () {
        const artifacts = yield* Artifacts.Artifacts;
        const fs = yield* FileSystem.FileSystem;
        const config = yield* ServerConfig.ServerConfig;
        const page = (projectId: ProjectId) =>
          artifacts.publish({
            projectId,
            threadId: null,
            html: "<p>x</p>",
            sourcePath: null,
            title: "Page",
            description: undefined,
            artifactId: undefined,
          });
        const updates = yield* Queue.unbounded<ReadonlyArray<Artifact>>();
        yield* artifacts.subscribe.pipe(
          Stream.runForEach((list) => Queue.offer(updates, list)),
          Effect.forkScoped,
        );
        assert.deepEqual(yield* Queue.take(updates), []);

        const kept = yield* page(otherBot);
        let thumbnails: { readonly light: string; readonly dark: string } | undefined;
        while (thumbnails === undefined) {
          const listed = (yield* Queue.take(updates)).find((artifact) => artifact.id === kept.id);
          thumbnails = listed?.versions.at(-1)?.thumbnails;
        }
        const thumbnailPath = `${config.attachmentsDir}/${thumbnails.dark}.jpg`;
        assert.strictEqual(yield* fs.readFileString(thumbnailPath), "dark:<!--prepared--><p>x</p>");

        const removed = yield* page(bot);
        const pagePath = `${config.attachmentsDir}/${removed.versions[0]!.attachmentId}.html`;
        yield* artifacts.writeData({ artifactId: removed.id, revision: 0, json: "42" });
        assert.deepEqual(yield* artifacts.readData(kept.id), { revision: 0, json: "null" });
        yield* artifacts.remove(removed.id);
        yield* artifacts.readData(removed.id).pipe(Effect.flip);
        yield* artifacts
          .writeData({ artifactId: removed.id, revision: 1, json: "0" })
          .pipe(Effect.flip);
        assert.isFalse(yield* fs.exists(pagePath));
        assert.isFalse(yield* fs.exists(`${pagePath}.source`));

        yield* Queue.offer(events, { type: "project.deleted", aggregateId: otherBot });
        // Each change pushes the whole list; wait for the bot's artifact to leave it.
        let list = yield* Queue.take(updates);
        while (list.some((artifact) => artifact.id === kept.id)) list = yield* Queue.take(updates);
        assert.deepEqual(list, []);
        assert.isFalse(yield* fs.exists(thumbnailPath));
      }),
    ),
);
