import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { botAvatarFileName } from "../bots/botAvatarImage";

/** One bot Siri and Shortcuts offer. Keep in step with `BotMessageIntentStore.Bot` in Swift. */
export interface IntentBot {
  readonly id: string;
  readonly environmentId: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly name: string;
  readonly environmentLabel: string;
  readonly avatarFileName: string;
}

/**
 * Bots with a conversation to message, most recently active first. A bot with no thread yet has
 * nowhere for the message to land, so it waits until it has one.
 */
export function buildIntentBots(
  bots: ReadonlyArray<BotRow>,
  environmentLabels: ReadonlyMap<EnvironmentId, string>,
): ReadonlyArray<IntentBot> {
  return bots.flatMap((bot) =>
    bot.mainThreadId === null
      ? []
      : [
          {
            id: bot.key,
            environmentId: bot.environmentId,
            projectId: bot.projectId,
            threadId: bot.mainThreadId,
            name: bot.name,
            environmentLabel: environmentLabels.get(bot.environmentId) ?? "",
            avatarFileName: botAvatarFileName(bot.environmentId, bot.projectId),
          },
        ],
  );
}

export function encodeIntentBots(bots: ReadonlyArray<IntentBot>): string {
  return JSON.stringify({ version: 1, bots });
}

const IntentMessage = Schema.Struct({
  id: Schema.String,
  botId: Schema.String,
  environmentId: Schema.NonEmptyString,
  projectId: Schema.NonEmptyString,
  threadId: Schema.NonEmptyString,
  botName: Schema.String,
  text: Schema.String,
});
export type IntentMessage = typeof IntentMessage.Type;

export const decodeIntentMessage = Schema.decodeUnknownOption(Schema.fromJsonString(IntentMessage));

export type IntentMessagePlan =
  | {
      readonly _tag: "send";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly text: string;
      /** Shown when the message has to wait for the environment to reconnect. */
      readonly notice: string | null;
    }
  | { readonly _tag: "fail"; readonly title: string; readonly message: string };

/**
 * Where a Siri or Shortcuts message goes. The bot's main thread can change after the list was
 * written, so the live one wins; the written one covers a bot the cache no longer has.
 */
export function planIntentMessage(
  message: IntentMessage,
  state: {
    readonly bots: ReadonlyArray<Pick<BotRow, "environmentId" | "projectId" | "mainThreadId">>;
    /** Connection phase by environment; absent when the environment is no longer paired. */
    readonly environments: ReadonlyMap<
      EnvironmentId,
      { readonly label: string; readonly connected: boolean }
    >;
  },
): IntentMessagePlan {
  const text = message.text.trim();
  const name = message.botName || "the bot";
  if (text.length === 0) {
    return { _tag: "fail", title: "Nothing to send", message: `The message to ${name} was empty.` };
  }
  const environmentId = EnvironmentId.make(message.environmentId);
  const environment = state.environments.get(environmentId);
  if (environment === undefined) {
    return {
      _tag: "fail",
      title: "Message not sent",
      message: `Boops is no longer paired with the machine ${name} runs on. Your message: “${text}”`,
    };
  }
  const live = state.bots.find(
    (bot) => bot.environmentId === environmentId && bot.projectId === message.projectId,
  );
  return {
    _tag: "send",
    environmentId,
    threadId: live?.mainThreadId ?? ThreadId.make(message.threadId),
    text,
    notice: environment.connected
      ? null
      : `${environment.label || "This machine"} is offline. Your message to ${name} sends when Boops reconnects.`,
  };
}
