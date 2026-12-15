import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** About ten minutes of browser Opus; OpenAI accepts up to 25 MB. */
export const DICTATION_MAX_AUDIO_BYTES = 6 * 1024 * 1024;

export const DictationTranscribeInput = Schema.Struct({
  /** What the recorder produced, such as `audio/webm;codecs=opus` or `audio/mp4`. */
  mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(100), Schema.isPattern(/^audio\//i)),
  audioBase64: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(Math.ceil(DICTATION_MAX_AUDIO_BYTES / 3) * 4),
  ),
});
export type DictationTranscribeInput = typeof DictationTranscribeInput.Type;

export const DictationTranscribeResult = Schema.Struct({ text: Schema.String });
export type DictationTranscribeResult = typeof DictationTranscribeResult.Type;

export class DictationError extends Schema.TaggedError<DictationError>()("DictationError", {
  /** `not-configured`: no OpenAI API key. `rejected`: OpenAI refused the audio. */
  reason: Schema.Literals(["not-configured", "rejected", "unavailable"]),
  message: TrimmedNonEmptyString,
}) {}
