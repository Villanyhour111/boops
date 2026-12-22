import { Pressable, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { citationExcerpt } from "../../lib/composerCitation";
import type { ComposerReply } from "../../state/composer-reply";

/** The message a draft answers, docked above the input: who said it, one line of it, and ✕. */
export function ComposerReplyPreview(props: {
  readonly reply: ComposerReply;
  readonly accentColor: string | null;
  readonly onCancel: () => void;
}) {
  return (
    <Animated.View
      entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
      exiting={FadeOut.duration(120)}
      className="flex-row items-center gap-2.5 pb-1 pl-4 pr-1.5 pt-2.5"
    >
      <View
        className="w-[3px] self-stretch rounded-full bg-primary"
        style={props.accentColor ? { backgroundColor: props.accentColor } : undefined}
      />
      <View
        accessible
        accessibilityLabel={`Replying to ${props.reply.author}: ${citationExcerpt(props.reply.citation)}`}
        className="min-w-0 flex-1 py-0.5"
      >
        <Text numberOfLines={1} className="font-t3-bold text-[13px] leading-[17px] text-foreground">
          {`Reply to ${props.reply.author}`}
        </Text>
        <Text numberOfLines={1} className="text-[13px] leading-[17px] text-foreground-secondary">
          {citationExcerpt(props.reply.citation)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Cancel reply"
        hitSlop={8}
        onPress={props.onCancel}
        className="size-8 items-center justify-center rounded-full active:opacity-60"
      >
        <SymbolView
          name="xmark"
          size={13}
          weight="semibold"
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
    </Animated.View>
  );
}
