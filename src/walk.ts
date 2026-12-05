/**
 * SERPENT LAB — Walk mode: a street-view / first-person camera at human scale inside the Paleocene gorge.
 *
 * The first test of turning a lab into an immersive space: you stand on the bank at 1.65 m eye height and walk up to a
 * 13 m Titanoboa. Same renderer, same light, same creatures (they keep simulating); only the camera changes.
 *
 *  - Input: WASD / arrows move, mouse looks (pointer lock on click; plain drag also works), Shift runs, Q ducks the head
 *    under the water (deeper than ~0.45 m), C crouches
 *    (0.95 m eye: creature eye level), scroll changes the lens (20-75 deg vertical FOV, ~65-24 mm on full frame).
 *  - Body: a 0.28 m capsule from knee height to the crown. Ground = everything solid under the feet (terrain, root
 *    knees, boulders, the fallen log: `surfaceTopAt`); steps up to 0.42 m, no climbing slopes steeper than ~40 deg.
 *    Horizontal push-out against the gorge BVH (cypress buttresses, log, boulders), solid trunks (tree ferns, the
 *    background forest), and the live creatures (snake spine capsules, croc hull, Phenacodus).
 *  - Water: wading slows you with depth; past ~1.4 m you swim (head 25 cm above the surface, breaststroke bob, Q
 *    dives), so the whole river can be crossed. Every stride / stroke stamps a ring into the live GPU wake.
 *  - Jump (Space / pad A): ~0.6 m, so you can get up onto the fallen logs and boulders; walking off a ledge falls
 *    under gravity, landings dip the eye and sound; jumping into the river throws a splash.
 *  - Optics: a gentle gait bob (eye stabilised, ~1 cm), autofocus on what you look at (centre-ray onto the scene and
 *    the creatures, smoothed like a lens hunting), shadow frustum fitted around you.
 */
import { Line3, Ray, Vector3 } from 'three';
import type { MeshBVH } from 'three-mesh-bvh';
import type { GorgeArena } from './world/gorge';
import { fallsWalkable } from './water/falls_field';

export interface WalkBody { /** creature capsules (world) to keep the walker out of */ caps: { a: Vector3; b: Vector3; r: number }[] }

export interface WalkWorld {
  travelScale?: number;
  gorge: GorgeArena;
  waterY: (x: number, z: number) => number;
  /** creature capsules, refreshed every frame by the owner */
  bodies: () => WalkBody['caps'];
  /** footfall sound (surface by ground type) */
  step?: (x: number, y: number, z: number, surf: 'mud' | 'litter' | 'water', k: number) => void;
  /** water ring (footfall: also a splash) */
  stamp: (x: number, z: number, r: number, s: number, depth: number, footfall: boolean) => void;
  /** 0..1 understory density (dense ferns slow you a little) */
  flora?: (x: number, z: number) => number;
}

export interface WalkSettings { sens: number; bob: number; invertY: boolean; fov: number }

const EYE = 1.65, EYE_CROUCH = 0.95, RADIUS = 0.28, KNEE = 0.45, STEP = 0.42;
const SPEED_WALK = 1.45, SPEED_RUN = 3.4, SPEED_CROUCH = 0.7;
/** wading drag reaches its maximum here; deeper than SWIM_SINK below the surface you float (swim) */
const MAX_WADE = 0.95, SWIM_SINK = 1.40, SWIM_DEPTH = 1.15;
const SPEED_SWIM = 0.95, SPEED_SWIM_FAST = 1.4, JUMP_V = 3.5, G = 9.81;
/** walkable area: the whole gorge set out to the forest on the walls (the closures past the river bends beyond) */
const BOUNDS = { x0: -31, x1: 31, z0: -34, z1: 27 };
/** the walkable set: the original rectangle plus the falls basin, its gully path and the lower river (falls_field) */
const MAP = { x0: -112, x1: 31, z0: -34, z1: 84 };
const inBounds = (x: number, z: number) =>
  (x >= BOUNDS.x0 && x <= BOUNDS.x1 && z >= BOUNDS.z0 && z <= BOUNDS.z1) || fallsWalkable(x, z);

const smooth = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _d = new Vector3();
const _seg = new Line3();
const _t1 = new Vector3(), _t2 = new Vector3();

