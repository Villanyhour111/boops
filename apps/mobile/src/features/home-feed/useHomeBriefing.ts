import {
  deriveHomeBriefing,
  FIRST_HOME_TURN,
  type HomeAsk,
  type HomeLineBot,
  orderHomeLine,
  passHomeTurn,
} from "@t3tools/client-runtime/state/homeBriefing";
import type { HomeFeedResponse } from "@t3tools/contracts";
import { useState } from "react";

import { useNowMinuteMs } from "../../lib/clock";
import {
  useAllHomeFeeds,
  useHomeFeedUpdates,
  type EnvironmentHomeFeedCard,
} from "../../state/homeFeed";
import { useBotRows } from "../bots/useBotRows";

export type LineBot = HomeLineBot<EnvironmentHomeFeedCard>;
export type Ask = HomeAsk<EnvironmentHomeFeedCard>;

/** An answer on its way out: the line holds still until the user has seen it go. */
export interface Answering {
  readonly order: ReadonlyArray<LineBot>;
  readonly text: string;
  readonly phase: "sending" | "sent";
}

const TAP_MS = 240;
const SENT_MS = 850;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

// A bot may ask again under the same card, which changes `updatedAt`.
const askedVersion = (item: EnvironmentHomeFeedCard) =>
  `${item.environmentId}:${item.card.id}:${item.card.updatedAt}`;

/** Home's cards in the order they ask for the user, and whose turn it is to ask. */
export function useHomeBriefing(onAnswered: (bot: LineBot, applied: boolean) => void) {
  const feed = useAllHomeFeeds();
  const { rows } = useBotRows();
  const { update } = useHomeFeedUpdates();
  const now = useNowMinuteMs();
  const [turn, setTurn] = useState(FIRST_HOME_TURN);
  const [answering, setAnswering] = useState<Answering | null>(null);
  // Answered cards the feed has yet to drop.
  const [answered, setAnswered] = useState<ReadonlyArray<string>>([]);
  const briefing = deriveHomeBriefing({
    entries: feed.cards.filter((item) => !answered.includes(askedVersion(item))),
    bots: rows,
    now,
  });
  const liveOrder = orderHomeLine(briefing.line, turn);
  const front = liveOrder[0]?.key ?? null;
  // Whoever is asking keeps the spot, so a question arriving never swaps the one being read.
  // Bots load before their cards, so nobody has the spot until the feed is in.
  if (feed.environmentIds.length > 0 && answering === null && turn.front !== front)
    setTurn({ front, skipped: turn.skipped.filter((key) => key !== front) });
  const order = answering?.order ?? liveOrder;

  const answer = async (
    item: EnvironmentHomeFeedCard,
    response: HomeFeedResponse,
    text: string,
  ) => {
    const bot = order[0];
    if (answering !== null || bot === undefined) return;
    const tapped = Date.now();
    setAnswering({ order, text, phase: "sending" });
    const applied = await update(item, { type: "respond", response });
    if (applied) {
      await wait(TAP_MS - (Date.now() - tapped));
      setAnswering({ order, text, phase: "sent" });
      await wait(SENT_MS);
      setAnswered((current) => [...current, askedVersion(item)]);
    }
    onAnswered(bot, applied);
    setAnswering(null);
  };

  return {
    feed,
    rows,
    briefing,
    order,
    answering,
    answer,
    /** Takes a bot out of turn. */
    ask: (key: string) =>
      setTurn({ front: key, skipped: turn.skipped.filter((skipped) => skipped !== key) }),
    /** On to the next question; the one passed over comes round again. */
    pass: () => setTurn(passHomeTurn(turn, liveOrder)),
  };
}
