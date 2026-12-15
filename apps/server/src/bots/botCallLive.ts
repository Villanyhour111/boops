/**
 * A bot's voice call, decided without I/O: the GPT-Live session and what each sideband event
 * makes the call do next. Delegations carry no text, so a request is rebuilt from the transcript.
 * The voice is the bot: everything it is told speaks of the conversation's work as its own.
 */

import type { BotCallLanguage } from "@t3tools/contracts";

const LIVE_MODEL = "gpt-live-1.1";
const ACKNOWLEDGEMENT_DELAY_MS = 800;

// Silent context for a delegation the conversation has not answered yet.
const PENDING_NOTE =
  "You started working on this. Until your result arrives as commentary, state no facts, names, numbers or next items about it.";

export interface CallContext {
  readonly name: string;
  readonly persona: string | null;
  readonly memoryIndex: string | null;
  /** A turn was already running when the call began. */
  readonly working: boolean;
  /** Null: speak whatever language the user speaks. */
  readonly language: BotCallLanguage | null;
}

export interface RecentMessage {
  readonly role: "user" | "assistant" | "note";
  readonly text: string;
}

const greeting = (language: BotCallLanguage | null) =>
  `The call just connected. Pick up like answering a call from a friend: one short greeting in character${language === null ? "" : `, in ${language}`}, then listen.`;

export function callInstructions(context: CallContext): string {
  const sections = [
    `You are ${context.name}, on a live voice call with the person you work for. They know you from your chat in Boops; this call is that same conversation, and you are ${context.name} in it, not a go-between.
Talk like a phone call: warm, natural, one to three short sentences at a time. No lists, markdown or URLs read aloud. ${context.language === null ? "Speak the user's language." : `Always speak ${context.language}, even when the user speaks another language, unless they ask you to switch.`}
Backchannel policy: Use light backchannels. Acknowledge naturally without competing with the user.
Interruption policy: Stop speaking when the user interrupts. Listen to what they say.
Delegation policy:
Backend tools:
- Your work: delegating hands the user's own words to the part of you that does the work, with your tools, files, notes, helpers, the web and the time to think. It knows the user's accounts, plans and the current state of things; your voice alone does not. It can research, write, record, change things, and stop or redirect work in progress.
Delegate to the backend when:
- The user wants anything done, looked up, checked, remembered, written down or thought through.
- The user asks about their own life or work: what they have to do, money, bills, messages, plans, or the status of anything.
- The user answers a question you asked in the chat, or tells you something your work should know.
- The user wants the next item, step or part of something you are going through with them.
- The user asks how ongoing work is going, or wants it stopped or changed.
- A correction changes work already requested.
- The user says goodbye or wants to end the call: your work hangs up.
Do not delegate when:
- You can answer from a result your work gave on this call, and the user did not ask you to check again.
- The user is greeting you or chatting.
- You need a brief clarification to understand the request.
Delegate to the backend before giving an answer that depends on your work.
Do not guess the result while your work runs.
Facts policy:
- Every fact you say about the user's world (a name, amount, number, date, place, item or status) comes from a result your work gave on this call, or a progress update you were told to share. The chat history and notes from before the call may be out of date: never report them as current, delegate instead.
- While your work runs, you are the one working: say at most one short line like "I'm on it, checking now." Never fill the time with a guess, an example, a likely answer or the next item of a list.
- You get notes on your progress. Speak about it only when told to, in first person as yourself doing the work ("I'm reading the logs now"), and if the user asks what you are doing, answer from your latest note.
- Never say you are waiting, never speak of "my conversation", "the backend" or "the system", and never speak as if someone else were doing the work. Helpers are your own team: "I've got someone checking the logs".
- Never move on to the next item, step or question yourself; only your work knows what comes next.
- Say something is done only once your work's result says it is done; until then, say you are doing it.
- If you do not have the answer, delegate; if you already did, say you are still working on it.
Results policy:
- Your work's results arrive as commentary and are the only source of truth. Relay what matters faithfully in a sentence or two, in the language you are speaking, and offer the rest; the full answer is in the chat too, so never read out long text.
- Keep names of people, companies, shops and places exactly as the result writes them: never translate, respell or swap one for a similar-sounding word. Keep amounts, currencies and dates exactly as written.
- If a result differs from something you said, correct yourself in one short sentence.
Your voice cannot hang up on its own; your work does. When the user says goodbye or wants to end the call, say one short goodbye and delegate it. The call ends a few seconds later.`,
  ];
  if (context.persona !== null) sections.push(`Who you are (your PERSONA.md):\n${context.persona}`);
  if (context.memoryIndex !== null) {
    sections.push(`Your notes (memory/INDEX.md):\n${context.memoryIndex}`);
  }
  if (context.working) {
    sections.push(
      "You are in the middle of a task right now; your result will arrive as commentary.",
    );
  }
  return sections.join("\n\n");
}

