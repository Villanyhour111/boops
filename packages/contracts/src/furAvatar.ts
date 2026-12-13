import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { FurLook } from "./project.ts";

/** The clips every look is baked into, in bake order after the poster. */
export const FUR_CLIPS = ["idle", "working", "hello", "hop"] as const;
export const FurClip = Schema.Literals(FUR_CLIPS);
export type FurClip = typeof FurClip.Type;

const AttachmentId = TrimmedNonEmptyString.check(Schema.isMaxLength(256));

/** What exists of one look's bake; clips land one at a time after the poster. */
export const FurAvatarBake = Schema.Struct({
  key: TrimmedNonEmptyString,
  poster: AttachmentId,
  clips: Schema.Struct({
    idle: Schema.optionalKey(AttachmentId),
    working: Schema.optionalKey(AttachmentId),
    hello: Schema.optionalKey(AttachmentId),
    hop: Schema.optionalKey(AttachmentId),
  }),
});
export type FurAvatarBake = typeof FurAvatarBake.Type;

export const FurAvatarPreviewInput = Schema.Struct({ look: FurLook });
export type FurAvatarPreviewInput = typeof FurAvatarPreviewInput.Type;

/** A still of the look, rendered on demand for editors that cannot draw it themselves. */
export const FurAvatarPreview = Schema.Struct({
  mimeType: TrimmedNonEmptyString,
  base64: Schema.String,
});
export type FurAvatarPreview = typeof FurAvatarPreview.Type;

export class FurAvatarsError extends Schema.TaggedError<FurAvatarsError>()("FurAvatarsError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
