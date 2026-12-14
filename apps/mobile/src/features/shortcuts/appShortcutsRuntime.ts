import * as QuickActions from "expo-quick-actions";
import { Platform } from "react-native";
import { deriveBotList } from "@t3tools/client-runtime/state/bot-list";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import { buildShortcutActions, shortcutHref } from "./appShortcuts";

/** Every bot, most recently active first. Quiet shells keep streaming replies from re-deriving it. */
export const botRowsAtom = Atom.make((get) =>
  deriveBotList({
    projects: get(environmentProjects.projectsAtom),
    threads: get(environmentThreadShells.quietThreadShellsAtom),
    machineLabels: new Map(),
  }),
).pipe(Atom.withLabel("mobile:app-shortcuts-bot-rows"));

/**
 * App-lifetime quick actions. `navigate` must queue until navigation is ready:
 * a cold-start shortcut arrives as the launch action, and pushing it over the
 * initial Home route makes back return home instead of exiting the app.
 */
export function installAppShortcuts(navigate: (href: string) => void): () => void {
  const initialHref = QuickActions.initial ? shortcutHref(QuickActions.initial) : null;
  if (initialHref !== null) navigate(initialHref);
  const subscription = QuickActions.addListener((action) => {
    const href = shortcutHref(action);
    if (href !== null) navigate(href);
  });
  // Launcher shortcuts are Android-only; iOS keeps the static ones.
  if (Platform.OS !== "android") return () => subscription.remove();

  let published: string | null = null;
  const unsubscribe = appAtomRegistry.subscribe(
    botRowsAtom,
    (bots) => {
      const actions = buildShortcutActions(bots);
      const json = JSON.stringify(actions);
      if (json === published) return;
      published = json;
      QuickActions.setItems(actions).catch((error: unknown) => {
        published = null;
        console.warn("[app-shortcuts] failed to update launcher shortcuts", error);
      });
    },
    { immediate: true },
  );
  return () => {
    subscription.remove();
    unsubscribe();
  };
}
