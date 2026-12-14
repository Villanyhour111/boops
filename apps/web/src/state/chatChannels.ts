import { createChatChannelEnvironmentAtoms } from "@t3tools/client-runtime/state/chat-channels";
import type { ChatChannelLink, EnvironmentId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";

export const chatChannelEnvironment = createChatChannelEnvironmentAtoms(connectionAtomRuntime);

const NO_LINKS: ReadonlyArray<ChatChannelLink> = [];

/** The environment's chat channel links, live from `chatChannels.subscribe`. */
export function useChatChannelLinks(environmentId: EnvironmentId | null) {
  const query = useEnvironmentQuery(
    environmentId === null ? null : chatChannelEnvironment.links({ environmentId, input: {} }),
  );
  return {
    links: query.data?.links ?? NO_LINKS,
    loaded: query.data !== null,
    error: query.data === null ? query.error : null,
  };
}
