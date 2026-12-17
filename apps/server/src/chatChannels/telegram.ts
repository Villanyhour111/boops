import { ChatChannelError, isProviderSendTurnSupportedImageMimeType } from "@t3tools/contracts";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { ChatChannelDriver, InboundChatMedia, InboundChatMessage } from "./ChatChannel.ts";

const API = "https://api.telegram.org";
/** Telegram holds a getUpdates request open this long when nothing arrives. */
const POLL_SECONDS = 50;
const TELEGRAM_MAX_MESSAGE_CHARS = 4096;
/** The Bot API's getFile refuses anything larger. */
const TELEGRAM_MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
/** Each album item is its own message; a poll ending mid-album waits this long for the rest. */
const ALBUM_WAIT_SECONDS = 1;
const ALBUM_WAIT_ROUNDS = 5;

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

interface TelegramFile {
  readonly file_id: string;
  readonly file_size?: number;
  readonly file_name?: string;
  readonly mime_type?: string;
}

interface TelegramPhotoSize extends TelegramFile {
  readonly width: number;
  readonly height: number;
}

interface TelegramSticker extends TelegramFile {
  readonly emoji?: string;
  readonly is_animated?: boolean;
  readonly is_video?: boolean;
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
  readonly media_group_id?: string;
  readonly photo?: ReadonlyArray<TelegramPhotoSize>;
  readonly document?: TelegramFile;
  readonly sticker?: TelegramSticker;
  readonly animation?: TelegramFile;
  readonly video?: TelegramFile;
  readonly video_note?: TelegramFile;
  readonly audio?: TelegramFile;
  readonly voice?: TelegramFile;
}

interface TelegramUpdate {
  readonly update_id: number;
  readonly message?: TelegramMessage;
}

interface TelegramBot {
  readonly id: number;
  readonly username: string;
}

const OTHER_FILES = [
  // Telegram also sets `document` on an animation, for older clients.
  ["animation", "animation.mp4", "video/mp4"],
  ["video", "video.mp4", "video/mp4"],
  ["video_note", "video-note.mp4", "video/mp4"],
  ["audio", "audio.mp3", "audio/mpeg"],
  ["voice", "voice.ogg", "audio/ogg"],
] as const;

const fileMedia = (file: TelegramFile, name: string, mimeType: string): InboundChatMedia => {
  const type = file.mime_type ?? mimeType;
  return {
    type: isProviderSendTurnSupportedImageMimeType(type) ? "image" : "file",
    ref: file.file_id,
    name: (file.file_name?.trim() || name).slice(0, 255),
    mimeType: type,
    sizeBytes: file.file_size,
  };
};

/** The message's photo or file, and a line for what the bot can't be shown. */
function mediaOf(message: TelegramMessage): {
  readonly media: ReadonlyArray<InboundChatMedia>;
  readonly note: string | undefined;
} {
  const photo = message.photo?.reduce((best, size) =>
    size.width * size.height > best.width * best.height ? size : best,
  );
  if (photo !== undefined) {
    return {
      media: [
        {
          type: "image",
          ref: photo.file_id,
          name: `photo-${message.message_id}.jpg`,
          mimeType: "image/jpeg",
          sizeBytes: photo.file_size,
        },
      ],
      note: undefined,
    };
  }
  const sticker = message.sticker;
  if (sticker !== undefined) {
    return sticker.is_animated === true || sticker.is_video === true
      ? { media: [], note: `[Sent a ${sticker.emoji ?? "animated"} sticker]` }
      : { media: [fileMedia(sticker, "sticker.webp", "image/webp")], note: undefined };
  }
  for (const [key, name, mimeType] of OTHER_FILES) {
    const file = message[key];
    if (file !== undefined) return { media: [fileMedia(file, name, mimeType)], note: undefined };
  }
  if (message.document !== undefined) {
    return {
      media: [fileMedia(message.document, "file", "application/octet-stream")],
      note: undefined,
    };
  }
  return { media: [], note: undefined };
}

