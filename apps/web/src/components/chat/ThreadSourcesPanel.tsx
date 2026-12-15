import { useAtomValue } from "@effect/atom-react";
import { botConnections } from "@t3tools/client-runtime/bot-details";
import { connectionLabel, connectionStatusLabel } from "@t3tools/client-runtime/connectors";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import type { ConnectorCatalogEntry, ConnectorConnection, EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlertIcon, Settings2Icon } from "lucide-react";

import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  connectorEnvironment,
  useConnectorCatalog,
  useConnectorConnections,
} from "../../state/connectors";
import { ConnectorClientDialog } from "../connectors/ConnectorClientDialog";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { ConnectorKeyDialog } from "../connectors/ConnectorKeyDialog";
import { useConnectorSignIn } from "../connectors/useConnectorSignIn";
import { Button } from "../ui/button";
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
      <SourcesList environmentId={project.environmentId} sources={sources} catalog={entries} />
    </ThreadDetailsSection>
  );
}

const fixLabel = (connection: ConnectorConnection) =>
  connection.authKind === "none" ? "Try again" : "Sign in";

/** Healthy rows read plainly; one summary row up top says what needs fixing and offers the fix. */
function SourcesList(props: {
  readonly environmentId: EnvironmentId;
  readonly sources: ReadonlyArray<ConnectorConnection>;
  readonly catalog: ReadonlyArray<ConnectorCatalogEntry>;
}) {
  const { sources, catalog } = props;
  const signIn = useConnectorSignIn(props.environmentId);
  const canSignIn = useAtomValue(
    connectorEnvironment.startOAuth.permissionAtom(props.environmentId),
  );
  const pending = signIn.pending;
  if (
    pending !== null &&
    sources.some(
      (connection) => connection.id === pending.connectionId && connection.status === "connected",
    )
  ) {
    signIn.clearPending();
  }
  const attention = sources.filter((connection) => connection.status !== "connected");
  const only = attention.length === 1 ? attention[0] : undefined;
  const summary =
    only !== undefined
      ? `${connectionLabel(only, catalog)} ${only.authKind === "none" ? "can't connect" : "needs sign-in"}`
      : attention.every((connection) => connection.authKind !== "none")
        ? `${attention.length} need sign-in`
        : `${attention.length} need attention`;
  const rowClass = cn(
    "flex h-8 items-center",
    THREAD_DETAILS_PANEL_ROW_TEXT_CLASS,
    THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
  );

  return (
    <>
      <ul className="m-0 list-none p-0">
        {attention.length > 0 ? (
          <li className={rowClass}>
            <CircleAlertIcon aria-hidden className="size-4 shrink-0 text-warning" />
            <span className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
              {pending !== null ? `Finish signing in to ${pending.name}` : summary}
            </span>
            {pending !== null ? (
              <Button size="xs" variant="outline" onClick={signIn.reopen}>
                Open again
              </Button>
            ) : only !== undefined && canSignIn ? (
              <Button
                size="xs"
                variant="outline"
                disabled={signIn.busy}
                onClick={() => void signIn.signInAgain(only)}
              >
                {fixLabel(only)}
              </Button>
            ) : null}
          </li>
        ) : null}
        {sources.map((connection) => {
          const needsFix = connection.status !== "connected";
          return (
            <Tooltip key={connection.id}>
              <TooltipTrigger
                render={
                  <li className={rowClass}>
                    <ConnectorIcon
                      name={connection.displayName}
                      iconUrl={catalog.find((entry) => entry.id === connection.catalogId)?.iconUrl}
                      className="size-5 rounded-md text-2xs"
                    />
                    <span
                      className={cn("min-w-0 flex-1 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}
                    >
                      {connectionLabel(connection, catalog)}
                    </span>
                    {needsFix && attention.length > 1 && canSignIn && pending === null ? (
                      <Button
                        size="micro"
                        variant="ghost"
                        disabled={signIn.busy}
                        onClick={() => void signIn.signInAgain(connection)}
                      >
                        {fixLabel(connection)}
                      </Button>
                    ) : null}
                    {needsFix ? (
                      <span
                        role="img"
                        aria-label={connectionStatusLabel(connection)}
                        className="size-1.5 shrink-0 rounded-full bg-warning"
                      />
                    ) : null}
                  </li>
                }
              />
              <TooltipPopup>
                <div>{connection.url}</div>
                {needsFix ? <div>{connectionStatusLabel(connection)}</div> : null}
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </ul>
      {signIn.error !== null ? (
        <p className="px-2.5 pt-1 text-xs text-destructive-foreground">{signIn.error}</p>
      ) : null}
      {signIn.clientPrompt !== null ? (
        <ConnectorClientDialog
          prompt={signIn.clientPrompt}
          busy={signIn.busy}
          onSubmit={signIn.submitClient}
          onClose={signIn.closeClientPrompt}
        />
      ) : null}
      {signIn.keyPrompt !== null ? (
        <ConnectorKeyDialog
          prompt={signIn.keyPrompt}
          busy={signIn.busy}
          onSubmit={signIn.submitKey}
          onClose={signIn.closeKeyPrompt}
        />
      ) : null}
    </>
  );
}
