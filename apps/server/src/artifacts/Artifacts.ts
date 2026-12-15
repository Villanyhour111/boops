// @effect-diagnostics nodeBuiltinImport:off
/**
 * Saved HTML pages a bot keeps across its threads. Each version is an `-html` attachment, served
 * like an `html_render` page, with the raw source beside it so an agent can edit and republish.
 */
import {
  type Artifact,
  type ArtifactId,
  type ArtifactData,
  ARTIFACT_DATA_MAX_LENGTH,
  ArtifactsError,
  type ArtifactVersion,
  ARTIFACT_DESCRIPTION_MAX_LENGTH,
  ARTIFACT_SHARE_ROUTE_PREFIX,
  ARTIFACT_TITLE_MAX_LENGTH,
  type ArtifactShare,
  type ArtifactShareVisibility,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import {
  createAttachmentId,
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";

export interface StoredArtifact extends Artifact {
  readonly sourcePath: string | null;
  readonly shareId: string | null;
}

export interface ArtifactSource {
  /** The file to edit: the published file while unchanged since, else the kept copy. */
  readonly path: string;
  readonly isOriginal: boolean;
}

export class Artifacts extends Context.Service<
  Artifacts,
  {
    /** Every bot's artifacts now, then again after any change. */
    readonly subscribe: Stream.Stream<ReadonlyArray<Artifact>, ArtifactsError>;
    readonly readData: (artifactId: ArtifactId) => Effect.Effect<ArtifactData, ArtifactsError>;
    readonly subscribeData: (artifactId: ArtifactId) => Stream.Stream<ArtifactData, ArtifactsError>;
    /** The id of each artifact whose data changes from now on, until the scope closes. */
    readonly subscribeDataChanges: Effect.Effect<
      PubSub.Subscription<ArtifactId>,
      never,
      Scope.Scope
    >;
    readonly writeData: (
      input: ArtifactData & {
        readonly artifactId: ArtifactId;
        readonly attachmentId?: string;
      },
    ) => Effect.Effect<number, ArtifactsError>;
    readonly list: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<StoredArtifact>, ArtifactsError>;
    readonly get: (artifactId: ArtifactId) => Effect.Effect<StoredArtifact, ArtifactsError>;
    /**
     * Adds a version to `artifactId`, else to the bot's artifact published from `sourcePath`,
     * else creates one.
     */
    readonly publish: (input: {
      readonly projectId: ProjectId;
      readonly threadId: ThreadId | null;
      readonly html: string;
      readonly sourcePath: string | null;
      readonly title: string | undefined;
      readonly description: string | undefined;
      readonly artifactId: ArtifactId | undefined;
      /** Already through `HtmlRender.prepare`, as a page saved from a thread is. */
      readonly prepared?: boolean;
    }) => Effect.Effect<StoredArtifact, ArtifactsError | HtmlRender.HtmlRenderPrepareError>;
    /** Keeps a thread's inline `html_render` page as a new artifact of its bot. */
    readonly saveRender: (input: {
      readonly threadId: ThreadId;
      readonly attachmentId: string;
      readonly title: string;
    }) => Effect.Effect<StoredArtifact, ArtifactsError>;
    /** Publishes the HTML file at `filePath`; see `publish`. */
    readonly publishFile: (input: {
      readonly projectId: ProjectId;
      readonly threadId: ThreadId;
      readonly filePath: string;
      readonly title: string | undefined;
      readonly description: string | undefined;
      readonly artifactId: ArtifactId | undefined;
    }) => Effect.Effect<StoredArtifact, ArtifactsError | HtmlRender.HtmlRenderPrepareError>;
    readonly source: (artifactId: ArtifactId) => Effect.Effect<ArtifactSource, ArtifactsError>;
    readonly remove: (artifactId: ArtifactId) => Effect.Effect<void, ArtifactsError>;
    readonly setPinned: (input: {
      readonly artifactId: ArtifactId;
      readonly pinned: boolean;
    }) => Effect.Effect<void, ArtifactsError>;
    /**
     * Shares at `host`, changes who can open the link, or stops sharing. A new share gets a new
     * link; changing visibility keeps it.
     */
    readonly setSharing: (input: {
      readonly artifactId: ArtifactId;
      readonly visibility: ArtifactShareVisibility | null;
      /** The Boops Connect hostname, needed only to start sharing. */
      readonly host: string | null;
    }) => Effect.Effect<ArtifactShare | null, ArtifactsError>;
    readonly findShared: (shareId: string) => Effect.Effect<StoredArtifact | null, ArtifactsError>;
  }
>()("boops/artifacts/Artifacts") {}

const parseData = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const MAX_SOURCE_BYTES = 512_000;

const SHARE_ID_BYTES = 16;
const VISIBILITIES: ReadonlySet<string> = new Set(["public", "private"]);

const failure = (message: string) => (cause: unknown) => new ArtifactsError({ message, cause });
const notFound = (artifactId: string) =>
  new ArtifactsError({ message: `No artifact ${artifactId}. List artifacts to find its id.` });

const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

const TITLE_TAG = /<title[^>]*>([\s\S]*?)<\/title\s*>/i;
const titleFromHtml = (html: string) =>
  TITLE_TAG.exec(html)?.[1]
    ?.replace(/\s+/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
const fileTitle = (path: string | null) =>
  path
    ?.split(/[\\/]/)
    .pop()
    ?.replace(/\.[^.]+$/, "")
    .trim();

interface ArtifactRow {
  readonly artifactId: string;
  readonly projectId: string;
  readonly title: string;
  readonly description: string | null;
  readonly sourcePath: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly pinnedAt: string | null;
  readonly shareId: string | null;
  readonly shareVisibility: string | null;
  readonly shareHost: string | null;
}

interface VersionRow {
  readonly artifactId: string;
  readonly version: number;
  readonly attachmentId: string;
  readonly threadId: string | null;
  readonly sourceSha256: string | null;
  readonly thumbnailLightId: string | null;
  readonly thumbnailDarkId: string | null;
  readonly createdAt: string;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const routines = yield* ScheduledTaskService.ScheduledTaskService;
  const projects = yield* ProjectService.ProjectService;
  const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const changes = yield* PubSub.unbounded<void>();
  // Publishes read the next version before writing it, so two at once would collide.
  const publishLock = yield* Semaphore.make(1);
  const thumbnailQueue = yield* Queue.unbounded<{
    readonly artifactId: string;
    readonly version: number;
    readonly attachmentId: string;
  }>();

  const pagePath = (attachmentId: string) =>
    resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId });
  const sourceCopyPath = (attachmentId: string) => {
    const page = pagePath(attachmentId);
    return page === null ? null : `${page}.source`;
  };

  const toArtifact = (row: ArtifactRow, versions: ReadonlyArray<VersionRow>): StoredArtifact => ({
    id: row.artifactId as ArtifactId,
    projectId: row.projectId as ProjectId,
    title: row.title,
    description: row.description,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    pinnedAt: row.pinnedAt,
    share:
      row.shareId !== null && row.shareHost !== null && VISIBILITIES.has(row.shareVisibility ?? "")
        ? {
            visibility: row.shareVisibility as ArtifactShareVisibility,
            url: `https://${row.shareHost}${ARTIFACT_SHARE_ROUTE_PREFIX}/${row.shareId}`,
          }
        : null,
    sourcePath: row.sourcePath,
    shareId: row.shareId,
    versions: versions.map((version): ArtifactVersion => ({
      version: version.version,
      attachmentId: version.attachmentId,
      threadId: version.threadId as ThreadId | null,
      createdAt: version.createdAt,
      ...(version.thumbnailLightId === null || version.thumbnailDarkId === null
        ? {}
        : { thumbnails: { light: version.thumbnailLightId, dark: version.thumbnailDarkId } }),
    })),
  });

  const selectArtifacts = Effect.fn("Artifacts.select")(
    function* (where: {
      readonly projectId?: string;
      readonly artifactId?: string;
      readonly shareId?: string;
    }) {
      const rows = yield* sql<ArtifactRow>`
        SELECT artifact_id AS "artifactId", project_id AS "projectId", title, description,
          source_path AS "sourcePath", created_at AS "createdAt", updated_at AS "updatedAt",
          pinned_at AS "pinnedAt", share_id AS "shareId", share_visibility AS "shareVisibility",
          share_host AS "shareHost"
        FROM artifacts
        WHERE ${where.projectId === undefined ? sql`1 = 1` : sql`project_id = ${where.projectId}`}
          AND ${where.artifactId === undefined ? sql`1 = 1` : sql`artifact_id = ${where.artifactId}`}
          AND ${where.shareId === undefined ? sql`1 = 1` : sql`share_id = ${where.shareId}`}
        ORDER BY updated_at DESC
      `;
      const versions = yield* sql<VersionRow>`
        SELECT v.artifact_id AS "artifactId", v.version, v.attachment_id AS "attachmentId",
          v.thread_id AS "threadId", v.source_sha256 AS "sourceSha256",
          v.thumbnail_light_id AS "thumbnailLightId", v.thumbnail_dark_id AS "thumbnailDarkId",
          v.created_at AS "createdAt"
        FROM artifact_versions v JOIN artifacts a ON a.artifact_id = v.artifact_id
        WHERE ${where.projectId === undefined ? sql`1 = 1` : sql`a.project_id = ${where.projectId}`}
          AND ${where.artifactId === undefined ? sql`1 = 1` : sql`a.artifact_id = ${where.artifactId}`}
          AND ${where.shareId === undefined ? sql`1 = 1` : sql`a.share_id = ${where.shareId}`}
        ORDER BY v.version
      `;
      const byArtifact = Map.groupBy(versions, (version) => version.artifactId);
      return {
        artifacts: rows.map((row) => toArtifact(row, byArtifact.get(row.artifactId) ?? [])),
        versions: byArtifact,
      };
    },
    NodeSqliteClient.readOnly,
    Effect.mapError(failure("Could not read artifacts.")),
  );

  const list: Artifacts["Service"]["list"] = (projectId) =>
    selectArtifacts({ projectId }).pipe(Effect.map(({ artifacts }) => artifacts));

  const get: Artifacts["Service"]["get"] = Effect.fn("Artifacts.get")(function* (artifactId) {
    const { artifacts } = yield* selectArtifacts({ artifactId });
    const artifact = artifacts[0];
    if (artifact === undefined) return yield* notFound(artifactId);
    return artifact;
  });

  const subscribe: Artifacts["Service"]["subscribe"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before the first read so no change between them is missed.
      const signals = yield* PubSub.subscribe(changes);
      const read = selectArtifacts({}).pipe(
        Effect.map(({ artifacts }) =>
          artifacts.map(({ sourcePath: _, shareId: __, ...artifact }) => artifact),
        ),
      );
      return Stream.concat(
        Stream.fromEffect(read),
        Stream.fromSubscription(signals).pipe(Stream.mapEffect(() => read)),
      );
    }),
  );

  const versionFiles = (version: ArtifactVersion) => [
    version.attachmentId,
    ...(version.thumbnails === undefined
      ? []
      : [version.thumbnails.light, version.thumbnails.dark]),
  ];

  const dataChanges = yield* PubSub.unbounded<ArtifactId>();
  const readData: Artifacts["Service"]["readData"] = Effect.fn("Artifacts.readData")(
    function* (artifactId) {
      const [row] = yield* sql<ArtifactData>`
        SELECT data_revision AS revision, data_json AS json
        FROM artifacts WHERE artifact_id = ${artifactId}
      `.pipe(NodeSqliteClient.readOnly, Effect.mapError(failure("Could not read artifact data.")));
      if (!row) return yield* notFound(artifactId);
      return row;
    },
  );

  const subscribeData: Artifacts["Service"]["subscribeData"] = (artifactId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const signals = yield* PubSub.subscribe(dataChanges);
        return Stream.concat(
          Stream.fromEffect(readData(artifactId)),
          Stream.fromSubscription(signals).pipe(
            Stream.filter((id) => id === artifactId),
            Stream.mapEffect(readData),
          ),
        ).pipe(Stream.changesWith((previous, next) => previous.revision === next.revision));
      }),
    );

  const writeData: Artifacts["Service"]["writeData"] = Effect.fn("Artifacts.writeData")(function* ({
    artifactId,
    attachmentId,
    revision,
    json,
  }) {
    if (json.length > ARTIFACT_DATA_MAX_LENGTH) {
      return yield* new ArtifactsError({ message: "Artifact data exceeds 65,536 characters." });
    }
    yield* parseData(json).pipe(
      Effect.mapError(() => new ArtifactsError({ message: "Artifact data must be valid JSON." })),
    );
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const [updated] = yield* sql<{ readonly revision: number }>`
      UPDATE artifacts SET data_json = ${json}, data_revision = data_revision + 1,
        data_updated_at = ${updatedAt}
      WHERE artifact_id = ${artifactId} AND data_revision = ${revision}
        AND (${attachmentId ?? null} IS NULL OR ${attachmentId ?? null} = (
          SELECT attachment_id FROM artifact_versions WHERE artifact_id = ${artifactId}
          ORDER BY version DESC LIMIT 1
        ))
      RETURNING data_revision AS revision
    `.pipe(Effect.mapError(failure("Could not save artifact data.")));
    if (!updated) {
      return yield* new ArtifactsError({
        message: "The artifact or its data changed. Read the latest version before saving again.",
      });
    }
    yield* PubSub.publish(dataChanges, artifactId);
    return updated.revision;
  }, Effect.uninterruptible);

  const removeFiles = (attachmentIds: ReadonlyArray<string>) =>
    Effect.forEach(
      attachmentIds.flatMap((attachmentId) => {
        const page = pagePath(attachmentId);
        return page === null ? [] : [page, `${page}.source`];
      }),
      (path) => fileSystem.remove(path, { force: true }).pipe(Effect.ignore),
      { discard: true },
    );

  const publish: Artifacts["Service"]["publish"] = Effect.fn("Artifacts.publish")(
    function* (input) {
      const page =
        input.prepared === true
          ? input.html
          : yield* htmlRender.prepare(input.html, { allowViewportHeight: true });
      const existing =
        input.artifactId !== undefined
          ? Option.some(yield* get(input.artifactId))
          : input.sourcePath === null
            ? Option.none()
            : Option.fromNullishOr(
                (yield* list(input.projectId)).find(
                  (artifact) => artifact.sourcePath === input.sourcePath,
                ),
              );
      if (Option.isSome(existing) && existing.value.projectId !== input.projectId) {
        return yield* notFound(existing.value.id);
      }
      const artifactId = Option.match(existing, {
        onNone: () => NodeCrypto.randomUUID() as ArtifactId,
        onSome: (artifact) => artifact.id,
      });
      const title = (
        input.title?.trim() ||
        titleFromHtml(input.html) ||
        Option.getOrUndefined(Option.map(existing, (artifact) => artifact.title)) ||
        fileTitle(input.sourcePath) ||
        "Untitled"
      )
        .slice(0, ARTIFACT_TITLE_MAX_LENGTH)
        .trim();
      const description =
        input.description === undefined
          ? Option.getOrNull(Option.map(existing, (artifact) => artifact.description))
          : input.description.trim().slice(0, ARTIFACT_DESCRIPTION_MAX_LENGTH).trim() || null;
      const version = Option.match(existing, {
        onNone: () => 1,
        onSome: (artifact) => (artifact.versions.at(-1)?.version ?? 0) + 1,
      });

      const attachmentId = createAttachmentId(`artifact-${artifactId}`, "html");
      const filePath =
        attachmentId === null
          ? null
          : resolveAttachmentRelativePath({
              attachmentsDir: config.attachmentsDir,
              relativePath: `${attachmentId}.html`,
            });
      if (attachmentId === null || filePath === null) {
        return yield* new ArtifactsError({ message: "Could not name the artifact's file." });
      }
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* Effect.gen(function* () {
        yield* fileSystem.writeFileString(filePath, page);
        yield* fileSystem.writeFileString(`${filePath}.source`, input.html);
        yield* sql.withTransaction(
          Effect.gen(function* () {
            if (Option.isNone(existing)) {
              yield* sql`
                INSERT INTO artifacts
                  (artifact_id, project_id, title, description, source_path, created_at, updated_at)
                VALUES (${artifactId}, ${input.projectId}, ${title}, ${description},
                  ${input.sourcePath}, ${now}, ${now})
              `;
            } else {
              // Another artifact of this bot may hold the path; the newest publish claims it.
              if (input.sourcePath !== null) {
                yield* sql`
                  UPDATE artifacts SET source_path = NULL
                  WHERE project_id = ${input.projectId} AND source_path = ${input.sourcePath}
                    AND artifact_id != ${artifactId}
                `;
              }
              yield* sql`
                UPDATE artifacts SET title = ${title}, description = ${description},
                  source_path = COALESCE(${input.sourcePath}, source_path), updated_at = ${now}
                WHERE artifact_id = ${artifactId}
              `;
            }
            yield* sql`
              INSERT INTO artifact_versions
                (artifact_id, version, attachment_id, thread_id, source_sha256, created_at)
              VALUES (${artifactId}, ${version}, ${attachmentId}, ${input.threadId},
                ${sha256(input.html)}, ${now})
            `;
          }),
        );
      }).pipe(
        Effect.uninterruptible,
        Effect.onError(() => removeFiles([attachmentId])),
        Effect.mapError(failure("Could not save the artifact.")),
      );
      yield* PubSub.publish(changes, undefined);
      yield* Queue.offer(thumbnailQueue, { artifactId, version, attachmentId });
      return yield* get(artifactId);
    },
    (effect) => publishLock.withPermits(1)(effect),
  );

  const publishFile: Artifacts["Service"]["publishFile"] = Effect.fn("Artifacts.publishFile")(
    function* ({ filePath, ...input }) {
      const unreadable = new ArtifactsError({ message: `Could not read ${filePath}.` });
      const info = yield* fileSystem.stat(filePath).pipe(Effect.mapError(() => unreadable));
      if (info.type !== "File") return yield* unreadable;
      if (Number(info.size) > MAX_SOURCE_BYTES) {
        return yield* new ArtifactsError({
          message: `${filePath} is over ${MAX_SOURCE_BYTES / 1000} KB.`,
        });
      }
      const html = yield* fileSystem
        .readFileString(filePath)
        .pipe(Effect.mapError(() => unreadable));
      return yield* publish({ ...input, html, sourcePath: filePath });
    },
  );

  const saveRender: Artifacts["Service"]["saveRender"] = Effect.fn("Artifacts.saveRender")(
    function* (input) {
      const unknownPage = new ArtifactsError({ message: "That page is no longer available." });
      if (
        !input.attachmentId.endsWith("-html") ||
        parseThreadSegmentFromAttachmentId(input.attachmentId) !==
          toSafeThreadAttachmentSegment(input.threadId)
      ) {
        return yield* unknownPage;
      }
      const thread = yield* orchestrator
        .getThreadShell(input.threadId)
        .pipe(Effect.mapError(failure("Could not read the thread.")));
      const path = pagePath(input.attachmentId);
      if (thread === null || thread.deletedAt !== null || path === null) {
        return yield* unknownPage;
      }
      const html = yield* fileSystem.readFileString(path).pipe(Effect.mapError(() => unknownPage));
      return yield* publish({
        projectId: thread.projectId,
        threadId: input.threadId,
        html,
        sourcePath: null,
        title: input.title,
        description: undefined,
        artifactId: undefined,
        prepared: true,
      }).pipe(
        Effect.catchIf(
          (error): error is HtmlRender.HtmlRenderPrepareError => error._tag !== "ArtifactsError",
          (error) => Effect.fail(new ArtifactsError({ message: error.message })),
        ),
      );
    },
  );

  const source: Artifacts["Service"]["source"] = Effect.fn("Artifacts.source")(
    function* (artifactId) {
      const { versions } = yield* selectArtifacts({ artifactId });
      const artifact = yield* get(artifactId);
      const latest = versions.get(artifactId)?.at(-1);
      if (latest === undefined) return yield* notFound(artifactId);
      if (artifact.sourcePath !== null && latest.sourceSha256 !== null) {
        const current = yield* fileSystem.readFileString(artifact.sourcePath).pipe(Effect.option);
        if (Option.isSome(current) && sha256(current.value) === latest.sourceSha256) {
          return { path: artifact.sourcePath, isOriginal: true };
        }
      }
      const copy = sourceCopyPath(latest.attachmentId);
      if (copy === null) return yield* notFound(artifactId);
      return { path: copy, isOriginal: false };
    },
  );

  const setPinned: Artifacts["Service"]["setPinned"] = Effect.fn("Artifacts.setPinned")(function* ({
    artifactId,
    pinned,
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    // Re-pinning keeps the original pin time, so pin order stays stable.
    const updated = yield* sql<{ readonly artifactId: string }>`
        UPDATE artifacts
        SET pinned_at = ${pinned ? sql`COALESCE(pinned_at, ${now})` : sql`NULL`}
        WHERE artifact_id = ${artifactId}
        RETURNING artifact_id AS "artifactId"
      `.pipe(Effect.mapError(failure("Could not pin the artifact.")));
    if (updated.length === 0) return yield* notFound(artifactId);
    yield* PubSub.publish(changes, undefined);
  });

  const setSharing: Artifacts["Service"]["setSharing"] = Effect.fn("Artifacts.setSharing")(
    function* ({ artifactId, visibility, host }) {
      const current = yield* get(artifactId);
      if (visibility !== null && current.shareId === null && host === null) {
        return yield* new ArtifactsError({
          message: "Link this machine to Boops Connect to share artifacts.",
        });
      }
      const shareId =
        visibility === null
          ? null
          : (current.shareId ?? NodeCrypto.randomBytes(SHARE_ID_BYTES).toString("base64url"));
      yield* sql`
        UPDATE artifacts SET share_id = ${shareId}, share_visibility = ${visibility},
          share_host = ${visibility === null ? null : sql`COALESCE(share_host, ${host})`}
        WHERE artifact_id = ${artifactId}
      `.pipe(Effect.mapError(failure("Could not change sharing.")));
      yield* PubSub.publish(changes, undefined);
      return (yield* get(artifactId)).share ?? null;
    },
  );

  const findShared: Artifacts["Service"]["findShared"] = (shareId) =>
    selectArtifacts({ shareId }).pipe(Effect.map(({ artifacts }) => artifacts[0] ?? null));

  const removeWhere = Effect.fn("Artifacts.removeWhere")(function* (where: {
    readonly projectId?: string;
    readonly artifactId?: string;
  }) {
    const { artifacts } = yield* selectArtifacts(where);
    if (artifacts.length === 0) return false;
    const ids = artifacts.map((artifact) => artifact.id);
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM artifact_versions WHERE ${sql.in("artifact_id", ids)}`;
          yield* sql`DELETE FROM artifacts WHERE ${sql.in("artifact_id", ids)}`;
        }),
      )
      .pipe(Effect.mapError(failure("Could not delete the artifact.")));
    yield* routines.onArtifactDeleted;
    yield* removeFiles(artifacts.flatMap((artifact) => artifact.versions.flatMap(versionFiles)));
    yield* PubSub.publish(changes, undefined);
    return true;
  });

  const remove: Artifacts["Service"]["remove"] = Effect.fn("Artifacts.remove")(
    function* (artifactId) {
      if (!(yield* removeWhere({ artifactId }))) return yield* notFound(artifactId);
    },
  );

  /** Bots deleted while the server was down, as from the CLI. */
  const pruneDeletedBots = Effect.gen(function* () {
    const rows = yield* sql<{ readonly projectId: string }>`
      SELECT DISTINCT project_id AS "projectId" FROM artifacts
    `.pipe(NodeSqliteClient.readOnly);
    for (const { projectId } of rows) {
      const project = yield* projects.getById(projectId as ProjectId, { includeDeleted: true });
      if (Option.isNone(project) || project.value.deletedAt !== null) {
        yield* removeWhere({ projectId });
      }
    }
  });

  const writeThumbnail = Effect.fn("Artifacts.writeThumbnail")(function* (
    artifactId: string,
    jpegBase64: string,
  ) {
    const attachmentId = createAttachmentId(`artifact-${artifactId}`, "jpg");
    const path =
      attachmentId === null
        ? null
        : resolveAttachmentRelativePath({
            attachmentsDir: config.attachmentsDir,
            relativePath: `${attachmentId}.jpg`,
          });
    if (attachmentId === null || path === null) {
      return yield* new ArtifactsError({ message: "Could not name the thumbnail's file." });
    }
    yield* fileSystem.writeFile(path, Buffer.from(jpegBase64, "base64"));
    return attachmentId;
  });

  const captureThumbnails = Effect.fn("Artifacts.captureThumbnails")(function* (target: {
    readonly artifactId: string;
    readonly version: number;
    readonly attachmentId: string;
  }) {
    const page = pagePath(target.attachmentId);
    if (page === null) return;
    const html = yield* fileSystem.readFileString(page);
    const captured = yield* htmlRender.thumbnails(html);
    if (Option.isNone(captured)) return;
    const light = yield* writeThumbnail(target.artifactId, captured.value.light);
    const dark = yield* writeThumbnail(target.artifactId, captured.value.dark);
    const updated = yield* sql<{ readonly version: number }>`
      UPDATE artifact_versions SET thumbnail_light_id = ${light}, thumbnail_dark_id = ${dark}
      WHERE artifact_id = ${target.artifactId} AND version = ${target.version}
      RETURNING version
    `;
    // Deleted while capturing.
    if (updated.length === 0) return yield* removeFiles([light, dark]);
    yield* PubSub.publish(changes, undefined);
  });

  // One capture at a time: each launches a headless browser.
  yield* forkParked(
    Effect.gen(function* () {
      const missing = yield* sql<{
        readonly artifactId: string;
        readonly version: number;
        readonly attachmentId: string;
      }>`
        SELECT v.artifact_id AS "artifactId", v.version, v.attachment_id AS "attachmentId"
        FROM artifact_versions v
        WHERE v.thumbnail_light_id IS NULL
          AND v.version = (SELECT MAX(version) FROM artifact_versions
            WHERE artifact_id = v.artifact_id)
      `.pipe(NodeSqliteClient.readOnly);
      yield* Queue.offerAll(thumbnailQueue, missing);
      return yield* Effect.forever(
        Queue.take(thumbnailQueue).pipe(
          Effect.flatMap((target) =>
            captureThumbnails(target).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Could not capture an artifact thumbnail", { cause }),
              ),
            ),
          ),
        ),
      );
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Stopped capturing artifact thumbnails", { cause }),
      ),
    ),
  );

  // Every way a bot is deleted commits `project.deleted`; reacting here covers them all.
  yield* forkParked(
    Stream.unwrap(
      Effect.gen(function* () {
        const after = yield* applicationEvents.latestApplicationSequence;
        yield* pruneDeletedBots.pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not prune artifacts of deleted bots", { cause }),
          ),
        );
        return applicationEvents.streamApplicationEvents({ afterSequence: after });
      }),
    ).pipe(
      Stream.runForEach((event) =>
        "type" in event && event.type === "project.deleted"
          ? removeWhere({ projectId: event.aggregateId }).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Could not delete a deleted bot's artifacts", { cause }),
              ),
            )
          : Effect.void,
      ),
      Effect.catch((cause) => Effect.logWarning("Stopped watching for deleted bots", { cause })),
    ),
  );

  return Artifacts.of({
    subscribe,
    subscribeData,
    subscribeDataChanges: PubSub.subscribe(dataChanges),
    readData,
    writeData,
    list,
    get,
    publish,
    publishFile,
    saveRender,
    source,
    remove,
    setPinned,
    setSharing,
    findShared,
  });
});

export const layer = Layer.effect(Artifacts, make);
