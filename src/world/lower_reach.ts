/**
 * Lower reach (pass 2, frame docs/art/frames/G1.jpg): the gravel point bar on the inside of the hard bend west of the
 * falls basin, and its ambient life.
 *  - Carbonemys-like giant side-necked turtles (Cerrejon, ~60 Mya: Carbonemys cofrinii lived with Titanoboa; shell
 *    ~1.5 m, low dark domed carapace, pleurodire neck folded sideways). One basks on the half-sunk log and slides
 *    into the river when you come close (back up on the log ~25 s later); one on the sand tucks its head sideways
 *    under the shell rim when you approach.
 *  - Dragonflies (Odonata long predate the Paleocene) hover-and-dart over the backwater and the shallows.
 * Everything is procedural, a few hundred triangles each; the update is O(n) with n < 20.
 */
import {
  BufferAttribute, BufferGeometry, CapsuleGeometry, Color, ConeGeometry, DoubleSide, Group, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Object3D, Quaternion, SphereGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FALLS_H } from '../water/falls_field';

/** the basking log (understory places it with the deadfall glTF) and the sand turtle */
export const BASK_LOG = { x: -42.8, z: 42.4, yaw: -1.19 };   // axis along the bar's fall line into the river
const SAND_TURTLE = { x: -38.8, z: 41.0 };
/** unit vector across the bar toward the river (inside of the bend -> channel) */
const TO_WATER = new Vector3(0.37, 0, 0.93).normalize();
const LVL = -FALLS_H;

function hash(i: number, k: number) { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); }
const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------------------------------------ turtle
/** carapace: a low dome with a flared marginal rim and a flat plastron, scutes in vertex colour (x fwd, unit length) */
function shellGeo(): BufferGeometry {
  const g = new SphereGeometry(0.5, 56, 28);
  const pa = g.getAttribute('position') as BufferAttribute;
  const col = new Float32Array(pa.count * 3);
  const base = new Color(0.095, 0.083, 0.055), seam = new Color(0.022, 0.019, 0.013), rim = new Color(0.120, 0.098, 0.060);
  const c = new Color();
  for (let i = 0; i < pa.count; i++) {
    let x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
    const r = Math.hypot(x, z) / 0.5;
    // plan: broader behind the middle (Carbonemys: wide, slightly tapered forward); dome low and flat-topped
    const wide = 0.86 + 0.08 * Math.tanh(-x * 3.0);
    z *= wide;
    y = y > 0 ? y * 0.44 * (1 - 0.18 * r * r) : y * 0.16;
    // marginal rim: a flare just above the plastron line
    const rimK = ss(0.82, 0.97, r) * (y > -0.02 ? 1 : 0);
    x *= 1 + 0.035 * rimK; z *= 1 + 0.05 * rimK;
    pa.setXYZ(i, x, y, z);
    // scutes: 5 vertebrals down the midline, 4 costals a side, a ring of marginals; dark seams between
    const u = x / 0.5, v = z / 0.5;
    const vert = Math.abs(v) < 0.22 ? Math.abs(Math.sin((u + 1) * Math.PI * 2.5)) : 1;
    const cost = Math.abs(v) >= 0.22 && r < 0.84 ? Math.abs(Math.sin(Math.atan2(v, u) * 4.0)) : 1;
    const seamK = Math.max(1 - ss(0.0, 0.12, vert), 1 - ss(0.0, 0.10, cost), 1 - ss(0.0, 0.04, Math.abs(Math.abs(v) - 0.22)) * (r < 0.84 ? 1 : 0), 1 - ss(0.0, 0.03, Math.abs(r - 0.84)));
    c.copy(base).lerp(rim, rimK).lerp(seam, seamK * 0.85);
    // seams are grooves (the scute edges read in the light, not only in the albedo)
    if (y > 0) { const gk = 1 - 0.022 * seamK; pa.setXYZ(i, x * gk, y * (1 - 0.06 * seamK), z * gk); }
    // growth rings / wear: a touch lighter at the scute centres, darker plastron
    const n = 0.85 + 0.3 * hash(Math.round(u * 9), Math.round(v * 9));
    if (y < 0) c.multiplyScalar(0.7);
    col.set([c.r * n, c.g * n, c.b * n], i * 3);
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

interface Turtle {
  g: Group; neck: Object3D; head: Object3D; limbs: Object3D[];
  home: Vector3; yaw: number; len: number;
  state: 'bask' | 'plop' | 'under' | 'climb'; t: number; tuck: number; look: number; onLog: boolean;
}

function buildTurtle(len: number, shellMat: MeshStandardMaterial, skinMat: MeshStandardMaterial, shell: BufferGeometry): Turtle {
  const g = new Group();
  g.name = 'Carbonemys';
  const sh = new Mesh(shell, shellMat);
  sh.scale.setScalar(len); sh.position.y = 0.075 * len; sh.castShadow = true; sh.receiveShadow = true;
  g.add(sh);
  // neck: a thick skin tube from under the front rim; head: blunt wedge with a pale lower jaw
  const neck = new Object3D(); neck.position.set(0.40 * len, 0.06 * len, 0); g.add(neck);
  const ng = new CapsuleGeometry(0.045 * len, 0.16 * len, 4, 10); ng.rotateZ(Math.PI / 2); ng.translate(0.09 * len, 0, 0);
  const nm = new Mesh(ng, skinMat); nm.castShadow = true; neck.add(nm);
  const head = new Object3D(); head.position.set(0.19 * len, 0.005 * len, 0); neck.add(head);
  const hg = new SphereGeometry(0.06 * len, 16, 10);
  { const p = hg.getAttribute('position') as BufferAttribute; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setX(i, x * (x > 0 ? 1.45 : 1.0)); p.setY(i, p.getY(i) * 0.72); } hg.computeVertexNormals(); }
  hg.translate(0.05 * len, 0, 0);
  const hm = new Mesh(hg, skinMat); hm.castShadow = true; head.add(hm);
  // eyes: small dark glossy beads high on the sides
  const eg = new SphereGeometry(0.011 * len, 8, 6);
  const eyeMat = new MeshStandardMaterial({ color: 0x0a0806, roughness: 0.15 });
  for (const sd of [-1, 1]) { const e = new Mesh(eg, eyeMat); e.position.set(0.085 * len, 0.022 * len, sd * 0.045 * len); head.add(e); }
  // flippers with claws (river turtle: webbed paddles), splayed
  const limbs: Object3D[] = [];
  const lg = new CapsuleGeometry(0.045 * len, 0.16 * len, 4, 8);
  { const p = lg.getAttribute('position') as BufferAttribute; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * 0.38); lg.computeVertexNormals(); }
  lg.rotateZ(Math.PI / 2); lg.translate(0.1 * len, 0, 0);
  for (const [fx, sd] of [[0.26, 1], [0.26, -1], [-0.30, 1], [-0.30, -1]] as const) {
    const o = new Object3D(); o.position.set(fx * len, 0.03 * len, sd * 0.32 * len);
    o.rotation.set(0, sd * (fx > 0 ? -1.0 : -2.3), 0);
    const m = new Mesh(lg, skinMat); m.castShadow = true; m.rotation.x = sd * 0.5; o.add(m); g.add(o); limbs.push(o);
  }
  const tg = new ConeGeometry(0.035 * len, 0.14 * len, 8); tg.rotateZ(Math.PI / 2); tg.translate(-0.52 * len, 0.03 * len, 0);
  g.add(new Mesh(tg, skinMat));
  return { g, neck, head, limbs, home: new Vector3(), yaw: 0, len, state: 'bask', t: 0, tuck: 0, look: 0, onLog: false };
}

