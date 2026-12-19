import { useAtomValue } from "@effect/atom-react";
import { botAttention, deriveBotList } from "@t3tools/client-runtime/state/bot-list";
import { useMemo } from "react";

import { useProjects } from "../../state/entities";
import { environmentThreadShells } from "../../state/threads";

const NO_MACHINE_LABELS = new Map();

/**
 * How many bots the menu flags (an unread reply, or a question), leaving out the open
 * conversation, like the count on Messages' back button. 0 while `enabled` is false.
 */
export function useOtherBotsAttentionCount(
  open: { readonly environmentId: string; readonly threadId: string },
  enabled: boolean,
) {
  const projects = useProjects();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const { environmentId, threadId } = open;
  return useMemo(() => {
    if (!enabled) return 0;
    const rows = deriveBotList({
      projects,
      threads: threads.filter(
        (thread) => thread.id !== threadId || thread.environmentId !== environmentId,
      ),
      machineLabels: NO_MACHINE_LABELS,
    });
    return rows.filter((row) => botAttention(row) !== null).length;
  }, [enabled, projects, threads, environmentId, threadId]);
}
