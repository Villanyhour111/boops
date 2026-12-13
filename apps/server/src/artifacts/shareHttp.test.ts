import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { CloudManagedEndpointRuntime } from "../cloud/ManagedEndpointRuntime.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as Artifacts from "./Artifacts.ts";
import * as ArtifactShares from "./ArtifactShares.ts";
import * as ArtifactShareHttp from "./shareHttp.ts";

const bot = ProjectId.make("bot-1");

const serve = Effect.gen(function* () {
  const hostname = yield* Ref.make<string | null>(null);
  // Requests run on the handler's own runtime; sharing the test clock lets links expire.
  const clock = yield* Clock.Clock;
  const services = yield* Layer.build(
    ArtifactShares.layer.pipe(
      Layer.provideMerge(Artifacts.layer),
      Layer.provide(
        Layer.mergeAll(
          SqlitePersistence.layerMemory,
          ServerSecretStore.layer,
          Layer.mock(CloudManagedEndpointRuntime)({
            inspectConnector: Effect.map(Ref.get(hostname), (value) => ({
              pid: 1,
              readyConnections: 1,
              hostname: value,
              protocol: "http2",
            })),
          }),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({ onArtifactDeleted: Effect.void }),
          Layer.mock(HtmlRender.HtmlRender)({
            prepare: (html) => Effect.succeed(html),
            thumbnails: () => Effect.succeedNone,
          }),
          Layer.mock(ProjectService.ProjectService)({
            getById: () => Effect.succeedSome({ deletedAt: null } as never),
          }),
          Layer.mock(Orchestrator.OrchestratorV2)({}),
          Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({
            latestApplicationSequence: Effect.succeed(0),
            streamApplicationEvents: () => Stream.never,
          }),
        ),
      ),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "artifact-share-test-" })),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  );
  const routes = ArtifactShareHttp.layer.pipe(
    HttpRouter.provideRequest(
      Layer.mergeAll(
        Layer.succeedContext(services),
        Layer.succeed(Clock.Clock, clock),
        HttpPlatform.layer.pipe(Layer.provide(Etag.layerWeak), Layer.provide(NodeServices.layer)),
        // A browser with no session for the machine itself.
        Layer.mock(EnvironmentAuth.EnvironmentAuth)({
          authenticateHttpRequest: () =>
            Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError({})),
        }),
      ),
    ),
  );
  const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const request = (path: string, init?: RequestInit & { readonly cookie?: string }) =>
    Effect.promise(() =>
      handler(
        new Request(`http://localhost${path}`, {
          ...init,
          headers: {
            ...(init?.body === undefined ? {} : { "content-type": "application/json" }),
            ...(init?.cookie === undefined ? {} : { cookie: init.cookie }),
          },
        }),
      ),
    );
  return { services, hostname, request };
});

it.effect(
  "a private link opens only after the owner's sign-in link, and a new share revokes old links",
  () =>
    Effect.gen(function* () {
      const { services, hostname, request } = yield* serve;
      const { artifacts, shares } = yield* Effect.all({
        artifacts: Artifacts.Artifacts,
        shares: ArtifactShares.ArtifactShares,
      }).pipe(Effect.provideContext(services));
      const artifact = yield* artifacts.publish({
        projectId: bot,
        threadId: null,
        html: "<title>Groceries</title><p>milk</p>",
        sourcePath: null,
        title: undefined,
        description: undefined,
        artifactId: undefined,
      });

      const refused = yield* shares
        .setSharing({ artifactId: artifact.id, visibility: "private" })
        .pipe(Effect.flip);
      assert.include(refused.message, "Boops Connect");

      yield* Ref.set(hostname, "env.boops.test");
      const share = yield* shares.setSharing({ artifactId: artifact.id, visibility: "private" });
      const path = new URL(share!.url).pathname;
      assert.match(share!.url, /^https:\/\/env\.boops\.test\/share\/[\w-]{16,}$/);

      const anonymous = yield* request(path);
      assert.strictEqual(anonymous.status, 403);
      assert.include(yield* Effect.promise(() => anonymous.text()), "This page is private");
      assert.strictEqual((yield* request(`${path}/page`)).status, 404);
      assert.strictEqual((yield* request(`${path}/manifest.webmanifest`)).status, 404);

      const { url } = yield* shares.openShared(artifact.id);
      const credential = new URLSearchParams(new URL(url).hash.slice(1)).get("signin")!;
      const signIn = (value: string) =>
        request(`${path}/session`, {
          method: "POST",
          body: JSON.stringify({ credential: value }),
        });
      assert.strictEqual((yield* signIn(`${credential}x`)).status, 403);
      const signedIn = yield* signIn(credential);
      assert.strictEqual(signedIn.status, 204);
      const cookie = signedIn.headers.get("set-cookie")!.split(";", 1)[0]!;

      const shell = yield* request(path, { cookie });
      assert.strictEqual(shell.status, 200);
      const shellHtml = yield* Effect.promise(() => shell.text());
      assert.include(shellHtml, `${path}/manifest.webmanifest`);
      // A private title never reaches link-preview crawlers.
      assert.notInclude(shellHtml, "og:title");
      const page = yield* request(`${path}/page`, { cookie });
      assert.include(page.headers.get("content-security-policy")!, "sandbox allow-scripts");
      assert.include(yield* Effect.promise(() => page.text()), "<p>milk</p>");
      const manifest = yield* request(`${path}/manifest.webmanifest`, { cookie });
      assert.deepInclude(yield* Effect.promise(() => manifest.json()), {
        name: "Groceries",
        start_url: path,
        display: "standalone",
      });

      const save = (as?: string) =>
        request(`${path}/data`, {
          method: "POST",
          body: JSON.stringify({
            attachmentId: artifact.versions[0]!.attachmentId,
            revision: 0,
            json: '["milk"]',
          }),
          ...(as === undefined ? {} : { cookie: as }),
        });
      assert.strictEqual((yield* save()).status, 403);
      const saved = yield* save(cookie);
      assert.deepEqual(yield* Effect.promise(() => saved.json()), { revision: 1 });

      // Sign-in links expire.
      yield* TestClock.adjust("11 minutes");
      assert.strictEqual((yield* signIn(credential)).status, 403);

      yield* shares.setSharing({ artifactId: artifact.id, visibility: "public" });
      assert.strictEqual((yield* request(path)).status, 200);

      yield* shares.setSharing({ artifactId: artifact.id, visibility: null });
      assert.strictEqual((yield* request(path, { cookie })).status, 404);
      const reshared = yield* shares.setSharing({ artifactId: artifact.id, visibility: "public" });
      assert.notStrictEqual(new URL(reshared!.url).pathname, path);
      assert.strictEqual((yield* request(path)).status, 404);
    }).pipe(Effect.scoped),
);
