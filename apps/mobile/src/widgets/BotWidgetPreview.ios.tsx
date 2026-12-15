import { useAtomValue } from "@effect/atom-react";
import * as SwiftUI from "@expo/ui/swift-ui";
import * as Modifiers from "@expo/ui/swift-ui/modifiers";
import { previewText } from "@t3tools/shared/botWidgets";
import { useColorScheme, View } from "react-native";
import * as JsxDevRuntime from "react/jsx-dev-runtime";
import * as JsxRuntime from "react/jsx-runtime";

import { AppText as Text } from "../components/ui/AppText";
import { useNowMinuteMs } from "../lib/clock";
import { environmentProjects } from "../state/projects";
import { type BotWidgetEnvironment, botWidgetLayout } from "./BotWidget";
import { botWidgetImageFiles } from "./botWidgetImages";
import {
  botWidgetEntry,
  botWidgetRef,
  buildBotWidgetProps,
  type EnvironmentBotWidget,
} from "./botWidgetProps";
import { botWidgetUrl } from "./publishBotWidgets";

export type BotWidgetPreviewFamily = "small" | "medium" | "large";

/** iPhone Home Screen widget sizes in points. */
const SIZES: Record<BotWidgetPreviewFamily, { width: number; height: number }> = {
  small: { width: 158, height: 158 },
  medium: { width: 338, height: 158 },
  large: { width: 338, height: 354 },
};

const FAMILIES = {
  small: "systemSmall",
  medium: "systemMedium",
  large: "systemLarge",
} as const;

type Layout = (
  props: Parameters<typeof botWidgetLayout>[0],
  environment: BotWidgetEnvironment,
) => ReturnType<typeof botWidgetLayout>;

let compiled: Layout | null | undefined;

/**
 * The widget layout as the extension runs it. Babel turns the `"widget"` function into its source
 * text, which this evaluates against the same names the extension provides.
 */
function layoutFunction(): Layout | null {
  if (compiled !== undefined) return compiled;
  const source: unknown = botWidgetLayout;
  if (typeof source === "function") return (compiled = source as Layout);
  try {
    const scope: Record<string, unknown> = {
      ...SwiftUI,
      ...Modifiers,
      _jsx: JsxRuntime.jsx,
      _jsxs: JsxRuntime.jsxs,
      _Fragment: JsxRuntime.Fragment,
      _jsxDEV: JsxDevRuntime.jsxDEV,
      _jsxFileName: "widget",
    };
    const names = Object.keys(scope).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
    const factory = new Function(...names, `return (${String(source)});`);
    compiled = factory(...names.map((name) => scope[name])) as Layout;
  } catch (error) {
    if (__DEV__) console.warn("[bot-widgets] could not compile the preview", error);
    compiled = null;
  }
  return compiled;
}

/** A bot widget drawn by the same layout as the Home Screen widget. */
export function BotWidgetPreview(props: {
  readonly item: EnvironmentBotWidget;
  readonly family: BotWidgetPreviewFamily;
  readonly onToggle?: (path: string, index: number, done: boolean) => void;
}) {
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const nowMs = useNowMinuteMs();
  const colorScheme = useColorScheme() === "dark" ? "dark" : "light";
  const size = SIZES[props.family];
  const images = botWidgetImageFiles();
  const widgetProps = buildBotWidgetProps([props.item], (item) =>
    botWidgetEntry(item, {
      ...botWidgetUrl(projects, item),
      images: Object.fromEntries(images),
    }),
  );
  const layout = layoutFunction();
  return (
    <View
      className="overflow-hidden rounded-[22px] border border-foreground/6 bg-grouped-card"
      style={{ width: size.width, height: size.height, padding: 16 }}
    >
      {layout === null ? (
        <Text textRole="caption" className="font-mono">
          {previewText(props.item.widget.spec, widgetProps.widgets[widgetProps.order[0]!]?.data)}
        </Text>
      ) : (
        <SwiftUI.Host style={{ flex: 1 }} colorScheme={colorScheme}>
          {layout(widgetProps, {
            widgetFamily: FAMILIES[props.family],
            colorScheme,
            widgetRenderingMode: "fullColor",
            date: new Date(nowMs),
            preview: {
              ref: botWidgetRef(props.item.environmentId, props.item.widget.id),
              ...(props.onToggle === undefined ? {} : { onToggle: props.onToggle }),
            },
          } as BotWidgetEnvironment)}
        </SwiftUI.Host>
      )}
    </View>
  );
}
