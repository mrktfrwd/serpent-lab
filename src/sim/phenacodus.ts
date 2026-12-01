/**
 * Phenacodus-like Paleocene condylarth (first mammal in the Lab, docs/art/ART_DIRECTION.md "Second Creature").
 *
 *  - Procedural rig + CPU skin (same approach as the croc): dorsal spine curve nose -> tail tip with mammal
 *    cross-sections (deep keeled chest, barrel, rump, long tail), ears, eyes, digitigrade legs, 5-toed hooved feet.
 *  - Gaits: walk (lateral sequence), trot (diagonal pairs), transverse gallop (gathered + extended suspension).
 *    One gait clock, leg phase offsets / duty / stride frequency blended by speed; feet planted in the world while
 *    in stance, swung on an arc to a predicted landing.
 *  - Body vertical + pitch are integrated, not keyframed: each stance leg is a damped spring (push-off lengthens it
 *    late in stance), gravity acts on the trunk, so suspension phases and the gallop's rocking come out of the
 *    dynamics. Lumbar flexion / extension, neck counter-pitch and the tail as a rudder follow the gait clock.
 *  - Fur: instanced shells over the skin (alpha-to-coverage strands, root -> tip shading, gravity / motion droop).
 *
 * Frame: forward F (heading), up Y, left L = Y x F. Lengths in metres, ~45 kg animal, 1.20 m head-body + 0.55 m tail.
 */
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial,
  SphereGeometry, Vector3, type IUniform,
} from 'three';
import { solveTwoBone } from './croc_body';
import { NOISE_GLSL } from '../world/sky';
import { CANOPY_GOBO_GLSL, WORLD } from '../world/materials';
import { PHEN_BOLT, PHEN_DRINK, PHEN_RETURN } from '../world/trails';

export type PhenGait = 'stand' | 'walk' | 'trot' | 'gallop';

