import { ChatChannelError } from "@t3tools/contracts";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

import type { ChatChannelDriver, InboundChatMessage } from "./ChatChannel.ts";

const API = "https://api.telegram.org";
/** Telegram holds a getUpdates request open this long when nothing arrives. */
const POLL_SECONDS = 50;
const TELEGRAM_MAX_MESSAGE_CHARS = 4096;

interface TelegramUser {
  readonly id: number;
  readonly is_bot?: boolean;
  readonly first_name?: string;
  readonly last_name?: string;
  readonly username?: string;
}

interface TelegramEntity {
  readonly type: string;
  readonly offset: number;
  readonly length: number;
  readonly user?: TelegramUser;
}

export interface TelegramMessage {
  readonly message_id: number;
  readonly from?: TelegramUser;
  readonly chat: {
    readonly id: number;
    readonly type: string;
    readonly title?: string;
  };
  readonly text?: string;
  readonly caption?: string;
  readonly entities?: ReadonlyArray<TelegramEntity>;
  readonly caption_entities?: ReadonlyArray<TelegramEntity>;
  readonly reply_to_message?: { readonly from?: TelegramUser };
}

interface TelegramUpdate {
  readonly update_id: number;
  readonly message?: TelegramMessage;
}

interface TelegramBot {
  readonly id: number;
  readonly username: string;
}

/**
 * The message as the bot sees it, or undefined when there is nothing to answer: no text, or
 * another bot wrote it (two bots in a group would otherwise answer each other forever).
 */
export function inboundFromTelegram(
  message: TelegramMessage,
  bot: TelegramBot,
): InboundChatMessage | undefined {
  const text = message.text ?? message.caption;
  if (text === undefined || text.trim() === "" || message.from?.is_bot === true) return undefined;
  const group = message.chat.type !== "private";
  const handle = `@${bot.username}`.toLowerCase();
  // Offsets count UTF-16 code units, as JavaScript strings do.
  const names = (message.entities ?? message.caption_entities ?? []).some((entity) => {
    const span = text.slice(entity.offset, entity.offset + entity.length).toLowerCase();
    switch (entity.type) {
      case "mention":
        return span === handle;
      case "text_mention":
        return entity.user?.id === bot.id;
      case "bot_command":
        return span.endsWith(handle);
      default:
        return false;
    }
  });
  const from = message.from;
  const senderName =
    [from?.first_name, from?.last_name].filter(Boolean).join(" ").trim() ||
    (from?.username === undefined ? "Someone" : `@${from.username}`);
  return {
    chatId: String(message.chat.id),
    chatTitle: group ? message.chat.title : undefined,
    messageId: String(message.message_id),
    senderName,
    text,
    addressed: !group || names || message.reply_to_message?.from?.id === bot.id,
  };
}

/** Splits at line breaks where it can, so no piece passes Telegram's limit. */
export function splitForTelegram(text: string, max = TELEGRAM_MAX_MESSAGE_CHARS): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const cut = rest.lastIndexOf("\n", max);
    const at = cut > max / 2 ? cut : max;
    pieces.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest !== "") pieces.push(rest);
  return pieces;
}

export const makeTelegramDriver = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;

  const open: ChatChannelDriver["open"] = Effect.fn("TelegramChannel.open")(function* (token) {
    // The token is part of every URL, so neither URLs nor transport errors leave this function.
    const call = <A>(method: string, body: object, timeout: Duration.Input = "20 seconds") =>
      http
        .execute(
          HttpClientRequest.post(`${API}/bot${token}/${method}`).pipe(
            HttpClientRequest.bodyJsonUnsafe(body),
          ),
        )
        .pipe(
          Effect.flatMap((response) => response.json),
          Effect.timeout(timeout),
          Effect.mapError(() => new ChatChannelError({ reason: "unreachable" })),
          Effect.flatMap((json) => {
            const reply = json as {
              readonly ok?: boolean;
              readonly result?: A;
              readonly error_code?: number;
              readonly description?: string;
            };
            if (reply.ok === true) return Effect.succeed(reply.result as A);
            return Effect.fail(
              new ChatChannelError({
                reason: reply.error_code === 401 ? "invalid_token" : "unreachable",
                ...(reply.description === undefined ? {} : { detail: reply.description }),
              }),
            );
          }),
        );

    const me = yield* call<{ id: number; is_bot?: boolean; username?: string }>("getMe", {});
    if (me.is_bot !== true || me.username === undefined) {
      return yield* new ChatChannelError({ reason: "not_a_bot" });
    }
    const bot: TelegramBot = { id: me.id, username: me.username };
    // getUpdates refuses to run while a webhook is set.
    yield* call("deleteWebhook", {});

    let offset: number | undefined;
    const inbound = Stream.paginate(undefined, () =>
      call<ReadonlyArray<TelegramUpdate>>(
        "getUpdates",
        {
          ...(offset === undefined ? {} : { offset }),
          timeout: POLL_SECONDS,
          allowed_updates: ["message"],
        },
        `${POLL_SECONDS + 15} seconds`,
      ).pipe(
        Effect.map((updates) => {
          const last = updates.at(-1);
          if (last !== undefined) offset = last.update_id + 1;
          const messages = updates.flatMap((update) => {
            const message =
              update.message === undefined ? undefined : inboundFromTelegram(update.message, bot);
            return message === undefined ? [] : [message];
          });
          return [messages, Option.some(undefined)] as const;
        }),
      ),
    );

    return {
      account: { accountId: String(bot.id), accountLabel: `@${bot.username}` },
      inbound,
      send: Effect.fn("TelegramChannel.send")(function* (input) {
        const pieces = splitForTelegram(input.text);
        for (const [index, text] of pieces.entries()) {
          yield* call("sendMessage", {
            chat_id: input.chatId,
            text,
            ...(index === 0 && input.replyTo !== undefined
              ? {
                  reply_parameters: {
                    message_id: Number(input.replyTo),
                    allow_sending_without_reply: true,
                  },
                }
              : {}),
          });
        }
      }),
      typing: (chatId) =>
        call("sendChatAction", { chat_id: chatId, action: "typing" }).pipe(Effect.ignore),
    };
  });

  return { kind: "telegram", open } satisfies ChatChannelDriver;
});
