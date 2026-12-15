import * as Scheduler from "../scheduling/Scheduler.ts";
import * as NodeUtil from "node:util";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it, vi } from "@effect/vitest";
import {
  CommandId,
  type OrchestrationV2ServerCommand,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskError,
  ScheduledTaskId,
  type ScheduledTaskUpsertInput,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as Deferred from "effect/Deferred";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { OrchestratorDispatchError } from "../orchestration-v2/Orchestrator.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";

const isScheduledTaskError = Schema.is(ScheduledTaskError);

const insertRow = (
  sql: SqlClient.SqlClient,
  row: {
    id: string | null;
    next: string | null;
    enabled: number;
    status: string;
    scheduleJson?: string;
    prompt?: string;
    threadId?: string | null;
  },
  now: string,
) =>
  sql`INSERT INTO scheduled_tasks ${sql.insert({
    task_id: row.id,
    title: "task",
    prompt: row.prompt ?? "Run task",
    enabled: row.enabled,
    schedule_json: row.scheduleJson ?? '{"type":"interval","everyMs":60000}',
    project_id: "project:test",
    thread_id: row.threadId === undefined ? "thread:test" : row.threadId,
    workspace_strategy_json: '{"type":"root"}',
    model_selection_json: '{"instanceId":"codex","model":"gpt-5"}',
    runtime_mode: "full-access",
    interaction_mode: "default",
    created_by: "user",
    creation_source: "web",
    created_at: now,
    updated_at: now,
    next_run_at: row.next,
    last_run_at: null,
    last_run_status: row.status,
    last_run_error: null,
    run_count: 0,
  })}`;

it.effect("loads only due tasks and skips corrupt due rows without decoding settled tasks", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = "2026-09-09T12:00:00.000Z";
    const secret = "PROMPT-SECRET-DO-NOT-LOG";
    const credential = "CREDENTIAL-SECRET-DO-NOT-LOG";
    for (const row of [
      { id: "due-now", next: now, enabled: 1, status: "never" },
      { id: "", next: now, enabled: 1, status: "never" },
      { id: "   ", next: now, enabled: 1, status: "never" },
      { id: null, next: now, enabled: 1, status: "never" },
      {
        id: "due-earlier",
        next: "2026-09-09T11:00:00.000Z",
        enabled: 1,
        status: "failed",
      },
      { id: "due-bad-date", next: "", enabled: 1, status: "never" },
      {
        id: "due-corrupt",
        next: now,
        enabled: 1,
        status: "never",
        scheduleJson: "broken",
      },
      {
        id: "due-cred",
        next: now,
        enabled: 1,
        status: "never",
        scheduleJson: `{"type":"interval","everyMs":"${credential}"}`,
      },
      { id: "disabled", next: now, enabled: 0, status: "never", scheduleJson: "broken" },
      {
        id: "future",
        next: "2026-09-09T12:00:00.001Z",
        enabled: 1,
        status: "never",
        scheduleJson: "broken",
      },
      {
        id: "unscheduled",
        next: null,
        enabled: 1,
        status: "never",
        scheduleJson: "broken",
      },
      { id: "running", next: now, enabled: 1, status: "running", scheduleJson: "broken" },
    ]) {
      yield* insertRow(sql, { ...row, prompt: secret }, now);
    }
    const warnings: unknown[] = [];
    const tasks = yield* ScheduledTaskService.listDueTasks(DateTime.makeUnsafe(now)).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make(({ message }) => {
            warnings.push(message);
          }),
        ]),
      ),
    );
    assert.deepEqual(
      tasks.map((task) => task.id),
      ["due-earlier", "due-now"],
    );
    assert.equal(warnings.length, 6);
    const annotations = warnings.map(
      (warning) => (warning as ReadonlyArray<unknown>)[1] as Record<string, unknown>,
    );
    assert.deepEqual(
      annotations.map((annotation) => annotation.taskId),
      ["due-bad-date", null, "", "   ", "due-corrupt", "due-cred"],
    );
    const causes = annotations.map((annotation) => annotation.cause);
    assert.deepEqual(
      causes.map((cause) => (isScheduledTaskError(cause) ? cause.taskId : undefined)),
      [undefined, undefined, undefined, undefined, "due-corrupt", "due-cred"],
    );
    for (const cause of causes) {
      if (cause !== undefined) assert.isTrue(isScheduledTaskError(cause));
    }
    const rendered = NodeUtil.inspect(annotations, { depth: null });
    assert.isFalse(rendered.includes(secret));
    assert.isFalse(rendered.includes(credential));
    const running = yield* sql<{
      last_run_status: string;
    }>`SELECT last_run_status FROM scheduled_tasks WHERE task_id = 'running'`;
    assert.equal(running[0]?.last_run_status, "running");
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "releases interrupted runs on startup and still executes due tasks, skipping corrupt rows",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-09-09T12:00:00.000Z";
      const hugeInterval = '{"type":"interval","everyMs":9000000000000000}';
      for (const row of [
        { id: "stuck-valid", next: now, status: "running" },
        { id: "stuck-corrupt", next: now, status: "running", scheduleJson: "broken" },
        { id: "stuck-huge", next: now, status: "running", scheduleJson: hugeInterval },
        { id: null, next: now, status: "running" },
        { id: "due-bad-date", next: "", status: "never" },
        { id: "due-healthy", next: now, status: "never" },
        { id: "due-huge", next: now, status: "never", scheduleJson: hugeInterval },
        { id: "due-second", next: now, status: "never" },
        { id: "due-third", next: now, status: "never" },
      ]) {
        yield* insertRow(sql, { ...row, enabled: 1 }, now);
      }

      yield* TestClock.setTime(Date.parse(now) + 1_000);
      const dispatched = yield* Ref.make(0);
      const lastDispatched = yield* Deferred.make<void>();
      const releaseLast = yield* Deferred.make<void>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            Layer.provideMerge(
              ScheduledTaskService.layer,
              Layer.mergeAll(
                ManagedPolicy.layerTest(),
                Layer.mock(ThreadManagementService.ThreadManagementService)({
                  // No earlier occurrence is queued.
                  getThreadRecords: () => Effect.succeed({ runs: [] } as never),
                  sendToThread: () =>
                    Ref.updateAndGet(dispatched, (n) => n + 1).pipe(
                      Effect.andThen((n) =>
                        n === 4
                          ? Deferred.succeed(lastDispatched, undefined).pipe(
                              Effect.andThen(Deferred.await(releaseLast)),
                            )
                          : Effect.void,
                      ),
                      Effect.andThen(Effect.die(new Error("test dispatch failure"))),
                    ),
                }),
                Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
                  namedProjectsRoot: "/projects",
                  isScratchProject: () => Effect.succeed(false),
                }),
                Layer.mock(SecretRequests.SecretRequests)({}),
                NodeCrypto.layer,
                Scheduler.layer,
              ),
            ),
          );
          // The poll delays before its first pass; advance the frozen clock once.
          yield* TestClock.adjust("6 seconds");
          yield* Deferred.await(lastDispatched);
          const inflight = yield* sql<{
            last_run_status: string;
          }>`SELECT last_run_status FROM scheduled_tasks WHERE task_id = 'due-third'`;
          assert.equal(inflight[0]?.last_run_status, "running");
          yield* Deferred.succeed(releaseLast, undefined);
        }),
      );

      const rows = yield* sql<{
        task_id: string | null;
        last_run_status: string;
        last_run_error: string | null;
        next_run_at: string | null;
        run_count: number;
      }>`SELECT task_id, last_run_status, last_run_error, next_run_at, run_count
       FROM scheduled_tasks ORDER BY task_id`;
      const byId = new Map(rows.map((row) => [row.task_id, row]));
      assert.equal(rows.length, 9);
      assert.equal(byId.get("stuck-valid")?.last_run_status, "failed");
      assert.isNotNull(byId.get("stuck-valid")?.next_run_at);
      assert.equal(byId.get("stuck-corrupt")?.last_run_status, "failed");
      assert.equal(byId.get(null)?.last_run_status, "failed");
      const stuckHuge = byId.get("stuck-huge");
      assert.equal(stuckHuge?.last_run_status, "failed");
      assert.isNull(stuckHuge?.next_run_at);
      for (const id of ["stuck-valid", "stuck-corrupt", "stuck-huge", null]) {
        const row = byId.get(id);
        assert.equal(row?.last_run_error, "Run was interrupted by a server restart.");
        assert.equal(row?.run_count, 1);
      }
      for (const id of ["due-healthy", "due-huge", "due-second"]) {
        const row = byId.get(id);
        assert.equal(row?.last_run_status, "failed");
        assert.isTrue(row?.last_run_error?.includes("test dispatch failure") === true);
        assert.equal(row?.run_count, 1);
      }
      assert.isNull(byId.get("due-huge")?.next_run_at);
      assert.equal(byId.get("due-bad-date")?.last_run_status, "never");
      assert.equal(byId.get("due-bad-date")?.run_count, 0);
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "treats a next_run_at corrupted before the dispatch re-read as not due instead of defecting the poll",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = "2026-09-09T12:00:00.000Z";
      for (const row of [
        { id: "run-a", next: now, status: "never" },
        { id: "run-b-victim", next: now, status: "never" },
        { id: "run-c", next: now, status: "never" },
        { id: "run-d", next: now, status: "never" },
      ]) {
        yield* insertRow(sql, { ...row, enabled: 1 }, now);
      }
      yield* TestClock.setTime(Date.parse(now) + 1_000);
      const dispatched = yield* Ref.make(0);
      const lastDispatched = yield* Deferred.make<void>();
      const releaseLast = yield* Deferred.make<void>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            Layer.provideMerge(
              ScheduledTaskService.layer,
              Layer.mergeAll(
                ManagedPolicy.layerTest(),
                Layer.mock(ThreadManagementService.ThreadManagementService)({
                  // No earlier occurrence is queued.
                  getThreadRecords: () => Effect.succeed({ runs: [] } as never),
                  sendToThread: () =>
                    Ref.updateAndGet(dispatched, (n) => n + 1).pipe(
                      Effect.andThen((n) =>
                        n === 1
                          ? sql`UPDATE scheduled_tasks
                                SET next_run_at = ''
                                WHERE task_id = 'run-b-victim'`.pipe(Effect.asVoid, Effect.orDie)
                          : n === 3
                            ? Deferred.succeed(lastDispatched, undefined).pipe(
                                Effect.andThen(Deferred.await(releaseLast)),
                              )
                            : Effect.void,
                      ),
                      Effect.andThen(Effect.die(new Error("test dispatch failure"))),
                    ),
                }),
                Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
                  namedProjectsRoot: "/projects",
                  isScratchProject: () => Effect.succeed(false),
                }),
                Layer.mock(SecretRequests.SecretRequests)({}),
                NodeCrypto.layer,
                Scheduler.layer,
              ),
            ),
          );
          yield* TestClock.adjust("6 seconds");
          yield* Deferred.await(lastDispatched);
          assert.equal(yield* Ref.get(dispatched), 3);
          const rows = yield* sql<{
            task_id: string;
            last_run_status: string;
            next_run_at: string | null;
            run_count: number;
          }>`SELECT task_id, last_run_status, next_run_at, run_count
             FROM scheduled_tasks ORDER BY task_id`;
          const byId = new Map(rows.map((row) => [row.task_id, row]));
          const victim = byId.get("run-b-victim");
          assert.equal(victim?.last_run_status, "never");
          assert.equal(victim?.run_count, 0);
          assert.equal(victim?.next_run_at, "");
          for (const id of ["run-a", "run-c"]) {
            const row = byId.get(id);
            assert.equal(row?.last_run_status, "failed");
            assert.equal(row?.run_count, 1);
          }
          yield* Deferred.succeed(releaseLast, undefined);
        }),
      );
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("thread cleanup notifies subscribers and a finishing run cannot recreate the task", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const subscribed = yield* Deferred.make<void>();
    const running = yield* Deferred.make<void>();
    const removed = yield* Deferred.make<void>();
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: () =>
              Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(Effect.die("test dispatch failure")),
              ),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const threadId = ThreadId.make("thread:deleted-during-run");
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:deleted-during-run"),
        title: "Check orchestration",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: ProjectId.make("project:test"),
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      yield* service.subscribeList().pipe(
        Stream.runForEach(({ tasks }) => {
          const current = tasks.find((candidate) => candidate.id === task.id);
          if (current === undefined) return Deferred.succeed(removed, undefined);
          return current.lastRunStatus === "running"
            ? Deferred.succeed(running, undefined)
            : Deferred.succeed(subscribed, undefined);
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      const run = yield* service.runNow({ id: task.id }).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      yield* Deferred.await(running);
      const refused = yield* service.runNow({ id: task.id }).pipe(Effect.flip);
      assert.equal(refused.message, "Schedule task is already running.");
      yield* service.deleteForThread(threadId);
      yield* Deferred.await(removed);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(run);
      assert.lengthOf((yield* service.list()).tasks, 0);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect.each([
  { status: "failed", error: "Weekly usage limit reached" },
  { status: "interrupted", error: "The run was stopped." },
  { status: "cancelled", error: "The run was cancelled." },
] as const)("a run that ends $status after its message was accepted records it", (outcome) =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("project:test");
    const ended = yield* Deferred.make<void>();
    const sent = yield* Ref.make("");
    const run = { id: "run:2", status: outcome.status, rootNodeId: "node:root" };
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: (input) => Ref.set(sent, input.messageId).pipe(Effect.as({} as never)),
            getThreadShell: () => Effect.succeed({ projectId, deletedAt: null } as never),
            getProjectThreadRecords: () =>
              Effect.map(
                Ref.get(sent),
                (userMessageId) =>
                  ({
                    runs: [
                      { id: "run:1", status: "completed", userMessageId: "message:earlier" },
                      { ...run, userMessageId },
                    ],
                    messages: [{ id: userMessageId, runId: "run:2" }],
                    turnItems: [
                      {
                        type: "error",
                        status: "failed",
                        runId: "run:2",
                        nodeId: "node:root",
                        failure: { message: "Weekly usage limit reached" },
                      },
                    ],
                  }) as never,
              ),
            waitForThread: (input) =>
              Deferred.await(ended).pipe(
                Effect.as({
                  threadId: input.threadId,
                  run: { ...run, id: input.runId, userMessageId: "" },
                  timedOut: false,
                } as never),
              ),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:quota"),
        title: "Quota bookkeeping",
        prompt: "Update the notes",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId,
        threadId: ThreadId.make("thread:quota"),
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      yield* service.runNow({ id: task.id });
      const failed = yield* service.subscribeList().pipe(
        Stream.map(({ tasks }) => tasks.find((candidate) => candidate.id === task.id)),
        Stream.filter((current) => current?.lastRunStatus === "failed"),
        Stream.runHead,
        Effect.forkChild,
      );
      yield* Deferred.succeed(ended, undefined);
      const recorded = Option.getOrUndefined(yield* Fiber.join(failed));
      assert.equal(recorded?.lastRunError, outcome.error);
      assert.equal(recorded?.runCount, 1);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a bound run follows its thread when promotion moves it mid-send", () =>
  Effect.gen(function* () {
    const scratch = ProjectId.make("project:scratch");
    const promoted = ProjectId.make("project:promoted");
    const sends = yield* Ref.make<Array<{ projectId: ProjectId; commandId: string }>>([]);
    // Rebind lands first, then the promotion commits between the shell read and the retry.
    const shellProjects = yield* Ref.make([scratch, promoted]);
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: (input) =>
              Ref.updateAndGet(sends, (all) => [
                ...all,
                { projectId: input.projectId, commandId: input.commandId },
              ]).pipe(
                Effect.flatMap((all) =>
                  all.length < 3
                    ? Effect.fail(
                        new ThreadManagementService.ThreadManagementThreadNotFoundError({
                          projectId: input.projectId,
                          threadId: input.threadId,
                        }),
                      )
                    : Effect.succeed({} as never),
                ),
              ),
            getThreadShell: () =>
              Ref.modify(shellProjects, ([next, ...rest]) => [
                { projectId: next ?? promoted } as never,
                rest,
              ]),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Scheduler.layer,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const threadId = ThreadId.make("thread:promoted-during-run");
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:promoted-during-run"),
        title: "Check in",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: promoted,
        threadId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });

      const result = yield* service.runNow({ id: task.id });

      assert.equal(result.threadId, threadId);
      const attempts = yield* Ref.get(sends);
      assert.deepEqual(
        attempts.map((attempt) => attempt.projectId),
        [promoted, scratch, promoted],
      );
      assert.equal(new Set(attempts.map((attempt) => attempt.commandId)).size, 1);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a refused dispatch records its refusal, and opaque causes stay generic", () =>
  Effect.gen(function* () {
    const refusal = "Thread thread:refused was stopped.";
    const refused = (cause: unknown) =>
      new OrchestratorDispatchError({
        commandId: CommandId.make("command:refused"),
        commandType: "message.dispatch",
        cause,
      });
    const generic = refused(undefined).message;
    const cases = [
      [refusal, refusal],
      ["   ", generic],
      [new Error("private-nested-secret"), generic],
    ] as const;
    const failure = yield* Ref.make<unknown>(undefined);
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: () =>
              Effect.succeed({
                projectId: ProjectId.make("project:test"),
                deletedAt: null,
              } as never),
            sendToThread: () =>
              Ref.get(failure).pipe(Effect.flatMap((cause) => Effect.fail(refused(cause)))),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:refused"),
        title: "Refused dispatch",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: ProjectId.make("project:test"),
        threadId: ThreadId.make("thread:refused"),
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });
      for (const [cause, expected] of cases) {
        yield* Ref.set(failure, cause);
        const result = yield* service.runNow({ id: task.id });
        assert.equal(result.task.lastRunStatus, "failed");
        assert.equal(result.task.lastRunError, expected);
      }
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a run interrupted right after it reserves the task does not block the next run", () =>
  Effect.gen(function* () {
    const sends = yield* Ref.make(0);
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest(),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            sendToThread: () => Ref.update(sends, (n) => n + 1).pipe(Effect.as({} as never)),
          }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratchProject: () => Effect.succeed(false),
          }),
          NodeCrypto.layer,
          Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const { task } = yield* service.upsert({
        id: ScheduledTaskId.make("task:interrupted-reservation"),
        title: "Check in",
        prompt: "Check progress",
        enabled: true,
        schedule: { type: "interval", everyMs: 60_000 },
        projectId: ProjectId.make("project:test"),
        threadId: ThreadId.make("thread:bound"),
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
      });

      // The reservation is the first Set.add of the task id; interrupt the run right there.
      const add = Set.prototype.add;
      let interrupted = false;
      const first = yield* Effect.gen(function* () {
        using _reserve = vi.spyOn(Set.prototype, "add").mockImplementation(function (
          this: Set<unknown>,
          value: unknown,
        ) {
          const result = add.call(this, value);
          if (value === task.id && !interrupted) {
            interrupted = true;
            Fiber.getCurrent()?.interruptUnsafe();
          }
          return result;
        });
        return yield* service
          .runNow({ id: task.id })
          .pipe(Effect.forkChild, Effect.flatMap(Fiber.await));
      });
      assert.isTrue(interrupted);
      assert.isTrue(Exit.hasInterrupts(first));

      const second = yield* service.runNow({ id: task.id });
      assert.equal(second.threadId, ThreadId.make("thread:bound"));
      assert.equal(yield* Ref.get(sends), 1);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

const routineDependencies = (
  threadManagement: Partial<ThreadManagementService.ThreadManagementService["Service"]>,
  workers: Map<string, Effect.Effect<void>>,
) =>
  Layer.mergeAll(
    ManagedPolicy.layerTest(),
    Layer.mock(ThreadManagementService.ThreadManagementService)({
      getThreadRecords: () => Effect.succeed({ runs: [] } as never),
      ...threadManagement,
    }),
    Layer.mock(SecretRequests.SecretRequests)({}),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
      namedProjectsRoot: "/projects",
      isScratchProject: () => Effect.succeed(false),
    }),
    NodeCrypto.layer,
    Layer.succeed(Scheduler.Scheduler, {
      register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
        Effect.gen(function* () {
          const context = yield* Effect.context<R>();
          workers.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
        }),
    }),
  );

const routineModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
};

