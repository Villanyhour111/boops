import {
  DICTATION_MAX_AUDIO_BYTES,
  DictationError,
  type DictationTranscribeInput,
  type DictationTranscribeResult,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientRequest } from "effect/http";

import { openaiApiKey } from "../bots/openaiApiKey.ts";
import * as ServerSettings from "../serverSettings.ts";

const OPENAI_TRANSCRIPTIONS = "https://api.openai.com/v1/audio/transcriptions";
const MODEL = "gpt-4o-mini-transcribe";

/** OpenAI identifies the format by the file name's extension. */
const EXTENSION_BY_SUBTYPE: Record<string, string> = {
  webm: "webm",
  ogg: "ogg",
  mp4: "mp4",
  m4a: "m4a",
  "x-m4a": "m4a",
  aac: "m4a",
  mpeg: "mp3",
  mp3: "mp3",
  wav: "wav",
  "x-wav": "wav",
  flac: "flac",
};

export class Dictation extends Context.Service<
  Dictation,
  {
    /** Turns a recorded clip into text with the owner's OpenAI key, the one voice calls use. */
    readonly transcribe: (
      input: DictationTranscribeInput,
    ) => Effect.Effect<DictationTranscribeResult, DictationError>;
  }
>()("boops/dictation/Dictation") {}

const dictationError = (reason: DictationError["reason"], message: string) =>
  new DictationError({ reason, message });

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const settings = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* SecretResolver.SecretResolver;

  const apiKey = Effect.gen(function* () {
    const key = yield* openaiApiKey(settings, secrets);
    if (key === "") {
      return yield* dictationError(
        "not-configured",
        "Add an OpenAI API key in Settings to dictate messages.",
      );
    }
    return key;
  }).pipe(
    Effect.catchTags({
      SettingsSecretUnresolvedError: (error) =>
        Effect.fail(dictationError("not-configured", error.message)),
      ConfigError: () =>
        Effect.fail(dictationError("not-configured", "Could not read the API key.")),
      ServerSettingsError: () =>
        Effect.fail(dictationError("unavailable", "Could not read the settings.")),
    }),
  );

  const transcribe: Dictation["Service"]["transcribe"] = Effect.fn("Dictation.transcribe")(
    function* (input) {
      const key = yield* apiKey;
      const bytes = yield* Effect.fromResult(Base64.decode(input.audioBase64)).pipe(
        Effect.mapError(() => dictationError("rejected", "The recording could not be read.")),
      );
      if (bytes.byteLength === 0 || bytes.byteLength > DICTATION_MAX_AUDIO_BYTES) {
        return yield* dictationError("rejected", "The recording is too long to transcribe.");
      }
      const mimeType = input.mimeType.split(";")[0]!.trim().toLowerCase();
      const extension = EXTENSION_BY_SUBTYPE[mimeType.slice("audio/".length)] ?? "webm";
      const form = new FormData();
      form.append("model", MODEL);
      form.append("file", new Blob([bytes], { type: mimeType }), `dictation.${extension}`);
      const response = yield* http
        .execute(
          HttpClientRequest.post(OPENAI_TRANSCRIPTIONS).pipe(
            HttpClientRequest.setHeader("Authorization", `Bearer ${key}`),
            HttpClientRequest.bodyFormData(form),
          ),
        )
        .pipe(
          Effect.timeout("60 seconds"),
          Effect.mapError(() => dictationError("unavailable", "Could not reach OpenAI.")),
        );
      const body = (yield* response.json.pipe(Effect.orElseSucceed(() => null))) as {
        readonly text?: unknown;
        readonly error?: { readonly message?: unknown };
      } | null;
      if (response.status < 200 || response.status >= 300) {
        const message = body?.error?.message;
        return yield* dictationError(
          "rejected",
          typeof message === "string" && message.trim() !== ""
            ? message.trim()
            : `OpenAI could not transcribe the recording (HTTP ${response.status}).`,
        );
      }
      if (typeof body?.text !== "string") {
        return yield* dictationError("rejected", "OpenAI returned no transcript.");
      }
      return { text: body.text.trim() };
    },
  );

  return { transcribe };
});

export const layer = Layer.effect(Dictation, make);
