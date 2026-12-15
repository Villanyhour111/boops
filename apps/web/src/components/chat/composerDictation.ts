import {
  type VoiceInputController,
  type VoiceInputControllerDependencies,
  type VoiceInputState,
  VoiceTranscriptionError,
} from "@t3tools/client-runtime/voice-input";

export interface DictationMedia {
  readonly getMicrophone: () => Promise<MediaStream>;
  readonly createRecorder: (stream: MediaStream) => MediaRecorder;
}

// Speech needs little; this keeps five minutes far under the server's upload limit.
const AUDIO_BITS_PER_SECOND = 32_000;
const PREFERRED_MIME_TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

/** The browser's microphone and MediaRecorder; null where either is missing or the page is insecure. */
export function browserDictationMedia(): DictationMedia | null {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.mediaDevices?.getUserMedia !== "function" ||
    typeof MediaRecorder === "undefined"
  ) {
    return null;
  }
  const mimeType = PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  return {
    getMicrophone: () =>
      navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      }),
    createRecorder: (stream) =>
      new MediaRecorder(stream, {
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
        ...(mimeType ? { mimeType } : {}),
      }),
  };
}

type BrowserDictationDependencies = Pick<
  VoiceInputControllerDependencies,
  | "recorder"
  | "getTranscriber"
  | "requestPermission"
  | "configureRecording"
  | "releaseRecording"
  | "deleteRecording"
>;

/**
 * Adapts MediaRecorder to the shared voice input controller. Clips stay in memory under
 * synthetic URIs, and `transcribe` sends one wherever the composer's environment lives.
 */
export function createBrowserDictation(options: {
  readonly media: DictationMedia;
  readonly transcribe: (clip: Blob) => Promise<string>;
}): BrowserDictationDependencies & { readonly releaseMicrophone: () => void } {
  const { media } = options;
  const clips = new Map<string, Blob>();
  let nextClip = 0;
  let stream: MediaStream | null = null;
  // Bumped on release, so a microphone granted after the user gave up is closed at once.
  let generation = 0;
  let mediaRecorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let stopping: Promise<void> | null = null;
  let uri: string | null = null;

  const releaseMicrophone = () => {
    generation += 1;
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
  };

  const recorder: BrowserDictationDependencies["recorder"] = {
    get uri() {
      return uri;
    },
    prepareToRecordAsync: async () => {
      if (!stream) throw new Error("The microphone is not open.");
      // One recording at a time; a cancelled one's clip lands after the controller looked.
      clips.clear();
      uri = null;
      chunks = [];
      stopping = null;
      const next = media.createRecorder(stream);
      next.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      });
      mediaRecorder = next;
    },
    record: () => {
      mediaRecorder?.start();
    },
    stop: () => {
      if (stopping) return stopping;
      const current = mediaRecorder;
      if (!current || current.state === "inactive") return Promise.resolve();
      stopping = new Promise<void>((resolve) => {
        current.addEventListener(
          "stop",
          () => {
            const clip = new Blob(chunks, { type: current.mimeType });
            chunks = [];
            uri = `dictation:${++nextClip}`;
            clips.set(uri, clip);
            mediaRecorder = null;
            resolve();
          },
          { once: true },
        );
        current.stop();
      });
      return stopping;
    },
  };

  return {
    recorder,
    releaseMicrophone,
    requestPermission: async () => {
      const requested = generation;
      try {
        const acquired = await media.getMicrophone();
        if (requested !== generation) {
          for (const track of acquired.getTracks()) track.stop();
        } else {
          stream = acquired;
        }
        return { granted: true, canAskAgain: true };
      } catch (error) {
        // Browsers remember a refusal until the user changes the site's settings.
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          return { granted: false, canAskAgain: false };
        }
        throw error;
      }
    },
    configureRecording: async () => {},
    releaseRecording: async () => releaseMicrophone(),
    deleteRecording: (clipUri) => {
      clips.delete(clipUri);
    },
    getTranscriber: () => ({
      prepare: async () => ({
        // The server detects the language; "auto" keeps spacing rules to Latin script.
        locale: "auto",
        transcribe: async (clipUri) => {
          const clip = clips.get(clipUri);
          if (!clip) {
            throw new VoiceTranscriptionError("transcription-failed", "The recording was lost.");
          }
          return clip.size === 0 ? "" : options.transcribe(clip);
        },
      }),
    }),
  };
}

/** The single replacement that turns `before` into `after`, for editors that apply ranges. */
export function promptEditBetween(
  before: string,
  after: string,
): { readonly start: number; readonly end: number; readonly text: string } {
  const shared = Math.min(before.length, after.length);
  let start = 0;
  while (start < shared && before[start] === after[start]) start += 1;
  let suffix = 0;
  while (
    suffix < shared - start &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    start,
    end: before.length - suffix,
    text: after.slice(start, after.length - suffix),
  };
}

/** What a send does about dictation in flight: go now, or wait for the transcript to land. */
export interface DictationSendGate {
  /** True when nothing is pending; otherwise resolves true once the transcript is in the draft. */
  readonly finishForSend: () => true | Promise<boolean>;
}

/**
 * Holds a send until the recording it interrupted is transcribed into the draft. A cancelled,
 * discarded or failed dictation resolves false, so the send never goes out without its words.
 */
export function createDictationSendGate(
  controller: () => Pick<VoiceInputController, "currentState" | "stop" | "cancel">,
) {
  let waiters: Array<(sendable: boolean) => void> = [];
  let committed = false;
  const gate: DictationSendGate = {
    finishForSend: () => {
      const current = controller();
      switch (current.currentState.phase) {
        case "idle":
        case "error":
          return true;
        case "preparing":
          current.cancel();
          return true;
        case "recording":
        case "transcribing": {
          // One held send; a repeated Enter must not send the message twice.
          if (waiters.length > 0) return Promise.resolve(false);
          const settled = new Promise<boolean>((resolve) => waiters.push(resolve));
          committed = false;
          void current.stop();
          return settled;
        }
      }
    },
  };
  return {
    gate,
    committed: () => {
      committed = true;
    },
    stateChanged: (state: VoiceInputState) => {
      if (state.phase !== "idle" && state.phase !== "error") return;
      const sendable = state.phase === "idle" && committed;
      for (const resolve of waiters) resolve(sendable);
      waiters = [];
      committed = false;
    },
  };
}