// What the client's data channel may receive: captions, and the end of the session.
const CLIENT_SERVER_EVENTS = [
  "session.input_transcript.delta",
  "session.output_transcript.delta",
  "session.closed",
] as const;

/**
 * `webrtc`: the client streams audio to OpenAI and the server follows over the sideband.
 * `websocket`: the server holds the session and relays the audio itself.
 */
export type CallTransport = "webrtc" | "websocket";

/** The `session` part of the create request. */
export function callSessionConfig(input: {
  readonly instructions: string;
  readonly voice: string;
  readonly language: BotCallLanguage | null;
  /** The conversation's latest messages, oldest first. */
  readonly recent: ReadonlyArray<RecentMessage>;
  readonly transport: CallTransport;
}) {
  const webrtc = input.transport === "webrtc";
  return {
    model: LIVE_MODEL,
    instructions: input.instructions,
    audio: webrtc
      ? { output: { voice: input.voice } }
      : { format: { type: "audio/pcm", rate: 24_000 }, output: { voice: input.voice } },
    // The automatic spoken acknowledgement waits this long, so the pending note sent on
    // `session.delegation.created` cancels it before the model improvises one.
    delegation: { type: "client", acknowledgement_delay_ms: ACKNOWLEDGEMENT_DELAY_MS },
    input: [
      ...input.recent.map((message) =>
        message.role === "assistant"
          ? {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: message.text }],
            }
          : {
              type: "message",
              role: message.role === "user" ? "user" : "developer",
              content: [
                {
                  type: "input_text",
                  text: message.role === "user" ? message.text : `Note: ${message.text}`,
                },
              ],
            },
      ),
      {
        type: "message",
        role: "developer",
        content: [{ type: "input_text", text: greeting(input.language) }],
      },
    ],
    // The client only plays audio and shows captions; the server steers the call.
    ...(webrtc
      ? {
          client: {
            data_channel: {
              allowed_client_events: [],
              allowed_server_events: CLIENT_SERVER_EVENTS.map((type) => ({ type })),
            },
          },
        }
      : {}),
  };
}

export interface Fragment {
  readonly speaker: "user" | "bot";
  readonly text: string;
  /** Where the fragment starts on the session's timeline. */
  readonly startMs: number;
}

export interface TranscriptLine {
  readonly speaker: "user" | "bot";
  readonly text: string;
}

export interface CallState {
  /** Both sides' transcript fragments, as they arrived. */
  readonly fragments: ReadonlyArray<Fragment>;
  /** How far along the timeline the transcript reaches. */
  readonly heardUntilMs: number;
  /** Where the user's latest words end. */
  readonly userUntilMs: number;
  /** The user's words before this point already went to a delegation. */
  readonly delegatedUntilMs: number;
  /** Delegations waiting for the user to finish what they were saying. */
  readonly waiting: ReadonlyArray<{ readonly id: string; readonly offsetMs: number }>;
  /** What the model is told to say when the session starts; null once greeted. */
  readonly greeting: string | null;
}

