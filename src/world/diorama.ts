/**
 * Sculpted Paleocene mini-world geological plinth & lower cloud-mist veil.
 *
 * Wraps the closed `worldSdf(x, z) = 0` island contour with:
 *   1. A watertight, seam-welded, outward-normal-verified columnar-basalt escarpment + mossy forest rim brow
 *      descending to a heavy, organically rounded terraced volcanic bedrock keel closed smoothly along the
 *      island's medial spine (zero seams, zero open edges, zero hollow undersides).
 *   2. Depth-faded soft drifting Paleocene cloud-mist wisps veiling the lower keel at zoomed-out overview
 *      distances (zero hard mesh intersections, zero cost at close range / walk mode).
 */
import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, Mesh, NormalBlending, ShaderMaterial, Vector3, type IUniform,
} from 'three';
import { sampleIslandContour } from './world_bounds';
import { dioramaPlinthMaterial, WORLD } from './materials';
import { SKY, SKY_GLSL } from './sky';
import { WATER } from '../water/river';

function ss(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function hash(i: number, k: number): number {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Smoothly blended point on the island's 2-segment medial spine so the terraced underside never folds or jumps. */
function medialSpinePoint(x: number, z: number): { sx: number; sz: number; keelY: number } {
  const seg = (ax: number, az: number, bx: number, bz: number) => {
    const abx = bx - ax, abz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz)));
    const sx = ax + abx * t, sz = az + abz * t;
    return { sx, sz, d: Math.hypot(x - sx, z - sz), t };
  };
  const a = seg(0, -6, -16, 36);
  const b = seg(-16, 36, -126, 66);
  const ya = -26 - 7 * a.t;
  const yb = -33 + 10 * b.t;
  // Smooth logistic blend over ~10 m across the bisector (eliminates any crease/jump at the NW concave cove!)
  const wA = 1 / (1 + Math.exp((a.d - b.d) / 9.0));
  const wB = 1 - wA;
  return { sx: a.sx * wA + b.sx * wB, sz: a.sz * wA + b.sz * wB, keelY: ya * wA + yb * wB };
}

