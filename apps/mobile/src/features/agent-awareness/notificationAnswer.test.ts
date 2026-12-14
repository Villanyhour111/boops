import { describe, expect, it } from "vite-plus/test";

import { agentNotificationAnswer } from "./notificationAnswer";

const approval = { kind: "approval", requestId: "request-1" };
const question = { kind: "text", requestId: "request-1", questionId: "q1" };
const target = { environmentId: "env-1", threadId: "thread-1", requestId: "request-1" };

function response(input: {
  readonly actionIdentifier: string;
  readonly request?: unknown;
  readonly userText?: string;
}) {
  return {
    actionIdentifier: input.actionIdentifier,
    ...(input.userText === undefined ? {} : { userText: input.userText }),
    notification: {
      request: {
        content: {
          data: {
            environmentId: "env-1",
            threadId: "thread-1",
            deepLink: "/threads/env-1/thread-1",
            message: {
              senderId: "bot",
              senderName: "Ada",
              ...(input.request === undefined ? {} : { request: input.request }),
            },
          },
        },
      },
    },
  };
}

describe("agentNotificationAnswer", () => {
  it.each([
    {
      label: "Approve accepts",
      actionIdentifier: "approve",
      request: approval,
      expected: { ...target, kind: "approval", decision: "accept" },
    },
    {
      label: "Deny declines",
      actionIdentifier: "deny",
      request: approval,
      expected: { ...target, kind: "approval", decision: "decline" },
    },
    {
      label: "Reply answers the question with the trimmed text",
      actionIdentifier: "reply",
      request: question,
      userText: "  Call it Mochi \n",
      expected: { ...target, kind: "answers", answers: { q1: "Call it Mochi" } },
    },
    { label: "an empty reply", actionIdentifier: "reply", request: question, userText: "  " },
    { label: "Approve on a question", actionIdentifier: "approve", request: question },
    { label: "Reply on an approval", actionIdentifier: "reply", request: approval, userText: "ok" },
    {
      label: "a plain tap",
      actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
      request: approval,
    },
    { label: "a message without a request", actionIdentifier: "approve" },
  ])("maps $label", ({ actionIdentifier, request, userText, expected = null }) => {
    expect(
      agentNotificationAnswer(
        response({
          actionIdentifier,
          request,
          ...(userText === undefined ? {} : { userText }),
        }),
      ),
    ).toEqual(expected);
  });
});
