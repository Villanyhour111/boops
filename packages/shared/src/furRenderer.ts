/**
 * The WebGL 2 calls the fur renderer makes. Typed locally so the server, which has no DOM lib,
 * can import this module to embed its source in the bake page.
 */
export interface FurGl {
  readonly drawingBufferWidth: number;
  readonly drawingBufferHeight: number;
  readonly VERTEX_SHADER: number;
  readonly FRAGMENT_SHADER: number;
  readonly COMPILE_STATUS: number;
  readonly LINK_STATUS: number;
  readonly ACTIVE_UNIFORMS: number;
  readonly ARRAY_BUFFER: number;
  readonly ELEMENT_ARRAY_BUFFER: number;
  readonly STATIC_DRAW: number;
  readonly FLOAT: number;
  readonly DEPTH_TEST: number;
  readonly BLEND: number;
  readonly ONE: number;
  readonly ONE_MINUS_SRC_ALPHA: number;
  readonly TRIANGLES: number;
  readonly TRIANGLE_STRIP: number;
  readonly UNSIGNED_SHORT: number;
  readonly COLOR_BUFFER_BIT: number;
  readonly DEPTH_BUFFER_BIT: number;
  createShader(type: number): object | null;
  shaderSource(shader: object, source: string): void;
  compileShader(shader: object): void;
  getShaderParameter(shader: object, name: number): unknown;
  getShaderInfoLog(shader: object): string | null;
  createProgram(): object | null;
  attachShader(program: object, shader: object): void;
  linkProgram(program: object): void;
  getProgramParameter(program: object, name: number): unknown;
  getProgramInfoLog(program: object): string | null;
  getActiveUniform(program: object, index: number): { readonly name: string } | null;
  getUniformLocation(program: object, name: string): object | null;
  useProgram(program: object | null): void;
  createVertexArray(): object | null;
  bindVertexArray(vao: object | null): void;
  createBuffer(): object | null;
  bindBuffer(target: number, buffer: object | null): void;
  bufferData(target: number, data: Float32Array | Uint16Array, usage: number): void;
  enableVertexAttribArray(index: number): void;
  vertexAttribPointer(
    index: number,
    size: number,
    type: number,
    normalized: boolean,
    stride: number,
    offset: number,
  ): void;
  vertexAttribDivisor(index: number, divisor: number): void;
  uniformMatrix4fv(location: object | null, transpose: boolean, value: Iterable<number>): void;
  uniformMatrix3fv(location: object | null, transpose: boolean, value: Iterable<number>): void;
  uniform1f(location: object | null, value: number): void;
  uniform1i(location: object | null, value: number): void;
  uniform3fv(location: object | null, value: Iterable<number>): void;
  uniform4fv(location: object | null, value: Iterable<number>): void;
  drawElements(mode: number, count: number, type: number, offset: number): void;
  drawArraysInstanced(mode: number, first: number, count: number, instances: number): void;
  enable(capability: number): void;
  disable(capability: number): void;
  blendFunc(source: number, destination: number): void;
  depthMask(flag: boolean): void;
  viewport(x: number, y: number, width: number, height: number): void;
  clearColor(red: number, green: number, blue: number, alpha: number): void;
  clear(mask: number): void;
}

/** Indices into the contract's FUR_SHAPES, FUR_FACES and FUR_EXTRAS; colours are 0..1 RGB. */
export interface FurSpec {
  readonly shape: number;
  readonly face: number;
  readonly extra: number;
  readonly coat: readonly [number, number, number];
  readonly accent: readonly [number, number, number];
}

/** One frame's body language; every field rests at its default. */
export interface FurPose {
  readonly orbit?: number;
  readonly jump?: number;
  readonly turn?: number;
  readonly nod?: number;
  readonly tilt?: number;
  readonly stretch?: number;
  readonly blink?: number;
  readonly gx?: number;
  readonly gy?: number;
  readonly wind?: number;
  readonly kick?: number;
}

export type FurMotion = "idle" | "working" | "hello" | "hop" | "spin";

export interface FurView {
  readonly yaw: number;
  readonly pitch: number;
}

