import type { AssistantCitation } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { citationExcerpt } from "../../lib/composerCitation";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { requestThreadMessageJump } from "./threadMessageJump";

/**
 * The quote at the top of a sent reply: an accent bar, who said it, and a couple of lines of it.
 * Tapping it scrolls the feed to the quoted message.
 */
export function MessageQuoteBlock(props: {
  readonly citation: AssistantCitation;
  readonly botName: string;
  /** The bubble's ink; the block tints itself from it so it reads on any bubble color. */
  readonly inkColor: string;
}) {
  const { citation } = props;
  const author = citation.role === "user" ? "You" : props.botName;
  const excerpt = citationExcerpt(citation);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Quote from ${author}: ${excerpt}`}
      accessibilityHint="Shows the original message"
      onPress={() => {
        void Haptics.selectionAsync();
        requestThreadMessageJump(
          scopedThreadKey(citation.environmentId, citation.threadId),
          citation.messageId,
        );
      }}
      className="flex-row overflow-hidden rounded-[10px] active:opacity-70"
      style={{
        backgroundColor: themeColorWithAlpha(props.inkColor, 0.1),
        borderCurve: "continuous",
      }}
    >
      <View className="w-[3px]" style={{ backgroundColor: props.inkColor }} />
      <View className="min-w-0 flex-1 py-1 pl-2 pr-2.5">
        <Text
          numberOfLines={1}
          className="font-t3-bold text-[13px] leading-[17px]"
          style={{ color: props.inkColor }}
        >
          {author}
        </Text>
        <Text
          numberOfLines={2}
          className="text-[13px] leading-[17px]"
          style={{ color: themeColorWithAlpha(props.inkColor, 0.78) }}
        >
          {excerpt}
        </Text>
      </View>
    </Pressable>
  );
}
