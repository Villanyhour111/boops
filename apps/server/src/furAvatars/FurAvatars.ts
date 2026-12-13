import {
  FUR_CLIPS,
  FUR_SIZES,
  type FurAvatarBake,
  type FurAvatarPreview,
  FurAvatarsError,
  type FurClip,
  type FurLook,
  type FurSize,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { furBakeKey, furLookFor, furSpec } from "@t3tools/shared/furAvatar";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { createDeterministicAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HeadlessChrome from "../htmlRender/headlessChrome.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";
import * as PreviewBrowserHost from "../preview/PreviewBrowserHost.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../serverActivation.ts";
import { clipExpression, FUR_BAKE_PAGE, posterExpression } from "./bakePage.ts";

const ATTACHMENT_SEGMENT = "fur-avatar";
const RETRY_AFTER = "1 minute";

type Part = "poster" | FurClip;
const PARTS: ReadonlyArray<Part> = ["poster", ...FUR_CLIPS];
const decodeBaked = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ small: Schema.String, large: Schema.String })),
);

export class FurAvatars extends Context.Service<
  FurAvatars,
  {
    /** Every bake that has at least a poster, now and after each change. */
    readonly subscribe: Stream.Stream<ReadonlyArray<FurAvatarBake>, FurAvatarsError>;
    readonly preview: (look: FurLook) => Effect.Effect<FurAvatarPreview, FurAvatarsError>;
  }
