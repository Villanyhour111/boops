import { describe, expect, it } from "@effect/vitest";

import {
  inboundFromTelegram,
  inboundsFromTelegram,
  splitForTelegram,
  type TelegramMessage,
} from "./telegram.ts";

const bot = { id: 42, username: "jarvis_bot" };
const anna = { id: 7, first_name: "Anna", last_name: "Kovacs" };
const group = { id: -100, type: "supergroup", title: "Ski trip" };

// Overrides may unset fields, which `Partial` under exactOptionalPropertyTypes forbids.
const message = (overrides: object): TelegramMessage =>
  ({ message_id: 5, from: anna, chat: group, text: "hello", ...overrides }) as TelegramMessage;

describe("inboundFromTelegram", () => {
  it.each([
    ["any direct message", { chat: { id: 7, type: "private" } }, true],
    ["a group message that names nobody", {}, false],
    [
      "a mention of the bot, in any case",
      { text: "@Jarvis_Bot who drives?", entities: [{ type: "mention", offset: 0, length: 11 }] },
      true,
    ],
    [
      "a mention of someone else",
      { text: "@anna_k who drives?", entities: [{ type: "mention", offset: 0, length: 7 }] },
      false,
    ],
    [
      "a mention after an emoji, counted in UTF-16 units",
      { text: "🎿 @jarvis_bot hi", entities: [{ type: "mention", offset: 3, length: 11 }] },
      true,
    ],
    [
      "a text mention of the bot",
      {
        text: "Jarvis, hi",
        entities: [{ type: "text_mention", offset: 0, length: 6, user: { id: 42 } }],
      },
      true,
    ],
    [
      "a command addressed to the bot",
      { text: "/ask@jarvis_bot hi", entities: [{ type: "bot_command", offset: 0, length: 15 }] },
      true,
    ],
    [
      "a command for another bot",
      { text: "/ask@other_bot hi", entities: [{ type: "bot_command", offset: 0, length: 14 }] },
      false,
    ],
    ["a reply to the bot", { reply_to_message: { from: { id: 42 } } }, true],
    [
      "a captioned photo that mentions the bot",
      {
        text: undefined,
        caption: "@jarvis_bot what is this?",
        caption_entities: [{ type: "mention", offset: 0, length: 11 }],
      },
      true,
    ],
  ] as const)("addresses the bot for %s: %s", (_name, overrides, addressed) => {
    expect(inboundFromTelegram(message(overrides), bot)?.addressed).toBe(addressed);
  });

  it("names the chat and sender, and skips what there is nothing to answer", () => {
    expect(inboundFromTelegram(message({}), bot)).toEqual({
      chatId: "-100",
      chatTitle: "Ski trip",
      messageId: "5",
      senderName: "Anna Kovacs",
      text: "hello",
      media: [],
      addressed: false,
    });
    expect(
      inboundFromTelegram(
        message({ chat: { id: 7, type: "private" }, from: { id: 7, username: "anna_k" } }),
        bot,
      ),
    ).toMatchObject({ chatTitle: undefined, senderName: "@anna_k" });
    expect(inboundFromTelegram(message({ text: undefined }), bot)).toBeUndefined();
    expect(inboundFromTelegram(message({ text: "  " }), bot)).toBeUndefined();
    // Two bots in a group would answer each other forever.
    expect(
      inboundFromTelegram(message({ from: { id: 9, is_bot: true, first_name: "Bot" } }), bot),
    ).toBeUndefined();
  });
});

describe("Telegram media", () => {
  const direct = { chat: { id: 7, type: "private" }, text: undefined };
  const photo = (id: string, width: number) => ({
    file_id: id,
    width,
    height: width,
    file_size: width * 10,
  });

  it("passes on a photo without a caption, at its largest size", () => {
    expect(
      inboundFromTelegram(
        message({
          ...direct,
          photo: [photo("small", 90), photo("large", 1280), photo("mid", 320)],
        }),
        bot,
      ),
    ).toMatchObject({
      text: "",
      addressed: true,
      media: [
        {
          type: "image",
          ref: "large",
          name: "photo-5.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 12800,
        },
      ],
    });
  });

  it.each([
    [
      "an image sent as a file",
      { document: { file_id: "d", file_name: "scan.png", mime_type: "image/png" } },
      [{ type: "image", name: "scan.png", mimeType: "image/png" }],
      "",
    ],
    [
      "an image the bot can't view, as a file",
      { document: { file_id: "d", file_name: "IMG_1.HEIC", mime_type: "image/heic" } },
      [{ type: "file", name: "IMG_1.HEIC", mimeType: "image/heic" }],
      "",
    ],
    [
      "a PDF",
      { document: { file_id: "d", file_name: "menu.pdf", mime_type: "application/pdf" } },
      [{ type: "file", name: "menu.pdf", mimeType: "application/pdf" }],
      "",
    ],
    [
      "a GIF, once though Telegram also sends it as a document",
      {
        animation: { file_id: "a", mime_type: "video/mp4" },
        document: { file_id: "a", mime_type: "video/mp4" },
      },
      [{ type: "file", ref: "a", name: "animation.mp4" }],
      "",
    ],
    ["a voice note", { voice: { file_id: "v" } }, [{ type: "file", mimeType: "audio/ogg" }], ""],
    [
      "a sticker",
      { sticker: { file_id: "s", emoji: "🎿" } },
      [{ type: "image", name: "sticker.webp", mimeType: "image/webp" }],
      "",
    ],
    [
      "an animated sticker, as words",
      { sticker: { file_id: "s", emoji: "🎿", is_animated: true } },
      [],
      "[Sent a 🎿 sticker]",
    ],
  ] as const)("passes on %s", (_name, overrides, media, text) => {
    const inbound = inboundFromTelegram(message({ ...direct, ...overrides }), bot);
    expect(inbound?.media).toHaveLength(media.length);
    expect(inbound).toMatchObject({ text, media });
  });

  it("makes an album one message, addressed if its caption names the bot", () => {
    const album = (id: number, overrides: object) =>
      message({ message_id: id, text: undefined, media_group_id: "g1", ...overrides });
    expect(
      inboundsFromTelegram(
        [
          album(10, { photo: [photo("p1", 100)] }),
          album(11, {
            photo: [photo("p2", 100)],
            caption: "@jarvis_bot which one?",
            caption_entities: [{ type: "mention", offset: 0, length: 11 }],
          }),
          message({ message_id: 12, text: "unrelated" }),
          album(13, { photo: [photo("p3", 100)] }),
        ],
        bot,
      ),
    ).toMatchObject([
      {
        messageId: "10",
        text: "@jarvis_bot which one?",
        addressed: true,
        media: [{ ref: "p1" }, { ref: "p2" }, { ref: "p3" }],
      },
      { messageId: "12", text: "unrelated", media: [], addressed: false },
    ]);
  });
});

describe("splitForTelegram", () => {
  it("keeps every piece under the limit, cutting at line breaks where it can", () => {
    expect(splitForTelegram("short", 10)).toEqual(["short"]);
    expect(splitForTelegram("first line\nsecond line", 15)).toEqual(["first line", "second line"]);
    expect(splitForTelegram("a".repeat(25), 10)).toEqual(["a".repeat(10), "a".repeat(10), "aaaaa"]);
    expect(splitForTelegram("  \n ")).toEqual([]);
  });
});