// ------------------------------------------------------------------------------------------------ dragonflies
function dragonflyGeo(): { body: BufferGeometry; wings: BufferGeometry } {
  const ab = new CapsuleGeometry(0.0045, 0.062, 3, 6); ab.rotateZ(Math.PI / 2); ab.translate(-0.028, 0, 0);
  const th = new IcosahedronGeometry(0.009, 1); th.scale(1.3, 1, 1); th.translate(0.012, 0, 0);
  const hd = new IcosahedronGeometry(0.0075, 1); hd.translate(0.026, 0.001, 0);
  const body = mergeGeometries([ab.toNonIndexed(), th.toNonIndexed(), hd.toNonIndexed()])!;
  // four narrow wings (blurred: one quad each, alpha from vertex colour in the material)
  const w: number[] = [];
  const wing = (x0: number, side: number, len: number, wid: number) => {
    const a = [x0, 0.004, 0], b = [x0 + wid, 0.004, side * len], c = [x0 - wid * 0.4, 0.004, side * len];
    w.push(...a, ...b, ...c);
  };
  wing(0.016, 1, 0.05, 0.012); wing(0.016, -1, 0.05, 0.012); wing(0.004, 1, 0.047, 0.016); wing(0.004, -1, 0.047, 0.016);
  const wings = new BufferGeometry(); wings.setAttribute('position', new BufferAttribute(new Float32Array(w), 3)); wings.computeVertexNormals();
  return { body, wings };
}

interface Fly { p: Vector3; from: Vector3; to: Vector3; t: number; dur: number; hover: number; yaw: number; home: Vector3 }

export interface LowerReach {
  root: Group;
  update(time: number, dt: number, eye: Vector3, walking: boolean): void;
  /** debug / verify */
  stats(): { turtles: { state: string; tuck: number; pos: number[] }[]; flies: number };
}

