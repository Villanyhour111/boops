import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE artifacts ADD COLUMN data_json TEXT NOT NULL DEFAULT 'null'`;
  yield* sql`ALTER TABLE artifacts ADD COLUMN data_revision INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN artifact_id TEXT REFERENCES artifacts(artifact_id) ON DELETE CASCADE`;
  yield* sql`CREATE INDEX idx_scheduled_tasks_artifact ON scheduled_tasks(artifact_id) WHERE artifact_id IS NOT NULL`;
});
