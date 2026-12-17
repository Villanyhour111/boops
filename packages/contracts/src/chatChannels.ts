import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * A chat channel puts a bot in an outside messenger, such as a Telegram bot account, so anyone in
 * a chat with it can talk to the bot. Each chat gets its own thread in the bot's project. The
 * channel's token stays on the server: clients and agents only see this metadata.
 */
export const ChatChannelKind = Schema.Literals(["telegram"]);
export type ChatChannelKind = typeof ChatChannelKind.Type;

const CHAT_CHANNEL_LABELS: Record<ChatChannelKind, string> = {
  telegram: "Telegram",
};

/** The channel's display name; messages keep the channel as a string, so unknown ones pass through. */
export const chatChannelLabel = (channel: string): string =>
  (CHAT_CHANNEL_LABELS as Record<string, string>)[channel] ?? channel;

export const ChatChannelLinkStatus = Schema.Literals(["connected", "error"]);
export type ChatChannelLinkStatus = typeof ChatChannelLinkStatus.Type;

export const ChatChannelLink = Schema.Struct({
  projectId: ProjectId,
  channel: ChatChannelKind,
  /** The account people add to chats, e.g. `@jarvis_bot`. */
  accountLabel: TrimmedNonEmptyString,
  status: ChatChannelLinkStatus,
  /** A short, safe reason for `error`. */
  statusDetail: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
});
export type ChatChannelLink = typeof ChatChannelLink.Type;

/** The thread one outside chat talks to its bot in. */
export const ChatChannelThread = Schema.Struct({
  projectId: ProjectId,
  channel: ChatChannelKind,
  threadId: ThreadId,
});
export type ChatChannelThread = typeof ChatChannelThread.Type;

export const ChatChannelsSnapshot = Schema.Struct({
  links: Schema.Array(ChatChannelLink),
  /** Absent from older servers. */
  threads: Schema.optionalKey(Schema.Array(ChatChannelThread)),
});
export type ChatChannelsSnapshot = typeof ChatChannelsSnapshot.Type;

export const ChatChannelsLinkInput = Schema.Struct({
  projectId: ProjectId,
  channel: ChatChannelKind,
  /** The bot token from Telegram's @BotFather. */
  token: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export type ChatChannelsLinkInput = typeof ChatChannelsLinkInput.Type;

export const ChatChannelsUnlinkInput = Schema.Struct({
  projectId: ProjectId,
  channel: ChatChannelKind,
});
export type ChatChannelsUnlinkInput = typeof ChatChannelsUnlinkInput.Type;

const CHAT_CHANNEL_ERROR_MESSAGES = {
  not_a_bot: "Only a bot can join chats.",
  invalid_token: "The channel refused the token.",
  account_in_use: "Another bot already uses this account.",
  unreachable: "Could not reach the channel.",
  storage: "Could not save the chat channel.",
} as const;

export const ChatChannelErrorReason = Schema.Literals(
  Object.keys(CHAT_CHANNEL_ERROR_MESSAGES) as Array<keyof typeof CHAT_CHANNEL_ERROR_MESSAGES>,
);
export type ChatChannelErrorReason = typeof ChatChannelErrorReason.Type;

export class ChatChannelError extends Schema.TaggedError<ChatChannelError>()("ChatChannelError", {
  reason: ChatChannelErrorReason,
  detail: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    const base = CHAT_CHANNEL_ERROR_MESSAGES[this.reason];
    return this.detail === undefined ? base : `${base} (${this.detail})`;
  }
}
