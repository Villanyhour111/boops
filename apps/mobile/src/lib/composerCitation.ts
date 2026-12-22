import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
  type EnvironmentId,
  type MessageId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  collectAssistantCitations,
  serializeAssistantCitation,
  withAssistantCitationComment,
} from "@t3tools/shared/assistantCitations";

/**
 * Native selections only know the rendered text of one markdown segment, so offsets are
 * segment-local and the context is empty. Web resolves the source by text first.
 */
export function mobileAssistantCitation(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly text: string;
  readonly start: number;
}): AssistantCitation | null {
  // Native selections carry U+FFFC for inline images and attachments.
  const text = input.text.replace(/￼/g, "").replace(/\r\n?/g, "\n").trim();
  if (text.length === 0 || text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) return null;
  const start = Math.max(0, Math.trunc(input.start));
  return {
    version: 1,
    environmentId: input.environmentId,
    threadId: input.threadId,
    messageId: input.messageId,
    text,
    start,
    end: start + text.length,
    prefix: "",
    suffix: "",
  };
}

const REPLY_QUOTE_MAX_LENGTH = 280;

/**
 * Quotes a whole message for a reply. The agent already has the message, so the quote only has to
 * say which one: its opening lines as plain text.
 */
export function mobileReplyCitation(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly markdown: string;
  readonly role?: "user";
}): AssistantCitation | null {
  const plain = splitMessageCitations(input.markdown)
    .flatMap((segment) => (segment.type === "text" ? [segment.text] : []))
    .join("")
    .replace(/^\s*(`{3,}|~{3,}).*$/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>)\s+/gm, "")
    .replace(/\*\*|~~|`/g, "")
    .replace(/(^|[^\w*])\*(?=\S)|(?<=\S)\*(?![\w*])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const text =
    plain.length > REPLY_QUOTE_MAX_LENGTH
      ? `${plain.slice(0, REPLY_QUOTE_MAX_LENGTH).replace(/\s+\S*$/, "")}…`
      : plain;
  const { markdown: _markdown, role, ...source } = input;
  const citation = mobileAssistantCitation({ ...source, text, start: 0 });
  return citation && role ? { ...citation, role } : citation;
}

/** A reply rides at the head of the sent text, where the bubble shows it as its quote. */
export function withReplyCitation(text: string, reply: AssistantCitation | null): string {
  return reply ? `${serializeAssistantCitation(reply)}\n${text}` : text;
}

export type MessageCitationSegment =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "citation"; readonly citation: AssistantCitation };

/** Splits sent text into its quotes and the text around them, dropping the blank lines between. */
export function splitMessageCitations(text: string): ReadonlyArray<MessageCitationSegment> {
  const segments: MessageCitationSegment[] = [];
  let cursor = 0;
  const pushText = (value: string) => {
    if (value.trim().length > 0) segments.push({ type: "text", text: value.trim() });
  };
  for (const match of collectAssistantCitations(text)) {
    pushText(text.slice(cursor, match.start));
    segments.push({ type: "citation", citation: match.citation });
    cursor = match.end;
  }
  pushText(text.slice(cursor));
  return segments;
}

/** One line of the quote, for the composer's reply preview and the bubble's quote block. */
export function citationExcerpt(citation: AssistantCitation): string {
  return citation.text.replace(/\s+/g, " ").trim();
}

export interface DraftCitationRange {
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

export function appendAssistantCitationToDraft(
  draft: string,
  citation: AssistantCitation,
): { readonly text: string; readonly range: DraftCitationRange } {
  const separator = draft.length === 0 || /\s$/.test(draft) ? "" : " ";
  const source = serializeAssistantCitation(citation);
  const start = draft.length + separator.length;
  return {
    text: `${draft}${separator}${source} `,
    range: { source, start, end: start + source.length },
  };
}

/** Null when the draft no longer holds that citation where it was. */
export function draftCitationAt(draft: string, range: DraftCitationRange) {
  if (draft.slice(range.start, range.end) !== range.source) return null;
  return parseAssistantCitationLink(range.source);
}

/** Null when the draft no longer holds that citation where it was. */
export function setDraftCitationComment(
  draft: string,
  range: DraftCitationRange,
  comment: string,
): string | null {
  const citation = draftCitationAt(draft, range);
  if (!citation) return null;
  const source = serializeAssistantCitation(withAssistantCitationComment(citation, comment));
  return draft.slice(0, range.start) + source + draft.slice(range.end);
}

/** Removes the citation and the space after it, which appending added. */
export function removeDraftCitation(draft: string, range: DraftCitationRange): string | null {
  if (draft.slice(range.start, range.end) !== range.source) return null;
  const end = draft[range.end] === " " ? range.end + 1 : range.end;
  return draft.slice(0, range.start) + draft.slice(end);
}

function parseAssistantCitationLink(source: string): AssistantCitation | null {
  const [match] = collectAssistantCitations(source);
  return match && match.start === 0 && match.end === source.length ? match.citation : null;
}
