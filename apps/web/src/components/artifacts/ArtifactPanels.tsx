import type {
  Artifact,
  ArtifactId,
  ArtifactVersion,
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import type { ArtifactPointPick } from "@t3tools/shared/artifactPoint";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { FileTextIcon, Maximize2Icon, PinIcon, PinOffIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { useAssetUrlRefresh } from "~/assets/assetUrls";
import { useTheme } from "~/hooks/useTheme";
import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { cn } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { useRightPanelStore } from "~/rightPanelStore";
import { useArtifact, useArtifactCommands, useArtifacts } from "~/state/artifacts";
import { useProjects, useQuietThreadShell } from "~/state/entities";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { HtmlRenderDialog } from "../chat/HtmlRenderDialog";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  ArtifactPointPanel,
  ArtifactPointToggle,
  useArtifactPointThread,
} from "./ArtifactPointPanel";
import { ArtifactSharePopover } from "./ArtifactSharePopover";
import { ArtifactThumbnail, useArtifactThumbnailUrls } from "./ArtifactThumbnail";
import { artifactThumbnailId } from "./artifactThumbnails";

const MIN_URL_LIFE_MS = 5 * 60_000;

export function ArtifactsEmpty(props: { readonly title: string; readonly description: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileTextIcon />
        </EmptyMedia>
        <EmptyTitle>{props.title}</EmptyTitle>
        <EmptyDescription>{props.description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function ArtifactsUnavailable() {
  return (
    <ArtifactsEmpty
      title="Artifacts are unavailable"
      description="Only the owner of this machine can see its bots' artifacts."
    />
  );
}

export function artifactVersionsLabel(artifact: Artifact) {
  const versions = artifact.versions.length;
  return versions === 1 ? "1 version" : `${versions} versions`;
}

function ArtifactListItem(props: {
  readonly artifact: Artifact;
  readonly thumbnailUrl: string | null;
  readonly onOpen: () => void;
}) {
  const { artifact } = props;
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-(--control-radius) px-2.5 py-2 text-left transition-colors hover:bg-accent/60"
    >
      <ArtifactThumbnail url={props.thumbnailUrl} className="w-20" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm">{artifact.title}</span>
        {artifact.description ? (
          <span className="line-clamp-2 text-muted-foreground text-xs">{artifact.description}</span>
        ) : null}
        <span className="block text-muted-foreground text-xs">
          {artifactVersionsLabel(artifact)} · Updated {formatRelativeTimeLabel(artifact.updatedAt)}
        </span>
      </span>
    </button>
  );
}

/** The current bot's artifacts, or every bot's grouped by bot. */
export function ArtifactsListPanel(props: { readonly threadRef: ScopedThreadRef }) {
  const { threadRef } = props;
  const { environmentId } = threadRef;
  const projectId = useQuietThreadShell(threadRef)?.projectId ?? null;
  const { allowed, artifacts, loaded, error } = useArtifacts(environmentId);
  const projects = useProjects();
  const [allBots, setAllBots] = useState(false);
  const open = (artifactId: ArtifactId) =>
    useRightPanelStore.getState().openArtifact(threadRef, artifactId);

  const shown = allBots
    ? artifacts
    : artifacts.filter((artifact) => artifact.projectId === projectId);
  const botNames = new Map(
    projects
      .filter((project) => project.environmentId === environmentId)
      .map((project) => [project.id, project.title]),
  );
  const groups = groupArtifactsByBot(shown);
  const { resolvedTheme } = useTheme();
  const thumbnailIdById = new Map(
    shown.map((artifact) => [artifact.id, artifactThumbnailId(artifact, resolvedTheme)]),
  );
  const thumbnailUrls = useArtifactThumbnailUrls(
    environmentId,
    [...thumbnailIdById.values()].filter((id) => id !== null),
  );
  const thumbnailUrl = (artifact: Artifact) => {
    const id = thumbnailIdById.get(artifact.id);
    return id ? (thumbnailUrls.get(id) ?? null) : null;
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="min-w-0 flex-1 truncate font-medium text-xs">Artifacts</span>
        {allowed ? (
          <label className="flex cursor-pointer items-center gap-2 text-muted-foreground text-xs">
            All bots
            <Switch size="sm" checked={allBots} onCheckedChange={setAllBots} />
          </label>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!allowed ? (
          <ArtifactsUnavailable />
        ) : !loaded ? (
          error === null ? null : (
            <ArtifactsEmpty title="Could not load artifacts" description={error} />
          )
        ) : shown.length === 0 ? (
          <ArtifactsEmpty
            title="No artifacts yet"
            description="Agents publish pages here as artifacts. You can also save any page a bot shows in a conversation."
          />
        ) : allBots ? (
          [...groups.entries()].map(([botId, group]) => (
            <section key={botId} className="mb-3">
              <h3 className="px-2.5 py-1 font-medium text-muted-foreground text-xs">
                {botNames.get(botId) ?? "Unknown bot"}
              </h3>
              {group.map((artifact) => (
                <ArtifactListItem
                  key={artifact.id}
                  artifact={artifact}
                  thumbnailUrl={thumbnailUrl(artifact)}
                  onOpen={() => open(artifact.id)}
                />
              ))}
            </section>
          ))
        ) : (
          shown.map((artifact) => (
            <ArtifactListItem
              key={artifact.id}
              artifact={artifact}
              thumbnailUrl={thumbnailUrl(artifact)}
              onOpen={() => open(artifact.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}

/** Keeps the list's order: bots in order of their newest artifact. */
export function groupArtifactsByBot(artifacts: ReadonlyArray<Artifact>) {
  const groups = new Map<Artifact["projectId"], Artifact[]>();
  for (const artifact of artifacts) {
    const group = groups.get(artifact.projectId);
    if (group) group.push(artifact);
    else groups.set(artifact.projectId, [artifact]);
  }
  return groups;
}

/** One artifact, filling the pane. A null version follows the newest. */
export function ArtifactViewerPanel(props: {
  readonly environmentId: EnvironmentId;
  /** The thread the viewer sits beside, where its links open. */
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly artifactId: ArtifactId;
  readonly version?: number | undefined;
  readonly onClose: () => void;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
}) {
  const { environmentId } = props;
  const { allowed, artifact, loaded, error } = useArtifact(environmentId, props.artifactId);
  const { remove, setPinned } = useArtifactCommands();
  const [pickedVersion, setPickedVersion] = useState<number | null>(props.version ?? null);
  const [deleting, setDeleting] = useState(false);

  if (artifact === null) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {props.leading !== undefined || props.trailing !== undefined ? (
          <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-1">
            {props.leading}
            <span className="flex-1" />
            {props.trailing}
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
          {!allowed ? (
            <ArtifactsUnavailable />
          ) : loaded ? (
            <ArtifactsEmpty
              title="Artifact not found"
              description="It was deleted, or belongs to another machine."
            />
          ) : error !== null ? (
            <ArtifactsEmpty title="Could not load the artifact" description={error} />
          ) : null}
        </div>
      </div>
    );
  }

  const latest = artifact.versions.at(-1);
  const version =
    artifact.versions.find((entry) => entry.version === pickedVersion) ?? latest ?? null;
  const pinned = artifact.pinnedAt != null;
  const deleteArtifact = async () => {
    const confirmed = await ensureLocalApi()
      .dialogs.confirm(
        `Delete "${artifact.title}" and all its versions, saved data and refresh routines?`,
        {
          variant: "destructive",
        },
      )
      .catch(() => false);
    if (!confirmed) return;
    setDeleting(true);
    const removed = await remove(environmentId, { artifactId: artifact.id });
    setDeleting(false);
    if (removed) props.onClose();
  };

  const actions = (
    <>
      {artifact.versions.length > 1 && version !== null ? (
        <Select
          value={version.version}
          onValueChange={(value) => {
            if (value !== null) setPickedVersion(value === latest?.version ? null : value);
          }}
        >
          <SelectTrigger size="xs" variant="ghost" aria-label="Version">
            <SelectValue>{(value: number) => `Version ${value}`}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {artifact.versions.toReversed().map((entry) => (
              <SelectItem key={entry.version} value={entry.version}>
                Version {entry.version}
                {entry === latest ? " (latest)" : ""}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      <ArtifactSharePopover environmentId={environmentId} artifact={artifact} />
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={pinned ? "Unpin from mobile menu" : "Pin to mobile menu"}
              onClick={() =>
                void setPinned(environmentId, { artifactId: artifact.id, pinned: !pinned })
              }
            />
          }
        >
          {pinned ? <PinOffIcon /> : <PinIcon />}
        </TooltipTrigger>
        <TooltipPopup side="bottom">
          {pinned ? "Unpin from mobile menu" : "Pin to mobile menu"}
        </TooltipPopup>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Delete artifact"
              disabled={deleting}
              onClick={() => void deleteArtifact()}
            />
          }
        >
          <Trash2Icon />
        </TooltipTrigger>
        <TooltipPopup side="bottom">Delete artifact</TooltipPopup>
      </Tooltip>
    </>
  );
  return (
    <ArtifactPage
      key={version?.attachmentId ?? "none"}
      artifactId={artifact.id}
      environmentId={environmentId}
      projectId={artifact.projectId}
      version={version}
      attachmentId={version?.attachmentId ?? null}
      title={artifact.title}
      threadRef={props.threadRef}
      leading={props.leading}
      actions={actions}
      trailing={props.trailing}
    />
  );
}

function ArtifactPage(props: {
  readonly artifactId: ArtifactId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly version: ArtifactVersion | null;
  readonly attachmentId: string | null;
  readonly title: string;
  readonly threadRef: ScopedThreadRef | undefined;
  readonly leading: ReactNode;
  readonly actions: ReactNode;
  readonly trailing: ReactNode;
}) {
  const resource = {
    _tag: "attachment" as const,
    attachmentId: props.attachmentId ?? "",
    fileName: htmlRenderFileName(props.title),
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  // The frame keeps the first URL it loads, so later mints do not reload the page.
  const [loaded, setLoaded] = useState<{ src: string; expiresAt: number } | null>(null);
  const assetUrl = useLongLivedAssetUrl(
    loaded === null && props.attachmentId !== null ? props.environmentId : null,
    resource,
  );
  if (loaded === null && assetUrl._tag === "Success") {
    setLoaded({ src: assetUrl.url, expiresAt: assetUrl.expiresAt });
  }
  const refresh = useAssetUrlRefresh(props.environmentId, resource);
  const [expandedSrc, setExpandedSrc] = useState<string | null>(null);
  // Only pages served with the point script report ready; the frame remounts with each version.
  const [pointReady, setPointReady] = useState(false);
  const [pointing, setPointing] = useState(false);
  const [pick, setPick] = useState<ArtifactPointPick | null>(null);
  const pointInputRef = useRef<HTMLTextAreaElement>(null);
  const pointThread = useArtifactPointThread({
    environmentId: props.environmentId,
    projectId: props.projectId,
    threadId: props.version?.threadId ?? null,
  });
  const canPoint = pointReady && pointThread !== null && props.version !== null;
  const setPointMode = (enabled: boolean) => {
    setPointing(enabled);
    setPick(null);
  };

  const dataTarget =
    props.attachmentId === null
      ? undefined
      : {
          environmentId: props.environmentId,
          artifactId: props.artifactId,
          attachmentId: props.attachmentId,
        };
  const openFullScreen = async () => {
    if (loaded === null) return;
    const url =
      loaded.expiresAt - Date.now() > MIN_URL_LIFE_MS
        ? loaded.src
        : await refresh().catch(() => null);
    if (url !== null) setExpandedSrc(url);
    else
      toastManager.add({
        type: "error",
        title: "Page unavailable",
        description: "Reconnect to the environment and try again.",
      });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className={cn(
          "flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1",
          props.leading === undefined ? "pl-3" : "pl-1",
        )}
      >
        {props.leading}
        <span className="min-w-0 flex-1 truncate font-medium text-xs">{props.title}</span>
        {canPoint ? (
          <ArtifactPointToggle pressed={pointing} onPressedChange={setPointMode} />
        ) : null}
        {props.actions}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Open full screen"
                disabled={loaded === null}
                onClick={() => void openFullScreen()}
              />
            }
          >
            <Maximize2Icon />
          </TooltipTrigger>
          <TooltipPopup side="bottom">Open full screen</TooltipPopup>
        </Tooltip>
        {props.trailing}
      </div>
      {loaded !== null ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <HtmlRenderDocument
            src={loaded.src}
            title={props.title}
            dataTarget={dataTarget}
            threadRef={props.threadRef}
            className="block min-h-0 w-full flex-1"
            point={!canPoint || !pointing ? "off" : pick === null ? "picking" : "picked"}
            onPointReady={() => setPointReady(true)}
            onPointPick={(next) => {
              setPick(next);
              pointInputRef.current?.focus();
            }}
          />
          {canPoint && pointing && pick !== null ? (
            <ArtifactPointPanel
              thread={pointThread}
              artifactId={props.artifactId}
              title={props.title}
              version={props.version.version}
              pick={pick}
              besideThreadId={props.threadRef?.threadId}
              inputRef={pointInputRef}
              onClose={() => setPick(null)}
              onSent={() => setPointMode(false)}
            />
          ) : null}
        </div>
      ) : assetUrl._tag === "Failure" ? (
        <p className="flex min-h-0 flex-1 items-center justify-center text-muted-foreground text-xs">
          Unable to load {props.title}
        </p>
      ) : null}
      {expandedSrc !== null ? (
        <HtmlRenderDialog
          src={expandedSrc}
          title={props.title}
          dataTarget={dataTarget}
          threadRef={props.threadRef}
          onClose={() => setExpandedSrc(null)}
        />
      ) : null}
    </div>
  );
}
