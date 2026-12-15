import { VoiceTranscriptionError } from "@t3tools/client-runtime/voice-input";
import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import * as Base64 from "effect/encoding/Base64";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";

export const transcribeDictation = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:dictation:transcribe",
  tag: WS_METHODS.dictationTranscribe,
});

/** Transcribes a clip on the environment, so it works the same over any connection. */
export async function transcribeThroughEnvironment(
  environmentId: EnvironmentId,
  clip: Blob,
): Promise<string> {
  const result = await runAtomCommand(
    appAtomRegistry,
    transcribeDictation,
    {
      environmentId,
      input: {
        mimeType: clip.type || "audio/webm",
        audioBase64: Base64.encode(new Uint8Array(await clip.arrayBuffer())),
      },
    },
    { reportFailure: false },
  );
  if (result._tag === "Success") return result.value.text;
  const failure = squashAtomCommandFailure(result);
  throw new VoiceTranscriptionError(
    "transcription-failed",
    failure instanceof Error && failure.message !== ""
      ? failure.message
      : "Could not transcribe this recording.",
  );
}
