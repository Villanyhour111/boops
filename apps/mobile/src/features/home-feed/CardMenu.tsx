import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import {
  SNOOZE_CHOICES,
  snoozeUntil,
  type SnoozeChoice,
} from "@t3tools/client-runtime/state/homeFeed";
import * as DateTime from "effect/DateTime";
import type { ReactNode } from "react";

import { Menu } from "../../components/ui/Menu";
import type { EnvironmentHomeFeedCard } from "../../state/homeFeed";

/** What the user can do with any card. Null where this client may not change the feed. */
export interface CardActions {
  readonly dismiss: ((item: EnvironmentHomeFeedCard) => void) | null;
  readonly snooze: ((item: EnvironmentHomeFeedCard, choice: SnoozeChoice) => void) | null;
  readonly openBot: (bot: BotRow) => void;
}

export const snoozeTime = (choice: SnoozeChoice) =>
  snoozeUntil(choice, DateTime.setZone(DateTime.nowUnsafe(), DateTime.zoneMakeLocal()));

export const SNOOZE_MENU = SNOOZE_CHOICES.map((choice) => ({
  id: `snooze:${choice.choice}`,
  title: choice.label,
}));

export const snoozeChoiceOf = (id: string) =>
  SNOOZE_CHOICES.find((option) => id === `snooze:${option.choice}`)?.choice;

/** Snooze, dismiss, or open the bot's conversation: a tap on "…", or a long press on the card. */
export function CardMenu(props: {
  readonly item: EnvironmentHomeFeedCard;
  readonly bot: BotRow | null;
  readonly actions: CardActions;
  readonly longPress?: boolean;
  /** Takes the room its row leaves it. */
  readonly fill?: boolean;
  readonly children: ReactNode;
}) {
  const { item, bot } = props;
  const { dismiss, snooze, openBot } = props.actions;
  const actions = [
    ...(snooze ? [{ id: "snooze", title: "Snooze", image: "clock", subactions: SNOOZE_MENU }] : []),
    ...(bot ? [{ id: "open", title: "Open conversation", image: "bubble.left" }] : []),
    ...(dismiss
      ? [{ id: "dismiss", title: "Dismiss", image: "xmark", attributes: { destructive: true } }]
      : []),
  ];
  if (actions.length === 0) return props.children;
  return (
    <Menu
      actions={actions}
      shouldOpenOnLongPress={props.longPress}
      {...(props.fill ? { style: { flex: 1 } } : {})}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "dismiss") dismiss?.(item);
        if (nativeEvent.event === "open" && bot) openBot(bot);
        const choice = snoozeChoiceOf(nativeEvent.event);
        if (choice) snooze?.(item, choice);
      }}
    >
      {props.children}
    </Menu>
  );
}
