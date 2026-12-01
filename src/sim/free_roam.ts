import { Vector3 } from 'three';
import type { Titanoboa } from './serpent';
import type { DyrosauridPrey } from './dyrosaurid';
import type { Phenacodus } from './phenacodus';
import type { RiverBird } from './river_bird';
import type { KeepOut } from './slither';
import { PHEN_BOLT, PHEN_DRINK, PHEN_RETURN } from '../world/trails';
import { riverCenterX } from '../water/channel';

/**
 * Walk / explore FREE ROAM: every animal with an image bible out in the arena at once, each on a small state machine
 * that reads the others and the walker. No new locomotion: the snake is the root_slalom slither driver (lure + speed
 * scale), the croc is its own trail-following body (goal + mode + speed scale), the Phenacodus is its locomotion
 * controller (goal / speed / head), the river bird is its flight circuit (clock rate). All their physics stays theirs.
 *
 *  - Titanoboa: tours the bank and river; stalks the Phenacodus (or a walker who comes close) slowly, then surges at it;
 *    the strike misses (no kill sim) and it goes back to its tour after a cool-down. Steers round the croc's hull,
 *    which is solid to its body (serpent.roamPrey).
 *  - Crocodyliform: basks (jaw gaping) on the bank, walks / swims out to lurk off the Phenacodus' drinking place, lunges
 *    at it (or at a walker wading near), then swims back and hauls out. A walker close to it sends it into the water.
 *  - Phenacodus: grazes its way round its trail loop and drinks at the mud edge; alerts and gallops away from the snake,
 *    the croc or a walker who gets close (closer if the walker is crouched, further if running).
 *  - River bird: flies its circuit; anyone near it, a strike or a lunge flushes it (faster wingbeat and flight).
 */

export interface RoamWalker { x: number; z: number; running: boolean; crouched: boolean; depth: number }
export interface RoamEvent { t: number; who: string; what: string }

type SnakeState = 'roam' | 'ambush' | 'stalk' | 'strike' | 'cool';
type CrocState = 'bask' | 'enter' | 'lurk' | 'lunge' | 'return' | 'haul';
type PhenState = 'drink' | 'walk' | 'graze' | 'alert' | 'flee' | 'calm';

const WATER_Y = 0;
/**
 * Basking spot: the right-bank mud strip upstream (x ~7, z 9..17: flat, 0..0.15 m above the water, outside the
 * snake's tour), lying along the bank, head upstream, tail toward the shallows (x 6.3 is already 0.3 m under water). The left bank there is a 1-2 m
 * slope (the first try basked on it: head in the ground).
 */
export const CROC_BASK = { x: 7.2, z: 13.0, yaw: 0 };
/** where the croc slides in / hauls out, and where it lurks in deep water off the Phenacodus' drinking place */
export const CROC_ENTRY = { x: 4.5, z: 10.6 };
export const CROC_LURK = { x: -0.2, z: 6.4 };
/** the snake's ambush lie: head low in the shallows off the drinking place, as in the ambush_hunt board */
export const SNAKE_AMBUSH = { x: -3.3, z: 4.6 };
/** the bank boulders behind the drinking place (0.4-0.6 m proud of the terrain): the snake's head rode up and slid off
 *  their edges (0.2 m a frame) lying in wait at the old spot (-3.0, 5.25), so it lies off them and steers round them */
const SNAKE_ROCKS: KeepOut[] = [{ x: -3.1, z: 6.5, r: 0.6 }, { x: -2.0, z: 7.25, r: 0.4 }, { x: -2.6, z: 8.75, r: 0.45 }, { x: -3.8, z: 7.2, r: 0.45 }];
/** the slither driver's arena (its step cost walls it in to z -3.5 .. 11.5) */
const ARENA = { z0: -3.2, z1: 11.2, x0: -8.5, x1: 7.0 };

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const wrapA = (a: number) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const inArena = (x: number, z: number) => z > ARENA.z0 && z < ARENA.z1 && x > ARENA.x0 && x < ARENA.x1;

