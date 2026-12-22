// Runs the app's own fur renderer against a recorder instead of WebGL, so the site's bots are the
// app's meshes, strands, poses and colours. Reads a request on stdin, writes geometry to `out`.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeStreamConsumers from "node:stream/consumers";

import { furSpec } from "@t3tools/shared/furAvatar";
import { createFurRenderer } from "@t3tools/shared/furRenderer";

const { out, shotsFile, bodyStrands, trimStrands, shots } = JSON.parse(
  await NodeStreamConsumers.text(process.stdin),
);
NodeFS.mkdirSync(out, { recursive: true });

// The app draws 68,000 strands into 384 px. Bigger frames need finer, denser fur, so only the
// counts change; the generator and its seed stay the app's.
const source = createFurRenderer.toString();
const dense = source
  .replace(/\b10500\b/, String(trimStrands))
  .replace(/\b68000\b/, String(bodyStrands));
if (dense.split(String(bodyStrands)).length !== 2) throw new Error("The strand counts moved.");
const createDense = new Function(`return (${dense})`)();

const UNIFORMS = ["M", "zoom", "ink", "mask", "normalMat", "style", "lid", "wind"];
const buffers = new Map();
let vao;
let uniforms = {};
let draws = [];

const save = (data) => {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const file = `${NodeCrypto.createHash("sha1").update(bytes).digest("hex").slice(0, 16)}.bin`;
  if (!NodeFS.existsSync(NodePath.join(out, file)))
    NodeFS.writeFileSync(NodePath.join(out, file), bytes);
  return file;
};
const set = (name, value) => {
  uniforms[name] = typeof value === "number" ? value : [...value];
};
const record = (extra) => {
  const { M, ink, mask, style, lid, wind } = uniforms;
  draws.push({ ...buffers.get(vao), M, ink, mask, style, lid, wind, ...extra });
};

const gl = new Proxy(
  {
    ACTIVE_UNIFORMS: "uniforms",
    ELEMENT_ARRAY_BUFFER: "index",
    ARRAY_BUFFER: "vertex",
    drawingBufferWidth: 1,
    drawingBufferHeight: 1,
    createShader: () => ({}),
    createProgram: () => ({}),
    createBuffer: () => ({}),
    createVertexArray: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: (_, name) => (name === "uniforms" ? UNIFORMS.length : true),
    getActiveUniform: (_, index) => ({ name: UNIFORMS[index] }),
    getUniformLocation: (_, name) => name,
    bindVertexArray: (next) => {
      vao = next;
      if (next && !buffers.has(next)) buffers.set(next, {});
    },
    bufferData: (target, data) => {
      buffers.get(vao)[target] = save(data);
    },
    uniformMatrix4fv: (name, _, value) => set(name, value),
    uniformMatrix3fv: (name, _, value) => set(name, value),
    uniform1f: set,
    uniform1i: set,
    uniform3fv: set,
    uniform4fv: set,
    drawElements: () => record({ kind: "mesh" }),
    drawArraysInstanced: () => record({ kind: "fur" }),
  },
  { get: (target, name) => target[name] ?? (() => {}) },
);

const renderer = createDense(gl);
const result = shots.map(({ look, frames }) => {
  const spec = furSpec(look);
  return frames.map(({ motion, t, ...pose }) => {
    draws = [];
    renderer.render(spec, motion ? { ...renderer.pose(motion, t, spec), ...pose } : pose);
    return draws;
  });
});
NodeFS.writeFileSync(NodePath.join(out, shotsFile), JSON.stringify(result));