>()("boops/furAvatars/FurAvatars") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const previewBrowser = yield* PreviewBrowser.PreviewBrowser;
  const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
  const noSandbox = PreviewBrowserHost.sandboxDisabled(yield* HostProcess.Environment);
  const services = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const changes = yield* PubSub.unbounded<void>();
  const queue = yield* Queue.unbounded<string>();
  const reconcileLock = yield* Semaphore.make(1);
  const previewLock = yield* Semaphore.make(1);

  const bakes = new Map<string, FurAvatarBake>();
  let wanted = new Map<string, FurLook>();
  const queued = new Set<string>();

  const attachmentId = (key: string, part: Part, size: FurSize) =>
    createDeterministicAttachmentId(ATTACHMENT_SEGMENT, `${key}:${part}:${size}`)!;
  const image = (key: string, part: Part) => ({
    small: attachmentId(key, part, "small"),
    large: attachmentId(key, part, "large"),
  });
  const partIds = (key: string) =>
    PARTS.flatMap((part) => FUR_SIZES.map((size) => attachmentId(key, part, size)));
  const filePath = (id: string) =>
    resolveAttachmentRelativePath({
      attachmentsDir: config.attachmentsDir,
      relativePath: `${id}.webp`,
    });

  const exists = (id: string) => {
    const path = filePath(id);
    return path === null
      ? Effect.succeed(false)
      : fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false));
  };

  /** What of a look's bake is on disk, from an earlier run. */
  const scan = Effect.fn("FurAvatars.scan")(function* (key: string) {
    const baked = (part: Part) =>
      Effect.map(
        Effect.forEach(FUR_SIZES, (size) => exists(attachmentId(key, part, size))),
        (found) => found.every(Boolean),
      );
    if (!(yield* baked("poster"))) return undefined;
    const clips: Partial<Record<FurClip, ReturnType<typeof image>>> = {};
    for (const clip of FUR_CLIPS) {
      if (yield* baked(clip)) clips[clip] = image(key, clip);
    }
    return { key, poster: image(key, "poster"), clips } satisfies FurAvatarBake;
  });

  const complete = (bake: FurAvatarBake | undefined) =>
    bake !== undefined && FUR_CLIPS.every((clip) => bake.clips[clip] !== undefined);

  const enqueue = (key: string) =>
    queued.has(key)
      ? Effect.void
      : Effect.sync(() => queued.add(key)).pipe(
          Effect.andThen(Queue.offer(queue, key)),
          Effect.asVoid,
        );

  const removeFiles = (keys: Iterable<string>) =>
    Effect.forEach(
      [...keys].flatMap((key) => partIds(key).map(filePath)),
      (path) =>
        path === null ? Effect.void : fileSystem.remove(path, { force: true }).pipe(Effect.ignore),
      { discard: true },
    );

  /** Matches bakes to the bots' current looks: queues new looks and drops unused ones. */
  const reconcile = Effect.fn("FurAvatars.reconcile")(
    function* () {
      const shells = yield* projects.listShells();
      wanted = new Map(
        shells.map((shell) => {
          const look = furLookFor(shell.avatar ?? null, shell.title);
          return [furBakeKey(look), look] as const;
        }),
      );
      const stale = [...bakes.keys()].filter((key) => !wanted.has(key));
      for (const key of stale) bakes.delete(key);
      yield* removeFiles(stale);
      for (const key of wanted.keys()) {
        if (!bakes.has(key)) {
          const found = yield* scan(key);
          if (found) bakes.set(key, found);
        }
        if (!complete(bakes.get(key))) yield* enqueue(key);
      }
      yield* PubSub.publish(changes, undefined);
    },
    (effect) => reconcileLock.withPermits(1)(effect),
  );

  /** Deletes bake files no current look names, left by looks changed while the server was down. */
  const sweepOrphans = Effect.fn("FurAvatars.sweepOrphans")(function* () {
    const keep = new Set([...wanted.keys()].flatMap(partIds));
    const entries = yield* fileSystem
      .readDirectory(config.attachmentsDir)
      .pipe(Effect.orElseSucceed(() => []));
    yield* Effect.forEach(
      entries.filter(
        (entry) => entry.startsWith(`${ATTACHMENT_SEGMENT}-`) && entry.endsWith(".webp"),
      ),
      (entry) => {
        const path = filePath(entry.slice(0, -".webp".length));
        return keep.has(entry.slice(0, -".webp".length)) || path === null
          ? Effect.void
          : fileSystem.remove(path, { force: true }).pipe(Effect.ignore);
      },
      { discard: true },
    );
  });

  const bake = Effect.fn("FurAvatars.bake")(function* (key: string, look: FurLook) {
    const executable = yield* previewBrowser.executable;
    const spec = furSpec(look);
    const existing = bakes.get(key);
    const parts = PARTS.filter((part) =>
      part === "poster" ? existing === undefined : existing?.clips[part] === undefined,
    );
    const [elapsed] = yield* HeadlessChrome.evaluateOnGpuPage({
      executable,
      noSandbox,
      html: FUR_BAKE_PAGE,
      expressions: parts.map((part) =>
        part === "poster" ? posterExpression(spec) : clipExpression(spec, part),
      ),
      onResult: Effect.fn("FurAvatars.writePart")(function* (index: number, json: string) {
        const part = parts[index]!;
        // The look changed while this part rendered; its successor is already queued.
        if (!wanted.has(key)) return yield* new FurAvatarsError({ message: "The look changed." });
        const baked = yield* decodeBaked(json);
        for (const size of FUR_SIZES) {
          const path = filePath(attachmentId(key, part, size));
          if (path === null)
            return yield* new FurAvatarsError({ message: "Could not name a bake file." });
          yield* fileSystem.writeFile(path, Buffer.from(baked[size], "base64"));
        }
        const current = bakes.get(key);
        bakes.set(
          key,
          part === "poster"
            ? { key, poster: image(key, part), clips: current?.clips ?? {} }
            : {
                key,
                poster: current?.poster ?? image(key, "poster"),
                clips: { ...current?.clips, [part]: image(key, part) },
              },
        );
        yield* PubSub.publish(changes, undefined);
      }),
    }).pipe(Effect.provideContext(services), Effect.timed);
    yield* Effect.logInfo("Baked a fur avatar", { key, parts: parts.length, elapsed });
  });

  // One bake at a time and at low priority: without a GPU each takes minutes of CPU.
  yield* forkParked(
    Effect.gen(function* () {
      yield* reconcile();
      yield* sweepOrphans();
      return yield* Effect.forever(
        Queue.take(queue).pipe(
          Effect.tap((key) => Effect.sync(() => queued.delete(key))),
          Effect.flatMap((key) => {
            const look = wanted.get(key);
            if (look === undefined || complete(bakes.get(key))) return Effect.void;
            return bake(key, look).pipe(
              Effect.catchTags({
                PreviewBrowserUnsupportedError: (cause) =>
                  Effect.logWarning("Fur avatars need a headless browser this platform lacks", {
                    cause,
                  }),
              }),
              Effect.catch((cause) =>
                !wanted.has(key)
                  ? Effect.void
                  : Effect.logWarning("Could not bake a fur avatar; retrying later", {
                      key,
                      cause,
                    }).pipe(
                      Effect.andThen(Effect.sleep(RETRY_AFTER)),
                      Effect.andThen(
                        Effect.suspend(() => (wanted.has(key) ? enqueue(key) : Effect.void)),
                      ),
                    ),
              ),
            );
          }),
        ),
      );
    }).pipe(Effect.catch((cause) => Effect.logWarning("Stopped baking fur avatars", { cause }))),
  );

  // Created, restyled, renamed and deleted bots all commit a project event.
  yield* forkParked(
    Stream.unwrap(
      applicationEvents.latestApplicationSequence.pipe(
        Effect.map((after) => applicationEvents.streamApplicationEvents({ afterSequence: after })),
      ),
    ).pipe(
      Stream.filter((event) => "type" in event && event.type.startsWith("project.")),
      Stream.runForEach(() =>
        reconcile().pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not match fur avatars to bots", { cause }),
          ),
        ),
      ),
      Effect.catch((cause) =>
        Effect.logWarning("Stopped watching bots for fur avatars", { cause }),
      ),
    ),
  );

  const subscribe: FurAvatars["Service"]["subscribe"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before the first read so no change between them is missed.
      const signals = yield* PubSub.subscribe(changes);
      const read = Effect.sync(() => [...bakes.values()]);
      return Stream.concat(
        Stream.fromEffect(read),
        Stream.fromSubscription(signals).pipe(Stream.mapEffect(() => read)),
      );
    }),
  );

  const preview = Effect.fn("FurAvatars.preview")(
    function* (look: FurLook) {
      const executable = yield* previewBrowser.executable;
      let base64 = "";
      yield* HeadlessChrome.evaluateOnGpuPage({
        executable,
        noSandbox,
        html: FUR_BAKE_PAGE,
        expressions: [posterExpression(furSpec(look))],
        onResult: (_index, json) =>
          Effect.map(decodeBaked(json), (baked) => void (base64 = baked.large)),
      }).pipe(Effect.provideContext(services));
      return { mimeType: "image/webp", base64 } satisfies FurAvatarPreview;
    },
    (effect) => previewLock.withPermits(1)(effect),
    Effect.mapError(
      (cause) => new FurAvatarsError({ message: "Could not render the preview.", cause }),
    ),
  );

  return FurAvatars.of({ subscribe, preview });
});

export const layer = Layer.effect(FurAvatars, make);