export function buildLowerReach(o: { heightAt: (x: number, z: number) => number; collide: BufferGeometry[]; log?: { x: number; z: number; yaw: number; len: number; top: number } }): LowerReach {
  const root = new Group(); root.name = 'LowerReach';
  const shellMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0 });
  const skinMat = new MeshStandardMaterial({ color: new Color(0.075, 0.068, 0.048), roughness: 0.55, metalness: 0 });
  const shell = shellGeo();
  const turtles: Turtle[] = [];
  // sand turtle: adult, 1.5 m, nose to the water
  {
    const t = buildTurtle(1.5, shellMat, skinMat, shell);
    t.yaw = Math.atan2(-TO_WATER.z, TO_WATER.x) + 0.35;
    t.home.set(SAND_TURTLE.x, o.heightAt(SAND_TURTLE.x, SAND_TURTLE.z) - 0.02, SAND_TURTLE.z);
    t.g.position.copy(t.home); t.g.rotation.y = t.yaw;
    // settle the pitch to the bar slope
    const f = new Vector3(Math.cos(t.yaw), 0, -Math.sin(t.yaw));
    const yf = o.heightAt(t.home.x + f.x * 0.6, t.home.z + f.z * 0.6), yb = o.heightAt(t.home.x - f.x * 0.6, t.home.z - f.z * 0.6);
    t.g.rotation.z = Math.atan2(yf - yb, 1.2);
    root.add(t.g); turtles.push(t);
    // it does not move: the shell is a static collider (you step round it, not through it)
    const cg = new SphereGeometry(0.5, 12, 8); cg.scale(1.5, 0.5, 1.3);
    cg.applyMatrix4(new Matrix4().compose(t.home.clone().setY(t.home.y + 0.1), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), t.yaw), new Vector3(1, 1, 1)));
    const cn = cg.toNonIndexed();
    for (const k of Object.keys(cn.attributes)) if (k !== 'position') cn.deleteAttribute(k);
    o.collide.push(cn);
  }
  // log turtle: subadult on the half-sunk log, facing along the log toward its water end
  if (o.log) {
    const t = buildTurtle(0.95, shellMat, skinMat, shell);
    const ax = new Vector3(Math.cos(o.log.yaw), 0, -Math.sin(o.log.yaw));
    if (ax.dot(TO_WATER) < 0) ax.negate();
    t.yaw = Math.atan2(-ax.z, ax.x);
    t.home.set(o.log.x - ax.x * 0.35, o.log.top - 0.035, o.log.z - ax.z * 0.35);
    t.onLog = true;
    t.g.position.copy(t.home); t.g.rotation.y = t.yaw;
    root.add(t.g); turtles.push(t);
  }

  // dragonflies
  const dg = dragonflyGeo();
  const NF = 12;
  const bodyMat = new MeshStandardMaterial({ color: new Color(0.020, 0.045, 0.040), roughness: 0.25, metalness: 0.55 });
  const wingMat = new MeshStandardMaterial({ color: new Color(0.55, 0.56, 0.52), roughness: 0.2, transparent: true, opacity: 0.22, side: DoubleSide, depthWrite: false });
  const bodies = new InstancedMesh(dg.body, bodyMat, NF), wings = new InstancedMesh(dg.wings, wingMat, NF);
  bodies.frustumCulled = wings.frustumCulled = false;
  root.add(bodies, wings);
  const homes = [new Vector3(-49.7, 0, 43.4), new Vector3(-45.5, 0, 45.2), new Vector3(-41.0, 0, 43.8), new Vector3(-53.0, 0, 46.2)];
  const flies: Fly[] = [];
  for (let i = 0; i < NF; i++) {
    const h = homes[i % homes.length].clone(); h.y = LVL + 0.35 + hash(i, 3) * 0.6;
    const p = h.clone().add(new Vector3((hash(i, 5) - 0.5) * 3, 0, (hash(i, 7) - 0.5) * 3));
    flies.push({ p, from: p.clone(), to: p.clone(), t: 1, dur: 0.3, hover: hash(i, 9) * 2, yaw: hash(i, 11) * 6.28, home: h });
  }
  const _m = new Matrix4(), _q = new Quaternion(), _s = new Vector3(1, 1, 1), _up = new Vector3(0, 1, 0), _v = new Vector3();
  let seed = 1;

  function update(time: number, dt: number, eye: Vector3, walking: boolean) {
    dt = Math.min(dt, 0.05);
    for (const [k, t] of turtles.entries()) {
      const d = walking ? Math.hypot(eye.x - t.g.position.x, eye.z - t.g.position.z) : 99;
      // the head: slow sideways scans, gular pumping, a lift now and then; tucked sideways when you are close
      const wantTuck = d < (t.onLog ? 4.5 : 3.0) ? 1 : 0;
      t.tuck += (wantTuck - t.tuck) * Math.min(1, dt * (wantTuck ? 3.0 : 0.4));
      const scan = Math.sin(time * 0.23 + k * 2.1) * 0.35 + Math.sin(time * 0.071 + k) * 0.25;
      t.neck.rotation.y = scan * (1 - t.tuck) + t.tuck * 1.25 * (k % 2 ? 1 : -1);   // pleurodire: the neck folds sideways
      t.neck.rotation.z = (0.10 + 0.08 * ss(0.6, 1.0, Math.sin(time * 0.05 + k * 3))) * (1 - t.tuck) - 0.12 * t.tuck;
      t.neck.position.x = t.len * (0.40 - 0.08 * t.tuck);
      t.head.scale.y = 1 + 0.03 * Math.sin(time * 2.6 + k);                           // gular pumping
      if (!t.onLog) continue;
      // log turtle: plop -> under -> climb back
      t.t += dt;
      const fwd = _v.set(Math.cos(t.yaw), 0, -Math.sin(t.yaw));
      if (t.state === 'bask' && d < 3.2) { t.state = 'plop'; t.t = 0; }
      if (t.state === 'plop') {
        const u = Math.min(1, t.t / 1.3);
        t.g.position.copy(t.home).addScaledVector(fwd, 1.3 * ss(0, 1, u));
        t.g.position.y = t.home.y + (LVL - 0.35 - t.home.y) * ss(0.35, 1, u);
        t.g.rotation.z = -0.5 * Math.sin(Math.PI * Math.min(1, u * 1.4));
        for (const [i, l] of t.limbs.entries()) l.rotation.x = Math.sin(t.t * 9 + i * 1.6) * 0.4;
        if (u >= 1) { t.state = 'under'; t.t = 0; t.g.visible = false; }
      } else if (t.state === 'under') {
        if (t.t > 25 && d > 6) { t.state = 'climb'; t.t = 0; t.g.visible = true; }
      } else if (t.state === 'climb') {
        const u = Math.min(1, t.t / 4);
        t.g.position.copy(t.home).addScaledVector(fwd, 1.3 * (1 - ss(0, 1, u)));
        t.g.position.y = LVL - 0.12 + (t.home.y - LVL + 0.12) * ss(0.1, 0.9, u);
        t.g.rotation.z = 0.35 * Math.sin(Math.PI * u);
        for (const [i, l] of t.limbs.entries()) l.rotation.x = Math.sin(t.t * 4 + i * 1.6) * 0.3;
        if (u >= 1) { t.state = 'bask'; t.g.rotation.z = 0; for (const l of t.limbs) l.rotation.x = 0; }
        if (d < 3.2) { t.state = 'plop'; t.t = 0; }
      }
    }
    // dragonflies: hover (micro-drift), then a straight dart to a new perch-in-air near home; flee a close eye
    for (let i = 0; i < flies.length; i++) {
      const f = flies[i];
      if (f.t < 1) {
        f.t = Math.min(1, f.t + dt / f.dur);
        f.p.lerpVectors(f.from, f.to, ss(0, 1, f.t));
      } else {
        f.hover -= dt;
        f.p.y += Math.sin(time * 7 + i) * 0.0015;
        const near = walking && f.p.distanceTo(eye) < 1.4;
        if (f.hover <= 0 || near) {
          seed++;
          const r = near ? 2.5 : 1.6;
          f.from.copy(f.p);
          f.to.copy(f.home).add(_v.set((hash(seed, i) - 0.5) * 2 * r, (hash(seed, i + 40) - 0.5) * 0.5, (hash(seed, i + 80) - 0.5) * 2 * r));
          f.to.y = Math.max(LVL + 0.18, Math.min(LVL + 1.3, f.to.y));
          const gy = o.heightAt(f.to.x, f.to.z); if (f.to.y < gy + 0.25) f.to.y = gy + 0.25;
          f.dur = 0.18 + f.from.distanceTo(f.to) * 0.12; f.t = 0;
          f.yaw = Math.atan2(-(f.to.z - f.from.z), f.to.x - f.from.x);
          f.hover = 0.6 + hash(seed, i + 120) * 2.4;
        }
      }
      _q.setFromAxisAngle(_up, f.yaw);
      _m.compose(f.p, _q, _s);
      bodies.setMatrixAt(i, _m);
      wings.setMatrixAt(i, _m);
    }
    bodies.instanceMatrix.needsUpdate = true; wings.instanceMatrix.needsUpdate = true;
  }
  return {
    root, update,
    stats: () => ({ turtles: turtles.map((t) => ({ state: t.state, tuck: +t.tuck.toFixed(2), pos: t.g.position.toArray().map((v) => +v.toFixed(2)) })), flies: flies.length }),
  };
}
