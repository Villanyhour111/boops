import { useAtomValue } from "@effect/atom-react";
import {
  BOT_WIDGET_RENDERER,
  createBotWidgetEnvironmentAtoms,
} from "@t3tools/client-runtime/state/botWidgets";
import type { BotWidgetId, EnvironmentId } from "@t3tools/contracts";
import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import { AsyncResult, Atom } from "effect/reactivity";
import { Platform } from "react-native";

import { connectionAtomRuntime } from "../connection/runtime";
import type { EnvironmentBotWidget } from "../widgets/botWidgetProps";
import { environmentPresentations } from "./presentation";
import { useAtomCommand } from "./use-atom-command";

/**
 * Only builds with the widget extension render bot widgets. Others never subscribe, since a
 * subscription tells the environment's bots that widgets can be shown.
 */
export const botWidgetsSupported =
  Platform.OS === "ios" &&
  Constants.expoConfig?.extra?.iosPersonalTeamBuild !== true &&
  requireOptionalNativeModule("ExpoWidgets") !== null;

export const botWidgetEnvironment = createBotWidgetEnvironmentAtoms(connectionAtomRuntime);

const allBotWidgetsAtom = Atom.make((get) => {
  const widgets: EnvironmentBotWidget[] = [];
  let loaded = true;
  if (!botWidgetsSupported) return { widgets, loaded };
  for (const environmentId of get(environmentPresentations.presentationsAtom).keys()) {
    const result = get(
      botWidgetEnvironment.widgets({ environmentId, input: { renderer: BOT_WIDGET_RENDERER } }),
    );
    // An older server has no widgets; its failure leaves it out.
    if (result._tag === "Initial") loaded = false;
    const snapshot = AsyncResult.getOrElse(result, () => null);
    for (const widget of snapshot?.widgets ?? []) widgets.push({ environmentId, widget });
  }
  return { widgets, loaded };
}).pipe(
  Atom.withEquality(
    (a: { readonly loaded: boolean }, b: { readonly loaded: boolean }) =>
      a.loaded === b.loaded && JSON.stringify(a) === JSON.stringify(b),
  ),
  Atom.withLabel("mobile-bot-widgets:all"),
);

/** Every connected environment's bot widgets, live from `botWidgets.subscribe`. */
export function useAllBotWidgets() {
  return useAtomValue(allBotWidgetsAtom);
}

export function useBotWidget(environmentId: EnvironmentId, widgetId: BotWidgetId) {
  const { widgets, loaded } = useAllBotWidgets();
  return {
    widget:
      widgets.find((item) => item.environmentId === environmentId && item.widget.id === widgetId) ??
      null,
    loaded,
  };
}

/** Saves a checklist tap, or null when this client may not. */
export function useToggleBotWidget(environmentId: EnvironmentId) {
  const allowed = useAtomValue(botWidgetEnvironment.toggle.permissionAtom(environmentId));
  const run = useAtomCommand(botWidgetEnvironment.toggle, "Could not save the checklist");
  return allowed
    ? (widgetId: BotWidgetId, path: string, index: number, done: boolean) =>
        run({ environmentId, input: { widgetId, path, index, done } })
    : null;
}

/** Deletes a bot widget, or null when this client may not. */
export function useRemoveBotWidget(environmentId: EnvironmentId) {
  const allowed = useAtomValue(botWidgetEnvironment.remove.permissionAtom(environmentId));
  const run = useAtomCommand(botWidgetEnvironment.remove, "Could not remove the widget");
  return allowed ? (widgetId: BotWidgetId) => run({ environmentId, input: { widgetId } }) : null;
}
