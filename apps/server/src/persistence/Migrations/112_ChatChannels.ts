import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE connector_connections ADD COLUMN sharing TEXT NOT NULL DEFAULT 'private'`;
  yield* sql`
    CREATE TABLE chat_channel_links (
      project_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_label TEXT NOT NULL,
      status TEXT NOT NULL,
      status_detail TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, channel)
    )
  `;
  yield* sql`CREATE UNIQUE INDEX chat_channel_links_account ON chat_channel_links (channel, account_id)`;
  yield* sql`
    CREATE TABLE chat_channel_threads (
      project_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      thread_id TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (project_id, channel, chat_id)
    )
  `;
});
