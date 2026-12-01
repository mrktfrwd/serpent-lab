/**
 * Follow-the-leader locomotion for the free-roaming scenario (root_slalom): land slithering + river swimming.
 *
 * A virtual head steers toward the lure and lays down a trail; every joint targets the trail at its own arc
 * distance behind the head. Because the targets are spaced along the head's actual path, the body can never
 * accordion (the old "dragged chain" pulled the head and let the body fold up whenever the head turned or slowed).
 *
 *  - Land: lateral undulation. The head sweeps side to side, so the S-wave is laid into the trail and stays
 *    fixed in the world, as in real slithering (each point of the body passes through the same ground points).
 *  - Water: anguilliform swim. The head steadies at the surface, the body floats dorsum-at-waterline and a wave
 *    travels backward along the body faster than it advances (slip), growing toward the tail.
 *  - Steering: scored candidate headings (goal direction, keep-out circles for trunk/knees, wall rise, bounds)
 *    with a minimum turn radius; arrival slows and stops the snake at the lure.
 */
import { DoubleSide, Ray, Vector3 } from 'three';
import type { GorgeArena } from '../world/gorge';
import { riverCenterX, RIVER_HALF_WIDTH } from '../water/river';

const TRAIL_STEP = 0.03;
const MIN_TURN_R = 1.1;
const LAND_SPEED = 0.8;
const SWIM_SPEED = 1.15;
const LAND_LAMBDA = 3.0;   // m, body wavelength on land
const LAND_SWAY = 0.42;    // rad, head sweep on land
const SWIM_LAMBDA = 3.6;
const SWIM_SWAY = 0.10;
const SLIP = 0.62;         // swimming: body advance / wave speed

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export interface KeepOut { x: number; z: number; r: number }

export class SlitherDriver {
  readonly head = new Vector3();
  readonly lure = new Vector3();
  manual = false;
  heading = 0;
  speed = 0;
  /** 0 = land, 1 = swimming (at the head) */
  headSwim = 0;
  arrived = false;

  private tp: Vector3[] = [];
  private to: number[] = [];
  private odo = 0;
  private phase = 0;
  private waveT = 0;
  private dwell = 0;
  private tourIdx = 0;
  /** tour waypoints (read by free roam to keep its rock keep-outs off them) */
  tour: Vector3[] = [];
  private readonly ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
  private readonly _p = new Vector3();
  private readonly _q = new Vector3();

  constructor(private gorge: GorgeArena, private keepOut: KeepOut[]) {
    // Tour over open ground / water picked from the arena obstacle map (tools: scratch map of surfaceY vs heightAt)
    const pts: [number, number][] = [
      [-5.6, 2.3],    // slither downstream along the left bank
      [-1.0, 2.0],    // slip into the river
      [0.6, -2.2],    // swim downstream past the cypress
      [5.8, 2.6],     // around the D1 boulders, haul out on the right bank
      [2.2, 10.4],    // back in, upstream over the cobbled shoal
      [-6.4, 9.4],    // land on the left bank
    ];
    this.tour = pts.map(([x, z]) => new Vector3(x, 0, z));
  }

  /** Ground height including boulders/log tops (ignores overhangs such as the bough). */
  surfaceY(x: number, z: number): number {
    const g = this.gorge.heightAt(x, z);
    this.ray.origin.set(x, g + 1.6, z);
    const hits = this.gorge.bvh.raycast(this.ray, DoubleSide, 0, 3.4);
    let top = g;
    for (const h of hits) if (h.point.y > top && h.point.y < g + 1.5) top = h.point.y;
    return top;
  }

  /** Swim blend for a point: 0 on land / shallows, 1 where the water is deep enough to float the body. */
  swimAt(x: number, z: number, waterY: number): number {
    return smoothstep(0.28, 0.62, waterY - this.surfaceY(x, z));
  }

  /** Lay the body out as a gentle land S on open left-bank ground, head toward the first waypoint. */
  spawnPose(arcM: number[], rad: number[], out: Vector3[]) {
    const head = new Vector3(-6.2, 0, 5.4), tail = new Vector3(-7.0, 0, 11.6);
    const axis = tail.clone().sub(head);
    const len = axis.length();
    axis.divideScalar(len);
    const side = new Vector3(axis.z, 0, -axis.x);
    const total = arcM[arcM.length - 1];
    // Dense S polyline then sample by arc length so joints keep their rest spacing
    const pts: Vector3[] = [];
    for (let k = 0; k <= 400; k++) {
      const s = (k / 400) * total * 1.15;
      pts.push(head.clone().addScaledVector(axis, s * 0.86).addScaledVector(side, Math.sin((s / LAND_LAMBDA) * Math.PI * 2) * 0.42));
    }
    const arcs = [0];
    for (let k = 1; k < pts.length; k++) arcs.push(arcs[k - 1] + pts[k].distanceTo(pts[k - 1]));
    for (let i = 0; i < out.length; i++) {
      let k = 1;
      while (k < arcs.length - 1 && arcs[k] < arcM[i]) k++;
      const f = (arcM[i] - arcs[k - 1]) / Math.max(1e-6, arcs[k] - arcs[k - 1]);
      out[i].lerpVectors(pts[k - 1], pts[k], f);
      out[i].y = this.surfaceY(out[i].x, out[i].z) + rad[i] * 0.9;
    }
  }

