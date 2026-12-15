import type { Artifact, ArtifactId, EnvironmentId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";

import { useTheme } from "~/hooks/useTheme";
import { type EnvironmentArtifacts, useAllEnvironmentArtifacts } from "~/state/artifacts";
import { useProjects } from "~/state/entities";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { AppRouteModalClose } from "../AppRouteModal";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import {
  ArtifactsEmpty,
  ArtifactsUnavailable,
  ArtifactViewerPanel,
  artifactVersionsLabel,
  groupArtifactsByBot,
} from "./ArtifactPanels";
import { ArtifactThumbnail, useArtifactThumbnailUrls } from "./ArtifactThumbnail";
import { artifactThumbnailId } from "./artifactThumbnails";

/** Every bot's artifacts on every environment, as a grid grouped by bot. */
export function ArtifactsPage() {
  const environments = useAllEnvironmentArtifacts();
  const projects = useProjects();
  const botNames = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const allowed = environments.filter((environment) => environment.allowed);
  const empty =
    allowed.length > 0 &&
    allowed.every((environment) => environment.loaded && environment.artifacts.length === 0);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex min-h-12 shrink-0 items-center gap-1 border-b ps-5 pe-2">
        <h1 className="min-w-0 flex-1 truncate font-medium text-sm">Artifacts</h1>
        <AppRouteModalClose />
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <WorkspacePageContainer width="expanded">
          {allowed.length === 0 ? (
            <ArtifactsUnavailable />
          ) : empty ? (
            <ArtifactsEmpty
              title="No artifacts yet"
              description="Agents publish pages here as artifacts. You can also save any page a bot shows in a conversation."
            />
          ) : (
            allowed.map((environment) => (
              <EnvironmentArtifactsSection
                key={environment.environmentId}
                environment={environment}
                botNames={botNames}
                showEnvironment={allowed.length > 1}
              />
            ))
          )}
        </WorkspacePageContainer>
      </ScrollArea>
    </div>
  );
}

function EnvironmentArtifactsSection(props: {
  readonly environment: EnvironmentArtifacts;
  readonly botNames: ReadonlyMap<string, string>;
  readonly showEnvironment: boolean;
}) {
  const { environment } = props;
  const { resolvedTheme } = useTheme();
  const thumbnailIds = new Map(
    environment.artifacts.map((artifact) => [
      artifact.id,
      artifactThumbnailId(artifact, resolvedTheme),
    ]),
  );
  const thumbnailUrls = useArtifactThumbnailUrls(
    environment.environmentId,
    [...thumbnailIds.values()].filter((id) => id !== null),
  );

  if (environment.error !== null) {
    return (
      <p className="text-muted-foreground text-sm">
        {props.showEnvironment ? `${environment.label}: ` : null}
        {environment.error}
      </p>
    );
  }
  return [...groupArtifactsByBot(environment.artifacts)].map(([botId, artifacts]) => {
    const botName = props.botNames.get(`${environment.environmentId}:${botId}`) ?? "Unknown bot";
    return (
      <section key={botId} className="flex flex-col gap-3">
        <h2 className="truncate font-medium text-muted-foreground text-xs">
          {botName}
          {props.showEnvironment ? ` · ${environment.label}` : null}
        </h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4">
          {artifacts.map((artifact) => {
            const thumbnailId = thumbnailIds.get(artifact.id);
            return (
              <ArtifactCard
                key={artifact.id}
                environmentId={environment.environmentId}
                artifact={artifact}
                thumbnailUrl={thumbnailId ? (thumbnailUrls.get(thumbnailId) ?? null) : null}
              />
            );
          })}
        </div>
      </section>
    );
  });
}

function ArtifactCard(props: {
  readonly environmentId: EnvironmentId;
  readonly artifact: Artifact;
  readonly thumbnailUrl: string | null;
}) {
  const { artifact } = props;
  return (
    <Link
      to="/artifacts/$environmentId/$artifactId"
      params={{ environmentId: props.environmentId, artifactId: artifact.id }}
      className="group flex min-w-0 flex-col gap-2 rounded-lg p-1.5 outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <ArtifactThumbnail url={props.thumbnailUrl} className="w-full rounded-md" />
      <span className="min-w-0 px-0.5">
        <span className="block truncate font-medium text-sm">{artifact.title}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {artifactVersionsLabel(artifact)} · Updated {formatRelativeTimeLabel(artifact.updatedAt)}
        </span>
      </span>
    </Link>
  );
}

/** One artifact filling the Artifacts page, with a way back to the grid. */
export function ArtifactDetailPage(props: {
  readonly environmentId: EnvironmentId;
  readonly artifactId: ArtifactId;
}) {
  const navigate = useNavigate();
  const backToGrid = () => void navigate({ to: "/artifacts" });
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ArtifactViewerPanel
        environmentId={props.environmentId}
        artifactId={props.artifactId}
        onClose={backToGrid}
        leading={
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="All artifacts"
                  onClick={backToGrid}
                />
              }
            >
              <ArrowLeftIcon />
            </TooltipTrigger>
            <TooltipPopup side="bottom">All artifacts</TooltipPopup>
          </Tooltip>
        }
        trailing={<AppRouteModalClose />}
      />
    </div>
  );
}
