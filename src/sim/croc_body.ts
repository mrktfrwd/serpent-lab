/**
 * Procedural skinned dyrosaurid body: spine loft + 4 IK limbs with digits, rebuilt on the CPU every frame
 * (same approach as the Titanoboa skin). Replaces the old rigid torso / 170-tri stub legs / 2-morph tail.
 *
 * Coordinates: croc forward = +F, up = +U, left = U x F (matches the old local frame: +Z fwd, +Y up, +X left).
 * Spine arc s is measured in metres BEHIND the occiput (s = 0 at the back of the skull, s = BODY_LEN at tail tip).
 *
 * Motion:
 *  - The spine follows the trail of its own neck (follow-the-leader), so turns bend the whole body naturally.
 *  - Gait-locked lateral undulation (trunk standing wave + travelling tail swing), body height per mode.
 *  - Feet are planted in the world during stance and swung on an arc to a predicted landing (lateral-sequence
 *    walk LH -> LF -> RH -> RF), solved with two-bone IK (elbows point back, knees forward-out, as in crocodilians).
 *  - Swim: legs tucked along the flanks, tail-driven travelling wave, back awash.
 *  - Struggle: clawing feet, head thrash, tail lashes and a death-roll attempt (whole-body roll about the spine).
 */
import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, type Material, type Object3D, Quaternion, Vector3 } from 'three';

export const BODY_LEN = 3.9;
export const S_SHOULDER = 0.45;
export const S_HIP = 1.95;
export const S_ROOT = 1.15;

export type CrocMode = 'rest' | 'walk' | 'slide' | 'swim' | 'struggle';

const RING_DS = 0.04;                 // physics spine spacing
const N_RINGS = Math.round(BODY_LEN / RING_DS) + 1;
const RING_S = 64;                    // skin: vertices around
const SKIN_DS = 0.02;                 // skin: ring spacing
const N_SKIN = Math.round(BODY_LEN / SKIN_DS) + 1;
const CREST_DS = 0.012;
const WEB_R = 5;
/** Paired tail-crest rows over the tail base, merging into a single row toward the tip (E1). */
const CREST_ROWS: { s0: number; s1: number; side: number; off: number; height: (s: number) => number }[] = [
  { s0: S_HIP - 0.08, s1: 2.95, side: 1, off: 0.042, height: (s) => 0.030 + 0.042 * smoothstep(S_HIP, 2.8, s) },
  { s0: S_HIP - 0.08, s1: 2.95, side: -1, off: 0.042, height: (s) => 0.030 + 0.042 * smoothstep(S_HIP, 2.8, s) },
  { s0: 2.82, s1: BODY_LEN - 0.03, side: 0, off: 0, height: (s) => 0.014 + 0.055 * (1 - smoothstep(2.9, BODY_LEN, s)) },
];

