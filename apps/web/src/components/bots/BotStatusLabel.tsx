import type { BotAttention, BotStatus } from "@t3tools/client-runtime/state/bot-list";

import { cn } from "~/lib/utils";

const STATUS_PRESENTATION = {
  "needs-you": {
    label: "Needs you",
    className: "text-amber-600 dark:text-amber-300/90",
    dotClassName: "bg-amber-500 dark:bg-amber-300/90",
  },
  working: {
    label: "Working",
    className: "text-sky-600 dark:text-sky-300/80",
    dotClassName: "bg-sky-500 dark:bg-sky-300/80",
  },
} as const;

/** The dot that flags a bot, tab, or section for the user. */
export const BOT_ATTENTION_DOT = {
  "needs-you": { label: "Needs you", className: "bg-warning" },
  unread: { label: "Unread", className: "bg-primary" },
} as const satisfies Record<BotAttention, { label: string; className: string }>;

/** Only needs-you and working get a label; callers show the last message otherwise. */
export function BotStatusLabel(props: {
  readonly status: BotStatus;
  readonly className?: string | undefined;
}) {
  if (props.status !== "needs-you" && props.status !== "working") return null;
  const presentation = STATUS_PRESENTATION[props.status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 font-medium",
        presentation.className,
        props.className,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", presentation.dotClassName)} />
      {presentation.label}
    </span>
  );
}