export interface FurRenderer {
  readonly render: (spec: FurSpec, pose?: FurPose, view?: FurView) => void;
  /** The pose `motion` strikes at `t` in 0..1; loops meet themselves at 0 and 1. */
  readonly pose: (motion: FurMotion, t: number, spec: FurSpec) => FurPose;
}

/**
 * Draws a furry bot with ~68k instanced strands. The bake page embeds this function's source,
 * so it must not reference anything outside its own body.
 */
export function createFurRenderer(gl: FurGl): FurRenderer {
  type Vec3 = readonly [number, number, number];
  type Mat = ReadonlyArray<number>;
  interface Program {
    readonly p: object;
    readonly u: Readonly<Record<string, object | null>>;
  }
  interface Mesh {
    readonly vao: object | null;
    readonly n: number;
  }
  interface Body {
    readonly solid: Mesh;
    readonly strands: object | null;
    readonly count: number;
  }

  const TAU = Math.PI * 2;
  const { sin, cos, sqrt, exp, pow, abs } = Math;
  const clamp = (v: number, l = 0, h = 1) => Math.max(l, Math.min(v, h));
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const unit = (v: Vec3): Vec3 => {
    const k = 1 / (sqrt(dot(v, v)) || 1);
    return [v[0] * k, v[1] * k, v[2] * k];
  };
  const mul = (a: Mat, b: Mat): Mat => {
    const r: number[] = [];
    for (let i = 0; i < 16; i++) {
      const j = i & 3;
      const k = i & 12;
      r[i] = a[j]! * b[k]! + a[j + 4]! * b[k + 1]! + a[j + 8]! * b[k + 2]! + a[j + 12]! * b[k + 3]!;
    }
    return r;
  };
  const chain = (...m: ReadonlyArray<Mat>) => m.reduce(mul);
  const T = (x: number, y: number, z: number): Mat => [
    1,
    0,
    0,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
    0,
    x,
    y,
    z,
    1,
  ];
  const S = (x: number, y = x, z = x): Mat => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
  const X = (a: number): Mat => [
    1,
    0,
    0,
    0,
    0,
    cos(a),
    sin(a),
    0,
    0,
    -sin(a),
    cos(a),
    0,
    0,
    0,
    0,
    1,
  ];
  const Y = (a: number): Mat => [
    cos(a),
    0,
    -sin(a),
    0,
    0,
    1,
    0,
    0,
    sin(a),
    0,
    cos(a),
    0,
    0,
    0,
    0,
    1,
  ];
  const Z = (a: number): Mat => [
    cos(a),
    sin(a),
    0,
    0,
    -sin(a),
    cos(a),
    0,
    0,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  ];
  const pair = (draw: (side: number) => void) => {
    draw(-1);
    draw(1);
  };

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Could not create a shader.");
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? "A shader did not compile.");
    }
    return shader;
  };
  const program = (vertex: string, fragment: string): Program => {
    const p = gl.createProgram();
    if (!p) throw new Error("Could not create a program.");
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vertex));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(p) ?? "A program did not link.");
    }
    const u: Record<string, object | null> = {};
    const count = Number(gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS));
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(p, i)?.name;
      if (name) u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  };

  const shared = `
uniform mat4 M;
uniform float zoom;
uniform vec3 ink;
uniform vec4 mask;
vec4 project(vec3 p){ return vec4(p.xy*zoom,-p.z*.22,1.); }
float contact(vec3 p){
 vec2 v=vec2(abs(p.x)-mask.x,p.y-mask.y);
 float d=length(v/vec2(mask.z,mask.w));
 return (1.-.52*(1.-smoothstep(.63,1.48,d))*smoothstep(.26,.64,p.z));
}
vec3 coat(vec3 n,vec3 p,float grain){
 float key=dot(n,vec3(-.535,.73,.427));
 float a=clamp(.79+.21*key+.10*n.y+.055*n.x,0.,1.15);
 float rim=pow(1.-clamp(n.z,0.,1.),2.);
 vec3 c=ink*(a+grain)+vec3(.023,.017,.024)*key;
 c+=vec3(.078,.103,.155)*pow(max(0.,dot(n,vec3(.675,.717,-.185))),3.);
 c+=vec3(.128,.102,.107)*rim*(.78+.55*n.y);
 c+=vec3(.058,.024,.016)*max(0.,-n.y);
 float dark=1.-smoothstep(.20,.60,max(max(ink.x,ink.y),ink.z));
 c*=1.-dark*(.25+.22*(1.-n.y*n.y));
 c+=vec3(.059,.047,.05)*rim*max(n.y,0.);
 return max(c,vec3(.01))*contact(p);
}
`;
  const solid = program(
    `${shared}
layout(location=0) in vec3 position;
layout(location=1) in vec3 norm;
out vec3 N,P,B;
uniform mat3 normalMat;
void main(){ N=normalMat*norm;P=position;B=(M*vec4(position,1.)).xyz; gl_Position=project(B); }
`,
    `${shared}
in vec3 N,P,B;
uniform int style;
uniform vec3 lid;
out vec4 result;
void main(){
 vec3 n=normalize(N);
 float l=dot(n,vec3(-.47,.72,.51));
 float r=pow(1.-clamp(n.z,0.,1.),2.);
 vec3 c=ink;
 float g=clamp(.79+.225*l+.13*n.y,0.,1.1);
 if(style==0){c=coat(n,P,-.10);}
 else if(style==6){
  float d=dot(P.xz,P.xz);
  float a=pow(max(0.,1.-d),2.)*.32*ink.x;
  result=vec4(vec3(.16,.087,.05)*a,a);return;
 }else if(style==2){
  c=vec3(.034,.019,.066)+vec3(.05,.048,.061)*max(0.,n.y)+vec3(.087,.049,.048)*pow(max(0.,-n.y),3.)+.067*r;
  c+=vec3(.995,.99,.97)*smoothstep(.987,.996,dot(n,normalize(vec3(-.235,.395,1.))));
  c+=vec3(.67,.71,.83)*smoothstep(.996,.9995,dot(n,normalize(vec3(.325,.195,1.))));
 }else{
  vec3 tint=mix(vec3(.23,.095,.044),vec3(.035,.06,.12),ink.b);
  c=ink*g+tint*(1.-g)+vec3(.19,.168,.13)*max(l,0.)*.83;
  c+=r*vec3(.11,.092,.109);
  c.r+=max(-n.y,0.)*ink.r*.16;
  if(style==1||style==5){
   c=mix(ink,vec3(1.,.24,.006),.44*pow(max(0.,-n.y),1.4)*ink.r*(1.-ink.b));
   c=mix(c,vec3(1.),.24*max(n.y,0.))*(.958+.07*l);
   c+=r*vec3(.09,.057,.055);
  }
  if(style==3){
   c*=1.-.44*smoothstep(.02,.89,P.y);
   c*=.95+.05*n.z;c.g*=1.-.263*max(0.,-n.y)*ink.r*(1.-ink.b);
   c+=.07*max(n.y,0.);
  }
  if(style==4)c=ink*(.65+.37*max(0.,l))+.11*r;
  if(style==7)c=lid*g+vec3(.065,.058,.081)*l+.052*r;
 }
 result=vec4(clamp(c,0.,1.),1.);
}
`,
  );
  const strand = program(
    `${shared}
layout(location=0) in vec3 root;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 bend;
layout(location=3) in vec3 seed;
uniform float wind;
out vec3 color;
void main(){
 float t=float(gl_VertexID/2)*.5;
 float side=float(gl_VertexID%2)*2.-1.;
 vec3 n=normalize(mat3(M)*normal);
 if(n.z<-.62){gl_Position=vec4(0.,0.,2.,1.);color=vec3(0.);return;}
 vec2 off=vec2(abs(root.x)-mask.x,root.y-mask.y)/mask.zw;
 float k=seed.x*mix(1.,.51,(1.-smoothstep(.85,1.34,length(off)))*smoothstep(.42,.71,root.z));
 vec3 curve=bend+vec3(wind*(.48+root.y*.23),0.,0.);
 vec3 pos=root+normal*(k*(t-.21*t*t)-.012)+curve*(k*t*(.35+.76*t));
 vec3 tangent=mat3(M)*(normal*(1.-.42*t)+curve*(.35+1.52*t));
 vec2 perp=normalize(vec2(-tangent.y+.00001,tangent.x));
 vec3 view=(M*vec4(pos,1.)).xyz;
 view.xy+=perp*side*seed.y*(1.-t*.956);
 float noise=seed.z*(.126+.033*t)-.12+t*.114;
 color=coat(n,root,noise)+vec3(.083,.078,.099)*noise+.018*t;
 gl_Position=project(view);
}
`,
    "in vec3 color;out vec4 result;void main(){result=vec4(color,1.);}",
  );

  const attributes = (count: number, stride: number, data: Float32Array, divisor: number) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (let i = 0; i < count; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, stride * 4, i * 12);
      gl.vertexAttribDivisor(i, divisor);
    }
    return vao;
  };
  const grid = (fn: (u: number, v: number) => Vec3, nu = 64, nv = 36): Mesh => {
    const data = new Float32Array((nu + 1) * (nv + 1) * 6);
    const indices: number[] = [];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const u = i / nu;
        const v = j / nv;
        const at = j * (nu + 1) + i;
        const p = fn(u, v);
        const du = fn(u + 0.0002, v);
        const dv = fn(u, v + 0.0002);
        const n = unit(
          cross(
            [du[0] - p[0], du[1] - p[1], du[2] - p[2]],
            [dv[0] - p[0], dv[1] - p[1], dv[2] - p[2]],
          ),
        );
        data.set([...p, ...n], at * 6);
        if (i < nu && j < nv)
          indices.push(at, at + 1, at + nu + 1, at + 1, at + nu + 2, at + nu + 1);
      }
    }
    const vao = attributes(2, 6, data, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    return { vao, n: indices.length };
  };
  const sphere = (u: number, v: number): Vec3 => {
    const a = TAU * u;
    const t = (v - 0.5) * Math.PI;
    return [sin(a) * cos(t), sin(t), cos(a) * cos(t)];
  };
  const orb = grid(sphere);
  const sole = grid((u, v) => {
    const [x, y, z] = sphere(u, v);
    return [x * (1 + 0.14 * z), y < -0.48 ? -0.48 + (y + 0.48) * 0.55 : y, z];
  });
  const cap = grid((u, v) => sphere(u, 0.49 + v * 0.51));
  const ring = grid(
    (u, v) => {
      const a = u * TAU;
      const b = v * TAU;
      return [cos(a) * (1 + 0.115 * cos(b)), sin(a) * (1 + 0.115 * cos(b)), 0.115 * sin(b)];
    },
    72,
    14,
  );
  const leaf = grid((u, v) => {
    const [x, y, z] = sphere(u, v);
    return [x * (1 - 0.38 * y), y, z - abs(x) * 0.68 + 0.46 * y * y];
  });
  const star = grid(
    (u, v) => {
      const [x, y, z] = sphere(u, v);
      const m = 1 + 0.205 * cos(5 * Math.atan2(x, y)) * (1 - z * z);
      return [x * m, y * m, z];
    },
    90,
    42,
  );

  // Width, height, depth and taper per body; 6 and 7 are the furry ear and wing.
  const dims: ReadonlyArray<readonly [number, number, number, number]> = [
    [1.144, 0.929, 0.954, 0.055],
    [1.047, 0.965, 0.906, 0.17],
    [1.03, 0.845, 0.854, 0.01],
    [1.025, 0.912, 0.91, 0.26],
    [1.033, 0.864, 0.848, -0.021],
    [1.205, 0.749, 0.94, 0.045],
    [0.235, 0.561, 0.212, 0.04],
    [0.295, 0.623, 0.176, 0.06],
  ];
  const dimsOf = (shape: number) => dims[shape] ?? dims[0]!;
  const point = (shape: number, x: number, y: number, z: number): Vec3 => {
    const [w, h, d, t] = dimsOf(shape);
    const f = shape === 2 ? pow(Math.max(0.001, x ** 4 + y ** 4 + z ** 4), -0.25) : 1;
    return [x * w * f * (1 - t * y), y * h * f, z * d * f * (1 - t * 0.54 * y)];
  };
  const STRAND_LENGTHS = [0.129, 0.119, 0.099, 0.085, 0.23, 0.123, 0.068, 0.058];
  const makeBody = (shape: number): Body => {
    const solidMesh = grid((u, v) => point(shape, ...sphere(u, v)), 80, 48);
    const count = shape >= 6 ? 10500 : 68000;
    let state = 5301 + shape * 137;
    const rnd = () => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 0) / 4294967296;
    const [w, h, d] = dimsOf(shape);
    const data = new Float32Array(count * 12);
    for (let i = 0; i < count; i++) {
      const y = 2 * rnd() - 1;
      const theta = TAU * rnd();
      const r = sqrt(1 - y * y);
      const x = cos(theta) * r;
      const z = sin(theta) * r;
      const p = point(shape, x, y, z);
      const [a, b, c] = p;
      const n =
        shape === 2 ? unit([x ** 3 / w, y ** 3 / h, z ** 3 / d]) : unit([x / w, y / h, z / d]);
      let len =
        STRAND_LENGTHS[shape]! * (0.71 + 0.56 * rnd() + 0.32 * (rnd() - 0.5)) * (1 + 0.24 * y);
      if (rnd() < 0.086) len *= 1.44;
      const lobe = (q: number, size: number, depth: number) =>
        exp(-(((a - q) / size) ** 2 + (c / depth) ** 2));
      if (y > 0.5) {
        if (shape === 0) len += 0.245 * lobe(-0.115, 0.281, 0.37);
        if (shape === 1) {
          len +=
            0.257 * lobe(-0.48, 0.18, 0.33) +
            0.45 * lobe(-0.09, 0.178, 0.345) +
            0.332 * lobe(0.35, 0.182, 0.34);
        }
        if (shape === 5) len += 0.123 * lobe(-0.11, 0.29, 0.39);
      }
      if (shape === 4) len *= 1 + 0.24 * sin(13 * a + 6 * b + 4 * c) * cos(8 * b + 3 * c);
      const comb: Vec3 = [
        0.62 * y ** 3 + 0.31 * x + 0.31 * sin(11 * b + 6 * c),
        -0.8 + 0.26 * cos(10 * a + 9 * c),
        -0.13 + 0.31 * sin(11 * a + 4 * b),
      ];
      const dp = dot(n, comb);
      const wave: Vec3 = [
        sin(37 * c + 17 * a + 5 * sin(b * 12)),
        sin(33 * a + 21 * c + 4 * sin(b * 19)),
        sin(40 * b + 13 * c),
      ];
      const tame = shape === 4 ? 0.36 : 0.74;
      const swirl = shape === 4 ? 0.33 : 0.182;
      const flow = [0, 1, 2].map(
        (k) => (comb[k]! - dp * n[k]!) * tame + wave[k]! * swirl + (rnd() - 0.5) * 0.49,
      );
      if (shape === 0 && y > 0.55) flow[0]! += 0.28 * lobe(-0.13, 0.37, 0.45);
      data.set(
        [
          ...p,
          ...n,
          ...flow,
          len,
          (shape >= 6 ? 0.0032 : 0.00535) * (0.7 + 0.6 * rnd()),
          rnd() * 2 - 1,
        ],
        i * 12,
      );
    }
    return { solid: solidMesh, strands: attributes(4, 12, data, 1), count };
  };
  const bodies = new Map<number, Body>();
  const body = (shape: number) => {
    let found = bodies.get(shape);
    if (!found) {
      found = makeBody(shape);
      bodies.set(shape, found);
    }
    return found;
  };

  const noEyes = [10, 0, 0.2, 0.2];
  const black: Vec3 = [0.132, 0.087, 0.155];
  let zoom = 0.6;
  let lid: Vec3 = black;
  const bind = (q: Program, m: Mat, c: Iterable<number>, mask: ReadonlyArray<number>) => {
    gl.useProgram(q.p);
    gl.uniformMatrix4fv(q.u.M ?? null, false, m);
    gl.uniform1f(q.u.zoom ?? null, zoom);
    gl.uniform3fv(q.u.ink ?? null, c);
    gl.uniform4fv(q.u.mask ?? null, mask);
  };
  const paint = (mesh: Mesh, m: Mat, c: Iterable<number>, style = 8, mask = noEyes) => {
    bind(solid, m, c, mask);
    const a: Vec3 = [m[0]!, m[1]!, m[2]!];
    const b: Vec3 = [m[4]!, m[5]!, m[6]!];
    const d: Vec3 = [m[8]!, m[9]!, m[10]!];
    gl.uniformMatrix3fv(solid.u.normalMat ?? null, false, [
      ...cross(b, d),
      ...cross(d, a),
      ...cross(a, b),
    ]);
    gl.uniform1i(solid.u.style ?? null, style);
    gl.uniform3fv(solid.u.lid ?? null, lid);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.n, gl.UNSIGNED_SHORT, 0);
  };
  const fleece = (id: number, m: Mat, c: Vec3, wind: number, mask = noEyes) => {
    const b = body(id);
    paint(b.solid, m, c, 0, mask);
    bind(strand, m, c, mask);
    gl.uniform1f(strand.u.wind ?? null, wind);
    gl.bindVertexArray(b.strands);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 6, b.count);
  };

  gl.enable(gl.DEPTH_TEST);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  const render = (spec: FurSpec, pose: FurPose = {}, view: FurView = { yaw: -0.11, pitch: 0 }) => {
    const {
      orbit = 0,
      jump = 0,
      turn = 0,
      nod = 0,
      tilt = 0,
      stretch = 1,
      blink = 1,
      gx = 0,
      gy = 0,
      wind = 0,
      kick = 0,
    } = pose;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const i = spec.shape;
    const f = spec.face;
    const e = spec.extra;
    const [w, h, depth] = dimsOf(i);
    const fur: Vec3 = [spec.coat[0], spec.coat[1], spec.coat[2]];
    const trim: Vec3 = [spec.accent[0], spec.accent[1], spec.accent[2]];
    lid = fur;
    const lift = [0, 0.23, 0.337, 0.222, 0, 0][e]! + (i === 1 ? 0.06 : i === 5 ? -0.081 : 0);
    zoom = Math.min(
      [0.582, 0.519, 0.481, 0.516, 0.465, 0.582][e]!,
      i === 1 ? 0.517 : i === 4 ? 0.558 : 0.62,
    );
    if (i === 1 && (e === 1 || e === 2 || e === 3)) zoom *= 0.956;
    const camera = chain(X(0.205 + view.pitch), T(0, -1.304 - lift, 0), Y(view.yaw + orbit));
    const torso = chain(camera, T(0, jump, 0), Y(turn * 0.29));
    const head = chain(
      torso,
      T(0, 0.307 + h * stretch, 0),
      Y(turn * 0.71),
      Z([0.105, -0.077, -0.026, 0.091, 0.085, -0.067][i]! + tilt),
      X(-0.141 + nod),
      S(1 / sqrt(stretch), stretch, 1 / sqrt(stretch)),
    );
    const gap = [0.317, 0.342, 0.351, 0.32, 0, 0.351][f]!;
    const ey = 0.003;
    const mask = [
      gap,
      ey,
      f === 4 ? 0.471 : f === 3 ? 0.212 : 0.331,
      f === 4 ? 0.49 : f === 3 ? 0.24 : 0.375,
    ];
    mask[3]! *= 0.22 + 0.78 * blink;
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    paint(orb, chain(camera, T(0, 0, 0.002), S(1.34, 0.002, 1.008)), [0.65 - jump, 0, 0], 6);
    pair((s) =>
      paint(
        orb,
        chain(camera, T(s * 0.44, 0, 0.177), S(0.57, 0.002, 0.68)),
        [0.86 - jump * 2, 0, 0],
        6,
      ),
    );
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    pair((s) =>
      paint(
        sole,
        chain(
          torso,
          T(s * 0.458, 0.19 + 0.024 * s * kick, 0.167 + s * kick * 0.135),
          Y(0.29 * s),
          X(0.29 * s * kick),
          S(0.337, 0.262, 0.467),
        ),
        trim,
        3,
      ),
    );
    fleece(i, head, fur, wind, mask);
    if (e === 1) {
      pair((s) => {
        const stem = chain(head, T(0.34 * s, h * 0.765, 0), Z(-s * 0.382 + wind * 0.47));
        paint(orb, chain(stem, T(0, 0.389, 0), S(0.034, 0.452, 0.034)), black, 4);
        paint(orb, chain(stem, T(0, 0.813, 0), S(0.131)), trim);
      });
    }
    if (e === 2) {
      pair((s) => {
        const ear = chain(
          head,
          T(0.445 * s, 0.683 * h, -0.074),
          Z(-0.32 * s + wind * 0.56),
          X(-0.13 + s * 0.105 + wind * 0.28),
          T(0, 0.488, 0),
        );
        fleece(6, ear, fur, wind);
        paint(orb, chain(ear, T(0, 0.084, 0.173), S(0.124, 0.34, 0.064)), trim);
      });
    }
    if (e === 3) {
      const stalk = chain(head, T(0, h * 0.77, 0.125), Z(0.025 + wind * 0.53));
      paint(orb, chain(stalk, T(0, 0.29, 0), S(0.035, 0.38, 0.035)), [0.22, 0.55, 0.09]);
      pair((s) =>
        paint(
          leaf,
          chain(
            stalk,
            T(0, 0.526, 0),
            Z(s * (1.083 + s * 0.175)),
            X(0.27),
            T(0, 0.254, 0),
            S(0.184, 0.373, 0.104),
          ),
          s === 1 ? [0.43, 0.78, 0.08] : [0.59, 0.88, 0.15],
        ),
      );
    }
    if (e === 4) {
      pair((s) => {
        const wing = chain(
          head,
          T(s * (w - 0.255), 0.005, -0.405),
          Y(s * (0.15 + 0.61 * kick + wind)),
          Z(-s * (0.89 + wind * 0.35)),
        );
        fleece(7, chain(wing, T(0, 0.504, 0)), fur, wind);
        fleece(7, chain(wing, Z(-0.794 * s), T(0, 0.416, 0), S(0.751, 0.742, 0.85)), fur, wind);
      });
    }
    if (e === 5) {
      paint(
        star,
        chain(
          head,
          T(-w * 0.584, h * 0.6, depth * (i === 2 ? 0.99 : 0.74) + (i === 4 ? 0.13 : 0)),
          Y(-0.46),
          X(-0.519),
          Z(0.262),
          S(0.229, 0.229, 0.127),
        ),
        [1, 0.74, 0.056],
      );
    }
    const z = depth * (i === 2 ? 0.997 : sqrt(1 - (gap / w) ** 2)) + (i === 4 ? 0.166 : 0.098);
    const frame = chain(head, T(0, ey, z));
    if (f === 5) paint(orb, chain(frame, T(0, 0.025, 0.077), S(0.154, 0.035, 0.038)), black, 4);
    pair((s) => {
      if (f === 4 && s > 0) return;
      const a = [0.317, 0.332 - s * 0.063, 0.339, 0.18, 0.458, 0.304][f]!;
      const b = [0.38, 0.36 - s * 0.057, 0.365, 0.224, 0.487, 0.324][f]!;
      const base = chain(
        frame,
        T(s * gap, f === 1 ? -s * 0.034 : 0, 0),
        Y(f === 4 ? 0 : s * 0.129),
      );
      const eye = chain(base, S(1, blink, 1));
      if (f === 5)
        paint(ring, chain(base, T(0, 0, 0.061), S(a * 1.061, b * 1.067, 0.36)), black, 4);
      if (f === 3) {
        paint(orb, chain(eye, S(a, b, 0.161)), black, 2);
        return;
      }
      const brightest = Math.max(...trim);
      const shell = trim.map((v, k) => v + Math.max(0, 0.42 - brightest) * (k === 2 ? 0.61 : 0.52));
      paint(orb, chain(eye, S(a, b, a * 0.713)), shell, 1);
      const pupil = chain(
        eye,
        Y(-0.103 + (f === 4 ? 0 : -s * 0.152) + gx * 0.295),
        X((f === 2 ? 0.219 : -0.171) + gy * 0.29),
        T(0, 0, a * 0.612),
        S(a * 0.57, b * 0.628, a * 0.278),
      );
      paint(orb, pupil, black, 2);
      if (f === 2)
        paint(cap, chain(eye, T(0, -0.013, 0.018), S(a * 1.05, b * 1.05, a * 0.93)), fur, 7);
    });
    gl.bindVertexArray(null);
  };

  const pose = (motion: FurMotion, t: number, spec: FurSpec): FurPose => {
    const pulse = (p: number, w: number) => exp(-(((t - p) / w) ** 2));
    const ease = (x: number) => 0.5 - 0.5 * cos(Math.PI * clamp(x));
    if (motion === "idle") {
      const b = sin(TAU * t);
      return {
        stretch: 1 + 0.02 * b,
        nod: 0.025 * b,
        tilt: 0.02 * cos(TAU * t),
        wind: 0.05 * sin(TAU * t + 1),
        blink: 1 - 0.96 * pulse(0.62, 0.028),
      };
    }
    if (motion === "working") {
      const b = sin(2 * TAU * t);
      return {
        gy: 0.5,
        gx: 0.22 * sin(TAU * t),
        nod: 0.1 + 0.03 * b,
        turn: -0.06 + 0.05 * sin(TAU * t),
        stretch: 1 - 0.012 * b,
        wind: 0.03 * b,
      };
    }
    if (motion === "spin") {
      const roll = ease((t - 0.086) / 0.744);
      const speed = sin(roll * Math.PI);
      const snap = pulse(0.848, 0.052);
      return {
        orbit: TAU * roll - 0.14 * pulse(0.087, 0.054) + 0.143 * snap - 0.032 * pulse(0.932, 0.036),
        turn: 0.334 * pulse(0.213, 0.1) - 0.266 * pulse(0.731, 0.111),
        nod: 0.102 * speed - 0.071 * snap,
        stretch: 1 - 0.062 * pulse(0.094, 0.057) + 0.036 * speed - 0.051 * snap,
        tilt: -0.126 * speed + 0.103 * snap,
        wind: -0.36 * speed + 0.29 * snap - 0.12 * pulse(0.92, 0.045),
        kick: speed * 0.513,
        gx: 1.04 * pulse(0.137, 0.11) - 0.85 * pulse(0.751, 0.1),
        blink: 1 - 0.96 * pulse(0.851, 0.028),
      };
    }
    if (motion === "hello") {
      const lean = pulse(0.36, 0.159);
      const peek = pulse(0.698, 0.135);
      return {
        turn: -0.568 * lean + 0.392 * peek,
        tilt: 0.097 * lean - 0.217 * peek,
        nod: 0.092 * lean - 0.144 * peek,
        gx: -0.89 * pulse(0.282, 0.11) + 0.848 * pulse(0.606, 0.122),
        gy: -0.53 * peek,
        blink: 1 - 0.954 * pulse(0.506, 0.034) - 0.95 * pulse(0.86, 0.031),
        wind: 0.227 * lean - 0.208 * peek,
        stretch: 1 - 0.085 * pulse(0.5, 0.057) + 0.043 * peek - 0.048 * pulse(0.86, 0.058),
      };
    }
    const air = clamp(1 - ((t - 0.426) / 0.248) ** 2);
    const anticipate = pulse(0.128, 0.073);
    const land = pulse(0.697, 0.062);
    const bounce = pulse(0.804, 0.057);
    const maxJump =
      [0.317, 0.277, 0.211, 0.292, 0.386, 0.317][spec.extra]! - (spec.shape === 1 ? 0.069 : 0);
    return {
      jump: air * maxJump,
      turn: -0.202 * anticipate + 0.472 * air - 0.16 * land,
      nod: 0.117 * anticipate - 0.16 * air + 0.125 * land,
      kick: air,
      tilt: -0.057 * anticipate - 0.227 * air + 0.138 * land - 0.074 * bounce,
      stretch:
        1 -
        0.158 * anticipate +
        0.073 * pulse(0.219, 0.048) -
        0.146 * land +
        0.041 * bounce -
        0.016 * pulse(0.897, 0.049),
      wind: 0.244 * anticipate - 0.391 * pulse(0.288, 0.101) + 0.354 * land - 0.195 * bounce,
      blink: 1 - 0.97 * pulse(0.127, 0.049) - 0.944 * pulse(0.7, 0.041),
      gx: 0.754 * air,
      gy: -0.69 * air,
    };
  };

  return { render, pose };
}
