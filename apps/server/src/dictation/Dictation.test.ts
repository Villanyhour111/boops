import { assert, it } from "@effect/vitest";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSettings from "../serverSettings.ts";
import * as Dictation from "./Dictation.ts";

const harness = (openaiApiKey: string, reply: Response) => {
  const requests: Array<{ url: string; authorization: string | undefined; form: FormData }> = [];
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      requests.push({
        url: request.url,
        authorization: request.headers.authorization,
        form: (request.body as unknown as { readonly formData: FormData }).formData,
      });
      return HttpClientResponse.fromWeb(request, reply);
    }),
  );
  const layer = Dictation.layer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    Layer.provide(ServerSettings.layerTest({ voiceCalls: { openaiApiKey } })),
    Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
    // The server's own OPENAI_API_KEY is the fallback; tests must not pick up the machine's.
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord({}))),
  );
  return { layer, requests };
};

const transcribe = (input: { mimeType: string; audioBase64: string }) =>
  Dictation.Dictation.use((dictation) => dictation.transcribe(input));

it.effect("sends the recording to OpenAI as a named file and returns the transcript", () =>
  Effect.gen(function* () {
    const { layer, requests } = harness("sk-test", Response.json({ text: " Buy oat milk. \n" }));
    const result = yield* transcribe({
      mimeType: "audio/webm;codecs=opus",
      audioBase64: Buffer.from("opus-bytes").toString("base64"),
    }).pipe(Effect.provide(layer));
    assert.deepStrictEqual(result, { text: "Buy oat milk." });

    const [request] = requests;
    assert.strictEqual(request?.url, "https://api.openai.com/v1/audio/transcriptions");
    assert.strictEqual(request?.authorization, "Bearer sk-test");
    assert.strictEqual(request?.form.get("model"), "gpt-4o-mini-transcribe");
    const file = request?.form.get("file") as File;
    assert.strictEqual(file.name, "dictation.webm");
    assert.strictEqual(file.type, "audio/webm");
    assert.strictEqual(yield* Effect.promise(() => file.text()), "opus-bytes");
  }),
);

it.effect("names why a recording could not be transcribed", () =>
  Effect.gen(function* () {
    const audio = { mimeType: "audio/mp4", audioBase64: "AAAA" };
    const unconfigured = yield* Effect.flip(
      transcribe(audio).pipe(Effect.provide(harness("", Response.json({})).layer)),
    );
    assert.strictEqual(
      unconfigured._tag === "DictationError" && unconfigured.reason,
      "not-configured",
    );

    const refused = yield* Effect.flip(
      transcribe(audio).pipe(
        Effect.provide(
          harness(
            "sk-test",
            Response.json({ error: { message: "Audio file is too short." } }, { status: 400 }),
          ).layer,
        ),
      ),
    );
    assert.deepStrictEqual(refused._tag === "DictationError" && [refused.reason, refused.message], [
      "rejected",
      "Audio file is too short.",
    ]);
  }),
);