/** Rest cross-section point at ring fraction a (0 dorsal -> 0.5 belly): flat belly, fuller lower flanks. */
function ringXY(a: number, w: number, h: number, tailU: number): [number, number] {
  const th = a * Math.PI * 2;
  const ct = Math.cos(th), sn = Math.sin(th);
  const y = ct >= 0 ? h * Math.pow(ct, 0.85) : -h * Math.pow(-ct, 0.55) * 0.92;
  // ring runs top -> right -> belly -> left so the winding faces outward; tail compressed toward the tip
  const x = -w * Math.sign(sn) * Math.pow(Math.abs(sn), 0.8) * (1 - 0.35 * tailU);
  return [x, y];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function lerpTable(tab: [number, number][], s: number): number {
  if (s <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    if (s <= tab[i][0]) {
      const [s0, v0] = tab[i - 1], [s1, v1] = tab[i];
      const f = (s - s0) / (s1 - s0);
      const g = f * f * (3 - 2 * f);
      return v0 + (v1 - v0) * g;
    }
  }
  return tab[tab.length - 1][1];
}

// Half-width / half-height profiles (m) from the E1 board proportions vs the 0.55 m snake girth
const W_TAB: [number, number][] = [[0, 0.19], [0.3, 0.265], [0.55, 0.33], [1.1, 0.385], [1.6, 0.36], [1.9, 0.3], [2.2, 0.215], [2.8, 0.13], [3.4, 0.065], [3.9, 0.018]];
const H_TAB: [number, number][] = [[0, 0.132], [0.3, 0.185], [0.55, 0.235], [1.1, 0.275], [1.6, 0.27], [1.9, 0.24], [2.2, 0.205], [2.8, 0.15], [3.4, 0.09], [3.9, 0.03]];
export const widthAt = (s: number) => lerpTable(W_TAB, s);
export const heightAt = (s: number) => lerpTable(H_TAB, s);

interface LimbDef {
  name: string; side: 1 | -1; front: boolean; s: number;
  l1: number; l2: number; footLen: number; footW: number;
  r: [number, number, number]; // radius at socket, elbow/knee, wrist/ankle
  digits: number; digitLen: number; phase: number;
}
const LIMBS: LimbDef[] = [
  // short, stout crocodilian limbs (forelimb ~0.46 m, hind ~0.58 m for a ~4.6 m animal)
  { name: 'FL', side: 1, front: true, s: S_SHOULDER, l1: 0.25, l2: 0.21, footLen: 0.13, footW: 0.14, r: [0.15, 0.095, 0.046], digits: 5, digitLen: 0.115, phase: 0.25 },
  { name: 'FR', side: -1, front: true, s: S_SHOULDER, l1: 0.25, l2: 0.21, footLen: 0.13, footW: 0.14, r: [0.15, 0.095, 0.046], digits: 5, digitLen: 0.115, phase: 0.75 },
  { name: 'BL', side: 1, front: false, s: S_HIP, l1: 0.31, l2: 0.27, footLen: 0.17, footW: 0.17, r: [0.205, 0.12, 0.056], digits: 4, digitLen: 0.155, phase: 0.0 },
  { name: 'BR', side: -1, front: false, s: S_HIP, l1: 0.31, l2: 0.27, footLen: 0.17, footW: 0.17, r: [0.205, 0.12, 0.056], digits: 4, digitLen: 0.155, phase: 0.5 },
];
const DUTY = 0.68;

export interface CrocWorld {
  groundY: (x: number, z: number) => number;
  /** top of rocks / root knees / logs as well as the terrain (head clearance, planted feet); defaults to groundY */
  surfaceY?: (x: number, z: number) => number;
  waterY: (x: number, z: number) => number;
}

interface LegState {
  foot: Vector3;       // planted / swinging foot (wrist/ankle ground contact point)
  liftFrom: Vector3;
  landAt: Vector3;
  swinging: boolean;
  socket: Vector3;
  elbow: Vector3;
  wrist: Vector3;
  toe: Vector3;
  footDir: Vector3;
}

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _d = new Vector3(), _e = new Vector3();
const _t0 = new Vector3(), _t1 = new Vector3();
const _q0 = new Quaternion();
const _sP = new Vector3(), _sF = new Vector3(), _sU = new Vector3(), _sL = new Vector3();
const UP = new Vector3(0, 1, 0);

/** Tube loft writer: appends rings of `seg` verts (+ caps excluded) into shared arrays. */
class Loft {
  pos: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  vcount = 0;
  ringStrip(rings: number, seg: number, reverse = false) {
    const base = this.vcount;
    for (let r = 0; r < rings - 1; r++) {
      for (let k = 0; k < seg; k++) {
        const a = base + r * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1;
        if (reverse) this.idx.push(a, b, c, b, d, c);
        else this.idx.push(a, c, b, b, c, d);
      }
    }
    this.vcount += rings * (seg + 1);
  }
}

export class CrocBody {
  readonly group = new Group();
  readonly mesh: Mesh;
  readonly geo: BufferGeometry;
  readonly headAnchor = new Group();

  mode: CrocMode = 'rest';
  /** world xz the croc walks / swims toward (null = hold) */
  goal: Vector3 | null = null;
  /** free roam: lunge / haul-out factor on the cruise speed */
  speedScale = 1;
  heading = 0;
  speed = 0;
  gaitPhase = 0;
  swimPhase = 0;
  struggle = 0;        // 0..1 intensity (driven by owner)
  rollAngle = 0;       // death-roll attempt (rad about the spine)
  squeeze = 0;         // rib compression 0..1
  jawOpen = 0.06;
  headYaw = 0;
  headPitch = 0;
  breath = 0;
  time = 0;
  /** extra lateral offset impulse (recoil), decays */
  recoilSide = 0;
  recoilVel = 0;
  rollVel = 0;
  private prevMode: CrocMode = 'rest';
  private readonly straightF = new Vector3(0, 0, 1);
  /** body lift when held up by constricting coils (m) */
  coilLift = 0;

  // Trail of the occiput (s = 0) for follow-the-leader spine
  private tp: Vector3[] = [];
  private to: number[] = [];
  private odo = 0;
  readonly neck = new Vector3();

  // Per-ring spine state (world)
  readonly ringP: Vector3[] = Array.from({ length: N_RINGS }, () => new Vector3());
  readonly ringF: Vector3[] = Array.from({ length: N_RINGS }, () => new Vector3());
  readonly ringU: Vector3[] = Array.from({ length: N_RINGS }, () => new Vector3());
  readonly ringL: Vector3[] = Array.from({ length: N_RINGS }, () => new Vector3());
  private readonly baseP: Vector3[] = Array.from({ length: N_RINGS }, () => new Vector3());
  private readonly hAbove = new Float32Array(N_RINGS);
  private heightInit = false;
  private hRate = 1;
  /** struggle tail-lash phase (advanced at a rate that rises with struggle intensity) */
  private lashPhase = 0;
  /** eased lash amplitude (struggle bursts start instantly; the tail winds up over ~0.3 s) */
  private lashAmp = 0;

  readonly legs: LegState[] = LIMBS.map(() => ({
    foot: new Vector3(), liftFrom: new Vector3(), landAt: new Vector3(), swinging: false,
    socket: new Vector3(), elbow: new Vector3(), wrist: new Vector3(), toe: new Vector3(), footDir: new Vector3(),
  }));

  /** ground-clearance probes: lowest head / jaw / teeth points per slice, in each object's local space */
  private probes: { obj: Object3D; pts: Vector3[] }[] = [];
  /** extra head pitch-up and lift that keep the jaw out of the ground (smoothed) */
  clearPitch = 0;
  clearLift = 0;
  private levelPitch = 0;
  /** worst remaining head-vs-ground penetration after the solve (m, verify) */
  headPen = 0;
  private readonly headF = new Vector3();
  private readonly headU = new Vector3();
  private posAttr: BufferAttribute;
  private readonly relief: Float32Array;
  private skinDirty = true;
  private wcur = 0;
  private world: CrocWorld;

  constructor(material: Material, world: CrocWorld) {
    this.world = world;
    this.relief = this.buildRelief();
    this.geo = new BufferGeometry();
    // Build topology once with a dummy pose, then only positions/normals update per frame
    const loft = this.buildLoft(true);
    this.posAttr = new BufferAttribute(new Float32Array(loft.pos), 3);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('uv', new BufferAttribute(new Float32Array(loft.uv), 2));
    this.geo.setAttribute('color', new BufferAttribute(new Float32Array(loft.col), 4));
    this.geo.setIndex(loft.idx);
    this.geo.computeVertexNormals();
    this.mesh = new Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'CrocSkin';
    // Skin is rebuilt once per rendered frame (not per physics substep)
    this.mesh.onBeforeRender = () => { if (this.skinDirty) this.writeSkin(); };
    this.group.add(this.mesh, this.headAnchor);
  }

  /** after restoreState (frame back-step): rebuild the skin from the restored spine / legs */
  refreshAfterRestore() { this.skinDirty = true; }

  // ---------------------------------------------------------------- trail
  /** Lay the body straight: occiput at `neckPos`, facing `yaw` (rad, atan2(fx, fz)). */
  place(neckPos: Vector3, yaw: number) {
    this.heading = yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    this.tp = [];
    this.to = [];
    const n = 60;
    for (let k = 0; k <= n; k++) {
      const s = BODY_LEN + 0.5 - (k / n) * (BODY_LEN + 0.5);
      this.tp.push(new Vector3(neckPos.x - fx * s, neckPos.y, neckPos.z - fz * s));
      this.to.push(BODY_LEN + 0.5 - s);
    }
    this.odo = BODY_LEN + 0.5;
    this.neck.copy(neckPos);
    this.speed = 0;
    // full dynamic-state reset: recoil / roll / lash state from a previous scenario kicked the tail on restart
    this.recoilSide = 0; this.recoilVel = 0; this.rollAngle = 0; this.rollVel = 0;
    this.lashAmp = 0; this.lashPhase = 0; this.levelPitch = 0; this.gaitPhase = 0; this.swimPhase = 0;
    this.prevMode = this.mode;
    this.straightF.set(Math.sin(yaw), 0, Math.cos(yaw)); // seized pose straightens along the placed heading
    this.heightInit = false;
    this.solveSpine();
    this.heightInit = true;
    this.clearPitch = 0;
    this.clearLift = 0;
    this.placeHead(1);
    this.bendNeck();
    for (let i = 0; i < LIMBS.length; i++) {
      this.neutralFoot(i, this.legs[i].foot);
      this.legs[i].swinging = false;
    }
  }

  /** Arc length of the live neck along the trail (the newest trail point plus the distance to the neck). */
  private odoLive(): number {
    const last = this.tp[this.tp.length - 1];
    return this.odo + Math.hypot(this.neck.x - last.x, this.neck.z - last.z);
  }

  private sampleTrail(D: number, out: Vector3): Vector3 {
    const to = this.to, tp = this.tp;
    if (D <= to[0]) {
      // extrapolate straight behind the oldest point
      const f = _e.subVectors(tp[1], tp[0]).normalize();
      return out.copy(tp[0]).addScaledVector(f, D - to[0]);
    }
    const last = to.length - 1;
    if (D >= to[last]) {
      // between the newest trail point and the live neck: the body moves every frame, not in 2 cm steps
      const live = this.odoLive();
      const f = live > to[last] + 1e-6 ? Math.min(1, (D - to[last]) / (live - to[last])) : 0;
      return out.lerpVectors(tp[last], this.neck, f);
    }
    let lo = 0, hi = last;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (to[mid] <= D) lo = mid; else hi = mid;
    }
    return out.lerpVectors(tp[lo], tp[hi], (D - to[lo]) / Math.max(1e-6, to[hi] - to[lo]));
  }

  /** Translate the whole body rigidly (used by recoil / setPose re-targeting). */
  shift(dx: number, dz: number) {
    for (const p of this.tp) { p.x += dx; p.z += dz; }
    this.neck.x += dx; this.neck.z += dz;
    for (const l of this.legs) { l.foot.x += dx; l.foot.z += dz; l.landAt.x += dx; l.landAt.z += dz; l.liftFrom.x += dx; l.liftFrom.z += dz; }
  }

  // ---------------------------------------------------------------- per-frame update
  update(dt: number) {
    this.time += dt;
    this.breath = Math.sin(this.time * 1.3);

    // --- locomotion of the occiput
    const swim = this.mode === 'swim';
    const moving = this.mode === 'walk' || this.mode === 'slide' || swim;
    let vT = 0;
    if (moving && this.goal) {
      const dx = this.goal.x - this.neck.x, dz = this.goal.z - this.neck.z;
      const dist = Math.hypot(dx, dz);
      const want = Math.atan2(dx, dz);
      let dYaw = want - this.heading;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const vMax = (swim ? 1.3 : this.mode === 'slide' ? 0.75 : 0.95) * this.speedScale;
      vT = vMax * smoothstep(0.15, 1.2, dist) * (1 - 0.5 * smoothstep(0.4, 1.4, Math.abs(dYaw)));
      const maxTurn = (Math.max(this.speed, 0.05) / 1.3) * dt;
      this.heading += Math.max(-maxTurn, Math.min(maxTurn, dYaw));
    }
    this.speed += (vT - this.speed) * Math.min(1, dt * (swim ? 1.2 : 2.5));
    if (this.speed > 1e-4) {
      // forward motion with a small gait-locked yaw sway of the head end
      const sway = (swim ? 0.06 : 0.1) * Math.sin(this.gaitPhase * Math.PI * 2);
      const dir = this.heading + sway;
      this.neck.x += Math.sin(dir) * this.speed * dt;
      this.neck.z += Math.cos(dir) * this.speed * dt;
      const last = this.tp[this.tp.length - 1];
      const step = Math.hypot(this.neck.x - last.x, this.neck.z - last.z);
      if (step > 0.02) {
        this.odo += step;
        this.tp.push(this.neck.clone());
        this.to.push(this.odo);
        if (this.tp.length > 400) { this.tp.splice(0, 100); this.to.splice(0, 100); }
      }
    }
    // gait clocks
    const stride = this.mode === 'slide' ? 0.55 : 0.85;
    this.gaitPhase = (this.gaitPhase + (this.speed / stride) * dt) % 1;
    this.swimPhase += dt * (swim ? 1.2 + this.speed * 1.4 : 0);
    this.lashAmp += (this.struggle - this.lashAmp) * Math.min(1, dt * 3.5);
    this.lashPhase += dt * (3.2 + 3.6 * this.lashAmp);
    // recoil: damped spring driven by impulse velocity (smooth shove), limited while held in coils
    this.recoilVel += (-this.recoilSide * 30 - this.recoilVel * 7) * dt;
    this.recoilSide = Math.max(-0.25, Math.min(0.25, this.recoilSide + this.recoilVel * dt));
    if (this.mode === 'struggle') this.recoilSide *= 0.6;

    // Seized: the coils pull the spine straight along the torso axis (the constriction coils are laid out for a
    // straight croc; a curved walk-in spine left the hips inside the coils).
    if (this.mode === 'struggle') {
      if (this.prevMode !== 'struggle') {
        const k = Math.round(S_ROOT / RING_DS);
        this.straightF.copy(this.ringF[k]).setY(0).normalize();
      }
      const kk = Math.min(1, dt * 2.5);
      for (let k = 0; k < this.tp.length; k++) {
        const d = this.odoLive() - this.to[k];
        _e.copy(this.neck).addScaledVector(this.straightF, -d);
        this.tp[k].x += (_e.x - this.tp[k].x) * kk;
        this.tp[k].z += (_e.z - this.tp[k].z) * kk;
      }
    }
    this.prevMode = this.mode;

    // death-roll attempt: roll grows in struggle bursts but is limited (coils resist)
    const rollT = this.mode === 'struggle' ? Math.sin(this.time * 2.6) * 0.42 * this.struggle : 0;
    this.rollVel += (-this.rollVel * 6) * dt;
    this.rollAngle += (rollT - this.rollAngle) * Math.min(1, dt * 4) + this.rollVel * dt;
    this.rollAngle = Math.max(-0.45, Math.min(0.45, this.rollAngle));

    this.hRate = Math.min(1, dt * 5);
    this.solveSpine();
    this.heightInit = true;
    this.placeHead(dt);
    this.bendNeck();
    this.solveLegs(dt);
    this.skinDirty = true;
  }

  // ---------------------------------------------------------------- spine
  private bodyHeight(s: number): number {
    // centre-line height above the ground under it. The neck is carried so the top line runs fairly straight
    // into the skull (the belly line rises instead), more so when walking than when resting the chin on the mud.
    const carry = this.mode === 'walk' || this.mode === 'swim' ? 0.75 : 0.35;
    const H = heightAt(s) + (heightAt(0.6) - heightAt(s)) * carry * (1 - smoothstep(0.2, 0.6, s));
    switch (this.mode) {
      case 'walk': {
        // high walk: trunk lifted, tail drags (tip on the ground)
        // head carried near body level (it only dips a little at the neck)
        const lift = 0.2 * (1 - smoothstep(S_HIP + 0.1, BODY_LEN, s)) * (0.7 + 0.3 * smoothstep(-0.1, 0.4, s));
        return H * 0.92 + lift;
      }
      case 'slide': return H * 0.85 + 0.03 * (1 - smoothstep(S_HIP, BODY_LEN, s));
      // held up on the coils (trunk only: neck and tail stay on the mud), legs scrambling for the ground
      case 'struggle': return H * 0.86 + this.coilLift * smoothstep(-0.3, 0.4, s) * (1 - smoothstep(S_HIP, S_HIP + 0.9, s));
      default: return H * 0.86; // rest: belly on the mud
    }
  }

  private solveSpine() {
    const W = this.world;
    const swim = this.mode === 'swim';
    const st = this.struggle;
    const t = this.time;
    const gp = this.gaitPhase * Math.PI * 2;
    const live = this.odoLive();
    // 1. centre line from the trail (flat), kept separately so the lateral directions below come from an
    //    unmodified curve. (Reading neighbours that were already offset made the tail-tip direction spin:
    //    0.25 m offsets against 0.04 m ring spacing -> the tail flickered sideways by up to 0.6 m per frame.)
    const base = this.baseP;
    for (let k = 0; k < N_RINGS; k++) {
      this.sampleTrail(live - k * RING_DS, base[k]);
      base[k].y = 0;
    }
    // 2. lateral undulation + tail lash, perpendicular to the base tangent
    for (let k = 0; k < N_RINGS; k++) {
      const s = k * RING_DS;
      const a = base[Math.max(0, k - 1)], b = base[Math.min(N_RINGS - 1, k + 1)];
      const ax = a.x - b.x, az = a.z - b.z;
      const l = Math.hypot(ax, az) || 1;
      const lx = -az / l, lz = ax / l; // horizontal left
      let off = 0;
      const tailU = smoothstep(S_HIP - 0.2, BODY_LEN, s);
      if (swim) {
        const amp = 0.03 + 0.42 * tailU ** 1.4;
        off = Math.sin(this.swimPhase * Math.PI * 2 - s * 2.0) * amp;
      } else {
        const moveK = smoothstep(0.02, 0.3, this.speed);
        // trunk standing wave (shoulders and hips swing opposite), tail travelling swing
        const trunk = Math.sin(gp) * 0.05 * Math.cos(((s - S_SHOULDER) / (S_HIP - S_SHOULDER)) * Math.PI) * (1 - tailU);
        const tail = Math.sin(gp - (s - S_HIP) * 1.6) * 0.18 * tailU ** 1.2;
        off = (trunk + tail) * moveK;
        // idle tail curl + struggle lashes (a slower, heavier sweep travelling to the tip)
        off += Math.sin(t * 0.35) * 0.05 * tailU ** 2;
        off += this.lashAmp * Math.sin(this.lashPhase - s * 1.7) * 0.34 * tailU ** 1.3;
      }
      off += this.recoilSide * (1 - smoothstep(0, BODY_LEN, s) * 0.5);
      const P = this.ringP[k];
      P.set(base[k].x + lx * off, 0, base[k].z + lz * off);
    }
    // heights (constricted: the trunk rides the coils on a straight line between shoulder and hip ground heights,
    // so the rigid croc-local coil layout keeps fitting on sloped / bumpy mud)
    const kSh = Math.round(S_SHOULDER / RING_DS), kHip = Math.round(S_HIP / RING_DS);
    const gSh = W.groundY(this.ringP[kSh].x, this.ringP[kSh].z), gHip = W.groundY(this.ringP[kHip].x, this.ringP[kHip].z);
    for (let k = 0; k < N_RINGS; k++) {
      const s = k * RING_DS;
      const P = this.ringP[k];
      let g = W.groundY(P.x, P.z);
      if (this.mode === 'struggle') {
        const gLin = gSh + (gHip - gSh) * ((s - S_SHOULDER) / (S_HIP - S_SHOULDER));
        const trunkW = smoothstep(-0.2, 0.3, s) * (1 - smoothstep(S_HIP, S_HIP + 0.6, s));
        g = g + (gLin - g) * trunkW;
      }
      const w = W.waterY(P.x, P.z);
      let y = g + this.bodyHeight(s);
      if (swim) y = Math.max(g + heightAt(s) * 0.9, w - heightAt(s) * 0.35);
      else if (w - g > heightAt(s) * 2.2) y = Math.max(y, w - heightAt(s) * 0.35); // floats where deep
      // struggle: shoulders heave
      y += st * Math.abs(Math.sin(t * 6.8)) * 0.03 * (1 - smoothstep(S_HIP, BODY_LEN, s));
      // ease the height above the ground between modes (walk -> seized dropped the trunk 0.2 m in one frame)
      const above = y - g;
      if (this.heightInit) this.hAbove[k] += (above - this.hAbove[k]) * this.hRate;
      else this.hAbove[k] = above;
      P.y = g + this.hAbove[k];
    }
    // light smoothing of heights so cobbles don't kink the spine
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 1; k < N_RINGS - 1; k++) {
        const P = this.ringP[k];
        P.y = Math.max(P.y, (this.ringP[k - 1].y + this.ringP[k + 1].y) * 0.5 * 0.6 + P.y * 0.4);
      }
    }
    // inextensible: re-space the rings head -> tail at exactly RING_DS (lateral waves would otherwise stretch
    // the tail; this also keeps the tail length constant whatever the lash does)
    for (let k = 1; k < N_RINGS; k++) {
      const A = this.ringP[k - 1], B = this.ringP[k];
      _a.subVectors(B, A);
      const l = _a.length();
      if (l > 1e-6) B.copy(A).addScaledVector(_a, RING_DS / l);
    }
    // frames
    for (let k = 0; k < N_RINGS; k++) {
      const a = this.ringP[Math.max(0, k - 1)], b = this.ringP[Math.min(N_RINGS - 1, k + 1)];
      const F = this.ringF[k].subVectors(a, b).normalize();
      const s = k * RING_DS;
      const roll = this.rollAngle * (0.55 + 0.45 * (1 - smoothstep(0, BODY_LEN, s)));
      const L = this.ringL[k].crossVectors(UP, F).normalize();
      const U = this.ringU[k].crossVectors(F, L).normalize();
      if (Math.abs(roll) > 1e-4) {
        const c = Math.cos(roll), sn = Math.sin(roll);
        _b.copy(U).multiplyScalar(c).addScaledVector(L, sn);
        L.multiplyScalar(c).addScaledVector(U, -sn);
        U.copy(_b);
      }
    }
  }

  /** Spine frame at arc s (interpolated ring). */
  frameAt(s: number, P: Vector3, F: Vector3, U: Vector3, L: Vector3) {
    const f = Math.max(0, Math.min(N_RINGS - 1.001, s / RING_DS));
    const k = Math.floor(f), u = f - k;
    P.lerpVectors(this.ringP[k], this.ringP[k + 1], u);
    F.lerpVectors(this.ringF[k], this.ringF[k + 1], u).normalize();
    U.lerpVectors(this.ringU[k], this.ringU[k + 1], u).normalize();
    L.lerpVectors(this.ringL[k], this.ringL[k + 1], u).normalize();
  }

  private surfY(x: number, z: number) { return (this.world.surfaceY ?? this.world.groundY)(x, z); }

  // ---------------------------------------------------------------- legs
  private socketOf(i: number, out: Vector3, F: Vector3, U: Vector3, L: Vector3) {
    const d = LIMBS[i];
    const P = _c;
    this.frameAt(d.s, P, F, U, L);
    const w = widthAt(d.s), h = heightAt(d.s);
    out.copy(P).addScaledVector(L, d.side * w * 0.78).addScaledVector(U, -h * 0.28);
  }

  /** Neutral planted foot position for leg i under the current body (world). */
  private neutralFoot(i: number, out: Vector3) {
    const d = LIMBS[i];
    const F = _a, U = _b, L = _d;
    this.socketOf(i, out, F, U, L);
    // sprawl at rest / struggle (elbows and knees out), feet more under the body in the high walk
    const reach = (d.front ? 0.32 : 0.37) * (this.mode === 'walk' ? 0.8 : this.mode === 'struggle' ? 1.2 : 1.0);
    const fwd = this.mode === 'struggle' ? (d.front ? 0.34 : -0.36) : (d.front ? 0.12 : -0.02);
    out.addScaledVector(L, d.side * reach).addScaledVector(F, fwd);
    out.y = this.surfY(out.x, out.z);
    return out;
  }

  private solveLegs(dt: number) {
    const swim = this.mode === 'swim';
    const moving = (this.mode === 'walk' || this.mode === 'slide') && this.speed > 0.03;
    const stride = this.mode === 'slide' ? 0.55 : 0.85;
    const F = new Vector3(), U = new Vector3(), L = new Vector3();
    const nf = new Vector3();
    for (let i = 0; i < LIMBS.length; i++) {
      const d = LIMBS[i];
      const leg = this.legs[i];
      this.socketOf(i, leg.socket, F, U, L);
      this.neutralFoot(i, nf);

      if (swim) {
        // tucked: forelimbs pressed back along the flanks, hind limbs trailing beside the tail
        const back = d.front ? 0.42 : 0.62;
        leg.foot.copy(leg.socket).addScaledVector(F, -back).addScaledVector(L, d.side * 0.16).addScaledVector(U, -0.06);
        leg.swinging = false;
      } else if (moving) {
        const ph = (this.gaitPhase - d.phase + 1) % 1;
        const inSwing = ph >= DUTY;
        if (inSwing && !leg.swinging) {
          leg.swinging = true;
          leg.liftFrom.copy(leg.foot);
          // land ahead of neutral by half the stance travel
          // land ahead of neutral by half the stance travel (stance length = duty x stride)
          leg.landAt.copy(nf).addScaledVector(F, DUTY * stride * 0.5);
          leg.landAt.y = this.surfY(leg.landAt.x, leg.landAt.z);
        }
        if (inSwing) {
          const u = (ph - DUTY) / (1 - DUTY);
          const e = u * u * (3 - 2 * u);
          leg.foot.lerpVectors(leg.liftFrom, leg.landAt, e);
          leg.foot.y += Math.sin(u * Math.PI) * (d.front ? 0.1 : 0.13);
        } else {
          leg.swinging = false;
          // planted: keep world position (no slide); stick to ground height
          leg.foot.y = this.surfY(leg.foot.x, leg.foot.z);
        }
        // safety: never overreach
        const maxR = d.l1 + d.l2 + d.footLen * 0.2;
        if (leg.foot.distanceTo(leg.socket) > maxR) leg.foot.lerp(nf, 0.5);
      } else {
        // standing / resting / struggling: ease feet to neutral, claw when struggling
        leg.swinging = false;
        const st = this.struggle;
        nf.addScaledVector(F, Math.sin(this.time * 9.5 + i * 1.7) * 0.10 * st);
        nf.addScaledVector(L, d.side * Math.cos(this.time * 9.5 + i * 1.7) * 0.05 * st);
        nf.y += Math.max(0, Math.sin(this.time * 9.5 + i * 1.7)) * 0.08 * st;
        leg.foot.lerp(nf, Math.min(1, dt * (st > 0.1 ? 10 : 3)));
        if (this.mode !== 'struggle') leg.foot.y = Math.max(leg.foot.y, this.surfY(leg.foot.x, leg.foot.z));
      }

      // foot direction: toes forward-outward on the ground plane
      leg.footDir.copy(F).multiplyScalar(d.front ? 0.75 : 0.9).addScaledVector(L, d.side * (d.front ? 0.66 : 0.42));
      if (swim) leg.footDir.copy(F).multiplyScalar(-1).addScaledVector(L, d.side * 0.2);
      leg.footDir.y = 0;
      leg.footDir.normalize();
      // wrist/ankle sits above the heel of the foot
      leg.wrist.copy(leg.foot).addScaledVector(leg.footDir, -d.footLen * 0.35);
      leg.wrist.y += swim ? 0 : 0.045;

      // two-bone IK: socket -> elbow/knee -> wrist/ankle
      const pole = _e.copy(F).multiplyScalar(d.front ? -0.9 : 0.9).addScaledVector(L, d.side * 0.8).addScaledVector(U, 0.35);
      // struggling under coils: elbows / knees splay sideways (away from the coil zone between the girdles)
      if (this.mode === 'struggle') pole.copy(F).multiplyScalar(d.front ? 0.25 : -0.25).addScaledVector(L, d.side).addScaledVector(U, 0.45);
      if (swim) pole.copy(L).multiplyScalar(d.side).addScaledVector(U, 0.5);
      solveTwoBone(leg.socket, leg.wrist, d.l1, d.l2, pole, leg.elbow);

      // The IK solver may pull an unreachable wrist back toward the body. Build the foot from that solved
      // wrist, otherwise the old ground-pinned toe stretches the pad into a blade during constriction.
      leg.toe.copy(leg.wrist).addScaledVector(leg.footDir, d.footLen);
      if (!swim) {
        const ground = this.surfY(leg.toe.x, leg.toe.z) + 0.03 + (leg.swinging ? 0.06 : 0);
        const dy = Math.max(-d.footLen * 0.3, Math.min(d.footLen * 0.3, ground - leg.wrist.y));
        leg.toe.copy(leg.wrist).addScaledVector(leg.footDir, Math.sqrt(d.footLen * d.footLen - dy * dy));
        leg.toe.y += dy;
      }
    }
  }

  // ---------------------------------------------------------------- skin
  /**
   * Static radial relief of the body (m, outward), from the rest-pose surface in metres: keeled dorsal osteoderm
   * rows and the four big keeled nuchal bosses (same layout as tools/gen_croc_hide.py, which bakes the fine detail).
   */
  private buildRelief() {
    const R = new Float32Array(N_SKIN * (RING_S + 1));
    const arc = new Float32Array(RING_S + 1);
    for (let k = 0; k < N_SKIN; k++) {
      const s = k * SKIN_DS;
      const w = widthAt(s), h = heightAt(s), tailU = smoothstep(S_HIP, BODY_LEN, s);
      // arc length from the dorsal midline per ring vertex
      let px = 0, py = h, c = 0;
      for (let j = 0; j <= RING_S; j++) {
        const [x, y] = ringXY(j / RING_S, w, h, tailU);
        if (j > 0) c += Math.hypot(x - px, y - py);
        arc[j] = c; px = x; py = y;
      }
      const per = c;
      const trunk = 1 - smoothstep(S_HIP + 0.1, S_HIP + 0.4, s);
      const shieldW = (0.075 + 0.17 * smoothstep(0.25, 0.7, s)) * trunk + 0.07 * (1 - trunk);
      const rs = (s - 0.40) / 0.082, fy = rs - Math.floor(rs) - 0.5;
      const keelProf = smoothstep(-0.45, 0.25, fy) * (1 - smoothstep(0.36, 0.5, fy));
      const nz = smoothstep(0.12, 0.16, s) * (1 - smoothstep(0.40, 0.44, s));
      const ns = (s - 0.13) / 0.14, nfy = ns - Math.floor(ns) - 0.5;
      for (let j = 0; j <= RING_S; j++) {
        const cd = Math.min(arc[j], per - arc[j]);
        let d = 0;
        if (cd < shieldW && s > 0.12 && trunk > 0.01) {
          const col = cd / 0.056, fx = col - Math.floor(col) - 0.5;
          d += 0.0065 * Math.exp(-((fx / 0.24) ** 2)) * keelProf * smoothstep(shieldW, shieldW - 0.04, cd) * trunk * (1 - nz);
        }
        if (nz > 0) {
          const nfx = Math.abs(cd - 0.045) / 0.075;
          const boss = Math.max(0, 1 - Math.max(nfx, Math.abs(nfy) * 1.05) / 0.55);
          d += nz * (0.010 * Math.sqrt(boss) + 0.006 * Math.exp(-(((cd - 0.045) / 0.012) ** 2)) * smoothstep(-0.4, 0.3, nfy) * (boss > 0 ? 1 : 0));
        }
        R[k * (RING_S + 1) + j] = d;
      }
    }
    return R;
  }

  /** Build (dummy=true: topology + uv/colour) or refresh positions into this.posAttr. */
  private buildLoft(dummy: boolean): Loft {
    const L = new Loft();
    const pos = L.pos;
    const out = dummy ? null : (this.posAttr.array as Float32Array);
    this.wcur = 0;
    // colour: r AO, g ventral, b part (0 body, 0.25 crest, 0.5 limb, 0.75 foot / digit skin, 1 claw), a 1
    const push = (x: number, y: number, z: number, u: number, v: number, ao: number, vent: number, part: number) => {
      if (out) { const c = this.wcur; out[c] = x; out[c + 1] = y; out[c + 2] = z; this.wcur = c + 3; return; }
      pos.push(x, y, z);
      L.uv.push(u, v); L.col.push(ao, vent, part, 1);
    };
    if (dummy) {
      for (let k = 0; k < N_RINGS; k++) {
        this.ringP[k].set(0, 0.3, -k * RING_DS);
        this.ringF[k].set(0, 0, 1);
        this.ringU[k].set(0, 1, 0);
        this.ringL[k].set(1, 0, 0);
      }
      for (let i = 0; i < LIMBS.length; i++) {
        const leg = this.legs[i], d = LIMBS[i];
        leg.socket.set(d.side * 0.3, 0.25, -d.s);
        leg.elbow.set(d.side * 0.5, 0.15, -d.s);
        leg.wrist.set(d.side * 0.6, 0.05, -d.s);
        leg.footDir.set(d.side * 0.5, 0, 0.8).normalize();
        leg.toe.copy(leg.wrist).addScaledVector(leg.footDir, d.footLen);
      }
    }
    const P = _sP, F = _sF, U = _sU, Lf = _sL;

    // ---- body rings (2 cm, 64 around), relief displaced along the 2D ellipse normal
    const sq = 1 - this.squeeze * 0.07;
    const breathK = 1 + this.breath * 0.012;
    const relief = this.relief;
    for (let k = 0; k < N_SKIN; k++) {
      const s = k * SKIN_DS;
      this.frameAt(s, P, F, U, Lf);
      const trunkK = 1 - smoothstep(S_HIP, S_HIP + 0.3, s);
      const ribs = 1 + (sq - 1 + (breathK - 1)) * trunkK * smoothstep(S_SHOULDER - 0.2, S_SHOULDER + 0.2, s);
      const w = widthAt(s) * ribs, h = heightAt(s) * ribs;
      const tailU = smoothstep(S_HIP, BODY_LEN, s);
      for (let j = 0; j <= RING_S; j++) {
        const a = j / RING_S;
        let [x, y] = ringXY(a, w, h, tailU);
        const r = relief[k * (RING_S + 1) + j];
        if (r !== 0) {
          // ellipse normal
          let nx = x / (w * w), ny = y / (h * h);
          const nl = Math.hypot(nx, ny) || 1;
          nx /= nl; ny /= nl;
          x += nx * r; y += ny * r;
        }
        const ct = Math.cos(a * Math.PI * 2);
        const ao = 0.55 + 0.45 * smoothstep(-0.6, 0.6, ct);
        const vent = smoothstep(-0.25, -0.75, ct);
        push(P.x + Lf.x * x + U.x * y, P.y + Lf.y * x + U.y * y, P.z + Lf.z * x + U.z * y, s / BODY_LEN, a, ao, vent, 0);
      }
    }
    if (dummy) L.ringStrip(N_SKIN, RING_S); else L.vcount += N_SKIN * (RING_S + 1);

    // ---- tail crest: paired rows of tall saw-tooth scutes over the base of the tail, merging into one row
    for (const row of CREST_ROWS) {
      const n = Math.round((row.s1 - row.s0) / CREST_DS) + 1;
      for (let r = 0; r < n; r++) {
        const s = row.s0 + r * CREST_DS;
        this.frameAt(s, P, F, U, Lf);
        const w = widthAt(s), h = heightAt(s), tailU = smoothstep(S_HIP, BODY_LEN, s);
        const xc = row.side * row.off * (1 - 0.35 * tailU);
        // ring surface at lateral offset xc (inverse of ringXY's top half)
        const wx = w * (1 - 0.35 * tailU);
        const sn = Math.min(0.999, Math.pow(Math.min(1, Math.abs(xc) / wx), 1 / 0.8));
        const yc = h * Math.pow(Math.sqrt(1 - sn * sn), 0.85) - 0.004;
        const lean = row.side * 0.16;
        // blade up-direction leans slightly outward
        const ux = Math.sin(lean), uy = Math.cos(lean);
        const per = 0.072 - 0.026 * tailU;
        const ph = (((s - S_HIP) / per) % 1 + 1) % 1;
        const tooth = Math.pow(ph < 0.72 ? ph / 0.72 : (1 - ph) / 0.28, 0.75);
        const fade = smoothstep(row.s0, row.s0 + 0.12, s) * (1 - smoothstep(row.s1 - 0.1, row.s1, s));
        const Hc = row.height(s) * (0.22 + 0.78 * tooth) * fade + 0.002;
        const t0 = 0.0075 * (0.6 + 0.4 * fade), t1 = 0.0016;
        // 4 verts: base-left, top-left, top-right, base-right (in the ring's x/y plane, blade along the spine)
        const verts: [number, number][] = [
          [xc - t0 * uy, yc + t0 * ux], [xc - t1 * uy + ux * Hc, yc + uy * Hc + t1 * ux],
          [xc + t1 * uy + ux * Hc, yc + uy * Hc - t1 * ux], [xc + t0 * uy, yc - t0 * ux],
        ];
        for (let j = 0; j < 4; j++) {
          const [x, y] = verts[j];
          push(P.x + Lf.x * x + U.x * y, P.y + Lf.y * x + U.y * y, P.z + Lf.z * x + U.z * y,
            s / 0.24, j / 3, j === 0 || j === 3 ? 0.55 : 0.95, 0, 0.25);
        }
      }
      if (dummy) L.ringStrip(n, 3); else L.vcount += n * 4;
    }

    // ---- limbs
    const LSEG = 16, LR = 16;
    const pts: Vector3[] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    const cur = new Vector3(), tan = new Vector3(), n1 = new Vector3(), n2 = new Vector3();
    for (let i = 0; i < LIMBS.length; i++) {
      const d = LIMBS[i], leg = this.legs[i];
      _a.subVectors(leg.socket, leg.elbow).normalize();
      pts[0].copy(leg.socket).addScaledVector(_a, 0.14);
      pts[1].copy(leg.socket);
      pts[2].copy(leg.elbow);
      pts[3].copy(leg.wrist);
      const vRep = Math.max(1, Math.round((2 * Math.PI * d.r[1]) / 0.24 * 2) / 2);
      let along = 0;
      for (let r = 0; r < LR; r++) {
        const u = r / (LR - 1);
        if (r > 0) { const prev = cur.clone(); catmull(pts, u, cur, tan); along += cur.distanceTo(prev); } else catmull(pts, u, cur, tan);
        // muscular upper limb (bulge just below the socket), heavy elbow / knee, slimmer forearm / shin
        const rad = (u < 0.38 ? d.r[0] + (d.r[1] - d.r[0]) * smoothstep(0.05, 0.38, u)
          : d.r[1] + (d.r[2] - d.r[1]) * smoothstep(0.38, 1, u))
          * (1 + 0.20 * Math.exp(-(((u - 0.2) / 0.1) ** 2)) + 0.10 * Math.exp(-(((u - 0.62) / 0.07) ** 2)));
        // parallel-transported ring frame: cross(tan, UP) degenerates where the forearm / shin stands near vertical,
        // and the frame flipped between rings, collapsing the lower limb into a twisted flat blade over the foot
        if (r === 0) {
          n1.crossVectors(tan, UP);
          if (n1.lengthSq() < 1e-6) n1.set(1, 0, 0);
          n1.normalize();
        } else {
          _q0.setFromUnitVectors(_t0, _t1.copy(tan).normalize());
          n1.applyQuaternion(_q0);
          n1.addScaledVector(_t1, -n1.dot(_t1)).normalize();
        }
        _t0.copy(tan).normalize();
        n2.crossVectors(n1, tan).normalize();
        for (let j = 0; j <= LSEG; j++) {
          const th = (j / LSEG) * Math.PI * 2;
          const c = Math.cos(th), sn = Math.sin(th);
          push(cur.x + (n1.x * c + n2.x * sn) * rad, cur.y + (n1.y * c + n2.y * sn) * rad * 0.9, cur.z + (n1.z * c + n2.z * sn) * rad,
            along / 0.24, (j / LSEG) * vRep, 0.62 + 0.3 * Math.max(0, sn), Math.max(0, -sn) * 0.6, 0.5);
        }
      }
      if (dummy) L.ringStrip(LR, LSEG); else L.vcount += LR * (LSEG + 1);

      // foot pad: wrist -> toe base, flattened
      const FR = 7, FS = 12;
      const side = n1.crossVectors(UP, leg.footDir).normalize();
      for (let r = 0; r < FR; r++) {
        const u = r / (FR - 1);
        cur.lerpVectors(leg.wrist, leg.toe, u);
        const wv = d.footW * (0.55 + 0.45 * Math.sin(Math.min(1, u * 1.3) * Math.PI * 0.5)) * 0.5;
        const hv = 0.046 * (1 - u * 0.45);
        for (let j = 0; j <= FS; j++) {
          const th = (j / FS) * Math.PI * 2;
          const c = Math.cos(th), sn = Math.sin(th);
          push(cur.x + side.x * c * wv, cur.y + sn * hv + hv * 0.2, cur.z + side.z * c * wv,
            (u * d.footLen) / 0.24, (j / FS) * 1.5, 0.75, sn < 0 ? 0.5 : 0, 0.75);
        }
      }
      // Foot rings run side -> up, the opposite winding to the transported limb rings.
      if (dummy) L.ringStrip(FR, FS, true); else L.vcount += FR * (FS + 1);

      // digits fan from the toe base; claws (dark keratin) curl down at the tips
      const DR = 8, DS = 8;
      const tips: Vector3[][] = [];
      for (let g = 0; g < d.digits; g++) {
        const f = d.digits === 1 ? 0 : g / (d.digits - 1);
        const ang = (f - 0.5) * (d.front ? 1.5 : 1.0) * d.side;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const dir = _b.copy(leg.footDir).multiplyScalar(ca).addScaledVector(side, sa).normalize();
        const len = d.digitLen * (d.front ? (g === 0 || g === d.digits - 1 ? 0.75 : 1) : (g === d.digits - 1 ? 0.7 : 1));
        const baseOff = (f - 0.5) * d.footW * 0.8;
        _c.copy(leg.toe).addScaledVector(side, baseOff);
        const line: Vector3[] = [];
        const dside = n2.crossVectors(UP, dir).normalize();
        for (let r = 0; r < DR; r++) {
          const u = r / (DR - 1);
          cur.copy(_c).addScaledVector(dir, len * u);
          cur.y += -Math.max(0, u - 0.68) * 0.07 + 0.012;
          const claw = u > 0.7;
          const rad = claw ? 0.015 * (1 - (u - 0.7) / 0.3 * 0.85) : 0.025 * (1 - u * 0.35) * (1 + 0.15 * Math.sin(u * Math.PI * 3));   // knuckled toes, visible at walk distance
          if (!d.front && u <= 0.66) line.push(cur.clone());
          for (let j = 0; j <= DS; j++) {
            const th = (j / DS) * Math.PI * 2;
            const c = Math.cos(th), sn = Math.sin(th);
            push(cur.x + dside.x * c * rad, cur.y + sn * rad * 0.78, cur.z + dside.z * c * rad,
              (u * len) / 0.24, j / DS, claw ? 0.5 : 0.7, 0, claw ? 1 : 0.75);
          }
        }
        if (dummy) L.ringStrip(DR, DS, true); else L.vcount += DR * (DS + 1);
        tips.push(line);
      }
      // hind feet: webbing between the digits (thin closed strip, top + bottom)
      if (!d.front) {
        for (let g = 0; g + 1 < tips.length; g++) {
          const A = tips[g], B = tips[g + 1], n = Math.min(A.length, B.length);
          for (let r = 0; r < WEB_R; r++) {
            const q = Math.min(n - 1, Math.round((r / (WEB_R - 1)) * (n - 1)));
            const a = dummy ? _c.set(0, 0, 0) : A[q], b = dummy ? _d.set(0, 0, 0) : B[q];
            const sag = 0.006 * Math.sin((r / (WEB_R - 1)) * Math.PI);
            const u = r / (WEB_R - 1);
            push(a.x, a.y + 0.004, a.z, u * 0.3, 0, 0.7, 0, 0.75);
            push(b.x, b.y + 0.004, b.z, u * 0.3, 0.3, 0.7, 0, 0.75);
            push(b.x, b.y - 0.003 - sag, b.z, u * 0.3, 0.6, 0.6, 0.4, 0.75);
            push(a.x, a.y - 0.003 - sag, a.z, u * 0.3, 0.9, 0.6, 0.4, 0.75);
          }
          if (dummy) L.ringStrip(WEB_R, 3); else L.vcount += WEB_R * 4;
        }
      }
    }
    return L;
  }

  private writeSkin() {
    this.buildLoft(false);
    this.posAttr.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.skinDirty = false;
  }

  /**
   * Lowest points of the sculpted head per 3 cm slice (skull incl. teeth, lower jaw), used to keep the snout and
   * jaw out of the ground. Points are kept in each object's local space and follow the live jaw rotation.
   */
  setHeadProbes(skull: Object3D, jaw: Object3D | null) {
    this.probes = [];
    const collect = (root: Object3D, exclude: Object3D | null) => {
      const bins = new Map<number, Vector3>();
      root.updateMatrixWorld(true);
      const toRoot = new Matrix4().copy(root.matrixWorld).invert();
      root.traverse((o) => {
        if (!(o instanceof Mesh) || (exclude && (o === exclude || isDescendant(o, exclude)))) return;
        const pa = o.geometry.getAttribute('position');
        const m = new Matrix4().multiplyMatrices(toRoot, o.matrixWorld);
        const v = new Vector3();
        for (let i = 0; i < pa.count; i++) {
          v.fromBufferAttribute(pa, i).applyMatrix4(m);
          const key = Math.round(v.z / 0.03) * 2 + (v.x > 0 ? 1 : 0);
          const cur = bins.get(key);
          if (!cur || v.y < cur.y) bins.set(key, v.clone());
        }
      });
      this.probes.push({ obj: root, pts: [...bins.values()] });
    };
    collect(skull, jaw);
    if (jaw) collect(jaw, null);
  }

  /** Head at the occiput along the neck, with look offsets, then pitched up / lifted until the jaw clears the ground. */
  private placeHead(dt: number) {
    const P = _a, F = _b, U = _c, Lf = _d;
    this.frameAt(0, P, F, U, Lf);
    const ha = this.headAnchor;
    const v = _v;
    const pose = (pitch: number, lift: number) => {
      ha.position.copy(P);
      ha.position.y += lift;
      _e.copy(F).add(ha.position);
      ha.up.copy(U);
      ha.lookAt(_e);
      ha.rotateY(this.headYaw);
      ha.rotateX(-this.headPitch - pitch - level);
      ha.rotateZ(-this.rollAngle * 0.9);
      ha.updateMatrix();
      ha.updateMatrixWorld(true);
      // the body group is world space by construction; the holder chain above it can be a frame stale while the
      // croc moves, so probe points go through the anchor's local matrix (exact)
      _m.copy(ha.matrixWorld).invert().premultiply(ha.matrix);
    };
    const toWorld = (q: Vector3, obj: Object3D) => v.copy(q).applyMatrix4(obj.matrixWorld).applyMatrix4(_m);
    // downhill the head is raised to look ahead (cancels ~60% of the neck's downward pitch), smoothed
    const levelT = Math.max(0, -Math.asin(Math.max(-1, Math.min(1, F.y)))) * (this.mode === 'struggle' ? 0.3 : 0.6);
    this.levelPitch += (levelT - this.levelPitch) * Math.min(1, dt * 4);
    const level = this.levelPitch;
    // solve from the un-cleared pose each frame: the required pitch / lift are targets, smoothed below
    let pitch = 0, lift = 0;
    const W = this.world;
    const surf = W.surfaceY ?? W.groundY;
    for (let it = 0; it < 7; it++) {
      pose(pitch, lift);
      let worst = 0, lever = 0;
      for (const pr of this.probes) {
        for (const q of pr.pts) {
          toWorld(q, pr.obj);
          const pen = surf(v.x, v.z) + 0.006 - v.y;
          if (pen > worst) { worst = pen; lever = Math.hypot(v.x - ha.position.x, v.z - ha.position.z); }
        }
      }
      if (worst <= 1e-4) break;
      // far along the snout: pitch the head up about the occiput; near the throat: lift the neck end
      if (lever > 0.16) pitch += Math.asin(Math.min(0.9, worst / lever)) * 1.05;
      else lift += worst * 1.05;
    }
    // chin on the mud: opening the mouth raises the skull (as crocodiles do), so the cap must cover a full gape
    pitch = Math.min(pitch, 1.0);
    lift = Math.min(lift, 0.18);
    // rise immediately (no frame ever penetrates), settle back slowly (no jitter on bumpy mud)
    const k = Math.min(1, dt * 3);
    this.clearPitch = pitch >= this.clearPitch ? pitch : this.clearPitch + (pitch - this.clearPitch) * k;
    this.clearLift = lift >= this.clearLift ? lift : this.clearLift + (lift - this.clearLift) * k;
    pose(this.clearPitch, this.clearLift);
    // remaining penetration for the verifier
    let worst = 0;
    for (const pr of this.probes) for (const q of pr.pts) {
      toWorld(q, pr.obj);
      worst = Math.max(worst, surf(v.x, v.z) - v.y);
    }
    this.headPen = worst;
    // head axis for the neck blend
    this.headF.set(0, 0, 1).applyQuaternion(ha.quaternion);
    this.headU.set(0, 1, 0).applyQuaternion(ha.quaternion);
  }

  /**
   * The first 0.45 m of neck bends onto the head's axis (and rises with the head lift), so turning, pitching or
   * lifting the head bends the neck instead of opening a seam behind the skull.
   */
  private bendNeck() {
    const SN = 0.45;
    const ha = this.headAnchor.position;
    const kN = Math.round(SN / RING_DS);
    for (let k = 0; k <= kN; k++) {
      const s = k * RING_DS;
      const w = (1 - s / SN) ** 2;
      const P = this.ringP[k];
      _e.copy(ha).addScaledVector(this.headF, -s);
      P.lerp(_e, w);
    }
    for (let k = 0; k <= kN + 1; k++) {
      const a = this.ringP[Math.max(0, k - 1)], b = this.ringP[Math.min(N_RINGS - 1, k + 1)];
      const F = this.ringF[k].subVectors(a, b).normalize();
      const s = k * RING_DS;
      const w = Math.max(0, 1 - s / SN) ** 2;
      // up vector blends from the head's up to the body's up (keeps the roll continuous)
      _b.copy(UP);
      const roll = this.rollAngle * (0.55 + 0.45 * (1 - smoothstep(0, BODY_LEN, s)));
      const L = this.ringL[k].crossVectors(_b, F).normalize();
      const U = this.ringU[k].crossVectors(F, L).normalize();
      if (Math.abs(roll) > 1e-4) {
        const c = Math.cos(roll), sn = Math.sin(roll);
        _b.copy(U).multiplyScalar(c).addScaledVector(L, sn);
        L.multiplyScalar(c).addScaledVector(U, -sn);
        U.copy(_b);
      }
      if (w > 0) {
        U.lerp(this.headU, w).normalize();
        L.crossVectors(U, F).normalize();
        U.crossVectors(F, L).normalize();
      }
    }
  }
}

