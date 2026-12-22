import { useAtomValue } from "@effect/atom-react";
import type { AssistantCitation } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";

/** The message a draft answers, shown above the composer's input and sent ahead of its text. */
export interface ComposerReply {
  readonly citation: AssistantCitation;
  /** "You", or the bot's name. */
  readonly author: string;
}

// Kept alive so a reply survives the composer unmounting while the user looks around.
const composerReplyAtom = Atom.family((_draftKey: string) =>
  Atom.make<ComposerReply | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel("mobile:composer-reply"),
  ),
);
const NO_COMPOSER_REPLY_ATOM = Atom.make<ComposerReply | null>(null);

export function getComposerReply(draftKey: string): ComposerReply | null {
  return appAtomRegistry.get(composerReplyAtom(draftKey));
}

export function setComposerReply(draftKey: string, reply: ComposerReply | null): void {
  appAtomRegistry.set(composerReplyAtom(draftKey), reply);
}

export function useComposerReply(draftKey: string | null): ComposerReply | null {
  return useAtomValue(draftKey === null ? NO_COMPOSER_REPLY_ATOM : composerReplyAtom(draftKey));
}