export interface PhenWorld {
  groundY: (x: number, z: number) => number;
  surfaceY: (x: number, z: number) => number;
  waterY: (x: number, z: number) => number;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function lerpTab(tab: number[][], s: number, col: number): number {
  if (s <= tab[0][0]) return tab[0][col];
  for (let i = 1; i < tab.length; i++) {
    if (s <= tab[i][0]) {
      const f = (s - tab[i - 1][0]) / (tab[i][0] - tab[i - 1][0]);
      // The face needs continuous slopes through the cheek, rather than a flat tangent at every profile knot.
      // Monotone Hermite slopes keep the nose and throat from overshooting their anatomical dimensions.
      if (s < 0.4) {
        const slope = (k: number) => {
          if (k === 0 || k === tab.length - 1) return 0;
          const a = (tab[k][col] - tab[k - 1][col]) / (tab[k][0] - tab[k - 1][0]);
          const b = (tab[k + 1][col] - tab[k][col]) / (tab[k + 1][0] - tab[k][0]);
          return a * b <= 0 ? 0 : 2 * a * b / (a + b);
        };
        const h = tab[i][0] - tab[i - 1][0], f2 = f * f, f3 = f2 * f;
        return (2 * f3 - 3 * f2 + 1) * tab[i - 1][col] + (f3 - 2 * f2 + f) * h * slope(i - 1)
          + (-2 * f3 + 3 * f2) * tab[i][col] + (f3 - f2) * h * (tab[i][0] >= 0.4 ? 0 : slope(i));
      }
      const g = f * f * (3 - 2 * f);
      return tab[i - 1][col] + (tab[i][col] - tab[i - 1][col]) * g;
    }
  }
  return tab[tab.length - 1][col];
}
const wrap01 = (x: number) => x - Math.floor(x);

// ----------------------------------------------------------------------------- anatomy
const MASS = 45, INERTIA = 5.4, G = 9.81;   // I ~ m L^2 / 12 for a 1.2 m trunk
const HEAD_LEN = 0.27;
/** dorsal line (mid trunk) above the ground when standing */
const STAND_H = 0.615;
/** skin-to-ground margin the trunk is held at when the chest would touch down (m) */
const CHEST_CLEAR = 0.012;
/** Cross-sections along the dorsal line from the nose: [s, half-width, height above spine, depth below spine, keel] */
const PROF: number[][] = [
  // 29 Nov proportion pass vs board_phenacodus_v0: deeper horse-like face, slimmer throat / neck, deeper chest and
  // barrel, haunch carried down toward the stifle (the thigh inside the body outline), milder waist tuck
  // walk-scale head pass (29 Nov p.m.): the tube was open at the nose (a flat cut disc read as a pig snout): the muzzle
  // now closes in a dome, nostrils slightly flared, pinched behind them, the face deepening to the cheek, eyes high
  // and set back toward the jaw angle (board: long horse-like face)
  [0.000, 0.004, 0.003, 0.010, 0],
  [0.012, 0.024, 0.011, 0.038, 0],
  [0.030, 0.037, 0.016, 0.058, 0],   // nostrils / upper lip
  [0.070, 0.037, 0.019, 0.068, 0],   // muzzle, pinched behind the nostrils
  [0.125, 0.046, 0.025, 0.086, 0],   // face
  [0.180, 0.058, 0.033, 0.100, 0],   // eyes (high, back toward the cheek)
  [0.215, 0.063, 0.034, 0.106, 0],   // rounded mandibular angle
  [0.260, 0.058, 0.034, 0.100, 0],   // cheek blends into the throat, without a hanging point
  [0.320, 0.052, 0.036, 0.090, 0],   // throat latch (slim)
  [0.400, 0.058, 0.040, 0.094, 0.1],
  [0.480, 0.082, 0.042, 0.150, 0.3], // neck base, chest begins (slim neck, no bib bulge)
  [0.580, 0.108, 0.046, 0.212, 0.42], // lighter forequarters; elbow remains below the brisket (0.230 grounded the
                                      // brisket in the gallop fore-stance: minClear -0.034)
  [0.760, 0.126, 0.052, 0.210, 0.20], // oval ribcage, with more visible free limb
  [0.900, 0.114, 0.056, 0.174, 0],
  [0.980, 0.110, 0.058, 0.174, 0],    // loins (mild tuck)
  // measured on the live rig: stifle at s ~1.02-1.09, hip joint at s ~1.15-1.23 (0.14 m under the dorsal line).
  // The haunch / buttock must hold the whole femur, with the ischium carrying the rear outline behind the hip
  // (the old taper put the hip in the tail base: the thigh poked out behind the rump as a lobe)
  [1.080, 0.132, 0.066, 0.238, 0],   // flank fold over the stifle
  [1.150, 0.132, 0.064, 0.250, 0],   // haunch: thigh
  [1.220, 0.122, 0.060, 0.238, 0],   // hip joint / buttock
  [1.280, 0.100, 0.054, 0.188, 0],   // point of the buttock (ischium)
  [1.330, 0.070, 0.046, 0.118, 0],   // rump rounds into the tail (no cut-off rear face)
  [1.380, 0.046, 0.036, 0.062, 0],
  [1.420, 0.036, 0.030, 0.038, 0],   // tail base (slimmer, as on the board)
  [1.500, 0.026, 0.022, 0.026, 0],
  [1.620, 0.017, 0.015, 0.017, 0],
  [1.780, 0.007, 0.006, 0.007, 0],
];
const BODY_S = 1.78;
const S_OCC = 0.26;
/** eye position along the dorsal line (from the nose) */
const EYE_S = 0.192;
const EYE_THETA = 0.82;
// Four-millimetre rings on the face retain the nostril/lid relief; the trunk keeps its existing 14 mm spacing.
const RING_S = Array.from({ length: 86 }, (_, i) => i * 0.004).concat(
  Array.from({ length: Math.ceil((BODY_S - 0.34) / 0.014) }, (_, i) =>
    0.34 + (i + 1) * (BODY_S - 0.34) / Math.ceil((BODY_S - 0.34) / 0.014)),
);
// A continuous window avoids frame jumps as a ring's neighbourhood passes a profile knot. A broader window at
// the throat keeps the deep mandibular section from folding on the inside of the drinking/alert neck bend.
const FRAME_WEIGHTS = RING_S.map((s) => {
  const base = Math.max(0.014, Math.min(0.196, lerpTab(PROF, s, 3) * 0.9));
  const throat = smoothstep(0.10, 0.18, s) * (1 - smoothstep(0.35, 0.48, s));
  const hw = base + (0.22 - base) * throat;
  const weights: [number, number][] = [];
  for (let q = 0; q < RING_S.length; q++) {
    const d = Math.abs(RING_S[q] - s) / hw;
    if (d >= 1) continue;
    const ds = RING_S[Math.min(RING_S.length - 1, q + 1)] - RING_S[Math.max(0, q - 1)];
    const soft = (1 - d * d) ** 2;
    weights.push([q, ds * (soft + (1 - soft) * smoothstep(0.35, 0.48, s))]);
  }
  return weights;
});
const _eyeM = new Matrix4();

/** Head relief in (distance from nose, angle from dorsal centre). Both sides share these landmarks. */
function faceRelief(s: number, theta: number): number {
  if (s > 0.24) return 0;
  const nx = (s - 0.036) / 0.013;
  const nostril = Math.hypot(nx, (theta - 1.28) / 0.25 + 0.3 * nx) + 0.12 * nx;
  const socket = Math.hypot((s - EYE_S) / 0.017, (theta - EYE_THETA) / 0.15);
  const lipTheta = 1.98 + 0.12 * smoothstep(0.035, 0.14, s);
  const lip = Math.exp(-(((theta - lipTheta) / 0.065) ** 2)) * smoothstep(0.005, 0.02, s) * (1 - smoothstep(0.12, 0.155, s));
  return -0.006 * Math.exp(-2 * nostril * nostril) + 0.001 * Math.exp(-(((nostril - 1.05) / 0.24) ** 2))
    - 0.004 * Math.exp(-2 * socket * socket) + 0.0024 * Math.exp(-(((socket - 1.1) / 0.3) ** 2)) - 0.0018 * lip;
}

interface LegDef {
  front: boolean; side: 1 | -1;
  /** shoulder / hip joint in body-local (x fwd, y up from the dorsal root, z left) */
  ax: number; ay: number; az: number;
  /** top of the limb inside the body (scapula / ilium), body-local */
  tx: number; ty: number; tz: number;
  /** humerus|femur, radius|tibia, metapodial, pastern+hoof */
  l1: number; l2: number; meta: number; past: number;
  /** radii at the chain nodes: top, joint, elbow|stifle, carpus|hock, fetlock, hoof */
  r: number[];
}
// Straight, parasagittal digitigrade limbs (Phenacodus: keeled distal metapodials keep the swing in the sagittal plane).
const LEGS: LegDef[] = [
  { front: true, side: 1, ax: 0.30, ay: -0.14, az: 0.061, tx: 0.27, ty: -0.08, tz: 0.020, l1: 0.165, l2: 0.210, meta: 0.105, past: 0.055, r: [0.028, 0.056, 0.031, 0.017, 0.013, 0.014] },
  { front: true, side: -1, ax: 0.30, ay: -0.14, az: -0.061, tx: 0.27, ty: -0.08, tz: -0.020, l1: 0.165, l2: 0.210, meta: 0.105, past: 0.055, r: [0.028, 0.056, 0.031, 0.017, 0.013, 0.014] },
  { front: false, side: 1, ax: -0.36, ay: -0.10, az: 0.064, tx: -0.33, ty: -0.06, tz: 0.020, l1: 0.180, l2: 0.265, meta: 0.125, past: 0.055, r: [0.034, 0.068, 0.039, 0.019, 0.014, 0.014] },
  { front: false, side: -1, ax: -0.36, ay: -0.10, az: -0.064, tx: -0.33, ty: -0.06, tz: -0.020, l1: 0.180, l2: 0.265, meta: 0.125, past: 0.055, r: [0.034, 0.068, 0.039, 0.019, 0.014, 0.014] },
];
/** standing weight share per leg (front 54.5 % so the mean pitch torque about the root is zero) */
const SHARE = [0.2725, 0.2725, 0.2275, 0.2275];
// leg order: LF, RF, LH, RH. Touch-down phase per gait (fraction of the stride)
const OFF = {
  walk: [0.25, 0.75, 0.0, 0.5],      // lateral sequence LH LF RH RF
  trot: [0.5, 0.0, 0.0, 0.5],        // diagonals LF+RH, RF+LH
  gallop: [0.38, 0.50, 0.0, 0.12],   // transverse, right lead: LH RH LF RF, then the gathered suspension
};
/** stride frequency (Hz) and duty factor by gait and speed (small ungulate / dog data, Froude-scaled to 0.57 m hips) */
const gaitFreq = (g: 'walk' | 'trot' | 'gallop', v: number) => g === 'walk' ? 0.85 + 0.40 * v : g === 'trot' ? 1.75 + 0.17 * v : 2.25 + 0.07 * v;
const gaitDuty = (g: 'walk' | 'trot' | 'gallop', v: number) => g === 'walk' ? Math.max(0.6, 0.70 - 0.05 * v) : g === 'trot' ? Math.max(0.36, 0.48 - 0.04 * v) : Math.max(0.25, 0.34 - 0.015 * v);

interface Leg {
  foot: Vector3; planted: boolean; lift: Vector3; land: Vector3; swingT: number; swingDur: number;
  joint: Vector3; top: Vector3; knee: Vector3; carpal: Vector3; fetlock: Vector3; toeDir: Vector3;
  /** vertical ground force (N) this step */
  load: number;
  /** phase said "stance" last step (lift-off fires on the stance -> swing edge) */
  wasStance: boolean;
  /** hoof position when planted (slip check) */
  plantedAt: Vector3;
  swingH: number;
  plantT: number;
}

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _d = new Vector3(), _v = new Vector3();
const _e = new Vector3(), _f = new Vector3(), _g = new Vector3(), _n = new Vector3(), _q = new Vector3();
const UP = new Vector3(0, 1, 0);

export const PHEN_UNIFORMS = {
  uFurVel: { value: new Vector3() } as IUniform<Vector3>,
  uWet: { value: 0 } as IUniform<number>,
  /** live fur shell count (distance LOD, see Phenacodus.furLod) */
  uShells: { value: 14 } as IUniform<number>,
};

// ----------------------------------------------------------------------------- materials
/**
 * Coat pattern shared by skin + fur (s = metres from the nose along the dorsal line, c = metres around from the
 * dorsal midline, part: 0 body 0.5 leg 1 hoof). Umber back, darker dorsal stripe, pale dapples / broken stripes on
 * the flanks, cream throat & belly, dark lower legs and muzzle, pale eye-ring.
 */
const COAT_GLSL = /* glsl */ `
// Shared masks keep the moist recesses and lid margins free of fur. Coordinates match faceRelief().
vec3 ph_face(float s, float c, float per) {
  float theta = abs(c) / max(per, 1e-3) * 6.2831853;
  float nx = (s - 0.036) / 0.013;
  float nr = length(vec2(nx, (theta - 1.28) / 0.25 + 0.3 * nx)) + 0.12 * nx;
  float er = length(vec2((s - ${EYE_S.toFixed(3)}) / 0.017, (theta - ${EYE_THETA.toFixed(2)}) / 0.15));
  float lipTheta = 1.98 + 0.12 * smoothstep(0.035, 0.14, s);
  float lip = (1.0 - smoothstep(0.025, 0.075, abs(theta - lipTheta)))
    * smoothstep(0.005, 0.02, s) * (1.0 - smoothstep(0.12, 0.155, s));
  return vec3(1.0 - smoothstep(0.55, 1.1, nr), lip, 1.0 - smoothstep(0.7, 1.3, er));
}
vec3 ph_coat(float s, float c, float per, float part, float legU, vec3 wp, float wrap) {
  float aD = clamp(abs(c) / max(per * 0.5, 1e-3), 0.0, 1.0);      // 0 dorsal .. 1 belly
  // sampled vs board_phenacodus_v0 (P1b / P5a flank ~ sRGB 86,66,46): a less yellow umber than the first pass
  // (29 Nov p.m.) a touch redder / warmer, as the board's rufous flank (was flat tan at walk distance)
  vec3 back = vec3(0.232, 0.140, 0.082);
  vec3 stripe = vec3(0.152, 0.088, 0.054);
  vec3 flank = vec3(0.338, 0.206, 0.116);
  vec3 cream = vec3(0.620, 0.520, 0.400);
  float n = sw_fbm(vec2(s * 7.0, c * 7.0));
  vec3 col = mix(back, flank, smoothstep(0.12, 0.55, aD + (n - 0.5) * 0.15));
  col = mix(col, stripe, smoothstep(0.07, 0.0, aD) * smoothstep(0.42, 0.6, s) * (1.0 - smoothstep(1.3, 1.5, s)));
  // chevrotain-like pale dapples in broken longitudinal rows on the trunk
  // small spots in longitudinal rows (row = band around the body), each row a little offset, some merged into dashes
  // board: faint pale dashes in broken longitudinal rows (chevrotain-like), low contrast, longer than wide,
  // densest on the mid flank and haunch, fading out toward the back line and the belly
  vec2 q = vec2(s * 21.0, c * 30.0 + 0.38 * sin(s * 13.0) + n * 0.75);
  float row = floor(q.y);
  q.x += sw_h21(vec2(row, 2.3)) * 3.0;
  vec2 id = floor(q); vec2 f = fract(q) - 0.5;
  float r = sw_h21(id);
  vec2 o = vec2(sw_h21(id + 3.1) - 0.5, (sw_h21(id + 7.7) - 0.5) * 0.35);
  vec2 fd = (f - o * 0.45) * vec2(r > 0.75 ? 0.55 : 0.95, 2.1);      // dashes along the body
  float spot = (1.0 - smoothstep(0.16, 0.42, length(fd))) * step(0.37, r);
  float trunk = smoothstep(0.54, 0.66, s) * (1.0 - smoothstep(1.2, 1.3, s)) * smoothstep(0.16, 0.3, aD) * (1.0 - smoothstep(0.56, 0.7, aD));
  float fadeN = 0.55 + 0.45 * sw_fbm(vec2(s * 4.0 + 7.0, c * 4.0));      // some rows broken / faded out
  col = mix(col, mix(flank, cream, 0.6), spot * trunk * fadeN * 0.95);
  // coat variation (board: not one flat tan): broad patches of shade, a darker saddle and neck crest,
  // warmer haunch, per-hair-tract streaks along the body
  float pn = sw_fbm(vec2(s * 2.3 + 11.0, c * 2.6 - 3.0));
  col *= 0.84 + 0.30 * pn;
  col = mix(col, stripe, 0.35 * smoothstep(0.3, 0.0, aD) * smoothstep(0.25, 0.45, s) * (1.0 - smoothstep(1.2, 1.4, s)));
  col *= mix(vec3(1.0), vec3(1.06, 0.98, 0.92), smoothstep(0.95, 1.1, s) * (1.0 - smoothstep(1.28, 1.36, s)));
  col *= 0.93 + 0.12 * sw_fbm(vec2(s * 3.0, c * 38.0));
  // cream underside, throat and chin; darker muzzle; pale eye ring
  // skin wrapped over the upper arm / thigh shows the flank coat, not the belly cream
  float belly = smoothstep(0.66, 0.84, aD + (n - 0.5) * 0.1) * (1.0 - wrap);
  // full cream on the belly; on the neck only a muted throat (the bright neck underside read as a bib)
  float neckK = mix(0.35, 1.0, smoothstep(0.52, 0.66, s)) ;
  col = mix(col, mix(flank, cream, 0.8), belly * neckK * (part < 0.25 ? 1.0 : 0.0));
  col = mix(col, cream * 0.85, 0.7 * smoothstep(0.6, 0.85, aD) * smoothstep(0.12, 0.2, s) * (1.0 - smoothstep(0.3, 0.4, s)));
  col = mix(col, vec3(0.070, 0.050, 0.035), (1.0 - smoothstep(0.03, 0.09, s)) * (1.0 - belly));
  float eyeR = length(vec2((s - ${EYE_S.toFixed(3)}) / 0.023, (abs(c) / max(per, 1e-3) * 6.2831853 - ${EYE_THETA.toFixed(2)}) / 0.21));
  col = mix(col, cream * 0.8, 0.35 * smoothstep(1.4, 1.0, eyeR) * smoothstep(0.55, 0.9, eyeR) * step(part, 0.25));
  // tail darkens toward the tip; legs dark below the knee / carpus
  col = mix(col, stripe, smoothstep(1.35, 1.75, s) * step(part, 0.25));
  if (part > 0.25 && part < 0.75) {
    vec3 up = mix(flank, back, 0.78) * (0.90 + 0.14 * n);
    // board: lower legs a darker grey-brown (sRGB ~93,83,76 in P1b), not black
    col = mix(up, vec3(0.105, 0.082, 0.068), smoothstep(0.45, 0.66, legU));
  }
  return col;
}
`;

function phenSkinMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, PHEN_UNIFORMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aCoat; attribute float aWrap; varying vec4 vCoat; varying vec3 vWPos; varying vec4 vVCol; varying float vWrap;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vCoat = aCoat; vVCol = color; vWrap = aWrap; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime, uWaterY, uSunAmt, uWet; uniform vec3 uSunDir;
        varying vec4 vCoat; varying vec3 vWPos; varying vec4 vVCol; varying float vWrap;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif
        ${CANOPY_GOBO_GLSL}
        ${COAT_GLSL}
        float sw_gobo = 1.0;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        float part = vVCol.b;
        // the nose flag interpolates 0.7 -> 0 across the first ring gap and passed through the leg range (a pale
        // band round the muzzle): on the body the rhinarium is decided by s instead
        bool bodyV = vCoat.w <= 0.0 && vCoat.z > 0.0;
        float nose = bodyV ? 1.0 - smoothstep(0.010, 0.022, vCoat.x) : 0.0;
        if (bodyV && part < 0.75) part = 0.0;
        vec3 col = ph_coat(vCoat.x, vCoat.y, vCoat.z, part, vCoat.w, vWPos, vWrap);
        float ao = mix(0.35, 1.0, vVCol.r);
        if (part > 0.75) { col = vec3(0.028, 0.022, 0.018); roughnessFactor = 0.35; }      // hooves
        else roughnessFactor = 0.9;
        col = mix(col, vec3(0.02, 0.016, 0.014), nose);                                  // nose / lips (moist)
        roughnessFactor = mix(roughnessFactor, 0.32, nose);
        vec3 face = bodyV ? ph_face(vCoat.x, vCoat.y, vCoat.z) : vec3(0.0);
        float bare = max(face.x, max(face.y, face.z));
        col = mix(col, vec3(0.016, 0.010, 0.007), bare);
        roughnessFactor = mix(roughnessFactor, 0.38, bare);
        diffuseColor.rgb = col * ao * 0.78;    // skin under the coat reads as the dark undercoat
        sw_gobo = sw_canopyGobo(vWPos, uSunDir, uTime);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= sw_gobo; reflectedLight.directSpecular *= sw_gobo;`);
  };
  m.customProgramCacheKey = () => 'sl-phen-skin-v4';
  return m;
}

const N_SHELL = 14;
/** Fur shells: one InstancedMesh draw, the shell index is the instance id. Strands are cells in metre-space uv. */
function phenFurMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, vertexColors: true, alphaToCoverage: true, transparent: false });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, PHEN_UNIFORMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aCoat; attribute float aFur; attribute float aWrap; varying float vWrap;
        uniform vec3 uFurVel; uniform float uShells;
        varying vec4 vCoat; varying vec3 vWPos; varying vec4 vVCol; varying float vH; varying float vFur;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float h = (float(gl_InstanceID) + 1.0) / uShells;
        vH = h; vFur = aFur;
        // lie along the body (combed backward / downward), gravity droop and motion lag grow toward the tip
        transformed += normal * aFur * h;
        transformed.y -= aFur * 0.35 * h * h;
        transformed -= uFurVel * inversesqrt(1.0 + dot(uFurVel, uFurVel)) * aFur * 0.6 * h * h;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vCoat = aCoat; vVCol = color; vWrap = aWrap; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`)
      // instanceMatrix is identity for every shell; skip it (avoids per-instance attribute cost)
      .replace('#include <project_vertex>', `vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime, uWaterY, uSunAmt, uWet; uniform vec3 uSunDir;
        varying vec4 vCoat; varying vec3 vWPos; varying vec4 vVCol; varying float vH; varying float vFur; varying float vWrap;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif
        ${CANOPY_GOBO_GLSL}
        ${COAT_GLSL}
        float sw_gobo = 1.0;`)
      .replace('#include <alphatest_fragment>', `
        // strand field: ~1.3 mm cells in metre-space (along the body, around it), clumped
        float part = vVCol.b;
        vec2 q = vec2(vCoat.x, vCoat.y) * 760.0;
        vec2 id = floor(q); vec2 f = fract(q) - 0.5;
        float rnd = sw_h21(id);
        vec2 off = (vec2(sw_h21(id + 1.7), sw_h21(id + 4.3)) - 0.5) * 0.5;
        float lenK = 0.55 + 0.45 * rnd;                       // strand length (fraction of the coat depth)
        float rad = 0.46 * (1.0 - vH / lenK);
        float d = length(f - off);
        float cover = (vH < lenK) ? smoothstep(rad + 0.06, rad - 0.06, d) : 0.0;
        // undercoat: dense near the root
        cover = max(cover, smoothstep(0.35, 0.0, vH) * 0.9);
        if (part > 0.6 || vFur < 1e-4) cover = 0.0;
        vec3 face = vCoat.w <= 0.0 ? ph_face(vCoat.x, vCoat.y, vCoat.z) : vec3(0.0);
        cover *= 1.0 - smoothstep(0.02, 0.35, max(face.x, max(face.y, face.z)));
        diffuseColor.a = cover;
        if (cover < 0.02) discard;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec3 col = ph_coat(vCoat.x, vCoat.y, vCoat.z, part, vCoat.w, vWPos, vWrap);
        // root dark (self-shadow), tips lighter & slightly warmer; per-strand tone
        float tip = smoothstep(0.2, 1.0, vH);
        col *= mix(0.55, 1.12, tip) * (0.85 + 0.3 * rnd);
        col *= mix(0.4, 1.0, vVCol.r);
        col *= mix(1.0, 0.6, uWet);
        diffuseColor.rgb = col;
        roughnessFactor = mix(0.82, 0.45, uWet);
        sw_gobo = sw_canopyGobo(vWPos, uSunDir, uTime);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= sw_gobo; reflectedLight.directSpecular *= sw_gobo;
        // back-lit rim through the coat tips (sun behind the animal)
        { vec3 V = normalize(cameraPosition - vWPos);
          float back = pow(max(0.0, dot(-V, uSunDir)), 3.0) * uSunAmt * sw_gobo;
          reflectedLight.directDiffuse += diffuseColor.rgb * back * tip * 1.6; }`);
  };
  m.customProgramCacheKey = () => 'sl-phen-fur-v5';
  return m;
}

function eyeMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: new Color(0.025, 0.017, 0.012), roughness: 0.04, metalness: 0 });
  return m;
}

// ----------------------------------------------------------------------------- creature
export class Phenacodus {
  readonly group = new Group();
  readonly skin: Mesh;
  readonly fur: InstancedMesh;
  private readonly geo = new BufferGeometry();
  private posAttr!: BufferAttribute;
  /** per vertex: trunk skin wrapped over a limb (0..1), drives the coat (flank instead of belly cream) */
  private wrapAttr!: BufferAttribute;
  private readonly eyes: Mesh[] = [];
  private world: PhenWorld;

  // locomotion (root = mid trunk on the dorsal line)
  readonly root = new Vector3();
  heading = 0;
  speed = 0;
  targetSpeed = 0;
  yawRate = 0;
  /** goal for steering (null = hold heading) */
  goal: Vector3 | null = null;
  /** slow down on approach to the goal (false while the goal is a pursuit look-ahead point) */
  arrive = true;
  /** facing wanted when the goal is reached (null = keep) */
  faceYaw: number | null = null;
  gait: PhenGait = 'stand';
  private gw = { walk: 0, trot: 0, gallop: 0 };
  private phase = 0;
  freq = 0;
  duty = 0.65;

  // body dynamics
  rootY = 0;
  vy = 0;
  /** integral of the ride-height error (m s): push-off adapts so the mean height holds at speed */
  private yInt = 0;
  /** last ride target and its rate (terrain-following feed-forward) */
  private yTPrev = NaN;
  private vyT = 0;
  pitch = 0;
  wPitch = 0;
  roll = 0;
  /** -1 extended .. +1 gathered (lumbar flexion) */
  flex = 0;
  headDown = 0;      // 0 head carried, 1 drinking
  headYaw = 0;
  earFlick = 0;
  time = 0;
  /** max foot slide while planted in the last update (verify: must be 0) */
  slip = 0;
  /** flight: no foot loaded */
  airborne = false;
  airTime = 0;
  wet = 0;

  /** override of the turn-rate limit (rad/s) for the startle wheel; null = speed-limited */
  maxTurn: number | null = null;
  /** worst values since the last resetStats() (verify invariants) */
  stats = { slip: 0, reach: 0, minClear: 9, flight: 0, gallopT: 0, reachAt: '', clearAt: '' };

  readonly legs: Leg[] = LEGS.map(() => ({
    foot: new Vector3(), planted: true, lift: new Vector3(), land: new Vector3(), swingT: 0, swingDur: 0.3,
    joint: new Vector3(), top: new Vector3(), knee: new Vector3(), carpal: new Vector3(), fetlock: new Vector3(),
    toeDir: new Vector3(), load: 0, wasStance: true, plantedAt: new Vector3(), swingH: 0.06, plantT: 0,
  }));

  // spine (world) sampled for the skin
  private readonly ctrl: Vector3[] = Array.from({ length: 16 }, () => new Vector3());
  readonly F = new Vector3(0, 0, 1);
  readonly L = new Vector3(1, 0, 0);

  constructor(world: PhenWorld) {
    this.world = world;
    this.buildTopology();
    const skinMat = phenSkinMaterial();
    this.skin = new Mesh(this.geo, skinMat);
    this.skin.castShadow = true;
    this.skin.receiveShadow = true;
    this.skin.frustumCulled = false;
    this.fur = new InstancedMesh(this.geo, phenFurMaterial(), N_SHELL);
    for (let i = 0; i < N_SHELL; i++) this.fur.setMatrixAt(i, new Matrix4());
    this.fur.frustumCulled = false;
    this.fur.castShadow = false;
    this.fur.receiveShadow = true;
    const eg = new SphereGeometry(1, 24, 16);
    eg.scale(0.007, 0.006, 0.010);   // shallow cornea inside the sculpted socket
    for (let i = 0; i < 2; i++) {
      const e = new Mesh(eg, eyeMaterial());
      e.castShadow = false;
      this.eyes.push(e);
      this.group.add(e);
    }
    this.group.add(this.skin, this.fur);
  }

  resetStats() { this.stats = { slip: 0, reach: 0, minClear: 9, flight: 0, gallopT: 0, reachAt: '', clearAt: '' }; }

  // --------------------------------------------------------------------------- placement
  place(p: Vector3, yaw: number) {
    this.root.set(p.x, 0, p.z);
    this.heading = yaw;
    this.time = 0; this.airTime = 0; this.events.length = 0; // a run's gait phase no longer depends on what ran before
    this.speed = 0; this.targetSpeed = 0; this.yawRate = 0; this.maxTurn = null;
    this.goal = null; this.faceYaw = null;
    this.phase = 0; this.gw = { walk: 0, trot: 0, gallop: 0 };
    this.pitch = 0; this.wPitch = 0; this.vy = 0; this.roll = 0; this.flex = 0; this.yInt = 0; this.yTPrev = NaN; this.vyT = 0;
    this.frame();
    this.rootY = this.rideTarget();
    for (let i = 0; i < 4; i++) {
      const leg = this.legs[i];
      this.neutralFoot(i, leg.foot);
      leg.planted = true; leg.swingT = 0; leg.wasStance = true; leg.plantedAt.copy(leg.foot); leg.plantT = 0;
    }
    this.pitch = this.slopePitch();
    this.solveLegs(0);
    this.writeSkin();
    this.resetStats();
  }

  private frame() {
    this.F.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    this.L.crossVectors(UP, this.F).normalize();
  }

  /** smooth terrain under the shoulders and hips (the feet find rocks / roots themselves) */
  private girdleGround(front: boolean) {
    const x = front ? 0.30 : -0.36;
    return this.world.groundY(this.root.x + this.F.x * x, this.root.z + this.F.z * x);
  }
  slopeAhead() {
    const current = this.girdleGround(true);
    const ahead = this.world.groundY(this.root.x + this.F.x * 1.3, this.root.z + this.F.z * 1.3);
    return ahead - current;
  }
  private slopePitch() { return Math.atan2(this.girdleGround(true) - this.girdleGround(false), 0.66); }

  /** wanted dorsal-root height: terrain under the girdles + standing height, lower at speed (flexed limbs) and
   *  on steep slopes (both ends crouch so the downhill legs can reach) */
  private rideTarget() {
    const gw = this.gw, sum = Math.max(1e-3, gw.walk + gw.trot + gw.gallop);
    const crouch = (gw.trot * 0.012 + gw.gallop * 0.035) / Math.max(1, sum);
    const gF = this.girdleGround(true), gH = this.girdleGround(false);
    const slope = Math.abs(gF - gH) / 0.66;
    return 0.5 * (gF + gH) + STAND_H - crouch - 0.10 * Math.min(1, slope);
  }

  /** Body-local (x fwd, y up from the root, z left) -> world, with pitch about the root and roll. */
  toWorld(x: number, y: number, z: number, out: Vector3) {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const xr = x * cp - y * sp, yr = x * sp + y * cp;
    const cr = Math.cos(this.roll), sr = Math.sin(this.roll);
    const zr = z * cr - yr * sr, yy = z * sr + yr * cr;
    return out.set(this.root.x, this.rootY, this.root.z).addScaledVector(this.F, xr).addScaledVector(this.L, zr).setY(this.rootY + yy);
  }

  /** every planted hoof still within 0.985 of its limb's reach from its girdle joint */
  private plantedReachOk(): boolean {
    for (let i = 0; i < 4; i++) {
      const leg = this.legs[i], d = LEGS[i];
      if (!leg.planted) continue;
      const R = (d.l1 + d.l2 + d.meta + d.past) * 0.985;
      this.toWorld(d.ax, d.ay, d.az, _v);
      if (_v.distanceTo(leg.foot) > R) return false;
    }
    return true;
  }

  /** neutral hoof spot under the joint (feet straight under the shoulders / hips: parasagittal) */
  private neutralFoot(i: number, out: Vector3) {
    const d = LEGS[i];
    out.set(this.root.x, 0, this.root.z).addScaledVector(this.F, d.ax + (d.front ? 0.025 : 0.04)).addScaledVector(this.L, d.az * 1.08);
    out.y = this.world.surfaceY(out.x, out.z);
    return out;
  }

  /** after restoreState (frame back-step): rebuild the skin from the restored root / legs */
  refreshAfterRestore() { this.frame(); this.writeSkin(); }

