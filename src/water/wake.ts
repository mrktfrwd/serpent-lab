/**
 * 256x256 GPU Shallow-Water River Ripple & Wake Simulation (WebGL2 Ping-Pong FBO, ~0.15 ms)
 * Covers a high-resolution 44 m x 44 m sliding window (0.17 m/texel) centered on the river gorge
 * so swimming Titanoboa coils, striking splashes, and bank emergences propagate crisp V-wakes & foam.
 */
import {
  ClampToEdgeWrapping, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry,
  Scene, ShaderMaterial, Vector2, Vector4, WebGLRenderer, WebGLRenderTarget,
} from 'three';

const N = 256;
export const WAKE_EXTENT = 44;
const TEXEL_M = WAKE_EXTENT / N;
const MAX_STAMPS = 16;

const VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPrev;
uniform vec2 uShift;
uniform vec4 uBox;
uniform vec4 uStamps[${MAX_STAMPS}];
uniform float uPx;

vec4 sampleSafe(vec2 uv) {
  if (uv.x < 0.015 || uv.x > 0.985 || uv.y < 0.015 || uv.y > 0.985) return vec4(0.0);
  return texture2D(uPrev, uv);
}

void main() {
  // Subtle downstream drift advection along +Z so river wakes sweep naturally with the current!
  vec2 uv0 = vUv + uShift - vec2(0.0, uPx * 0.22);
  vec4 c = sampleSafe(uv0);
  float hN = sampleSafe(uv0 + vec2(0.0, uPx)).r;
  float hS = sampleSafe(uv0 - vec2(0.0, uPx)).r;
  float hE = sampleSafe(uv0 + vec2(uPx, 0.0)).r;
  float hW = sampleSafe(uv0 - vec2(uPx, 0.0)).r;

  float avg = (hN + hS + hE + hW) * 0.25;
  float hNext = (avg * 2.0 - c.g) * 0.966;
  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float sponge = smoothstep(0.015, 0.09, edge);
  hNext *= sponge;

  float foam = c.b * 0.982 * sponge;
  foam = max(foam, smoothstep(0.12, 0.55, abs(hNext)) * 0.42);

  vec2 worldXZ = uBox.xy + (vUv - 0.5) * uBox.z;
  for (int i = 0; i < ${MAX_STAMPS}; i++) {
    vec4 s = uStamps[i];
    if (s.z <= 0.001) continue;
    vec2 dv = worldXZ - s.xy;
    float d2 = dot(dv, dv) / (s.z * s.z);
    if (d2 < 1.0) {
      float k = (1.0 - d2); k *= k;
      hNext -= s.w * k * 0.30;
      float spk = fract(sin(dot(floor(worldXZ * 3.8), vec2(12.9898, 78.233))) * 43758.5453);
      float ringK = smoothstep(0.15, 0.78, d2) * k * 4.0;
      foam = max(foam, min(1.0, abs(s.w) * 0.65) * ringK * (0.25 + 0.75 * spk) * 0.48);
    }
  }
  gl_FragColor = vec4(clamp(hNext, -1.4, 1.4), c.r, clamp(foam, 0.0, 1.0), 1.0);
}
`;

export class WaterWake {
  private rt: [WebGLRenderTarget, WebGLRenderTarget];
  private cur = 0;
  private scene = new Scene();
  private cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: ShaderMaterial;
  private cx = 0;
  private cz = 0;
  private initialized = false;
  private stamps: Vector4[] = Array.from({ length: MAX_STAMPS }, () => new Vector4());
  private stampCount = 0;
  private acc = 0;
  private recent = Array.from({ length: 32 }, () => ({ x: 0, z: 0, rad: 0, age: 99 }));
  private recentI = 0;
  readonly box = new Vector4(0, 0, WAKE_EXTENT, 1);

  constructor() {
    const mk = () => new WebGLRenderTarget(N, N, {
      type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, depthBuffer: false, stencilBuffer: false,
    });
    this.rt = [mk(), mk()];
    this.mat = new ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, depthTest: false, depthWrite: false,
      uniforms: {
        uPrev: { value: this.rt[0].texture }, uShift: { value: new Vector2() },
        uBox: { value: this.box }, uStamps: { value: this.stamps }, uPx: { value: 1 / N },
      },
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  get texture() { return this.rt[this.cur].texture; }

  stamp(x: number, z: number, radius: number, strength: number) {
    if (this.stampCount >= MAX_STAMPS) return;
    if (Math.abs(x - this.cx) > WAKE_EXTENT * 0.48 || Math.abs(z - this.cz) > WAKE_EXTENT * 0.48) return;
    let crowd = 0;
    for (const r of this.recent) {
      if (r.age > 0.30) continue;
      const d = Math.hypot(r.x - x, r.z - z);
      if (d < Math.max(radius, r.rad)) crowd += 1 - r.age / 0.30;
    }
    const s = strength / (1 + crowd * 2.0);
    if (Math.abs(s) < 0.015) return;
    const slot = this.recent[this.recentI];
    slot.x = x; slot.z = z; slot.rad = radius; slot.age = 0;
    this.recentI = (this.recentI + 1) % this.recent.length;
    this.stamps[this.stampCount++].set(x, z, Math.max(0.32, radius), s);
  }

  update(gl: WebGLRenderer, dt: number, centerX: number, centerZ: number) {
    for (const r of this.recent) r.age += dt;
    const nx = Math.round(centerX / TEXEL_M) * TEXEL_M;
    const nz = Math.round(centerZ / TEXEL_M) * TEXEL_M;
    if (!this.initialized) {
      this.cx = nx; this.cz = nz; this.initialized = true;
      const prevT = gl.getRenderTarget();
      for (const t of this.rt) { gl.setRenderTarget(t); gl.setClearColor(0x000000, 0); gl.clear(true, false, false); }
      gl.setRenderTarget(prevT);
    }
    this.acc += Math.min(dt, 0.05);
    const STEP = 1 / 36;
    if (this.acc < STEP && this.stampCount === 0) {
      this.box.set(this.cx, this.cz, WAKE_EXTENT, 1);
      return;
    }
    const runs = Math.min(2, Math.max(1, Math.floor(this.acc / STEP)));
    this.acc = Math.max(0, this.acc - runs * STEP);
    const prevTarget = gl.getRenderTarget();
    for (let r = 0; r < runs; r++) {
      const dx = r === 0 ? (nx - this.cx) / WAKE_EXTENT : 0;
      const dz = r === 0 ? (nz - this.cz) / WAKE_EXTENT : 0;
      if (r === 0) { this.cx = nx; this.cz = nz; }
      this.box.set(this.cx, this.cz, WAKE_EXTENT, 1);
      const active = r === 0 ? this.stampCount : 0;
      for (let i = active; i < MAX_STAMPS; i++) this.stamps[i].set(0, 0, 0, 0);
      const src = this.rt[this.cur], dst = this.rt[1 - this.cur];
      this.mat.uniforms.uPrev.value = src.texture;
      this.mat.uniforms.uShift.value.set(dx, dz);
      gl.setRenderTarget(dst);
      gl.render(this.scene, this.cam);
      this.cur = 1 - this.cur;
    }
    gl.setRenderTarget(prevTarget);
    this.stampCount = 0;
  }

  reset(gl: WebGLRenderer) {
    this.initialized = false;
    this.stampCount = 0;
    for (const r of this.recent) r.age = 99;
    const prevT = gl.getRenderTarget();
    for (const t of this.rt) { gl.setRenderTarget(t); gl.setClearColor(0x000000, 0); gl.clear(true, false, false); }
    gl.setRenderTarget(prevT);
  }
}
