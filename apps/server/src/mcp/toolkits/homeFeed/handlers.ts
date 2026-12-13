import { HomeFeedCardContent, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as HomeFeed from "../../../homeFeed/HomeFeed.ts";
import { assertNotLinked } from "../../linkOrigin.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { HomeFeedToolkit, type PostedCard } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const decodeContent = Schema.decodeUnknownEffect(HomeFeedCardContent);

const toPost = (card: PostedCard) => {
  const { key, priority, expiresAt, ...content } = card;
  return decodeContent(content).pipe(
    Effect.mapError((error) => invalid(`Card "${key}" (${card.type}): ${error.message}`)),
    Effect.map((decoded) => ({
      key,
      content: decoded,
      ...(priority === undefined ? {} : { priority }),
      ...(expiresAt === undefined ? {} : { expiresAt }),
    })),
  );
};

export const layer = McpToolAccess.toLayer(HomeFeedToolkit, {
  home_feed: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const caller = yield* loadCaller();
      yield* assertNotLinked(caller, "post to this machine's home feed");
      if (caller.caller === undefined) {
        return yield* invalid("Only a bot's own thread can use the home feed.");
      }
      const projectId = caller.caller.projectId;
      const feed = yield* HomeFeed.HomeFeed;
      switch (input.action) {
        case "list": {
          const cards = yield* feed.listForBot(projectId);
          return {
            cards,
            message:
              cards.length === 0
                ? "You have no cards on the feed."
                : "Your unexpired cards. dismissedAt means the user dismissed it; response is how they answered.",
          };
        }
        case "post": {
          if (input.cards === undefined || input.cards.length === 0) {
            return yield* invalid("post needs cards.");
          }
          const cards = yield* Effect.forEach(input.cards, toPost);
          const saved = yield* feed.post({ projectId, cards });
          return {
            message: `Posted ${saved.map((card) => card.key).join(", ")}. Don't mention it unless the user asks.`,
          };
        }
        case "remove": {
          if (input.keys === undefined || input.keys.length === 0) {
            return yield* invalid("remove needs keys.");
          }
          const removed = yield* feed.remove({ projectId, keys: input.keys });
          return { message: `Removed ${removed} card${removed === 1 ? "" : "s"}.` };
        }
      }
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "OrchestratorMcpFailure"
          ? error
          : new OrchestratorMcpFailure({
              code: error._tag === "HomeFeedError" ? "invalid_request" : "orchestration_error",
              message: error.message,
            }),
      ),
    ),
  ),
});
