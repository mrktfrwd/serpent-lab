/**
 * SERPENT LAB — Downstream ledge falls (look: docs/art/frames/waterfall/WATERFALL_BIBLE.md, W1-W4).
 *
 * The river is one body of water: the upper river shoals over a basalt sill and leaves the brink as a sheet that
 * starts on the river's own surface (same level, same flow direction, same tannin refraction) and falls ballistically
 * 5.5 m into a plunge pool that IS the river surface at the lower level (river.ts draws both levels from one plane,
 * falls_field.ts says which is where); the pool runs out into the lower river round the bend.
 *
 *  - Face: one mesh along the pool's horseshoe wall, columnar basalt with strata ledges (moss on the tops), a shallow
 *    undercut behind the main tongue, joints / cavities in vertex colour. The coarse terrain step under it is hidden
 *    (materials.ts sl_fallsCliffBand) but stays in the BVH, so the walls are solid.
 *  - Lip: faceted basalt blocks on the dry parts of the sill split the flow into one deep tongue and two thin ribbons.
 *  - Sheet: per column the launch speed follows the water depth over the sill; the texture is advected in flight time
 *    (age = t_now - t_flight), so streaks stretch as the water accelerates. Glassy tea-amber refraction at the top,
 *    aerated white threads and torn lobes lower down.
 *  - Mist puffs and spray droplets rise from the impact line and drift downstream.
 */
import {
  BufferAttribute, BufferGeometry, DoubleSide, Group, IcosahedronGeometry, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, NormalBlending, Points, ShaderMaterial, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BRINK_D, FALLS, FALLS_H, POOL_A, POOL_R, POOL_W, fallsWorld, lipRockY,
} from '../water/falls_field';
import { WATER } from '../water/river';
import { fallsRockMaterial } from './materials';
import { SKY, SKY_GLSL } from './sky';

