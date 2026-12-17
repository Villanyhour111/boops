import * as PlatformNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  ChatChannelError,
  type ChatChannelKind,
  type OrchestrationV2Command,
  type Project,
  ProjectId,
  RunId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { ChatChannelDriver, InboundChatMessage } from "./ChatChannel.ts";
import * as ChatChannels from "./ChatChannels.ts";
import * as ChatThreadStore from "./ChatThreadStore.ts";

const botId = ProjectId.make("project:jarvis");
const otherBotId = ProjectId.make("project:friday");

const projectOf = (id: ProjectId): Project => ({
  id,
  title: id,
  workspaceRoot: `/home/user/boops/${id}`,
  defaultModelSelection: {
    instanceId: "codex",
    model: "gpt-5.5",
  } as Project["defaultModelSelection"],
  scripts: [],
  createdAt: "2026-12-14T00:00:00.000Z",
  updatedAt: "2026-12-14T00:00:00.000Z",
  deletedAt: null,
});

const inbound = (overrides: Partial<InboundChatMessage>): InboundChatMessage => ({
  chatId: "-100",
  chatTitle: "Ski trip",
  messageId: "1",
  senderName: "Anna",
  text: "Who's driving?",
  media: [],
  addressed: true,
  ...overrides,
});

const makeHarness = Effect.gen(function* () {
  const incoming = yield* Queue.unbounded<InboundChatMessage>();
  const sent = yield* Queue.unbounded<{ chatId: string; text: string; replyTo?: string }>();
  const creates: Array<Extract<OrchestrationV2Command, { type: "thread.create" }>> = [];
  const sends: Array<ThreadManagementService.ThreadManagementSendInput> = [];
  const secrets = new Map<string, Uint8Array>();

  const driver: ChatChannelDriver = {
    kind: "telegram",
    open: () =>
      Effect.succeed({
        account: { accountId: "42", accountLabel: "@jarvis_bot" },
        inbound: Stream.fromQueue(incoming),
        send: (input) => Queue.offer(sent, input).pipe(Effect.asVoid),
        download: (ref) =>
          ref === "missing"
            ? Effect.fail(new ChatChannelError({ reason: "unreachable" }))
            : Effect.succeed(new TextEncoder().encode(`bytes of ${ref}`)),
        maxDownloadBytes: 2 * 1024 * 1024,
        typing: () => Effect.void,
      }),
  };

  const threads = Layer.mock(ThreadManagementService.ThreadManagementService)({
    dispatch: (command) =>
      Effect.sync(() => {
        if (command.type === "thread.create") creates.push(command);
        return {} as never;
      }),
    getThreadShell: (threadId: ThreadId) =>
      Effect.succeed(
        creates.some((create) => create.threadId === threadId)
          ? ({ id: threadId, deletedAt: null } as never)
          : null,
      ),
    sendToThread: (input) =>
      Effect.sync(() => {
        sends.push(input);
        return {
          run: { id: RunId.make(`run:${sends.length}`) },
          message: { attachments: input.attachments },
        } as never;
      }),
    waitForThread: (input) =>
      Effect.succeed({
        threadId: input.threadId,
        run: { id: input.runId!, status: "completed" } as never,
        timedOut: false,
      }),
    getThreadRecords: ((threadId: ThreadId) =>
      Effect.succeed({
        thread: { id: threadId },
        messages: [{ runId: `run:${sends.length}`, role: "assistant", text: "I am, at noon." }],
        turnItems: [],
      } as never)) as never,
  });

  const layer = ChatChannels.layer.pipe(
    Layer.provideMerge(ChatThreadStore.layer),
    Layer.provide(
      Layer.succeed(
        ChatChannels.ChatChannelDrivers,
        new Map<ChatChannelKind, ChatChannelDriver>([["telegram", driver]]),
      ),
    ),
    Layer.provide(threads),
    Layer.provide(
      Layer.mock(ProjectService.ProjectService)({
        getById: (projectId) => Effect.succeedSome(projectOf(projectId)),
      }),
    ),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provide(Layer.mock(DocumentText.DocumentText)({ ensure: () => Effect.undefined })),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "chat-channels-test-" })),
    Layer.provide(
      Layer.mock(ServerSecretStore.ServerSecretStore)({
        get: (name) => Effect.sync(() => Option.fromNullishOr(secrets.get(name))),
        set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
        remove: (name) => Effect.sync(() => void secrets.delete(name)),
      }),
    ),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provide(PlatformNodeCrypto.layer),
    Layer.provideMerge(NodeServices.layer),
  );
  return { incoming, sent, creates, sends, secrets, layer };
});

