import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ArtifactId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import {
  type ArtifactPointPick,
  artifactPointContextRecord,
  artifactPointLabel,
  artifactPointMessageText,
  artifactPointThreadId,
} from "@t3tools/shared/artifactPoint";
import { toKindScopedComposerContextId } from "@t3tools/shared/composerContextReferences";
import { useNavigate } from "@tanstack/react-router";
import { MousePointerClickIcon, XIcon } from "lucide-react";
import { type Ref, useState } from "react";

import { newMessageId, randomUUID } from "~/lib/utils";
import { useProject, useThreadShell } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { Toggle } from "../ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

export function useArtifactPointThread(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
}): EnvironmentThreadShell | null {
  const project = useProject(scopeProjectRef(input.environmentId, input.projectId));
  const versionThread = useThreadShell(
    input.threadId === null ? null : scopeThreadRef(input.environmentId, input.threadId),
  );
  const threadId = artifactPointThreadId({
    versionThread,
    mainThreadId: project?.mainThreadId ?? null,
  });
  const target = useThreadShell(
    threadId === null ? null : scopeThreadRef(input.environmentId, threadId),
  );
  return target?.archivedAt === null ? target : null;
}

export function ArtifactPointToggle(props: {
  readonly pressed: boolean;
  readonly onPressedChange: (pressed: boolean) => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            variant="ghost"
            size="xs"
            aria-label="Point at something"
            pressed={props.pressed}
            onPressedChange={props.onPressedChange}
          />
        }
      >
        <MousePointerClickIcon />
      </TooltipTrigger>
      <TooltipPopup side="bottom">Point at something</TooltipPopup>
    </Tooltip>
  );
}

/** Sends a comment about the picked element to the thread, as a queued user message. */
export function ArtifactPointPanel({
  inputRef,
  ...props
}: {
  readonly thread: EnvironmentThreadShell;
  readonly artifactId: ArtifactId;
  readonly title: string;
  readonly version: number;
  readonly pick: ArtifactPointPick;
  /** The thread the viewer sits beside, which needs no link to open it. */
  readonly besideThreadId: ThreadId | undefined;
  readonly inputRef: Ref<HTMLTextAreaElement>;
  readonly onClose: () => void;
  readonly onSent: () => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const navigate = useNavigate();
  const comment = text.trim();

  const send = async () => {
    if (comment === "" || sending) return;
    const { thread } = props;
    const record = artifactPointContextRecord({
      contextId: toKindScopedComposerContextId("element", randomUUID()),
      artifactId: props.artifactId,
      title: props.title,
      version: props.version,
      pick: props.pick,
    });
    setSending(true);
    const result = await startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: artifactPointMessageText(record, comment),
          attachments: [],
          context: { version: 1, records: [record] },
        },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "queue",
      },
    });
    setSending(false);
    if (result._tag === "Success") {
      props.onSent();
      const threadRef = scopeThreadRef(thread.environmentId, thread.id);
      toastManager.add({
        type: "success",
        title: `Sent to ${thread.title}`,
        actionProps:
          thread.id === props.besideThreadId
            ? undefined
            : {
                children: "Open",
                onClick: () =>
                  void navigate({
                    to: "/$environmentId/$threadId",
                    params: buildThreadRouteParams(threadRef),
                  }),
              },
      });
      return;
    }
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: "Could not send",
      description: error instanceof Error ? error.message : undefined,
    });
  };

  return (
    <div className="dropdown-glass absolute inset-x-2 bottom-2 z-10 mx-auto flex max-w-xl flex-col gap-1.5 rounded-lg p-2 shadow-black/25 shadow-xl transition-[translate,opacity] duration-150 ease-out starting:translate-y-2 starting:opacity-0 motion-reduce:transition-none">
      <div className="flex min-w-0 items-center gap-1.5 pl-1 text-muted-foreground text-xs">
        <MousePointerClickIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{artifactPointLabel(props.pick)}</span>
        <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={props.onClose}>
          <XIcon />
        </Button>
      </div>
      <Textarea
        ref={inputRef}
        autoFocus
        size="sm"
        value={text}
        placeholder="What should change here?"
        aria-label="Comment on the picked element"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onClose();
          } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate pl-1 text-muted-foreground text-xs">
          To {props.thread.title}
        </span>
        <Button size="xs" disabled={comment === "" || sending} onClick={() => void send()}>
          Send
        </Button>
      </div>
    </div>
  );
}
