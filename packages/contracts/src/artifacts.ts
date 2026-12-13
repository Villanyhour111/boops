import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const ArtifactId = TrimmedNonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("ArtifactId"),
);
export type ArtifactId = typeof ArtifactId.Type;

export const ARTIFACT_TITLE_MAX_LENGTH = 200;
export const ARTIFACT_DESCRIPTION_MAX_LENGTH = 1_000;

export const ArtifactTitle = TrimmedNonEmptyString.check(
  Schema.isMaxLength(ARTIFACT_TITLE_MAX_LENGTH),
);

export const ArtifactVersion = Schema.Struct({
  version: PositiveInt,
  /** A sandboxed `-html` attachment, served like an `html_render` page. */
  attachmentId: TrimmedNonEmptyString,
  /** The thread that saved it, if it still exists. */
  threadId: Schema.NullOr(ThreadId),
  createdAt: IsoDateTime,
  /** JPEG attachments of the page's top per theme, once captured. */
  thumbnails: Schema.optionalKey(
    Schema.Struct({ light: TrimmedNonEmptyString, dark: TrimmedNonEmptyString }),
  ),
});
export type ArtifactVersion = typeof ArtifactVersion.Type;

export const ArtifactShareVisibility = Schema.Literals(["public", "private"]);
export type ArtifactShareVisibility = typeof ArtifactShareVisibility.Type;

/** Shared pages live at `/share/<id>` on the machine's Boops Connect address. */
export const ARTIFACT_SHARE_ROUTE_PREFIX = "/share";

/**
 * A link to the artifact's latest version. Anyone with a public link can open it; a private one
 * opens only in browsers signed in to the machine.
 */
export const ArtifactShare = Schema.Struct({
  visibility: ArtifactShareVisibility,
  url: TrimmedNonEmptyString,
});
export type ArtifactShare = typeof ArtifactShare.Type;

/** A saved HTML page a bot keeps, newest version last. */
export const Artifact = Schema.Struct({
  id: ArtifactId,
  projectId: ProjectId,
  title: ArtifactTitle,
  description: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  /** Pinned artifacts sit in the app menu for quick access. Optional so older servers decode. */
  pinnedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  share: Schema.optional(Schema.NullOr(ArtifactShare)),
  versions: Schema.Array(ArtifactVersion),
});
export type Artifact = typeof Artifact.Type;

export const ARTIFACT_DATA_MAX_LENGTH = 65_536;
export const ArtifactData = Schema.Struct({
  revision: NonNegativeInt,
  json: Schema.String.check(Schema.isMaxLength(ARTIFACT_DATA_MAX_LENGTH)),
});
export type ArtifactData = typeof ArtifactData.Type;

export const ArtifactsWriteDataInput = Schema.Struct({
  artifactId: ArtifactId,
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  ...ArtifactData.fields,
});
export type ArtifactsWriteDataInput = typeof ArtifactsWriteDataInput.Type;

export const ArtifactsDeleteInput = Schema.Struct({ artifactId: ArtifactId });
export type ArtifactsDeleteInput = typeof ArtifactsDeleteInput.Type;

export const ArtifactsSetPinnedInput = Schema.Struct({
  artifactId: ArtifactId,
  pinned: Schema.Boolean,
});
export type ArtifactsSetPinnedInput = typeof ArtifactsSetPinnedInput.Type;

/** `null` stops sharing; turning sharing back on makes a new link. */
export const ArtifactsSetSharingInput = Schema.Struct({
  artifactId: ArtifactId,
  visibility: Schema.NullOr(ArtifactShareVisibility),
});
export type ArtifactsSetSharingInput = typeof ArtifactsSetSharingInput.Type;

export const ArtifactsOpenSharedInput = Schema.Struct({ artifactId: ArtifactId });
export type ArtifactsOpenSharedInput = typeof ArtifactsOpenSharedInput.Type;

/** The share link, carrying a short-lived sign-in for this browser when the share is private. */
export const ArtifactsOpenSharedResult = Schema.Struct({ url: TrimmedNonEmptyString });
export type ArtifactsOpenSharedResult = typeof ArtifactsOpenSharedResult.Type;

/** Keeps an inline `html_render` page from a thread as a new artifact of that thread's bot. */
export const ArtifactsSaveRenderInput = Schema.Struct({
  threadId: ThreadId,
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  title: ArtifactTitle,
});
export type ArtifactsSaveRenderInput = typeof ArtifactsSaveRenderInput.Type;

export class ArtifactsError extends Schema.TaggedError<ArtifactsError>()("ArtifactsError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export const ARTIFACT_TOOL_NAME = "artifact";

/** What a thread shows for an `artifact` tool result: a card that opens the artifact. */
export const ArtifactReference = Schema.Struct({
  artifactId: ArtifactId,
  title: ArtifactTitle,
  version: PositiveInt,
});
export type ArtifactReference = typeof ArtifactReference.Type;