  // --------------------------------------------------------------------------- update
  update(dt: number) {
    if (dt <= 0) return;
    this.time += dt;
    this.steer(dt);
    // gait weights from speed (Froude: walk -> trot ~1.7 m/s, trot -> gallop ~3.8 m/s at 0.57 m hips)
    const v = this.speed;
    const moving = v > 0.05;
    const wWalk = moving ? 1 - smoothstep(1.45, 1.95, v) : 0;
    const wGal = smoothstep(3.5, 4.2, v);
    const wTrot = moving ? (1 - wWalk) * (1 - wGal) : 0;
    const k = Math.min(1, dt * 5);
    this.gw.walk += (wWalk - this.gw.walk) * k;
    this.gw.trot += (wTrot - this.gw.trot) * k;
    this.gw.gallop += (wGal - this.gw.gallop) * k;
    const gw = this.gw;
    const sum = gw.walk + gw.trot + gw.gallop;
    this.gait = !moving || sum < 0.2 ? 'stand' : gw.gallop > 0.5 ? 'gallop' : gw.trot > 0.5 ? 'trot' : 'walk';
    if (sum > 1e-3) {
      this.freq = (gw.walk * gaitFreq('walk', v) + gw.trot * gaitFreq('trot', v) + gw.gallop * gaitFreq('gallop', v)) / sum;
      this.duty = (gw.walk * gaitDuty('walk', v) + gw.trot * gaitDuty('trot', v) + gw.gallop * gaitDuty('gallop', v)) / sum;
    } else { this.freq = 0; this.duty = 0.65; }
    if (moving) this.phase = wrap01(this.phase + this.freq * dt);

    this.planFeet(dt, moving);
    // trunk dynamics in substeps (force profiles are smooth; 240 Hz is plenty)
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / n;
    for (let i = 0; i < n; i++) this.integrate(h, moving);
    this.solveLegs(dt);
    this.writeSkin();
    // brisket contact: in the gallop's fore-stance the trunk pitches nose-down and the deep keeled chest (s ~0.58)
    // can reach the bank. The ground pushes back: lift the trunk by the deficit (no downward speed into it) and
    // re-pose, so the skin never enters the terrain. Rare (a few frames per bound), so the second pass is cheap.
    const mc0 = this.minClearance();
    if (mc0 < CHEST_CLEAR) {
      // ...but never past a planted limb's reach (the stance hoof stays put; reach <= 0.99 of the limb)
      let slack = CHEST_CLEAR - mc0;
      for (let i = 0; i < 4; i++) {
        const leg = this.legs[i], d = LEGS[i];
        if (!leg.planted) continue;
        const R = (d.l1 + d.l2 + d.meta + d.past) * 0.985;
        this.toWorld(d.ax, d.ay, d.az, _v);
        const dh = Math.hypot(_v.x - leg.foot.x, _v.z - leg.foot.z);
        slack = Math.min(slack, dh >= R ? 0 : Math.max(0, Math.sqrt(R * R - dh * dh) - (_v.y - leg.foot.y)));
      }
      this.rootY += slack;
      this.vy = Math.max(this.vy, 0);
      this.solveLegs(dt);
      this.writeSkin();
      // what the reach would not allow as a lift goes into pitch about the root (the grounded end rises, the other
      // girdle drops a little), again only as far as the planted hooves allow
      const mc1 = this.minClearance();
      if (mc1 < CHEST_CLEAR) {
        const rear = this.minClearS > 0.85;
        const dp = (rear ? -1 : 1) * (CHEST_CLEAR - mc1) / 0.42;
        const p0 = this.pitch;
        for (const k of [1, 0.6, 0.3]) {
          this.pitch = p0 + dp * k;
          if (this.plantedReachOk()) break;
          this.pitch = p0;
        }
        if (this.pitch !== p0) { this.wPitch *= 0.5; this.solveLegs(dt); this.writeSkin(); }
      }
    }
    // stats
    let air = true;
    for (const l of this.legs) {
      if (l.planted) { air = false; this.stats.slip = Math.max(this.stats.slip, l.foot.distanceTo(l.plantedAt)); }
    }
    this.airborne = air;
    this.airTime = air ? this.airTime + dt : 0;
    if (this.gait === 'gallop') { this.stats.gallopT += dt; if (air) this.stats.flight += dt; }
    const mc = this.minClearance();
    if (mc < this.stats.minClear) { this.stats.minClear = mc; this.stats.clearAt = `t${this.time.toFixed(2)} s${this.minClearS.toFixed(2)} ${this.gait} p${this.pitch.toFixed(2)}`; }
  }

