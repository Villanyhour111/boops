import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { FurLook } from "./project.ts";

/** The clips every look is baked into, in bake order after the poster. */
export const FUR_CLIPS = ["idle", "working", "hello", "hop"] as const;
export const FurClip = Schema.Literals(FUR_CLIPS);
export type FurClip = typeof FurClip.Type;

/** Each image is baked small for lists and large for heroes, so neither is scaled far. */
export const FUR_SIZES = ["small", "large"] as const;
export type FurSize = (typeof FUR_SIZES)[number];

const AttachmentId = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const FurBakeImage = Schema.Struct({ small: AttachmentId, large: AttachmentId });

/** What exists of one look's bake; clips land one at a time after the poster. */
export const FurAvatarBake = Schema.Struct({
  key: TrimmedNonEmptyString,
  poster: FurBakeImage,
  clips: Schema.Struct({
    idle: Schema.optionalKey(FurBakeImage),
    working: Schema.optionalKey(FurBakeImage),
    hello: Schema.optionalKey(FurBakeImage),
    hop: Schema.optionalKey(FurBakeImage),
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