export class Walker {
  active = false;
  readonly feet = new Vector3();
  readonly eye = new Vector3();
  readonly vel = new Vector3();
  yaw = 0;
  pitch = 0;
  fov = 58;
  crouch = 0;
  /** inputs: forward/back (-1..1), strafe right (-1..1), run, crouch */
  input = { f: 0, s: 0, run: false, crouch: false, duck: false };
  /** look sensitivity, head-bob amount, inverted look (walk settings panel) */
  settings: WalkSettings = { sens: 1, bob: 1, invertY: false, fov: this.fov };
  /** vertical motion: airborne (jump / fall) and swimming */
  air = false;
  vy = 0;
  swimming = false;
  private jumpQ = false;
  /** landing dip: a damped spring kicked by the impact (m, m/s) */
  get landingCompression() { return Math.max(0, -this.dip); }
  private dip = 0;
  private dipV = 0;
  /** smoothed camera: eye height spring (m, m/s), view yaw / pitch (mouse-look smoothing), roll, run FOV kick */
  private eyeY = 0;
  private eyeV = 0;
  private viewYaw = 0;
  private viewPitch = 0;
  private roll = 0;
  private fovKick = 0;
  /** 0..1 eased swimming (gait sway hands over to the stroke heave without a jump) */
  private swimK = 0;
  private eyeFloor = -99;
  /** S-curve acceleration: the drive velocity eases toward the input, the body eases toward the drive */
  private readonly drive = new Vector3();
  private grade = 0;
  /** 0..1 head under the surface (Q in water deeper than ~0.45 m) */
  duck = 0;
  /** seconds since the head came up out of the water (lens droplets) */
  sinceSurface = 99;
  underwater = false;
  focus = 6;
  depth = 0;          // water depth at the feet (m)
  blocked = 0;        // metres of motion refused this frame (debug / verify)
  private bob = 0;
  private stepPh = 0;
  private lastStamp = 0;
  private lastStep = 0;
  private wakeOdo = 0;
  private groundY = 0;
  private bankAssist = 0;
  private readonly keys = new Set<string>();
  private readonly ray = new Ray();
  private solids: { x: number; z: number; r: number; y0: number; y1: number }[];
  private readonly grid = new Map<number, { x: number; z: number; r: number; y0: number; y1: number }[]>();
  private readonly near: { x: number; z: number; r: number; y0: number; y1: number }[] = [];
  private cellKey(i: number, k: number) { return (i + 500) * 1000 + (k + 500); }
  /** trunks within ~2 m of (x, z) */
  private solidsNear(x: number, z: number) {
    this.near.length = 0;
    const ci = Math.floor(x / 2), ck = Math.floor(z / 2);
    for (let i = ci - 1; i <= ci + 1; i++) for (let k = ck - 1; k <= ck + 1; k++) { const b = this.grid.get(this.cellKey(i, k)); if (b) for (const o of b) this.near.push(o); }
    return this.near;
  }

