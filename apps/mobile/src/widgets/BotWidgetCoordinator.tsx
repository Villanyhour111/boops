import { useAtomValue } from "@effect/atom-react";
import { addUserInteractionListener } from "expo-widgets";
import { useEffect } from "react";
import { AppState } from "react-native";

import { environmentProjects } from "../state/projects";
import { useAllBotWidgets } from "../state/botWidgets";
import { invalidateBotWidgetPublish, requestBotWidgetPublish } from "./publishBotWidgets";

/** Keeps the Home Screen's bot widgets in step with every environment. iOS widget builds only. */
export function BotWidgetCoordinator() {
  const { widgets, loaded } = useAllBotWidgets();
  const projects = useAtomValue(environmentProjects.projectsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes bot widgets to the native Home Screen widget
  useEffect(() => {
    if (loaded) requestBotWidgetPublish({ widgets, projects });
  }, [loaded, widgets, projects]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves checklist taps made on the Home Screen when the app comes back
  useEffect(() => {
    const flush = () => {
      invalidateBotWidgetPublish();
      requestBotWidgetPublish();
    };
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") flush();
    });
    const interaction = addUserInteractionListener((event) => {
      if (event.source === "BotWidget") flush();
    });
    return () => {
      appState.remove();
      interaction.remove();
    };
  }, []);
  return null;
}
