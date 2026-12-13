import { useAtomValue } from "@effect/atom-react";
import { createFurAvatarsEnvironmentAtoms } from "@t3tools/client-runtime/state/fur-avatars";
import type { EnvironmentId, FurAvatarBake } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";

const furAvatarsEnvironment = createFurAvatarsEnvironmentAtoms(connectionAtomRuntime);
export const furAvatarPreview = furAvatarsEnvironment.preview;

export interface EnvironmentFurBake {
  readonly environmentId: EnvironmentId;
  readonly bake: FurAvatarBake;
}

const clipCount = (bake: FurAvatarBake) => Object.keys(bake.clips).length;

/** Every connected environment's bakes by look key; equal looks share one, the most complete wins. */
export const furBakesAtom = Atom.make((get) => {
  const bakes = new Map<string, EnvironmentFurBake>();
  for (const environmentId of get(environmentPresentations.presentationsAtom).keys()) {
    const result = get(furAvatarsEnvironment.bakes({ environmentId, input: {} }));
    for (const bake of AsyncResult.getOrElse(result, () => null) ?? []) {
      const known = bakes.get(bake.key);
      if (known === undefined || clipCount(bake) > clipCount(known.bake)) {
        bakes.set(bake.key, { environmentId, bake });
      }
    }
  }
  return bakes;
}).pipe(Atom.withLabel("mobile-fur-avatars:all"));

const furBakeAtom = Atom.family((key: string) =>
  Atom.make((get) => get(furBakesAtom).get(key) ?? null).pipe(
    Atom.withLabel("mobile-fur-avatars:bake"),
  ),
);

export function useFurBake(key: string): EnvironmentFurBake | null {
  return useAtomValue(furBakeAtom(key));
}
