import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A bot posts by `card_key`, so posting it again updates the card in place.
  yield* sql`
    CREATE TABLE home_feed_cards (
      card_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      card_key TEXT NOT NULL,
      content_json TEXT NOT NULL,
      priority TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      snoozed_until TEXT,
      dismissed_at TEXT,
      response_json TEXT,
      responded_at TEXT,
      UNIQUE (project_id, card_key)
    )
  `;
  yield* sql`
    CREATE TABLE home_feed_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      last_refresh_at TEXT
    )
  `;
});
