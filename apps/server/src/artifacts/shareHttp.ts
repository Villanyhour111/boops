import {
  ARTIFACT_SHARE_ROUTE_PREFIX,
  ArtifactData,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { eventStreamResponse } from "../guest/http.ts";
import { assetFileResponse } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import * as Artifacts from "./Artifacts.ts";
import {
  ArtifactShares,
  type SharedArtifact,
  shareCookieName,
  sharePath,
} from "./ArtifactShares.ts";
import {
  artifactIconSvg,
  SHARE_PAGE_CONTENT_SECURITY_POLICY,
  sharedArtifactManifest,
  sharedArtifactNotice,
  sharedArtifactPage,
} from "./sharePage.ts";

const SHARE_ID = /^[A-Za-z0-9_-]{16,64}$/;
// Browsers cap cookie lifetimes at 400 days.
const VIEWER_COOKIE_MAX_AGE = Duration.days(400);
const JSON_MAX_BODY_BYTES = 256 * 1024;
// Share links are unlisted, so nothing they serve is indexed.
const BASE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
  "referrer-policy": "no-referrer",
};
// The page runs sandboxed with an opaque origin, and only this origin's share shell frames it.
const PAGE_CONTENT_SECURITY_POLICY =
  "sandbox allow-scripts allow-forms allow-popups allow-downloads; frame-ancestors 'self'";

const decodeSessionBody = Schema.decodeUnknownEffect(Schema.Struct({ credential: Schema.String }));
const decodeDataBody = Schema.decodeUnknownEffect(
  Schema.Struct({
    attachmentId: Schema.String.check(Schema.isMaxLength(256)),
    ...ArtifactData.fields,
  }),
);
const encodeData = Schema.encodeEffect(Schema.fromJsonString(ArtifactData));

type Access = "none" | "read" | "write";

/** Who the request is: the signed-in owner, a reader, or nobody this share admits. */
const accessFor = Effect.fn("ArtifactShareHttp.access")(function* (shared: SharedArtifact) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const shares = yield* ArtifactShares;
  if (yield* shares.isViewer(shared.shareId, request.cookies[shareCookieName(shared.shareId)])) {
    return "write" satisfies Access;
  }
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
  const scopes = Option.isSome(session) ? session.value.scopes : [];
  if (scopes.includes(AuthOrchestrationOperateScope)) return "write" satisfies Access;
  if (scopes.includes(AuthOrchestrationReadScope)) return "read" satisfies Access;
  return (shared.visibility === "public" ? "read" : "none") satisfies Access;
});

const html = (body: string, status = 200) =>
  HttpServerResponse.text(body, {
    status,
    contentType: "text/html; charset=utf-8",
    headers: { ...BASE_HEADERS, "content-security-policy": SHARE_PAGE_CONTENT_SECURITY_POLICY },
  });
const empty = (status: number) => HttpServerResponse.empty({ status, headers: BASE_HEADERS });
const json = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: BASE_HEADERS });

/** `/share/<id>[/<part>]`, or null for any other shape. */
const parsePath = Effect.map(HttpServerRequest.HttpServerRequest, (request) => {
  const url = requestUrl(request);
  if (Option.isNone(url)) return null;
  const [shareId, part = "", extra] = url.value.pathname
    .slice(`${ARTIFACT_SHARE_ROUTE_PREFIX}/`.length)
    .split("/");
  return shareId && SHARE_ID.test(shareId) && extra === undefined ? { shareId, part } : null;
});

const readJson = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (
    !request.headers["content-type"]?.startsWith("application/json") ||
    Number(request.headers["content-length"] ?? "0") > JSON_MAX_BODY_BYTES
  ) {
    return Option.none<unknown>();
  }
  return yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(JSON_MAX_BODY_BYTES)),
    Effect.option,
  );
});

