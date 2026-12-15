import { previewText } from "@t3tools/shared/botWidgets";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import type { EnvironmentBotWidget } from "./botWidgetProps";

export type BotWidgetPreviewFamily = "small" | "medium" | "large";

/** Builds without a widget renderer show the layout as text. */
export function BotWidgetPreview(props: {
  readonly item: EnvironmentBotWidget;
  readonly family: BotWidgetPreviewFamily;
  readonly onToggle?: (path: string, index: number, done: boolean) => void;
}) {
  const data: unknown =
    props.item.widget.dataJson === null ? null : JSON.parse(props.item.widget.dataJson);
  return (
    <View className="rounded-[22px] border border-foreground/6 bg-grouped-card p-4">
      <Text textRole="caption" className="font-mono">
        {previewText(props.item.widget.spec, data)}
      </Text>
    </View>
  );
}
