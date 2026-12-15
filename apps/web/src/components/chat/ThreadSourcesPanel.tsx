import { botConnections } from "@t3tools/client-runtime/bot-details";
import { connectionStatusLabel } from "@t3tools/client-runtime/connectors";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { useNavigate } from "@tanstack/react-router";
import { Settings2Icon } from "lucide-react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { useConnectorCatalog, useConnectorConnections } from "../../state/connectors";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
  THREAD_DETAILS_PANEL_ROW_TEXT_CLASS,
} from "./threadDetailsPanelStyles";

/** The connections this bot may use, with any that need fixing. */
export function ThreadSourcesPanel(props: { readonly project: EnvironmentProject }) {
  const { project } = props;
  // Bots without connections skip both queries.
  const environmentId = (project.connectionIds?.length ?? 0) > 0 ? project.environmentId : null;
  const { connections } = useConnectorConnections(environmentId);
  const { entries } = useConnectorCatalog(environmentId);
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const navigate = useNavigate();
  const sources = botConnections(connections, project.connectionIds);

  if (sources.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-sources-heading"
      title="Connected sources"
      actions={
        <Tooltip>
          <TooltipTrigger
            render={
              <ThreadDetailsControl
                size="icon-xs"
                variant="ghost"
                part="icon"
                aria-label="Manage connector access"
                onClick={() =>
                  void navigate({
                    to: "/projects/$projectKey",
                    params: { projectKey: deriveLogicalProjectKeyFromSettings(project, grouping) },
                  })
                }
              >
                <Settings2Icon className="size-3.5" />
              </ThreadDetailsControl>
            }
          />
          <TooltipPopup>Manage connector access</TooltipPopup>
        </Tooltip>
      }
    >
      <ul className="m-0 list-none p-0">
        {sources.map((connection) => (
          <li
            key={connection.id}
            className={cn(
              "flex h-8 items-center",
              THREAD_DETAILS_PANEL_ROW_TEXT_CLASS,
              THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
            )}
          >
            <ConnectorIcon
              name={connection.displayName}
              iconUrl={entries.find((entry) => entry.id === connection.catalogId)?.iconUrl}
              className="size-5 rounded-md text-2xs"
            />
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              {connection.displayName}
            </span>
            {connection.status === "connected" ? null : (
              <span className="max-w-28 shrink-0 truncate text-2xs font-normal text-warning-foreground">
                {connectionStatusLabel(connection)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </ThreadDetailsSection>
  );
}
