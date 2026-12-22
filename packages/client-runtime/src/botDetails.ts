import type {
  ConnectorConnection,
  EnvironmentId,
  HomeFeedCard,
  ProjectId,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";

const sortableTime = (iso: string | null) => (iso === null ? Infinity : Date.parse(iso));

type RoutineFields = Pick<
  ScheduledTask,
  "projectId" | "threadId" | "schedule" | "enabled" | "nextRunAt" | "runCount" | "title"
>;

/**
 * The bot's routines, next to run first. Routines post into their own routine and Heartbeat
 * threads, so they belong to the bot, not to the conversation open beside them.
 */
export function botRoutines<Task extends RoutineFields>(
  tasks: ReadonlyArray<Task>,
  bot: { readonly projectId: ProjectId | null; readonly threadId: ThreadId | null },
): ReadonlyArray<Task> {
  return [...tasks]
    .filter(
      (task) =>
        (task.projectId === bot.projectId || task.threadId === bot.threadId) &&
        // A one-off that already ran has nothing left to do.
        !(task.schedule.type === "once" && task.nextRunAt === null && task.runCount > 0),
    )
    .sort(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) ||
        sortableTime(a.nextRunAt) - sortableTime(b.nextRunAt) ||
        a.title.localeCompare(b.title),
    );
}

export interface BotOpenItem<Entry> {
  readonly entry: Entry;
  /** Unticked checklist items; null for other cards. */
  readonly remaining: number | null;
  /** When a reminder or event is due. */
  readonly dueAt: string | null;
}

/** What a card still asks of the user, or null when there is nothing left to do on it. */
export function openItem<Entry extends { readonly card: HomeFeedCard }>(
  entry: Entry,
): BotOpenItem<Entry> | null {
  const { content, response } = entry.card;
  switch (content.type) {
    case "checklist": {
      const ticked = response?.type === "checked" ? new Set(response.items).size : 0;
      const remaining = content.items.length - ticked;
      return remaining > 0 ? { entry, remaining, dueAt: null } : null;
    }
    case "reminder":
      return { entry, remaining: null, dueAt: content.at ?? null };
    case "event":
      return { entry, remaining: null, dueAt: content.at };
    case "question":
    case "suggestion":
      return { entry, remaining: null, dueAt: null };
    default:
      return null;
  }
}

/**
 * The bot's home feed cards still waiting on the user: questions, offers, reminders, events and
 * unfinished checklists. The feed already leaves out finished, dismissed and snoozed cards.
 */
export function botOpenItems<
  Entry extends { readonly environmentId: EnvironmentId; readonly card: HomeFeedCard },
>(
  entries: ReadonlyArray<Entry>,
  bot: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
): ReadonlyArray<BotOpenItem<Entry>> {
  return entries
    .flatMap((entry) => {
      if (entry.environmentId !== bot.environmentId || entry.card.projectId !== bot.projectId)
        return [];
      const item = openItem(entry);
      return item === null ? [] : [item];
    })
    .sort(
      (a, b) =>
        Number(b.entry.card.priority === "high") - Number(a.entry.card.priority === "high") ||
        sortableTime(a.dueAt) - sortableTime(b.dueAt) ||
        Date.parse(b.entry.card.updatedAt) - Date.parse(a.entry.card.updatedAt),
    );
}

/** The environment's connections this bot may use, in the environment's order. */
export function botConnections(
  connections: ReadonlyArray<ConnectorConnection>,
  connectionIds: ReadonlyArray<string> | undefined,
): ReadonlyArray<ConnectorConnection> {
  const enabled = new Set(connectionIds ?? []);
  return connections.filter((connection) => enabled.has(connection.id));
}