  /** Initialise the trail from the current body (tail -> head) so the body starts exactly on it. */
  reset(pos: Vector3[], arcM: number[]) {
    const n = pos.length;
    const total = arcM[n - 1];
    this.tp = [];
    this.to = [];
    for (let i = n - 1; i >= 0; i--) {
      this.tp.push(pos[i].clone());
      this.to.push(total - arcM[i]);
    }
    this.odo = total;
    this.head.copy(pos[0]);
    this.heading = Math.atan2(pos[0].x - pos[2].x, pos[0].z - pos[2].z);
    this.speed = 0;
    this.phase = 0;
    this.waveT = 0;
    this.dwell = 0;
    this.arrived = false;
    this.manual = false;
    this.tourIdx = 0;
    this.setTourLure();
  }

  /** free roam: surge factor on the cruise speed (stalk / strike burst), 1 = normal */
  speedScale = 1;
  /** free roam: moving keep-out circles (other animals), steered around like the static ones */
  readonly dynKeepOut: KeepOut[] = [];

  /** Drop a manual lure and carry on with the tour from the nearest waypoint. */
  resumeTour() {
    let best = 0, bd = 1e9;
    for (let i = 0; i < this.tour.length; i++) {
      const d = Math.hypot(this.tour[i].x - this.head.x, this.tour[i].z - this.head.z);
      if (d > 1.5 && d < bd) { bd = d; best = i; }
    }
    this.manual = false;
    this.arrived = false;
    this.dwell = 0;
    this.tourIdx = best;
    this.setTourLure();
  }

  setManualLure(p: Vector3) {
    this.lure.copy(p);
    this.manual = true;
    this.arrived = false;
    this.dwell = 0;
  }

  private setTourLure() {
    const w = this.tour[this.tourIdx];
    this.lure.set(w.x, this.gorge.heightAt(w.x, w.z), w.z);
  }