/** closed Catmull-Rom loop through the Phenacodus trail (drink -> bolt line -> return line -> drink), every ~0.1 m */
class Loop {
  readonly P: Vector3[] = [];
  readonly A: number[] = [0];
  constructor(pts: [number, number][]) {
    const Q = pts.map(([x, z]) => new Vector3(x, 0, z));
    const n = Q.length;
    for (let i = 0; i < n; i++) {
      const p0 = Q[(i - 1 + n) % n], p1 = Q[i], p2 = Q[(i + 1) % n], p3 = Q[(i + 2) % n];
      const m = Math.max(2, Math.ceil(p1.distanceTo(p2) / 0.1));
      for (let k = 0; k < m; k++) {
        const t = k / m, t2 = t * t, t3 = t2 * t;
        this.P.push(new Vector3(
          0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3), 0,
          0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)));
      }
    }
    for (let i = 1; i <= this.P.length; i++) this.A.push(this.A[i - 1] + this.P[i % this.P.length].distanceTo(this.P[i - 1]));
  }
  get total() { return this.A[this.A.length - 1]; }
  wrap(a: number) { const T = this.total; return ((a % T) + T) % T; }
  at(a: number, out: Vector3) {
    a = this.wrap(a);
    let lo = 0, hi = this.A.length - 1;
    while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (this.A[mid] <= a) lo = mid; else hi = mid; }
    const f = (a - this.A[lo]) / Math.max(1e-6, this.A[hi] - this.A[lo]);
    return out.lerpVectors(this.P[lo], this.P[hi % this.P.length], f);
  }
  nearest(x: number, z: number, near?: number, win = 6) {
    let best = 0, bd = 1e9;
    for (let i = 0; i < this.P.length; i++) {
      if (near !== undefined) { const da = Math.abs(this.wrap(this.A[i] - near + this.total / 2) - this.total / 2); if (da > win) continue; }
      const d = (this.P[i].x - x) ** 2 + (this.P[i].z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return this.A[best];
  }
}

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3();

/** snake self keep-out circles: every SELF_DI-th joint from SELF_I0 (~1.5 m behind the head) */
const SELF_I0 = 12, SELF_DI = 3, SELF_N = 16;

export class FreeRoam {
  enabled = false;
  time = 0;
  snake: SnakeState = 'roam';
  croc: CrocState = 'bask';
  phen: PhenState = 'drink';
  /** what the snake is after ('phen' | 'walker' | '') */
  snakeTarget = '';
  readonly events: RoamEvent[] = [];
  /** counts per behaviour, for the verify check */
  readonly counts: Record<string, number> = {};
  birdClock = 0;
  birdAlarm = 0;

  private rnd = mulberry(7);
  private sT = 0; private sCool = 6;
  /** lying still in ambush (the Phenacodus barely sees it) */
  snakeStill = false;
  private cT = 0; private cDur = 14; private cSwim = false;
  crocBlocked = false;
  private pT = 0; private pDur = 6; private pProg = 0; private pDir = 1; private pOut = true; private pExc = 8;
  private readonly threat = new Vector3();
  private threatWho = '';
  /** the deadfall is under / just ahead of the Phenacodus on its trail (set by pursue) */
  private logNear = false;
  private readonly loop: Loop;
  private readonly dyn: KeepOut[] = Array.from({ length: 4 + SELF_N }, () => ({ x: 0, z: 0, r: 0 }));

  constructor(private readonly serpent: Titanoboa, private readonly prey: DyrosauridPrey, private readonly ph: Phenacodus,
    private readonly bird: RiverBird, private readonly groundY: (x: number, z: number) => number,
    private readonly surfaceY: (x: number, z: number) => number = groundY) {
    // both strands cross the deadfall's west end in free roam (obstacle <= 0.17 m there), not its middle / root end:
    // fleeing from rest or wheeling off the line it met the 0.4-0.5 m log or the 0.8-1.4 m root plate east of it at a
    // trot (brisket -0.06 .. -0.15). The stock bolt scenario keeps its bound over the middle.
    const bolt = PHEN_BOLT.flatMap(([x, z]): [number, number][] => (x === -8.95 && z === 0.4) ? [[-9.3, 0.7], [-9.95, -0.5]] : (x === -9.45 && z === -2.0) ? [[-9.75, -2.0]] : [[x, z]]);
    const ret = PHEN_RETURN.flatMap(([x, z]): [number, number][] => (x === -10.05 && z === -1.8) ? [[-10.15, -1.8], [-10.25, -0.5]] : (x === -9.6 && z === 0.7) ? [[-9.75, 0.95]] : [[x, z]]);
    this.loop = new Loop([...bolt, ...ret.slice(1, -1)]);
  }

  private log(who: string, what: string) {
    this.events.push({ t: +this.time.toFixed(2), who, what });
    if (this.events.length > 60) this.events.shift();
    const k = `${who}.${what}`;
    this.counts[k] = (this.counts[k] ?? 0) + 1;
  }

  /**
   * Every rock / log proud of the terrain in the snake's arena as a keep-out circle (scanned once): the head rode up
   * the small river boulders and slid off their edges (0.19-0.24 m in a frame); the slither driver's own rise test only
   * looks at > 0.55 m steps. Not near a tour waypoint or the ambush lie (the snake must still reach those).
   */
  private rockCache: KeepOut[] | null = null;
  private rocks(): KeepOut[] {
    if (this.rockCache) return this.rockCache;
    const out: KeepOut[] = [...SNAKE_ROCKS], tour = this.serpent.slither.tour;
    for (let x = ARENA.x0; x <= ARENA.x1; x += 0.5) {
      for (let z = ARENA.z0; z <= ARENA.z1; z += 0.5) {
        if (this.surfaceY(x, z) - this.groundY(x, z) < 0.25) continue;
        if (tour.some((w) => Math.hypot(w.x - x, w.z - z) < 1.2) || Math.hypot(SNAKE_AMBUSH.x - x, SNAKE_AMBUSH.z - z) < 1.2) continue;
        if (out.some((o) => Math.hypot(o.x - x, o.z - z) < o.r)) continue;
        out.push({ x, z, r: 0.3 });
      }
    }
    return (this.rockCache = out);
  }

  /** Put everyone in their opening places (the snake must already be in root_slalom). */
  start() {
    this.enabled = true;
    this.time = 0; this.events.length = 0;
    for (const k of Object.keys(this.counts)) delete this.counts[k];
    this.rnd = mulberry(7);
    this.serpent.roamPrey = true;
    this.serpent.slither.dynKeepOut.length = 0;
    this.serpent.slither.dynKeepOut.push(...this.dyn, ...this.rocks());
    this.serpent.slither.speedScale = 1;
    this.snake = 'roam'; this.sT = 0; this.sCool = 6; this.snakeTarget = '';
    // croc on its basking spot
    this.prey.root.visible = true;
    this.prey.place(new Vector3(CROC_BASK.x, 0, CROC_BASK.z), CROC_BASK.yaw, 'rest');
    this.prey.constricted = false;
    if (this.prey.body) { this.prey.body.goal = null; this.prey.body.speedScale = 1; }
    this.croc = 'bask'; this.cT = 0; this.cDur = 12; this.cSwim = false;
    // Phenacodus drinking
    this.ph.group.visible = true;
    this.ph.place(new Vector3(PHEN_DRINK.x, 0, PHEN_DRINK.z), PHEN_DRINK.yaw);
    this.ph.headDown = 1; this.ph.headYaw = 0; this.ph.resetStats();
    this.phen = 'drink'; this.pT = 0; this.pDur = 5; this.pProg = 0; this.pDir = 1;
    this.log('phen', 'drink');
    this.birdClock = 0; this.birdAlarm = 0;
  }

  stop() {
    this.enabled = false;
    this.serpent.roamPrey = false;
    this.serpent.slither.dynKeepOut.length = 0;
    this.serpent.slither.speedScale = 1;
    if (this.prey.body) this.prey.body.speedScale = 1;
  }

  crocHead(out: Vector3) { const c = this.prey.capsules[3]; return out.addVectors(c.a, c.b).multiplyScalar(0.5); }

  update(dt: number, w: RoamWalker | null) {
    if (!this.enabled) return;
    this.time += dt;
    // keep-out circles for the snake's steering: croc torso / head / tail and the Phenacodus
    const cap = this.prey.capsules;
    [0, 3, 4].forEach((ci, k) => {
      const c = cap[ci]; const o = this.dyn[k];
      o.x = (c.a.x + c.b.x) / 2; o.z = (c.a.z + c.b.z) / 2; o.r = c.r + 0.25 + c.a.distanceTo(c.b) * 0.5;
    });
    const pd = this.dyn[3]; pd.x = this.ph.root.x; pd.z = this.ph.root.z; pd.r = this.snake === 'strike' ? 0.45 : 0.75;
    // ...and its own body from ~1.5 m behind the head: turning back onto the tour after a strike / the ambush lie, the
    // virtual head crossed its own trail and the head rode up over its coils (0.96 m) and rolled off them (0.48 m a frame)
    const P = this.serpent.pos, Rd = this.serpent.rad;
    for (let k = 0; k < SELF_N; k++) {
      const o = this.dyn[4 + k], i = SELF_I0 + k * SELF_DI;
      if (i < P.length) { o.x = P[i].x; o.z = P[i].z; o.r = Rd[i] + 0.04; } else { o.x = 1e4; o.z = 1e4; o.r = 0; }
    }
    this.updateSnake(dt, w);
    this.updateCroc(dt, w);
    this.updatePhen(dt, w);
    this.prey.update(dt);
    // bird: flushed by anyone near it, or by a strike / lunge
    const bp = this.bird.group.position;
    if (w && Math.hypot(w.x - bp.x, w.z - bp.z) < 10) this.flush('walker');
    if (Math.hypot(this.serpent.pos[0].x - bp.x, this.serpent.pos[0].z - bp.z) < 3) this.flush('snake');
    this.birdAlarm = Math.max(0, this.birdAlarm - dt / 4);
    this.birdClock += dt * (1 + 0.75 * ss(0, 1, this.birdAlarm));
    this.bird.update(this.birdClock);
  }

  private flush(why: string) {
    if (this.birdAlarm < 0.3) this.log('bird', `flushed:${why}`);
    this.birdAlarm = 1;
  }

  // ------------------------------------------------------------------------------------------- Titanoboa
  private updateSnake(dt: number, w: RoamWalker | null) {
    const s = this.serpent, sl = s.slither, h = s.pos[0];
    this.sT += dt; this.sCool -= dt;
    const go = (st: SnakeState) => { this.snake = st; this.sT = 0; this.snakeStill = false; };
    const tgt = (who: string, out: Vector3) => {
      if (who === 'phen') return out.set(this.ph.root.x, 0, this.ph.root.z);
      if (who === 'walker' && w) return out.set(w.x, 0, w.z);
      return null;
    };
    const dPhen = Math.hypot(this.ph.root.x - h.x, this.ph.root.z - h.z);
    const dWalk = w ? Math.hypot(w.x - h.x, w.z - h.z) : 1e9;
    if (this.snake === 'roam') {
      sl.speedScale += (1 - sl.speedScale) * Math.min(1, dt * 2);
      if (this.sCool <= 0) {
        if (w && dWalk < 4.5 && inArena(w.x, w.z) && w.depth < 0.5) { this.snakeTarget = 'walker'; go('stalk'); this.log('snake', 'stalk:walker'); }
        // after a while on tour it goes to lie in wait off the drinking place
        else if (this.sT > 18) { s.setLure(_c.set(SNAKE_AMBUSH.x, 0, SNAKE_AMBUSH.z)); go('ambush'); this.log('snake', 'ambush'); }
      }
    } else if (this.snake === 'ambush') {
      sl.speedScale += (0.8 - sl.speedScale) * Math.min(1, dt * 2);
      const settled = Math.hypot(h.x - SNAKE_AMBUSH.x, h.z - SNAKE_AMBUSH.z) < 1.0;
      this.snakeStill = settled;
      if (settled && dPhen < 2.9) { this.snakeTarget = 'phen'; go('strike'); this.log('snake', 'strike:phen'); this.flush('strike'); }
      else if (w && dWalk < 3.0 && w.depth < 0.5) { this.snakeTarget = 'walker'; go('strike'); this.log('snake', 'strike:walker'); this.flush('strike'); }
      else if (this.sT > 40) { sl.resumeTour(); s.lureManual = false; go('roam'); this.sCool = 4; this.log('snake', 'ambush-off'); }
    } else if (this.snake === 'stalk' || this.snake === 'strike') {
      const t = tgt(this.snakeTarget, _a);
      const d = this.snakeTarget === 'phen' ? dPhen : dWalk;
      const lost = !t || !inArena(t.x, t.z) || d > 9 || (this.snake === 'stalk' && this.sT > 16) || (this.snakeTarget === 'phen' && this.phen === 'flee' && d > 4.5 && this.snake === 'stalk');
      if (lost || (this.snake === 'strike' && this.sT > 1.1)) {
        sl.resumeTour(); s.lureManual = false; sl.speedScale = Math.min(sl.speedScale, 1.1); go('cool'); this.sCool = 12; this.log('snake', lost ? 'gave-up' : 'missed');
      } else {
        // stop short of the target so the head never runs into it (body contact is what the keep-outs prevent)
        const stop = this.snake === 'strike' ? 0.75 : 1.3;
        _b.set(t!.x - h.x, 0, t!.z - h.z); const L = Math.max(1e-3, _b.length());
        _c.set(h.x + _b.x / L * Math.max(0, L - stop), 0, h.z + _b.z / L * Math.max(0, L - stop));
        _c.z = Math.max(ARENA.z0, Math.min(ARENA.z1, _c.z));
        s.setLure(_c);
        const want = this.snake === 'strike' ? 1.6 : 0.7;
        sl.speedScale += (want - sl.speedScale) * Math.min(1, dt * (this.snake === 'strike' ? 8 : 2));
        if (this.snake === 'stalk' && d < 2.6) { go('strike'); this.log('snake', `strike:${this.snakeTarget}`); this.flush('strike'); }
      }
    } else if (this.snake === 'cool') {
      // recoil: the tour goal is behind the missed strike, so it comes round slowly before it picks up speed
      // (at strike speed the head whipped 0.27 m in a frame; the stock ambush_hunt strike peaks at 0.17)
      sl.speedScale += ((this.sT < 1.2 ? 0.6 : 1) - sl.speedScale) * Math.min(1, dt * 6);
      if (this.sT > 2) go('roam');
    }
  }

  // ------------------------------------------------------------------------------------------- crocodyliform
  private updateCroc(dt: number, w: RoamWalker | null) {
    const b = this.prey.body;
    if (!b) return;
    this.cT += dt;
    const go = (st: CrocState) => { this.croc = st; this.cT = 0; this.log('croc', st); };
    const hd = this.crocHead(_a);
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading);
    const depth = WATER_Y - this.groundY(b.neck.x, b.neck.z);
    const snoutDepth = WATER_Y - this.groundY(b.neck.x + fx * 0.9, b.neck.z + fz * 0.9);
    // swim only where neck AND snout float (swimming up a shelving bank drove the head into the slope)
    this.cSwim = this.cSwim ? Math.min(depth, snoutDepth) > 0.24 : Math.min(depth, snoutDepth) > 0.34;
    // give way: the snake's body just ahead of the croc's head stops it (the croc never shoves through the snake)
    let blocked = false;
    for (let i = 0; i < this.serpent.pos.length; i += 2) {
      const p = this.serpent.pos[i];
      if (Math.hypot(p.x - (b.neck.x + fx * 0.9), p.z - (b.neck.z + fz * 0.9)) < this.serpent.rad[i] + 0.85) { blocked = true; break; }
    }
    this.crocBlocked = blocked;
    const moveMode = this.cSwim ? 'swim' : 'walk';
    const goal = (x: number, z: number) => { (b.goal ??= new Vector3()).set(x, 0, z); };
    const near = (x: number, z: number, r: number) => Math.hypot(b.neck.x - x, b.neck.z - z) < r;
    const dWalk = w ? Math.hypot(w.x - hd.x, w.z - hd.z) : 1e9;
    const dPhen = Math.hypot(this.ph.root.x - hd.x, this.ph.root.z - hd.z);
    const dSnake = Math.hypot(this.serpent.pos[0].x - hd.x, this.serpent.pos[0].z - hd.z);
    b.speedScale += (1 - b.speedScale) * Math.min(1, dt * 1.5);
    if (this.croc === 'bask') {
      b.mode = 'rest'; b.goal = null;
      // basking crocs gape to shed heat
      const gape = ss(0.2, 0.6, Math.sin(this.time * 0.21) * 0.5 + 0.5);
      b.jawOpen += ((0.06 + 0.5 * gape) - b.jawOpen) * Math.min(1, dt * 1.2);
      if (this.cT > this.cDur || dWalk < 4.2 || dSnake < 2.2) {
        if (dWalk < 4.2) this.log('croc', 'disturbed:walker');
        go('enter');
      }
    } else if (this.croc === 'enter') {
      b.mode = moveMode; b.jawOpen += (0.06 - b.jawOpen) * Math.min(1, dt * 4);
      if (dWalk < 4.2 && !this.cSwim) b.speedScale = Math.max(b.speedScale, 1.35);
      goal(CROC_ENTRY.x, CROC_ENTRY.z);
      if (near(CROC_ENTRY.x, CROC_ENTRY.z, 0.9) || (this.cSwim && this.cT > 3)) go('lurk');
    } else if (this.croc === 'lurk') {
      b.mode = moveMode;
      if (near(CROC_LURK.x, CROC_LURK.z, 0.8)) b.goal = null; else goal(CROC_LURK.x, CROC_LURK.z);
      const phenAtWater = this.phen !== 'flee' && Math.hypot(this.ph.root.x - PHEN_DRINK.x, this.ph.root.z - PHEN_DRINK.z) < 3;
      if (this.cT > 2 && dPhen < 6.5 && phenAtWater) go('lunge');
      else if (this.cT > 2 && w && w.depth > 0.3 && dWalk < 5) { go('lunge'); this.log('croc', 'lunge:walker'); }
      else if (this.cT > 35) go('return');
    } else if (this.croc === 'lunge') {
      b.mode = moveMode; b.speedScale = Math.min(1.7, b.speedScale + dt * 6);
      b.jawOpen += (0.55 - b.jawOpen) * Math.min(1, dt * 8);
      const towardWalker = !!w && w.depth > 0.3 && dWalk < dPhen;
      const tx = towardWalker ? w!.x : this.ph.root.x, tz = towardWalker ? w!.z : this.ph.root.z;
      // the lunge stops at the shallows (a croc this size doesn't chase onto the bank) and short of its target
      let L = Math.hypot(tx - b.neck.x, tz - b.neck.z);
      const ux = (tx - b.neck.x) / Math.max(1e-3, L), uz = (tz - b.neck.z) / Math.max(1e-3, L);
      // the lunge ends short of the target and where the water is still >= 0.6 m deep (it coasts on ~1.5 m)
      let reach = 0;
      for (let a = 0.2; a < L - 1.4; a += 0.2) { if (WATER_Y - this.groundY(b.neck.x + ux * a, b.neck.z + uz * a) < 0.6) break; reach = a; }
      goal(b.neck.x + ux * reach, b.neck.z + uz * reach);
      L = reach;
      if (this.cT === dt) this.flush('lunge');
      // it stays in swimming water (onto the shelving bank its head went into the slope)
      // (nor toward the left-bank boulder shelf west of x -1.6: it coasted onto it and turned its head into a rock)
      if (this.cT > 2.4 || (snoutDepth < 0.45 && this.cT > 0.3) || (L < 0.3 && this.cT > 0.3) || b.neck.x < -1.6) go('return');
    } else if (this.croc === 'return') {
      b.mode = moveMode;
      // brakes out of the lunge (limbs spread) before it turns for home
      if (this.cT < 1.2) b.speed = Math.min(b.speed, 0.9); b.jawOpen += (0.06 - b.jawOpen) * Math.min(1, dt * 3);
      goal(CROC_ENTRY.x, CROC_ENTRY.z);
      if (near(CROC_ENTRY.x, CROC_ENTRY.z, 0.9) || this.cT > 25) go('haul');
    } else if (this.croc === 'haul') {
      b.mode = moveMode;
      // straight up the strip from the entry, so it ends lying along the bank, tail in the shallows
      const hx = CROC_BASK.x + Math.sin(CROC_BASK.yaw) * 1.2, hz = CROC_BASK.z + Math.cos(CROC_BASK.yaw) * 1.2;
      goal(hx, hz);
      if (near(hx, hz, 0.6) || this.cT > 30) { this.cDur = 8 + this.rnd() * 8; go('bask'); }
    }
    if (this.cSwim && b.goal) this.steerAround(b, fx, fz);
    // on foot away from its haul-out strip it doesn't climb the banks (walking up the 0.5-1 m left bank put the head in
    // the slope): a steep rise ahead turns it back toward mid-river
    else if (!this.cSwim && b.goal && this.croc !== 'haul' && this.croc !== 'bask') {
      // (over the true surface: the bank boulders behind the drinking place are not in the terrain; walking back from a
      // lunge it put its head 0.51 m into one)
      const g0 = this.groundY(b.neck.x, b.neck.z);
      const rise = Math.max(this.surfaceY(b.neck.x + fx * 0.5, b.neck.z + fz * 0.5), this.surfaceY(b.neck.x + fx * 0.9, b.neck.z + fz * 0.9),
        this.surfaceY(hd.x, hd.z)) - g0;
      if (rise > 0.12) { const cx = riverCenterX(b.neck.z); b.goal.set(cx, 0, b.neck.z + fz * 1.5); }
    }
    // swimming or walking it keeps its head off the boulders: one within half a metre of the head turns it straight away
    // (swimming home from a timed-out return it ran its head 0.46 m into a mid-river rock)
    if (b.goal && this.croc !== 'bask') {
      for (const o of this.rocks()) {
        const dx = hd.x - o.x, dz = hd.z - o.z, d = Math.hypot(dx, dz);
        if (d < o.r + 0.5) { b.goal.set(b.neck.x + dx / Math.max(1e-3, d) * 1.5, 0, b.neck.z + dz / Math.max(1e-3, d) * 1.5); break; }
      }
    }
    if (blocked && b.goal && this.croc !== 'bask') b.goal = null;
  }

  /**
   * Swimming, the croc heads straight for its goal: round a boulder or a shoal that would take its head into the rock
   * (a head-into-boulder at the D1 rocks, 0.48 m). Picks the heading nearest the goal whose next 0.6 / 1.2 / 1.8 m stay
   * in water at least 0.3 m deep over the true surface (rocks and logs included).
   */
  private steerAround(b: NonNullable<DyrosauridPrey['body']>, fx: number, fz: number) {
    const g = b.goal!;
    const dist = Math.hypot(g.x - b.neck.x, g.z - b.neck.z);
    if (dist < 1.2) return;
    const want = Math.atan2(g.x - b.neck.x, g.z - b.neck.z);
    const clear = (a: number) => {
      for (const r of [0.6, 1.2, 1.8]) {
        const x = b.neck.x + Math.sin(a) * r, z = b.neck.z + Math.cos(a) * r;
        if (WATER_Y - this.surfaceY(x, z) < 0.3) return false;
      }
      return true;
    };
    if (clear(want)) return;
    void fx; void fz;
    for (let k = 1; k <= 8; k++) {
      for (const sg of [1, -1]) {
        const a = want + sg * k * 0.22;
        if (clear(a)) { g.set(b.neck.x + Math.sin(a) * 2, 0, b.neck.z + Math.cos(a) * 2); return; }
      }
    }
  }

  // ------------------------------------------------------------------------------------------- Phenacodus
  private updatePhen(dt: number, w: RoamWalker | null) {
    const ph = this.ph;
    this.pT += dt;
    const go = (st: PhenState) => { this.phen = st; this.pT = 0; };
    // the nearest threat (each with its own flight distance)
    let best = 1e9; this.threatWho = '';
    const consider = (who: string, x: number, z: number, r: number) => {
      const d = Math.hypot(x - ph.root.x, z - ph.root.z);
      if (d < r && d / r < best) { best = d / r; this.threat.set(x, 0, z); this.threatWho = who; }
    };
    const h = this.serpent.pos[0];
    consider('snake', h.x, h.z, this.snake === 'stalk' || this.snake === 'strike' ? 6 : this.snakeStill ? 1.3 : 3.2);
    const ch = this.crocHead(_a);
    consider('croc', ch.x, ch.z, this.croc === 'lunge' ? 6.5 : this.croc === 'lurk' ? 2.4 : 3.4);
    if (w) consider('walker', w.x, w.z, w.running ? 8 : w.crouched ? 2.6 : 4.5);
    const threatened = this.threatWho !== '' && this.phen !== 'alert' && this.phen !== 'flee';
    if (threatened) {
      this.log('phen', `alert:${this.threatWho}`);
      // standing alert on the deadfall it then trotted off over it from rest (brisket -0.08): on the log it just runs
      go(best < 0.45 || this.logAround() ? 'flee' : 'alert');
      if (this.phen === 'flee') this.startFlee();
    }

    const yawTo = (p: Vector3) => wrapA(Math.atan2(p.x - ph.root.x, p.z - ph.root.z) - ph.heading);
    const L = this.loop;
    // pure pursuit along the loop in the travel direction
    const pursue = (speed: number) => {
      this.pProg = L.nearest(ph.root.x, ph.root.z, this.pProg, 3);
      // short lookahead: with 0.8 + 0.3 v (2.5 m at the gallop) it cut the bolt line's bend by ~1.5 m onto the deadfall's
      // high root end (0.7 m) and landed the rump on it (clearance -0.09)
      const look = 0.7 + ph.speed * 0.15;
      ph.goal = L.at(this.pProg + this.pDir * look, ph.goal ?? new Vector3());
      ph.arrive = false; ph.faceYaw = null;
      // corner speed: the sharpest bend within braking distance caps the speed at sqrt(a_lat R), a_lat ~0.7 g
      const ahead = ph.speed * ph.speed / (2 * 6.0) + 1.2;
      let kMax = 0;
      for (let a = 0; a < ahead; a += 0.3) {
        L.at(this.pProg + this.pDir * a, _a); L.at(this.pProg + this.pDir * (a + 0.3), _b); L.at(this.pProg + this.pDir * (a + 0.6), _c);
        const dh = wrapA(Math.atan2(_c.x - _b.x, _c.z - _b.z) - Math.atan2(_b.x - _a.x, _b.z - _a.z));
        kMax = Math.max(kMax, Math.abs(dh) / 0.3);
      }
      const vCorner = kMax > 1e-3 ? Math.sqrt((0.7 * 9.81) / kMax) : 99;
      const climb = speed > 3 ? 6.0 - 3.4 * ss(0.08, 0.28, ph.slopeAhead()) : 99;
      // a deadfall across the trail (the 0.3-0.6 m log on the bolt line at z ~ -0.7): it bounds over at a gallop as
      // on the run (walking, its belly scraped the log: clearance -2 cm)
      let log = false;
      for (let a = 0.4; a < 4.5 && !log; a += 0.25) {
        L.at(this.pProg + this.pDir * a, _a);
        if (this.surfaceY(_a.x, _a.z) - this.groundY(_a.x, _a.z) > 0.18) log = true;
      }
      for (let a = 0; a < 1.6 && !log; a += 0.25) {   // ...and until the hind legs are over it
        L.at(this.pProg - this.pDir * a, _a);
        if (this.surfaceY(_a.x, _a.z) - this.groundY(_a.x, _a.z) > 0.18) log = true;
      }
      this.logNear = log;
      ph.targetSpeed = Math.min(log ? Math.max(speed, 5.0) : speed, vCorner, climb);
    };
    const headTo = (down: number, k: number) => { ph.headDown += (down - ph.headDown) * Math.min(1, dt * k); };

    if (this.phen === 'drink') {
      ph.targetSpeed = 0; ph.goal = null; ph.faceYaw = PHEN_DRINK.yaw; ph.maxTurn = null; ph.arrive = true;
      const look = (this.pT % 4.5) > 3.2 ? 1 : 0;
      headTo(1 - look * 0.75, 3); ph.headYaw *= Math.max(0, 1 - dt * 3);
      if (this.pT > this.pDur) { this.pDir = 1; this.pProg = 0; this.pOut = true; this.pExc = 5 + this.rnd() * 9; go('walk'); this.pDur = 4 + this.rnd() * 4; this.log('phen', 'walk'); }
    } else if (this.phen === 'walk' || this.phen === 'calm') {
      headTo(0.15, 3); ph.headYaw *= Math.max(0, 1 - dt * 3); ph.maxTurn = null;
      pursue(this.phen === 'calm' ? 1.6 : 1.05);
      // short excursions from the mud edge along its trail: out, graze a little, back, drink
      const T = L.total, dArc = Math.min(this.pProg, T - this.pProg);
      const toDrink = Math.hypot(ph.root.x - PHEN_DRINK.x, ph.root.z - PHEN_DRINK.z);
      if (this.pOut && dArc > this.pExc && !this.logNear) {
        // graze, then carry on round the loop (turning back on the slope at a walk put the belly into the bank)
        this.pOut = false;
        go('graze'); this.pDur = 3 + this.rnd() * 3;
      } else if (!this.pOut && toDrink < 1.4) {
        ph.goal = new Vector3(PHEN_DRINK.x, 0, PHEN_DRINK.z); ph.arrive = true; ph.targetSpeed = 0.9;
        if (toDrink < 0.3) { ph.goal = null; ph.targetSpeed = 0; if (ph.speed < 0.05) { go('drink'); this.pDur = 5 + this.rnd() * 5; this.log('phen', 'drink'); } }
      } else if (this.pT > this.pDur && this.phen === 'walk' && toDrink > 2 && !this.logNear) { go('graze'); this.pDur = 2.5 + this.rnd() * 3; }
      else if (this.phen === 'calm' && this.pT > 5) { go('walk'); this.pDur = 5 + this.rnd() * 5; }
    } else if (this.phen === 'graze') {
      ph.targetSpeed = 0; ph.goal = null; ph.faceYaw = null; ph.arrive = true;
      headTo(1, 2.5);
      ph.earFlick = Math.max(0, Math.sin(this.pT * 2.3)) > 0.97 ? 1 : ph.earFlick * 0.9;
      if (this.pT > this.pDur) { go('walk'); this.pDur = 5 + this.rnd() * 6; }
    } else if (this.phen === 'alert') {
      ph.targetSpeed = 0; ph.goal = null; ph.faceYaw = null;
      headTo(0, 10);
      ph.headYaw += (Math.max(-0.6, Math.min(0.6, yawTo(this.threat))) - ph.headYaw) * Math.min(1, dt * 8);
      ph.earFlick = 0;
      if (this.pT > 0.6) { go('flee'); this.startFlee(); }
    } else if (this.phen === 'flee') {
      headTo(0, 6); ph.headYaw *= Math.max(0, 1 - dt * 3);
      // spin away on the haunches at low speed first (as the run director's wheel), then the gallop; not on the
      // deadfall, though: wheeling there it trotted over the log and scraped its brisket (-0.017)
      const wheel = this.pT < 0.9 && !this.logNear;
      ph.maxTurn = wheel ? 4.2 : null;
      pursue(wheel ? 2.4 : 5.6);
      const d = this.threatWho ? Math.hypot(this.threat.x - ph.root.x, this.threat.z - ph.root.z) : 99;
      if ((this.pT > 3.5 && (this.threatWho === '' || d > 9)) || this.pT > 9) { ph.maxTurn = null; this.homeward(); go('calm'); this.log('phen', 'calm'); }
    }
    ph.update(dt);
  }

  /** after a bolt: carry on round the loop the way it ran, back to the drinking place (no turn-back at a walk) */
  private homeward() { this.pOut = false; }

  /** run along the loop whichever way takes it away from the threat */
  /** the deadfall under / just ahead of / behind the Phenacodus along its trail (fresh, not last frame's pursue) */
  private logAround() {
    this.pProg = this.loop.nearest(this.ph.root.x, this.ph.root.z, this.pProg, 3);
    for (let a = -1.6; a < 3.0; a += 0.25) {
      this.loop.at(this.pProg + this.pDir * a, _a);
      if (this.surfaceY(_a.x, _a.z) - this.groundY(_a.x, _a.z) > 0.18) return true;
    }
    return false;
  }

  private startFlee() {
    const L = this.loop, ph = this.ph;
    this.pProg = L.nearest(ph.root.x, ph.root.z);
    const away = (dir: number) => { L.at(this.pProg + dir * 4, _b); return Math.hypot(_b.x - this.threat.x, _b.z - this.threat.z); };
    this.pDir = away(1) >= away(-1) ? 1 : -1;
    this.logNear = this.logAround();
    this.log('phen', `flee:${this.threatWho || '?'}`);
  }

  state() {
    return {
      rocks: this.rockCache?.length ?? 0,
      enabled: this.enabled, t: +this.time.toFixed(2), snake: this.snake, snakeTarget: this.snakeTarget, snakeStill: this.snakeStill, croc: this.croc, phen: this.phen,
      birdAlarm: +this.birdAlarm.toFixed(2), counts: { ...this.counts }, events: this.events.slice(-12),
    };
  }
}
