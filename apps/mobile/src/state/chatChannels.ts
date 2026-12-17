import { createChatChannelEnvironmentAtoms } from "@t3tools/client-runtime/state/chat-channels";
import type { ChatChannelLink, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useMemo } from "react";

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

const NO_THREAD_IDS: ReadonlySet<ThreadId> = new Set();

/** Threads outside chats talk to the environment's bots in, which stay out of conversation tabs. */
export function useChatThreadIds(environmentId: EnvironmentId | null): ReadonlySet<ThreadId> {
  const query = useEnvironmentQuery(
    environmentId === null ? null : chatChannelEnvironment.links({ environmentId, input: {} }),
  );
  const threads = query.data?.threads;
  return useMemo(
    () =>
      threads === undefined ? NO_THREAD_IDS : new Set(threads.map((thread) => thread.threadId)),
    [threads],
  );
}
