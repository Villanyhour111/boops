/**
 * What a call says about the bot's work while it runs, decided without I/O. The bot's own
 * thread and its helpers' threads stream work items; each becomes the current activity and,
 * when it is real progress, news. A tick decides when the voice mentions that news, and
 * checks in after long silences.
 */

import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

export type Phase = "investigating" | "fixing" | "testing" | "wrapping up";

/** Whose work an item is: the bot's own thread, or a helper's. */
export interface ItemOrigin {
  readonly helper: string | null;
}

export interface ProgressState {
  /** What the bot is doing right now, in a few words. */
  readonly current: string | null;
  readonly phase: Phase | null;
  /** Progress the voice has not mentioned yet. */
  readonly news: ReadonlyArray<string>;
  readonly newsSince: number | null;
  /** The latest updates the voice was given, so the next one is worded differently. */
  readonly said: ReadonlyArray<string>;
  /** The current activity changed since the voice last heard it. */
  readonly noteDirty: boolean;
  readonly noteAt: number;
  readonly checkIns: number;
  /** Per item: what of it was already counted. */
  readonly marks: Readonly<Record<string, string>>;
}

export const initialProgressState: ProgressState = {
  current: null,
  phase: null,
  news: [],
  newsSince: null,
  said: [],
  noteDirty: false,
  noteAt: Number.NEGATIVE_INFINITY,
  checkIns: 0,
  marks: {},
};

interface Activity {
  readonly text: string;
  readonly phase: Phase | null;
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;

// "memory/open-issues.md" → "open issues"; paths and extensions never reach the voice.
export function topic(fileName: string): string {
  const base = fileName.split(/[\\/]/).filter(Boolean).at(-1) ?? fileName;
  const words = base
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_.]+/g, " ")
    .trim();
  return words === "" ? "a file" : clip(words, 40);
}

const SKIPPED_COMMANDS = new Set(["cd", "date", "echo", "export", "set", "true", "sleep", "pwd"]);

const READ = new Set(["cat", "sed", "head", "tail", "less", "awk", "jq", "wc", "nl", "bat"]);