  constructor(private readonly w: WalkWorld) {
    // solid trunks from the sight occluders: tree-fern trunks and the background forest (not ferns / horsetails)
    this.solids = w.gorge.occluders.filter((o) => o.r >= 0.14 && o.r <= 0.6 && o.y1 - o.y0 > 2.0);
    // 2 m buckets: the walker (and the walk map) only ever test the trunks around the feet
    for (const o of this.solids) {
      const k = this.cellKey(Math.floor(o.x / 2), Math.floor(o.z / 2));
      (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(o);
    }
  }

  // ------------------------------------------------------------------ placement
  /** Stand at (x, z) looking along yaw (rad, three convention: camera looks down -Z at yaw 0). */
  place(x: number, z: number, yaw: number, pitch = 0) {
    // never start in the deep channel or inside a trunk: nearest legal spot on a growing spiral
    if (!this.canStand(x, z)) {
      for (let k = 1; k < 2500; k++) {
        const a = k * 2.39996, r = 0.12 * Math.sqrt(k);   // out to ~6 m
        if (this.canStand(x + Math.cos(a) * r, z + Math.sin(a) * r)) { x += Math.cos(a) * r; z += Math.sin(a) * r; break; }
      }
    }
    if (!inBounds(x, z)) { x = clamp(x, BOUNDS.x0, BOUNDS.x1); z = clamp(z, BOUNDS.z0, BOUNDS.z1); }
    this.feet.set(x, 0, z);
    this.groundY = this.ground(this.feet.x, this.feet.z);
    this.feet.y = this.support(this.feet.x, this.feet.z);
    this.yaw = yaw; this.pitch = pitch;
    this.bankAssist = 0;
    this.vel.set(0, 0, 0);
    this.vy = 0; this.air = false; this.dip = 0; this.dipV = 0; this.drive.set(0, 0, 0); this.grade = 0;
    this.viewYaw = yaw; this.viewPitch = pitch; this.roll = 0; this.fovKick = 0;
    this.eyeY = this.feet.y + EYE; this.eyeV = 0;
    this.pushOut();
    this.updateEye(0);
  }

  /** water depth at (x, z) */
  w_depthAt(x: number, z: number) { return Math.max(0, this.w.waterY(x, z) - this.ground(x, z)); }

  /** Is (x, z) a legal place to stand (dry or shallow, inside the set, clear of solids)? */
  canStand(x: number, z: number) {
    if (!inBounds(x, z)) return false;
    const g = this.ground(x, z);
    if (this.w.waterY(x, z) - g > MAX_WADE * 0.8) return false;
    for (const s of this.solidsNear(x, z)) if (Math.hypot(x - s.x, z - s.z) < s.r + RADIUS) return false;
    return true;
  }

  // ------------------------------------------------------------------ input
  key(code: string, down: boolean) {
    if (down) this.keys.add(code); else this.keys.delete(code);
    const k = this.keys;
    this.input.f = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    this.input.s = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    this.input.run = k.has('ShiftLeft') || k.has('ShiftRight');
    this.input.crouch = k.has('KeyC') || k.has('ControlLeft');
    this.input.duck = k.has('KeyQ') || k.has('TouchDive');
    if (down && code === 'Space') this.jump();
  }
  /** queue a jump (taken on the next update if standing) */
  jump() { this.jumpQ = true; }
  clearKeys() { this.keys.clear(); this.input = { f: 0, s: 0, run: false, crouch: false, duck: false }; }
  look(dx: number, dy: number) {
    const k = 0.0021 * (this.fov / 58) * this.settings.sens;       // slower look when zoomed in
    this.yaw -= dx * k;
    this.pitch = clamp(this.pitch - dy * k * (this.settings.invertY ? -1 : 1), -1.35, 1.35);
  }
  zoom(deltaY: number) { this.fov = clamp(this.fov * Math.exp(deltaY * 0.001), 20, 75); }

  /** analogue input (gamepad sticks / touch joystick), merged with the keys each frame */
  readonly analog = { f: 0, s: 0, lookX: 0, lookY: 0, run: false, crouch: false, duck: false };
  private padA = false;

  /** poll a standard-mapping gamepad: left stick move, right stick look, L3 run, B crouch, A duck, LB/RB lens */
  pollGamepad(dt: number) {
    const pads = navigator.getGamepads?.() ?? [];
    const gp = Array.from(pads).find((g) => g && g.connected && g.mapping === 'standard');
    if (!gp) return false;
    const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
    this.analog.s = dz(gp.axes[0]); this.analog.f = -dz(gp.axes[1]);
    // right stick: rate look, eased (dz^2 keeps fine aim), ~150 deg/s at full deflection
    const rx = dz(gp.axes[2]), ry = dz(gp.axes[3]);
    this.analog.lookX = Math.sign(rx) * rx * rx; this.analog.lookY = Math.sign(ry) * ry * ry;
    this.analog.run = !!gp.buttons[10]?.pressed;
    // B crouches on land and ducks under in the water, A jumps
    this.analog.crouch = !!gp.buttons[1]?.pressed;
    this.analog.duck = !!gp.buttons[1]?.pressed;
    const a = !!gp.buttons[0]?.pressed;
    if (a && !this.padA) this.jump();
    this.padA = a;
    if (gp.buttons[4]?.pressed) this.fov = clamp(this.fov * Math.exp(dt * 0.9), 20, 75);
    if (gp.buttons[5]?.pressed) this.fov = clamp(this.fov * Math.exp(-dt * 0.9), 20, 75);
    return true;
  }

  // ------------------------------------------------------------------ physics
  private ground(x: number, z: number) {
    const g = this.w.gorge;
    return Math.max(g.heightAt(x, z), g.surfaceTopAt(x, z));
  }
  /** what holds the feet up: the ground, or the water once it is deep enough to float in */
  private support(x: number, z: number) {
    return Math.max(this.ground(x, z), this.w.waterY(x, z) - SWIM_SINK);
  }

  update(dt: number) {
    dt = Math.min(dt, 0.05);
    this.blocked = 0;
    // analogue look (gamepad right stick / touch) at a rate, keys + analogue moves merged
    const lk = 2.6 * (this.fov / 58) * this.settings.sens;
    this.yaw -= this.analog.lookX * lk * dt;
    this.pitch = clamp(this.pitch - this.analog.lookY * lk * dt * (this.settings.invertY ? -1 : 1), -1.35, 1.35);
    const keyIn = this.input;
    const inp = { f: clamp(keyIn.f + this.analog.f, -1, 1), s: clamp(keyIn.s + this.analog.s, -1, 1),
      run: keyIn.run || this.analog.run, crouch: keyIn.crouch || this.analog.crouch, duck: keyIn.duck || this.analog.duck };
    const saved = this.input; this.input = inp;
    this.step(dt);
    this.input = saved;
  }

  private step(dt: number) {
    const wy0 = this.w.waterY(this.feet.x, this.feet.z), g0 = this.ground(this.feet.x, this.feet.z);
    this.depth = Math.max(0, wy0 - g0);
    // Keep purchase for the last step out of the water. The far bank has a short
    // 43° mud lip that continues a few centimetres above the waterline.
    this.bankAssist = this.depth > 0.08 ? 1 : Math.max(0, this.bankAssist - dt * 0.55);
    // chest-deep and more you swim (stroke, slower, no crouch); past SWIM_SINK the body floats off the bed
    this.swimming = !this.air && wy0 - g0 > SWIM_DEPTH;
    this.crouch += ((this.input.crouch && !this.swimming ? 1 : 0) - this.crouch) * Math.min(1, dt * 8);
    // wading: slower with depth (water drag ~ depth), no running in the river; swimming is slower still
    const wade = 1 - 0.5 * clamp(this.depth / MAX_WADE, 0, 1);
    let top = this.swimming ? (this.input.run ? SPEED_SWIM_FAST : SPEED_SWIM)
      : (this.input.crouch ? SPEED_CROUCH : this.input.run && this.depth < 0.25 ? SPEED_RUN : SPEED_WALK) * wade;
    top *= this.w.travelScale ?? 1;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);   // forward on the ground
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);    // right
    let mx = fx * this.input.f + rx * this.input.s, mz = fz * this.input.f + rz * this.input.s;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) { mx /= ml; mz /= ml; }
    if (!this.swimming && !this.air && ml > 0.01) {
      // uphill is slower, a gentle downhill a little quicker; dense ferns hold you back a little
      const hx = this.feet.x + mx / Math.max(ml, 1) * 0.5, hz = this.feet.z + mz / Math.max(ml, 1) * 0.5;
      const grade = (this.w.gorge.heightAt(hx, hz) - this.w.gorge.heightAt(this.feet.x, this.feet.z)) / 0.5;
      this.grade += (grade - this.grade) * Math.min(1, dt * 5);           // filtered: no speed flicker over bumps
      // uphill: slower and shorter strides; downhill: a little quicker until it gets steep, then you brake
      const g = this.grade;
      top *= g > 0 ? clamp(1 - g * 0.6, 0.55, 1) : clamp(1 - g * 0.35 - Math.max(0, -g - 0.45) * 0.9, 0.7, 1.1);
      if (this.w.flora) top *= 1 - 0.2 * this.w.flora(this.feet.x, this.feet.z);
    }
    // human acceleration: ~0.35 s to walking pace, a bit quicker to stop; little control in the air; water is sluggish
    // two cascaded easings (an S-curve): no instant kick of acceleration at the first or last frame of a key press
    const acc = (this.air ? 1.2 : this.swimming ? 2.2 : ml > 0.01 ? 6 : 9) * 2.0;   // x2: same distance-to-pace lag as the old single easing
    const ka = Math.min(1, dt * acc);
    this.drive.x += (mx * top - this.drive.x) * ka;
    this.drive.z += (mz * top - this.drive.z) * ka;
    this.vel.x += (this.drive.x - this.vel.x) * ka;
    this.vel.z += (this.drive.z - this.vel.z) * ka;

    // move in sub-steps (never more than 10 cm, so thin trunks and boulder edges are not tunnelled)
    const dist = Math.hypot(this.vel.x, this.vel.z) * dt;
    const n = Math.max(1, Math.ceil(dist / 0.1));
    for (let i = 0; i < n; i++) this.moveBy(this.vel.x * dt / n, this.vel.z * dt / n);

    // vertical: feet follow the ground (quick step up, small drops eased), jumps and falls under gravity
    this.groundY = this.ground(this.feet.x, this.feet.z);
    const sy = this.support(this.feet.x, this.feet.z);
    if (!this.air) {
      if (this.jumpQ && !this.swimming && this.depth < 0.6 && this.duck < 0.1) {
        this.vy = JUMP_V * (1 - 0.35 * this.crouch) * (1 - 0.5 * clamp(this.depth / 0.6, 0, 1));
        this.air = true;
      } else if (sy < this.feet.y - 0.3) {
        this.air = true; this.vy = 0;                       // walked off a ledge (boulder top, log, bank edge)
      } else {
        const dy = sy - this.feet.y;
        this.feet.y += dy > 0 ? dy * Math.min(1, dt * (this.swimming ? 5 : 14)) : Math.max(dy, -dt * (this.swimming ? 1.2 : 4.5));
      }
    }
    this.jumpQ = false;
    if (this.air) {
      const wet = this.feet.y < wy0 - 0.3;                  // in the water: drag on the fall
      this.vy -= G * dt;
      if (wet) this.vy *= Math.exp(-dt * 6);
      this.feet.y += this.vy * dt;
      if (this.feet.y <= sy) {
        const impact = -this.vy;
        this.feet.y = sy; this.vy = 0; this.air = false;
        this.dipV -= Math.min(0.9, Math.max(0, impact - 0.8) * 0.3);   // knees take the landing: a ~3-5 cm dip, sprung back
        const into = wy0 - this.feet.y > 0.04;
        this.w.step?.(this.feet.x, this.feet.y, this.feet.z, into ? 'water' : this.surfaceAt(this.feet.x, this.feet.z), clamp(0.4 + impact * 0.15, 0.4, 1));
        if (into) this.w.stamp(this.feet.x, this.feet.z, 0.6 + impact * 0.12, 0.6 + Math.min(0.5, impact * 0.08), this.depth, true);
      }
    }
    // the body moved vertically: keep it out of logs / boulder flanks it now overlaps (landing beside a log, stepping
    // down the far shoulder of one)
    this.pushOut();

    // gait: ~1.8 strides / s walking, footfall water rings when wading
    const sp = Math.hypot(this.vel.x, this.vel.z);
    // cadence ~1.85 steps / s walking, ~2.9 running (a footfall every PI of phase), slower when wading; the phase
    // eases out as you stop rather than freezing mid-stride
    const wadeK = 1 - 0.35 * clamp(this.depth / MAX_WADE, 0, 1);
    this.stepPh += dt * Math.PI * (1.05 + 0.55 * sp) * wadeK * smooth(0.02, 0.3, sp);
    this.bob = smooth(0.05, 0.9, sp);
    if (sp > 0.15 && !this.air && this.stepPh - this.lastStep > Math.PI) {
      this.lastStep = this.stepPh;
      const surf = this.depth > 0.04 ? 'water' : this.surfaceAt(this.feet.x, this.feet.z);
      this.w.step?.(this.feet.x, this.feet.y, this.feet.z, surf, Math.min(1, 0.45 + sp * 0.3) * (1 - 0.5 * this.crouch) * (this.swimming ? 0.7 : 1));
    }
    if (this.depth > 0.04 && sp > 0.15 && !this.air && this.stepPh - this.lastStamp > Math.PI) {
      this.lastStamp = this.stepPh;
      const side = Math.sign(Math.sin(this.stepPh));
      this.w.stamp(this.feet.x + rx * 0.12 * side, this.feet.z + rz * 0.12 * side, 0.35 + this.depth * 0.5, 0.35 + 0.25 * Math.min(1, sp / 2), this.depth, true);
    }
    // legs pushing through the water: a continuous V-wake (small rings laid every ~12 cm of travel)
    this.wakeOdo += sp * dt;
    if (this.depth > 0.08 && this.wakeOdo > 0.12) {
      this.wakeOdo = 0;
      this.w.stamp(this.feet.x, this.feet.z, 0.22 + this.depth * 0.25, 0.10 + 0.12 * Math.min(1, sp / 1.5), this.depth, false);
    }
    this.updateEye(dt);
  }

  private surfaceAt(x: number, z: number): 'mud' | 'litter' {
    const g = this.w.gorge.heightAt(x, z);
    return (g < 0.45 || Math.hypot(x + 5.7, z - 4.3) < 4.6) ? 'mud' : 'litter';
  }

  private moveBy(dx: number, dz: number) {
    const ox = this.feet.x, oz = this.feet.z;
    let nx = ox + dx, nz = oz + dz;
    // edge of the set: slide along it (axis moves), else stay
    if (!inBounds(nx, nz)) {
      if (inBounds(nx, oz)) nz = oz; else if (inBounds(ox, nz)) nx = ox; else { nx = ox; nz = oz; }
    }
    // step height and slope: refuse a move whose support rises more than a step above the feet (or ~40 deg sustained
    // on dry ground); in the air the feet are higher, so a jump clears a log or gets you up onto a boulder
    const g0 = this.support(ox, oz), g1 = this.support(nx, nz);
    const run = Math.hypot(nx - ox, nz - oz);
    const rise = g1 - Math.max(this.feet.y, g0);
    const floating = g1 > this.ground(nx, nz) + 0.01;
    const slope = run > 1e-4 && !floating ? (this.w.gorge.heightAt(nx, nz) - this.w.gorge.heightAt(ox, oz)) / run : 0;
    if (rise > STEP || slope > 0.85 + 0.2 * this.bankAssist) {
      // slide along the obstacle: try the axis moves on their own
      const tryX = this.okMove(ox, oz, nx, oz), tryZ = this.okMove(ox, oz, ox, nz);
      if (tryX && Math.abs(dx) >= Math.abs(dz)) { nz = oz; } else if (tryZ) { nx = ox; } else if (tryX) { nz = oz; } else { nx = ox; nz = oz; }
      this.blocked += run - Math.hypot(nx - ox, nz - oz);
    }
    this.feet.x = nx; this.feet.z = nz;
    this.pushOut();
  }

  private okMove(ox: number, oz: number, nx: number, nz: number) {
    const g0 = this.support(ox, oz), g1 = this.support(nx, nz);
    const run = Math.hypot(nx - ox, nz - oz);
    if (run < 1e-5) return false;
    const floating = g1 > this.ground(nx, nz) + 0.01;
    const slope = floating ? 0 : (this.w.gorge.heightAt(nx, nz) - this.w.gorge.heightAt(ox, oz)) / run;
    return g1 - Math.max(this.feet.y, g0) <= STEP && slope <= 0.85 + 0.2 * this.bankAssist;
  }

  /** Horizontal push-out of the body capsule from the gorge mesh, trunks and creatures. */
  private pushOut() {
    const h = EYE - (EYE - EYE_CROUCH) * this.crouch;
    const y0 = Math.max(this.feet.y, this.groundY) + KNEE, y1 = this.feet.y + h + 0.1;
    for (let it = 0; it < 3; it++) {
      let moved = false;
      // 1. BVH (cypress, buttresses, log, boulders; terrain triangles are below the knee and never touch the capsule
      //    except on a wall steeper than the slope limit, where pushing out is right anyway)
      _seg.start.set(this.feet.x, y0, this.feet.z);
      _seg.end.set(this.feet.x, y1, this.feet.z);
      const bvh: MeshBVH = this.w.gorge.bvh;
      const box = { min: new Vector3(this.feet.x - RADIUS, y0 - RADIUS, this.feet.z - RADIUS), max: new Vector3(this.feet.x + RADIUS, y1 + RADIUS, this.feet.z + RADIUS) };
      bvh.shapecast({
        intersectsBounds: (b) => b.min.x <= box.max.x && b.max.x >= box.min.x && b.min.y <= box.max.y && b.max.y >= box.min.y && b.min.z <= box.max.z && b.max.z >= box.min.z,
        intersectsTriangle: (tri) => {
          const d = tri.closestPointToSegment(_seg, _t1, _t2);
          if (d < RADIUS && !kneeTop(tri, _t1, y0)) {
            // horizontal push (the body stands upright; vertical is the ground's job)
            _a.subVectors(_t2, _t1); _a.y = 0;
            let l = _a.length();
            if (l < 1e-5) { tri.getNormal(_a); _a.y = 0; l = _a.length(); if (l < 1e-5) return false; }
            _a.multiplyScalar((RADIUS - d) / l);
            this.feet.x += _a.x; this.feet.z += _a.z;
            _seg.start.x = _seg.end.x = this.feet.x; _seg.start.z = _seg.end.z = this.feet.z;
            moved = true;
          }
          return false;
        },
      });
      // 2. trunks (vertical cylinders)
      for (const s of this.solidsNear(this.feet.x, this.feet.z)) {
        if (y1 < s.y0 || y0 > s.y1) continue;
        const dx = this.feet.x - s.x, dz = this.feet.z - s.z, d = Math.hypot(dx, dz), m = s.r + RADIUS;
        if (d < m && d > 1e-5) { this.feet.x = s.x + dx / d * m; this.feet.z = s.z + dz / d * m; moved = true; }
      }
      // 3. creatures (capsules): you can walk right up to the Titanoboa, not through it
      for (const c of this.w.bodies()) {
        _seg.start.set(this.feet.x, y0 - KNEE + 0.1, this.feet.z); _seg.end.set(this.feet.x, y1, this.feet.z);
        closestSegSeg(_seg.start, _seg.end, c.a, c.b, _c, _d);
        _a.subVectors(_c, _d); _a.y = 0;
        const l = _a.length(), m = c.r + RADIUS * 0.8;
        if (_c.distanceTo(_d) < m && l > 1e-5) { _a.multiplyScalar((m - _c.distanceTo(_d)) / l); this.feet.x += _a.x; this.feet.z += _a.z; moved = true; }
      }
      if (!moved) break;
    }
  }

  private updateEye(dt: number) {
    // duck: in water deeper than ~0.45 m you can put your head under (eye ~0.3 m above the bed, slowly, like a person)
    const canDuck = this.depth > 0.45;
    this.duck += ((this.input.duck && canDuck ? 1 : 0) - this.duck) * Math.min(1, dt * 2.6);
    const h0 = EYE - (EYE - EYE_CROUCH) * this.crouch;
    const h = h0 + (0.3 - h0) * this.duck;
    // eye stabilised: a smooth ~1 cm dip at each footfall (lowest at heel strike, ~2 cm running), the head over the
    // planted foot side to side; wading: slower, wider sway and a little roll as the legs push through water;
    // swimming: a slow ~3 cm breaststroke heave instead. The eye height rides a critically damped spring over the
    // feet, so steps, terrace risers and landings are eased instead of snapped.
    const sp = Math.hypot(this.vel.x, this.vel.z);
    const runK = clamp((sp - SPEED_WALK) / (SPEED_RUN - SPEED_WALK), 0, 1);
    const wadeK = clamp(this.depth / MAX_WADE, 0, 1);
    const b = this.bob * (1 - 0.6 * this.crouch) * this.settings.bob;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    this.swimK += ((this.swimming ? 1 : 0) - this.swimK) * Math.min(1, dt * 3);
    const land = 1 - this.swimK;
    const cph = Math.cos(this.stepPh);
    const vBob = -(0.5 + 0.5 * Math.cos(2 * this.stepPh)) * (0.010 + 0.012 * runK) * (1 - 0.4 * wadeK) * b * land;
    const side = cph * (0.006 + 0.003 * runK + 0.012 * wadeK) * b * land;
    const heave = this.swimK * Math.sin(this.stepPh * 0.5) * 0.03 * (0.3 + 0.7 * smooth(0.05, 0.9, sp)) * this.settings.bob;
    // landing dip spring (w 11, zeta 0.75)
    { const w = 11; const a = -w * w * this.dip - 2 * 0.75 * w * this.dipV; this.dipV += a * dt; this.dip += this.dipV * dt; this.dip = clamp(this.dip, -0.12, 0.04); }
    // eye height spring: stiff in the air (tracks the jump arc), softer on the ground, softest afloat
    const target = this.feet.y + h;
    const w = this.air ? 30 : 19 - 10 * this.swimK;
    const nSub = Math.max(1, Math.ceil(dt * w / 0.25)), hdt = dt / nSub;
    for (let i = 0; i < nSub; i++) { const a = w * w * (target - this.eyeY) - 2 * w * this.eyeV; this.eyeV += a * hdt; this.eyeY += this.eyeV * hdt; }
    if (Math.abs(this.eyeY - target) > 0.22) { this.eyeY = target + Math.sign(this.eyeY - target) * 0.22; }
    this.eye.set(
      this.feet.x + rx * side,
      this.eyeY + vBob + heave + this.dip,
      this.feet.z + rz * side,
    );
    // view: mouse-look smoothing (~14 ms: packet jitter out, no felt lag), roll from stride / wading sway and a
    // touch of lean into a strafe, FOV opens ~5 deg at a full run
    const kv = 1 - Math.exp(-dt / 0.014);
    if (Math.abs(this.yaw - this.viewYaw) > 0.6) this.viewYaw = this.yaw; else this.viewYaw += (this.yaw - this.viewYaw) * kv;
    if (Math.abs(this.pitch - this.viewPitch) > 0.6) this.viewPitch = this.pitch; else this.viewPitch += (this.pitch - this.viewPitch) * kv;
    const strafe = (this.vel.x * rx + this.vel.z * rz) / SPEED_RUN;
    const rollT = (cph * (0.0035 + 0.003 * runK + 0.010 * wadeK) * b * land - strafe * 0.02) * this.settings.bob;
    this.roll += (rollT - this.roll) * Math.min(1, dt * 8);
    this.fovKick += ((this.air ? this.fovKick : 5 * runK * (1 - wadeK)) - this.fovKick) * Math.min(1, dt * 3.5);
    // the eye passes the surface quickly (a head never hovers in the meniscus) and stays 5 cm clear of it otherwise
    const wy = this.w.waterY(this.eye.x, this.eye.z);
    const wantUnder = this.duck > 0.5;
    if (wantUnder) this.eye.y = Math.min(this.eye.y, wy - 0.06); else if (this.eye.y < wy + 0.05) this.eye.y = wy + 0.05;
    const wasUnder = this.underwater;
    this.underwater = this.eye.y < wy;
    if (wasUnder && !this.underwater) this.sinceSurface = 0; else this.sinceSurface += dt;
    // keep the eye >= 0.3 m over the ground under it, eased (a bank lip passing under a swaying head was a 2 cm
    // one-frame pop); never closer than 0.12 m
    const g = this.ground(this.eye.x, this.eye.z);
    this.eyeFloor += (g + 0.3 - this.eyeFloor) * (Math.abs(g + 0.3 - this.eyeFloor) > 0.5 ? 1 : Math.min(1, dt * 12));
    const floor = Math.max(this.eyeFloor, g + 0.12);
    if (this.eye.y < floor) { this.eyeY += floor - this.eye.y; this.eyeV = Math.max(this.eyeV, 0); this.eye.y = floor; }
  }

  /** what the camera uses: eye, view yaw / pitch / roll (rad) and field of view (deg) */
  view() { return { eye: this.eye, yaw: this.viewYaw, pitch: this.viewPitch, roll: this.roll, fov: this.fov + this.fovKick }; }
  /** forward look direction */
  dir(out: Vector3) {
    const cp = Math.cos(this.viewPitch);
    return out.set(-Math.sin(this.viewYaw) * cp, Math.sin(this.viewPitch), -Math.cos(this.viewYaw) * cp);
  }

  /** Autofocus: distance along the centre ray to the gorge or a creature (smoothed by the caller). */
  measureFocus(): number {
    this.ray.origin.copy(this.eye);
    this.dir(this.ray.direction);
    let best = 60;
    const hit = this.w.gorge.bvh.raycastFirst(this.ray, 2, 0.1, 60);
    if (hit) best = hit.distance;
    for (const c of this.w.bodies()) {
      // ray vs capsule (approximate: closest approach of the ray to the segment)
      const d = raySegDist(this.ray, c.a, c.b, _a);
      if (d < c.r) { const t = _a.subVectors(_a, this.eye).dot(this.ray.direction); if (t > 0.1 && t < best) best = t; }
    }
    // water surface
    if (this.ray.direction.y < -0.02) {
      const t = (this.w.waterY(this.eye.x, this.eye.z) - this.eye.y) / this.ray.direction.y;
      if (t > 0.1 && t < best) best = t;
    }
    return best;
  }

  state() {
    return {
      feet: this.feet.toArray().map((v) => +v.toFixed(3)), eye: this.eye.toArray().map((v) => +v.toFixed(3)),
      eyeAboveGround: +(this.eye.y - this.ground(this.eye.x, this.eye.z)).toFixed(3),
      yaw: +this.yaw.toFixed(3), pitch: +this.pitch.toFixed(3), fov: +this.fov.toFixed(1),
      speed: +Math.hypot(this.vel.x, this.vel.z).toFixed(2), depth: +this.depth.toFixed(2), focus: +this.focus.toFixed(2),
      swimming: this.swimming, air: this.air, eyeAboveWater: +(this.eye.y - this.w.waterY(this.eye.x, this.eye.z)).toFixed(3),
    };
  }

  /**
   * Walkability map (review tool): BFS from (sx, sz) over a `res` m grid with the walker's own rules (step, slope,
   * swimming, body clearance). Codes: 0 solid (body would intersect), 1 reachable on foot, 2 standable but unreachable,
   * 3 deep water not reached, 4 too steep to stand, 5 reachable swimming, 6 outside the set. Row-major over MAP.
   */
  reachMap(sx: number, sz: number, res = 0.25) {
    const nx = Math.round((MAP.x1 - MAP.x0) / res) + 1, nz = Math.round((MAP.z1 - MAP.z0) / res) + 1;
    const code = new Uint8Array(nx * nz);
    const save = this.feet.clone(), saveG = this.groundY;
    const X = (i: number) => MAP.x0 + i * res, Z = (k: number) => MAP.z0 + k * res;
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      const x = X(i), z = Z(k);
      if (!inBounds(x, z)) { code[k * nx + i] = 6; continue; }
      const g = this.ground(x, z);
      if (this.w.waterY(x, z) - g > SWIM_DEPTH) { code[k * nx + i] = 3; continue; }
      const sl = Math.max(Math.abs(this.w.gorge.heightAt(x + 0.2, z) - this.w.gorge.heightAt(x - 0.2, z)), Math.abs(this.w.gorge.heightAt(x, z + 0.2) - this.w.gorge.heightAt(x, z - 0.2))) / 0.4;
      if (sl > 0.85) { code[k * nx + i] = 4; continue; }
      this.feet.set(x, g, z); this.groundY = g;
      code[k * nx + i] = this.penetration() > 0.06 ? 0 : 2;
    }
    // BFS with the step rule between neighbours
    const si = Math.round((sx - MAP.x0) / res), sk = Math.round((sz - MAP.z0) / res);
    const q: number[] = [];
    let head = 0;
    if (code[sk * nx + si] === 2) { code[sk * nx + si] = 1; q.push(sk * nx + si); }
    while (head < q.length) {
      const c = q[head++], i = c % nx, k = (c / nx) | 0, g0 = this.support(X(i), Z(k));
      for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, kk = k + dk;
        if (ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue;
        const n = kk * nx + ii;
        if (code[n] !== 2 && code[n] !== 3) continue;
        if (this.support(X(ii), Z(kk)) - g0 > STEP) continue;
        code[n] = code[n] === 3 ? 5 : 1; q.push(n);
      }
    }
    this.feet.copy(save); this.groundY = saveG;
    return { nx, nz, res, x0: MAP.x0, z0: MAP.z0, code: Array.from(code) };
  }

  /** penetration split by source (debug / verify) */
  penParts() {
    const h = EYE - (EYE - EYE_CROUCH) * this.crouch;
    const y0 = Math.max(this.feet.y, this.groundY) + KNEE, y1 = this.feet.y + h + 0.1;
    _seg.start.set(this.feet.x, y0, this.feet.z); _seg.end.set(this.feet.x, y1, this.feet.z);
    let bvh = 0, trunk = 0, ny = 0;
    this.w.gorge.bvh.shapecast({
      intersectsBounds: (b) => b.min.x <= this.feet.x + RADIUS && b.max.x >= this.feet.x - RADIUS && b.min.z <= this.feet.z + RADIUS && b.max.z >= this.feet.z - RADIUS && b.max.y >= y0 - RADIUS && b.min.y <= y1 + RADIUS,
      intersectsTriangle: (tri) => { const d = tri.closestPointToSegment(_seg, _t1, _t2); if (!kneeTop(tri, _t1, y0) && RADIUS - d > bvh) { bvh = RADIUS - d; tri.getNormal(_a); ny = _a.y; } return false; },
    });
    for (const s of this.solidsNear(this.feet.x, this.feet.z)) if (!(y1 < s.y0 || y0 > s.y1)) trunk = Math.max(trunk, s.r + RADIUS - Math.hypot(this.feet.x - s.x, this.feet.z - s.z));
    return { bvh: +bvh.toFixed(3), trunk: +trunk.toFixed(3), triNy: +ny.toFixed(2), feetY: +this.feet.y.toFixed(3), groundY: +this.groundY.toFixed(3), air: this.air };
  }

  /** Worst penetration of the body capsule into the gorge mesh / trunks / creatures right now (verify). */
  penetration() {
    const h = EYE - (EYE - EYE_CROUCH) * this.crouch;
    const y0 = Math.max(this.feet.y, this.groundY) + KNEE, y1 = this.feet.y + h + 0.1;
    _seg.start.set(this.feet.x, y0, this.feet.z); _seg.end.set(this.feet.x, y1, this.feet.z);
    let worst = 0;
    this.w.gorge.bvh.shapecast({
      intersectsBounds: (b) => b.min.x <= this.feet.x + RADIUS && b.max.x >= this.feet.x - RADIUS && b.min.z <= this.feet.z + RADIUS && b.max.z >= this.feet.z - RADIUS && b.max.y >= y0 - RADIUS && b.min.y <= y1 + RADIUS,
      intersectsTriangle: (tri) => { const d = tri.closestPointToSegment(_seg, _t1, _t2); if (!kneeTop(tri, _t1, y0)) worst = Math.max(worst, RADIUS - d); return false; },
    });
    for (const s of this.solidsNear(this.feet.x, this.feet.z)) if (!(y1 < s.y0 || y0 > s.y1)) worst = Math.max(worst, s.r + RADIUS - Math.hypot(this.feet.x - s.x, this.feet.z - s.z));
    for (const c of this.w.bodies()) {
      closestSegSeg(_seg.start.setY(y0 - KNEE + 0.1), _seg.end, c.a, c.b, _c, _d);
      worst = Math.max(worst, c.r + RADIUS * 0.8 - _c.distanceTo(_d));
    }
    return Math.max(0, worst);
  }
}

