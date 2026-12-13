import { EnvironmentId, type FurAvatarBake } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { indexFurBakes } from "./furAvatars";

const LOCAL = EnvironmentId.make("local");
const REMOTE = EnvironmentId.make("remote");

const bake = (key: string, clips: FurAvatarBake["clips"] = {}): FurAvatarBake => ({
  key,
  poster: { small: `${key}-poster`, large: `${key}-poster-large` },
  clips,
});

describe("indexFurBakes", () => {
  it("finds every environment's looks, preferring the further-baked copy of a shared one", () => {
    const partial = bake("shared");
    const full = bake("shared", {
      idle: { small: "idle", large: "idle-large" },
      hop: { small: "hop", large: "hop-large" },
    });
    const index = indexFurBakes([
      [LOCAL, [partial, bake("mine")]],
      [REMOTE, [full, bake("theirs")]],
    ]);
    expect(index.get("shared")).toEqual({ environmentId: REMOTE, bake: full });
    expect(index.get("mine")?.environmentId).toBe(LOCAL);
    expect(index.get("theirs")?.environmentId).toBe(REMOTE);

    const reversed = indexFurBakes([
      [REMOTE, [full]],
      [LOCAL, [partial]],
    ]);
    expect(reversed.get("shared")).toEqual({ environmentId: REMOTE, bake: full });
  });
});
