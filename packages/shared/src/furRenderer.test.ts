import { describe, expect, it } from "vite-plus/test";

import { FUR_EXTRAS, FUR_FACES, FUR_SHAPES } from "@t3tools/contracts";

import { furBakeKey, furSpec, randomFurLook } from "./furAvatar.ts";
import { createFurRenderer, type FurGl, type FurRenderer } from "./furRenderer.ts";

function recordingGl() {
  const calls = { instanced: 0, elements: 0 };
  const methods: Record<string, (...args: ReadonlyArray<unknown>) => unknown> = {
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getActiveUniform: () => ({ name: "M" }),
    drawArraysInstanced: () => void calls.instanced++,
    drawElements: () => void calls.elements++,
  };
  const gl = new Proxy(
    {},
    {
      get: (_target, key) =>
        typeof key !== "string"
          ? undefined
          : /^[A-Z_]+$/.test(key) || key.startsWith("drawingBuffer")
            ? 1
            : (methods[key] ??
              (key.startsWith("create") || key.startsWith("get") ? () => ({}) : () => {})),
    },
  ) as FurGl;
  return { gl, calls };
}

describe("createFurRenderer", () => {
  it("renders every part from its own source, as the bake page runs it", () => {
    const standalone = new Function(`return (${createFurRenderer.toString()})`)() as (
      gl: FurGl,
    ) => FurRenderer;
    const { gl, calls } = recordingGl();
    const renderer = standalone(gl);
    for (const [index] of FUR_SHAPES.entries()) {
      const look = { ...randomFurLook(() => 0.5), shape: FUR_SHAPES[index]! };
      for (const face of FUR_FACES) {
        for (const extra of FUR_EXTRAS) {
          const spec = furSpec({ ...look, face, extra });
          renderer.render(spec, renderer.pose("hop", 0.4, spec));
        }
      }
    }
    expect(calls.instanced).toBeGreaterThan(
      FUR_SHAPES.length * FUR_FACES.length * FUR_EXTRAS.length,
    );
    expect(calls.elements).toBeGreaterThan(0);
  });
});

describe("furBakeKey", () => {
  it("matches equal looks and separates any change", () => {
    const look = randomFurLook(() => 0.3);
    expect(furBakeKey({ ...look })).toBe(furBakeKey(look));
    expect(furBakeKey({ ...look, coat: "#000001" })).not.toBe(furBakeKey(look));
    expect(furBakeKey({ ...look, face: look.face === "mono" ? "specs" : "mono" })).not.toBe(
      furBakeKey(look),
    );
  });
});