/** Watertight, seam-welded sculpted columnar-basalt cliff perimeter + rounded terraced volcanic bedrock underside. */
export function makeDioramaPlinth(heightAt: (x: number, z: number) => number): Mesh {
  const { pts, totalLen } = sampleIslandContour(1.45);
  const N = pts.length;

  // Profile rows:
  //   0..2  : mossy forest rim shoulder (tucked 2.6 m inside the terrain clip line -> watertight seam)
  //   3..15 : steep stratified columnar-basalt escarpment (yTop -> yShelf ~ -11.5 m)
  //   16..24: broad, rounded, terraced volcanic bedrock keel closing cleanly onto the medial spine
  const SHOULDER: [number, number][] = [
    [-2.6, -0.32],
    [-1.0, 0.06],
    [0.22, -0.22],
  ];
  const WALL_ROWS = 13;
  const KEEL_ROWS = 9;
  const ROWS = SHOULDER.length + WALL_ROWS + KEEL_ROWS;

  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];

  const colPeriod = Math.max(64, Math.round(totalLen / 2.2));

  for (let i = 0; i <= N; i++) {
    const idxP = i % N;
    const c = pts[idxP];
    // Strictly periodic loop angle (exact wrap at i === N so zero cliff/keel seam!)
    const th = (idxP / N) * Math.PI * 2;
    const cq = (idxP / N) * colPeriod + 0.16 * Math.sin(th * 9);
    const ck = ((Math.floor(cq) % colPeriod) + colPeriod) % colPeriod;
    const cf = cq - Math.floor(cq);
    const joint = ss(0.0, 0.17, Math.min(cf, 1 - cf));
    const colBulge = (0.32 + hash(ck, 3.3) * 0.72) * (0.30 + 0.70 * (1 - (2 * cf - 1) ** 2));
    const bandH = 2.4 + hash(ck >> 1, 5.1) * 0.95;
    const bandPh = hash(ck, 7.7) * 0.42 + Math.sin(th * 6) * 0.22;
    const colId = (ck % 37) / 37;

    const yIn = heightAt(c.x - c.nx * 2.6, c.z - c.nz * 2.6);
    const yMid = heightAt(c.x - c.nx * 1.0, c.z - c.nz * 1.0);
    const yTop = heightAt(c.x, c.z);
    const spine = medialSpinePoint(c.x, c.z);
    const sUv = (i / N) * totalLen * 0.12;
    // Detect concave coves along the contour (outward normals converge -> attenuate outward batter to prevent pinching)
    const cPrev = pts[(idxP + N - 1) % N], cNext = pts[(idxP + 1) % N];
    const tx = cNext.x - cPrev.x, tz = cNext.z - cPrev.z;
    const dnx = cNext.nx - cPrev.nx, dnz = cNext.nz - cPrev.nz;
    const curv = (dnx * tx + dnz * tz) / Math.max(1e-4, tx * tx + tz * tz);
    const outScale = curv < 0 ? Math.max(0.28, 1.0 + curv * 18.0) : 1.0;

    const push = (px: number, py: number, pz: number, ao: number, moss: number, depthBelowRim: number) => {
      pos.push(px, py, pz);
      col.push(ao, moss, colId);
      uv.push(sUv, depthBelowRim);
    };

    // 1. Mossy forest rim brow (seamless overlap over the clipped terrain edge)
    const rimBump = (hash(ck, 9.1) - 0.5) * 0.34 * (0.4 + 0.6 * joint);
    for (let r = 0; r < SHOULDER.length; r++) {
      const [d0, dy0] = SHOULDER[r];
      const baseY = r === 0 ? yIn : r === 1 ? yMid : yTop;
      const out = r < 2 ? d0 : (d0 + colBulge * 0.58 * joint) * outScale;
      const y = baseY + dy0 + (r === 0 ? 0 : rimBump * (r === 1 ? 0.35 : 0.85));
      push(c.x + c.nx * out, y, c.z + c.nz * out, r === 0 ? 0.96 : 0.86, r < 2 ? 1.0 : 0.70, Math.max(0, yTop - y));
    }

    // 2. Stratified columnar-basalt cliff wall down to yShelf (-11.5 m, safely below plunge pool bed -8.9 m)
    const yStart = yTop - 0.36;
    const yShelf = -11.6 - 1.2 * Math.sin(th * 5 + 0.8) - 0.6 * Math.cos(th * 11);
    for (let j = 1; j <= WALL_ROWS; j++) {
      const u = j / WALL_ROWS;
      const y = yStart + (yShelf - yStart) * u;
      const ph = (yStart - y) / bandH + bandPh;
      const f = ph - Math.floor(ph);
      const strataOut = 0.82 * (1 - f) * ss(0.0, 0.11, f);
      const batter = 1.55 * Math.sin(u * Math.PI * 0.72) + 0.35 * u;
      const crag = 0.38 * Math.sin(y * 0.55 + th * 13) + 0.24 * Math.cos(th * 23 - y * 0.82);
      const d = (0.35 + batter + colBulge * joint + strataOut + crag) * outScale;
      const isLedge = f < 0.15 && u < 0.72 ? 1 - u * 0.85 : 0;
      const ao = (0.50 + 0.50 * joint) * (1 - 0.38 * ss(0.68, 1.0, f)) * (1 - 0.20 * u);
      push(c.x + c.nx * d, y, c.z + c.nz * d, ao, isLedge * 0.85, Math.max(0, yTop - y));
    }

    // 3. Closed, heavy, rounded terraced volcanic bedrock keel (never a sharp paper-boat V-point!)
    const shelfOut = (0.35 + 1.55 * Math.sin(Math.PI * 0.72) + 0.35 + colBulge * joint * 0.85) * outScale;
    const shelfX = c.x + c.nx * shelfOut;
    const shelfZ = c.z + c.nz * shelfOut;
    for (let j = 1; j <= KEEL_ROWS; j++) {
      const u = j / KEEL_ROWS;
      // Broad rounded rock-bowl profile: horizontal shrinks steadily, vertical rounds smoothly at the bottom
      const horizShrink = Math.pow(u, 1.38);
      const terrace = Math.sin(u * Math.PI * 4.0) * 0.032 * (1 - u);
      const k = Math.min(1, Math.max(0, horizShrink + terrace));
      const vertDrop = Math.sin(u * Math.PI * 0.5); // flat tangent at bottom -> heavy sculptural stone base
      const cragR = (1 - u) * (0.85 * Math.sin(th * 11 + j * 1.9) + 0.45 * colBulge * joint);
      const px = shelfX + (spine.sx - shelfX) * k + c.nx * cragR;
      const pz = shelfZ + (spine.sz - shelfZ) * k + c.nz * cragR;
      const py = yShelf + (spine.keelY - yShelf) * vertDrop
        + (1 - u) * 0.95 * Math.sin(th * 9 + j * 2.1);
      const ao = Math.max(0.24, (0.52 - 0.24 * u) * (0.72 + 0.28 * joint));
      push(px, py, pz, ao, 0, Math.max(0, yTop - py));
    }
  }

  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < ROWS - 1; j++) {
      const a = i * ROWS + j;
      const b = (i + 1) * ROWS + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // Verify outward normals on the cliff face; flip winding if inward
  {
    const nrm = geo.getAttribute('normal');
    let dot = 0;
    for (let i = 0; i < N; i += 4) {
      const vi = i * ROWS + SHOULDER.length + 4;
      dot += nrm.getX(vi) * pts[i].nx + nrm.getZ(vi) * pts[i].nz;
    }
    if (dot < 0) {
      for (let k = 0; k < idx.length; k += 3) {
        const tmp = idx[k];
        idx[k] = idx[k + 1];
        idx[k + 1] = tmp;
      }
      geo.setIndex(idx);
      geo.computeVertexNormals();
    }
    // Weld normals across the closed loop seam (i = 0 and i = N) so zero vertical shading seam ever shows
    for (let j = 0; j < ROWS; j++) {
      const i0 = j;
      const i1 = N * ROWS + j;
      const nx = nrm.getX(i0) + nrm.getX(i1);
      const ny = nrm.getY(i0) + nrm.getY(i1);
      const nz = nrm.getZ(i0) + nrm.getZ(i1);
      const l = Math.hypot(nx, ny, nz) || 1;
      nrm.setXYZ(i0, nx / l, ny / l, nz / l);
      nrm.setXYZ(i1, nx / l, ny / l, nz / l);
    }
    nrm.needsUpdate = true;
  }

  const mesh = new Mesh(geo, dioramaPlinthMaterial());
  mesh.name = 'DioramaPlinth';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface IslandMist {
  mesh: Mesh;
  uOverview: IUniform<number>;
}

/**
 * Depth-faded soft Paleocene cloud-mist veil drifting around & beneath the lower basalt keel at zoomed-out
 * overview distances. Soft-particle depth fade against sceneDepth prevents any hard billboard-rock intersections.
 */
export function makeIslandMist(): IslandMist {
  const { pts } = sampleIslandContour(18.0);
  const count = pts.length;
  const base = new BufferGeometry();
  base.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  base.setIndex([0, 1, 2, 0, 2, 3]);
  const geo = new InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;

  const centers = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const c = pts[i];
    // Tuck subtle drifting wisps well underneath the floating bedrock keel so cliff walls stay razor-crisp
    const out = 16.0 + hash(i, 11.3) * 20.0;
    centers[i * 3] = c.x + c.nx * out;
    centers[i * 3 + 1] = -36.0 + hash(i, 13.7) * 6.0;
    centers[i * 3 + 2] = c.z + c.nz * out;
    seeds[i * 3] = hash(i, 17.1) * 20.0;
    seeds[i * 3 + 1] = 22.0 + hash(i, 19.3) * 14.0;
    seeds[i * 3 + 2] = 0.45 + hash(i, 23.9) * 0.45;
  }
  geo.setAttribute('aCenter', new InstancedBufferAttribute(centers, 3));
  geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 3));
  geo.instanceCount = count;

  const uOverview: IUniform<number> = { value: 0 };
  const mat = new ShaderMaterial({
    uniforms: {
      ...SKY,
      uTime: WORLD.uTime,
      uSunAmt: WORLD.uSunAmt,
      uOverview,
      uSceneDepth: WATER.uSceneDepth,
      uRes: WATER.uRes,
      uInvProj: WATER.uInvProj,
    },
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aCenter, aSeed;
      uniform float uTime;
      varying vec2 vQ;
      varying float vSeed, vDens;
      varying vec3 vW;
      void main(){
        vQ = position.xy;
        vSeed = aSeed.x;
        vDens = aSeed.z;
        vec3 c = aCenter;
        float t = uTime * 0.10 + aSeed.x;
        c.x += sin(t * 0.7) * 3.0;
        c.z += cos(t * 0.55) * 3.0;
        c.y += sin(t * 0.45 + 1.2) * 1.0;
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float sz = aSeed.y;
        vec3 wp = c + right * position.x * sz * 1.45 + up * position.y * sz * 0.34;
        vW = wp;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      uniform float uTime, uSunAmt, uOverview;
      uniform sampler2D uSceneDepth;
      uniform vec2 uRes;
      uniform mat4 uInvProj;
      varying vec2 vQ;
      varying float vSeed, vDens;
      varying vec3 vW;
      float linZ(float d){
        vec4 p = uInvProj * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0);
        return -p.z / p.w;
      }
      void main(){
        if (uOverview < 0.01) discard;
        float r = length(vQ);
        if (r > 1.0) discard;
        // Soft-particle depth fade so mist cradles the basalt cliffs smoothly with ZERO hard intersection rings!
        vec2 suv = gl_FragCoord.xy / uRes;
        float dScene = texture2D(uSceneDepth, suv).r;
        float soft = 1.0;
        if (dScene < 0.9999) {
          float zScene = linZ(dScene);
          float zFrag = linZ(gl_FragCoord.z);
          soft = smoothstep(0.0, 16.0, zScene - zFrag);
        }
        float n = sw_fbm(vQ * 1.9 + vec2(vSeed, -uTime * 0.022));
        float radial = pow(max(0.0, 1.0 - r), 2.1);
        float wisp = radial * (0.45 + 0.55 * smoothstep(0.22, 0.78, n));
        float camFade = smoothstep(22.0, 56.0, length(cameraPosition - vW));
        float a = wisp * vDens * 0.08 * uOverview * camFade * soft;
        if (a < 0.003) discard;
        vec3 vd = normalize(vW - cameraPosition);
        float sd = max(dot(vd, uSunDir), 0.0);
        vec3 col = mix(vec3(0.24, 0.29, 0.28), vec3(0.45, 0.49, 0.46), smoothstep(-0.6, 0.7, vQ.y));
        col += vec3(0.30, 0.24, 0.13) * pow(sd, 3.0) * uBreak * 0.50;
        col *= 0.74 + 0.26 * uSunAmt;
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const mesh = new Mesh(geo, mat);
  mesh.name = 'IslandMist';
  mesh.frustumCulled = false;
  mesh.renderOrder = 14;
  return { mesh, uOverview };
}

/**
 * Fast 2D canopy-top heightmap built from the actual placed conifer crowns, hero cypress and tree ferns,
 * used by the orbit camera to smoothly glide above the forest canopy when zooming out.
 */
export class CanopyGrid {
  private readonly x0 = -176;
  private readonly z0 = -48;
  private readonly x1 = 48;
  private readonly z1 = 104;
  private readonly nx = 96;
  private readonly nz = 64;
  private readonly data: Float32Array;
  /** World-space 256x192 canopy shade & macro height-differential AO texture over [x0..x1, z0..z1] */
  readonly shadeTex: DataTexture;

  constructor(trees: { x: number; z: number; r: number; topY: number }[], heightAt: (x: number, z: number) => number) {
    const raw = new Float32Array(this.nx * this.nz);
    const dx = (this.x1 - this.x0) / (this.nx - 1);
    const dz = (this.z1 - this.z0) / (this.nz - 1);
    for (let j = 0; j < this.nz; j++) {
      const z = this.z0 + j * dz;
      for (let i = 0; i < this.nx; i++) {
        raw[j * this.nx + i] = heightAt(this.x0 + i * dx, z);
      }
    }
    for (const tr of trees) {
      const i0 = Math.max(0, Math.floor((tr.x - tr.r - this.x0) / dx));
      const i1 = Math.min(this.nx - 1, Math.ceil((tr.x + tr.r - this.x0) / dx));
      const j0 = Math.max(0, Math.floor((tr.z - tr.r - this.z0) / dz));
      const j1 = Math.min(this.nz - 1, Math.ceil((tr.z + tr.r - this.z0) / dz));
      for (let j = j0; j <= j1; j++) {
        const z = this.z0 + j * dz;
        for (let i = i0; i <= i1; i++) {
          const x = this.x0 + i * dx;
          const d = Math.hypot(x - tr.x, z - tr.z);
          if (d < tr.r) {
            const idx = j * this.nx + i;
            if (tr.topY > raw[idx]) raw[idx] = tr.topY;
          }
        }
      }
    }
    // Single light separable smoothing pass keeps open river corridor low while gliding cleanly over forested ridges
    const tmp = new Float32Array(raw.length);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      let s = 0, w = 0;
      for (let k = -1; k <= 1; k++) {
        const ii = Math.max(0, Math.min(this.nx - 1, i + k));
        const wk = 2 - Math.abs(k);
        s += raw[j * this.nx + ii] * wk; w += wk;
      }
      tmp[j * this.nx + i] = s / w;
    }
    const out = new Float32Array(raw.length);
    for (let j = 0; j < this.nz; j++) for (let i = 0; i < this.nx; i++) {
      let s = 0, w = 0;
      for (let k = -1; k <= 1; k++) {
        const jj = Math.max(0, Math.min(this.nz - 1, j + k));
        const wk = 2 - Math.abs(k);
        s += tmp[jj * this.nx + i] * wk; w += wk;
      }
      out[j * this.nx + i] = Math.max(raw[j * this.nx + i] * 0.90, s / w);
    }
    this.data = out;

    // Bake soft directional ground canopy shade (R) & macro canopy elevation (G) across the entire island!
    const SW = 256, SH = 192;
    const shade = new Float32Array(SW * SH);
    const crownH = new Float32Array(SW * SH);
    const sdx = (this.x1 - this.x0) / (SW - 1);
    const sdz = (this.z1 - this.z0) / (SH - 1);
    // Offset ground shadow slightly away from default oblique sunDir (0.58, 0.48, -0.66)
    const shOffX = -0.45, shOffZ = 0.52;
    for (const tr of trees) {
      if (tr.r < 2.1) continue; // skip small tree-ferns so canopy shade belongs strictly to overstory crowns
      const gy = heightAt(tr.x, tr.z);
      const hRel = Math.max(2, tr.topY - gy);
      // Soft ground shadow disc centered slightly down-sun of the trunk
      const sx = tr.x + shOffX * hRel * 0.36;
      const sz = tr.z + shOffZ * hRel * 0.36;
      const sr = tr.r * 1.18;
      const i0 = Math.max(0, Math.floor((sx - sr - this.x0) / sdx));
      const i1 = Math.min(SW - 1, Math.ceil((sx + sr - this.x0) / sdx));
      const j0 = Math.max(0, Math.floor((sz - sr - this.z0) / sdz));
      const j1 = Math.min(SH - 1, Math.ceil((sz + sr - this.z0) / sdz));
      for (let j = j0; j <= j1; j++) {
        const z = this.z0 + j * sdz;
        for (let i = i0; i <= i1; i++) {
          const x = this.x0 + i * sdx;
          const d = Math.hypot(x - sx, z - sz) / sr;
          if (d < 1) {
            const k = (1 - d * d) * (1 - d * d) * 0.72;
            const idx = j * SW + i;
            shade[idx] = Math.min(1, shade[idx] + k * (1 - shade[idx] * 0.65));
          }
        }
      }
      // Crown-top envelope (for inter-tree macro AO)
      const cr = tr.r * 1.12;
      const ci0 = Math.max(0, Math.floor((tr.x - cr - this.x0) / sdx));
      const ci1 = Math.min(SW - 1, Math.ceil((tr.x + cr - this.x0) / sdx));
      const cj0 = Math.max(0, Math.floor((tr.z - cr - this.z0) / sdz));
      const cj1 = Math.min(SH - 1, Math.ceil((tr.z + cr - this.z0) / sdz));
      for (let j = cj0; j <= cj1; j++) {
        const z = this.z0 + j * sdz;
        for (let i = ci0; i <= ci1; i++) {
          const x = this.x0 + i * sdx;
          const d = Math.hypot(x - tr.x, z - tr.z) / cr;
          if (d < 1) {
            const top = tr.topY - d * d * 2.5;
            const idx = j * SW + i;
            if (top > crownH[idx]) crownH[idx] = top;
          }
        }
      }
    }
    const bytes = new Uint8Array(SW * SH * 4);
    for (let k = 0; k < SW * SH; k++) {
      bytes[k * 4] = Math.round(Math.min(1, shade[k]) * 255);
      // Encode world topY [-10..42 m] -> [0..255]
      bytes[k * 4 + 1] = Math.round(Math.max(0, Math.min(1, (crownH[k] + 10) / 52)) * 255);
      bytes[k * 4 + 2] = 0;
      bytes[k * 4 + 3] = 255;
    }
    const tex = new DataTexture(bytes, SW, SH);
    tex.magFilter = LinearFilter;
    tex.minFilter = LinearFilter;
    tex.wrapS = ClampToEdgeWrapping;
    tex.wrapT = ClampToEdgeWrapping;
    tex.needsUpdate = true;
    this.shadeTex = tex;
  }

  sample(x: number, z: number): number {
    const fx = ((x - this.x0) / (this.x1 - this.x0)) * (this.nx - 1);
    const fz = ((z - this.z0) / (this.z1 - this.z0)) * (this.nz - 1);
    const ix = Math.max(0, Math.min(this.nx - 2, Math.floor(fx)));
    const iz = Math.max(0, Math.min(this.nz - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - ix));
    const tz = Math.max(0, Math.min(1, fz - iz));
    const i00 = iz * this.nx + ix;
    const a = this.data[i00] * (1 - tx) + this.data[i00 + 1] * tx;
    const b = this.data[i00 + this.nx] * (1 - tx) + this.data[i00 + this.nx + 1] * tx;
    return a * (1 - tz) + b * tz;
  }
}

export const _tmpV3 = new Vector3();
