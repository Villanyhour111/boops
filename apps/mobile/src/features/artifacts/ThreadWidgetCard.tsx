import type { BotWidgetReference, EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { AppText as Text } from "../../components/ui/AppText";
import {
  botWidgetsSupported,
  useBotWidget,
  useRemoveBotWidget,
  useToggleBotWidget,
} from "../../state/botWidgets";
import { BotWidgetPreview, type BotWidgetPreviewFamily } from "../../widgets/BotWidgetPreview";

const FAMILIES: ReadonlyArray<{ readonly family: BotWidgetPreviewFamily; readonly label: string }> =
  [
    { family: "small", label: "Small" },
    { family: "medium", label: "Medium" },
    { family: "large", label: "Large" },
  ];

/** The card a `widget` publish leaves in its thread: a live preview and how to add it. */
export function ThreadWidgetCard(props: {
  readonly environmentId: EnvironmentId;
  readonly widget: BotWidgetReference;
}) {
  const { widget: item, loaded } = useBotWidget(props.environmentId, props.widget.widgetId);
  const toggle = useToggleBotWidget(props.environmentId);
  const remove = useRemoveBotWidget(props.environmentId);
  const layouts = item?.widget.spec.layouts;
  const available = FAMILIES.filter(({ family }) => layouts?.[family] !== undefined);
  const [chosen, setChosen] = useState<BotWidgetPreviewFamily | null>(null);
  const family =
    chosen !== null && available.some((option) => option.family === chosen)
      ? chosen
      : (available[0]?.family ?? "small");

  if (!botWidgetsSupported) {
    return (
      <View className="mb-2 rounded-xl border border-border/60 bg-card px-3 py-2.5">
        <Text className="font-t3-medium text-base text-foreground">{props.widget.title}</Text>
        <Text className="text-xs text-foreground-muted">
          A Home Screen widget. Add it from Boops on your iPhone.
        </Text>
      </View>
    );
  }

  return (
    <View className="mb-2 gap-2.5 rounded-xl border border-border/60 bg-card px-3 py-3">
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="font-t3-medium text-base text-foreground">
            {item?.widget.spec.title ?? props.widget.title}
          </Text>
          <Text className="text-xs text-foreground-muted">
            {item !== null
              ? "Home Screen widget"
              : loaded
                ? "This widget was removed."
                : "Loading widget…"}
          </Text>
        </View>
        {item !== null && remove !== null ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            className="active:opacity-60"
            onPress={() =>
              Dialog.confirm({
                title: `Remove ${item.widget.spec.title}?`,
                message: "It disappears from your Home Screen. The bot can make it again.",
                confirmText: "Remove",
                destructive: true,
                onConfirm: () => void remove(item.widget.id),
              })
            }
          >
            <Text className="text-sm text-foreground-muted">Remove</Text>
          </Pressable>
        ) : null}
      </View>
      {item !== null ? (
        <>
          {available.length > 1 ? (
            <View className="flex-row gap-1.5">
              {available.map((option) => (
                <Pressable
                  key={option.family}
                  accessibilityRole="button"
                  accessibilityState={{ selected: option.family === family }}
                  onPress={() => setChosen(option.family)}
                  className={
                    option.family === family
                      ? "rounded-full bg-foreground/10 px-3 py-1"
                      : "rounded-full px-3 py-1 active:opacity-60"
                  }
                >
                  <Text className="text-xs font-t3-medium text-foreground">{option.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <BotWidgetPreview
              item={item}
              family={family}
              {...(toggle === null
                ? {}
                : {
                    onToggle: (path: string, index: number, done: boolean) =>
                      void toggle(item.widget.id, path, index, done),
                  })}
            />
          </ScrollView>
          <Text className="text-xs text-foreground-muted">
            To add it, touch and hold your Home Screen, tap +, choose Boops, then Bot widget. Tap
            the widget while editing to pick this one.
          </Text>
        </>
      ) : null}
    </View>
  );
}
