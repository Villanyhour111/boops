import { chatChannelLabel } from "@t3tools/contracts";
import type {
  OrchestrationMessageContext,
  OrchestrationV2AppThread,
  ThreadId,
} from "@t3tools/contracts";

/**
 * The agent text of a message from another bot, one of the bot's background threads, or
 * a voice call: a routing line naming the sender and how to answer, then the sender's words. People
 * see the sender on the message row.
 */
export function withBotMessageHeader(
  text: string,
  context: OrchestrationMessageContext | undefined,
): string {
  const call = context?.call;
  if (call !== undefined) {
    const header =
      call.kind === "request"
        ? "[Said on a voice call. Your voice passed it on and reads your reply to the user, so answer in a few plain spoken sentences, without markdown, tables or links unless they asked for one. If they are saying goodbye or want the call ended, call end_call.]"
        : "[The user's voice call with you just ended; your voice spoke for you. Its transcript is below, and requests from it already reached you as their own messages. Save anything durable to memory/, then reply in one short line.]";
    return `${header}\n\n${text}`;
  }
  const chat = context?.chat;
  if (chat !== undefined) {
    const channel = chatChannelLabel(chat.channel);
    const where =
      chat.chatTitle === undefined
        ? `a direct ${channel} chat`
        : `the ${channel} group "${chat.chatTitle}"`;
    return `[From ${chat.senderName} in ${where}. This thread is that chat: anyone in it can talk to you, and your reply goes back to it as plain text, so keep it short and skip markdown. The user is not in it and does not see this; use tell_main_conversation if they must know something. Reply with nothing to stay quiet. Reactions don't reach the chat.]\n\n${text}`;
  }
  const bot = context?.bot;
  if (bot === undefined) return text;
  if (bot.relation === "background") {
    return `[From your background thread "${bot.name}". The user has not seen this; tell them what needs them.]\n\n${text}`;
  }
  const from =
    bot.relation === "parent"
      ? `${bot.name}, your parent bot. Answer it with report_to_parent`
      : bot.relation === "child"
        ? `${bot.name}, a bot you created. Answer it with message_child_bot`
        : `${bot.name}, another bot. Answer it with message_bot, projectId ${bot.projectId}`;
  return `[From ${from}, or not at all if nothing needs saying. This turn is background: the user does not see what you write or get notified. Only if they must decide or act, or are waiting for this answer, call tell_user and write it to them; never tell them what you pass between bots.]\n\n${text}`;
}

const REACTION_EXCERPT_CHARS = 80;

/**
 * The agent text of the user's next message after they reacted to the agent's messages, as a
 * tapback: which emoji, on which message.
 */
export function withReactionsHeader(
  text: string,
  reactions: ReadonlyArray<{ readonly emoji: string; readonly text: string }>,
): string {
  if (reactions.length === 0) return text;
  const excerpts = reactions.map(({ emoji, text: reacted }) => `${emoji} to "${excerpt(reacted)}"`);
  return `[Since your last turn, the user reacted ${excerpts.join(", ")}.]\n\n${text}`;
}

function excerpt(text: string): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > REACTION_EXCERPT_CHARS ? `${line.slice(0, REACTION_EXCERPT_CHARS)}…` : line;
}

const REACTION_ASKS: Partial<Record<string, string>> = {
  "❓": "They have a question about it: explain it or ask what is unclear.",
  "👎": "They think it is wrong or unhelpful: fix it or ask what is off.",
};

const OWN_MESSAGE_REACTION_ASKS: Partial<Record<string, string>> = {
  "❓": "They are still waiting on it: answer it.",
  "‼️": "They want it to stand out: act on it now.",
};

/**
 * The turn a reaction that asks for something starts, or undefined for one that needs nothing.
 * `own` is the user reacting to a message they sent.
 */
export function reactionWakeText(emoji: string, reacted: string, own: boolean): string | undefined {
  const ask = (own ? OWN_MESSAGE_REACTION_ASKS : REACTION_ASKS)[emoji];
  return ask === undefined
    ? undefined
    : `[The user reacted ${emoji} to ${own ? "their" : "your"} message "${excerpt(reacted)}". ${ask}]`;
}

// The bot instructions key on this prefix; a helper shares its bot's instructions and folder.
const HELPER_TASK_HEADER =
  "[Helper task from your main conversation. Do it yourself and end with the result.]";

/** The agent text of a delegated task, so its child knows it is a helper, not the main conversation. */
export function withHelperTaskHeader(text: string): string {
  return `${HELPER_TASK_HEADER}\n\n${text}`;
}

/** A delegated child's message from the thread that delegated it. */
export function isHelperTask(
  thread: Pick<OrchestrationV2AppThread, "lineage">,
  senderThreadId: ThreadId | undefined,
): boolean {
  return (
    thread.lineage.relationshipToParent === "subagent" &&
    senderThreadId !== undefined &&
    senderThreadId === thread.lineage.parentThreadId
  );
}
