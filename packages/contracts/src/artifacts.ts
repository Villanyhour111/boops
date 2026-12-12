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
