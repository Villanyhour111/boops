import { requireOptionalNativeModule } from "expo";

interface T3AppIntentsModule {
  setBots(json: string): Promise<void>;
  takePendingMessages(): ReadonlyArray<string>;
  addListener(event: "onMessage", listener: () => void): { remove(): void };
}

// iOS only; Android has no App Intents.
const native = requireOptionalNativeModule<T3AppIntentsModule>("T3AppIntents");

export function isAppIntentsSupported(): boolean {
  return native !== null;
}

/** Replaces the bots Siri and Shortcuts offer. */
export async function setAppIntentBots(json: string): Promise<void> {
  await native?.setBots(json);
}

/** Messages Siri or Shortcuts handed over since the last call, oldest first, as JSON. */
export function takePendingAppIntentMessages(): ReadonlyArray<string> {
  return native?.takePendingMessages() ?? [];
}

export function addAppIntentMessageListener(listener: () => void): () => void {
  const subscription = native?.addListener("onMessage", listener);
  return () => subscription?.remove();
}