function isDescendant(o: Object3D, root: Object3D): boolean {
  for (let p: Object3D | null = o; p; p = p.parent) if (p === root) return true;
  return false;
}
const _m = new Matrix4();
const _v = new Vector3();

function catmull(p: Vector3[], u: number, out: Vector3, tan: Vector3) {
  // centripetal-ish uniform Catmull-Rom through p[0..3] mapped over u in [0,1] across segments 0-1,1-2,2-3
  const segs = p.length - 1;
  const f = Math.min(segs - 1e-6, u * segs);
  const i = Math.floor(f), t = f - i;
  const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(segs, i + 2)];
  const t2 = t * t, t3 = t2 * t;
  out.set(
    0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  );
  tan.set(
    0.5 * ((-p0.x + p2.x) + 2 * (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t + 3 * (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t2),
    0.5 * ((-p0.y + p2.y) + 2 * (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t + 3 * (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t2),
    0.5 * ((-p0.z + p2.z) + 2 * (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t + 3 * (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t2),
  ).normalize();
}

/** Analytic two-bone IK: writes the mid joint. `end` is clamped to the reachable shell (in place). */
export function solveTwoBone(root: Vector3, end: Vector3, l1: number, l2: number, pole: Vector3, mid: Vector3) {
  const dir = _a.subVectors(end, root);
  let d = dir.length();
  const dMax = l1 + l2 - 1e-3, dMin = Math.abs(l1 - l2) + 1e-3;
  if (d < 1e-5) { dir.set(0, -1, 0); d = 1e-5; }
  dir.divideScalar(d);
  if (d > dMax) { end.copy(root).addScaledVector(dir, dMax); d = dMax; }
  if (d < dMin) { end.copy(root).addScaledVector(dir, dMin); d = dMin; }
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const hgt = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const perp = _b.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (perp.lengthSq() < 1e-8) perp.set(0, 1, 0).addScaledVector(dir, -dir.y);
  perp.normalize();
  mid.copy(root).addScaledVector(dir, a).addScaledVector(perp, hgt);
}
