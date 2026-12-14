import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ChatThreadStore from "../chatChannels/ChatThreadStore.ts";
import * as ConnectorCredentials from "./ConnectorCredentials.ts";

/** The T3 server's proxy path for one connection; see ConnectorProxyHttp.ts. */
export const CONNECTOR_PROXY_PATH = "/mcp-connectors";

/**
 * Which connectors a thread's bot uses right now. Kept apart from `Connectors` so the provider
 * session manager can read it without depending on orchestration.
 */
export class ConnectorServers extends Context.Service<
  ConnectorServers,
  {
    /**
     * Server names of the connected connections turned on for the thread's bot. Tokens near
     * expiry are refreshed first, so the provider's MCP connect never waits on a token endpoint.
     */
    readonly forThread: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<string>>;
  }
>()("boops/connectors/ConnectorServers") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const chatThreads = yield* ChatThreadStore.ChatThreadStore;
  // Optional so the orchestration runtime builds without HTTP or secrets, as tests do.
  const credentials = yield* Effect.serviceOption(ConnectorCredentials.ConnectorCredentials);

  const forThread: ConnectorServers["Service"]["forThread"] = Effect.fn(
    "ConnectorServers.forThread",
  )(
    function* (threadId) {
      const thread = yield* projectionStore.getThread(threadId);
      const project = yield* projects.get(thread.projectId);
      const ids = Option.match(project, {
        onNone: () => [],
        onSome: (row) => row.connectionIds,
      });
      if (ids.length === 0) return [];
      if (Option.isSome(credentials)) yield* credentials.value.refreshDue(ids);
      // An outside chat's thread gets only the connections the user shared.
      const sharedOnly = Option.isSome(yield* chatThreads.chatOf(threadId));
      const rows = yield* sql<{ readonly server_name: string }>`
        SELECT server_name FROM connector_connections
        WHERE status = 'connected' AND connection_id IN ${sql.in(ids)}
          AND (${sharedOnly ? 0 : 1} = 1 OR sharing = 'shared')
        ORDER BY server_name
      `;
      return rows.map((row) => row.server_name);
    },
    // A turn must start even when this read fails; the bot then runs without connectors.
    (effect, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not read the bot's connectors", { threadId, cause }).pipe(
            Effect.as([]),
          ),
        ),
      ),
  );

  return ConnectorServers.of({ forThread });
});

export const layer = Layer.effect(ConnectorServers, make);
