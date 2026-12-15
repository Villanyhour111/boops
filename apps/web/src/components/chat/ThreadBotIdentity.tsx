import { deriveBotList, isBotConversationThread } from "@t3tools/client-runtime/state/bot-list";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useProject, useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { BotAvatar } from "../bots/BotAvatar";
import { BotCallButton } from "../bots/BotCallButton";
import { BotMenu } from "../bots/BotMenu";
import { BotStatusLabel } from "../bots/BotStatusLabel";
import { RelativeTime } from "../RelativeTime";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const NO_MACHINE_LABELS = new Map<EnvironmentId, string>();

/** The bot this thread belongs to: who it is, what it is doing, and a way to call it. */
export function ThreadBotIdentity(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const thread = useQuietThreadShell({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const project = useProject(
    thread ? { environmentId: thread.environmentId, projectId: thread.projectId } : null,
  );
  const threads = useQuietThreadShells();
  const nowMinute = useNowMinute();
  // The sidebar's own derivation, so status and last activity read the same in both places.
  const row =
    project === null
      ? undefined
      : deriveBotList({
          now: Date.parse(`${nowMinute}:00.000Z`),
          projects: [project],
          threads,
          machineLabels: NO_MACHINE_LABELS,
        })[0];
  if (!thread || !project || !row) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-identity-heading"
      title={row.name}
      showHeading={false}
    >
      <div className="flex min-w-0 items-center gap-2.5 px-2.5">
        {/* The header leaves the bot out while this card shows it, so its menu lives here too. */}
        <BotMenu project={project}>
          <BotAvatar
            avatar={row.avatar}
            name={row.name}
            size={32}
            {...(row.status === "hatching"
              ? ({ status: "idle", hatchStage: "egg" } as const)
              : ({ status: row.status } as const))}
          />
        </BotMenu>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-medium text-foreground">{row.name}</span>
          <span className="truncate text-2xs text-muted-foreground">
            {row.status === "working" || row.status === "needs-you" ? (
              <BotStatusLabel status={row.status} />
            ) : (
              <>
                Active <RelativeTime timestamp={row.lastActivityAt} />
              </>
            )}
          </span>
        </div>
        {/* Calls join a conversation; helper and Heartbeat threads have none to join. */}
        {isBotConversationThread(thread, row.mainThreadId) ? (
          <BotCallButton bot={project} threadId={props.threadId} />
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
