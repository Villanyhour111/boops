import { useAtomValue } from "@effect/atom-react";
import { createArtifactsEnvironmentAtoms } from "@t3tools/client-runtime/state/artifacts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  Artifact,
  ArtifactId,
  ArtifactsDeleteInput,
  ArtifactsSetPinnedInput,
  ArtifactsSetSharingInput,
  ArtifactsOpenSharedInput,
  ArtifactsSaveRenderInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "./use-atom-command";
import { environmentPresentations } from "./presentation";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "./query";

const artifactsEnvironment = createArtifactsEnvironmentAtoms(connectionAtomRuntime);
export const connectArtifactData = artifactsEnvironment.connectData;

const NO_ARTIFACTS: ReadonlyArray<Artifact> = [];
export function useArtifactsAllowed(environmentId: EnvironmentId | null): boolean {
  const canChange = useAtomValue(artifactsEnvironment.saveRender.permissionAtom(environmentId));
  return environmentId !== null && canChange;
}

/** Every bot's artifacts on the environment, most recently changed first. */
export function useArtifacts(environmentId: EnvironmentId | null) {
  const allowed = useArtifactsAllowed(environmentId);
  const query = useEnvironmentQuery(
    allowed && environmentId !== null
      ? artifactsEnvironment.artifacts({ environmentId, input: {} })
      : null,
  );
  return {
    allowed,
    artifacts: query.data ?? NO_ARTIFACTS,
    loaded: query.data !== null,
    error: query.data === null ? query.error : null,
  };
}

export interface EnvironmentArtifacts {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly allowed: boolean;
  readonly artifacts: ReadonlyArray<Artifact>;
  readonly loaded: boolean;
  readonly error: string | null;
}

const allEnvironmentArtifactsAtom = Atom.make((get): ReadonlyArray<EnvironmentArtifacts> =>
  Array.from(get(environmentPresentations.presentationsAtom), ([environmentId, presentation]) => {
    const label = presentation.entry.target.label;
    if (!get(artifactsEnvironment.saveRender.permissionAtom(environmentId))) {
      return {
        environmentId,
        label,
        allowed: false,
        artifacts: NO_ARTIFACTS,
        loaded: false,
        error: null,
      };
    }
    const result = get(artifactsEnvironment.artifacts({ environmentId, input: {} }));
    const artifacts = AsyncResult.getOrElse(result, () => null);
    return {
      environmentId,
      label,
      allowed: true,
      artifacts: artifacts ?? NO_ARTIFACTS,
      loaded: artifacts !== null,
      error:
        artifacts === null && result._tag === "Failure"
          ? formatEnvironmentQueryError(result.cause)
          : null,
    };
  }),
);

/** Artifacts of every environment this client knows, one entry per environment. */
export function useAllEnvironmentArtifacts() {
  return useAtomValue(allEnvironmentArtifactsAtom);
}

export function useArtifact(environmentId: EnvironmentId | null, artifactId: ArtifactId | null) {
  const { allowed, artifacts, loaded, error } = useArtifacts(environmentId);
  return {
    allowed,
    artifact: artifacts.find((artifact) => artifact.id === artifactId) ?? null,
    loaded,
    error,
  };
}

function reportFailure(title: string, result: AtomCommandResult<unknown, unknown>) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
  const error = squashAtomCommandFailure(result);
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: error instanceof Error ? error.message : "An error occurred.",
    }),
  );
}

/** Saving and deleting artifacts; each resolves null after toasting a failure. */
export function useArtifactCommands() {
  const runSave = useAtomCommand(artifactsEnvironment.saveRender, { reportFailure: false });
  const runRemove = useAtomCommand(artifactsEnvironment.remove, { reportFailure: false });
  const runSetPinned = useAtomCommand(artifactsEnvironment.setPinned, { reportFailure: false });
  const runSetSharing = useAtomCommand(artifactsEnvironment.setSharing, { reportFailure: false });
  const runOpenShared = useAtomCommand(artifactsEnvironment.openShared, { reportFailure: false });
  const saveRender = async (environmentId: EnvironmentId, input: ArtifactsSaveRenderInput) => {
    const result = await runSave({ environmentId, input });
    reportFailure("Could not save the artifact", result);
    return result._tag === "Success" ? result.value : null;
  };
  const remove = async (environmentId: EnvironmentId, input: ArtifactsDeleteInput) => {
    const result = await runRemove({ environmentId, input });
    reportFailure("Could not delete the artifact", result);
    return result._tag === "Success";
  };
  const setPinned = async (environmentId: EnvironmentId, input: ArtifactsSetPinnedInput) => {
    const result = await runSetPinned({ environmentId, input });
    reportFailure("Could not pin the artifact", result);
  };
  const setSharing = async (environmentId: EnvironmentId, input: ArtifactsSetSharingInput) => {
    const result = await runSetSharing({ environmentId, input });
    reportFailure("Could not change sharing", result);
  };
  /** The share link, signing in the browser that opens it; null after toasting a failure. */
  const openShared = async (environmentId: EnvironmentId, input: ArtifactsOpenSharedInput) => {
    const result = await runOpenShared({ environmentId, input });
    reportFailure("Could not open the artifact", result);
    return result._tag === "Success" ? result.value.url : null;
  };
  return { saveRender, remove, setPinned, setSharing, openShared };
}