  private steer(dt: number) {
    let wantYaw = this.heading;
    let vWant = this.targetSpeed;
    if (this.goal) {
      const dx = this.goal.x - this.root.x, dz = this.goal.z - this.root.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) wantYaw = Math.atan2(dx, dz);
      if (this.arrive) { vWant = Math.min(vWant, 0.3 + dist * 1.6); if (dist < 0.12) vWant = 0; }
    }
    if (this.faceYaw !== null && vWant < 0.05) wantYaw = this.faceYaw;
    let dy = wantYaw - this.heading;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    // turn rate limited by speed (lateral grip ~0.6 g at speed); standing turns are slow pivots
    const lim = this.speed < 0.2 ? 0.8 : Math.min(2.6, (0.8 * G) / Math.max(0.6, this.speed));
    const maxRate = this.maxTurn ?? lim;
    const rateWant = Math.max(-maxRate, Math.min(maxRate, dy * 3.2));
    this.yawRate += (rateWant - this.yawRate) * Math.min(1, dt * 7);
    this.heading += this.yawRate * dt;
    if (Math.abs(dy) > 0.7 && this.maxTurn === null) vWant = Math.min(vWant, 2.0);
    const acc = vWant > this.speed ? 5.0 : 6.5;   // m/s^2: bolting acceleration / braking
    this.speed += Math.max(-acc * dt, Math.min(acc * dt, vWant - this.speed));
    this.speed = Math.max(0, this.speed);
    this.frame();
    this.root.addScaledVector(this.F, this.speed * dt);
    // lean into turns (centripetal) + a small support-side sway in the symmetric gaits
    const rollT = -Math.atan((this.speed * this.yawRate) / G) * 0.5
      + Math.sin(this.phase * Math.PI * 2) * 0.03 * (this.gw.walk + 0.5 * this.gw.trot);
    this.roll += (rollT - this.roll) * Math.min(1, dt * 6);
  }

  private legPhase(i: number) {
    const gw = this.gw;
    let sx = 0, sy = 0;
    for (const [w, off] of [[gw.walk, OFF.walk[i]], [gw.trot, OFF.trot[i]], [gw.gallop, OFF.gallop[i]]] as [number, number][]) {
      sx += w * Math.cos(off * Math.PI * 2);
      sy += w * Math.sin(off * Math.PI * 2);
    }
    const off = sx * sx + sy * sy > 1e-8 ? Math.atan2(sy, sx) / (Math.PI * 2) : OFF.walk[i];
    return wrap01(this.phase - off);
  }

  /**
   * Trunk vertical + pitch from the ground forces. Each loaded hoof pushes with its share of the body weight shaped
   * as a half-sine over its stance (area matched so the stride-average force is exactly m g), so short gallop
   * stances give big peaks and the flight phases between them are ballistic. Posture muscles add a weak spring
   * toward the terrain-following ride height (keeps the integration from drifting) and angular damping.
   */
  private integrate(h: number, moving: boolean) {
    const gw = this.gw;
    const sum = gw.walk + gw.trot + gw.gallop;
    const wMove = moving ? Math.min(1, sum) : 0;
    let Fy = 0, Tq = 0;
    // static support (standing): planted legs share the weight
    let planted = 0, shareP = 0;
    for (let i = 0; i < 4; i++) if (this.legs[i].planted) { planted++; shareP += SHARE[i]; }
    const cp = Math.cos(this.pitch);
    for (let i = 0; i < 4; i++) {
      const leg = this.legs[i], d = LEGS[i];
      if (!leg.planted) { leg.load = 0; continue; }
      const stat = shareP > 0 ? SHARE[i] / shareP : 0;
      // stance progress from the real touch-down (expected stance time duty / f)
      const stanceT = this.freq > 0 ? this.duty / this.freq : 1;
      const us = Math.min(1, (this.time - leg.plantT) / stanceT);
      const prof = (Math.PI / (2 * this.duty)) * Math.sin(Math.PI * us);
      // walks barely bounce (stiff vaulting legs, overlapping support): use half the dynamic swing there
      const dyn = wMove * (gw.walk * 0.45 + gw.trot * 0.9 + gw.gallop) / Math.max(1e-3, sum);
      const f = MASS * G * ((1 - dyn) * stat + dyn * SHARE[i] * prof);
      leg.load = f;
      Fy += f;
      Tq += f * d.ax * cp;
    }
    // with hooves down at both ends the animal shares the load to hold the trunk (statically indeterminate):
    // only one-ended support (gallop: hinds alone, then fores alone) pitches the body
    let fr = false, hd = false;
    for (let i = 0; i < 4; i++) if (this.legs[i].planted) { if (LEGS[i].front) fr = true; else hd = true; }
    if (fr && hd) Tq = 0;
    // posture: weak spring-damper toward the ride height / slope pitch (natural freq ~1.1 Hz, zeta 0.75)
    const yT = this.rideTarget();
    // the ground under the girdles rises / falls as the animal runs over the bank: damp relative to that rate
    if (Number.isFinite(this.yTPrev)) this.vyT += (Math.max(-4, Math.min(4, (yT - this.yTPrev) / h)) - this.vyT) * Math.min(1, h * 20);
    this.yTPrev = yT;
    const kY = MASS * (2 * Math.PI * 1.1) ** 2, cY = 2 * 0.75 * Math.sqrt(kY * MASS);
    Fy += kY * (yT - this.rootY) - cY * (this.vy - this.vyT);
    this.yInt = Math.max(-0.08, Math.min(0.08, this.yInt + (yT - this.rootY) * h));
    Fy += kY * 1.6 * this.yInt;
    const pT = this.slopePitch() + (gw.gallop * -0.03) / Math.max(1, sum);
    const kP = INERTIA * (2 * Math.PI * 1.3) ** 2, cP = 2 * 0.7 * Math.sqrt(kP * INERTIA);
    Tq += kP * (pT - this.pitch) - cP * this.wPitch;
    this.vy += (Fy / MASS - G) * h;
    this.wPitch += (Tq / INERTIA) * h;
    this.rootY += this.vy * h;
    this.pitch += this.wPitch * h;
    if (planted === 0 && !moving) { this.vy = 0; }
    // hard limits: belly never in the ground, hooves always within reach
    const g = 0.5 * (this.girdleGround(true) + this.girdleGround(false));
    const lo = this.rideTarget() - 0.10, hi = g + STAND_H + 0.09;
    if (this.rootY < lo) { this.rootY = lo; this.vy = Math.max(0, this.vy); }
    if (this.rootY > hi) { this.rootY = hi; this.vy = Math.min(0, this.vy); }
    this.pitch = Math.max(-0.6, Math.min(0.6, this.pitch));
    // a planted hoof holds the trunk: the joint can never be lifted (or pitched) beyond the limb's length
    for (let i = 0; i < 4; i++) {
      const leg = this.legs[i], d = LEGS[i];
      if (!leg.planted) continue;
      const R = (d.l1 + d.l2 + d.meta + d.past) * 0.99;
      this.toWorld(d.ax, d.ay, d.az, _v);
      const dh = Math.hypot(_v.x - leg.foot.x, _v.z - leg.foot.z);
      if (dh >= R) continue;                  // too far behind / ahead: planFeet lifts it
      const dvMax = Math.sqrt(R * R - dh * dh), dv = _v.y - leg.foot.y;
      if (dv > dvMax) {
        const e = dv - dvMax;
        // split the correction: lower the trunk and pitch the girdle end down toward the hoof
        this.rootY -= e * 0.6;
        this.pitch += (d.ax > 0 ? -1 : 1) * (e * 0.4) / Math.abs(d.ax);
        this.vy = Math.min(this.vy, this.vyT);
        this.wPitch *= 0.5;
      }
    }
  }

  // --------------------------------------------------------------------------- feet
  /** Where hoof i should land if it touched down after `tRem` seconds: the joint's predicted position (speed and
   *  turn rate held) plus half the coming stance sweep ahead of it. */
  private predictLanding(i: number, tRem: number, out: Vector3) {
    const d = LEGS[i];
    const dpsi = this.yawRate * tRem;
    const hm = this.heading + dpsi * 0.5, ht = this.heading + dpsi;
    const travel = this.speed * tRem;
    const sweep = this.freq > 0 ? (this.speed * this.duty) / this.freq : 0;
    const fx = Math.sin(ht), fz = Math.cos(ht);     // forward at touch-down
    const lx = fz, lz = -fx;                        // left = up x forward
    const ax = d.ax + (d.front ? 0.025 : 0.04) + sweep * 0.5;
    out.set(this.root.x + Math.sin(hm) * travel, 0, this.root.z + Math.cos(hm) * travel);
    out.x += fx * ax + lx * d.az * 1.08;
    out.z += fz * ax + lz * d.az * 1.08;
    out.y = this.world.surfaceY(out.x, out.z);
    return out;
  }

  /** recent lift / plant events (debug probes) */
  readonly events: string[] = [];
  private ev(msg: string) { this.events.push(`${this.time.toFixed(2)} ${msg}`); if (this.events.length > 400) this.events.shift(); }

  private liftLeg(i: number, dur: number, why = 'clock') {
    const leg = this.legs[i];
    this.ev(`lift${i} ${why} r${(leg.foot.distanceTo(leg.joint)).toFixed(3)} dur${dur.toFixed(2)} ${this.gait} v${this.speed.toFixed(2)}`);
    leg.planted = false;
    leg.lift.copy(leg.foot);
    leg.swingT = 0;
    leg.swingDur = Math.max(0.09, dur);
    this.predictLanding(i, leg.swingDur, leg.land);
    const gw = this.gw, sum = Math.max(1e-3, gw.walk + gw.trot + gw.gallop);
    leg.swingH = (gw.walk * 0.05 + gw.trot * 0.085 + gw.gallop * 0.12) / sum + (this.speed < 0.05 ? 0.045 : 0);
  }

  /** Hoof placement: planted hooves never move; swing legs fly a timed arc to a landing re-aimed during the first
   *  60 % of the swing (speed / heading changes), then locked so the touch-down is clean. */
  private planFeet(dt: number, moving: boolean) {
    const stepT = this.freq > 0 ? 1 / this.freq : 1;
    for (let i = 0; i < 4; i++) {
      const d = LEGS[i], leg = this.legs[i];
      const p = this.legPhase(i);
      const stance = p < this.duty;
      // joint now (for the reach test)
      this.toWorld(d.ax, d.ay, d.az, leg.joint);
      const reach = d.l1 + d.l2 + d.meta + d.past;
      if (leg.planted) {
        // lift when the clock says swing, after most of a stance on the ground, keeping enough hooves down
        const gw = this.gw, gs = Math.max(1e-3, gw.walk + gw.trot + gw.gallop);
        const minDown = Math.round((gw.walk * 2 + gw.trot * 1) / gs);
        const down = this.legs.reduce((n, l) => n + (l.planted ? 1 : 0), 0);
        if (moving && !stance && this.time - leg.plantT > 0.75 * this.duty * stepT && down - 1 >= minDown) this.liftLeg(i, (1 - this.duty) * stepT);
        else if (moving && leg.foot.distanceTo(leg.joint) > reach * 0.995 && this.time - leg.plantT > 0.05) {
          // dragged too far behind (gait change, braking): lift early
          this.liftLeg(i, Math.min(0.3, (1 - this.duty) * stepT), 'reach');
        } else if (moving && this.time - leg.plantT > 0.02
          && _c.copy(leg.joint).addScaledVector(this.F, this.speed * dt).setY(leg.joint.y + this.vy * dt).distanceTo(leg.foot) > reach * 0.998) {
          // ...or before this frame's travel would stretch it past its reach (free roam's flee: 1.008 in the trunk step)
          this.liftLeg(i, Math.min(0.3, (1 - this.duty) * stepT), 'reach+');
        }
      } else {
        leg.swingT += dt;
        const u = Math.min(1, leg.swingT / leg.swingDur);
        if (u < 0.85 && moving) {
          this.predictLanding(i, leg.swingDur - leg.swingT, _a);
          leg.land.lerp(_a, Math.min(1, dt * 25));
        }
        // forward travel leads the lift (the hoof leaves backward-up first, then swings through)
        const e = u * u * (3 - 2 * u);
        leg.foot.lerpVectors(leg.lift, leg.land, e);
        const arc = Math.sin(Math.PI * Math.min(1, u * 1.08)) ** 0.8;
        leg.foot.y = Math.max(leg.foot.y, this.world.surfaceY(leg.foot.x, leg.foot.z)) + Math.max(0, arc) * leg.swingH;
        // a swinging hoof stays within the limb's reach (it is carried by the leg, not the ground)
        _b.subVectors(leg.foot, leg.joint);
        const lim = reach * 0.97;
        if (_b.length() > lim && u < 0.98) leg.foot.copy(leg.joint).addScaledVector(_b.normalize(), lim);
        if (u >= 1) {
          // touch down only where the limb can carry weight: pull an over-long landing in toward the joint
          for (let it = 0; it < 4 && leg.land.distanceTo(leg.joint) > reach * 0.95; it++) {
            leg.land.lerp(_b.set(leg.joint.x, leg.land.y, leg.joint.z), 0.35);
            leg.land.y = this.world.surfaceY(leg.land.x, leg.land.z);
          }
          leg.foot.copy(leg.land);
          leg.planted = true;
          leg.plantT = this.time;
          this.ev(`plant${i} r${leg.land.distanceTo(leg.joint).toFixed(3)}`);
          leg.foot.copy(leg.land);
          leg.plantedAt.copy(leg.foot);
        }
      }
      if (!moving && leg.planted) {
        // standing: re-step a hoof that ended far from neutral (one at a time)
        this.neutralFoot(i, _b);
        if (leg.foot.distanceTo(_b) > 0.09 && !this.legs.some((l) => !l.planted)) {
          this.liftLeg(i, 0.3, 'restep');
          leg.land.copy(_b);
        }
      } else if (!moving && !leg.planted && leg.swingT < 0.02) {
        this.neutralFoot(i, leg.land);
      }
      leg.wasStance = stance || !moving;
      if (leg.planted) leg.swingT = -1;
    }
  }

  // --------------------------------------------------------------------------- legs (IK)
  private solveLegs(_dt: number) {
    const torsoUp = this.toWorld(0, 1, 0, new Vector3()).sub(this.toWorld(0, 0, 0, _v)).normalize();
    const torsoRoot = new Vector3(this.root.x, this.rootY, this.root.z);
    for (let i = 0; i < 4; i++) {
      const d = LEGS[i], leg = this.legs[i];
      // the pelvis rides forward / back with lumbar flexion (gallop gather / extension)
      const fx = d.front ? 0 : 0.04 * this.flex;
      this.toWorld(d.ax + fx, d.ay + (d.front ? 0 : 0.015 * this.flex), d.az, leg.joint);
      // a swinging hoof is carried by the limb: never beyond its reach after the trunk moved this step
      if (!leg.planted) { _a.subVectors(leg.foot, leg.joint); const lim = (d.l1 + d.l2 + d.meta + d.past) * 0.985; if (_a.length() > lim) leg.foot.copy(leg.joint).addScaledVector(_a.normalize(), lim); }
      this.toWorld(d.tx + fx, d.ty, d.tz, leg.top);
      const reachMax = d.l1 + d.l2 + d.meta + d.past;
      // swing fold 0..1 (distal limb tucks mid-swing)
      const u = leg.planted ? 0 : Math.min(1, Math.max(0, leg.swingT) / leg.swingDur);
      const fold = leg.planted ? 0 : Math.sin(Math.PI * Math.min(1, u * 1.1)) ** 0.7;
      const loadN = Math.min(1.6, leg.load / (SHARE[i] * MASS * G));
      // pastern: ~50 deg off the ground standing, sinks (fetlock dorsiflexes) under load; hoof flips back in swing
      const elev = 0.88 - 0.22 * Math.min(1, loadN * 0.6) + 1.1 * fold;
      for (let attempt = 0; attempt < 3; attempt++) {
        leg.fetlock.copy(leg.foot).addScaledVector(this.F, -d.past * Math.cos(elev)).addScaledVector(UP, d.past * Math.sin(elev));
        // metapodial: in stance the column pivots over the hoof toward the joint (inverted pendulum); front cannon
        // ~vertical, hind cannon leans forward-down from the hock. Swing: carpus folds (cannon back-up), hock flexes.
        _a.subVectors(leg.joint, leg.fetlock).normalize();
        if (d.front) {
          const tilt = 0.06 - 1.25 * fold;   // + = top of the cannon ahead of the fetlock
          _b.copy(UP).multiplyScalar(Math.cos(tilt)).addScaledVector(this.F, Math.sin(tilt));
          _b.lerp(_a, 0.45 * (1 - fold)).normalize();
        } else {
          const tilt = -0.30 - 0.55 * fold;  // hock behind the fetlock
          _b.copy(UP).multiplyScalar(Math.cos(tilt)).addScaledVector(this.F, Math.sin(tilt));
          _b.lerp(_a, 0.35 * (1 - fold)).normalize();
        }
        leg.carpal.copy(leg.fetlock).addScaledVector(_b, d.meta);
        // if the upper pair cannot reach that carpus / hock, bend at it instead (keeps the hoof where it is planted)
        if (leg.carpal.distanceTo(leg.joint) > d.l1 + d.l2 - 2e-3) {
          _c.copy(this.F).multiplyScalar(d.front ? 1 : -1);
          _d.copy(leg.fetlock);
          solveTwoBone(leg.joint, _d, d.l1 + d.l2 - 3e-3, d.meta, _c, leg.carpal);
          if (_d.distanceTo(leg.fetlock) > 1e-4) {
            // even straight the limb is short: the fetlock follows (pastern stretches visually by < 1 cm, counted in stats)
            leg.fetlock.copy(_d);
          }
        }
        // A tucked wrist/hock must remain below the brisket/abdomen. On the rising bank the old swing arc lifted
        // the distal limb into the torso, where it emerged as a small disconnected patch on the shoulder.
        // Lower only the airborne hoof, retaining terrain clearance and the limb's reach, then resolve the chain.
        const x = _a.subVectors(leg.carpal, torsoRoot).dot(this.F);
        const high = _a.subVectors(leg.carpal, leg.joint).dot(torsoUp) + (d.front ? 0.14 : 0.18);
        if (leg.planted || x < -0.48 || x > 0.42 || high <= 0 || attempt === 2) break;
        const horizontal = Math.hypot(leg.foot.x - leg.joint.x, leg.foot.z - leg.joint.z);
        const reachFloor = leg.joint.y - Math.sqrt(Math.max(0, (reachMax * 0.985) ** 2 - horizontal ** 2));
        const floor = Math.max(this.world.surfaceY(leg.foot.x, leg.foot.z) + 0.018, reachFloor);
        const drop = Math.min(high / Math.max(0.5, torsoUp.y), Math.max(0, leg.foot.y - floor));
        if (drop < 1e-5) break;
        leg.foot.y -= drop;
      }
      const rr = leg.foot.distanceTo(leg.joint) / reachMax;
      if (rr > this.stats.reach) { this.stats.reach = rr; this.stats.reachAt = `t${this.time.toFixed(2)} leg${i} ${leg.planted ? 'P' : 'S'} ${this.gait} v${this.speed.toFixed(1)} y${(this.rootY - this.girdleGround(true)).toFixed(2)}`; }
      // elbow points back, stifle forward, both a touch outward
      const pole = _c.copy(this.F).multiplyScalar(d.front ? -1 : 1).addScaledVector(this.L, d.side * 0.12);
      _d.copy(leg.carpal);
      solveTwoBone(leg.joint, _d, d.l1, d.l2, pole, leg.knee);
      leg.toeDir.copy(this.F);
    }
  }

  // --------------------------------------------------------------------------- skeleton -> spine curve
  /** Dorsal line control points (world) from the nose to the tail tip. */
  private buildSpine() {
    const t = this.time, gw = this.gw;
    const sum = Math.max(1e-3, gw.walk + gw.trot + gw.gallop);
    const moving = this.speed > 0.05 && gw.walk + gw.trot + gw.gallop > 0.2;
    const gal = moving ? gw.gallop / sum : 0, trot = moving ? gw.trot / sum : 0, walk = moving ? gw.walk / sum : 0;
    const ph = this.phase * Math.PI * 2;
    // lumbar flexion: gathered (flexed) late in the gathered suspension as the hinds reach under the belly
    // (phase ~0.92, just before the trailing hind lands), extended during the fore stance (~0.42); a little in trot
    const flexT = Math.cos(ph - 0.92 * Math.PI * 2) * gal * 1.0 + Math.cos(ph * 2) * trot * 0.15;
    this.flex += (flexT - this.flex) * 0.5;
    // neck: walk nod (2 per stride, low at each fore footfall), gallop neck dips through the fore stance and
    // rises in the suspension, head lowered to drink; the head stays steadier than the neck (gaze stabilisation)
    const nod = Math.cos(ph * 2 - 0.25 * Math.PI * 4) * 0.045 * walk - Math.cos(ph - 0.58 * Math.PI * 2) * 0.13 * gal
      - Math.cos(ph * 2) * 0.02 * trot;
    let neckA = 0.74 - 0.40 * gal - 0.12 * trot - 0.04 * walk - 1.05 * this.headDown + nod - this.pitch * 0.7;
    const headA = -1.18 + 0.56 * gal + 0.22 * trot + 0.08 * walk + 0.18 * this.headDown - nod * 0.7 + 0.05 * Math.sin(t * 0.7);
    // tail: low and curving at rest, streamed out at speed; lags the trunk's vertical motion (inertia)
    const tailA = -0.62 + 0.46 * gal + 0.30 * trot + 0.08 * walk - this.vy * 0.12 + Math.sin(ph) * 0.07 * gal;
    const tailSway = Math.sin(t * 1.3) * 0.1 * (1 - gal) + Math.sin(ph) * 0.12 * (walk + trot) - this.yawRate * 0.22;
    // trunk: hips -> withers; rump a little higher than the withers, loins arched (more when gathered)
    const hipX = -0.36 + 0.04 * this.flex, witX = 0.30;
    const arch = 0.062 + 0.03 * this.flex;
    const pts: [number, number, number][] = [];
    const tailPts: [number, number, number][] = [];
    // tail tip clear of the ground: lift the whole tail if the tip would drag
    let tailLift = 0;
    for (let it = 0; it < 3; it++) {
      let x = hipX - 0.08, y = 0.012, a = tailA + tailLift;
      // every tail joint, not only the tip: over a deadfall the mid tail is what clips the log (free roam, -0.09 m)
      let low = -1;
      for (let k = 0; k < 4; k++) {
        a += (k > 0 ? 0.26 : 0) * (1 - 0.6 * gal); x -= Math.cos(a) * 0.145; y += Math.sin(a) * 0.145;
        this.toWorld(x, y, 0, _v);
        low = Math.max(low, this.world.surfaceY(_v.x, _v.z) + 0.04 - _v.y);
      }
      if (low <= 0) break;
      tailLift += Math.min(0.4, low / 0.5);
    }
    let tx = hipX - 0.08, ty = 0.012, ang = tailA + tailLift;
    tailPts.push([tx, ty, 0]);
    for (let k = 0; k < 4; k++) {
      const segL = 0.145;
      ang += (k > 0 ? 0.26 : 0) * (1 - 0.6 * gal);   // low arc, tip curving up (board P1a / P5a)
      tx -= Math.cos(ang) * segL; ty += Math.sin(ang) * segL;
      tailPts.push([tx, ty, tailSway * (k + 1) * (k + 1) * 0.05]);
    }
    const nb: [number, number] = [witX + 0.06, -0.01];
    // muzzle never into the ground (galloping uphill the neck compensation would push it in): lift the neck
    // (the chin hangs ~0.03 m under the dorsal nose point; the head can dip a further ~0.01 m through the
    // Catmull-Rom skin between control points)
    for (let it = 0; it < 5; it++) {
      const ox = nb[0] + Math.cos(neckA) * 0.24, oy = nb[1] + Math.sin(neckA) * 0.24;
      this.toWorld(ox + Math.cos(neckA + headA) * HEAD_LEN, oy + Math.sin(neckA + headA) * HEAD_LEN, 0, _v);
      const low = this.world.surfaceY(_v.x, _v.z) + 0.065 + (this.headDown > 0.5 ? -0.03 : 0) - _v.y;
      if (low <= 0) break;
      neckA += Math.min(0.5, low / 0.35);
    }
    const occ: [number, number] = [nb[0] + Math.cos(neckA) * 0.24, nb[1] + Math.sin(neckA) * 0.24];
    const midN: [number, number] = [nb[0] + Math.cos(neckA + 0.12) * 0.14, nb[1] + Math.sin(neckA + 0.12) * 0.14 + 0.012];
    const nose: [number, number] = [occ[0] + Math.cos(neckA + headA) * HEAD_LEN, occ[1] + Math.sin(neckA + headA) * HEAD_LEN];
    const snoutMid: [number, number] = [occ[0] + Math.cos(neckA + headA) * HEAD_LEN * 0.5, occ[1] + Math.sin(neckA + headA) * HEAD_LEN * 0.5];
    const hy = this.headYaw;
    pts.push([nose[0], nose[1], Math.sin(hy) * 0.2]);
    pts.push([snoutMid[0], snoutMid[1], Math.sin(hy) * 0.1]);
    pts.push([occ[0], occ[1], Math.sin(hy) * 0.03]);
    pts.push([midN[0], midN[1], 0]);
    pts.push([nb[0], nb[1] + 0.012, 0]);
    pts.push([witX - 0.05, 0.010, 0]);
    pts.push([(witX + hipX) * 0.5 - 0.11, arch, 0]);   // peak over the loins (board: back highest at the loins / croup)
    pts.push([hipX + 0.08, 0.026 + 0.01 * this.flex, 0]);
    pts.push([hipX - 0.03, 0.02, 0]);
    for (const p of tailPts.slice(1)) pts.push(p);
    const kappa = this.speed > 0.2 ? this.yawRate / Math.max(0.5, this.speed) : this.yawRate * 0.4;
    for (let i = 0; i < pts.length; i++) {
      const [x, y, z] = pts[i];
      this.toWorld(x, y, z + 0.5 * kappa * x * x * 0.6, this.ctrl[i]);
    }
    this.ctrlN = pts.length;
  }
  private ctrlN = 0;

  // --------------------------------------------------------------------------- skin
  private dense: Vector3[] = [];
  private static readonly RING = 56;
  private readonly ringS = RING_S;
  private readonly nRings = RING_S.length;
  private readonly headRelief = new Float32Array(RING_S.length * (Phenacodus.RING + 1));

  private ringAt(s: number): number {
    let r = 0;
    while (r < this.nRings - 1 && this.ringS[r] < s) r++;
    return r > 0 && s - this.ringS[r - 1] < this.ringS[r] - s ? r - 1 : r;
  }

  /** Catmull-Rom through the control points, resampled by arc length to the anatomical profile length. */
  private sampleSpine(out: Vector3[], outF: Vector3[]) {
    const P = this.ctrl, n = this.ctrlN;
    const dense = this.dense;
    let c = 0;
    const SUB = 10;
    for (let i = 0; i < n - 1; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(n - 1, i + 2)];
      for (let k = 0; k < SUB; k++) {
        const t = k / SUB, t2 = t * t, t3 = t2 * t;
        if (!dense[c]) dense[c] = new Vector3();
        dense[c].set(
          0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
          0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
        );
        c++;
      }
    }
    if (!dense[c]) dense[c] = new Vector3();
    dense[c++].copy(P[n - 1]);
    // arc lengths
    const arcs = [0];
    for (let i = 1; i < c; i++) arcs.push(arcs[i - 1] + dense[i].distanceTo(dense[i - 1]));
    const total = arcs[c - 1];
    // map profile s (0..BODY_S) onto the live curve proportionally (the rig keeps segment lengths ~constant)
    let j = 0;
    for (let r = 0; r < this.nRings; r++) {
      const sa = this.ringS[r] / BODY_S * total;
      while (j < c - 2 && arcs[j + 1] < sa) j++;
      const f = (sa - arcs[j]) / Math.max(1e-6, arcs[j + 1] - arcs[j]);
      out[r].lerpVectors(dense[j], dense[j + 1], Math.max(0, Math.min(1, f)));
      outF[r].subVectors(dense[Math.max(0, j)], dense[Math.min(c - 1, j + 1)]).normalize(); // forward (toward the nose)
    }
  }

  private readonly rp: Vector3[] = RING_S.map(() => new Vector3());
  private readonly rf: Vector3[] = RING_S.map(() => new Vector3());
  private readonly rfS: Vector3[] = RING_S.map(() => new Vector3());

  private buildTopology() {
    const pos: number[] = [], col: number[] = [], coat: number[] = [], fur: number[] = [], idx: number[] = [];
    let vc = 0;
    // flip: the ring's angular direction and the ring order make this strip wind inward (normals and fur shells
    // would point into the body and only its back faces would render): reverse the triangles
    const strip = (rings: number, seg: number, flip = false) => {
      for (let r = 0; r < rings - 1; r++) for (let k = 0; k < seg; k++) {
        const a = vc + r * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1;
        if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
      }
      vc += rings * (seg + 1);
    };
    const R = Phenacodus.RING;
    // body: per vertex coat coords (s, c arc from dorsal midline signed, perimeter, legU) + fur length
    for (let r = 0; r < this.nRings; r++) {
      const s = this.ringS[r];
      const per = this.perimeter(s);
      for (let j = 0; j <= R; j++) {
        const a = j / R;
        this.headRelief[r * (R + 1) + j] = faceRelief(s, Math.acos(Math.cos(a * Math.PI * 2)));
        pos.push(0, 0, 0);
        const ao = 0.6 + 0.4 * Math.cos(a * Math.PI * 2) * 0.5 + 0.2;
        const nose = s < 0.016 ? 0.7 : 0;   // rhinarium only (a 3-ring black disc read as a pig snout)
        col.push(Math.min(1, ao), 0, nose, 1);
        const cSigned = (a <= 0.5 ? a : a - 1) * per;
        coat.push(s, cSigned, per, 0);
        // coat depth: short on the face and tail tip, longest on the back / rump
        const furL = s < 0.03 ? 0 : 0.003 + 0.005 * smoothstep(0.08, 0.5, s) * (1 - 0.5 * smoothstep(1.3, 1.78, s)) * (1 - 0.35 * Math.abs(Math.cos(a * Math.PI * 2) < -0.6 ? 1 : 0));
        fur.push(furL);
      }
    }
    strip(this.nRings, R, true);
    // ears: small cupped shells (2 x 6 rings x 10)
    for (let e = 0; e < 2; e++) {
      for (let r = 0; r < 6; r++) for (let j = 0; j <= 10; j++) {
        pos.push(0, 0, 0); col.push(0.8, 0, 0.0, 1); coat.push(0.2, 0.05, 0.3, 0); fur.push(0.002);
      }
      strip(6, 10, true);
    }
    // legs: tube (LR rings x LS) + hoof caps (3 main, 2 dew)
    for (let i = 0; i < 4; i++) {
      for (let r = 0; r < LEG_R; r++) {
        const u = r / (LEG_R - 1);
        for (let j = 0; j <= LEG_S; j++) {
          pos.push(0, 0, 0); col.push(0.75, 0, 0.5, 1);
          coat.push(0.7 + u * 0.3, (j / LEG_S - 0.5) * 0.2, 0.4, u);
          // same coat depth as the trunk where the limb leaves it, short below the knee / hock
          fur.push(0.006 * (1 - smoothstep(0.15, 0.5, u)) + 0.002);
        }
      }
      strip(LEG_R, LEG_S);
      for (let h = 0; h < 5; h++) {
        for (let r = 0; r < 4; r++) for (let j = 0; j <= 8; j++) {
          pos.push(0, 0, 0); col.push(0.6, 0, 1.0, 1); coat.push(1, 0, 0.3, 1); fur.push(0);
        }
        strip(4, 8);
      }
    }
    // Close the tiny leading ring: a rounded silhouette alone still leaves a visible hole from the front.
    const noseTip = vc;
    pos.push(0, 0, 0); col.push(1, 0, 0.7, 1); coat.push(0, 0, this.perimeter(0), 0); fur.push(0);
    for (let j = 0; j < R; j++) idx.push(noseTip, j, j + 1);
    this.posAttr = new BufferAttribute(new Float32Array(pos), 3);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 4));
    this.geo.setAttribute('aCoat', new BufferAttribute(new Float32Array(coat), 4));
    this.geo.setAttribute('aFur', new BufferAttribute(new Float32Array(fur), 1));
    this.wrapAttr = new BufferAttribute(new Float32Array(pos.length / 3), 1);
    this.geo.setAttribute('aWrap', this.wrapAttr);
    this.geo.setIndex(idx);
  }

  private perimeter(s: number) {
    const w = lerpTab(PROF, s, 1), b = (lerpTab(PROF, s, 2) + lerpTab(PROF, s, 3)) * 0.5;
    return Math.PI * (3 * (w + b) - Math.sqrt((3 * w + b) * (w + 3 * b)));
  }

  // proximal limb capsules (joint -> elbow / stifle) for the trunk wrap, refreshed each writeSkin
  private readonly capJ = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  private readonly capK = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  private readonly capLat = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

  /** signed scaled distance of q outside limb capsule i (< 0 inside) */
  private capOut(i: number, q: Vector3) {
    const d = LEGS[i], J = this.capJ[i], K = this.capK[i], lat = this.capLat[i];
    _e.subVectors(K, J);
    const len2 = _e.lengthSq();
    const t = len2 > 1e-9 ? Math.max(0, Math.min(1, _f.subVectors(q, J).dot(_e) / len2)) : 0;
    _g.copy(J).addScaledVector(_e, t);
    _f.subVectors(q, _g);
    // elliptical capsule (narrow side to side, as the limb tube); radius covers the tube's muscle bulge (x1.12)
    const a = _f.dot(lat);
    const ds = Math.sqrt((a / 0.64) ** 2 + Math.max(0, _f.lengthSq() - a * a));
    // muscle bulge + the limb's own fur (~8 mm) at the hip / shoulder, tapering to the tube's own radius + its
    // short fur at the elbow / stifle (a wider capsule end left a hard 2 cm hem where the free limb leaves the skin)
    return ds - capR(d, t);
  }

  /**
   * The trunk skin wraps the upper arm / thigh (as in the animal: humerus and femur sit inside the body outline,
   * the free limb starts at the elbow / stifle). Smooth union of the trunk and each limb capsule, solved along the
   * vertex's own trunk radial: march out until smin(trunk, capsule, k) >= 0, with the trunk distance taken as the
   * distance travelled. Neighbouring vertices move continuously (no per-vertex fold flaps), the fillet radius k
   * gives the axillary web and the flank fold, and a soft cap keeps rays that run down the limb from sliding far.
   * Returns how much this vertex is wrapped over a limb (0..1: the coat shows flank there, not the belly cream).
   *  P: ring centre, sideS: -sin(theta) (+1 = the trunk's left)
   */
  private wrapLimbs(p: Vector3, P: Vector3, sideS: number): number {
    _n.subVectors(p, P);
    const rl = _n.length();
    if (rl < 1e-6) { this.wrapW = 0; return 0; }
    _n.multiplyScalar(1 / rl);
    let lam = 0, wrap = 0;
    for (let i = 0; i < 4; i++) {
      const sideW = smoothstep(0.0, 0.4, sideS * LEGS[i].side);
      if (sideW <= 0) continue;
      const k = WRAP_K;
      const dc0 = this.capOut(i, p);
      if (dc0 >= k) continue;
      const f = (x: number) => {
        const dc = this.capOut(i, _q.copy(p).addScaledVector(_n, x));
        const h = Math.max(k - Math.abs(x - dc), 0) / k;
        return Math.min(x, dc) - h * h * k * 0.25;
      };
      let lo = 0, hi = 0, ok = false;
      for (let s = 1; s <= 40; s++) { hi = s * 0.005; if (f(hi) >= 0) { ok = true; break; } lo = hi; }
      if (!ok) hi = 0.2;
      else for (let s = 0; s < 7; s++) { const mid = 0.5 * (lo + hi); if (f(mid) >= 0) hi = mid; else lo = mid; }
      // a radial that heads into the capsule tunnels through it to the far side: bound the march by a continuous
      // function of the start distance (fillet only outside, a limited push-out inside, equal at the surface).
      // What is left of the jumps (fillet roots, rays grazing the capsule) is removed by filtering the field.
      const hk = Math.max(k - Math.abs(dc0), 0) / k;
      const bound = dc0 >= 0 ? hk * hk * k * 0.25 : -dc0 * 2.5 + k * 0.25;
      const l = WRAP_MAX * Math.tanh(Math.min(hi, bound) / WRAP_MAX) * sideW;
      if (l > lam) lam = l;
      wrap = Math.max(wrap, sideW * smoothstep(0.004, 0.02, hi));
    }
    this.wrapW = wrap;
    return lam;
  }
  private wrapW = 0;
  private readonly wrapLam = new Float32Array(RING_S.length * (Phenacodus.RING + 1));
  private readonly wrapTmp = new Float32Array(RING_S.length * (Phenacodus.RING + 1));

  /** Displacement field (rings x around): dilate then blur, so the wrap is a continuous bulge with its peaks kept. */
  private filterWrap(f: Float32Array, tmp: Float32Array, rings: number, cols: number) {
    const at = (a: Float32Array, r: number, j: number) => a[Math.max(0, Math.min(rings - 1, r)) * cols + ((j % (cols - 1)) + (cols - 1)) % (cols - 1)];
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 0; r < rings; r++) for (let j = 0; j < cols; j++) {
        let m = 0;
        for (let dr = -1; dr <= 1; dr++) for (let dj = -1; dj <= 1; dj++) m = Math.max(m, at(f, r + dr, j + dj));
        tmp[r * cols + j] = m;
      }
      f.set(tmp);
    }
    for (let pass = 0; pass < 4; pass++) {
      for (let r = 0; r < rings; r++) for (let j = 0; j < cols; j++) {
        tmp[r * cols + j] = 0.4 * at(f, r, j) + 0.15 * (at(f, r - 1, j) + at(f, r + 1, j) + at(f, r, j - 1) + at(f, r, j + 1));
      }
      f.set(tmp);
    }
  }

  private writeSkin() {
    for (let i = 0; i < 4; i++) {
      this.capJ[i].copy(this.legs[i].joint);
      this.capK[i].copy(this.legs[i].knee);
      this.capLat[i].copy(this.L).multiplyScalar(1);
    }
    this.buildSpine();
    this.sampleSpine(this.rp, this.rf);
    // ring frames: where the dorsal line bends tighter than the section is deep (croup -> tail, chest -> neck,
    // poll) rings set square to the local tangent cross on the inside of the bend and fold the skin (a slit
    // between neighbouring rings). Average each ring's forward over a window ~ its own depth.
    for (let r = 0; r < this.nRings; r++) {
      const F = this.rfS[r].set(0, 0, 0);
      for (const [q, weight] of FRAME_WEIGHTS[r]) F.addScaledVector(this.rf[q], weight);
      F.normalize();
    }
    for (let r = 0; r < this.nRings; r++) this.rf[r].copy(this.rfS[r]);
    const out = this.posAttr.array as Float32Array;
    let c = 0;
    const put = (v: Vector3) => { out[c] = v.x; out[c + 1] = v.y; out[c + 2] = v.z; c += 3; };
    const R = Phenacodus.RING;
    const up = _a, lt = _b, p = _c;
    const wrapA = this.wrapAttr.array as Float32Array;
    // body up vector: the trunk's up (pitch / roll) transported along the curve
    const bodyUp = new Vector3();
    this.toWorld(0, 1, 0, bodyUp).sub(this.toWorld(0, 0, 0, _d));
    for (let r = 0; r < this.nRings; r++) {
      const s = this.ringS[r];
      const P = this.rp[r], Fw = this.rf[r];
      up.copy(bodyUp).addScaledVector(Fw, -bodyUp.dot(Fw)).normalize();
      lt.crossVectors(up, Fw).normalize();
      const w = lerpTab(PROF, s, 1), ht = lerpTab(PROF, s, 2), hb = lerpTab(PROF, s, 3), keel = lerpTab(PROF, s, 4);
      const breath = 1 + 0.012 * Math.sin(this.time * (1.6 + this.speed * 0.6)) * smoothstep(0.5, 0.7, s) * (1 - smoothstep(0.95, 1.1, s));
      const yc = (ht - hb) * 0.5, b = (ht + hb) * 0.5;
      for (let j = 0; j <= R; j++) {
        const th = (j / R) * Math.PI * 2;
        const ct = Math.cos(th), st = Math.sin(th);
        let x = -w * st * breath;
        let y = yc + b * ct;
        // keeled chest narrows below, flattened back, slightly flat belly
        if (ct < 0) x *= 1 - keel * 0.45 * ct * ct;
        if (ct > 0.6) y -= (ct - 0.6) * b * 0.12;
        // Recesses and raised rims are part of the skin, so they survive clay lighting and every head pose.
        const relief = this.headRelief[r * (R + 1) + j];
        x -= st * relief;
        y += ct * relief;
        p.copy(P).addScaledVector(lt, x).addScaledVector(up, y);
        const vi = r * (R + 1) + j;
        this.wrapLam[vi] = this.wrapLimbs(p, P, -st);
        wrapA[vi] = this.wrapW;
        put(p);
      }
    }
    // limb wrap: filtered displacement along each vertex's own trunk radial
    this.filterWrap(this.wrapLam, this.wrapTmp, this.nRings, R + 1);
    this.filterWrap(wrapA, this.wrapTmp, this.nRings, R + 1);
    for (let r = 0; r < this.nRings; r++) {
      const P = this.rp[r];
      for (let j = 0; j <= R; j++) {
        const vi = r * (R + 1) + j, o = vi * 3, l = this.wrapLam[vi];
        if (l <= 1e-6) continue;
        _n.set(out[o] - P.x, out[o + 1] - P.y, out[o + 2] - P.z);
        const nl = _n.length();
        if (nl < 1e-6) continue;
        out[o] += _n.x / nl * l; out[o + 1] += _n.y / nl * l; out[o + 2] += _n.z / nl * l;
      }
    }
    // ears
    const occR = this.ringAt(S_OCC);
    const occP = this.rp[occR], occF = this.rf[occR];
    up.copy(bodyUp).addScaledVector(occF, -bodyUp.dot(occF)).normalize();
    lt.crossVectors(up, occF).normalize();
    const flick = Math.max(0, Math.sin(this.time * 9)) * this.earFlick;
    for (let e = 0; e < 2; e++) {
      const sd = e === 0 ? 1 : -1;
      const base = _d.copy(occP).addScaledVector(lt, sd * 0.038).addScaledVector(up, 0.02).addScaledVector(occF, -0.01);
      // ear axis: up, back, out (pricked forward when alert / galloping back)
      const back = 0.5 + 0.6 * this.gw.gallop - 0.4 * this.earFlick;
      const ax = new Vector3().copy(up).multiplyScalar(1).addScaledVector(occF, -back).addScaledVector(lt, sd * (0.45 + flick)).normalize();
      const side = new Vector3().crossVectors(ax, occF).normalize();
      const fwd = new Vector3().crossVectors(side, ax).normalize();
      for (let r = 0; r < 6; r++) {
        const u = r / 5;
        const len = 0.055 * u;
        const wdt = 0.022 * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.12));
        for (let j = 0; j <= 10; j++) {
          const a = (j / 10) * Math.PI * 2;
          // cupped: open toward the front
          const cx = Math.cos(a) * wdt, cy = Math.sin(a) * wdt * (Math.sin(a) > 0 ? 0.35 : 1);
          p.copy(base).addScaledVector(ax, len).addScaledVector(side, cx).addScaledVector(fwd, cy);
          put(p);
        }
      }
    }
    // legs
    for (let i = 0; i < 4; i++) {
      const d = LEGS[i], leg = this.legs[i];
      const chain = [leg.top, leg.joint, leg.knee, leg.carpal, leg.fetlock, leg.foot];
      const rads = d.r;
      for (let r = 0; r < LEG_R; r++) {
        const u = r / (LEG_R - 1);
        // piecewise along the chain by segment
        const f = u * (chain.length - 1);
        const k = Math.min(chain.length - 2, Math.floor(f)), t = f - k;
        p.lerpVectors(chain[k], chain[k + 1], t);
        const dir = _a.subVectors(chain[k + 1], chain[k]).normalize();
        const n1 = _b.copy(this.L).addScaledVector(dir, -this.L.dot(dir));
        if (n1.lengthSq() < 1e-6) n1.crossVectors(dir, UP);
        n1.normalize();
        const n2 = _d.crossVectors(n1, dir).normalize();
        // upper arm / thigh: muscle mass wide fore-aft, narrow side to side, flaring into the trunk
        const lat = k <= 1 ? 0.64 : 1;
        const rr = rads[Math.min(5, k)] + (rads[Math.min(5, k + 1)] - rads[Math.min(5, k)]) * t;
        // muscle belly front of the forearm / gaskin; joint knobs
        const knob = 1 + 0.10 * Math.exp(-(((f - 3) / 0.22) ** 2)) + 0.13 * Math.exp(-(((f - 4) / 0.18) ** 2));
        for (let j = 0; j <= LEG_S; j++) {
          const a = (j / LEG_S) * Math.PI * 2;
          const fl = 1 + 0.12 * Math.max(0, Math.cos(a)) * (k === 1 || k === 2 ? 1 : 0);
          _v.copy(p).addScaledVector(n1, Math.sin(a) * rr * knob * lat).addScaledVector(n2, Math.cos(a) * rr * knob * fl * (k >= 3 ? 1.15 : 1));
          put(_v);
        }
      }
      // hooves: digits III (front centre), II / IV flanking, I / V dewclaws higher up
      const side = _b.crossVectors(UP, this.F).normalize();
      for (let h = 0; h < 5; h++) {
        const off = [0, 1, -1, 2, -2][h];
        const main = Math.abs(off) <= 1;
        const sz = off === 0 ? 1 : main ? 0.78 : 0.42;
        const c0 = new Vector3().copy(leg.foot).addScaledVector(side, off * 0.016).addScaledVector(this.F, (main ? 0.012 : -0.015) - Math.abs(off) * 0.004);
        if (!main) c0.y += 0.035;
        // small blunt hoof: a short dome capped at the toe (the old forward cone read as a claw)
        const HR = [1.0, 0.92, 0.62, 0.04], HF = [0.0, 0.008, 0.014, 0.017];
        for (let r = 0; r < 4; r++) {
          const u = r / 3;
          const rad = 0.013 * sz * HR[r];
          const ctr = new Vector3().copy(c0).addScaledVector(this.F, HF[r] * sz).setY(c0.y + 0.012 * sz * (1 - u * 0.6) + 0.002);
          for (let j = 0; j <= 8; j++) {
            const a = (j / 8) * Math.PI * 2;
            _v.copy(ctr).addScaledVector(side, Math.cos(a) * rad).setY(ctr.y + Math.sin(a) * rad * 0.8);
            put(_v);
          }
        }
      }
    }
    up.copy(bodyUp).addScaledVector(this.rf[0], -bodyUp.dot(this.rf[0])).normalize();
    p.copy(this.rp[0]).addScaledVector(up, (PROF[0][2] - PROF[0][3]) * 0.5).addScaledVector(this.rf[0], 0.002);
    put(p);
    this.posAttr.needsUpdate = true;
    this.wrapAttr.needsUpdate = true;
    this.geo.computeVertexNormals();
    // eyes on the head sides
    const eR = this.ringAt(EYE_S);
    const eP = this.rp[eR], eF = this.rf[eR];
    up.copy(bodyUp).addScaledVector(eF, -bodyUp.dot(eF)).normalize();
    lt.crossVectors(up, eF).normalize();
    // high on the side of the head, sunk into the lids (a full bead on the surface read as a toy's eye)
    const ew = lerpTab(PROF, EYE_S, 1), eh = lerpTab(PROF, EYE_S, 2), ed = lerpTab(PROF, EYE_S, 3);
    const ey = (eh - ed) * 0.5 + (eh + ed) * 0.5 * Math.cos(EYE_THETA);
    for (let e = 0; e < 2; e++) {
      const sd = e === 0 ? 1 : -1;
      this.eyes[e].position.copy(eP).addScaledVector(lt, sd * (ew * Math.sin(EYE_THETA) - 0.003)).addScaledVector(up, ey);
      this.eyes[e].quaternion.setFromRotationMatrix(_eyeM.makeBasis(lt, up, eF));
    }
    PHEN_UNIFORMS.uFurVel.value.copy(this.F).multiplyScalar(this.speed).setY(this.vy);
    PHEN_UNIFORMS.uWet.value = this.wet;
  }

  /** Lowest point of the body skin above the ground (verify: belly never in the ground). */
  minClearS = 0;
  /**
   * Fur shell LOD by camera distance: the 14 shells of the whole skin cost ~1.5 M triangles a pass, which only reads
   * up close (free roam put the animal in every walk view: 50 ms frames). Fewer, thicker-spaced shells further out,
   * none past 22 m (the coat colour is in the skin itself).
   */
  furLod(dist: number) {
    const n = dist < 5 ? N_SHELL : dist < 10 ? 9 : dist < 22 ? 5 : 0;
    this.fur.count = Math.max(1, n);
    this.fur.visible = n > 0;
    PHEN_UNIFORMS.uShells.value = Math.max(1, n);
  }

  minClearance(): number {
    let worst = 9;
    const a = this.posAttr.array as Float32Array;
    const nBody = this.nRings * (Phenacodus.RING + 1);
    for (let i = 0; i < nBody; i += 3) {
      const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
      const c = y - this.world.surfaceY(x, z);
      if (c < worst) { worst = c; this.minClearS = this.ringS[Math.floor(i / (Phenacodus.RING + 1))]; }
    }
    return worst;
  }
}
const LEG_R = 22, LEG_S = 12;
/** trunk / limb smooth-union fillet radius (axilla, flank fold) and the soft cap on how far skin moves out (m) */
const WRAP_K = 0.045, WRAP_MAX = 0.11;
/** limb capsule radius at t (0 shoulder / hip joint .. 1 elbow / stifle) */
function capR(d: LegDef, t: number) {
  const rt = d.r[1] + (d.r[2] - d.r[1]) * t;
  return rt * (1.16 - 0.16 * t) + 0.013 - 0.007 * t;
}
void DoubleSide;

