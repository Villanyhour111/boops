import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The environment's baked fur looks, and on-demand stills for editors. */
export function createFurAvatarsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Read as `bakes({ environmentId, input: {} })`. */
    bakes: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:fur-avatars",
      tag: WS_METHODS.furAvatarsSubscribe,
    }),
    preview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:fur-avatars:preview",
      tag: WS_METHODS.furAvatarsPreview,
    }),
  };
}