function ss(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function hash(i: number, k: number): number {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
const G = 9.81;
/** end of the face mesh along each side wall (a little past the hidden terrain band, tucked into the slope) */
const SIDE_END = POOL_A - 1.2;

/** point on the pool wall + outward normal (into the upper ground), by arc length s from the right-side end */
export function wallAt(s: number): { a: number; c: number; na: number; nc: number } {
  const W = POOL_W, R = POOL_R;
  const L1 = SIDE_END - R, L2 = Math.PI * R * 0.5, L3 = 2 * (W - R);
  if (s < L1) return { a: SIDE_END - s, c: -W, na: 0, nc: -1 };
  s -= L1;
  if (s < L2) { const f = -Math.PI / 2 - s / R; return { a: R + Math.cos(f) * R, c: -W + R + Math.sin(f) * R, na: Math.cos(f), nc: Math.sin(f) }; }
  s -= L2;
  if (s < L3) return { a: 0, c: -W + R + s, na: -1, nc: 0 };
  s -= L3;
  if (s < L2) { const f = Math.PI - s / R; return { a: R + Math.cos(f) * R, c: W - R + Math.sin(f) * R, na: Math.cos(f), nc: Math.sin(f) }; }
  s -= L2;
  return { a: R + Math.min(s, L1), c: W, na: 0, nc: 1 };
}
export const WALL_LEN = 2 * (SIDE_END - POOL_R) + Math.PI * POOL_R + 2 * (POOL_W - POOL_R);
/** arc length of the lip centre (c = 0) */
const S_LIP0 = (SIDE_END - POOL_R) + Math.PI * POOL_R * 0.5 + (POOL_W - POOL_R);

function wallPoint(s: number, d: number) {
  const w = wallAt(s);
  return { ...fallsWorld(w.a + w.na * d, w.c + w.nc * d), a: w.a + w.na * d, c: w.c + w.nc * d, w };
}

/** Columnar basalt face along the horseshoe wall + faceted lip blocks. */
export function makeFallsLandform(heightAt: (x: number, z: number) => number) {
  const ds = 0.12;
  const cols = Math.ceil(WALL_LEN / ds);
  // profile: shoulder rows (rounded brink onto the upper ground), face rows, buried foot rows
  const shoulder: [number, number][] = [[1.80, -0.05], [1.62, -0.05], [1.47, -0.10], [1.36, -0.19], [1.29, -0.31]];
  const FACE = 52;
  const pos: number[] = [], col: number[] = [], uv: number[] = [];
  for (let i = 0; i <= cols; i++) {
    const s = (i / cols) * WALL_LEN;
    const top = wallPoint(s, 1.8), foot = wallPoint(s, -0.45);
    const yU = heightAt(top.x, top.z), yL = heightAt(foot.x, foot.z);
    const w = wallAt(s);
    const lipC = w.na < -0.5 ? Math.abs(w.c) : 99;        // on the lip segment: distance from the tongue
    // columns: ~0.7-1.0 m wide, each protruding by its own amount, joints recessed
    const cq = s / 0.82 + 0.25 * Math.sin(s * 0.37);
    const ck = Math.floor(cq), cf = cq - ck;
    const colOut = 0.05 + hash(ck, 3.3) * 0.16;
    const joint = ss(0.0, 0.13, Math.min(cf, 1 - cf));
    const colBulge = colOut * (0.35 + 0.65 * (1 - (2 * cf - 1) ** 2));
    const bandH = 1.0 + hash(ck >> 2, 5.1) * 0.35;
    const bandPh = hash(ck >> 1, 7.7) * 0.35 + Math.sin(s * 0.21) * 0.15;
    const push = (d: number, y: number, cav: number, ledge: number) => {
      const p = wallPoint(s, d);
      pos.push(p.x, y, p.z); col.push(cav, ledge, (ck % 37) / 37); uv.push(s, y);
    };
    // dry rock on the brink: column tops stand at their own heights and the edge wanders in plan (a smooth rounded
    // shoulder along the whole lip read as a ruled kerb in the I1 brink view); the wet chute / ribbons keep the curve
    const dry = w.na < -0.5 ? ss(0.0, 0.08, lipRockY(w.c)) : 1;
    const colTop = ((hash(ck, 9.1) - 0.5) * 0.20 + (hash(ck, 9.7) > 0.8 ? 0.10 : 0)) * dry * (1 - 0.5 * (1 - joint));
    const edgeIn = (hash(ck, 8.3) - 0.5) * 0.16 * dry;
    for (const [d, dy] of shoulder) push(d + (d < 1.5 ? edgeIn : 0), yU + dy + colTop * ss(1.85, 1.45, d) + (d < 1.5 ? colTop * 0.6 : 0), 0.9, d > 1.4 ? 1 : 0.4);
    const y0 = yU - 0.31, y1 = yL + 0.05;
    for (let j = 1; j <= FACE; j++) {
      const u = j / FACE;
      const y = y0 + (y1 - y0) * u;
      let d = 1.22 - 0.92 * Math.pow(u, 1.15);
      // strata: each band's top steps out (a ledge), the face recedes down the band
      const ph = (yU - y) / bandH + bandPh;
      const f = ph - Math.floor(ph);
      const strat = -0.30 * (1 - f) * ss(0.0, 0.07, f) * ss(0.02, 0.5, u);
      d += strat - colBulge * joint + 0.045 * Math.sin(y * 3.1 + s * 1.7) + 0.03 * Math.sin(s * 5.3 - y * 4.4);
      // undercut behind the main tongue (spray-scoured), deepest low down
      d += 0.62 * Math.exp(-((lipC / 2.7) ** 2)) * ss(0.3, 0.85, u);
      d = Math.max(-0.08, Math.min(1.42, d));
      const cav = (0.55 + 0.45 * joint) * (1 - 0.42 * ss(0.72, 1.0, f));
      const ledge = f < 0.09 && u > 0.04 ? 1 : 0;
      push(d, y, cav, ledge);
    }
    push(-0.15, yL - 0.12, 0.7, 0);
    push(-0.45, yL - 0.42, 0.7, 0);
  }
  const rows = shoulder.length + FACE + 2;
  const idx: number[] = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows - 1; j++) {
    const a = i * rows + j, b = (i + 1) * rows + j;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const cliffGeo = new BufferGeometry();
  cliffGeo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  cliffGeo.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  cliffGeo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  cliffGeo.setIndex(idx);
  cliffGeo.computeVertexNormals();
  // the face must look into the pool: flip the winding if the normals came out facing the rock
  {
    const n = cliffGeo.getAttribute('normal');
    let dot = 0;
    for (let i = 0; i < n.count; i += 7) {
      const s = (Math.floor(i / rows) / cols) * WALL_LEN, w = wallAt(s);
      const nx = -(FALLS.fx * w.na + FALLS.lx * w.nc), nz = -(FALLS.fz * w.na + FALLS.lz * w.nc);
      dot += n.getX(i) * nx + n.getZ(i) * nz;
    }
    if (dot < 0) {
      for (let k = 0; k < idx.length; k += 3) { const t = idx[k]; idx[k] = idx[k + 1]; idx[k + 1] = t; }
      cliffGeo.setIndex(idx);
      cliffGeo.computeVertexNormals();
    }
  }

  // faceted basalt blocks on the dry parts of the lip and the sill above it
  const blocks: [number, number, number, number, number][] = [
    // a, c, radius, height scale, seed
    [-1.75, -2.55, 0.62, 0.78, 1], [-1.95, 2.95, 0.55, 0.7, 2], [-1.8, -5.15, 0.85, 0.9, 3], [-1.7, 5.05, 0.8, 0.85, 4],
    [-2.6, 6.0, 0.7, 0.7, 5], [-2.4, -6.1, 0.75, 0.8, 6], [-3.6, -4.55, 0.42, 0.55, 7], [-3.9, 4.35, 0.38, 0.5, 8],
    [-2.25, -1.95, 0.30, 0.45, 9], [-2.4, 2.45, 0.28, 0.42, 10], [-5.2, -3.1, 0.34, 0.5, 11],
  ];
  const parts: BufferGeometry[] = [];
  for (const [a, c, r, hk, seed] of blocks) {
    const g = new IcosahedronGeometry(1, 3);
    const pa = g.getAttribute('position');
    const planes: [number, number, number, number][] = [];
    for (let k = 0; k < 9; k++) {
      const th = hash(seed * 13 + k, 1.1) * Math.PI * 2, ph = Math.acos(hash(seed * 13 + k, 2.3) * 1.6 - 0.8);
      planes.push([Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th), 0.62 + hash(seed * 13 + k, 3.7) * 0.25]);
    }
    planes.push([0, 1, 0, 0.55 + hash(seed, 4.4) * 0.15]);          // a flat-ish top (cleavage)
    for (let v = 0; v < pa.count; v++) {
      const p = new Vector3(pa.getX(v), pa.getY(v), pa.getZ(v));
      for (const [nx, ny, nz, o] of planes) {
        const dd = p.x * nx + p.y * ny + p.z * nz;
        if (dd > o) p.set(p.x - nx * (dd - o), p.y - ny * (dd - o), p.z - nz * (dd - o));
      }
      // low slabs half sunk in the sill (stood proud they read as a cairn on a wall top)
      pa.setXYZ(v, p.x * r * 1.15, (p.y < 0 ? p.y * 0.9 : p.y) * r * hk * 0.5, p.z * r * (0.85 + 0.3 * hash(seed, 5.5)));
    }
    g.rotateY(hash(seed, 6.6) * Math.PI);
    const w = fallsWorld(a, c);
    const gy = heightAt(w.x, w.z);
    g.translate(w.x, gy - r * hk * 0.06, w.z);
    const ng = g.toNonIndexed();
    ng.computeVertexNormals();
    const nn = ng.getAttribute('normal');
    const cc = new Float32Array(nn.count * 3);
    for (let v = 0; v < nn.count; v++) { cc[v * 3] = 0.85 + 0.15 * nn.getY(v); cc[v * 3 + 1] = nn.getY(v) > 0.72 ? 1 : 0; cc[v * 3 + 2] = (seed % 37) / 37; }
    ng.setAttribute('color', new BufferAttribute(cc, 3));
    ng.deleteAttribute('uv');
    parts.push(ng);
  }
  const rockGeo = mergeGeometries(parts, false)!;

  const mat = fallsRockMaterial();
  const cliff = new Mesh(cliffGeo, mat);
  cliff.name = 'FallsCliff';
  cliff.castShadow = true; cliff.receiveShadow = true;
  const rocks = new Mesh(rockGeo, mat);
  rocks.name = 'FallsRocks';
  rocks.castShadow = true; rocks.receiveShadow = true;
  const posOnly = (g: BufferGeometry) => {
    const n = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(n.attributes)) if (k !== 'position') n.deleteAttribute(k);
    return n;
  };
  return { cliff, rocks, colliders: [posOnly(cliffGeo), posOnly(rockGeo)] };
}

