import { VoiceInputController, type VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { describe, expect, it } from "vite-plus/test";

import {
  createBrowserDictation,
  createDictationSendGate,
  type DictationMedia,
  promptEditBetween,
} from "./composerDictation";

class FakeTrack {
  stopped = false;
  stop() {
    this.stopped = true;
  }
}

class FakeRecorder extends EventTarget {
  state: RecordingState = "inactive";
  readonly mimeType = "audio/webm;codecs=opus";
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.dispatchEvent(
      Object.assign(new Event("dataavailable"), {
        data: new Blob(["speech"], { type: this.mimeType }),
      }),
    );
    this.dispatchEvent(new Event("stop"));
  }
}

function setup(getMicrophone: () => Promise<FakeTrack>) {
  const clips: Blob[] = [];
  const states: VoiceInputState[] = [];
  let draft = { ownerKey: "draft-1", text: "Remind me", selection: { start: 9, end: 9 } };
  const media: DictationMedia = {
    getMicrophone: async () => {
      const track = await getMicrophone();
      return { getTracks: () => [track] } as unknown as MediaStream;
    },
    createRecorder: () => new FakeRecorder() as unknown as MediaRecorder,
  };
  const dictation = createBrowserDictation({
    media,
    transcribe: async (clip) => {
      clips.push(clip);
      return "to call mom";
    },
  });
  const send = createDictationSendGate(() => controller);
  const controller = new VoiceInputController({
    ...dictation,
    readDraft: () => draft,
    commitDraft: (text, selection) => {
      draft = { ...draft, text, selection };
      send.committed();
    },
    // As the composer button does: an idle or failed session never keeps the microphone.
    onStateChange: (state) => {
      states.push(state);
      send.stateChanged(state);
      if (state.phase === "idle" || state.phase === "error") dictation.releaseMicrophone();
    },
  });
  return { controller, clips, states, draft: () => draft, sendGate: send.gate };
}

describe("browser dictation", () => {
  it("records, closes the microphone, and types the transcript at the caret", async () => {
    const track = new FakeTrack();
    const { controller, clips, draft } = setup(async () => track);
    await controller.start();
    expect(controller.currentState.phase).toBe("recording");

    await controller.stop();
    expect(track.stopped).toBe(true);
    expect(clips).toHaveLength(1);
    expect(clips[0]!.type).toBe("audio/webm;codecs=opus");
    expect(await clips[0]!.text()).toBe("speech");
    expect(draft().text).toBe("Remind me to call mom");
    expect(draft().selection).toEqual({ start: 21, end: 21 });
    expect(controller.currentState.phase).toBe("idle");
  });

  it("points a refused microphone at the settings that fix it", async () => {
    const { controller } = setup(() =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
    );
    await controller.start();
    expect(controller.currentState).toMatchObject({ phase: "error", errorAction: "settings" });
  });

  it("closes a microphone granted after the user cancelled", async () => {
    const track = new FakeTrack();
    let grant: (track: FakeTrack) => void = () => {};
    const { controller } = setup(() => new Promise((resolve) => (grant = resolve)));
    const starting = controller.start();
    controller.cancel();
    grant(track);
    await starting;
    expect(track.stopped).toBe(true);
    expect(controller.currentState.phase).toBe("idle");
  });
});

describe("dictation send gate", () => {
  it("lets a send through at once when nothing is recording", () => {
    const { sendGate } = setup(async () => new FakeTrack());
    expect(sendGate.finishForSend()).toBe(true);
  });

  it("holds one send made while recording until the transcript is in the draft", async () => {
    const { controller, sendGate, draft } = setup(async () => new FakeTrack());
    await controller.start();
    const sending = sendGate.finishForSend();
    const repeated = sendGate.finishForSend();
    expect(sending).toBeInstanceOf(Promise);
    expect(await sending).toBe(true);
    expect(await repeated).toBe(false);
    expect(draft().text).toBe("Remind me to call mom");
  });

  it("drops the send when the dictation is cancelled before its transcript lands", async () => {
    const { controller, sendGate, draft } = setup(async () => new FakeTrack());
    await controller.start();
    const sending = sendGate.finishForSend();
    controller.cancel();
    expect(await sending).toBe(false);
    expect(draft().text).toBe("Remind me");
  });
});

describe("promptEditBetween", () => {
  it.each<[string, string, ReturnType<typeof promptEditBetween>]>([
    ["Remind me", "Remind me to call mom", { start: 9, end: 9, text: " to call mom" }],
    ["Hi  there", "Hi dear there", { start: 3, end: 3, text: "dear" }],
    ["same", "same", { start: 4, end: 4, text: "" }],
  ])("%j -> %j", (before, after, edit) => {
    expect(promptEditBetween(before, after)).toEqual(edit);
  });
});
