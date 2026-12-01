/**
 * Self-contained Paleocene mini-world island footprint (pure: no three.js, safe to import from terrain, water,
 * materials, diorama and lab without cycles). Every function has a GLSL twin in WORLD_SDF_GLSL; keep them in step.
 *
 * The island is a smooth organic union of:
 *   1. The Upper Gorge & Falls highland ([-40..40, -40..44])
 *   2. The Point Bar, Lower Valley & Braided Island highland (curved west-southwest to x ~ -165)
 * modulated by gentle volcanic basalt headland cragginess so zoomed-out views showcase a natural, cohesive
 * geological landmass rather than an L-shaped patchwork of flat rectangles.
 */

export const WORLD_CENTER: readonly [number, number, number] = [-44, 0.5, 25];

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function sdRoundBox(px: number, pz: number, cx: number, cz: number, bx: number, bz: number, r: number): number {
  const qx = Math.abs(px - cx) - bx + r;
  const qz = Math.abs(pz - cz) - bz + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}

function sdCapsule(px: number, pz: number, ax: number, az: number, bx: number, bz: number, r: number): number {
  const pax = px - ax, paz = pz - az, bax = bx - ax, baz = bz - az;
  const h = Math.max(0, Math.min(1, (pax * bax + paz * baz) / (bax * bax + baz * baz)));
  return Math.hypot(pax - bax * h, paz - baz * h) - r;
}

/** Signed distance (m) to the sculpted mini-world island rim: negative inside, 0 on the cliff lip, positive outside. */
export function worldSdf(x: number, z: number): number {
  const dGorge = sdRoundBox(x, z, 0, 2, 39.8, 41.5, 12.0);
  const dVal1 = sdCapsule(x, z, -12, 36, -86, 59, 31.5);
  const dVal2 = sdCapsule(x, z, -86, 59, -138, 69, 27.5);
  const dVal = smin(dVal1, dVal2, 16.0);
  let d = smin(dGorge, dVal, 22.0);
  d += 1.05 * Math.sin(x * 0.085 + z * 0.065) * Math.cos(z * 0.095 - x * 0.045)
    + 0.45 * Math.sin(x * 0.19 - z * 0.15 + 1.2);
  return d;
}

/** Outward unit horizontal normal of worldSdf at (x, z). */
export function worldSdfNormal(x: number, z: number): [number, number] {
  const e = 0.25;
  const gx = worldSdf(x + e, z) - worldSdf(x - e, z);
  const gz = worldSdf(x, z + e) - worldSdf(x, z - e);
  const len = Math.hypot(gx, gz) || 1;
  return [gx / len, gz / len];
}

export interface ContourSample {
  x: number;
  z: number;
  nx: number;
  nz: number;
  s: number;
}

/**
 * Extract a uniform arc-length closed loop along worldSdf(x, z) = 0 using tangent-walking + Newton projection
 * (handles concave bays cleanly and gives uniform basalt column spacing all around the island).
 * Orientation: walking forward along the loop keeps the island interior on the LEFT and outward normal on the RIGHT.
 */
export function sampleIslandContour(stepM = 2.0): { pts: ContourSample[]; totalLen: number } {
  // Start on the east edge (x > 0, z = 0) and bisect to worldSdf = 0
  let lo = 0, hi = 50;
  for (let i = 0; i < 24; i++) {
    const m = 0.5 * (lo + hi);
    if (worldSdf(m, 0) <= 0) lo = m; else hi = m;
  }
  const project = (x: number, z: number): [number, number] => {
    for (let k = 0; k < 6; k++) {
      const f = worldSdf(x, z);
      if (Math.abs(f) < 1e-4) break;
      const [nx, nz] = worldSdfNormal(x, z);
      x -= nx * f;
      z -= nz * f;
    }
    return [x, z];
  };

  let [x, z] = project(0.5 * (lo + hi), 0);
  const sx = x, sz = z;
  const raw: [number, number][] = [[x, z]];
  const ds = 0.75;
  for (let i = 0; i < 1600; i++) {
    const [nx, nz] = worldSdfNormal(x, z);
    // Tangent rotated 90 deg CCW from outward normal: (-nz, nx) -> walks CW in (x, +z) keeping interior on left
    const tx = -nz, tz = nx;
    [x, z] = project(x + tx * ds, z + tz * ds);
    if (i > 20 && Math.hypot(x - sx, z - sz) < ds * 1.15) break;
    raw.push([x, z]);
  }

  // Cumulative arc length around the closed loop
  const cum: number[] = [0];
  for (let i = 1; i <= raw.length; i++) {
    const a = raw[i - 1], b = raw[i % raw.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const totalLen = cum[cum.length - 1];
  const n = Math.max(64, Math.round(totalLen / stepM));
  const pts: ContourSample[] = [];
  let ri = 0;
  for (let i = 0; i < n; i++) {
    const targetS = (i / n) * totalLen;
    while (ri + 1 < cum.length - 1 && cum[ri + 1] < targetS) ri++;
    const segLen = Math.max(1e-6, cum[ri + 1] - cum[ri]);
    const t = (targetS - cum[ri]) / segLen;
    const a = raw[ri], b = raw[(ri + 1) % raw.length];
    const [px, pz] = project(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    const [nx, nz] = worldSdfNormal(px, pz);
    pts.push({ x: px, z: pz, nx, nz, s: targetS });
  }
  return { pts, totalLen };
}

/** Exact GLSL twin of worldSdf(x, z) for terrain clipping, water bounds, and post-process underwater guard. */
export const WORLD_SDF_GLSL = /* glsl */ `
#ifndef SL_WORLD_SDF
#define SL_WORLD_SDF
float sl_wsmin(float a, float b, float k){
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
float sl_wsdRoundBox(vec2 p, vec2 c, vec2 b, float r){
  vec2 q = abs(p - c) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float sl_wsdCapsule(vec2 p, vec2 a, vec2 b, float r){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
float sl_worldSdf(vec2 p){
  float dGorge = sl_wsdRoundBox(p, vec2(0.0, 2.0), vec2(39.8, 41.5), 12.0);
  float dVal1 = sl_wsdCapsule(p, vec2(-12.0, 36.0), vec2(-86.0, 59.0), 31.5);
  float dVal2 = sl_wsdCapsule(p, vec2(-86.0, 59.0), vec2(-138.0, 69.0), 27.5);
  float dVal = sl_wsmin(dVal1, dVal2, 16.0);
  float d = sl_wsmin(dGorge, dVal, 22.0);
  d += 1.05 * sin(p.x * 0.085 + p.y * 0.065) * cos(p.y * 0.095 - p.x * 0.045)
     + 0.45 * sin(p.x * 0.19 - p.y * 0.15 + 1.2);
  return d;
}
#endif
`;
