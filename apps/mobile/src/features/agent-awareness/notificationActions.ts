import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { RELAY_NOTIFICATION_CATEGORY_BY_REQUEST_KIND } from "@t3tools/contracts/relay";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { workspaceConnections } from "../../state/workspace";
import { AGENT_NOTIFICATION_ACTION, type AgentNotificationAnswer } from "./notificationAnswer";

// A cold start from an action has to reconnect before it can send.
const CONNECT_TIMEOUT_MS = 30_000;

/**
 * iOS only: Android draws agent notifications natively without these categories. The actions
 * open the app because iOS does not reliably run JS for a background action in a killed app.
 */
export function registerAgentNotificationCategories(): void {
  if (Platform.OS !== "ios") return;
  void Promise.all([
    Notifications.setNotificationCategoryAsync(
      RELAY_NOTIFICATION_CATEGORY_BY_REQUEST_KIND.approval,
      [
        {
          identifier: AGENT_NOTIFICATION_ACTION.approve,
          buttonTitle: "Approve",
          options: { isAuthenticationRequired: true, opensAppToForeground: true },
        },
        {
          identifier: AGENT_NOTIFICATION_ACTION.deny,
          buttonTitle: "Deny",
          options: { isDestructive: true, opensAppToForeground: true },
        },
      ],
    ),
    Notifications.setNotificationCategoryAsync(RELAY_NOTIFICATION_CATEGORY_BY_REQUEST_KIND.text, [
      {
        identifier: AGENT_NOTIFICATION_ACTION.reply,
        buttonTitle: "Reply",
        textInput: { submitButtonTitle: "Send", placeholder: "Reply" },
        options: { opensAppToForeground: true },
      },
    ]),
  ]).catch((cause: unknown) => {
    console.warn("Could not register notification actions", cause);
  });
}

function whenConnected(environmentId: EnvironmentId): Promise<boolean> {
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | undefined;
    let settled = false;
    const settle = (connected: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      unsubscribe?.();
      resolve(connected);
    };
    const timeout = setTimeout(() => settle(false), CONNECT_TIMEOUT_MS);
    unsubscribe = appAtomRegistry.subscribe(
      workspaceConnections.environmentsAtom,
      (environments) => {
        if (
          environments.some(
            (environment) =>
              environment.environmentId === environmentId &&
              environment.connectionState === "connected",
          )
        ) {
          settle(true);
        }
      },
      { immediate: true },
    );
    if (settled) unsubscribe();
  });
}

function failureMessage(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : "Open the conversation to answer it there.";
}

/** Sends an answer picked on a notification; any failure is told, never dropped. */
export async function sendAgentNotificationAnswer(answer: AgentNotificationAnswer): Promise<void> {
  const title = "Couldn't send your answer";
  if (!(await whenConnected(answer.environmentId))) {
    Dialog.alert(
      title,
      "Boops couldn't reach this bot. Answer in the conversation once it reconnects.",
    );
    return;
  }
  if (!readEnvironmentScope(answer.environmentId, AuthOrchestrationOperateScope)) {
    Dialog.alert(title, "This device isn't allowed to answer requests on this server.");
    return;
  }
  const target = { threadId: answer.threadId, requestId: answer.requestId };
  const options = { label: "notification answer", reportFailure: false };
  const result =
    answer.kind === "approval"
      ? await runAtomCommand(
          appAtomRegistry,
          threadEnvironment.respondToApproval,
          { environmentId: answer.environmentId, input: { ...target, decision: answer.decision } },
          options,
        )
      : await runAtomCommand(
          appAtomRegistry,
          threadEnvironment.respondToUserInput,
          { environmentId: answer.environmentId, input: { ...target, answers: answer.answers } },
          options,
        );
  if (result._tag === "Failure") {
    Dialog.alert(title, failureMessage(squashAtomCommandFailure(result)));
  }
}