/** A shell command as an activity, from its first meaningful step. */
export function commandActivity(input: string): Activity {
  const steps = input
    .split(/&&|\|\||;|\n/)
    .map((step) => step.trim().split("|")[0]!.trim())
    .filter((step) => step !== "");
  for (const step of steps) {
    const words = step.split(/\s+/).filter((word) => !/^\w+=/.test(word));
    const [verb, ...rest] = words.map((word) => word.replace(/^["']|["']$/g, ""));
    if (verb === undefined || SKIPPED_COMMANDS.has(verb)) continue;
    const args = rest.filter((word) => !word.startsWith("-"));
    if (verb === "git") {
      const sub = args[0];
      if (sub === "commit") return { text: "committing the change", phase: "wrapping up" };
      if (sub === "push" || sub === "merge")
        return { text: "merging and pushing", phase: "wrapping up" };
      return { text: "looking at the change history", phase: "investigating" };
    }
    if (verb === "grep" || verb === "rg" || verb === "find" || verb === "fd" || verb === "ag") {
      return { text: "searching through the files", phase: "investigating" };
    }
    if (READ.has(verb)) {
      const file = args.findLast((arg) => /[./]/.test(arg) && !/^\d/.test(arg));
      return {
        text: file === undefined ? "reading files" : `reading ${topic(file)}`,
        phase: "investigating",
      };
    }
    if (verb === "ls" || verb === "tree")
      return { text: "looking through the files", phase: "investigating" };
    if (verb === "sqlite3" || verb === "psql")
      return { text: "looking at the database", phase: "investigating" };
    if (verb === "curl" || verb === "wget" || verb === "gh") {
      return { text: "checking an online service", phase: "investigating" };
    }
    const line = step.toLowerCase();
    if (/\b(test|vitest|jest|pytest)\b/.test(line)) {
      return { text: "running the tests", phase: "testing" };
    }
    if (/\b(typecheck|tsc|lint|check|build)\b/.test(line)) {
      return { text: "checking the build", phase: "testing" };
    }
    return { text: "running a command", phase: null };
  }
  return { text: "running a command", phase: null };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

// An interim note is spoken from its opening only: notes can run long or be half-formed.
const firstSentence = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = flat.search(/[.!?](\s|$)/);
  return clip(end === -1 ? flat : flat.slice(0, end + 1), 200);
};

const TERMINAL: Record<string, string> = {
  completed: "finished",
  failed: "failed",
  cancelled: "stopped",
  interrupted: "stopped",
};

export const isTerminal = (status: string) => status in TERMINAL;

/** What one work item changes: the current activity, and news when it is progress. */
export function observe(
  state: ProgressState,
  item: OrchestrationV2TurnItem,
  origin: ItemOrigin,
  now: number,
): ProgressState {
  const marks: Record<string, string> = { ...state.marks };
  const news: string[] = [];
  let activity: Activity | null = null;
  const firstSight = marks[item.id] === undefined;
  const helperSays = (text: string) =>
    origin.helper === null ? text : `${origin.helper}: ${text}`;

  switch (item.type) {
    case "command_execution":
      if (firstSight) activity = commandActivity(item.input);
      marks[item.id] = "seen";
      break;
    case "file_change":
      if (firstSight) activity = { text: `editing ${topic(item.fileName)}`, phase: "fixing" };
      marks[item.id] = "seen";
      break;
    case "file_search":
      if (firstSight) activity = { text: "searching through the files", phase: "investigating" };
      marks[item.id] = "seen";
      break;
    case "web_search": {
      const query = item.patterns?.find((pattern) => pattern.trim() !== "");
      if (firstSight) {
        activity = {
          text: query === undefined ? "searching the web" : `looking up ${clip(query.trim(), 60)}`,
          phase: "investigating",
        };
      }
      marks[item.id] = "seen";
      break;
    }
    case "dynamic_tool":
      // Untitled tools are plumbing, such as loading other tools.
      if (firstSight && item.title !== null && item.title.trim() !== "") {
        activity = { text: lowerFirst(clip(item.title.trim(), 60)), phase: null };
      }
      marks[item.id] = "seen";
      break;
    case "todo_list":
      for (const step of item.steps) {
        const key = `${item.id}:${step.id}`;
        // Steps done before the call followed this list are not news.
        if (step.status === "completed" && marks[key] === undefined && !firstSight) {
          news.push(helperSays(`done: ${clip(step.text, 120)}`));
        }
        if (step.status === "completed") marks[key] = "done";
        if (step.status === "running")
          activity = { text: lowerFirst(clip(step.text, 80)), phase: null };
      }
      marks[item.id] = "seen";
      break;
    case "subagent": {
      const title = clip(item.title?.trim() || "a helper", 60);
      const previous = marks[item.id];
      const progress = item.progress?.trim() ?? "";
      if (isTerminal(item.status)) {
        if (previous !== "ended") news.push(`helper "${title}": ${TERMINAL[item.status]}`);
        marks[item.id] = "ended";
      } else {
        if (progress !== "" && previous !== `progress:${progress}`) {
          news.push(`helper "${title}": ${clip(progress, 160)}`);
        }
        if (firstSight) activity = { text: `working with a helper on ${title}`, phase: null };
        marks[item.id] = progress === "" ? (previous ?? "running") : `progress:${progress}`;
      }
      break;
    }
    case "assistant_message":
      // The bot's own replies reach the call as results; only a helper's interim notes are news.
      if (
        origin.helper !== null &&
        !item.streaming &&
        item.status === "completed" &&
        item.text.trim() !== "" &&
        firstSight
      ) {
        news.push(helperSays(firstSentence(item.text)));
        marks[item.id] = "seen";
      }
      break;
    default:
      break;
  }

  let phase = state.phase;
  if (activity?.phase != null && activity.phase !== state.phase) {
    if (state.phase !== null) news.push(`moved on to ${activity.phase}: ${activity.text}`);
    phase = activity.phase;
  }
  const current = activity === null ? state.current : activity.text;
  return {
    ...state,
    marks,
    phase,
    current,
    noteDirty: state.noteDirty || current !== state.current,
    news: [...state.news, ...news],
    newsSince: state.newsSince ?? (news.length > 0 ? now : null),
  };
}

/** The voice spoke a result: progress up to now is covered by it. */
export function clearNews(state: ProgressState): ProgressState {
  return { ...state, news: [], newsSince: null };
}

// Recent news is bundled, so a burst of progress becomes one update.
const BUNDLE_MS = 5_000;
// The voice only speaks up in a pause.
const PAUSE_MS = 3_000;
// The least time between two things the voice says about the work.
const UPDATE_GAP_MS = 20_000;
const NOTE_EVERY_MS = 10_000;
// Silence before each check-in; after the last one the voice only answers when asked.
const CHECK_IN_AFTER_MS = [75_000, 120_000, 240_000];
const HANG_UP_OFFER_CHECK_IN = 1;
const SAID_KEPT = 3;

export interface TickInput {
  readonly now: number;
  /** The bot or one of its helpers is still at work. */
  readonly working: boolean;
  /** The user is owed a result: only then does the voice check in during long silences. */
  readonly answerOwed: boolean;
  /** Since anyone last spoke on the call, or the voice was last given something to say. */
  readonly quietMs: number;
  /** Since the voice last spoke or was given something to say. */
  readonly voiceQuietMs: number;
  /** The user is mid-request: a delegation is waiting for their words. */
  readonly holding: boolean;
}

export type ProgressEffect =
  /** Silent context: what the bot is doing, for when the user asks. */
  | { readonly type: "note"; readonly content: string }
  /** Something for the voice to say now. */
  | { readonly type: "say"; readonly content: string };

const earlier = (said: ReadonlyArray<string>) =>
  said.length === 0
    ? ""
    : `\nWhat you told them before: ${said.map((line) => `"${line}"`).join("; ")}.`;

function progressUpdate(news: ReadonlyArray<string>, said: ReadonlyArray<string>): string {
  return `Progress on your work since your last update (your own notes, not the user's words):
${news.map((line) => `- ${line}`).join("\n")}
Tell the user what's new in one short, casual sentence, in first person as the one doing the work, like "I'm reading the call logs now" or "Found it, writing the fix". Word it differently from before. No file paths or code, and no fact that is not in these notes. Then stop and listen.${earlier(said)}`;
}

function checkIn(
  current: string | null,
  said: ReadonlyArray<string>,
  offerHangUp: boolean,
): string {
  return `You are still working on it and nothing new has happened for a while. Right now you are ${current ?? "working through it"}. Say one short, casual first-person line about what you are doing, worded differently from before. Never say you are waiting.${
    offerHangUp
      ? " Then offer to hang up and message them in the chat when it's done. If they agree, say a short goodbye and delegate it like any goodbye."
      : ""
  }${earlier(said)}`;
}

const activityNote = (current: string) =>
  `What you are doing right now, for if the user asks (do not announce it): ${current}.`;

/** What the call says about the work at this moment, if anything. */
export function tick(
  state: ProgressState,
  input: TickInput,
): { readonly state: ProgressState; readonly effects: ReadonlyArray<ProgressEffect> } {
  if (!input.working) {
    return state.news.length === 0
      ? { state, effects: [] }
      : { state: clearNews(state), effects: [] };
  }
  const effects: ProgressEffect[] = [];
  let next = state;
  if (next.noteDirty && next.current !== null && input.now - next.noteAt >= NOTE_EVERY_MS) {
    effects.push({ type: "note", content: activityNote(next.current) });
    next = { ...next, noteDirty: false, noteAt: input.now };
  }
  const canSpeak = !input.holding && input.quietMs >= PAUSE_MS;
  if (next.news.length > 0) {
    if (
      canSpeak &&
      input.voiceQuietMs >= UPDATE_GAP_MS &&
      input.now - (next.newsSince ?? input.now) >= BUNDLE_MS
    ) {
      effects.push({ type: "say", content: progressUpdate(next.news, next.said) });
      next = {
        ...clearNews(next),
        said: [...next.said, next.news.join("; ")].slice(-SAID_KEPT),
      };
    }
    return { state: next, effects };
  }
  const silence = CHECK_IN_AFTER_MS[next.checkIns];
  if (input.answerOwed && canSpeak && silence !== undefined && input.quietMs >= silence) {
    effects.push({
      type: "say",
      content: checkIn(next.current, next.said, next.checkIns === HANG_UP_OFFER_CHECK_IN),
    });
    next = {
      ...next,
      checkIns: next.checkIns + 1,
      said: [...next.said, `check-in: ${next.current ?? "still on it"}`].slice(-SAID_KEPT),
    };
  }
  return { state: next, effects };
}