it.effect("every trigger kind queues the prompt into the routine's thread with its label", () =>
  Effect.gen(function* () {
    const start = DateTime.makeZonedUnsafe(
      { year: 2026, month: 7, day: 1, hour: 9, minute: 0, second: 0, millisecond: 0 },
      { timeZone: DateTime.zoneMakeLocal(), adjustForTimeZone: true },
    );
    yield* TestClock.setTime(DateTime.toEpochMillis(start));
    const sent = yield* Ref.make<ReadonlyArray<ThreadManagementService.ThreadManagementSendInput>>(
      [],
    );
    const workers = new Map<string, Effect.Effect<void>>();
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        routineDependencies(
          {
            sendToThread: (input) =>
              Ref.update(sent, (all) => [...all, input]).pipe(Effect.as({} as never)),
          },
          workers,
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const sql = yield* SqlClient.SqlClient;
      const projectId = ProjectId.make("project:bot");
      const threadId = ThreadId.make("thread:bot");
      const save = (title: string, schedule: ScheduledTaskUpsertInput["schedule"]) =>
        service.upsert({
          id: ScheduledTaskId.make(`task:${title}`),
          title,
          prompt: `Run ${title}`,
          enabled: true,
          schedule,
          projectId,
          threadId,
          workspaceStrategy: { type: "root" },
          modelSelection: routineModelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
        });
      yield* save("Every minute", { type: "interval", everyMs: 60_000 });
      yield* save("Morning", { type: "fixed_time", timeOfDay: "9:01" });
      yield* save("Once", {
        type: "once",
        runAt: DateTime.formatIso(DateTime.add(start, { minutes: 1 })),
      });
      const manual = yield* save("By hand", { type: "interval", everyMs: 3_600_000 });
      yield* service.runNow({ id: manual.task.id });
      yield* TestClock.adjust("1 minute");
      yield* workers.get("scheduled-tasks")!;

      const byTask = new Map((yield* Ref.get(sent)).map((input) => [input.routine?.taskId, input]));
      for (const [title, trigger] of [
        ["Every minute", "interval"],
        ["Morning", "fixed_time"],
        ["Once", "once"],
        ["By hand", "manual"],
      ] as const) {
        const input = byTask.get(ScheduledTaskId.make(`task:${title}`));
        assert.deepEqual(
          input && {
            threadId: input.threadId,
            text: input.text,
            mode: input.mode,
            routine: input.routine,
            sessionRollover: input.sessionRollover,
          },
          {
            threadId,
            text: `Run ${title}`,
            mode: "queue",
            routine: { taskId: ScheduledTaskId.make(`task:${title}`), name: title, trigger },
            sessionRollover: undefined,
          },
          title,
        );
      }
      assert.equal(byTask.size, 4);

      // A task saved before routines required a thread fails visibly instead of starting one.
      const now = DateTime.formatIso(DateTime.toUtc(yield* DateTime.now));
      yield* insertRow(
        sql,
        { id: "task:no-thread", next: null, enabled: 1, status: "never", threadId: null },
        now,
      );
      const orphan = yield* service.runNow({ id: ScheduledTaskId.make("task:no-thread") });
      assert.isNull(orphan.threadId);
      assert.equal(orphan.task.lastRunStatus, "failed");
      assert.include(orphan.task.lastRunError, "no target thread");
      assert.equal((yield* Ref.get(sent)).length, 4);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "ensureDefaultHeartbeat runs one editable Heartbeat in the bot's own background thread",
  () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("project:bot");
      const mainThreadId = ThreadId.make("thread:bot");
      const otherThreadId = ThreadId.make("thread:elsewhere");
      const heartbeatThreadId = ScheduledTaskService.heartbeatThreadId(projectId);
      const created = yield* Ref.make<ReadonlyArray<OrchestrationV2ServerCommand>>([]);
      const sent = yield* Ref.make<
        ReadonlyArray<ThreadManagementService.ThreadManagementSendInput>
      >([]);
      const shell = (id: ThreadId, inProject: ProjectId) =>
        ({
          id,
          projectId: inProject,
          deletedAt: null,
          modelSelection: routineModelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
        }) as never;
      const layer = ScheduledTaskService.layer.pipe(
        Layer.provide(
          routineDependencies(
            {
              getThreadShell: (id) =>
                id === mainThreadId
                  ? Effect.succeed(shell(id, projectId))
                  : id === otherThreadId
                    ? Effect.succeed(shell(id, ProjectId.make("project:other")))
                    : Ref.get(created).pipe(
                        Effect.map((commands) =>
                          commands.some(
                            (command) =>
                              command.type === "thread.create" && command.threadId === id,
                          )
                            ? shell(id, projectId)
                            : null,
                        ),
                      ),
              dispatch: (command) =>
                Ref.update(created, (all) => [...all, command]).pipe(Effect.as({} as never)),
              sendToThread: (input) =>
                Ref.update(sent, (all) => [...all, input]).pipe(Effect.as({} as never)),
            },
            new Map(),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const misplaced = yield* service
          .ensureDefaultHeartbeat({ projectId, mainThreadId: otherThreadId })
          .pipe(Effect.flip);
        assert.include(misplaced.message, "not in this project");

        const { task } = yield* service.ensureDefaultHeartbeat({ projectId, mainThreadId });
        assert.deepInclude(task, {
          title: "Heartbeat",
          prompt: ScheduledTaskService.DEFAULT_HEARTBEAT_PROMPT,
          enabled: true,
          schedule: { type: "interval", everyMs: 6 * 60 * 60 * 1000 },
          projectId,
          threadId: heartbeatThreadId,
          runtimeMode: "approval-required",
        });
        assert.isNotNull(task.nextRunAt);
        assert.deepEqual(
          (yield* Ref.get(created)).map((command) =>
            command.type === "thread.create"
              ? [command.threadId, command.projectId, command.title, command.createdBy]
              : command.type,
          ),
          [[heartbeatThreadId, projectId, "Heartbeat", "system"]],
        );

        const again = yield* service.ensureDefaultHeartbeat({ projectId, mainThreadId });
        assert.equal(again.task.id, task.id);
        assert.lengthOf((yield* service.list()).tasks, 1);
        assert.lengthOf(yield* Ref.get(created), 1);

        // A run lands in the heartbeat thread, asks for card upkeep, and its session ends with it.
        yield* service.runNow({ id: task.id });
        assert.deepEqual(
          (yield* Ref.get(sent)).map((input) => [
            input.threadId,
            input.text,
            input.sessionRollover,
          ]),
          [
            [
              heartbeatThreadId,
              `${ScheduledTaskService.DEFAULT_HEARTBEAT_PROMPT}\n\n${ScheduledTaskService.HEARTBEAT_HOME_FEED_NOTE}`,
              { reason: "heartbeat" },
            ],
          ],
        );

        // A heartbeat made when it ran in the main conversation moves, prompt and all.
        const legacyPrompt =
          "Heartbeat. Check your memory notes and the commitments you made to the user, and do anything that is due. Tell the user only what needs them; if nothing does, reply in one short line.";
        yield* service.upsert({
          ...task,
          threadId: mainThreadId,
          prompt: legacyPrompt,
          requireExisting: true,
        });
        yield* service.moveRoutinesOffConversations({ projectId, mainThreadId });
        const [moved] = (yield* service.list()).tasks;
        assert.deepInclude(moved, {
          threadId: heartbeatThreadId,
          prompt: ScheduledTaskService.DEFAULT_HEARTBEAT_PROMPT,
        });

        // An edit survives later calls; a renamed one is the user's and stays where they put it.
        yield* service.upsert({
          ...task,
          threadId: mainThreadId,
          title: "Slow heartbeat",
          schedule: { type: "interval", everyMs: 12 * 60 * 60 * 1000 },
          requireExisting: true,
        });
        yield* service.moveRoutinesOffConversations({ projectId, mainThreadId });
        const edited = yield* service.ensureDefaultHeartbeat({ projectId, mainThreadId });
        assert.deepInclude(edited.task, { title: "Slow heartbeat", threadId: mainThreadId });
        assert.lengthOf((yield* service.list()).tasks, 1);

        yield* service.delete({ id: task.id });
        assert.lengthOf((yield* service.list()).tasks, 0);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("a bot's routine runs in its own background thread, out of its conversations", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("project:test");
    const mainThreadId = ThreadId.make("thread:bot");
    const helperThreadId = ThreadId.make("thread:helper");
    const created = yield* Ref.make<ReadonlyArray<OrchestrationV2ServerCommand>>([]);
    const sent = yield* Ref.make<ReadonlyArray<ThreadManagementService.ThreadManagementSendInput>>(
      [],
    );
    const shell = (
      id: ThreadId,
      lineage: object = { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    ) =>
      ({
        id,
        projectId,
        deletedAt: null,
        lineage,
        modelSelection: routineModelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
      }) as never;
    const layer = ScheduledTaskService.layer.pipe(
      Layer.provide(
        routineDependencies(
          {
            getThreadShell: (id) =>
              id === mainThreadId
                ? Effect.succeed(shell(id))
                : id === helperThreadId
                  ? Effect.succeed(
                      shell(id, {
                        rootThreadId: mainThreadId,
                        parentThreadId: mainThreadId,
                        relationshipToParent: "subagent",
                      }),
                    )
                  : Ref.get(created).pipe(
                      Effect.map((commands) =>
                        commands.some(
                          (command) => command.type === "thread.create" && command.threadId === id,
                        )
                          ? shell(id)
                          : null,
                      ),
                    ),
            dispatch: (command) =>
              Ref.update(created, (all) => [...all, command]).pipe(Effect.as({} as never)),
            sendToThread: (input) =>
              Ref.update(sent, (all) => [...all, input]).pipe(Effect.as({} as never)),
          },
          new Map(),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const service = yield* ScheduledTaskService.ScheduledTaskService;
      const sql = yield* SqlClient.SqlClient;
      const now = DateTime.formatIso(DateTime.toUtc(yield* DateTime.now));
      yield* sql`
        INSERT INTO projection_projects (
          project_id, title, workspace_root, scripts_json, main_thread_id, created_at, updated_at
        ) VALUES (${projectId}, 'Bot', '/tmp/bot', '[]', ${mainThreadId}, ${now}, ${now})
      `;
      const save = (title: string, threadId: ThreadId) =>
        service.upsert({
          id: ScheduledTaskId.make(`task:${title}`),
          title,
          prompt: `Run ${title}`,
          enabled: true,
          schedule: { type: "interval", everyMs: 3_600_000 },
          projectId,
          threadId,
          workspaceStrategy: { type: "root" },
          modelSelection: routineModelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
        });

      const checkIn = yield* save("Check-in", mainThreadId);
      const routineThreadId = ThreadId.make("routine:task:Check-in");
      assert.equal(checkIn.task.threadId, routineThreadId);
      yield* save("Check-in", mainThreadId);
      assert.deepEqual(
        (yield* Ref.get(created)).map((command) =>
          command.type === "thread.create"
            ? [command.threadId, command.title, command.createdBy]
            : command.type,
        ),
        [[routineThreadId, "Check-in", "system"]],
      );

      // A run tells the agent the user does not read this thread, and keeps its context.
      yield* service.runNow({ id: checkIn.task.id });
      assert.deepEqual(
        (yield* Ref.get(sent)).map((input) => [input.threadId, input.text, input.sessionRollover]),
        [
          [
            routineThreadId,
            `Run Check-in\n\n${ScheduledTaskService.ROUTINE_THREAD_NOTE}`,
            undefined,
          ],
        ],
      );

      // A routine aimed at background work stays there.
      const helper = yield* save("Helper", helperThreadId);
      assert.equal(helper.task.threadId, helperThreadId);

      // One saved into the conversation before this moves on startup.
      yield* insertRow(
        sql,
        { id: "task:legacy", next: null, enabled: 1, status: "never", threadId: mainThreadId },
        now,
      );
      yield* service.moveRoutinesOffConversations({ projectId, mainThreadId });
      const legacy = (yield* service.list()).tasks.find((task) => task.id === "task:legacy");
      assert.equal(legacy?.threadId, ThreadId.make("routine:task:legacy"));
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
