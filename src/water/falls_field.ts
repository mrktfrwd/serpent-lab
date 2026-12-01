/**
 * Downstream ledge falls: the one shared description of where the river drops, used by the terrain, the water
 * surfaces, the post (underwater test), the walker and the flora. No three.js here, so terrain / water / materials
 * can all import it without cycles. Every function has a GLSL twin in FALLS_GLSL; keep them in step.
 *
 * Frame at the lip (on the river centre line, z = LIP_Z): a = metres downstream along the flow there, c = metres
 * toward the left bank (looking downstream; the left bank is the outside of the bend, +x / +z).
 *
 *   upper river (level 0) -> sill shallows over the lip -> brink (d = BRINK_D) -> 5.5 m free fall
 *   -> plunge pool (rounded box a 0..POOL_A, |c| < POOL_W, deepest under the impact) -> lower river (level -H)
 *   that keeps following the channel centre line round the bend to the map edge.
 *
 * d = signed distance (m) from the wall of the lowered ground, positive into the upper ground. The terrain steps
 * down over d 0..1.4 along the pool walls (hidden behind the basalt face mesh, falls.ts) and over ~4.5 m along the
 * lower corridor walls. A cut gully (the "ramp") on the right bank (inside of the bend, where the walk trail comes
 * down) descends from the upper bank to the pool shore at walkable grade.
 */
import { riverCenterX, riverPerpDist, riverSlopeX } from './channel';

export const FALLS_H = 5.5;
const LIP_Z = 29.0;
export const POOL_A = 10.5, POOL_W = 6.8, POOL_R = 3.0;
const COR_W = 8.6;
/** pass 3 (frames K1/K2): past the point bar the gorge opens into a wider valley floor */
const VALLEY_W = 5.0;
export function corridorHalfWidth(a: number): number { return COR_W + VALLEY_W * ss(54, 66, a); }
/** brink: where the river surface ends and the sheet leaves the rock (distance back from the pool wall) */
export const BRINK_D = 1.3;
/** right-bank gully: centre line c, from a0 (top) to a1 (bottom), flat half-width, edge blend */
export const RAMP = { c: -10.2, a0: -3.0, a1: 12.5, half: 1.35, blend: 1.5 };

export const FALLS = (() => {
  const x = riverCenterX(LIP_Z), sl = riverSlopeX(LIP_Z), len = Math.hypot(sl, 1);
  const fx = sl / len, fz = 1 / len;
  return { x, z: LIP_Z, fx, fz, lx: fz, lz: -fx };
})();

export function fallsLocal(x: number, z: number): { a: number; c: number } {
  const dx = x - FALLS.x, dz = z - FALLS.z;
  return { a: dx * FALLS.fx + dz * FALLS.fz, c: dx * FALLS.lx + dz * FALLS.lz };
}
export function fallsWorld(a: number, c: number): { x: number; z: number } {
  return { x: FALLS.x + FALLS.fx * a + FALLS.lx * c, z: FALLS.z + FALLS.fz * a + FALLS.lz * c };
}

