/**
 * Artifact links on the machine's Boops Connect address. A public link opens for anyone; a
 * private one for browsers signed in to the machine, or holding the viewer cookie a short-lived
 * sign-in link from the app sets. Cookies are HMACs of the share id, so stopping sharing or
 * sharing again under a new id revokes every one.
 */
import {
  type ArtifactId,
  ARTIFACT_SHARE_ROUTE_PREFIX,
  ArtifactsError,
  type ArtifactShare,
  type ArtifactShareVisibility,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import { resolveAttachmentPathById } from "../attachmentStore.ts";
import * as PayloadSigner from "../auth/PayloadSigner.ts";
import { timingSafeEqualBase64Url } from "../auth/utils.ts";
import { CloudManagedEndpointRuntime } from "../cloud/ManagedEndpointRuntime.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as Artifacts from "./Artifacts.ts";
import { artifactIconSvg, ICON_SIZE, iconGlyph } from "./sharePage.ts";

const SIGNING_SECRET_NAME = "artifact-share-signing-key";
const SIGNIN_TTL_MS = 10 * 60_000;
const ICON_CACHE_LIMIT = 64;

export const shareCookieName = (shareId: string) => `boops_share_${shareId}`;
export const sharePath = (shareId: string) => `${ARTIFACT_SHARE_ROUTE_PREFIX}/${shareId}`;

export interface SharedArtifact {
  readonly artifact: Artifacts.StoredArtifact;
  readonly shareId: string;
  readonly visibility: ArtifactShareVisibility;
  readonly host: string;
  /** The latest version's page file. */
  readonly attachmentId: string;
  readonly pagePath: string;
  readonly thumbnailPath: string | null;
}

export class ArtifactShares extends Context.Service<
  ArtifactShares,
  {
    readonly setSharing: (input: {
      readonly artifactId: ArtifactId;
      readonly visibility: ArtifactShareVisibility | null;
    }) => Effect.Effect<ArtifactShare | null, ArtifactsError>;
    /** The link, with a sign-in for the opening browser so its owner can read and save data. */
    readonly openShared: (
      artifactId: ArtifactId,
    ) => Effect.Effect<{ readonly url: string }, ArtifactsError>;
    readonly resolve: (shareId: string) => Effect.Effect<SharedArtifact | null>;
    /** The viewer cookie's value for a valid sign-in credential. */
    readonly redeem: (shareId: string, credential: string) => Effect.Effect<Option.Option<string>>;
    readonly isViewer: (shareId: string, cookie: string | undefined) => Effect.Effect<boolean>;
    /** A JPEG app icon, for launchers that take no SVG; none without the preview browser. */
    readonly rasterIcon: (shared: SharedArtifact) => Effect.Effect<Option.Option<Uint8Array>>;
  }
>()("boops/artifacts/ArtifactShares") {}

const make = Effect.gen(function* () {
  const artifacts = yield* Artifacts.Artifacts;
  const managedEndpoint = yield* CloudManagedEndpointRuntime;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const config = yield* ServerConfig.ServerConfig;
  const signer = yield* PayloadSigner.make(SIGNING_SECRET_NAME);
  const icons = new Map<string, Uint8Array>();
  // Each draw launches a headless browser.
  const iconLock = yield* Semaphore.make(1);

  const sign = (payload: string) => signer.sign(payload).pipe(Effect.orDie);
  const viewerCookie = (shareId: string) => sign(`artifact-viewer:${shareId}`);

  const setSharing: ArtifactShares["Service"]["setSharing"] = Effect.fn(
    "ArtifactShares.setSharing",
  )(function* (input) {
    const host =
      input.visibility === null
        ? null
        : ((yield* managedEndpoint.inspectConnector)?.hostname ?? null);
    return yield* artifacts.setSharing({ ...input, host });
  });

  const openShared: ArtifactShares["Service"]["openShared"] = Effect.fn(
    "ArtifactShares.openShared",
  )(function* (artifactId) {
    const artifact = yield* artifacts.get(artifactId);
    if (artifact.share == null || artifact.shareId === null) {
      return yield* new ArtifactsError({ message: "Share the artifact to open it in a browser." });
    }
    const expiresAt = (yield* Clock.currentTimeMillis) + SIGNIN_TTL_MS;
    const signature = yield* sign(`artifact-signin:${artifact.shareId}:${expiresAt}`);
    return { url: `${artifact.share.url}#signin=${expiresAt}.${signature}` };
  });

  const resolve: ArtifactShares["Service"]["resolve"] = Effect.fn("ArtifactShares.resolve")(
    function* (shareId) {
      const artifact = yield* artifacts.findShared(shareId).pipe(Effect.orElseSucceed(() => null));
      const latest = artifact?.versions.at(-1);
      const pagePath =
        latest === undefined
          ? null
          : resolveAttachmentPathById({
              attachmentsDir: config.attachmentsDir,
              attachmentId: latest.attachmentId,
            });
      if (!artifact?.share || !latest || pagePath === null) return null;
      const thumbnail = latest.thumbnails?.light;
      return {
        artifact,
        shareId,
        visibility: artifact.share.visibility,
        host: new URL(artifact.share.url).host,
        attachmentId: latest.attachmentId,
        pagePath,
        thumbnailPath:
          thumbnail === undefined
            ? null
            : resolveAttachmentPathById({
                attachmentsDir: config.attachmentsDir,
                attachmentId: thumbnail,
              }),
      };
    },
  );

  const redeem: ArtifactShares["Service"]["redeem"] = Effect.fn("ArtifactShares.redeem")(
    function* (shareId, credential) {
      const [expiresAt, signature, extra] = credential.split(".");
      if (!expiresAt || !signature || extra !== undefined || !/^\d+$/.test(expiresAt)) {
        return Option.none();
      }
      if ((yield* Clock.currentTimeMillis) >= Number(expiresAt)) return Option.none();
      const expected = yield* sign(`artifact-signin:${shareId}:${expiresAt}`);
      if (!timingSafeEqualBase64Url(signature, expected)) return Option.none();
      return Option.some(yield* viewerCookie(shareId));
    },
  );

  const isViewer: ArtifactShares["Service"]["isViewer"] = (shareId, cookie) =>
    cookie === undefined || cookie === ""
      ? Effect.succeed(false)
      : viewerCookie(shareId).pipe(
          Effect.map((expected) => timingSafeEqualBase64Url(cookie, expected)),
        );

  const rasterIcon: ArtifactShares["Service"]["rasterIcon"] = Effect.fn(
    "ArtifactShares.rasterIcon",
  )(
    function* (shared) {
      const key = `${shared.artifact.id}:${iconGlyph(shared.artifact.title)}`;
      const cached = icons.get(key);
      if (cached !== undefined) return Option.some(cached);
      const svg = artifactIconSvg({ seed: shared.artifact.id, title: shared.artifact.title });
      const captured = yield* htmlRender
        .rasterize(
          `<!doctype html><html><body style="margin:0;width:${ICON_SIZE}px;height:${ICON_SIZE}px">${svg}</body></html>`,
          ICON_SIZE,
        )
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not draw an artifact icon", { cause }).pipe(
              Effect.as(Option.none()),
            ),
          ),
        );
      if (Option.isNone(captured)) return Option.none();
      const bytes = Uint8Array.from(Buffer.from(captured.value, "base64"));
      if (icons.size >= ICON_CACHE_LIMIT) icons.delete(icons.keys().next().value!);
      icons.set(key, bytes);
      return Option.some(bytes);
    },
    (effect) => iconLock.withPermits(1)(effect),
  );

  return ArtifactShares.of({ setSharing, openShared, resolve, redeem, isViewer, rasterIcon });
});

export const layer = Layer.effect(ArtifactShares, make);