// ------------------------------------------------------------------------------------------------ the sheet
/** water depth over the lip at across-coordinate c */
export function lipDepth(c: number) { return Math.max(0, -lipRockY(c)); }
function launchSpeed(h: number) { return 0.9 + 3.0 * Math.sqrt(h); }

/** arc range of the sheet along the wall (the tongue and both ribbons, a little spare each side) */
const SHEET_S0 = S_LIP0 - 4.9, SHEET_S1 = S_LIP0 + 4.9;

function sheetGeometry(): BufferGeometry {
  const ds = 0.07;
  const cols = Math.ceil((SHEET_S1 - SHEET_S0) / ds);
  const PRE = 7, FALL = 40;
  const rows = PRE + FALL + 1;
  const pos: number[] = [], aT: number[] = [], aH: number[] = [], aS: number[] = [];
  for (let i = 0; i <= cols; i++) {
    const s = SHEET_S0 + (i / cols) * (SHEET_S1 - SHEET_S0);
    const w = wallAt(s);
    const h = lipDepth(w.c);
    const v0 = launchSpeed(h);
    const yb = -0.28 * h;                                     // brink drawdown (critical depth)
    // the brink line wanders a little in plan (only ever outward, clear of the rock shoulder): a ruled straight
    // brink read as a kerb from upstream (I1)
    const dJ = -0.075 * (1 + Math.sin(s * 2.3 + 0.4)) * (0.6 + 0.4 * Math.sin(s * 5.1 + 1.0));
    // approach on the sill: from 2.5 m back (fading in over the river surface) to the brink
    for (let j = 0; j < PRE; j++) {
      const u = j / (PRE - 1);
      const d = 2.5 + (BRINK_D + dJ - 2.5) * u;
      const p = wallPoint(s, d);
      const y = 0.028 * (1 - u) + (yb - 0.0) * Math.pow(ss(0, 1, u), 1.6);
      pos.push(p.x, y, p.z); aT.push(-(d - BRINK_D) / 1.5); aH.push(h); aS.push(s - S_LIP0);
    }
    // free fall to just under the pool surface
    const T = Math.sqrt(2 * (yb + FALLS_H + 0.2) / G);
    for (let j = 1; j <= FALL + 1; j++) {
      const u = j / (FALL + 1);
      const t = T * Math.pow(u, 0.9);
      const d = BRINK_D + dJ - v0 * t;
      const p = wallPoint(s, d);
      const y = yb - 0.5 * G * t * t;
      pos.push(p.x, y, p.z); aT.push(t); aH.push(h); aS.push(s - S_LIP0);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows - 1; j++) {
    const a = i * rows + j, b = (i + 1) * rows + j;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aT', new BufferAttribute(new Float32Array(aT), 1));
  g.setAttribute('aH', new BufferAttribute(new Float32Array(aH), 1));
  g.setAttribute('aS', new BufferAttribute(new Float32Array(aS), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const SHEET_VS = /* glsl */ `
attribute float aT, aH, aS;
uniform float uTime;
varying float vT, vH, vS;
varying vec3 vW, vN;
void main(){
  vT = aT; vH = aH; vS = aS;
  vec3 p = position;
  // the falling curtain sways a little (wind off the plunge), more the further it has fallen
  float ft = max(aT, 0.0);
  p.xz += vec2(sin(aS * 1.3 + uTime * 1.7), cos(aS * 0.9 - uTime * 1.3)) * 0.035 * ft * ft;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHEET_FS = /* glsl */ `
${SKY_GLSL}
uniform float uTime, uFlow, uSunAmt;
uniform vec3 uCamPos; uniform vec2 uRes;
uniform sampler2D uSceneColor;
varying float vT, vH, vS;
varying vec3 vW, vN;
void main(){
  float age = uTime * max(uFlow, 0.2) - vT;
  float thin = 1.0 - smoothstep(0.05, 0.36, vH);
  float ft = max(vT, 0.0);
  float fallK = clamp(ft / 1.05, 0.0, 1.0);                     // 0 at the brink -> 1 at the pool (~1.05 s flight)
  // ribbon edges across (the water runs out where the lip rock comes up), fraying wider as they fall
  float fray = sw_n2(vec2(vS * 7.0 + 11.3, age * 3.1));
  float edge = smoothstep(0.008, 0.07 + 0.10 * ft, vH - ft * 0.05 * fray - (sw_n2(vec2(vS * 5.0 + 2.0, vT * 2.0)) - 0.35) * 0.05);
  // fade in over the river surface on the sill (the plane and the sheet are the same water)
  float fadeIn = smoothstep(-0.80, -0.40, vT);
  // flow-advected structure, stretched along the fall as the water accelerates (W2): broad lobes, mid clumps that
  // roll down at the flight speed, and fine vertical threads (the "rope" texture of real white water)
  // the threads wander sideways as they fall (a ruled comb of parallel streaks is the CG tell)
  float sW = vS + (sw_n2(vec2(vS * 1.9 + 4.0, age * 1.3)) - 0.5) * 0.34 * smoothstep(0.0, 0.6, ft);
  float s1 = sw_n2(vec2(vS * 3.6, age * 2.4));
  float s2 = sw_n2(vec2(sW * 13.0 + 3.1, age * 1.7 + 1.3));
  float s3 = sw_n2(vec2(sW * 41.0 + 7.7, age * 1.1 + 4.1));
  float m = s1 * 0.5 + s2 * 0.33 + s3 * 0.17;
  float thr = sw_n2(vec2(sW * 27.0 + 1.9, age * 0.55));
  float thr2 = sw_n2(vec2(sW * 63.0 + 5.3, age * 0.95 + 2.2));
  float clump = sw_n2(vec2(sW * 5.5 + 1.7, age * 5.5)) * 0.6 + sw_n2(vec2(sW * 11.0 + 9.1, age * 8.0)) * 0.4;
  float chunk = smoothstep(0.40, 0.78, clump);
  // aeration: glassy over the brink, white within ~0.35 s of falling; thin ribbons go white at once; clumps first
  float aer = clamp(smoothstep(0.02, 0.40, ft + thin * 0.22) * (0.70 + 0.45 * chunk) + thin * 0.3 * step(0.0, vT), 0.0, 1.0);
  // the last metre into the pool is a white-out (entrained air + spray thrown back up the curtain)
  float baseK = 1.0 - smoothstep(${(0.15 - FALLS_H).toFixed(3)}, ${(1.3 - FALLS_H).toFixed(3)}, vW.y);
  aer = max(aer, baseK);
  // break-up: the lower curtain tears into threads and lobes (less in the white-out)
  float tear = smoothstep(0.30, 1.05, ft) * (0.6 + 0.4 * thin) * (1.0 - baseK * 0.7);
  float keep = smoothstep(tear * 0.66, tear * 0.66 + 0.16, m * 0.75 + thr * 0.25);
  float alpha = edge * fadeIn * mix(1.0, keep, tear);
  if (alpha < 0.02) discard;

  vec3 V = normalize(uCamPos - vW);
  vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  // glassy over the brink: the thread / clump relief only grows once the water is falling (the striped 'plank' seen
  // from upstream at the lip, views 02 / 11, was that relief catching the sky at a grazing angle)
  float relief = mix(0.06, 0.38, smoothstep(0.02, 0.32, ft));
  N = normalize(N + vec3(s2 - 0.5 + (thr - 0.5) * 0.6, 0.0, s3 - 0.5) * relief);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float F = 0.03 + 0.97 * pow(1.0 - ndv, 5.0);
  // glassy: the rock seen through a tea-amber film (tannin absorption over the film), sky in the Fresnel
  vec2 suv = clamp(gl_FragCoord.xy / uRes + N.xz * 0.018, 0.002, 0.998);
  vec3 bg = texture2D(uSceneColor, suv).rgb;
  float film = vH * (1.0 + ft * 2.0);
  vec3 Tr = exp(-vec3(0.46, 0.96, 2.45) * film * 2.2);
  vec3 glass = bg * Tr + vec3(0.070, 0.040, 0.012) * (1.0 - Tr) * (0.55 + 0.45 * uSunAmt);
  // over the sill (before the brink) the scene behind a pixel can be the bright lower valley past the edge, which lit
  // the approach up as a pale slab: there it is river water over dark rock, like the plane it continues
  float appr = 1.0 - smoothstep(-0.10, 0.06, vT);
  glass = mix(glass, min(glass, vec3(0.060, 0.042, 0.020) * (0.6 + 0.4 * uSunAmt)) , appr * 0.85);
  vec3 R = reflect(-V, N);
  glass = mix(glass, sw_sky(vec3(R.x, max(R.y, 0.03), R.z)) * 0.55, clamp(F, 0.0, mix(0.28, 0.6, smoothstep(0.0, 0.3, ft))));
  // aerated white water, grey-white (never pure white): overcast wrap + sun break, rope threads and rolling clumps
  float wrap = clamp(dot(N, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
  vec3 white = vec3(0.50, 0.52, 0.47) * (0.48 + 0.30 * wrap * uSunAmt * uBreak);
  float ropeK = smoothstep(0.04, 0.35, ft);                     // ropes form as it falls; the brink roll is smooth
  white *= mix(0.86, 0.58 + 0.38 * thr + 0.18 * thr2, ropeK) * mix(0.70, 1.20, chunk);
  // tea-amber core: where the tongue is thick the white is the river's tannin colour seen through bubbly water (W2),
  // strongest mid-fall between the clumps, gone in the white-out at the base; thin ribbons stay grey-white
  float coreK = smoothstep(0.16, 0.40, vH) * smoothstep(0.05, 0.30, ft) * (1.0 - smoothstep(0.62, 0.95, fallK)) * (1.0 - baseK);
  coreK *= 0.55 + 0.45 * (1.0 - chunk);
  white = mix(white, white * vec3(1.02, 0.80, 0.52), coreK * 0.75);
  white = mix(white, white * vec3(1.0, 0.86, 0.64), (1.0 - aer) * 0.6);
  // the white-out is denser and a touch brighter (backscatter from the boil)
  white *= 1.0 + 0.12 * baseK;
  vec3 col = mix(glass, white, aer);
  // glints on the glassy curve of the brink
  vec3 H = normalize(uSunDir + V);
  col += vec3(0.95, 0.88, 0.70) * pow(max(dot(N, H), 0.0), 90.0) * 0.5 * uSunAmt * uBreak * (1.0 - aer);
  // a walker standing at the brink is inside the sheet's first metre: fade it out near the eye (no camera-plane slab)
  // (from the brink the eye looks down the face of the sheet edge-on, so the fade reaches further there)
  float nearK = smoothstep(0.7, mix(2.6, 4.5, step(-1.2, cameraPosition.y)), length(cameraPosition - vW));
  gl_FragColor = vec4(col, alpha * mix(1.0, mix(0.84, 0.95, baseK), aer) * nearK);
}
`;

// ------------------------------------------------------------------------------------------------ mist + spray
function impactPoint(c: number, out = new Vector3()): Vector3 {
  const h = lipDepth(c), v0 = launchSpeed(h), yb = -0.28 * h;
  const T = Math.sqrt(2 * (yb + FALLS_H) / G);
  const w = fallsWorld(-(BRINK_D - v0 * T) + 0, c);
  return out.set(w.x, -FALLS_H, w.z);
}
export const FALLS_BRINK = (() => { const w = fallsWorld(-BRINK_D, 0.35); return new Vector3(w.x, 0, w.z); })();
export const FALLS_PLUNGE = impactPoint(0.35);

function buildMist(): Group {
  const g = new Group();
  g.name = 'FallsMist';
  const flow = new Vector3(FALLS.fx, 0, FALLS.fz), side = new Vector3(FALLS.lx, 0, FALLS.lz);
  // puffs: soft, cool, normal-blended (premultiplied) so they veil instead of glowing
  const n = 64;
  const quad = new InstancedBufferGeometry();
  quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) seed.set([hash(i, 1), hash(i, 2), hash(i, 3), hash(i, 4)], i * 4);
  quad.setAttribute('aSeed', new InstancedBufferAttribute(seed, 4));
  quad.instanceCount = n;
  const puffMat = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: NormalBlending, premultipliedAlpha: true,
    uniforms: { uTime: WATER.uTime, uSunAmt: WATER.uSunAmt, uOrigin: { value: FALLS_PLUNGE.clone() }, uFlow: { value: flow }, uSide: { value: side }, uSunDir: SKY.uSunDir, uBreak: SKY.uBreak },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec3 uOrigin, uFlow, uSide;
      attribute vec4 aSeed;
      varying vec2 vQ; varying float vA;
      void main(){
        // two populations: drifting mist carried downstream and up (as before), and a dense spray curtain that
        // boils up along the whole impact line and hangs over the plunge (W2: the base of the fall is lost in it)
        float curtain = step(0.52, aSeed.z);
        float life = fract(uTime * mix(0.07 + aSeed.z * 0.05, 0.11 + aSeed.w * 0.07, curtain) + aSeed.x);
        vec3 cD = uOrigin + uSide * (aSeed.y - 0.5) * 7.0 + uFlow * (aSeed.w * 2.5 + life * (2.5 + aSeed.z * 3.0));
        cD.y += 0.3 + life * (2.4 + aSeed.w * 2.6);
        vec3 cC = uOrigin + uSide * (aSeed.y - 0.5) * 8.6 + uFlow * (aSeed.w * 1.4 - 0.45 + life * 1.3);
        cC.y += 0.15 + life * (1.1 + aSeed.w * 1.6);
        vec3 c = mix(cD, cC, curtain);
        vec3 toCam = cameraPosition - c; float dc = length(toCam); toCam /= dc;
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        vec3 up = cross(toCam, right);
        float sz = mix((1.4 + aSeed.w * 1.6) * (0.7 + life * 1.3), (1.5 + aSeed.w * 1.3) * (0.75 + life * 0.9), curtain);
        vec3 wp = c + right * position.x * sz + up * position.y * sz;
        vQ = position.xy;
        vA = smoothstep(0.0, 0.18, life) * (1.0 - smoothstep(0.5, 1.0, life)) * smoothstep(1.0, 3.5, dc) * mix(1.0, 1.45, curtain);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uSunAmt, uBreak; uniform vec3 uSunDir;
      varying vec2 vQ; varying float vA;
      void main(){
        float d = length(vQ) * 2.0;
        if (d > 1.0) discard;
        float a = pow(1.0 - d, 2.0) * vA * 0.20;
        vec3 col = vec3(0.34, 0.37, 0.36) * (0.55 + 0.35 * uSunAmt * uBreak);
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const puff = new Mesh(quad, puffMat);
  puff.frustumCulled = false;
  puff.renderOrder = 8;
  g.add(puff);

  // spray: droplets thrown up and out of the boil on short ballistic arcs
  const drops = 420;
  const dp = new Float32Array(drops * 3), ds = new Float32Array(drops * 2);
  for (let i = 0; i < drops; i++) {
    dp[i * 3] = (hash(i, 21) - 0.5) * 6.4;             // across
    dp[i * 3 + 1] = hash(i, 22);                         // phase
    dp[i * 3 + 2] = hash(i, 23);                         // speed
    ds[i * 2] = hash(i, 24); ds[i * 2 + 1] = hash(i, 25);
  }
  const pg = new BufferGeometry();
  pg.setAttribute('position', new BufferAttribute(dp, 3));
  pg.setAttribute('aSeed', new BufferAttribute(ds, 2));
  const dropMat = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: NormalBlending, premultipliedAlpha: true,
    uniforms: { uTime: WATER.uTime, uSunAmt: WATER.uSunAmt, uOrigin: { value: FALLS_PLUNGE.clone() }, uFlow: { value: flow }, uSide: { value: side } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec3 uOrigin, uFlow, uSide;
      attribute vec2 aSeed;
      varying float vA;
      void main(){
        float T = 0.7 + position.z * 0.6;
        float t = fract(uTime / T + position.y) * T;
        float vy = 1.8 + aSeed.x * 2.6, vh = 0.6 + aSeed.y * 1.8;
        vec3 c = uOrigin + uSide * position.x * (0.6 + 0.4 * aSeed.y) + uFlow * (vh * t + 0.2);
        c += uSide * (aSeed.x - 0.5) * vh * t;
        c.y += 0.05 + vy * t - 4.9 * t * t;
        vec4 mv = viewMatrix * vec4(c, 1.0);
        gl_PointSize = clamp(48.0 / max(1.5, -mv.z), 1.0, 3.0);
        vA = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.7, 1.0, t / T)) * step(-0.05, c.y - uOrigin.y);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uSunAmt;
      varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float a = (1.0 - d * d) * vA * 0.32;
        gl_FragColor = vec4(vec3(0.55, 0.57, 0.53) * (0.5 + 0.4 * uSunAmt) * a, a);
      }`,
  });
  const cloud = new Points(pg, dropMat);
  cloud.frustumCulled = false;
  cloud.renderOrder = 9;
  g.add(cloud);
  return g;
}

export function makeFallsWater() {
  const sheetMat = new ShaderMaterial({
    vertexShader: SHEET_VS,
    fragmentShader: SHEET_FS,
    uniforms: {
      ...SKY, uTime: WATER.uTime, uFlow: WATER.uFlow, uSunAmt: WATER.uSunAmt, uCamPos: WATER.uCamPos,
      uRes: WATER.uRes, uSceneColor: WATER.uSceneColor,
    },
    transparent: true,
    depthWrite: true,
    side: DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const sheet = new Mesh(sheetGeometry(), sheetMat);
  sheet.name = 'FallsSheet';
  sheet.renderOrder = 4;
  sheet.frustumCulled = false;
  return { sheet, mist: buildMist() };
}

/** numbers the verify suite checks: the sheet starts on the river surface and ends under the pool surface */
export function fallsSheetStats() {
  const g = sheetGeometry();
  const p = g.getAttribute('position'), h = g.getAttribute('aH');
  const rows = 7 + 40 + 1;
  let topMax = -9, topMin = 9, botMax = -99, wet = 0;
  for (let c0 = 0; c0 + rows <= p.count; c0 += rows) {
    if (h.getX(c0) < 0.02) continue;
    wet++;
    topMax = Math.max(topMax, p.getY(c0)); topMin = Math.min(topMin, p.getY(c0));   // first pre-brink row (on the river)
    botMax = Math.max(botMax, p.getY(c0 + rows - 1));                                // last fall row (in the pool)
  }
  return { topMin, topMax, botMax, wetColumns: wet };
}