function ss(e0: number, e1: number, x: number) { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

/** rounded box (pool), positive outside */
export function poolSd(a: number, c: number): number {
  const qa = Math.abs(a - POOL_A * 0.5) - POOL_A * 0.5 + POOL_R, qc = Math.abs(c) - POOL_W + POOL_R;
  return Math.hypot(Math.max(qa, 0), Math.max(qc, 0)) + Math.min(Math.max(qa, qc), 0) - POOL_R;
}
/** lower corridor along the channel, closed off upstream of the pool middle */
function corridorSd(x: number, z: number, a: number): number {
  return riverPerpDist(x, z) - corridorHalfWidth(a) + Math.max(0, 6.0 - a) * 3.0;
}

/** height of the basalt sill under the water at the lip, across the channel: one deep chute, two thin ribbons */
export function lipRockY(c: number): number {
  const b = (m: number, w: number) => 1 - ss(w, w + 0.55, Math.abs(c - m));
  return 0.26 - 0.70 * b(0.35, 1.75) - 0.44 * b(-3.75, 0.5) - 0.36 * b(3.85, 0.38)
    + 0.05 * Math.sin(c * 3.1) * Math.sin(c * 1.3 + 0.7);
}

export interface FallsField { a: number; c: number; d: number; dPool: number; low: number; ramp: number; cliff: number }

/** the full field at (x, z). low = 0 upper ground .. 1 fully lowered by FALLS_H */
export function fallsField(x: number, z: number): FallsField {
  const { a, c } = fallsLocal(x, z);
  const dPool = poolSd(a, c);
  const dCor = corridorSd(x, z, a);
  const d = Math.min(dPool, dCor);
  const boxDom = ss(0.4, 1.6, dCor - dPool);
  const wt = 4.5 + (1.4 - 4.5) * boxDom;
  let low = 1 - ss(0, wt, d);
  // gully down the right bank: lowness follows the path parameter (walkable ~22 deg)
  const t = Math.min(1, Math.max(0, (a - RAMP.a0) / (RAMP.a1 - RAMP.a0)));
  const ramp = (1 - ss(RAMP.half, RAMP.half + RAMP.blend, Math.abs(c - RAMP.c))) * ss(RAMP.a0 - 2.0, RAMP.a0, a) * (1 - ss(RAMP.a1, RAMP.a1 + 2.5, a));
  low = Math.max(low, ramp * t);
  // the band of terrain hidden behind the basalt face mesh (pool walls only, not the corridor or the gully)
  const cliff = (dPool > -0.12 && dPool < 1.5 && dCor - dPool > 1.6 && a < POOL_A - 1.7 && low > 0.004 && low < 0.996) ? 1 : 0;
  return { a, c, d, dPool, low, ramp, cliff };
}

/** 0 on the upper river, 1 where the water stands at the lower level (sharp at the brink) */
export function fallsWaterLow(f: FallsField): number {
  const edge = 1 - ss(BRINK_D - 0.03, BRINK_D + 0.03, f.d);
  return Math.max(edge, ss(0.05, 0.25, f.low * FALLS_H));
}
/** water surface level offset (0 above the falls, -FALLS_H below) */
export function fallsLevel(x: number, z: number): number {
  return -FALLS_H * fallsWaterLow(fallsField(x, z));
}

/** terrain edit: lower by the field, deepen the plunge pool, raise the sill to the lip rock */
export function applyFallsTerrain(x: number, z: number, y: number): number {
  if (z < 17) return y;
  const f = fallsField(x, z);
  // sill: the bed rises to the lip rock over the last ~5 m above the brink (the river shoals onto the lip)
  if (f.a > -7 && f.a < 0.6 && Math.abs(f.c) < 7.5) {
    const w = ss(-7, -2.0, f.a) * (1 - ss(5.6, 7.5, Math.abs(f.c)));
    const ly = lipRockY(f.c) + Math.max(0, -f.a - 2.0) * -0.07;
    y = y + (Math.max(y, ly) - y) * w;
    if (f.a > -2.2) y = y + (ly - y) * w * ss(-2.2, -1.4, f.a) * (1 - ss(4.9, 6.2, Math.abs(f.c)));
  }
  y -= FALLS_H * f.low;
  if (f.low > 0.5) {
    // plunge pool: scoured deepest under the impact, shoaling toward the outlet
    const bowl = Math.exp(-(((f.a - 3.0) / 3.4) ** 2) - ((f.c / 4.4) ** 2));
    y -= 2.1 * bowl * ss(0.5, 1.0, f.low);
    // a cobble bar on the inside (right) shore below the gully, so the bottom of the path is a beach
    const bar = Math.exp(-(((f.a - 9.5) / 3.5) ** 2) - (((f.c + 6.6) / 2.4) ** 2));
    y += 0.55 * bar;
  }
  // lower reach (pass 2, frame G1): a gravel / sand point bar on the inside of the hard bend west of the basin,
  // just proud of the lower river, with a shallow backwater scoured along its outer edge
  const pb = pointBar(x, z);
  if (pb.w > 0.001) {
    const lvl = -FALLS_H;
    const prof = lvl - 0.14 + 0.40 * ss(3.6, 7.2, -pb.s) + 0.06 * Math.sin(x * 0.9 + z * 0.6) * Math.sin(x * 0.37 - z * 0.81);
    // backwater: a 0.4-0.6 m deep slack pool cut into the downstream half of the bar, open to the river at its tail
    const bw = Math.exp(-(((pb.a - 44.5) / 3.2) ** 2) - (((-pb.s - 6.2) / 1.5) ** 2));
    const target = prof - 0.75 * bw;
    y = y + (Math.max(y, target) - y) * pb.w * (1 - bw) + (target - y) * pb.w * bw;
  }
  const vf = valleyFloor(x, z);
  if (vf.w > 0.001) y += (vf.y - y) * vf.w;
  return y;
}

/** half-width of the vegetated mid-channel island (K2) at a (0 outside a 62..86) */
export function islandHalf(a: number): number {
  const t = (a - 62) / 24;
  return t <= 0 || t >= 1 ? 0 : 3.4 * Math.sin(Math.PI * t) * (0.85 + 0.15 * Math.sin(a * 0.7));
}
/**
 * Lower valley floor (pass 3, frames K1/K2): past a ~ 54 the corridor widens; the river runs as one wadeable
 * channel, splits round a fern / tree-fern island (a 62..86) into two braided arms, and has grey gravel bars and a
 * low floodplain between the water and the valley walls. Returns the floor height, its blend weight (0 on the walls)
 * and a zone tag for placements.
 */
export function valleyFloor(x: number, z: number): { w: number; y: number; zone: 'island' | 'bar' | 'water' | 'none'; a: number; p: number } {
  if (x > -44 || z < 36) return { w: 0, y: 0, zone: 'none', a: 0, p: 0 };
  const { a } = fallsLocal(x, z);
  if (a < 50) return { w: 0, y: 0, zone: 'none', a, p: 0 };
  const sl = riverSlopeX(z);
  const p = (x - riverCenterX(z)) / Math.sqrt(1 + sl * sl), P = Math.abs(p);
  const half = corridorHalfWidth(a);
  const w = ss(51, 58, a) * (1 - ss(half - 1.6, half - 0.2, P));
  if (w <= 0) return { w: 0, y: 0, zone: 'none', a, p };
  const lvl = -FALLS_H;
  const n1 = Math.sin(x * 0.83 + z * 0.41) * Math.sin(x * 0.29 - z * 0.67), n2 = Math.sin(x * 2.1 - z * 1.7) * 0.5;
  const isl = islandHalf(a);
  // arms: one 4.2 m half-width channel, or two 2.5 m arms either side of the island; centres wander a little
  const wander = 0.9 * Math.sin(a * 0.19 + 0.6);
  let depth = 0, inArm = 0;
  if (isl > 0.05) {
    for (const sd of [-1, 1]) {
      const cA = sd * (isl + 2.4) + wander * 0.5, hw = 2.5 + 0.4 * Math.sin(a * 0.31 + sd);
      const u = Math.abs(p - cA) / hw;
      if (u < 1) { inArm = Math.max(inArm, 1 - u); depth = Math.max(depth, (0.95 + 0.15 * n2) * (1 - u * u)); }
    }
  }
  const single = 1 - ss(0.0, 2.0, isl);   // blend the single channel in/out at the island ends
  { const hw = 4.2, u = Math.abs(p - wander) / hw; if (u < 1) { depth = Math.max(depth, single * (1.05 + 0.12 * n2) * (1 - u * u)); inArm = Math.max(inArm, single * (1 - u)); } }
  const bar = lvl + 0.20 + 0.10 * n1 + 0.10 * ss(half - 5, half - 1.5, P);       // gravel bars / floodplain rising to the walls
  const islTop = lvl + 0.42 + 0.12 * n1;
  const onIsl = isl > 0.05 ? 1 - ss(isl - 0.9, isl + 0.3, P) : 0;
  let yy = bar + (islTop - bar) * onIsl;
  // channels cut below the water line (0.08 m shelf at the edge); only inside an arm, so the island / bars keep their height
  yy += (Math.min(yy, lvl + 0.08 - depth) - yy) * ss(0.0, 0.3, inArm);
  const zone = depth > 0.12 ? 'water' : onIsl > 0.5 ? 'island' : 'bar';
  return { w, y: yy, zone, a, p };
}

/** lower-reach point bar: weight 0..1, s = signed metres across the channel (negative = inside of the bend), a */
export function pointBar(x: number, z: number): { w: number; s: number; a: number } {
  if (z < 30 || x > -26) return { w: 0, s: 0, a: 0 };
  const { a } = fallsLocal(x, z);
  const sl = riverSlopeX(z);
  const s = (x - riverCenterX(z)) / Math.sqrt(1 + sl * sl);
  const w = ss(29, 34, a) * (1 - ss(50, 55, a)) * ss(-2.6, -3.6, s) * (1 - ss(9.0, 10.5, -s));
  return { w, s, a };
}

/** trees / understory stay off the walls, the pool and the gully */
export function inFallsClearing(x: number, z: number): boolean {
  if (z < 17) return false;
  const f = fallsField(x, z);
  if (f.dPool < 2.4 && f.a > -3.5) return true;
  // the gully path keeps a clear corridor (a trunk at 2.3 m filled the view walking down it)
  if (f.ramp > 0.05 && Math.abs(f.c - RAMP.c) < RAMP.half + 2.0) return true;
  if (f.low > 0.02 && f.low < 0.98 && f.ramp < 0.05) return true;   // the steep corridor walls
  if (pointBar(x, z).w > 0.25) return true;                          // the open gravel point bar (G1)
  return false;
}

/** walk-mode bounds: the gorge rectangle plus the falls basin, gully and lower reach */
export function fallsWalkable(x: number, z: number): boolean {
  if (z < 17 || z > 84 || x < -112) return false;
  // pass 2: on down the lower reach past the point bar (G1): the channel floor, the bar and the wall foot only (the
  // walls out there are not part of the set: their terrace ledges would be cut-off islands)
  if (z > 40.5 || x < -36) {
    if (x >= -30 || z <= 36) return false;
    // pass 3: past a 54 the set is exactly the shaped valley floor (island, arms, bars, floodplain), so it cannot
    // leave a pocket of floor outside it
    if (fallsLocal(x, z).a > 54) return valleyFloor(x, z).w > 0.25;
    return pointBar(x, z).w > 0.05 || riverPerpDist(x, z) < corridorHalfWidth(fallsLocal(x, z).a) + 1.0;
  }
  const f = fallsField(x, z);
  return f.a > -6 && (f.dPool < 3.5 || f.ramp > 0.02 || f.low > 0.02 || riverPerpDist(x, z) < COR_W + 1.5);
}

const g = (v: number) => v.toFixed(6);
/** GLSL twin (needs RIVER_CX_GLSL first). sl_falls(xz) -> vec4(a, c, low, waterLow); sl_fallsLevel(xz) */
export const FALLS_GLSL = /* glsl */ `
#ifndef SL_FALLS
#define SL_FALLS
const float SL_FALLS_H = ${g(FALLS_H)};
const vec2 SL_FALLS_O = vec2(${g(FALLS.x)}, ${g(FALLS.z)});
const vec2 SL_FALLS_F = vec2(${g(FALLS.fx)}, ${g(FALLS.fz)});
const vec2 SL_FALLS_L = vec2(${g(FALLS.lx)}, ${g(FALLS.lz)});
float sl_fss(float e0, float e1, float x){ float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
vec2 sl_fallsAC(vec2 xz){ vec2 d = xz - SL_FALLS_O; return vec2(dot(d, SL_FALLS_F), dot(d, SL_FALLS_L)); }
float sl_poolSd(vec2 ac){
  vec2 q = abs(ac - vec2(${g(POOL_A * 0.5)}, 0.0)) - vec2(${g(POOL_A * 0.5)}, ${g(POOL_W)}) + ${g(POOL_R)};
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - ${g(POOL_R)};
}
float sl_fallsLipY(float c){
  float b0 = 1.0 - sl_fss(1.75, 2.30, abs(c - 0.35));
  float b1 = 1.0 - sl_fss(0.50, 1.05, abs(c + 3.75));
  float b2 = 1.0 - sl_fss(0.38, 0.93, abs(c - 3.85));
  return 0.26 - 0.70 * b0 - 0.44 * b1 - 0.36 * b2 + 0.05 * sin(c * 3.1) * sin(c * 1.3 + 0.7);
}
// x = a, y = c, z = terrain lowness, w = water lowness
vec4 sl_falls(vec2 xz){
  vec2 ac = sl_fallsAC(xz);
  if (xz.y < 17.0) return vec4(ac, 0.0, 0.0);
  float dPool = sl_poolSd(ac);
  float sl = sl_riverSlope(xz.y);
  float perp = abs(xz.x - sl_riverCX(xz.y)) / sqrt(1.0 + sl * sl);
  float dCor = perp - (${g(COR_W)} + ${g(VALLEY_W)} * sl_fss(54.0, 66.0, ac.x)) + max(0.0, 6.0 - ac.x) * 3.0;
  float d = min(dPool, dCor);
  float boxDom = sl_fss(0.4, 1.6, dCor - dPool);
  float wt = mix(4.5, 1.4, boxDom);
  float low = 1.0 - sl_fss(0.0, wt, d);
  float t = clamp((ac.x - (${g(RAMP.a0)})) / ${g(RAMP.a1 - RAMP.a0)}, 0.0, 1.0);
  float ramp = (1.0 - sl_fss(${g(RAMP.half)}, ${g(RAMP.half + RAMP.blend)}, abs(ac.y - (${g(RAMP.c)})))) * sl_fss(${g(RAMP.a0 - 2.0)}, ${g(RAMP.a0)}, ac.x) * (1.0 - sl_fss(${g(RAMP.a1)}, ${g(RAMP.a1 + 2.5)}, ac.x));
  low = max(low, ramp * t);
  float edge = 1.0 - sl_fss(${g(BRINK_D - 0.03)}, ${g(BRINK_D + 0.03)}, d);
  float wl = max(edge, sl_fss(0.05, 0.25, low * SL_FALLS_H));
  return vec4(ac, low, wl);
}
float sl_fallsLevel(vec2 xz){ return -SL_FALLS_H * sl_falls(xz).w; }
/** lower-reach point bar weight (twin of pointBar) */
float sl_pointBar(vec2 xz){
  if (xz.y < 30.0 || xz.x > -26.0) return 0.0;
  float a = sl_falls(xz).x, sl = sl_riverSlope(xz.y);
  float s = (xz.x - sl_riverCX(xz.y)) / sqrt(1.0 + sl * sl);
  return sl_fss(29.0, 34.0, a) * (1.0 - sl_fss(50.0, 55.0, a)) * sl_fss(-2.6, -3.6, s) * (1.0 - sl_fss(9.0, 10.5, -s));
}
/** terrain band hidden behind the basalt face mesh */
float sl_fallsCliffBand(vec2 xz){
  if (xz.y < 17.0) return 0.0;
  vec4 f = sl_falls(xz);
  float dPool = sl_poolSd(f.xy);
  float sl = sl_riverSlope(xz.y);
  float perp = abs(xz.x - sl_riverCX(xz.y)) / sqrt(1.0 + sl * sl);
  float dCor = perp - ${g(COR_W)} + max(0.0, 6.0 - f.x) * 3.0;
  return (dPool > -0.12 && dPool < 1.5 && dCor - dPool > 1.6 && f.x < ${g(POOL_A - 1.7)} && f.z > 0.004 && f.z < 0.996) ? 1.0 : 0.0;
}
#endif
`;
