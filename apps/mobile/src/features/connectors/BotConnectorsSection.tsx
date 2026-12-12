import { connectionStatusLabel } from "@t3tools/client-runtime/connectors";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";

import { AppText as Text } from "../../components/ui/AppText";
import { useConnectorConnections } from "../../state/connectors";
import { SettingsSection } from "../settings/components/SettingsSection";
import { SettingsSwitchRow } from "../settings/components/SettingsSwitchRow";
import { useSetBotConnection } from "./useSetBotConnection";

/** The environment's connections, each switched on or off for this bot. */
export function BotConnectorsSection(props: {
  readonly bot: EnvironmentProject;
  /** Names the machine when the bot has checkouts on several. */
  readonly environmentLabel?: string | null;
}) {
  const { bot } = props;
  const { connections, loaded, error } = useConnectorConnections(bot.environmentId);
  const { allowed, set } = useSetBotConnection(bot.environmentId);
  const enabled = new Set<string>(bot.connectionIds ?? []);
  return (
    <SettingsSection
      title={
        props.environmentLabel
          ? `Connector access on ${props.environmentLabel}`
          : "Connector access"
      }
    >
      {!loaded ? (
        <Text className="p-4 text-base text-foreground-muted">
          {error ?? "Loading connections…"}
        </Text>
      ) : connections.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          No connections in this environment. Add one in Settings → Connectors.
        </Text>
      ) : (
        connections.map((connection) => (
          <SettingsSwitchRow
            key={connection.id}
            label={connection.displayName}
            subtitle={
              connection.status === "connected"
                ? undefined
                : `${connectionStatusLabel(connection)}. Fix it in Connectors.`
            }
            value={enabled.has(connection.id)}
            disabled={!allowed}
            onValueChange={(on) =>
              void set({ projectId: bot.id, connectionId: connection.id, enabled: on })
            }
          />
        ))
      )}
    </SettingsSection>
  );
}
