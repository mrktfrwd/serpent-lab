/**
 * Forest-floor understory (walk-mode realism pass, 29 Nov): the board (A1 / F1) is a dense fern-and-aroid floor under
 * the conifers; walk mode found a bare moss carpet with litter between the trunks. Everything here sits behind the
 * bank flora (> ~6 m from the channel) so the wildlife presets keep their sightlines and gain a lusher background.
 *
 *  - Ground ferns: arching pinnate rosettes (fern atlas), clumped by a low-frequency density field, ~3k instances.
 *  - Aroids: glossy cordate leaves on long petioles (Araceae are among the Cerrejón fossil flora), procedural blades
 *    with midrib, curving laterals, a drip tip, torn / eaten patches and a paler underside.
 *  - Understory palms (Arecaceae, also Cerrejón): slim ringed stems 2-4.5 m with a crown of arching pinnate fronds.
 *  - Deadfall: copies of the mossy fallen log lying on the slope across the forest floor (solid: step or jump over).
 *
 * Instances are bucketed into 16 m tiles (one InstancedMesh each) so tiles outside the view are frustum-culled.
 */
import {
  BufferGeometry, Color, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, PlaneGeometry, Quaternion, Vector3,
  type Material, type Object3D,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { floraMaterial } from './materials';
import { riverPerpDist } from '../water/river';
import { distToAnyTrail } from './trails';
import { fallsField, fallsLevel, inFallsClearing, RAMP } from '../water/falls_field';
import { BASK_LOG } from './lower_reach';

export interface UnderstoryCtx {
  root: Group;
  heightAt: (x: number, z: number) => number;
  /** BVH parts (world space) */
  collide: BufferGeometry[];
  occluders: { x: number; z: number; r: number; y0: number; y1: number }[];
  /** trunk spots to keep clear of (x, z, r) */
  trunks: { x: number; z: number; r: number }[];
  cypress: Vector3;
  barkMat: Material;
  /** the fallen-log glTF scene (template, world-free) and its materials */
  logScene: Object3D;
  logMat: Material;
  funMat: Material;
}

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
function vnoise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** clumping field 0..1 (two octaves) */
function clump(x: number, z: number, seed: number) {
  return vnoise(x * 0.16 + seed, z * 0.16 - seed) * 0.65 + vnoise(x * 0.47 - seed, z * 0.47 + seed * 1.7) * 0.35;
}

/** Arching pinnate frond strip along a curved path: base elevation `a0`, curling down by `curl` over its length. */
export function frond(len: number, w: number, a0: number, curl: number, az: number, segs = 7, y0 = 0): BufferGeometry {
  const g = new PlaneGeometry(w, len, 2, segs);
  const pa = g.getAttribute('position'), uv = g.getAttribute('uv');
  // integrate the centre line
  const path: [number, number][] = [[0, 0]];
  for (let k = 1; k <= segs; k++) {
    const u = (k - 0.5) / segs, th = a0 - curl * u * u;
    const [r, h] = path[k - 1];
    path.push([r + Math.cos(th) * len / segs, h + Math.sin(th) * len / segs]);
  }
  for (let i = 0; i < pa.count; i++) {
    const lx = pa.getX(i), ly = pa.getY(i);
    const u = (ly + len * 0.5) / len;
    const k = Math.round(u * segs);
    const [r, h] = path[k];
    uv.setXY(i, lx / w + 0.5, u);
    // twist the pinnae along the rachis and lift a midrib, so a close frond isn't a flat card
    const twist = (u - 0.28) * 0.62;
    const ct = Math.cos(twist), st = Math.sin(twist);
    const x0 = lx * (1 - 0.4 * u);
    const yOff = -Math.abs(lx) * 0.22;
    const rib = Math.exp(-((lx / Math.max(0.02, w * 0.5)) ** 2) * 10) * 0.007 * (1 - u);
    pa.setXYZ(i, x0 * ct - yOff * st, y0 + h + x0 * st + yOff * ct + rib, r);
  }
  g.rotateY(az);
  return g.toNonIndexed();
}

function groundFernGeo(variant: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const n = 10 + variant * 2;
  for (let f = 0; f < n; f++) {
    const az = (f / n) * Math.PI * 2 + hash2(f, variant + 3.1) * 0.5;
    const len = 0.72 + hash2(f, variant + 5.7) * 0.45;
    const w = 0.30 + hash2(f, variant + 7.3) * 0.08;
    // inner fronds stand up, outer ones arch out and down
    const a0 = 0.95 + hash2(f, variant + 9.9) * 0.45;
    parts.push(frond(len, w, a0, 1.9 + hash2(f, variant + 11.3) * 0.6, az, 10));
  }
  const m = mergeGeometries(parts, false)!;
  m.computeVertexNormals();
  return m;
}

/** Aroid: 4-7 cordate leaves on long petioles. Petiole verts carry uv.y < 0 (the shader shades them as stalks). */
function aroidGeo(variant: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const n = 4 + variant;
  for (let k = 0; k < n; k++) {
    const az = (k / n) * Math.PI * 2 + hash2(k, variant + 1.7) * 0.9;
    const pl = 0.42 + hash2(k, variant + 2.3) * 0.5;          // petiole length
    const lean = 0.25 + hash2(k, variant + 3.9) * 0.45;      // petiole lean from vertical
    const top = new Vector3(Math.sin(lean) * pl, Math.cos(lean) * pl, 0);
    const pet = new CylinderGeometry(0.006, 0.011, pl, 4, 1, true);
    pet.translate(0, pl / 2, 0);
    pet.rotateZ(-lean);
    const puv = pet.getAttribute('uv');
    for (let i = 0; i < puv.count; i++) puv.setXY(i, 0.5, -1);
    pet.rotateY(az);
    parts.push(pet.toNonIndexed());
    // blade: hangs from the petiole top, tilted down and outward, cupped across, the tip drooping
    const bl = 0.32 + hash2(k, variant + 5.1) * 0.24, bw = bl * (0.62 + hash2(k, variant + 6.7) * 0.12);
    const g = new PlaneGeometry(bw, bl, 4, 6);
    const pa = g.getAttribute('position'), uv = g.getAttribute('uv');
    const tilt = 0.35 + hash2(k, variant + 8.3) * 0.5;      // blade down from horizontal
    for (let i = 0; i < pa.count; i++) {
      const lx = pa.getX(i), ly = pa.getY(i);
      const v = (ly + bl / 2) / bl;
      uv.setXY(i, lx / bw + 0.5, v);
      const along = v * bl, th = tilt + v * v * 0.6;
      const r = along * Math.cos(th * 0.5 + tilt * 0.5);
      const h = -along * Math.sin(th);
      const cup = (lx / bw) ** 2 * bw * 0.35;               // edges curl up (keeled midrib)
      pa.setXYZ(i, top.x + r, top.y + h + cup, lx);
    }
    g.rotateY(az);
    parts.push(g.toNonIndexed());
  }
  const m = mergeGeometries(parts, false)!;
  m.computeVertexNormals();
  return m;
}

function palmStemGeo(): BufferGeometry {
  const H = 1.0;   // unit stem, scaled per instance (2-4.5 m)
  const g = new CylinderGeometry(0.06, 0.085, H, 8, 10);
  const pa = g.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i) + H / 2;
    // ring scars every ~8 % of the height, slight sweep
    const ring = 1 + 0.06 * Math.max(0, Math.cos(y * Math.PI * 2 * 12)) ** 6;
    pa.setXYZ(i, pa.getX(i) * ring + Math.sin(y * 1.8) * 0.05, y, pa.getZ(i) * ring);
  }
  g.computeVertexNormals();
  return g.toNonIndexed();
}
function palmCrownGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let f = 0; f < 9; f++) {
    const az = (f / 9) * Math.PI * 2 + hash2(f, 41.3) * 0.4;
    parts.push(frond(1.5 + hash2(f, 43.1) * 0.5, 0.62, 0.75 + hash2(f, 45.7) * 0.35, 2.3, az, 8));
  }
  // two young spear fronds up the middle
  parts.push(frond(1.1, 0.4, 1.35, 0.6, 0.4, 6), frond(0.9, 0.36, 1.4, 0.7, 2.6, 6));
  const m = mergeGeometries(parts, false)!;
  m.computeVertexNormals();
  return m;
}

