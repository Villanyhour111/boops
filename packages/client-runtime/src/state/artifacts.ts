import {
  ArtifactData,
  type ArtifactId,
  ArtifactsError,
  type EnvironmentId,
  PositiveInt,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export interface ArtifactDataTarget {
  readonly environmentId: EnvironmentId;
  readonly artifactId: ArtifactId;
  readonly attachmentId: string;
}

const isArtifactsError = Schema.is(ArtifactsError);
const isWrite = Schema.is(Schema.Struct({ id: PositiveInt, ...ArtifactData.fields }));

type DataMessage =
  | ArtifactData
  | { readonly id: number; readonly revision: number }
  | { readonly id?: number; readonly error: string };

/** Every bot's artifacts on an environment, and the ways a person changes them. */
export function createArtifactsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const subscribeData = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:artifacts:data",
    tag: WS_METHODS.artifactsSubscribeData,
    idleTtlMs: 0,
  });
  const writeData = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:artifacts:write-data",
    tag: WS_METHODS.artifactsWriteData,
  });

  function connectData(
    registry: AtomRegistry.AtomRegistry,
    { environmentId, artifactId, attachmentId }: ArtifactDataTarget,
    send: (message: DataMessage) => void,
  ) {
    const stop = registry.subscribe(
      subscribeData({ environmentId, input: { artifactId } }),
      (result) => {
        if (result._tag === "Success") send(result.value);
        if (result._tag === "Failure") send({ error: "Could not load artifact data." });
      },
      { immediate: true },
    );
    const write = async (message: unknown) => {
      if (!isWrite(message)) {
        if (
          typeof message === "object" &&
          message !== null &&
          "id" in message &&
          typeof message.id === "number"
        ) {
          send({
            id: message.id,
            error: "Expected valid JSON up to 65,536 characters and its revision.",
          });
        }
        return;
      }
      const { id, revision, json } = message;
      if (!registry.get(writeData.permissionAtom(environmentId))) {
        send({ id, error: "You cannot edit this artifact." });
        return;
      }
      const result = await runAtomCommand(
        registry,
        writeData,
        {
          environmentId,
          input: { artifactId, attachmentId, revision, json },
        },
        { reportFailure: false },
      );
      if (result._tag === "Success") send({ id, revision: result.value });
      else {
        const cause = squashAtomCommandFailure(result);
        send({
          id,
          error: isArtifactsError(cause)
            ? cause.message
            : "Could not save. Read the latest data and try again.",
        });
      }
    };
    return { write, stop };
  }

  return {
    connectData,
    /** Read as `artifacts({ environmentId, input: {} })`, newest change first. */
    artifacts: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:artifacts",
      tag: WS_METHODS.artifactsSubscribe,
    }),
    saveRender: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:artifacts:save-render",
      tag: WS_METHODS.artifactsSaveRender,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:artifacts:delete",
      tag: WS_METHODS.artifactsDelete,
    }),
    setPinned: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:artifacts:set-pinned",
      tag: WS_METHODS.artifactsSetPinned,
    }),
    setSharing: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:artifacts:set-sharing",
      tag: WS_METHODS.artifactsSetSharing,
    }),
    openShared: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:artifacts:open-shared",
      tag: WS_METHODS.artifactsOpenShared,
    }),
  };
}
