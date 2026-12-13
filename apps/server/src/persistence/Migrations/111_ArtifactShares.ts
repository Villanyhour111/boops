import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE artifacts ADD COLUMN share_id TEXT`;
  yield* sql`ALTER TABLE artifacts ADD COLUMN share_visibility TEXT`;
  yield* sql`ALTER TABLE artifacts ADD COLUMN share_host TEXT`;
  yield* sql`CREATE UNIQUE INDEX artifacts_share_id ON artifacts (share_id) WHERE share_id IS NOT NULL`;
});
