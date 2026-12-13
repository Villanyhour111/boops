import type { Artifact, ArtifactShareVisibility, EnvironmentId } from "@t3tools/contracts";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  Share2Icon,
} from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { ensureLocalApi } from "~/localApi";
import { useArtifactCommands } from "~/state/artifacts";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";

type Visibility = ArtifactShareVisibility | "off";

const VISIBILITY_LABELS: Record<Visibility, string> = {
  off: "Not shared",
  private: "Only you",
  public: "Anyone with the link",
};

const VISIBILITY_DETAILS: Record<Visibility, string> = {
  off: "Share to get a link on this machine’s Boops Connect address. The machine must be online for the link to open.",
  private: "Opens only in browsers you sign in with “Open in browser”.",
  public:
    "Anyone with the link can view the latest version. Only you can save changes to its data.",
};

/** Who can open the artifact's link, the link, and opening it to add to a home screen. */
export function ArtifactSharePopover(props: {
  readonly environmentId: EnvironmentId;
  readonly artifact: Artifact;
}) {
  const { environmentId, artifact } = props;
  const share = artifact.share ?? null;
  const { setSharing, openShared } = useArtifactCommands();
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: "artifact link" });
  const [busy, setBusy] = useState(false);
  const visibility: Visibility = share?.visibility ?? "off";

  const change = async (next: Visibility) => {
    if (next === visibility) return;
    setBusy(true);
    await setSharing(environmentId, {
      artifactId: artifact.id,
      visibility: next === "off" ? null : next,
    });
    setBusy(false);
  };
  const open = async () => {
    setBusy(true);
    const url = await openShared(environmentId, { artifactId: artifact.id });
    setBusy(false);
    if (url === null) return;
    await ensureLocalApi()
      .shell.openExternal(url)
      .catch(() => toastManager.add({ type: "error", title: "Could not open the link" }));
  };

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={share === null ? "Share artifact" : "Shared artifact"}
          />
        }
      >
        {share === null ? (
          <Share2Icon />
        ) : share.visibility === "public" ? (
          <GlobeIcon />
        ) : (
          <LockIcon />
        )}
      </PopoverTrigger>
      <PopoverPopup width="lg" align="end">
        <div className="flex flex-col gap-3">
          <PopoverTitle>Share “{artifact.title}”</PopoverTitle>
          <Select
            value={visibility}
            onValueChange={(value) => {
              if (value !== null) void change(value);
            }}
            disabled={busy}
          >
            <SelectTrigger size="sm" aria-label="Who can open the link">
              <SelectValue>{(value: Visibility) => VISIBILITY_LABELS[value]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {(["off", "private", "public"] as const).map((option) => (
                <SelectItem key={option} value={option}>
                  {VISIBILITY_LABELS[option]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <p className="text-muted-foreground text-xs">{VISIBILITY_DETAILS[visibility]}</p>
          {share !== null ? (
            <>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  size="sm"
                  aria-label="Artifact link"
                  value={share.url}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button size="sm" variant="outline" onClick={() => copyToClipboard(share.url)}>
                  {isCopied ? <CheckIcon /> : <CopyIcon />}
                  {isCopied ? "Copied" : "Copy"}
                </Button>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void open()}>
                <ExternalLinkIcon />
                Open in browser
              </Button>
              <p className="text-muted-foreground text-xs">
                Opening it signs that browser in as you. On a phone, add it to the Home Screen to
                use it like an app.
              </p>
            </>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
