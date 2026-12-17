import type { ChatChannelError, ChatChannelKind } from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/** A photo or file in a chat message; its bytes stay with the channel until the bot needs them. */
export interface InboundChatMedia {
  readonly type: "image" | "file";
  /** The channel's handle for `download`. */
  readonly ref: string;
  readonly name: string;
  readonly mimeType: string;
  /** What the channel says it weighs, when it says. */
  readonly sizeBytes: number | undefined;
}

/** A message someone wrote in a chat the bot's account is in. */
export interface InboundChatMessage {
  readonly chatId: string;
  /** The group's title; absent in a direct chat. */
  readonly chatTitle: string | undefined;
  readonly messageId: string;
  readonly senderName: string;
  /** Empty when the message is only media. */
  readonly text: string;
  readonly media: ReadonlyArray<InboundChatMedia>;
  /** Meant for the bot: any direct message, or a group message that names or answers it. */
  readonly addressed: boolean;
}

export interface ChatChannelAccount {
  /** Stable across tokens for the same account; one bot per account. */
  readonly accountId: string;
  /** What people see and add to chats, e.g. `@jarvis_bot`. */
  readonly accountLabel: string;
}

/** A signed-in channel account. */
export interface ChatChannelSession {
  readonly account: ChatChannelAccount;
  /** Every new message in the account's chats; fails when the channel stops answering. */
  readonly inbound: Stream.Stream<InboundChatMessage, ChatChannelError>;
  readonly send: (input: {
    readonly chatId: string;
    readonly text: string;
    readonly replyTo?: string;
  }) => Effect.Effect<void, ChatChannelError>;
  /** Fetches a message's media; the channel refuses files above `maxDownloadBytes`. */
  readonly download: (ref: string) => Effect.Effect<Uint8Array, ChatChannelError>;
  readonly maxDownloadBytes: number;
  /** Shows the account typing for a few seconds; best effort. */
  readonly typing: (chatId: string) => Effect.Effect<void>;
}

/**
 * One messenger. Everything channel-specific stays behind this: signing in, receiving, sending,
 * and deciding which group messages address the bot. `ChatChannels` owns threads and replies.
 */
export interface ChatChannelDriver {
  readonly kind: ChatChannelKind;
  /** Checks the credential with the channel. */
  readonly open: (credential: string) => Effect.Effect<ChatChannelSession, ChatChannelError>;
}