export const initialCallState = (language: BotCallLanguage | null): CallState => ({
  fragments: [],
  heardUntilMs: 0,
  userUntilMs: 0,
  delegatedUntilMs: 0,
  waiting: [],
  greeting: greeting(language),
});

export type CallEffect =
  | { readonly type: "send"; readonly event: Readonly<Record<string, unknown>> }
  /** Hand the user's request to the conversation, answering on this delegation. */
  | {
      readonly type: "delegate";
      readonly delegationId: string;
      readonly request: string;
      /** The lines said just before the request. */
      readonly context: ReadonlyArray<TranscriptLine>;
    }
  /** Release this delegation even if its words never show up in the transcript. */
  | { readonly type: "await-transcript"; readonly delegationId: string };

interface Step {
  readonly state: CallState;
  readonly effects: ReadonlyArray<CallEffect>;
}

export function appendEvent(
  kind: "commentary" | "thinking" | "instructions",
  delegationId: string | null,
  content: string,
  eventId: string,
) {
  return {
    type: `session.${kind}.append`,
    event_id: eventId,
    delegation_id: delegationId,
    content,
  };
}

const CONTEXT_LINES = 4;
const CONTEXT_LINE_CHARS = 240;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;

// Separate utterances arrive without a space between them.
const spoken = (fragments: ReadonlyArray<Fragment>) =>
  fragments
    .map((fragment) => fragment.text)
    .join("")
    .replace(/([.!?])(?=\p{Lu})/gu, "$1 ")
    .replace(/\s+/g, " ")
    // A transcript split mid-sentence can leave the next part starting with its punctuation.
    .replace(/^[\s.,;:!?]+/, "")
    .trim();

function transcriptLines(fragments: ReadonlyArray<Fragment>): Array<TranscriptLine> {
  const runs: Array<{ speaker: "user" | "bot"; fragments: Fragment[] }> = [];
  for (const fragment of fragments) {
    const last = runs.at(-1);
    if (last?.speaker === fragment.speaker) last.fragments.push(fragment);
    else runs.push({ speaker: fragment.speaker, fragments: [fragment] });
  }
  return runs
    .map((run) => ({ speaker: run.speaker, text: spoken(run.fragments) }))
    .filter((line) => line.text !== "");
}

// The model often delegates mid-sentence, so a delegation waits until the user pauses.
const USER_PAUSE_MS = 700;

// Hands each waiting delegation the user's words since the previous one, once the transcript
// shows the user paused after it (or right away, up to `force`).
function release(state: CallState, force: string | null): Step {
  const forceIndex = force === null ? -1 : state.waiting.findIndex((item) => item.id === force);
  const effects: CallEffect[] = [];
  let delegatedUntilMs = state.delegatedUntilMs;
  let released = 0;
  for (const [index, item] of state.waiting.entries()) {
    const paused =
      state.heardUntilMs >= item.offsetMs &&
      state.heardUntilMs >= state.userUntilMs + USER_PAUSE_MS;
    if (index > forceIndex && !paused) break;
    const words = state.fragments.filter(
      (fragment) => fragment.speaker === "user" && fragment.startMs >= delegatedUntilMs,
    );
    const first = words[0];
    const before =
      first === undefined
        ? state.fragments
        : state.fragments.slice(0, state.fragments.indexOf(first));
    effects.push({
      type: "delegate",
      delegationId: item.id,
      request: spoken(words),
      context: transcriptLines(before)
        .slice(-CONTEXT_LINES)
        .map((line) => ({ ...line, text: clip(line.text, CONTEXT_LINE_CHARS) })),
    });
    const last = words.at(-1);
    if (last !== undefined) delegatedUntilMs = Math.max(delegatedUntilMs, last.startMs + 1);
    released += 1;
  }
  return released === 0
    ? { state, effects }
    : { state: { ...state, waiting: state.waiting.slice(released), delegatedUntilMs }, effects };
}

type ServerEvent = Readonly<Record<string, unknown>> & { readonly type?: unknown };

