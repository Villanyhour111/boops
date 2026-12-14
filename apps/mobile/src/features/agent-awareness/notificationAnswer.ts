import {
  EnvironmentId,
  type ProviderApprovalDecision,
  type RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { RelayAgentActivityRequest } from "@t3tools/contracts/relay";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const AGENT_NOTIFICATION_ACTION = {
  approve: "approve",
  deny: "deny",
  reply: "reply",
} as const;

export type AgentNotificationAnswer = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
} & (
  | { readonly kind: "approval"; readonly decision: ProviderApprovalDecision }
  | { readonly kind: "answers"; readonly answers: Record<string, string> }
);

// The relay puts the answerable request on the push body, which Expo exposes as content.data.
const AnswerableNotificationData = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  message: Schema.Struct({ request: RelayAgentActivityRequest }),
});
const decodeAnswerableNotificationData = Schema.decodeUnknownOption(AnswerableNotificationData);

/** The command a notification action stands for, or null when it only opens the thread. */
export function agentNotificationAnswer(response: {
  readonly actionIdentifier: string;
  readonly userText?: string | undefined;
  readonly notification: { readonly request: { readonly content: { readonly data?: unknown } } };
}): AgentNotificationAnswer | null {
  const data = decodeAnswerableNotificationData(response.notification.request.content.data);
  if (Option.isNone(data)) return null;
  const { environmentId, threadId, message } = data.value;
  const target = { environmentId, threadId, requestId: message.request.requestId };
  const request = message.request;
  if (request.kind === "approval") {
    switch (response.actionIdentifier) {
      case AGENT_NOTIFICATION_ACTION.approve:
        return { ...target, kind: "approval", decision: "accept" };
      case AGENT_NOTIFICATION_ACTION.deny:
        return { ...target, kind: "approval", decision: "decline" };
      default:
        return null;
    }
  }
  const text = response.userText?.trim();
  return response.actionIdentifier === AGENT_NOTIFICATION_ACTION.reply && text
    ? { ...target, kind: "answers", answers: { [request.questionId]: text } }
    : null;
}