/**
 * The message as the bot sees it, or undefined when there is nothing to answer: no text or
 * media, or another bot wrote it (two bots in a group would otherwise answer each other forever).
 */
export function inboundFromTelegram(
  message: TelegramMessage,
  bot: TelegramBot,
): InboundChatMessage | undefined {
  if (message.from?.is_bot === true) return undefined;
  const text = message.text ?? message.caption ?? "";
  const { media, note } = mediaOf(message);
  if (text.trim() === "" && media.length === 0 && note === undefined) return undefined;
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
    text: [text.trim(), note].filter(Boolean).join("\n"),
    media,
    addressed: !group || names || message.reply_to_message?.from?.id === bot.id,
  };
}

/**
 * Every message the bot sees in a poll, with each album as one message: its items arrive one
 * per message and only one carries the caption that may name the bot.
 */
export function inboundsFromTelegram(
  messages: ReadonlyArray<TelegramMessage>,
  bot: TelegramBot,
): InboundChatMessage[] {
  const inbounds: InboundChatMessage[] = [];
  const albums = new Map<string, number>();
  for (const message of messages) {
    const inbound = inboundFromTelegram(message, bot);
    if (inbound === undefined) continue;
    const album =
      message.media_group_id === undefined
        ? undefined
        : `${message.chat.id}:${message.media_group_id}`;
    const at = album === undefined ? undefined : albums.get(album);
    if (at === undefined) {
      if (album !== undefined) albums.set(album, inbounds.length);
      inbounds.push(inbound);
      continue;
    }
    const first = inbounds[at]!;
    inbounds[at] = {
      ...first,
      text: [first.text, inbound.text].filter(Boolean).join("\n"),
      media: [...first.media, ...inbound.media],
      addressed: first.addressed || inbound.addressed,
    };
  }
  return inbounds;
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
    const poll = (timeout: number) =>
      call<ReadonlyArray<TelegramUpdate>>(
        "getUpdates",
        {
          ...(offset === undefined ? {} : { offset }),
          timeout,
          allowed_updates: ["message"],
        },
        `${timeout + 15} seconds`,
      ).pipe(
        Effect.map((updates) => {
          const last = updates.at(-1);
          if (last !== undefined) offset = last.update_id + 1;
          return updates;
        }),
      );
    const inbound = Stream.paginate(undefined, () =>
      Effect.gen(function* () {
        const updates = [...(yield* poll(POLL_SECONDS))];
        for (
          let round = 0;
          round < ALBUM_WAIT_ROUNDS && updates.at(-1)?.message?.media_group_id !== undefined;
          round++
        ) {
          const more = yield* poll(ALBUM_WAIT_SECONDS);
          if (more.length === 0) break;
          updates.push(...more);
        }
        const messages = updates.flatMap((update) =>
          update.message === undefined ? [] : [update.message],
        );
        return [inboundsFromTelegram(messages, bot), Option.some(undefined)] as const;
      }),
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
      download: Effect.fn("TelegramChannel.download")(function* (ref) {
        const file = yield* call<{ readonly file_path?: string }>("getFile", { file_id: ref });
        if (file.file_path === undefined) {
          return yield* new ChatChannelError({ reason: "unreachable", detail: "No file path" });
        }
        return yield* http.get(`${API}/file/bot${token}/${file.file_path}`).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap((response) => response.arrayBuffer),
          Effect.map((buffer) => new Uint8Array(buffer)),
          Effect.timeout("2 minutes"),
          Effect.mapError(() => new ChatChannelError({ reason: "unreachable" })),
        );
      }),
      maxDownloadBytes: TELEGRAM_MAX_DOWNLOAD_BYTES,
      typing: (chatId) =>
        call("sendChatAction", { chat_id: chatId, action: "typing" }).pipe(Effect.ignore),
    };
  });

  return { kind: "telegram", open } satisfies ChatChannelDriver;
});