function clamp(x: number, a: number, b: number) { return Math.max(a, Math.min(b, x)); }

const _kn = new Vector3();
/** a walkable top (log / boulder crown) grazed at knee height: the step rule's business, not a wall to push off */
function kneeTop(tri: { getNormal: (v: Vector3) => Vector3 }, hit: Vector3, y0: number) {
  return hit.y < y0 + 0.08 && Math.abs(tri.getNormal(_kn).y) > 0.7;
}

/** closest points between segments p1-q1 and p2-q2 (Ericson 5.1.9) */
function closestSegSeg(p1: Vector3, q1: Vector3, p2: Vector3, q2: Vector3, c1: Vector3, c2: Vector3) {
  const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
  const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;
  if (a <= 1e-9 && e <= 1e-9) { /* points */ }
  else if (a <= 1e-9) { t = clamp(f / e, 0, 1); }
  else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-9) { s = clamp(-c / a, 0, 1); }
    else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
      s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  c1.set(p1.x + d1x * s, p1.y + d1y * s, p1.z + d1z * s);
  c2.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
}

/** distance from a ray to a segment; `out` = the closest point on the ray */
function raySegDist(ray: Ray, a: Vector3, b: Vector3, out: Vector3) {
  const far = _b.copy(ray.direction).multiplyScalar(60).add(ray.origin);
  closestSegSeg(ray.origin, far, a, b, out, _d);
  return out.distanceTo(_d);
}
