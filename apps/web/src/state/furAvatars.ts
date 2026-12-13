import { useAtomValue } from "@effect/atom-react";
import { createFurAvatarsEnvironmentAtoms } from "@t3tools/client-runtime/state/fur-avatars";
import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type FurAvatarBake,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";
import { environmentSession, sessionHasScope } from "./session";

const furAvatarsEnvironment = createFurAvatarsEnvironmentAtoms(connectionAtomRuntime);

export interface FurBakeSource {
  readonly environmentId: EnvironmentId;
  readonly bake: FurAvatarBake;
}

/** Bakes by key across environments; where two hold the same look, the further-baked one wins. */
export function indexFurBakes(
  environments: ReadonlyArray<readonly [EnvironmentId, ReadonlyArray<FurAvatarBake>]>,
): ReadonlyMap<string, FurBakeSource> {
  const index = new Map<string, FurBakeSource>();
  for (const [environmentId, bakes] of environments) {
    for (const bake of bakes) {
      const held = index.get(bake.key);
      if (held && Object.keys(held.bake.clips).length >= Object.keys(bake.clips).length) continue;
      index.set(bake.key, { environmentId, bake });
    }
  }
  return index;
}

const furBakesAtom = Atom.make((get) =>
  indexFurBakes(
    Array.from(get(environmentPresentations.presentationsAtom).keys()).flatMap((environmentId) => {
      if (
        !sessionHasScope(
          get(environmentSession.sessionStateAtom(environmentId)),
          AuthOrchestrationReadScope,
        )
      ) {
        return [];
      }
      const bakes = AsyncResult.getOrElse(
        get(furAvatarsEnvironment.bakes({ environmentId, input: {} })),
        () => null,
      );
      return bakes === null ? [] : [[environmentId, bakes] as const];
    }),
  ),
).pipe(Atom.withLabel("web-fur-avatar-bakes"));

/** The bake of a look on any connected environment; null while none has one. */
export function useFurBake(key: string | null): FurBakeSource | null {
  // Select the parts: the index rebuilds on every session revalidation, the bakes only on change.
  const bake = useAtomValue(furBakesAtom, (bakes) => (key && bakes.get(key)?.bake) || null);
  const environmentId = useAtomValue(
    furBakesAtom,
    (bakes) => (key && bakes.get(key)?.environmentId) || null,
  );
  return bake && environmentId ? { environmentId, bake } : null;
}
