import { useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import type { EnvironmentHomeFeedCard } from "../../state/homeFeed";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { SNOOZE_MENU, snoozeChoiceOf, type CardActions } from "./CardMenu";

// Past any screen's width: a right swipe on a closed row stays with the page, which opens the menu.
const LEAVE_RIGHT_SWIPES = 10_000;

/** Swipe a card left to snooze or dismiss it; all the way dismisses. */
export function SwipeRow(props: {
  readonly item: EnvironmentHomeFeedCard;
  readonly actions: CardActions;
  readonly children: ReactNode;
}) {
  const { item } = props;
  const { dismiss, snooze } = props.actions;
  const { width } = useWindowDimensions();
  const background =
    StyleSheet.flatten(useResolveClassNames("bg-screen"))?.backgroundColor ?? "transparent";
  const [open, setOpen] = useState(false);
  if (dismiss === null || snooze === null) return <View>{props.children}</View>;
  const key = `home-feed:${item.environmentId}:${item.card.id}`;
  const { title } = item.card.content;
  return (
    <ThreadSwipeable
      threadKey={key}
      threadTitle={title}
      backgroundColor={background}
      {...(open ? {} : { dragOffsetFromLeft: LEAVE_RIGHT_SWIPES })}
      fullSwipeWidth={width}
      fullSwipeAction="primary"
      onDelete={() => dismiss(item)}
      onSwipeableWillOpen={() => setOpen(true)}
      onSwipeableClose={() => setOpen(false)}
      primaryAction={{
        accessibilityLabel: `Dismiss ${title}`,
        icon: "xmark",
        label: "Dismiss",
        onPress: () => dismiss(item),
      }}
      secondaryAction={{
        accessibilityLabel: `Snooze ${title}`,
        icon: "clock",
        label: "Snooze",
        menu: {
          title: "Snooze",
          actions: SNOOZE_MENU,
          onPressAction: ({ nativeEvent }) => {
            const choice = snoozeChoiceOf(nativeEvent.event);
            if (choice) snooze(item, choice);
          },
        },
        onPress: () => {},
      }}
    >
      {() => props.children}
    </ThreadSwipeable>
  );
}
