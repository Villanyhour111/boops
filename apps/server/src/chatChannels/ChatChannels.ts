import {
  type ChatAttachment,
  ChatAttachmentId,
  type ChatChannelKind,
  type ChatChannelLink,
  type ChatChannelsLinkInput,
  type ChatChannelsSnapshot,
  type ChatChannelsUnlinkInput,
  ChatChannelError,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  getProviderAttachmentLimitError,
  MessageId,
  type Project,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  ProjectId,
  type RunId,
  ThreadId,
  chatChannelLabel,
} from "@t3tools/contracts";
import { subagentResultForRun } from "@t3tools/provider-core/server/subagentProjection";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as FiberMap from "effect/FiberMap";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as AttachmentUpload from "../assets/AttachmentUpload.ts";
import { attachmentFileExtension, createPendingAttachmentId } from "../attachmentStore.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import type * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../orchestration-v2/ThreadMessageIntake.ts";
import * as ProjectService from "../project/ProjectService.ts";
import type * as DocumentText from "../provider/DocumentText.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { ChatChannelDriver, ChatChannelSession, InboundChatMessage } from "./ChatChannel.ts";
import * as ChatThreadStore from "./ChatThreadStore.ts";
import { makeTelegramDriver } from "./telegram.ts";

/** How long a chat waits for the bot's answer before it gives up on that turn. */
const REPLY_TIMEOUT = Duration.minutes(30);
/** Telegram shows "typing" for five seconds per call. */
const TYPING_EVERY = Duration.seconds(4);

export class ChatChannelDrivers extends Context.Service<
  ChatChannelDrivers,
  ReadonlyMap<ChatChannelKind, ChatChannelDriver>
>()("boops/chatChannels/ChatChannels/ChatChannelDrivers") {}

export class ChatChannels extends Context.Service<
  ChatChannels,
  {
    /** The links now, then again after every change. */
    readonly subscribe: Stream.Stream<ChatChannelsSnapshot, ChatChannelError>;
    readonly link: (
      input: ChatChannelsLinkInput,
    ) => Effect.Effect<ChatChannelLink, ChatChannelError>;
    readonly unlink: (input: ChatChannelsUnlinkInput) => Effect.Effect<void, ChatChannelError>;
    /** Listens on every link until the server stops. */
    readonly start: Effect.Effect<void>;
  }
>()("boops/chatChannels/ChatChannels") {}

interface LinkRow {
  readonly project_id: string;
  readonly channel: string;
  readonly account_id: string;
  readonly account_label: string;
  readonly status: string;
  readonly status_detail: string | null;
  readonly created_at: string;
}

interface ThreadRow {
  readonly project_id: string;
  readonly channel: string;
  readonly thread_id: string;
}

const toLink = (row: LinkRow): ChatChannelLink => ({
  projectId: ProjectId.make(row.project_id),
  channel: row.channel as ChatChannelKind,
  accountLabel: row.account_label,
  status: row.status === "connected" ? "connected" : "error",
  statusDetail: row.status_detail,
  createdAt: row.created_at,
});

const secretName = (projectId: string, channel: string) => `chat-channel-${projectId}-${channel}`;
const linkKey = (projectId: string, channel: string) => `${projectId}:${channel}`;

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/**
 * Downloads a message's media into pending uploads, the way the app uploads attachments, so the
 * send claims them for the thread. Whatever can't come along is named in `skipped`.
 */
const stageMedia = Effect.fn("ChatChannels.stageMedia")(function* (
  session: ChatChannelSession,
  message: InboundChatMessage,
) {
  const staged: ChatAttachment[] = [];
  const skipped: string[] = [];
  for (const media of message.media) {
    const limit = Math.min(
      session.maxDownloadBytes,
      media.type === "image"
        ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
        : PROVIDER_SEND_TURN_MAX_FILE_BYTES,
    );
    const tooLarge = `${media.name} (larger than ${megabytes(limit)})`;
    if ((media.sizeBytes ?? 0) > limit) {
      skipped.push(tooLarge);
      continue;
    }
    const downloaded = yield* session.download(media.ref).pipe(
      Effect.tapError((cause) => Effect.logWarning("Could not download chat media", { cause })),
      Effect.option,
    );
    if (Option.isNone(downloaded)) {
      skipped.push(`${media.name} (could not be downloaded)`);
      continue;
    }
    const bytes = downloaded.value;
    if (bytes.byteLength === 0 || bytes.byteLength > limit) {
      skipped.push(bytes.byteLength === 0 ? `${media.name} (empty)` : tooLarge);
      continue;
    }
    const id = createPendingAttachmentId(
      media.type === "file" ? attachmentFileExtension(media.name) : undefined,
    );
    const attachment: ChatAttachment = {
      type: media.type,
      id: ChatAttachmentId.make(id),
      name: media.name,
      mimeType: media.mimeType.toLowerCase(),
      sizeBytes: bytes.byteLength,
    };
    if (getProviderAttachmentLimitError([...staged, attachment]) !== undefined) {
      skipped.push(`${media.name} (over the limit for one message)`);
      continue;
    }
    const stored = yield* AttachmentUpload.storeAttachmentUpload(
      {
        version: 1,
        kind: "attachment-upload",
        type: media.type,
        attachmentId: id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        expiresAt: 0,
      },
      bytes,
    );
    if (!stored.ok) {
      skipped.push(`${media.name} (could not be saved)`);
      continue;
    }
    staged.push(attachment);
  }
  return { staged, skipped };
});

