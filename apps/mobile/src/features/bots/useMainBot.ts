import { useAtomValue } from "@effect/atom-react";
import type { BotRow } from "@t3tools/client-runtime/state/bot-list";

import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveMainBot } from "./main-bot";

export function useMainBot(rows: ReadonlyArray<BotRow>): BotRow | null {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const connected = useAtomValue(connectedEnvironmentIdsAtom);
  const marks = [...configs].flatMap(([environmentId, config]) =>
    config.settings.mainBot ? [{ environmentId, ...config.settings.mainBot }] : [],
  );
  return resolveMainBot({ rows, marks, connected });
}

/** Marks a bot main on its environment and clears the mark everywhere else. */
export function useSetMainBot() {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "main bot",
    reportFailure: true,
  });
  return (row: BotRow) => {
    const setAt = new Date().toISOString();
    for (const [environmentId, config] of configs) {
      if (environmentId === row.environmentId || config.settings.mainBot === null) continue;
      void updateSettings({ environmentId, input: { patch: { mainBot: null } } });
    }
    void updateSettings({
      environmentId: row.environmentId,
      input: { patch: { mainBot: { projectId: row.projectId, setAt } } },
    });
  };
}
