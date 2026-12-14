import { CommandId, MessageId, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AppState } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import {
  addAppIntentMessageListener,
  isAppIntentsSupported,
  setAppIntentBots,
  takePendingAppIntentMessages,
} from "../../native/appIntents";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { shellCachesReadAtom } from "../../state/shell";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { botRowsAtom } from "./appShortcutsRuntime";
import {
  buildIntentBots,
  decodeIntentMessage,
  encodeIntentBots,
  planIntentMessage,
  type IntentMessage,
} from "./botMessageIntents";

// Project shells change on every reply; the list only cares about names and main threads.
const SYNC_DEBOUNCE_MS = 2_000;

function environmentStates() {
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  return new Map(
    [...presentations.entries()].map(([environmentId, presentation]) => [
      environmentId,
      {
        label: presentation.entry.target.label,
        connected: presentation.connection.phase === "connected",
      },
    ]),
  );
}

async function deliver(message: IntentMessage, navigate: (href: string) => void): Promise<void> {
  const plan = planIntentMessage(message, {
    bots: appAtomRegistry.get(botRowsAtom),
    environments: environmentStates(),
  });
  if (plan._tag === "fail") {
    Dialog.alert(plan.title, plan.message);
    return;
  }
  try {
    // Model and modes stay unset so the thread's own settings apply; queueing never cuts a
    // running turn short.
    await enqueueThreadOutboxMessage({
      environmentId: plan.environmentId,
      threadId: plan.threadId,
      messageId: MessageId.make(uuidv4()),
      commandId: CommandId.make(uuidv4()),
      text: plan.text,
      attachments: [],
      dispatchMode: "queue",
      createdAt: new Date().toISOString(),
    });
  } catch (error) {
    Dialog.alert(
      "Message not sent",
      `${error instanceof Error ? error.message : "Boops could not save the message."} Your message: “${plan.text}”`,
    );
    return;
  }
  navigate(
    `/threads/${encodeURIComponent(plan.environmentId)}/${encodeURIComponent(plan.threadId)}`,
  );
  if (plan.notice !== null) Dialog.alert("Waiting to send", plan.notice);
}

/**
 * Siri and Shortcuts "Message a bot": keeps the bot list the App Intents offer current and sends
 * the messages they hand over, once cached shells are read so a cold start knows the bots.
 * App-lifetime; iOS only.
 */
export function installBotMessageIntents(navigate: (href: string) => void): () => void {
  if (!isAppIntentsSupported()) return () => {};
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSent: string | null = null;

  const sync = () => {
    timer = null;
    if (disposed) return;
    const labels = new Map<EnvironmentId, string>(
      [...environmentStates()].map(([environmentId, state]) => [environmentId, state.label]),
    );
    const json = encodeIntentBots(buildIntentBots(appAtomRegistry.get(botRowsAtom), labels));
    if (json === lastSent) return;
    lastSent = json;
    setAppIntentBots(json).catch((error: unknown) => {
      lastSent = null;
      if (__DEV__) console.warn("[app-intents] could not write the bot list", error);
    });
  };
  const scheduleSync = () => {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(sync, SYNC_DEBOUNCE_MS);
  };

  const takeMessages = () => {
    if (disposed || !appAtomRegistry.get(shellCachesReadAtom)) return;
    for (const raw of takePendingAppIntentMessages()) {
      const message = decodeIntentMessage(raw);
      if (Option.isNone(message)) {
        if (__DEV__) console.warn("[app-intents] dropped an unreadable message", raw);
        continue;
      }
      void deliver(message.value, navigate);
    }
  };

  const unsubscribers = [
    appAtomRegistry.subscribe(botRowsAtom, scheduleSync, { immediate: true }),
    appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, scheduleSync),
    appAtomRegistry.subscribe(shellCachesReadAtom, takeMessages, { immediate: true }),
    addAppIntentMessageListener(takeMessages),
  ];
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") takeMessages();
  });
  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    for (const unsubscribe of unsubscribers) unsubscribe();
    appState.remove();
  };
}
