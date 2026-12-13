import { useAtomValue } from "@effect/atom-react";
import { createArtifactsEnvironmentAtoms } from "@t3tools/client-runtime/state/artifacts";
import type { Artifact, EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { useEnvironmentQuery } from "./query";
import { useAtomCommand } from "./use-atom-command";

const artifactsEnvironment = createArtifactsEnvironmentAtoms(connectionAtomRuntime);
export const connectArtifactData = artifactsEnvironment.connectData;

const NO_ARTIFACTS: ReadonlyArray<Artifact> = [];

/** Every bot's artifacts on the environment, newest change first, live from `artifacts.subscribe`. */
export function useArtifacts(environmentId: EnvironmentId | null) {
  const query = useEnvironmentQuery(
    environmentId === null ? null : artifactsEnvironment.artifacts({ environmentId, input: {} }),
  );
  return {
    artifacts: query.data ?? NO_ARTIFACTS,
    loaded: query.data !== null,
    error: query.data === null ? query.error : null,
  };
}

export interface EnvironmentArtifact {
  readonly environmentId: EnvironmentId;
  readonly artifact: Artifact;
}

const allArtifactsAtom = Atom.make((get) => {
  const artifacts: EnvironmentArtifact[] = [];
  const errors: string[] = [];
  let pending = false;
  for (const environmentId of get(environmentPresentations.presentationsAtom).keys()) {
    const result = get(artifactsEnvironment.artifacts({ environmentId, input: {} }));
    if (result._tag === "Failure") {
      const error = Cause.squash(result.cause);
      errors.push(
        error instanceof Error && error.message.trim()
          ? error.message
          : "The environment request failed.",
      );
    }
    const data = AsyncResult.getOrElse(result, () => null);
    if (data === null) pending ||= result._tag !== "Failure";
    else for (const artifact of data) artifacts.push({ environmentId, artifact });
  }
  artifacts.sort((left, right) => right.artifact.updatedAt.localeCompare(left.artifact.updatedAt));
  return {
    artifacts,
    loaded: !pending,
    // Only when no environment could answer; one that can't is left out of the others' pages.
    error: artifacts.length === 0 && !pending ? (errors[0] ?? null) : null,
  };
}).pipe(Atom.withLabel("mobile-artifacts:all"));

/** Every connected environment's artifacts, newest change first. */
export function useAllArtifacts() {
  return useAtomValue(allArtifactsAtom);
}

export function useSaveRenderAsArtifact(environmentId: EnvironmentId | null) {
  const allowed = useAtomValue(artifactsEnvironment.saveRender.permissionAtom(environmentId));
  const run = useAtomCommand(artifactsEnvironment.saveRender, "Could not save the artifact");
  return environmentId !== null && allowed ? run : null;
}

export function useSetArtifactPinned(environmentId: EnvironmentId) {
  const allowed = useAtomValue(artifactsEnvironment.setPinned.permissionAtom(environmentId));
  const run = useAtomCommand(artifactsEnvironment.setPinned, "Could not pin the artifact");
  return allowed ? run : null;
}

export function useSetArtifactSharing(environmentId: EnvironmentId) {
  const allowed = useAtomValue(artifactsEnvironment.setSharing.permissionAtom(environmentId));
  const run = useAtomCommand(artifactsEnvironment.setSharing, "Could not change sharing");
  return allowed ? run : null;
}

export function useOpenSharedArtifact(environmentId: EnvironmentId) {
  const allowed = useAtomValue(artifactsEnvironment.openShared.permissionAtom(environmentId));
  const run = useAtomCommand(artifactsEnvironment.openShared, "Could not open the artifact");
  return allowed ? run : null;
}

export function useDeleteArtifact(environmentId: EnvironmentId) {
  const allowed = useAtomValue(artifactsEnvironment.remove.permissionAtom(environmentId));
  const run = useAtomCommand(artifactsEnvironment.remove, "Could not delete the artifact");
  return allowed ? run : null;
}