const getRoute = HttpRouter.add(
  "GET",
  `${ARTIFACT_SHARE_ROUTE_PREFIX}/*`,
  Effect.gen(function* () {
    const path = yield* parsePath;
    if (path === null) return html(sharedArtifactNotice("missing"), 404);
    const shares = yield* ArtifactShares;
    const shared = yield* shares.resolve(path.shareId);
    if (shared === null) {
      return path.part === "" ? html(sharedArtifactNotice("missing"), 404) : empty(404);
    }
    const base = sharePath(shared.shareId);
    const { artifact } = shared;

    // Only the title's first character shows, so icons load for launchers without cookies.
    if (path.part === "icon.svg") {
      return HttpServerResponse.text(
        artifactIconSvg({ seed: artifact.id, title: artifact.title }),
        {
          contentType: "image/svg+xml",
          headers: {
            ...BASE_HEADERS,
            "cache-control": "public, max-age=300",
            "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          },
        },
      );
    }
    if (path.part === "icon.jpg") {
      const icon = yield* shares.rasterIcon(shared);
      return Option.isNone(icon)
        ? empty(404)
        : HttpServerResponse.uint8Array(icon.value, {
            contentType: "image/jpeg",
            headers: { ...BASE_HEADERS, "cache-control": "public, max-age=300" },
          });
    }

    const access = yield* accessFor(shared);
    if (path.part === "") {
      if (access === "none") return html(sharedArtifactNotice("private"), 403);
      const url = `https://${shared.host}${base}`;
      return html(
        sharedArtifactPage({
          basePath: base,
          title: artifact.title,
          description: artifact.description,
          attachmentId: shared.attachmentId,
          canWrite: access === "write",
          preview:
            shared.visibility === "public"
              ? {
                  url,
                  imageUrl: shared.thumbnailPath === null ? null : `${url}/preview.jpg`,
                }
              : null,
        }),
      );
    }
    if (access === "none") return empty(404);
    switch (path.part) {
      case "page":
        return yield* assetFileResponse({ path: shared.pagePath, mimeType: "text/html" }).pipe(
          Effect.map((response) =>
            HttpServerResponse.setHeaders(response, {
              ...BASE_HEADERS,
              "content-security-policy": PAGE_CONTENT_SECURITY_POLICY,
            }),
          ),
          Effect.orElseSucceed(() => empty(404)),
        );
      case "manifest.webmanifest":
        return HttpServerResponse.jsonUnsafe(
          sharedArtifactManifest({
            basePath: base,
            title: artifact.title,
            description: artifact.description,
          }),
          { contentType: "application/manifest+json", headers: BASE_HEADERS },
        );
      case "preview.jpg":
        return shared.thumbnailPath === null || shared.visibility !== "public"
          ? empty(404)
          : yield* HttpServerResponse.file(shared.thumbnailPath, {
              headers: { ...BASE_HEADERS, "content-type": "image/jpeg" },
            }).pipe(Effect.orElseSucceed(() => empty(404)));
      case "data": {
        const artifacts = yield* Artifacts.Artifacts;
        return eventStreamResponse(
          artifacts.subscribeData(artifact.id).pipe(Stream.catch(() => Stream.empty)),
          encodeData,
        );
      }
      default:
        return empty(404);
    }
  }),
);

const postRoute = HttpRouter.add(
  "POST",
  `${ARTIFACT_SHARE_ROUTE_PREFIX}/*`,
  Effect.gen(function* () {
    const path = yield* parsePath;
    if (path === null) return empty(404);
    const shares = yield* ArtifactShares;
    const shared = yield* shares.resolve(path.shareId);
    if (shared === null) return empty(404);

    if (path.part === "session") {
      const body = yield* readJson;
      const decoded = Option.isNone(body)
        ? Option.none()
        : yield* decodeSessionBody(body.value).pipe(Effect.option);
      if (Option.isNone(decoded)) return empty(400);
      const cookie = yield* shares.redeem(shared.shareId, decoded.value.credential);
      if (Option.isNone(cookie)) return empty(403);
      return yield* empty(204).pipe(
        HttpServerResponse.setCookie(shareCookieName(shared.shareId), cookie.value, {
          httpOnly: true,
          secure: true,
          // Lax, so following the link from another site still opens it signed in.
          sameSite: "lax",
          path: sharePath(shared.shareId),
          maxAge: VIEWER_COOKIE_MAX_AGE,
        }),
      );
    }

    if (path.part === "data") {
      if ((yield* accessFor(shared)) !== "write") {
        return json({ message: "Only the owner can save changes to this page." }, 403);
      }
      const body = yield* readJson;
      const decoded = Option.isNone(body)
        ? Option.none()
        : yield* decodeDataBody(body.value).pipe(Effect.option);
      if (Option.isNone(decoded)) return json({ message: "The request was not valid." }, 400);
      const artifacts = yield* Artifacts.Artifacts;
      return yield* artifacts.writeData({ artifactId: shared.artifact.id, ...decoded.value }).pipe(
        Effect.map((revision) => json({ revision })),
        Effect.catch((error) => Effect.succeed(json({ message: error.message }, 409))),
      );
    }
    return empty(404);
  }),
);

export const layer = Layer.mergeAll(getRoute, postRoute);