/** bucket instance matrices into TILE x TILE m tiles, one InstancedMesh each (frustum culling per tile) */
const TILE = 16;
function addTiled(root: Group, geo: BufferGeometry, mat: Material, mats: Matrix4[], name: string, cast = false, colors?: [number, number, number][]) {
  const buckets = new Map<string, number[]>();
  const col = new Color();
  const t = new Vector3();
  mats.forEach((m, i) => {
    t.setFromMatrixPosition(m);
    const key = `${Math.floor(t.x / TILE)},${Math.floor(t.z / TILE)}`;
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(i);
  });
  for (const [key, ids] of buckets) {
    const im = new InstancedMesh(geo, mat, ids.length);
    ids.forEach((id, j) => {
      im.setMatrixAt(j, mats[id]);
      if (colors) { const c = colors[id]; im.setColorAt(j, col.setRGB(c[0], c[1], c[2])); }
    });
    im.computeBoundingSphere();
    im.receiveShadow = true;
    im.castShadow = cast;
    im.name = `${name}_${key}`;
    root.add(im);
  }
}

export function buildUnderstory(c: UnderstoryCtx) {
  const { heightAt } = c;
  const up = new Vector3(0, 1, 0), p = new Vector3(), q = new Quaternion(), s = new Vector3(), nrm = new Vector3(), qb = new Quaternion();
  const trunkClear = (x: number, z: number, r: number) => c.trunks.every((t) => Math.hypot(x - t.x, z - t.z) > t.r + r);
  /** the forest floor proper: dry, off the bank flora, the trails, the E1 clearing and the cypress */
  const floorOk = (x: number, z: number, keepRiver = 6.2, keepTrail = 0.75) => {
    if (Math.abs(x) > 41 || Math.abs(z) > 41) return false;
    if (inFallsClearing(x, z)) return false;
    if (riverPerpDist(x, z) < keepRiver) return false;
    if (heightAt(x, z) - (z > 17 ? fallsLevel(x, z) : 0) < 0.25) return false;   // dry ground above the local water
    if (Math.hypot(x + 5.9, z - 4.4) < 6.0) return false;               // E1 clearing / hunt bank
    if (Math.hypot(x - c.cypress.x, z - c.cypress.z) < 3.2) return false;
    if (distToAnyTrail(x, z) < keepTrail) return false;
    return true;
  };
  const slopeQ = (x: number, z: number, out: Quaternion, k = 0.6) => {
    const e = 0.3;
    nrm.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
    nrm.lerp(up, 1 - k).normalize();
    return out.setFromUnitVectors(up, nrm);
  };

  // ---------------------------------------------------------------- ground ferns
  const fernMat = floraMaterial([0.078, 0.150, 0.046], 'fern_dense');
  const fernGeos = [groundFernGeo(0), groundFernGeo(1)];
  const fernMats: Matrix4[][] = [[], []];
  const fernCols: [number, number, number][][] = [[], []];
  for (let i = 0; i < 52000; i++) {
    const x = -41 + hash2(i, 301.3) * 82, z = -41 + hash2(i, 303.9) * 82;
    const d = clump(x, z, 3.1);
    if (hash2(i, 305.1) > Math.max(0, d - 0.34) * 2.4) continue;
    if (!floorOk(x, z, 5.6, 0.6)) continue;
    if (!trunkClear(x, z, 0.35)) continue;
    const y = heightAt(x, z);
    const sz = 0.75 + hash2(i, 307.7) * 0.75 + d * 0.35;
    slopeQ(x, z, q, 0.5);
    qb.setFromAxisAngle(up, hash2(i, 309.1) * Math.PI * 2);
    q.multiply(qb);
    p.set(x, y - 0.04, z);
    s.set(sz, sz * (0.8 + hash2(i, 311.3) * 0.4), sz);
    const v = i % 2;
    fernMats[v].push(new Matrix4().compose(p, q, s));
    // per-plant tone: older plants darker / yellower, a few young bright ones
    const age = hash2(i, 313.9);
    fernCols[v].push([0.82 + 0.3 * age, 0.78 + 0.28 * (1 - age * 0.5), 0.7 + 0.2 * age]);
    if (fernMats[0].length + fernMats[1].length >= 3400) break;
  }
  fernGeos.forEach((g, v) => addTiled(c.root, g, fernMat, fernMats[v], `GroundFern${v}`, false, fernCols[v]));

  // seedlings: one fiddlehead and two young fronds, clumped along the trail edge and in floor gaps
  const seedling = (() => {
    const parts = [
      frond(0.22, 0.07, 1.2, 0.7, 0.3, 6),
      frond(0.16, 0.05, 1.35, 0.45, 2.3, 5),
      frond(0.1, 0.035, 1.55, 2.2, 1.1, 5),
    ];
    const m = mergeGeometries(parts, false)!;
    m.computeVertexNormals();
    return m;
  })();
  const seedMats: Matrix4[] = [];
  const seedCols: [number, number, number][] = [];
  for (let i = 0; i < 24000 && seedMats.length < 460; i++) {
    const x = -38 + hash2(i, 701.3) * 76, z = -36 + hash2(i, 703.9) * 68;
    const trailD = distToAnyTrail(x, z);
    const byTrail = trailD > 0.45 && trailD < 2.4;
    if (!byTrail && clump(x, z, 23.1) < 0.62) continue;
    if (!floorOk(x, z, 5.4, 0.4)) continue;
    if (!trunkClear(x, z, 0.15)) continue;
    const y = heightAt(x, z);
    const sz = byTrail ? 0.45 + hash2(i, 707.1) * 0.55 : 0.28 + hash2(i, 709.3) * 0.35;
    q.setFromAxisAngle(up, hash2(i, 711.7) * Math.PI * 2);
    p.set(x, y - 0.01, z);
    seedMats.push(new Matrix4().compose(p, q, s.set(sz, sz, sz)));
    seedCols.push([0.95 + 0.2 * hash2(i, 713.1), 1.05 + 0.15 * hash2(i, 715.9), 0.85]);
  }
  addTiled(c.root, seedling, fernMat, seedMats, 'Seedling', false, seedCols);

  // ---------------------------------------------------------------- aroids
  const aroidMat = floraMaterial([0.030, 0.058, 0.018], 'broadleaf');
  const aroidGeos = [aroidGeo(0), aroidGeo(2), aroidGeo(3)];
  const aroidMats: Matrix4[][] = [[], [], []];
  const aroidCols: [number, number, number][][] = [[], [], []];
  for (let i = 0; i < 30000; i++) {
    const x = -41 + hash2(i, 401.3) * 82, z = -41 + hash2(i, 403.9) * 82;
    const d = clump(x, z, 9.7);
    if (hash2(i, 405.1) > Math.max(0, d - 0.42) * 2.2) continue;
    if (!floorOk(x, z, 5.2, 0.7)) continue;
    if (!trunkClear(x, z, 0.3)) continue;
    const y = heightAt(x, z);
    const sz = 0.8 + hash2(i, 407.7) * 0.9;
    q.setFromAxisAngle(up, hash2(i, 409.1) * Math.PI * 2);
    p.set(x, y - 0.03, z);
    s.set(sz, sz, sz);
    const v = i % 3;
    aroidMats[v].push(new Matrix4().compose(p, q, s));
    const g = hash2(i, 411.3);
    aroidCols[v].push([0.85 + 0.35 * g, 0.9 + 0.2 * g, 0.85 + 0.25 * (1 - g)]);
    if (aroidMats[0].length + aroidMats[1].length + aroidMats[2].length >= 1100) break;
  }
  aroidGeos.forEach((g, v) => addTiled(c.root, g, aroidMat, aroidMats[v], `Aroid${v}`, false, aroidCols[v]));

  // ---------------------------------------------------------------- understory palms
  const stemGeo = palmStemGeo(), crownGeo = palmCrownGeo();
  // (palm crowns sit on the stem's own top: see `top` below)
  const palmFrondMat = floraMaterial([0.070, 0.128, 0.040], 'fern');
  const stemMats: Matrix4[] = [], crownMats: Matrix4[] = [];
  const palmSpots: { x: number; z: number }[] = [];
  for (let i = 0; i < 4000 && palmSpots.length < 90; i++) {
    const x = -40 + hash2(i, 501.3) * 80, z = -40 + hash2(i, 503.9) * 80;
    if (clump(x, z, 17.3) < 0.48) continue;
    if (!floorOk(x, z, 7.0, 1.4)) continue;
    if (!trunkClear(x, z, 0.8)) continue;
    if (palmSpots.some((o) => Math.hypot(o.x - x, o.z - z) < 2.2)) continue;
    palmSpots.push({ x, z });
    const y = heightAt(x, z);
    const H = 2.0 + hash2(i, 505.1) * 2.6;
    const lean = (hash2(i, 507.7) - 0.5) * 0.16, ry = hash2(i, 509.3) * Math.PI * 2;
    q.setFromAxisAngle(up, ry);
    qb.setFromAxisAngle(new Vector3(1, 0, 0), lean);
    q.multiply(qb);
    p.set(x, y - 0.1, z);
    s.set(1, H, 1);
    const stem = new Matrix4().compose(p, q, s);
    stemMats.push(stem);
    const top = new Vector3(Math.sin(1.8) * 0.05, 1, 0).applyMatrix4(stem);
    const cs = 0.85 + hash2(i, 511.9) * 0.4;
    s.set(cs, cs, cs);
    crownMats.push(new Matrix4().compose(top.add(new Vector3(0, -0.05, 0)), q, s));
    // solid stem for the walker (r >= 0.14 counts as a solid trunk)
    c.occluders.push({ x, z, r: 0.14, y0: y, y1: y + H });
  }
  addTiled(c.root, stemGeo, c.barkMat, stemMats, 'PalmStem', true);
  addTiled(c.root, crownGeo, palmFrondMat, crownMats, 'PalmCrown', false);

  // ---------------------------------------------------------------- deadfall (mossy fallen logs, solid)
  c.logScene.updateMatrixWorld(true);
  const logParts: { geo: BufferGeometry; fungi: boolean; local: Matrix4 }[] = [];
  c.logScene.traverse((o) => { if (o instanceof Mesh) logParts.push({ geo: o.geometry, fungi: o.name.includes('Fungi'), local: o.matrixWorld.clone() }); });
  // long axis of the log in its own frame
  const bb = new Vector3(), bbMin = new Vector3(Infinity, Infinity, Infinity), bbMax = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const lp of logParts) {
    if (lp.fungi) continue;
    lp.geo.computeBoundingBox();
    const b = lp.geo.boundingBox!.clone().applyMatrix4(lp.local);
    bbMin.min(b.min); bbMax.max(b.max);
  }
  bb.subVectors(bbMax, bbMin);
  const axisX = bb.x >= bb.z;
  const logLen = Math.max(bb.x, bb.z), logR = bb.y * 0.5;
  const spots: [number, number][] = [];
  for (let i = 0; i < 6000 && spots.length < 10; i++) {
    const x = -34 + hash2(i, 601.3) * 68, z = -36 + hash2(i, 603.9) * 66;
    if (!floorOk(x, z, 7.5, 2.4)) continue;
    if (z > 17 && fallsLevel(x, z) < -0.5) continue;      // no deadfall in the falls basin (keeps the gully + shore open)
    if (z > 12) {                                           // nor lying across / beside the gully path (log ends reach ~4 m)
      const f = fallsField(x, z);
      if (Math.abs(f.c - RAMP.c) < RAMP.half + logLen * 0.6 && f.a > RAMP.a0 - logLen * 0.6 && f.a < RAMP.a1 + 3) continue;
    }
    if (!trunkClear(x, z, logLen * 0.55)) continue;
    if (spots.some(([a, b]) => Math.hypot(a - x, b - z) < 7)) continue;
    spots.push([x, z]);
  }
  // the lower-reach basking log (frame G1): half-sunk at the point-bar waterline, always the LAST spot
  spots.push([BASK_LOG.x, BASK_LOG.z]);
  const logInst: Matrix4[] = [];
  const logSpots: { x: number; z: number; yaw: number; len: number; top: number; ground: number }[] = [];
  spots.forEach(([x, z], k) => {
    const sc = k === spots.length - 1 ? 1.0 : 0.64 + hash2(k, 611.3) * 0.16;   // above a step, within a jump (the basking log: a big one)
    // lie roughly across the slope (logs roll to rest along the contour), resting on both ends
    const e = 0.4;
    const gx = heightAt(x + e, z) - heightAt(x - e, z), gz = heightAt(x, z + e) - heightAt(x, z - e);
    // (the basking log, last: it runs from the bar down into the river, like G1)
    const bask = k === spots.length - 1;
    const yaw = bask ? BASK_LOG.yaw : Math.atan2(gx, gz) + Math.PI / 2 + (hash2(k, 613.7) - 0.5) * 0.7;
    const half = logLen * sc * 0.5;
    const dx = Math.cos(yaw), dz = -Math.sin(yaw);
    const ya = heightAt(x - dx * half, z - dz * half), yb = heightAt(x + dx * half, z + dz * half);
    const pitch = Math.atan2(yb - ya, half * 2);
    const yc = Math.min((ya + yb) / 2, heightAt(x, z)) + logR * sc * (bask ? 0.6 : 0.15);
    q.setFromAxisAngle(up, yaw + (axisX ? 0 : -Math.PI / 2));
    qb.setFromAxisAngle(new Vector3(0, 0, 1), axisX ? pitch : 0);
    q.multiply(qb);
    if (!axisX) { qb.setFromAxisAngle(new Vector3(1, 0, 0), -pitch); q.multiply(qb); }
    qb.setFromAxisAngle(new Vector3(axisX ? 1 : 0, 0, axisX ? 0 : 1), hash2(k, 617.1) * Math.PI * 2); // roll
    q.multiply(qb);
    p.set(x, yc, z);
    s.set(sc, sc, sc);
    logInst.push(new Matrix4().compose(p, q, s));
    logSpots.push({ x, z, yaw, len: half * 2, top: yc + logR * sc, ground: heightAt(x, z) });
  });
  const ctr = new Vector3().addVectors(bbMin, bbMax).multiplyScalar(0.5);
  const recentre = new Matrix4().makeTranslation(-ctr.x, -ctr.y, -ctr.z);
  for (const lp of logParts) {
    const g = lp.geo.clone().applyMatrix4(new Matrix4().multiplyMatrices(recentre, lp.local));
    const im = new InstancedMesh(g, lp.fungi ? c.funMat : c.logMat, logInst.length);
    logInst.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    im.castShadow = true; im.receiveShadow = true;
    im.name = lp.fungi ? 'DeadfallFungi' : 'Deadfall';
    c.root.add(im);
    if (!lp.fungi) for (const m of logInst) {
      const wg = g.clone();
      for (const k of Object.keys(wg.attributes)) if (k !== 'position') wg.deleteAttribute(k);
      const ni = wg.index ? wg.toNonIndexed() : wg;
      ni.applyMatrix4(m);
      c.collide.push(ni);
    }
  }
  return {
    /** 0..1 ground-fern density at (x, z) (the walker slows a little in dense patches) */
    density: (x: number, z: number) => (floorOk(x, z, 5.6, 0.6) ? Math.min(1, Math.max(0, (clump(x, z, 3.1) - 0.34) * 2.4)) : 0),
    ferns: fernMats[0].length + fernMats[1].length,
    aroids: aroidMats.reduce((a, m) => a + m.length, 0),
    palms: palmSpots.length,
    logs: logInst.length,
    logSpots,
  };
}