// ----------------------------------------------------------------------------- scenario director
/**
 * `phenacodus_run` (route in src/world/trails.ts): drinks at the E1 mud edge -> head up, alert to the Titanoboa
 * surfacing across the river -> wheels away from the water -> bolts up the clearing and gallops downstream along the
 * bank slope behind the hero cypress -> brakes, loops -> trots back up a parallel line -> walks down -> drinks (loops).
 */
export class PhenacodusDirector {
  stage: 'drink' | 'alert' | 'wheel' | 'bolt' | 'return' = 'drink';
  t = 0;
  stageT = 0;
  private path: Vector3[] = [];
  private arcs: number[] = [];
  private prog = 0;
  private readonly drinkPos = new Vector3(PHEN_DRINK.x, 0, PHEN_DRINK.z);
  private readonly drinkYaw = PHEN_DRINK.yaw;
  /** where the alert gaze goes (the D1 haul-out across the river) */
  private readonly threat = new Vector3(3.4, 0, 0.4);
  constructor(private readonly phen: Phenacodus) {}

  reset() {
    this.t = 0; this.stageT = 0; this.stage = 'drink';
    this.phen.place(this.drinkPos, this.drinkYaw);
    this.phen.headDown = 1; this.phen.headYaw = 0;
  }

  /** centripetal Catmull-Rom through the trail points, resampled every ~0.1 m */
  private setPath(pts: [number, number][]) {
    const P = pts.map(([x, z]) => new Vector3(x, 0, z));
    const out: Vector3[] = [];
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
      const n = Math.max(2, Math.ceil(p1.distanceTo(p2) / 0.1));
      for (let k = 0; k < n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        out.push(new Vector3(
          0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3), 0,
          0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)));
      }
    }
    out.push(P[P.length - 1].clone());
    this.path = out;
    this.arcs = [0];
    for (let i = 1; i < this.path.length; i++) this.arcs.push(this.arcs[i - 1] + this.path[i].distanceTo(this.path[i - 1]));
    this.prog = 0;
  }
  private along(a: number, out: Vector3) {
    const A = this.arcs, P = this.path;
    if (a >= A[A.length - 1]) return out.copy(P[P.length - 1]);
    let i = 1;
    while (A[i] < a) i++;
    return out.lerpVectors(P[i - 1], P[i], (a - A[i - 1]) / (A[i] - A[i - 1]));
  }
  /** path progress (0..1) of the current leg of the route, for the camera */
  get progress() { const T = this.arcs[this.arcs.length - 1] ?? 1; return T > 0 ? this.prog / T : 0; }

  update(dt: number) {
    const ph = this.phen;
    this.t += dt; this.stageT += dt;
    const go = (s: typeof this.stage) => { this.stage = s; this.stageT = 0; };
    const yawTo = (p: Vector3) => {
      let d = Math.atan2(p.x - ph.root.x, p.z - ph.root.z) - ph.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return d;
    };
    if (this.stage === 'drink') {
      ph.targetSpeed = 0; ph.goal = null; ph.faceYaw = this.drinkYaw; ph.maxTurn = null; ph.arrive = true;
      // drinking bouts with one glance up
      const look = this.stageT > 1.6 && this.stageT < 2.3 ? 1 : 0;
      ph.headDown += ((1 - look * 0.75) - ph.headDown) * Math.min(1, dt * 3);
      ph.headYaw *= Math.max(0, 1 - dt * 3);
      ph.earFlick = Math.max(0, Math.sin(this.stageT * 2.3)) > 0.97 ? 1 : ph.earFlick * 0.9;
      if (this.stageT > 3.4) go('alert');
    } else if (this.stage === 'alert') {
      // head snaps up, ears forward, stares at the threat
      ph.headDown += (0 - ph.headDown) * Math.min(1, dt * 10);
      ph.headYaw += (Math.max(-0.6, Math.min(0.6, yawTo(this.threat))) - ph.headYaw) * Math.min(1, dt * 8);
      ph.earFlick = 0;
      if (this.stageT > 0.7) { go('wheel'); this.setPath(PHEN_BOLT); ph.faceYaw = null; }
    } else if (this.stage === 'wheel') {
      // spin away from the water on the haunches: tight turn at low speed, then away
      ph.headYaw *= Math.max(0, 1 - dt * 6);
      ph.maxTurn = 4.2; ph.arrive = false;
      ph.goal = this.along(2.2, new Vector3());
      ph.targetSpeed = 2.4;
      if (Math.abs(yawTo(ph.goal)) < 0.35 || this.stageT > 1.2) { ph.maxTurn = null; go('bolt'); }
      ph.update(dt);
      return;
    } else {
      ph.headDown += (0 - ph.headDown) * Math.min(1, dt * 6);
      ph.headYaw *= Math.max(0, 1 - dt * 3);
      // pure pursuit along the path; speed from the stage profile
      const total = this.arcs[this.arcs.length - 1];
      for (let k = 0; k < 12; k++) {
        const nx = Math.min(total, this.prog + 0.08);
        if (this.along(nx, _b).distanceTo(_c.set(ph.root.x, 0, ph.root.z)) < this.along(this.prog, _a).distanceTo(_c)) this.prog = nx; else break;
      }
      const look = 0.8 + ph.speed * 0.3;
      ph.goal = this.along(Math.min(total, this.prog + look), new Vector3());
      const rem = total - this.prog;
      ph.arrive = rem < look + 0.3;
      // corner speed: the sharpest bend within braking distance caps the speed at sqrt(a_lat R), a_lat ~0.7 g
      const ahead = Math.min(total, this.prog + ph.speed * ph.speed / (2 * 6.0) + 1.2);
      let kMax = 0;
      for (let a = this.prog; a < ahead; a += 0.3) {
        this.along(a, _a); this.along(Math.min(total, a + 0.3), _b); this.along(Math.min(total, a + 0.6), _c);
        const h1 = Math.atan2(_b.x - _a.x, _b.z - _a.z), h2 = Math.atan2(_c.x - _b.x, _c.z - _b.z);
        let dh = h2 - h1; while (dh > Math.PI) dh -= Math.PI * 2; while (dh < -Math.PI) dh += Math.PI * 2;
        kMax = Math.max(kMax, Math.abs(dh) / 0.3);
      }
      const vCorner = kMax > 1e-3 ? Math.sqrt((0.7 * 9.81) / kMax) : 99;
      if (this.stage === 'bolt') {
        // Shorten the gathering stride on the steep rise out of the drinking hollow.
        const climbSpeed = 6.0 - 3.4 * smoothstep(0.08, 0.28, ph.slopeAhead());
        ph.targetSpeed = Math.min(vCorner, rem > 7 ? climbSpeed : rem > 3 ? 3.0 : 1.4);
        if (rem < 0.5) { go('return'); this.setPath(PHEN_RETURN); }
      } else {
        ph.targetSpeed = Math.min(vCorner, this.prog < 2.5 ? 1.1 : rem > 6 ? 2.7 : rem > 2.5 ? 1.5 : 1.0);
        if (rem < 0.3) { ph.goal = null; ph.targetSpeed = 0; ph.faceYaw = this.drinkYaw; if (ph.speed < 0.05) { go('drink'); ph.resetStats(); } }
      }
    }
    ph.update(dt);
  }
}