it.effect("answers people who address the bot, one thread per chat, and keeps the token", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness;
    yield* Effect.gen(function* () {
      const channels = yield* ChatChannels.ChatChannels;
      const link = yield* channels.link({ projectId: botId, channel: "telegram", token: "t-1" });
      expect(link).toMatchObject({ accountLabel: "@jarvis_bot", status: "connected" });
      expect(JSON.stringify(link)).not.toContain("t-1");

      yield* Queue.offer(harness.incoming, inbound({ messageId: "0", addressed: false }));
      yield* Queue.offer(harness.incoming, inbound({}));
      expect(yield* Queue.take(harness.sent)).toEqual({
        chatId: "-100",
        text: "I am, at noon.",
        replyTo: "1",
      });
      // The unaddressed message came first and started nothing.
      expect(harness.sends).toHaveLength(1);
      expect(harness.creates).toMatchObject([{ projectId: botId, title: "Telegram · Ski trip" }]);
      expect(harness.sends[0]).toMatchObject({
        threadId: harness.creates[0]!.threadId,
        text: "Who's driving?",
        chat: { channel: "telegram", chatTitle: "Ski trip", senderName: "Anna" },
        mode: "queue",
      });

      yield* Queue.offer(harness.incoming, inbound({ messageId: "2", senderName: "Ben" }));
      expect((yield* Queue.take(harness.sent)).replyTo).toBe("2");
      expect(harness.creates).toHaveLength(1);
      expect(harness.sends[1]?.threadId).toBe(harness.creates[0]!.threadId);

      const chatThreads = yield* ChatThreadStore.ChatThreadStore;
      expect(
        Option.getOrUndefined(yield* chatThreads.chatOf(harness.creates[0]!.threadId)),
      ).toEqual({ projectId: botId, channel: "telegram", chatId: "-100" });
      expect((yield* Stream.runHead(channels.subscribe)).pipe(Option.getOrThrow).threads).toEqual([
        { projectId: botId, channel: "telegram", threadId: harness.creates[0]!.threadId },
      ]);

      // One bot per account.
      const taken = yield* channels
        .link({ projectId: otherBotId, channel: "telegram", token: "t-2" })
        .pipe(Effect.flip);
      expect(taken.reason).toBe("account_in_use");

      yield* channels.unlink({ projectId: botId, channel: "telegram" });
      expect(harness.secrets.size).toBe(0);
      expect((yield* Stream.runHead(channels.subscribe)).pipe(Option.getOrThrow).links).toEqual([]);
    }).pipe(Effect.provide(harness.layer));
  }),
);

it.effect("passes a chat's photos and files to the bot as attachments", () =>
  Effect.gen(function* () {
    const harness = yield* makeHarness;
    yield* Effect.gen(function* () {
      const channels = yield* ChatChannels.ChatChannels;
      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      yield* channels.link({ projectId: botId, channel: "telegram", token: "t-1" });
      const media = (ref: string, type: "image" | "file", name: string, sizeBytes?: number) => ({
        type,
        ref,
        name,
        mimeType: type === "image" ? "image/jpeg" : "application/pdf",
        sizeBytes,
      });
      yield* Queue.offer(
        harness.incoming,
        inbound({
          text: "",
          media: [
            media("photo-1", "image", "photo-1.jpg"),
            media("menu", "file", "menu.pdf"),
            media("huge", "file", "huge.pdf", 3 * 1024 * 1024),
            media("missing", "image", "gone.jpg"),
          ],
        }),
      );
      yield* Queue.take(harness.sent);

      const sent = harness.sends[0]!;
      expect(sent.text).toBe(
        "[Sent too, but not passed on: huge.pdf (larger than 2 MB); gone.jpg (could not be downloaded)]",
      );
      expect(sent.attachments).toMatchObject([
        { type: "image", name: "photo-1.jpg", mimeType: "image/jpeg", sizeBytes: 16 },
        { type: "file", name: "menu.pdf", mimeType: "application/pdf", sizeBytes: 13 },
      ]);
      // Claimed into the thread, with no pending upload left behind.
      const files = yield* fileSystem.readDirectory(config.attachmentsDir);
      expect(files.filter((name) => name.startsWith("pending-"))).toEqual([]);
      for (const attachment of sent.attachments) {
        expect(attachment.id.startsWith("pending-")).toBe(false);
        expect(files.some((name) => name.startsWith(attachment.id))).toBe(true);
      }
    }).pipe(Effect.provide(harness.layer));
  }),
);
