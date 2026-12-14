import { type ChatChannelKind, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export class ChatThreadStoreError extends Schema.TaggedError<ChatThreadStoreError>()(
  "ChatThreadStoreError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not read the bot's chat threads.";
  }
}

export interface ChatThreadKey {
  readonly projectId: ProjectId;
  readonly channel: ChatChannelKind;
  readonly chatId: string;
}

/**
 * Which threads hold a bot's outside chats, one per chat. Anyone in such a chat drives the
 * thread, so its turns run in the bot's home-folder sandbox and see only shared connections.
 */
export class ChatThreadStore extends Context.Service<
  ChatThreadStore,
  {
    readonly chatOf: (
      threadId: ThreadId,
    ) => Effect.Effect<Option.Option<ChatThreadKey>, ChatThreadStoreError>;
    readonly threadFor: (
      key: ChatThreadKey,
    ) => Effect.Effect<Option.Option<ThreadId>, ChatThreadStoreError>;
    readonly record: (
      key: ChatThreadKey & { readonly threadId: ThreadId },
    ) => Effect.Effect<void, ChatThreadStoreError>;
  }
>()("boops/chatChannels/ChatThreadStore") {}

interface ChatThreadRow {
  readonly project_id: string;
  readonly channel: string;
  readonly chat_id: string;
  readonly thread_id: string;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fail = (cause: unknown) => new ChatThreadStoreError({ cause });

  const chatOf: ChatThreadStore["Service"]["chatOf"] = (threadId) =>
    sql<ChatThreadRow>`SELECT * FROM chat_channel_threads WHERE thread_id = ${threadId}`.pipe(
      Effect.mapError(fail),
      Effect.map((rows) =>
        Option.fromNullishOr(rows[0]).pipe(
          Option.map((row) => ({
            projectId: ProjectId.make(row.project_id),
            channel: row.channel as ChatChannelKind,
            chatId: row.chat_id,
          })),
        ),
      ),
      Effect.withSpan("ChatThreadStore.chatOf"),
    );

  const threadFor: ChatThreadStore["Service"]["threadFor"] = (key) =>
    sql<ChatThreadRow>`
      SELECT * FROM chat_channel_threads
      WHERE project_id = ${key.projectId} AND channel = ${key.channel} AND chat_id = ${key.chatId}
    `.pipe(
      Effect.mapError(fail),
      Effect.map((rows) =>
        Option.fromNullishOr(rows[0]).pipe(Option.map((row) => ThreadId.make(row.thread_id))),
      ),
      Effect.withSpan("ChatThreadStore.threadFor"),
    );

  const record: ChatThreadStore["Service"]["record"] = Effect.fn("ChatThreadStore.record")(
    function* (key) {
      const now = DateTime.formatIso(yield* DateTime.now);
      // A chat whose thread was deleted gets a new one, so the newest thread wins.
      yield* sql`
        INSERT INTO chat_channel_threads (project_id, channel, chat_id, thread_id, created_at)
        VALUES (${key.projectId}, ${key.channel}, ${key.chatId}, ${key.threadId}, ${now})
        ON CONFLICT (project_id, channel, chat_id) DO UPDATE SET
          thread_id = excluded.thread_id,
          created_at = excluded.created_at
      `.pipe(Effect.mapError(fail));
    },
  );

  return ChatThreadStore.of({ chatOf, threadFor, record });
});

export const layer = Layer.effect(ChatThreadStore, make);

/** For tests and layers with no outside chats. */
export const layerNone = Layer.succeed(
  ChatThreadStore,
  ChatThreadStore.of({
    chatOf: Effect.fn("ChatThreadStore.none.chatOf")(function* () {
      return Option.none();
    }),
    threadFor: Effect.fn("ChatThreadStore.none.threadFor")(function* () {
      return Option.none();
    }),
    record: Effect.fn("ChatThreadStore.none.record")(function* () {}),
  }),
);