  /** Trail position at odometer D (clamped to the trail's start). */
  sample(D: number, out: Vector3): Vector3 {
    const to = this.to, tp = this.tp;
    if (D <= to[0]) return out.copy(tp[0]);
    const last = to.length - 1;
    if (D >= to[last]) return out.copy(tp[last]);
    let lo = 0, hi = last;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (to[mid] <= D) lo = mid; else hi = mid;
    }
    return out.lerpVectors(tp[lo], tp[hi], (D - to[lo]) / Math.max(1e-6, to[hi] - to[lo]));
  }

  get odometer(): number { return this.odo; }

  private stepCost(x: number, z: number, y0: number): number {
    let c = 0;
    for (const o of this.keepOut) {
      const d = Math.hypot(x - o.x, z - o.z) - o.r;
      if (d < 0.6) c += 6 * (1 - d / 0.6);
    }
    for (const o of this.dynKeepOut) {
      const d = Math.hypot(x - o.x, z - o.z) - o.r;
      if (d < 0.6) c += 6 * (1 - d / 0.6);
    }
    const rise = this.surfaceY(x, z) - y0;
    if (rise > 0.55) c += 4 + rise * 2;
    const dx = Math.abs(x - riverCenterX(z));
    if (dx > RIVER_HALF_WIDTH + 3.8) c += 3 * (dx - RIVER_HALF_WIDTH - 3.8 + 0.5);
    if (z < -3.5 || z > 11.5) c += 3;
    return c;
  }

  /** Advance the virtual head (kinematic) and extend the trail. */
  update(dt: number, waterY: (x: number, z: number) => number, headRad: number) {
    const h = this.head;
    const wy = waterY(h.x, h.z);
    const swimNow = this.swimAt(h.x, h.z, wy);
    this.headSwim += (swimNow - this.headSwim) * Math.min(1, dt * 2.5);

    const toX = this.lure.x - h.x, toZ = this.lure.z - h.z;
    const dist = Math.hypot(toX, toZ);
    if (!this.arrived && dist < 0.6) { this.arrived = true; this.dwell = 0; }
    if (this.arrived) {
      this.dwell += dt;
      if (!this.manual && this.dwell > 1.6) {
        this.tourIdx = (this.tourIdx + 1) % this.tour.length;
        this.setTourLure();
        this.arrived = false;
      } else if (this.manual && dist > 1.4) {
        this.arrived = false;
      }
    }

    // Steering: score candidate headings around the current one
    const goal = Math.atan2(toX, toZ);
    const y0 = this.surfaceY(h.x, h.z);
    let bestOff = 0, bestCost = 1e9;
    for (let k = -6; k <= 6; k++) {
      const off = k * 0.2;
      const a = this.heading + off;
      const sx = Math.sin(a), sz = Math.cos(a);
      let c = Math.abs(wrapAngle(goal - a)) * 1.0 + Math.abs(off) * 0.25;
      c += this.stepCost(h.x + sx * 0.8, h.z + sz * 0.8, y0);
      c += 0.6 * this.stepCost(h.x + sx * 1.6, h.z + sz * 1.6, y0);
      if (c < bestCost) { bestCost = c; bestOff = off; }
    }

    const swim = this.headSwim;
    const vMax = (LAND_SPEED + (SWIM_SPEED - LAND_SPEED) * swim) * this.speedScale;
    // Slow down for sharp turns so the turn radius can follow
    const turnNeed = Math.abs(bestOff);
    const vT = this.arrived ? 0 : Math.max(0.18, vMax * smoothstep(0.35, 2.2, dist) * (1 - 0.45 * smoothstep(0.3, 1.0, turnNeed)));
    this.speed += (vT - this.speed) * Math.min(1, dt * 1.6);
    // Turning only while moving: turning in place carved zero-radius kinks into the trail (body loops)
    const maxTurn = (this.speed / MIN_TURN_R) * dt;
    this.heading = wrapAngle(this.heading + Math.max(-maxTurn, Math.min(maxTurn, bestOff)));

    // Head sweep lays the lateral-undulation S into the trail (strong on land, small while swimming)
    const lambda = LAND_LAMBDA + (SWIM_LAMBDA - LAND_LAMBDA) * swim;
    const sway = LAND_SWAY + (SWIM_SWAY - LAND_SWAY) * swim;
    this.phase += (Math.PI * 2 * this.speed * dt) / lambda;
    const dir = this.heading + Math.sin(this.phase) * sway * smoothstep(0.05, 0.4, this.speed);
    h.x += Math.sin(dir) * this.speed * dt;
    h.z += Math.cos(dir) * this.speed * dt;

    const landY = this.surfaceY(h.x, h.z) + headRad + 0.06;
    const swimY = waterY(h.x, h.z) + 0.12;
    const yT = landY + (Math.max(landY - headRad * 0.5, swimY) - landY) * swim;
    h.y += (yT - h.y) * Math.min(1, dt * 6);

    // Swim wave clock: travels backward along the body faster than it advances (slip), idles when holding
    const k = (Math.PI * 2) / SWIM_LAMBDA;
    this.waveT += (k * this.speed * (1 / SLIP - 1) + 1.1 * (1 - smoothstep(0.1, 0.5, this.speed))) * dt;

    const last = this.tp[this.tp.length - 1];
    const step = h.distanceTo(last);
    if (step >= TRAIL_STEP) {
      this.odo += step;
      this.tp.push(h.clone());
      this.to.push(this.odo);
      // Trim trail older than the body + margin
      const keepFrom = this.odo - 16;
      let cut = 0;
      while (cut < this.to.length - 2 && this.to[cut + 1] < keepFrom) cut++;
      if (cut > 64) { this.tp.splice(0, cut); this.to.splice(0, cut); }
    }
  }

  /**
   * Target for joint i at trail distance D behind the head.
   * swimBlend is smoothed per joint by the caller (so joints don't pop between land and water).
   */
  jointTarget(i: number, arcBehind: number, rad: number, u: number, swimBlend: number,
    waterY: (x: number, z: number) => number, out: Vector3): Vector3 {
    if (i === 0) return out.copy(this.head);
    const D = this.odo - arcBehind;
    this.sample(D, out);
    // Height: belly on the ground on land, dorsum at the waterline while swimming
    const land = this.surfaceY(out.x, out.z) + rad * 0.9;
    const wy = waterY(out.x, out.z);
    const water = Math.max(land - rad * 0.4, wy - rad * 0.5);
    out.y = land + (water - land) * swimBlend;
    // Raised neck behind the head (higher while swimming)
    if (i < 7) {
      const w = (1 - i / 7) ** 2;
      out.y += w * (0.06 + 0.16 * this.headSwim);
    }
    // Anguilliform wave in water (land S comes from the trail itself)
    if (swimBlend > 0.01 && i >= 4) {
      this.sample(D + 0.15, this._p);
      this.sample(D - 0.15, this._q);
      const tx = this._p.x - this._q.x, tz = this._p.z - this._q.z;
      const tl = Math.hypot(tx, tz);
      if (tl > 1e-4) {
        const k = (Math.PI * 2) / SWIM_LAMBDA;
        const vK = 0.45 + 0.55 * Math.min(1, this.speed / 0.9);
        const amp = (0.03 + 0.26 * u ** 1.5) * vK * swimBlend * smoothstep(4, 10, i);
        // Crests move backward in the world (dD/dt = -v(1/slip - 1)), i.e. backward along the body at v/slip
        const off = Math.sin(k * D + this.waveT) * amp;
        out.x += (-tz / tl) * off;
        out.z += (tx / tl) * off;
      }
    }
    return out;
  }
}