/** Only the thread a chat starts has this title; the bot or the user can rename it. */
const chatThreadTitle = (channel: ChatChannelKind, message: InboundChatMessage) =>
  `${chatChannelLabel(channel)} · ${message.chatTitle ?? message.senderName}`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const drivers = yield* ChatChannelDrivers;
  const chatThreads = yield* ChatThreadStore.ChatThreadStore;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const random = yield* SecureRandom.SecureRandom;
  const attachmentServices = yield* Effect.context<
    | ThreadManagementService.ThreadManagementService
    | ServerConfig.ServerConfig
    | FileSystem.FileSystem
    | Path.Path
    | SecureRandom.SecureRandom
    | DocumentText.DocumentText
  >();
  const changes = yield* PubSub.unbounded<void>();
  const listeners = yield* FiberMap.make<string>();
  const replies = yield* FiberSet.make();

  const storage = (cause: unknown) => new ChatChannelError({ reason: "storage", cause });
  const published = PubSub.publish(changes, undefined).pipe(Effect.asVoid);
  const driverFor = (channel: ChatChannelKind) =>
    Effect.fromOption(Option.fromNullishOr(drivers.get(channel))).pipe(
      Effect.mapError(
        () => new ChatChannelError({ reason: "unreachable", detail: "No such channel" }),
      ),
    );

  const readRows = sql<LinkRow>`SELECT * FROM chat_channel_links ORDER BY created_at`.pipe(
    Effect.mapError(storage),
  );
  const readRow = (projectId: string, channel: string) =>
    sql<LinkRow>`
      SELECT * FROM chat_channel_links WHERE project_id = ${projectId} AND channel = ${channel}
    `.pipe(
      Effect.mapError(storage),
      Effect.map((rows) => Option.fromNullishOr(rows[0])),
    );
  const setStatus = Effect.fn("ChatChannels.setStatus")(
    function* (projectId: string, channel: string, detail: string | null) {
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* sql`
        UPDATE chat_channel_links
        SET status = ${detail === null ? "connected" : "error"}, status_detail = ${detail},
          updated_at = ${now}
        WHERE project_id = ${projectId} AND channel = ${channel}
          AND (status != ${detail === null ? "connected" : "error"}
            OR COALESCE(status_detail, '') != ${detail ?? ""})
      `;
      yield* published;
    },
    (effect) => Effect.ignore(effect),
  );

  const readThreads = sql<ThreadRow>`
    SELECT project_id, channel, thread_id FROM chat_channel_threads ORDER BY created_at
  `.pipe(Effect.mapError(storage));

  const list = Effect.all([readRows, readThreads]).pipe(
    Effect.map(([links, threads]) => ({
      links: links.map(toLink),
      threads: threads.map((row) => ({
        projectId: ProjectId.make(row.project_id),
        channel: row.channel as ChatChannelKind,
        threadId: ThreadId.make(row.thread_id),
      })),
    })),
  );

  const subscribe: ChatChannels["Service"]["subscribe"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before the first read so no change between them is missed.
      const signals = yield* PubSub.subscribe(changes);
      return Stream.concat(
        Stream.fromEffect(list),
        Stream.fromSubscription(signals).pipe(Stream.mapEffect(() => list)),
      );
    }),
  );

  const modelFor = (project: Project) =>
    settings.getSettings.pipe(
      Effect.map(
        (current) =>
          current.projectSettingsOverrides[project.id]?.defaultModelSelection ??
          project.defaultModelSelection,
      ),
    );

  /** The chat's thread in the bot, made on its first message and again if the user deleted it. */
  const threadForChat = Effect.fn("ChatChannels.threadForChat")(function* (
    project: Project,
    channel: ChatChannelKind,
    message: InboundChatMessage,
  ) {
    const key = { projectId: project.id, channel, chatId: message.chatId };
    const existing = yield* chatThreads.threadFor(key);
    if (Option.isSome(existing)) {
      const shell = yield* threads.getThreadShell(existing.value);
      if (shell !== null && shell.deletedAt === null) return existing.value;
    }
    const modelSelection = yield* modelFor(project);
    if (modelSelection === null) return undefined;
    const id = yield* random.uuidV4();
    const threadId = ThreadId.make(id);
    yield* threads.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "server",
      commandId: CommandId.make(`chat-thread:${id}`),
      threadId,
      projectId: project.id,
      title: chatThreadTitle(channel, message),
      modelSelection,
      runtimeMode: DEFAULT_RUNTIME_MODE,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: null,
      worktreePath: null,
    });
    yield* chatThreads.record({ ...key, threadId });
    yield* published;
    return threadId;
  });

  /** Waits for the run's answer, showing the bot typing meanwhile, and posts it to the chat. */
  const replyWhenDone = Effect.fn("ChatChannels.replyWhenDone")(function* (input: {
    readonly session: ChatChannelSession;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly message: InboundChatMessage;
  }) {
    const typing = input.session
      .typing(input.message.chatId)
      .pipe(Effect.repeat(Schedule.spaced(TYPING_EVERY)), Effect.asVoid);
    const waited = yield* threads
      .waitForThread({
        projectId: input.projectId,
        threadId: input.threadId,
        runId: input.runId,
        timeoutMs: Duration.toMillis(REPLY_TIMEOUT),
        untilDelegatedWorkSettled: true,
      })
      .pipe(Effect.raceFirst(typing.pipe(Effect.andThen(Effect.never))));
    const run = waited.resultRun ?? waited.run;
    if (waited.timedOut || run === null) return;
    const records = yield* threads.getThreadRecords(input.threadId, ["messages", "turnItems"], {
      messageRoles: ["assistant"],
      messageRunIds: [run.id],
      turnItemRunIds: [run.id],
      turnItemTypes: ["assistant_message", "error"],
    });
    const text =
      run.status === "completed"
        ? subagentResultForRun(records, run).text.trim()
        : run.status === "failed"
          ? "Sorry, something went wrong on my side. Try again in a bit."
          : "";
    // An empty answer is the bot choosing to stay quiet.
    if (text === "") return;
    yield* input.session.send({
      chatId: input.message.chatId,
      text,
      replyTo: input.message.messageId,
    });
  });

  const handle = Effect.fn("ChatChannels.handle")(function* (
    projectId: ProjectId,
    channel: ChatChannelKind,
    session: ChatChannelSession,
    message: InboundChatMessage,
  ) {
    if (!message.addressed) return;
    const project = Option.getOrUndefined(yield* projects.getById(projectId));
    // A deleted bot's link goes with it; an archived bot keeps its link but stays quiet.
    if (project === undefined) return yield* unlink({ projectId, channel });
    if (project.archivedAt != null) return;
    const threadId = yield* threadForChat(project, channel, message);
    if (threadId === undefined) {
      return yield* Effect.logWarning("A chat message reached a bot with no model", {
        projectId,
        channel,
      });
    }
    const id = yield* random.uuidV4();
    const { staged, skipped } = yield* stageMedia(session, message);
    const text = [
      message.text,
      skipped.length === 0 ? undefined : `[Sent too, but not passed on: ${skipped.join("; ")}]`,
    ]
      .filter(Boolean)
      .join("\n\n");
    // Queued, so a message never cuts into the turn answering someone else.
    const sent = yield* ThreadMessageIntake.sendToThread({
      projectId,
      threadId,
      commandId: CommandId.make(`chat-message:${id}`),
      messageId: MessageId.make(`chat-message:${id}`),
      chat: {
        channel,
        ...(message.chatTitle === undefined ? {} : { chatTitle: message.chatTitle }),
        senderName: message.senderName,
      },
      text,
      attachments: staged,
      mode: "queue",
      // Someone outside wrote it, not the user; the user's own messages wake notifications.
      createdBy: "agent",
      creationSource: "server",
    }).pipe(
      // The send copies uploads into the thread; nothing else will claim these.
      Effect.ensuring(
        Effect.forEach(staged, (attachment) =>
          AttachmentUpload.deletePendingAttachment(attachment.id),
        ),
      ),
    );
    yield* FiberSet.run(
      replies,
      replyWhenDone({ session, projectId, threadId, runId: sent.run.id, message }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not answer a chat message", { projectId, channel, cause }),
        ),
      ),
    );
  });

  /** Signs in and handles messages; a failure marks the link and tries again after a while. */
  const listen = Effect.fn("ChatChannels.listen")(
    function* (projectId: ProjectId, channel: ChatChannelKind) {
      const driver = yield* driverFor(channel);
      const token = yield* secrets.get(secretName(projectId, channel)).pipe(
        Effect.mapError(storage),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(new ChatChannelError({ reason: "invalid_token" })),
            onSome: (bytes) => Effect.succeed(new TextDecoder().decode(bytes)),
          }),
        ),
      );
      const session = yield* driver.open(token);
      yield* setStatus(projectId, channel, null);
      yield* session.inbound.pipe(
        Stream.runForEach((message) =>
          handle(projectId, channel, session, message).pipe(
            Effect.provide(attachmentServices),
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not hand a chat message to the bot", {
                projectId,
                channel,
                cause,
              }),
            ),
          ),
        ),
      );
    },
    (effect, projectId, channel) =>
      effect.pipe(
        Effect.tapError((error) => setStatus(projectId, channel, error.message)),
        Effect.retry(
          Schedule.min([
            Schedule.exponential(Duration.seconds(2)),
            Schedule.spaced(Duration.minutes(2)),
          ]),
        ),
        Effect.forever,
      ),
  );

  const startListening = (projectId: ProjectId, channel: ChatChannelKind) =>
    FiberMap.run(listeners, linkKey(projectId, channel), listen(projectId, channel)).pipe(
      Effect.asVoid,
    );

  const link: ChatChannels["Service"]["link"] = Effect.fn("ChatChannels.link")(function* (input) {
    const driver = yield* driverFor(input.channel);
    const session = yield* driver.open(input.token);
    const owner = yield* sql<LinkRow>`
      SELECT * FROM chat_channel_links
      WHERE channel = ${input.channel} AND account_id = ${session.account.accountId}
    `.pipe(Effect.mapError(storage));
    if (owner[0] !== undefined && owner[0].project_id !== input.projectId) {
      return yield* new ChatChannelError({ reason: "account_in_use" });
    }
    // Stop the old listener first, so two never poll one account.
    yield* FiberMap.remove(listeners, linkKey(input.projectId, input.channel));
    yield* secrets
      .set(secretName(input.projectId, input.channel), new TextEncoder().encode(input.token))
      .pipe(Effect.mapError(storage));
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT INTO chat_channel_links (
        project_id, channel, account_id, account_label, status, status_detail, created_at, updated_at
      ) VALUES (
        ${input.projectId}, ${input.channel}, ${session.account.accountId},
        ${session.account.accountLabel}, 'connected', NULL, ${now}, ${now}
      )
      ON CONFLICT (project_id, channel) DO UPDATE SET
        account_id = excluded.account_id,
        account_label = excluded.account_label,
        status = 'connected',
        status_detail = NULL,
        updated_at = excluded.updated_at
    `.pipe(Effect.mapError(storage));
    yield* published;
    yield* startListening(input.projectId, input.channel);
    const row = yield* readRow(input.projectId, input.channel);
    return toLink(Option.getOrThrow(row));
  });

  // Forgets the link before stopping its listener, which may be the fiber running this.
  const unlink: ChatChannels["Service"]["unlink"] = Effect.fn("ChatChannels.unlink")(
    function* (input) {
      yield* sql`
        DELETE FROM chat_channel_links
        WHERE project_id = ${input.projectId} AND channel = ${input.channel}
      `.pipe(Effect.mapError(storage));
      yield* secrets
        .remove(secretName(input.projectId, input.channel))
        .pipe(Effect.mapError(storage));
      yield* published;
      yield* FiberMap.remove(listeners, linkKey(input.projectId, input.channel));
    },
  );

  const start: ChatChannels["Service"]["start"] = readRows.pipe(
    Effect.flatMap((rows) =>
      Effect.forEach(
        rows,
        (row) => startListening(ProjectId.make(row.project_id), row.channel as ChatChannelKind),
        { discard: true },
      ),
    ),
    Effect.catchCause((cause) => Effect.logWarning("Could not start the chat channels", { cause })),
    Effect.withSpan("ChatChannels.start"),
  );

  return ChatChannels.of({ subscribe, link, unlink, start });
});

export const layer = Layer.effect(ChatChannels, make);

export const layerDrivers = Layer.effect(
  ChatChannelDrivers,
  makeTelegramDriver.pipe(
    Effect.map(
      (telegram) => new Map<ChatChannelKind, ChatChannelDriver>([[telegram.kind, telegram]]),
    ),
  ),
);
