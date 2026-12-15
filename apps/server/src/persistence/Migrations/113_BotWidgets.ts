import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A bot publishes by `widget_key`, so publishing it again updates the widget in place.
  yield* sql`
    CREATE TABLE bot_widgets (
      widget_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      widget_key TEXT NOT NULL,
      spec_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (project_id, widget_key)
    )
  `;
  // When an app that renders widgets last synced, so bots only offer widgets it can show.
  yield* sql`
    CREATE TABLE bot_widget_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      renderer INTEGER NOT NULL,
      last_client_at TEXT NOT NULL
    )
  `;
  // A widget shows how old its data is.
  yield* sql`ALTER TABLE artifacts ADD COLUMN data_updated_at TEXT`;
});