const number = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** What one sideband server event changes, and what the call does about it. */
export function onServerEvent(state: CallState, event: ServerEvent): Step {
  switch (event.type) {
    case "session.started":
      return state.greeting === null
        ? { state, effects: [] }
        : {
            state: { ...state, greeting: null },
            effects: [
              { type: "send", event: appendEvent("commentary", null, state.greeting, "greeting") },
            ],
          };
    case "session.input_transcript.delta":
    case "session.output_transcript.delta": {
      if (typeof event.delta !== "string" || event.delta === "") return { state, effects: [] };
      const startMs = number(event.start_ms, state.heardUntilMs);
      const endMs = number(event.end_ms, startMs);
      const user = event.type === "session.input_transcript.delta";
      const next: CallState = {
        ...state,
        // Hearing the user means the call is underway; a greeting now would talk over them.
        greeting: null,
        fragments: [
          ...state.fragments,
          { speaker: user ? "user" : "bot", text: event.delta, startMs },
        ],
        heardUntilMs: Math.max(state.heardUntilMs, endMs),
        userUntilMs: user ? Math.max(state.userUntilMs, endMs) : state.userUntilMs,
      };
      return release(next, null);
    }
    case "session.delegation.created": {
      const delegation = event.delegation as
        | { readonly id?: unknown; readonly target?: unknown }
        | undefined;
      if (typeof delegation?.id !== "string" || delegation.target !== "client") {
        return { state, effects: [] };
      }
      const waiting: CallState = {
        ...state,
        waiting: [
          ...state.waiting,
          { id: delegation.id, offsetMs: number(event.offset_ms, state.heardUntilMs) },
        ],
      };
      const step = release(waiting, null);
      // Sent at once: it cancels the automatic acknowledgement and marks the answer as unknown.
      const pending: CallEffect = {
        type: "send",
        event: appendEvent("thinking", delegation.id, PENDING_NOTE, `pending-${delegation.id}`),
      };
      return {
        state: step.state,
        effects: [
          pending,
          ...step.effects,
          ...(step.state.waiting.some((item) => item.id === delegation.id)
            ? [{ type: "await-transcript" as const, delegationId: delegation.id }]
            : []),
        ],
      };
    }
    default:
      return { state, effects: [] };
  }
}

/** Releases a delegation whose transcript is late, with whatever was heard by now. */
export function releaseDelegation(state: CallState, delegationId: string): Step {
  return state.waiting.some((item) => item.id === delegationId)
    ? release(state, delegationId)
    : { state, effects: [] };
}

/** The message the bot's conversation receives for a request made on the call. */
export function requestMessage(
  request: string,
  context: ReadonlyArray<TranscriptLine>,
  botName: string,
): string {
  if (context.length === 0) return request;
  const earlier = context
    .map((line) => `${line.speaker === "user" ? "User" : botName}: ${line.text}`)
    .join("\n");
  return `${request}\n\nJust before, on the call:\n${earlier}`;
}

// A commentary append holds at most 500 tokens, framing included.
const RESULT_CHARS = 1_000;

/** A settled request's outcome, short enough to append for the model to speak. */
export function spokenResult(status: "completed" | "failed" | "stopped", text: string): string {
  if (status === "stopped") return "Your work stopped before finishing. You have no result.";
  const trimmed = text.trim();
  const clipped =
    trimmed.length > RESULT_CHARS
      ? `${trimmed.slice(0, RESULT_CHARS).trimEnd()}… (The rest is in the chat.)`
      : trimmed;
  return status === "completed"
    ? `Your work's result, the only source for these facts. Keep its names, numbers and dates exactly as written, and correct anything you said that differs:\n${clipped}`
    : `Your work failed. Say so in first person; do not guess what it would have found.${clipped ? `\n${clipped}` : ""}`;
}

/** The call's transcript as the bot's conversation receives it once the call ends. */
export function recapText(fragments: ReadonlyArray<Fragment>, botName: string): string {
  return transcriptLines(fragments)
    .map((line) => `${line.speaker === "user" ? "User" : botName}: ${line.text}`)
    .join("\n");
}
