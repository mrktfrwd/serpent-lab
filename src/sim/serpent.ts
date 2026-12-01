/**
 * SERPENT LAB — Milestone 5 Hyper-Realism 13-Meter Paleocene Titanoboa Biomechanics Solver
 *
 * Major Biomechanical & Soft-Body Upgrades over M4:
 *   - Hydrostatic soft-tissue cross-section squish (flattens flush along coil-on-coil, coil-on-prey &
 *     coil-on-bark contact normals while bulging orthogonally -> heavy interlocking living muscle!)
 *   - Ellipsoidal multi-capsule prey constriction hull -> coils hug the real dyrosaurid chest/waist/shoulders
 *     with ZERO hollow donut gap, leaving bracing legs & serrated tail exposed (E1.jpg!), coupled dynamically
 *     to crocodile recoil/rocking!
 *   - Live per-joint mud coating (aMud) & radius-compensated scale attribute (aRad)
 *   - Smooth Gaussian Bishop-frame twist diffusion -> eliminates bough-exit neck kinks/pinching (B1.jpg!)
 *   - 3-Phase Ballistic Boid Ambush Strike (slow silent S-coil compression -> ~150 ms snap + mid-flight jaw flare -> recoil)
 *   - Progressive Helical Whip-Wrap Ambush Hunt with coupled prey recoil & splash bursts (replaces linear morph!)
 *   - Genuine alternating concertina climbing wave (tree_climb) & XPBD angular-curvature muscle torque slither (root_slalom)
 *   - Horizon-stabilized skull, subtle eye gaze tracking, triphasic reptilian breathing + animated BuccalWeb & SalivaStrands!
 */
import {
  BufferAttribute, BufferGeometry, CatmullRomCurve3, DoubleSide, DynamicDrawUsage, Group, Line, LineBasicMaterial,
  LineSegments, Matrix4, Mesh, Quaternion, Ray, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GorgeArena, SpineNode } from '../world/gorge';
import type { WaterWake } from '../water/wake';
import {
  SERPENT_UNIFORMS, serpentCorneaMaterial, serpentEyeMaterial, serpentMucosaMaterial,
  serpentSalivaMaterial, serpentSkinMaterial, serpentTeethMaterial, serpentTongueMaterial,
} from './serpent_mat';
import { WaterDrips } from './water_drips';
import { MudTrails } from './mud_trail';
import { SplashSystem } from './splashes';
import { SlitherDriver } from './slither';
import { heightAt as crocH, widthAt as crocW, S_HIP as CROC_HIP, S_ROOT as CROC_ROOT, S_SHOULDER as CROC_SHOULDER } from './croc_body';
import type { DyrosauridPrey } from './dyrosaurid';

export type SerpentScenario =
  | 'bough_coil'
  | 'tree_climb'
  | 'river_emergence'
  | 'prey_constriction'
  | 'ambush_hunt'
  | 'root_slalom'
  | 'macro_anatomy'
  | 'phenacodus_run';

export type HuntStage = 'stalk' | 'strike' | 'wrap' | 'squeeze';

export interface SerpentSnapshot {
  time: number;
  pos: Float32Array;
  prev: Float32Array;
  wet: Float32Array;
  mud: Float32Array;
  strikeTimer: number;
  climbHeadProgress: number;
  preyPos: [number, number, number];
  preyYaw: number;
  preyTime: number;
  preyStruggle: number;
  preySqueeze: number;
}

export interface SerpentMetrics {
  scenario: SerpentScenario;
  huntStage: HuntStage | '';
  maxSegRatio: number;
  maxSelfPen: number;
  maxBarkPen: number;
  maxPreyPen: number;
  maxLimbPen: number;
  chinClearance: number;
  crocHeadPen: number;
  wetMean: number;
  contactCount: number;
  fwdSpeed: number;
  jawOpen: number;
  squeeze: number;
  headPos: [number, number, number];
}

/** max angle between the skull's forward axis and the neck (rad) */
const HEAD_NECK_MAX = 0.6;
const N = 60;              // Spine joints (0 = occipital skull atlas, 59 = prehensile tail tip)
const TOTAL_LEN = 13.0;    // 13-meter Paleocene Titanoboa cerrejonensis (fossil adult scale!)
const SUB_PER_SEG = 3;     // Smooth Catmull-Rom subdivisions per segment -> 178 skin rings
const RING_V = 56;         // Matches the sculpted skull rim so the neck shares every boundary vertex.
const NECK_JOIN_RING = 4;
const HEAD_REAR_U = 0.74;
const MU_PAR = 0.07;       // Low longitudinal scale glide friction
const MU_PERP = 0.93;      // High lateral keeled-scale / ventral grip friction

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _d = new Vector3();
const _e = new Vector3();
const _f = new Vector3();
const _g = new Vector3();
const _h = new Vector3();
const _up = new Vector3(0, 1, 0);
const _xAxis = new Vector3(1, 0, 0);
const _q = new Quaternion();
const _q2 = new Quaternion();
const _q3 = new Quaternion();
const _q4 = new Quaternion(), _q5 = new Quaternion();
const _m4 = new Matrix4();
const _hit = { point: new Vector3(), distance: 0, faceIndex: 0 };

const D1_NECK_CTRL = [
  new Vector3(3.48, 1.22, 0.92),
  new Vector3(3.62, 1.38, 0.12),
  new Vector3(2.72, 0.76, -0.18),
  new Vector3(1.78, 0.18, 0.45),
];
const D1_SWIM_CTRL = [
  new Vector3(0.72, 0.12, 0.95),
  new Vector3(-0.62, 0.14, 0.85),
  new Vector3(-1.42, 0.02, 1.65),
  new Vector3(-0.85, -0.26, 2.75),
  new Vector3(0.48, -0.30, 3.02),
  new Vector3(1.12, -0.28, 2.15),
  new Vector3(-0.05, -0.32, 1.88),
];
/** Tail tip curling inside the submerged coil (keeps the D1 path at least as long as the body). */
const D1_TAIL_CTRL = [
  new Vector3(-0.55, -0.34, 2.30),
];

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Triphasic biological reptile lung cycle: brief exhale -> quick inhale -> slow breath-hold plateau! */
function reptileBreath(t: number): number {
  const cyc = (t * 0.24) % 1.0; // ~4.2 s natural resting boa breath cycle
  if (cyc < 0.14) return 1.0 - smoothstep(0.0, 0.14, cyc);          // active exhale
  if (cyc < 0.34) return smoothstep(0.14, 0.34, cyc);                // costal inhale
  return 1.0 - smoothstep(0.34, 1.0, cyc) * 0.14;                    // long held breath plateau
}

function closestPointOnSegment(p: Vector3, a: Vector3, b: Vector3, out: Vector3): number {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  const t = lenSq > 1e-9 ? clamp(((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq, 0, 1) : 0;
  out.set(a.x + abx * t, a.y + aby * t, a.z + abz * t);
  return t;
}

function closestSegSeg(
  p0: Vector3, p1: Vector3, q0: Vector3, q1: Vector3,
  outP: Vector3, outQ: Vector3,
): { s: number; t: number; distSq: number } {
  const d1x = p1.x - p0.x, d1y = p1.y - p0.y, d1z = p1.z - p0.z;
  const d2x = q1.x - q0.x, d2y = q1.y - q0.y, d2z = q1.z - q0.z;
  const rx = p0.x - q0.x, ry = p0.y - q0.y, rz = p0.z - q0.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;
  if (a <= 1e-9 && e <= 1e-9) {
    s = t = 0;
  } else if (a <= 1e-9) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-9) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); }
      else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  outP.set(p0.x + d1x * s, p0.y + d1y * s, p0.z + d1z * s);
  outQ.set(q0.x + d2x * t, q0.y + d2y * t, q0.z + d2z * t);
  const dx = outP.x - outQ.x, dy = outP.y - outQ.y, dz = outP.z - outQ.z;
  return { s, t, distSq: dx * dx + dy * dy + dz * dz };
}

function samplePolyline(nodes: SpineNode[], arcS: number, outP: Vector3, outT: Vector3): number {
  let acc = 0;
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i].p, b = nodes[i + 1].p;
    const len = a.distanceTo(b);
    if (acc + len >= arcS || i === nodes.length - 2) {
      const t = len > 1e-5 ? clamp((arcS - acc) / len, 0, 1) : 0;
      outP.lerpVectors(a, b, t);
      outT.subVectors(b, a).normalize();
      return nodes[i].r + (nodes[i + 1].r - nodes[i].r) * t;
    }
    acc += len;
  }
  outP.copy(nodes[nodes.length - 1].p);
  outT.set(1, 0, 0);
  return nodes[nodes.length - 1].r;
}

/** Croc hull at spine arc s as the collision capsules see it (segment-mid radius / half-flat, never below true). */
function crocHull(s: number): { H: number; a: number } {
  const mids = s < CROC_SHOULDER ? 0.24 : s < 1.25 ? (CROC_SHOULDER + 1.25) / 2 : s < CROC_HIP + 0.1 ? (1.25 + CROC_HIP + 0.1) / 2 : -1;
  const Ht = crocH(s), at = Math.max(0, crocW(s) - Ht);
  if (mids < 0) return { H: Math.max(Ht, 0.16), a: at };
  const Hm = crocH(mids), am = Math.max(0, crocW(mids) - Hm);
  return { H: Math.max(Ht, Hm), a: Math.max(at, am) };
}

/**
 * Smooth arc-length path through control points (centripetal Catmull-Rom, evenly spaced samples).
 * If the path is shorter than `minLen` it is extended along its end tangent, so a body sampled by
 * arc length can never be squeezed onto a shorter curve (which is what made the tail buckle).
 */
function smoothArcPath(ctrl: Vector3[], minLen: number, samples = 320): { pts: Vector3[]; arcs: number[] } {
  const pts = new CatmullRomCurve3(ctrl, false, 'centripetal').getSpacedPoints(samples);
  extendArcPath(pts, minLen);
  const arcs = [0];
  for (let k = 1; k < pts.length; k++) arcs.push(arcs[k - 1] + pts[k].distanceTo(pts[k - 1]));
  return { pts, arcs };
}

/** Extend a point list along its end tangent until its length reaches minLen (in place). */
function extendArcPath(pts: Vector3[], minLen: number) {
  let len = 0;
  for (let k = 1; k < pts.length; k++) len += pts[k].distanceTo(pts[k - 1]);
  if (len >= minLen || pts.length < 2) return;
  const tan = pts[pts.length - 1].clone().sub(pts[pts.length - 2]).normalize();
  const step = 0.05;
  while (len < minLen) {
    pts.push(pts[pts.length - 1].clone().addScaledVector(tan, step));
    len += step;
  }
}

function polylineLengthPts(pts: Vector3[]): number {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) acc += pts[i].distanceTo(pts[i - 1]);
  return acc;
}

function polylineLength(nodes: SpineNode[]): number {
  let acc = 0;
  for (let i = 0; i < nodes.length - 1; i++) acc += nodes[i].p.distanceTo(nodes[i + 1].p);
  return acc;
}

export class Titanoboa {
  readonly root = new Group();
  readonly bodyMesh: Mesh;
  readonly headGroup = new Group();
  private headQInit = false;
  readonly drips = new WaterDrips(88);
  readonly trails = new MudTrails(220);
  readonly splashes = new SplashSystem(220);
  readonly gizmos = new Group();

  // Spine state (60 joints)
  readonly pos: Vector3[] = [];
  readonly prev: Vector3[] = [];
  readonly segLen: number[] = [];
  readonly arcM: number[] = [];
  readonly rad: number[] = [];
  readonly fwd: Vector3[] = [];
  readonly up: Vector3[] = [];
  readonly right: Vector3[] = [];
  readonly contactN: Vector3[] = [];
  readonly squishDir: Vector3[] = [];
  readonly squishAmt = new Float32Array(N);
  readonly contact = new Float32Array(N);
  readonly wet = new Float32Array(N);
  readonly mud = new Float32Array(N);
  readonly anchor = new Float32Array(N);
  readonly bendK = new Float32Array(N);

  // Follow-the-leader 3D spline history (local-frame constriction curve rotates with struggling prey!)
  private climbCurve: Vector3[] = [];
  private climbCurveArc: number[] = [];
  private boughCoilCurve: Vector3[] = [];
  private boughCoilArc: number[] = [];
  private boughNeckCurve: Vector3[] = [];
  private boughNeckArc: number[] = [];
  private macroCurve: Vector3[] = [];
  private macroArc: number[] = [];
  private d1Curve: Vector3[] = [];
  private d1Arc: number[] = [];
  private constrictLocal: Vector3[] = []; // stored in crocodile local space!
  private constrictArc: number[] = [];
  /** joints that lie on the constriction coils (computed from the coil length, was hard-coded 3..34) */
  private coilI0 = 3;
  private coilI1 = 34;
  /** temporarily lets coil turns pass through each other while the hunt's loops cinch into order */
  private coilSlip = false;
  cinchK = 6;
  wrapEnd = 7.4;
  coiledK = 80;
  fastPasses = 12;
  /** hunt wrap: per-joint unwrapped angle still to travel about the croc axis */
  private wrapD = new Float32Array(N).fill(NaN);
  private constrictTailArc = 7.2;
  private ambushReadyPos: Vector3[] = [];
  private prey: DyrosauridPrey | null = null;
  private huntSplashDone = false;
  private huntWrapRecoil = 0;
  private huntSqueezeTrig = false;
  /** sim time of the ambush strike (Infinity while stalking) */
  private huntStrikeT = Infinity;
  private strikeFrom: Vector3[] = [];
  private strikePath: { pts: Vector3[]; arcs: number[]; lunge: number } | null = null;
  private prevStruggle = 0;
  private strikeSplashDone = false;

  // Head rig handles (including M5 BuccalWeb & SalivaStrands!)
  private upperSkull: Mesh | null = null;
  private lowerJaw: Mesh | null = null;
  private buccalWeb: Mesh | null = null;
  private saliva: Mesh | null = null;
  private tongue: Mesh | null = null;
  private tongueBaseZ = 0.44;
  private headSkinMat = serpentSkinMaterial(true);
  private bodySkinMat = serpentSkinMaterial(false);

  // Dynamic skin buffers
  private skinGeo: BufferGeometry;
  private skinPos: Float32Array;
  private skinNrm: Float32Array;
  private skinWet: Float32Array;
  private skinBend: Float32Array;
  private skinContact: Float32Array;
  private skinMud: Float32Array;
  private skinRad: Float32Array;
  private ringCount: number;
  private collarPos: Float32Array | null = null;
  private collarNrm: Float32Array | null = null;

  // Scenario & behavior state
  scenario: SerpentScenario = 'bough_coil';
  time = 0;
  strikeTimer = 0;
  jawOverride = 0;
  lurePos = new Vector3(-2.5, 0.2, 5.2);
  lureManual = false;
  /** free roam (root_slalom with every animal out): the croc hull is solid to the body */
  roamPrey = false;
  readonly slither: SlitherDriver;
  private swimBlend = new Float32Array(60);
  private headSpeedSmooth = 0;
  private tonguePhase = 0;
  private nextTongueT = 1.6;
  private climbHeadProgress = 0;
  private boughLen = 10;
  private lastChinClearance = 1.0;

  // Gizmo dynamic buffers
  private spineLinePos: Float32Array;
  private spineLineGeo: BufferGeometry;
  private vecLinePos: Float32Array;
  private vecLineGeo: BufferGeometry;
  private lureRing: Mesh;

  metrics: SerpentMetrics = {
    scenario: 'bough_coil',
    huntStage: '',
    maxSegRatio: 1,
    maxSelfPen: 0,
    maxBarkPen: 0,
    maxPreyPen: 0,
    maxLimbPen: 0,
    chinClearance: 1,
    crocHeadPen: 0,
    wetMean: 0.45,
    contactCount: 0,
    fwdSpeed: 0,
    jawOpen: 0,
    squeeze: 0,
    headPos: [0, 0, 0],
  };

  private gorge: GorgeArena;

  constructor(gorge: GorgeArena, prey: DyrosauridPrey | null = null) {
    this.gorge = gorge;
    this.prey = prey;
    this.boughLen = polylineLength(gorge.cypressPath.bough);
    // Keep-out circles for free roaming: cypress trunk base (buttresses) + the root knees by the bank
    const trunkBase = gorge.cypressPath.trunk[3];
    this.slither = new SlitherDriver(gorge, [
      { x: trunkBase.p.x, z: trunkBase.p.z, r: trunkBase.r + 0.9 },
      ...gorge.wakeObstructions.slice(0, 3).map((o) => ({ x: o.x, z: o.z, r: o.r + 0.25 })),
    ]);

    const rawSeg: number[] = [];
    let rawSum = 0;
    for (let i = 0; i < N - 1; i++) {
      const u = i / (N - 2);
      const w = u < 0.22 ? 0.80 : u > 0.78 ? 0.90 : 1.05;
      rawSeg.push(w);
      rawSum += w;
    }
    let acc = 0;
    for (let i = 0; i < N; i++) {
      this.arcM.push(acc);
      if (i < N - 1) {
        const L = (rawSeg[i] / rawSum) * TOTAL_LEN;
        this.segLen.push(L);
        acc += L;
      }
      const u = this.arcM[i] / TOTAL_LEN;
      // Sleek muscular neck (0.165 m) -> powerful 0.268 m mid-trunk -> 0.032 m prehensile whip tail
      const neckRise = smoothstep(0.0, 0.25, u);
      const tailDrop = smoothstep(0.54, 1.0, u);
      const r = 0.165 + neckRise * 0.102 - tailDrop * 0.236 + Math.sin(u * Math.PI) * 0.012;
      this.rad.push(Math.max(0.032, r));
      this.pos.push(new Vector3());
      this.prev.push(new Vector3());
      this.fwd.push(new Vector3(0, 0, 1));
      this.up.push(new Vector3(0, 1, 0));
      this.right.push(new Vector3(1, 0, 0));
      this.contactN.push(new Vector3(0, 1, 0));
      this.squishDir.push(new Vector3(0, 1, 0));
      this.wet[i] = 0.42;
      this.mud[i] = 0.0;
    }

    // Build dynamic body skin mesh (178 Catmull-Rom rings x 56 circumferential vertices)
    this.ringCount = (N - 1) * SUB_PER_SEG + 1;
    const vCount = this.ringCount * (RING_V + 1) + 1;
    this.skinPos = new Float32Array(vCount * 3);
    this.skinNrm = new Float32Array(vCount * 3);
    this.skinWet = new Float32Array(vCount);
    this.skinBend = new Float32Array(vCount);
    this.skinContact = new Float32Array(vCount);
    this.skinMud = new Float32Array(vCount);
    this.skinRad = new Float32Array(vCount);
    const uvs = new Float32Array(vCount * 2);

    for (let r = 0; r < this.ringCount; r++) {
      const segF = r / SUB_PER_SEG;
      const i0 = Math.min(N - 2, Math.floor(segF));
      const f = segF - i0;
      const arc = this.arcM[i0] + this.segLen[i0] * f;
      const radInterp = this.rad[i0] + (this.rad[i0 + 1] - this.rad[i0]) * f;
      const radNorm = clamp((radInterp - 0.04) / 0.23, 0, 1);
      for (let j = 0; j <= RING_V; j++) {
        const idx = r * (RING_V + 1) + j;
        uvs[idx * 2] = HEAD_REAR_U + arc - this.segLen[0] * NECK_JOIN_RING / SUB_PER_SEG;
        uvs[idx * 2 + 1] = 1 - j / RING_V; // glTF flips Blender's V coordinate on export
        this.skinRad[idx] = radNorm;
      }
    }
    const tailTipIdx = this.ringCount * (RING_V + 1);
    uvs[tailTipIdx * 2] = HEAD_REAR_U + TOTAL_LEN + 0.05 - this.segLen[0] * NECK_JOIN_RING / SUB_PER_SEG;
    uvs[tailTipIdx * 2 + 1] = 0.0;
    this.skinRad[tailTipIdx] = 0.0;

    const indices: number[] = [];
    for (let r = 0; r < this.ringCount - 1; r++) {
      const rowA = r * (RING_V + 1);
      const rowB = (r + 1) * (RING_V + 1);
      for (let j = 0; j < RING_V; j++) {
        indices.push(rowA + j, rowA + j + 1, rowB + j + 1);
        indices.push(rowA + j, rowB + j + 1, rowB + j);
      }
    }
    const lastRow = (this.ringCount - 1) * (RING_V + 1);
    for (let j = 0; j < RING_V; j++) indices.push(lastRow + j, lastRow + j + 1, tailTipIdx);

    this.skinGeo = new BufferGeometry();
    this.skinGeo.setAttribute('position', new BufferAttribute(this.skinPos, 3).setUsage(DynamicDrawUsage));
    this.skinGeo.setAttribute('normal', new BufferAttribute(this.skinNrm, 3).setUsage(DynamicDrawUsage));
    this.skinGeo.setAttribute('uv', new BufferAttribute(uvs, 2));
    this.skinGeo.setAttribute('aWet', new BufferAttribute(this.skinWet, 1).setUsage(DynamicDrawUsage));
    this.skinGeo.setAttribute('aBend', new BufferAttribute(this.skinBend, 1).setUsage(DynamicDrawUsage));
    this.skinGeo.setAttribute('aContact', new BufferAttribute(this.skinContact, 1).setUsage(DynamicDrawUsage));
    this.skinGeo.setAttribute('aMud', new BufferAttribute(this.skinMud, 1).setUsage(DynamicDrawUsage));
    this.skinGeo.setAttribute('aRad', new BufferAttribute(this.skinRad, 1));
    this.skinGeo.setIndex(indices);
    SERPENT_UNIFORMS.uNeckRad.value = this.skinRad[NECK_JOIN_RING * (RING_V + 1)];

    this.bodyMesh = new Mesh(this.skinGeo, this.bodySkinMat);
    this.bodyMesh.castShadow = true;
    this.bodyMesh.receiveShadow = true;
    this.bodyMesh.frustumCulled = false;

    this.root.add(this.bodyMesh, this.headGroup);

    // 3D Biomechanical Gizmos
    this.spineLinePos = new Float32Array(N * 3);
    this.spineLineGeo = new BufferGeometry();
    this.spineLineGeo.setAttribute('position', new BufferAttribute(this.spineLinePos, 3).setUsage(DynamicDrawUsage));
    const spineLine = new Line(this.spineLineGeo, new LineBasicMaterial({ color: 0xffd15c, depthTest: false, transparent: true, opacity: 0.92 }));
    spineLine.renderOrder = 25;
    this.gizmos.add(spineLine);

    this.vecLinePos = new Float32Array(N * 4 * 3);
    this.vecLineGeo = new BufferGeometry();
    this.vecLineGeo.setAttribute('position', new BufferAttribute(this.vecLinePos, 3).setUsage(DynamicDrawUsage));
    const vecLines = new LineSegments(this.vecLineGeo, new LineBasicMaterial({ color: 0x4ef59c, depthTest: false, transparent: true, opacity: 0.85 }));
    vecLines.renderOrder = 26;
    this.gizmos.add(vecLines);

    const ringGeo = new BufferGeometry().setFromPoints(
      Array.from({ length: 25 }, (_, i) => {
        const a = (i / 24) * Math.PI * 2;
        return new Vector3(Math.cos(a) * 0.45, 0.08, Math.sin(a) * 0.45);
      }),
    );
    const ringLine = new Line(ringGeo, new LineBasicMaterial({ color: 0xff8a4c, depthTest: false, transparent: true, opacity: 0.9 }));
    ringLine.renderOrder = 27;
    this.lureRing = new Mesh();
    this.lureRing.add(ringLine);
    this.gizmos.add(this.lureRing);
    this.gizmos.visible = false;

    this.buildCurves();
    this.setScenario('bough_coil');
  }

  /** Load M5 Titanoboa head (UpperSkull, LowerJaw, BuccalWeb, SalivaStrands, dual-layer Cornea+Eyes, Teeth, Tongue). */
  async loadHead() {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(new URL('models/titanoboa_head.glb', document.baseURI).href);
    const eyeMat = serpentEyeMaterial();
    const corneaMat = serpentCorneaMaterial();
    const mucosaMat = serpentMucosaMaterial();
    const salivaMat = serpentSalivaMaterial();
    const teethMat = serpentTeethMaterial();
    const tongueMat = serpentTongueMaterial();

    gltf.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.name === 'UpperSkull') {
        o.material = this.headSkinMat;
        this.upperSkull = o;
        // The closed rear cap and two independently oriented overlapping tubes exposed a slit when the neck bent.
        // Open the sleeve, retain its exact boundary, and start the visible body at that shared ring.
        const g = o.geometry, uv = g.getAttribute('uv'), ix = g.getIndex()!;
        const indices: number[] = [];
        for (let k = 0; k < ix.count; k += 3) {
          const a = ix.getX(k), b = ix.getX(k + 1), c = ix.getX(k + 2);
          if (uv.getX(a) > HEAD_REAR_U - 1e-4 && uv.getX(b) > HEAD_REAR_U - 1e-4 && uv.getX(c) > HEAD_REAR_U - 1e-4) continue;
          indices.push(a, b, c);
        }
        g.setIndex(indices);
        g.computeVertexNormals();
        const p = g.getAttribute('position'), n = g.getAttribute('normal');
        this.collarPos = new Float32Array((RING_V + 1) * 3);
        this.collarNrm = new Float32Array((RING_V + 1) * 3);
        for (let v = 0; v < p.count; v++) {
          if (uv.getX(v) < HEAD_REAR_U - 1e-4 || Math.hypot(p.getX(v), p.getY(v)) < 0.05) continue;
          const j = Math.round((1 - uv.getY(v)) * RING_V);
          this.collarPos.set([p.getX(v), p.getY(v), p.getZ(v)], j * 3);
          this.collarNrm.set([n.getX(v), n.getY(v), n.getZ(v)], j * 3);
        }
        // Use the same normal at the duplicated dorsal UV seam.
        _a.fromArray(this.collarNrm, 0).add(_b.fromArray(this.collarNrm, RING_V * 3)).normalize();
        _a.toArray(this.collarNrm, 0); _a.toArray(this.collarNrm, RING_V * 3);
        for (let v = 0; v < p.count; v++) {
          if (uv.getX(v) < HEAD_REAR_U - 1e-4 || Math.hypot(p.getX(v), p.getY(v)) < 0.05) continue;
          const j = Math.round((1 - uv.getY(v)) * RING_V);
          n.setXYZ(v, this.collarNrm[j * 3], this.collarNrm[j * 3 + 1], this.collarNrm[j * 3 + 2]);
        }
        n.needsUpdate = true;
        const start = NECK_JOIN_RING * RING_V * 6;
        this.skinGeo.setDrawRange(start, this.skinGeo.getIndex()!.count - start);
      } else if (o.name === 'LowerJaw') {
        o.material = this.headSkinMat;
        this.lowerJaw = o;
      } else if (o.name === 'BuccalWeb') {
        o.material = mucosaMat;
        o.castShadow = false;
        this.buccalWeb = o;
      } else if (o.name === 'SalivaStrands') {
        o.material = salivaMat;
        o.castShadow = false;
        o.receiveShadow = false;
        o.renderOrder = 5;
        o.visible = false;
        this.saliva = o;
      } else if (o.name === 'EyeLeft' || o.name === 'EyeRight') {
        o.material = eyeMat;
      } else if (o.name === 'CorneaLeft' || o.name === 'CorneaRight') {
        o.material = corneaMat;
        o.castShadow = false;
        o.receiveShadow = false;
        o.renderOrder = 4;
      } else if (o.name === 'UpperTeeth' || o.name === 'LowerTeeth') {
        o.material = teethMat;
      } else if (o.name === 'ForkedTongue') {
        o.material = tongueMat;
        this.tongue = o;
        this.tongueBaseZ = o.position.z;
      }
    });
    this.headGroup.add(gltf.scene);
  }

  private buildCurves() {
    const computeArcs = (pts: Vector3[]): number[] => {
      const arcs = [0];
      let acc = 0;
      for (let i = 1; i < pts.length; i++) {
        acc += pts[i].distanceTo(pts[i - 1]);
        arcs.push(acc);
      }
      return arcs;
    };

    const trunk = this.gorge.cypressPath.trunk;
    const bough = this.gorge.cypressPath.bough;
    const cp = new Vector3(), ct = new Vector3(), n1 = new Vector3(), n2 = new Vector3();

    // 1. Tree Climb curve: mossy bank -> trunk spiral -> bridge over the fork -> spiral out along the bough.
    //    Each spiral point is shrink-wrapped onto the OUTERMOST real cypress surface (ray cast from outside toward
    //    the axis), then the radius is dilated + smoothed so the path rides over buttress fins and moss instead of
    //    being pushed sideways around them (pushing folded the path into 1-2.5 rad kinks -> stretch pops).
    const ray = new Ray();
    const radial = new Vector3();
    const wrapChain = (chain: SpineNode[], sStart: number, sEnd: number, angStart: number, turns: number,
      steps: number, upRef: Vector3, clear: number): Vector3[] => {
      const axis: Vector3[] = [], dirs: Vector3[] = [], req: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const rB = samplePolyline(chain, sStart + u * (sEnd - sStart), cp, ct);
        n1.copy(upRef).addScaledVector(ct, -upRef.dot(ct)).normalize();
        n2.crossVectors(ct, n1).normalize();
        const ang = angStart + u * turns * Math.PI * 2;
        radial.copy(n1).multiplyScalar(Math.cos(ang)).addScaledVector(n2, Math.sin(ang));
        // Cast from the axis outward and keep the OUTERMOST hit within a buttress-sized reach. (Casting inward
        // from outside started inside the fallen log at some angles and bulged the spiral 3.6 m out over the river.)
        const reach = rB * 1.35 + 0.25; // buttress fins only: a longer reach caught the root knees (spiral bulged ~2.5 m out)
        ray.origin.copy(cp);
        ray.direction.copy(radial);
        let surf = rB;
        const hits = this.gorge.bvh.raycast(ray, DoubleSide, 0, reach);
        for (const h of hits) if (h.distance > surf) surf = h.distance;
        req.push(Math.max(surf + clear, rB + 0.36));
        axis.push(cp.clone());
        dirs.push(radial.clone());
      }
      // Upper envelope (dilate +-4) then box-smooth: always >= required clearance, free of fin kinks
      const env = req.map((_, i) => Math.max(...req.slice(Math.max(0, i - 4), i + 5)));
      for (let pass = 0; pass < 4; pass++) {
        const src = env.slice();
        for (let i = 1; i < env.length - 1; i++) env[i] = Math.max(req[i], (src[i - 1] + src[i] + src[i + 1]) / 3);
      }
      return axis.map((a, i) => a.clone().addScaledVector(dirs[i], env[i]));
    };

    const trunkSpiral = wrapChain(trunk, 2.0, 4.2, -0.35, 0.82, 90, new Vector3(1, 0, 0), 0.32);
    const boughSpiral = wrapChain(bough, 2.1, this.boughLen - 1.45, 0.05, 2.45, 160, _up, 0.31);

    const rawClimb: Vector3[] = [];
    const trunkEntry = trunkSpiral[0];
    const approachSteps = 44;
    for (let i = 0; i < approachSteps; i++) {
      const u = i / approachSteps;
      const distBack = (1 - u) * 13.5;
      const gx = trunkEntry.x - distBack * 0.24 + Math.sin(distBack * 0.65) * 0.68 * (1 - u);
      const gz = trunkEntry.z + distBack * 0.92;
      const groundY = this.gorge.heightAt(gx, gz) + 0.28;
      const lift = smoothstep(0.72, 1.0, u);
      rawClimb.push(new Vector3(gx, groundY * (1 - lift) + trunkEntry.y * lift, gz));
    }
    rawClimb.push(...trunkSpiral);
    // Bridge over the trunk/bough fork: cubic Bezier matching the spiral tangents at both ends (a quadratic
    // left a 1.7 rad corner where it met the bough spiral), lifted clear of the junction.
    const pTrunkEnd = trunkSpiral[trunkSpiral.length - 1];
    const pBoughStart = boughSpiral[0];
    const tanT = pTrunkEnd.clone().sub(trunkSpiral[trunkSpiral.length - 3]).normalize();
    const tanB = boughSpiral[2].clone().sub(pBoughStart).normalize();
    const span = pTrunkEnd.distanceTo(pBoughStart);
    const c1 = pTrunkEnd.clone().addScaledVector(tanT, span * 0.45).add(new Vector3(0, 0.55, 0));
    const c2 = pBoughStart.clone().addScaledVector(tanB, -span * 0.45).add(new Vector3(0, 0.45, 0));
    for (let k = 1; k < 16; k++) {
      const t = k / 16, mt = 1 - t;
      const b0 = mt * mt * mt, b1 = 3 * mt * mt * t, b2 = 3 * mt * t * t, b3 = t * t * t;
      rawClimb.push(new Vector3(
        b0 * pTrunkEnd.x + b1 * c1.x + b2 * c2.x + b3 * pBoughStart.x,
        b0 * pTrunkEnd.y + b1 * c1.y + b2 * c2.y + b3 * pBoughStart.y,
        b0 * pTrunkEnd.z + b1 * c1.z + b2 * c2.z + b3 * pBoughStart.z,
      ));
    }
    rawClimb.push(...boughSpiral);
    // Final pass: one smooth evenly spaced curve through every other point (removes seam corners)
    const smooth = smoothArcPath(rawClimb.filter((_, k) => k % 2 === 0 || k === rawClimb.length - 1), 0, Math.round(polylineLengthPts(rawClimb) / 0.08));
    rawClimb.length = 0;
    rawClimb.push(...smooth.pts);
    // Last: clear the analytic trunk/bough capsule chain exactly as resolveWorldAndCypress measures it (nearest
    // segment, tapered radius + body radius + skin). The chain is smooth, so this keeps the path smooth.
    const segP = new Vector3(), pushD = new Vector3();
    for (const pt of rawClimb) {
      for (let iter = 0; iter < 3; iter++) {
        for (const chain of [trunk, bough]) {
          let best = 1e9, bestRb = 0;
          const bestP = _f;
          for (let k = 0; k < chain.length - 1; k++) {
            const t = closestPointOnSegment(pt, chain[k].p, chain[k + 1].p, segP);
            const rb = chain[k].r + (chain[k + 1].r - chain[k].r) * t + 0.34;
            const margin = pt.distanceTo(segP) - rb;
            if (margin < best) { best = margin; bestRb = rb; bestP.copy(segP); }
          }
          if (best < 0) {
            pushD.subVectors(pt, bestP);
            const d = pushD.length();
            if (d > 1e-5) pt.copy(bestP).addScaledVector(pushD.divideScalar(d), bestRb);
          }
        }
      }
    }
    // Clearance-preserving smoothing: relax each point toward its neighbours' midpoint only if the moved point
    // still clears both the capsule chain and the real mesh (removes the trunk/bough seam corner).
    const hit2 = { point: new Vector3(), distance: 0, faceIndex: 0 };
    const clears = (q: Vector3): boolean => {
      for (const chain of [trunk, bough]) {
        for (let k = 0; k < chain.length - 1; k++) {
          const t = closestPointOnSegment(q, chain[k].p, chain[k + 1].p, segP);
          if (q.distanceTo(segP) < chain[k].r + (chain[k + 1].r - chain[k].r) * t + 0.335) return false;
        }
      }
      if (q.y < 3.4) {
        const r2 = this.gorge.bvh.closestPointToPoint(q, hit2, 0, 0.3);
        if (r2 && r2.distance < 0.29) return false;
      }
      return true;
    };
    const cand = new Vector3();
    for (let pass = 0; pass < 24; pass++) {
      for (let k = 1; k < rawClimb.length - 1; k++) {
        cand.addVectors(rawClimb[k - 1], rawClimb[k + 1]).multiplyScalar(0.5).lerp(rawClimb[k], 0.4);
        if (clears(cand)) rawClimb[k].copy(cand);
      }
    }
    this.climbCurve = rawClimb;
    this.climbCurveArc = computeArcs(this.climbCurve);

    // 2. B1 Tight Gravity-Draped Hero Bough Coil (hugs bark flush on top, heavy muscular sag below -> matches B1.jpg!)
    this.boughCoilCurve = [];
    const coilSteps = 180;
    for (let i = 0; i <= coilSteps; i++) {
      const u = i / coilSteps;
      // Tighter stacked coils near mid-bough sweeping cleanly back toward trunk anchor!
      const s = 5.90 - u * 4.55;
      const rBark = samplePolyline(bough, s, cp, ct);
      n1.set(0, 1, 0).addScaledVector(ct, -ct.y).normalize();
      n2.crossVectors(ct, n1).normalize();
      const theta = -Math.PI * 0.85 - u * Math.PI * 2.0 * 2.85;
      const cosT = Math.cos(theta);
      // Hug bark tightly along dorsal top (cosT > 0 -> zero air gap!), subtle natural gravity sag underneath (cosT < 0)
      const rSnakeEst = 0.255 - u * 0.085;
      const gravSag = cosT < 0 ? (-cosT * 0.065 * (1 - u * 0.45)) : 0.0;
      const radOut = rBark + rSnakeEst + 0.022 + gravSag;
      this.boughCoilCurve.push(cp.clone().addScaledVector(n1, cosT * radOut).addScaledVector(n2, Math.sin(theta) * (rBark + rSnakeEst + 0.022)));
    }
    this.boughCoilArc = computeArcs(this.boughCoilCurve);

    // 3. B1 Silky Hanging S-Neck curve matching exact coil-exit tangent
    const exitTan = this.boughCoilCurve[0].clone().sub(this.boughCoilCurve[3]).normalize();
    const neckCtrl = [
      new Vector3(0.0, 0.0, 0.0),
      exitTan.clone().multiplyScalar(0.65).add(new Vector3(0.14, -0.34, 0.12)),
      new Vector3(1.12, -1.04, 0.58),
      new Vector3(1.88, -0.68, 0.50),
      new Vector3(2.50, -0.96, 0.84),
      new Vector3(3.16, -1.08, 1.24),
    ];
    this.boughNeckCurve = [];
    for (let seg = 0; seg < neckCtrl.length - 1; seg++) {
      const p0 = neckCtrl[Math.max(0, seg - 1)], p1 = neckCtrl[seg];
      const p2 = neckCtrl[seg + 1], p3 = neckCtrl[Math.min(neckCtrl.length - 1, seg + 2)];
      const nSub = 16;
      for (let s = 0; s < (seg === neckCtrl.length - 2 ? nSub + 1 : nSub); s++) {
        const t = s / nSub, t2 = t * t, t3 = t2 * t;
        this.boughNeckCurve.push(new Vector3(
          0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
          0.5 * ((2 * p1.z) + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
        ));
      }
    }
    this.boughNeckArc = computeArcs(this.boughNeckCurve);

    // 4. C1 Macro Anatomy curve (head resting flush atop sunlit mossy bough, body coiled cleanly behind!)
    this.macroCurve = [];
    const mSteps = 200;
    for (let i = 0; i <= mSteps; i++) {
      const u = i / mSteps;
      if (u < 0.20) {
        const a = u / 0.20;
        const s = 5.10 - a * 1.95;
        const rBark = samplePolyline(bough, s, cp, ct);
        n1.set(0, 1, 0).addScaledVector(ct, -ct.y).normalize();
        n2.crossVectors(ct, n1).normalize();
        const radOut = rBark + 0.205 + a * 0.055;
        const lat = Math.sin(a * Math.PI) * 0.07;
        this.macroCurve.push(cp.clone().addScaledVector(n1, radOut).addScaledVector(n2, lat));
      } else {
        const a = (u - 0.20) / 0.80;
        const s = 3.15 - a * 2.25;
        const rBark = samplePolyline(bough, s, cp, ct);
        n1.set(0, 1, 0).addScaledVector(ct, -ct.y).normalize();
        n2.crossVectors(ct, n1).normalize();
        const theta = a * Math.PI * 2.0 * 2.35;
        const radOut = rBark + 0.29 - a * 0.06;
        this.macroCurve.push(cp.clone().addScaledVector(n1, Math.cos(theta) * radOut).addScaledVector(n2, Math.sin(theta) * radOut));
      }
    }
    extendArcPath(this.macroCurve, TOTAL_LEN + 0.4);
    this.macroArc = computeArcs(this.macroCurve);

    // 4b. D1 river emergence path: head over the boulder -> neck arch -> mid-river S -> submerged coil.
    //     Sampled by true arc length and at least as long as the body (the old per-index mapping squeezed
    //     ~10.3 m of body onto a 7.4 m path, which is what bunched the coil up in the river).
    const d1 = smoothArcPath([new Vector3(2.75, 0.78, 1.48), ...D1_NECK_CTRL, ...D1_SWIM_CTRL, ...D1_TAIL_CTRL], TOTAL_LEN + 0.4);
    this.d1Curve = d1.pts;
    this.d1Arc = d1.arcs;

    // 5. E1 Tight Ellipsoidal Multi-Loop Dyrosaurid Constriction Curve (in CROCODILE LOCAL SPACE!)
    //    Fits strictly between forelegs (z=+0.82) & hindlegs (z=-1.02) with tangent-continuous mud tail exit
    //    so ALL 4 bracing limbs and the serrated tail remain 100% collision-free from every 360 deg angle (E1.jpg!)
    const rawLocal: Vector3[] = [];
    // Local z of the croc anatomy (origin at spine S_ROOT): shoulders / hips at +/-; s = CROC_ROOT - z
    const zSh = CROC_ROOT - CROC_SHOULDER, zHip = CROC_ROOT - CROC_HIP;
    // Predator head braced on the croc's neck, jaws latched just behind the skull (E1 board)
    rawLocal.push(new Vector3(0.0, crocH(0.15) + 0.17, CROC_ROOT - 0.15));
    rawLocal.push(new Vector3(0.06, crocH(0.3) + 0.19, CROC_ROOT - 0.42));

    const cSteps = 200;
    // Pitch must exceed the snake's ~0.54 m girth or neighbouring coils overlap and self-collision shoves
    // them into the croc: two clean coils fit between this croc's shoulders and hips.
    // 2.25 turns so the last loop ends on the flank heading down and the tail runs out onto the mud
    // (2.0 ended on top of the croc and the tail exit stuck up into the air).
    const zStart = zSh - 0.15;
    const zEnd = zHip + 0.15;
    const nCoils = 2.25;
    const coilPitch = (zStart - zEnd) / nCoils;
    const th0 = 0.28;
    for (let i = 0; i <= cSteps; i++) {
      const u = i / cSteps;
      // Coils stacked strictly between the shoulders and hips so all four limbs stay free
      const zAlong = zStart - u * nCoils * coilPitch;
      const theta = th0 + u * Math.PI * 2.0 * nCoils;
      const sAt = CROC_ROOT - zAlong;
      const rSnake = 0.255 + Math.sin(u * Math.PI) * 0.02 - smoothstep(0.75, 1.0, u) * 0.05;
      // Offset of the croc's stadium cross-section (flat-sided pill: half-flat a = W - H, radius H) by the snake
      // radius, so coils hug the same shape the collision hull uses (an ellipse cut into it at the diagonals).
      const { H: Hc, a } = crocHull(sAt);
      const sn = Math.sin(theta), cs = Math.cos(theta);
      const sgn = sn / Math.sqrt(sn * sn + 0.06);          // smooth sign across the flat top/belly
      const R = Hc + rSnake + 0.035;
      // Local croc frame: +Z forward, +Y up, +X left
      rawLocal.push(new Vector3(sgn * a + sn * R, cs * R, zAlong));
    }
    const coilEndIdx = rawLocal.length - 1;

    // Tangent-continuous distal whip tail exiting wide laterally clear of hind legs & croc tail onto wet riverbank mud!
    const tailP = rawLocal[coilEndIdx].clone();
    const tailV = rawLocal[coilEndIdx].clone().sub(rawLocal[coilEndIdx - 1]).normalize();
    const exitSide = tailV.x >= 0 ? 1 : -1;
    const goalDir = new Vector3();
    for (let k = 1; k <= 72; k++) {
      const u = k / 72;
      // Exit out sideways and slightly forward first (clear of the splayed hind leg), then sweep back over the mud
      // well wide of the croc (running back along the flank went straight through the hind leg / pelvis).
      if (u < 0.3) {
        goalDir.set(exitSide * 0.95, -0.28, 0.12).normalize();
      } else {
        const w = (u - 0.3) / 0.7;
        goalDir.set(exitSide * (0.6 - 0.25 * w) + Math.cos(w * 3.4) * 0.25, 0.0, -0.78).normalize();
      }
      tailV.multiplyScalar(0.80).addScaledVector(goalDir, 0.20).normalize();
      tailP.addScaledVector(tailV, 0.11);
      if (tailP.y < -0.40) tailP.y = -0.40; // down to the mud beside the croc (world clamp keeps it above ground)
      rawLocal.push(tailP.clone());
    }
    // Keep every coil / exit point clear of the croc hull (stadium cross-section + snake radius) in local space.
    for (let k = 2; k < rawLocal.length; k++) {
      const q = rawLocal[k];
      const sAt = clamp(CROC_ROOT - q.z, 0, 3.9);
      const { H: Hc, a } = crocHull(sAt);
      const need = Hc + 0.31;
      const dx = Math.max(0, Math.abs(q.x) - a);
      const d = Math.hypot(dx, q.y);
      if (d < need) {
        if (d > 1e-4) { const k2 = need / d; q.x = Math.sign(q.x || 1) * (a + dx * k2); q.y *= k2; }
        else q.y = need;
      }
    }
    this.constrictLocal = rawLocal;
    this.constrictArc = computeArcs(rawLocal);
    this.constrictTailArc = this.constrictArc[coilEndIdx];
    this.coilI0 = this.arcM.findIndex((a) => a >= 0.5);
    let last = this.coilI0;
    for (let i = 0; i < N; i++) if (this.arcM[i] <= this.constrictTailArc + 0.2) last = i;
    this.coilI1 = last;
  }

  private sampleArcCurve(pts: Vector3[], arcs: number[], arc: number, out: Vector3) {
    const n = pts.length;
    const maxA = arcs[n - 1];
    const target = clamp(arc, 0, maxA);
    let lo = 0, hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (arcs[mid] <= target) lo = mid; else hi = mid;
    }
    const span = Math.max(1e-5, arcs[hi] - arcs[lo]);
    out.lerpVectors(pts[lo], pts[hi], (target - arcs[lo]) / span);
  }

  /** Sample constriction coil curve in the LIVE world space of the rocking/struggling crocodile! */
  private sampleConstrictWorld(arc: number, out: Vector3, loosen = 0) {
    this.sampleArcCurve(this.constrictLocal, this.constrictArc, arc, out);
    // loose loops (thrown wide around the croc) that cinch down to the tight coil as `loosen` -> 0
    // (head and neck stay latched at the bite: loosening them reared the snake straight up)
    if (loosen > 0 && arc < this.constrictTailArc + 0.4) {
      const rr = Math.hypot(out.x, out.y);
      const lk = loosen * smoothstep(0.7, 1.8, arc);
      if (rr > 1e-4) { const k = (rr + 0.9 * lk) / rr; out.x *= k; out.y *= k; }
    }
    if (this.prey) {
      out.applyQuaternion(this.prey.root.quaternion).add(this.prey.root.position);
      // Keep distal mud-resting tail grounded cleanly on heightfield
      if (arc > this.constrictTailArc + 0.35) {
        out.y = Math.max(out.y, this.gorge.heightAt(out.x, out.z) + 0.08);
      }
    }
  }

  private sampleClimbCurve(arc: number, out: Vector3) {
    this.sampleArcCurve(this.climbCurve, this.climbCurveArc, arc, out);
  }

  /** Trigger 3-Phase Ballistic Boid Ambush Strike (1.85 s: 0.45 s coil-cock -> 0.15 s snap lunge -> 1.25 s recoil!). */
  triggerStrike() {
    this.strikeTimer = 1.85;
    this.strikeSplashDone = false;
  }

  setLure(p: Vector3) {
    this.lurePos.copy(p);
    this.lureManual = true;
    this.slither.setManualLure(p);
  }

  setScenario(sc: SerpentScenario) {
    this.scenario = sc;
    this.time = 0;
    this.strikeTimer = 0;
    this.strikeSplashDone = false;
    this.huntSplashDone = false;
    this.huntWrapRecoil = 0;
    this.huntStrikeT = Infinity;
    this.coilSlip = false;
    this.wrapD.fill(NaN);
    this.headQInit = false;
    this.strikeFrom = [];
    this.strikePath = null;
    this.huntSqueezeTrig = false;
    this.prevStruggle = 0;
    this.lureManual = false;
    this.anchor.fill(0);
    this.contact.fill(0);
    this.squishAmt.fill(0);
    this.mud.fill(0);
    this.trails.clear();
    this.splashes.clear();


    if (sc === 'bough_coil') {
      const neckJoint = 14;
      const neckArc = this.arcM[neckJoint];
      const exitOrigin = this.boughCoilCurve[0];
      for (let i = 0; i < N; i++) {
        if (i <= neckJoint) {
          this.sampleArcCurve(this.boughNeckCurve, this.boughNeckArc, neckArc - this.arcM[i], this.pos[i]);
          this.pos[i].add(exitOrigin);
        } else {
          this.sampleArcCurve(this.boughCoilCurve, this.boughCoilArc, this.arcM[i] - neckArc, this.pos[i]);
        }
        this.wet[i] = 0.44;
      }
      for (let it = 0; it < 16; it++) {
        this.enforceLength(it % 2 === 0, neckJoint);
        this.enforceBendLimit(0.55);
        this.resolveWorldAndCypress(true);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, neckJoint);
    } else if (sc === 'tree_climb') {
      this.climbHeadProgress = 21.2;
      for (let i = 0; i < N; i++) {
        this.sampleClimbCurve(Math.max(0, this.climbHeadProgress - this.arcM[i]), this.pos[i]);
        this.wet[i] = 0.56;
        this.mud[i] = i > 32 ? 0.35 : 0.08;
      }
      for (let it = 0; it < 16; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(true);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
    } else if (sc === 'river_emergence' || sc === 'phenacodus_run') {
      // Exact D1.jpg hero wildlife composition: head poised over front-left face of the right-bank mossy basalt
      // boulder facing hero 3/4 toward camera with sparkling chin drips, muscular arch sweeping up over the wet
      // boulder crest, mid-body gliding across glossy current, and distal coil glowing beneath clear amber water!
      for (let i = 0; i < N; i++) {
        this.sampleArcCurve(this.d1Curve, this.d1Arc, this.arcM[i], this.pos[i]);
        this.wet[i] = 0.98;
        this.mud[i] = 0.0;
      }
      for (let it = 0; it < 14; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(false);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
    } else if (sc === 'prey_constriction') {
      if (this.prey) {
        this.prey.root.visible = true;
        this.prey.reset();
        for (let i = 0; i < N; i++) {
          this.sampleConstrictWorld(this.arcM[i], this.pos[i]);
          this.wet[i] = 0.66;
          this.mud[i] = 0.55; // muddy riverbank constriction coat (E1.jpg!)
        }
        for (let it = 0; it < 20; it++) {
          this.enforceLength(it % 2 === 0, 12);
          this.enforceBendLimit(0.55);
          this.resolveWorldAndCypress(false);
          this.resolveSelfCollision();
        }
        this.enforceLength(true, 12);
      }
    } else if (sc === 'ambush_hunt') {
      // Croc walks down the left bank toward the river and stops on the E1 mud clearing facing the water.
      if (this.prey) {
        this.prey.root.visible = true;
        this.prey.place(new Vector3(-6.75, 0, 9.6), Math.PI - 0.08, 'walk');
        const hy = this.prey.homeYaw;
        this.prey.body!.goal = this.prey.homePos.clone().add(new Vector3(Math.sin(hy), 0, Math.cos(hy)).multiplyScalar(1.15));
      }
      // Titanoboa in ambush in the shallows: head low at the surface facing the clearing, body in an S along
      // the shore downstream (from the arena obstacle map: shallow '.' / '~' band at x ~ -3.5 .. -2).
      const ready = smoothArcPath([
        new Vector3(-3.05, 0.06, 5.25), new Vector3(-2.55, 0.0, 5.55), new Vector3(-2.15, -0.06, 4.9),
        new Vector3(-2.75, -0.08, 4.0), new Vector3(-2.25, -0.1, 3.0), new Vector3(-2.8, -0.1, 2.0),
        new Vector3(-2.2, -0.1, 1.0), new Vector3(-2.7, -0.1, 0.0), new Vector3(-2.2, -0.1, -1.0),
      ], TOTAL_LEN + 0.4);
      this.ambushReadyPos = [];
      for (let i = 0; i < N; i++) {
        const p = new Vector3();
        this.sampleArcCurve(ready.pts, ready.arcs, this.arcM[i], p);
        const g = this.gorge.heightAt(p.x, p.z);
        p.y = i === 0 ? Math.max(g + this.rad[0] * 0.9, 0.05) : Math.max(g + this.rad[i] * 0.9, -this.rad[i] * 0.45);
        this.pos[i].copy(p);
        this.ambushReadyPos.push(p.clone());
        this.wet[i] = 0.95;
        this.mud[i] = 0.05;
      }
      for (let it = 0; it < 14; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(false);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
      // hold the SOLVED pose (the raw ready points are not length-consistent: the stalk stretched segments 5 %)
      for (let i = 0; i < N; i++) this.ambushReadyPos[i].copy(this.pos[i]);
    } else if (sc === 'root_slalom') {
      this.slither.spawnPose(this.arcM, this.rad, this.pos);
      for (let i = 0; i < N; i++) {
        this.wet[i] = 0.58;
        this.mud[i] = 0.32;
      }
      for (let it = 0; it < 14; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(false);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
      this.slither.reset(this.pos, this.arcM);
      this.lurePos.copy(this.slither.lure);
      this.swimBlend.fill(0);
    } else if (sc === 'macro_anatomy') {
      for (let i = 0; i < N; i++) {
        this.sampleArcCurve(this.macroCurve, this.macroArc, this.arcM[i], this.pos[i]);
        this.wet[i] = 0.54;
      }
      for (let it = 0; it < 16; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(true);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
    }

    if (this.prey) this.prey.root.visible = sc === 'prey_constriction' || sc === 'ambush_hunt';
    for (let i = 0; i < N; i++) this.prev[i].copy(this.pos[i]);
    this.updateFrames(1.0);
    this.updateHeadRig(0);
    this.rebuildSkinMesh();
    this.updateGizmos();
  }

  captureSnapshot(): SerpentSnapshot {
    const pos = new Float32Array(N * 3);
    const prev = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = this.pos[i].x; pos[i * 3 + 1] = this.pos[i].y; pos[i * 3 + 2] = this.pos[i].z;
      prev[i * 3] = this.prev[i].x; prev[i * 3 + 1] = this.prev[i].y; prev[i * 3 + 2] = this.prev[i].z;
    }
    return {
      time: this.time, pos, prev,
      wet: new Float32Array(this.wet),
      mud: new Float32Array(this.mud),
      strikeTimer: this.strikeTimer,
      climbHeadProgress: this.climbHeadProgress,
      preyPos: this.prey ? [this.prey.root.position.x, this.prey.root.position.y, this.prey.root.position.z] : [0, 0, 0],
      preyYaw: this.prey ? this.prey.root.rotation.y : 0,
      preyTime: this.prey ? this.prey.time : 0,
      preyStruggle: this.prey ? this.prey.struggleTimer : 0,
      preySqueeze: this.prey ? this.prey.squeezeLevel : 0,
    };
  }

  restoreSnapshot(s: SerpentSnapshot) {
    this.time = s.time;
    this.strikeTimer = s.strikeTimer;
    this.climbHeadProgress = s.climbHeadProgress;
    for (let i = 0; i < N; i++) {
      this.pos[i].set(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
      this.prev[i].set(s.prev[i * 3], s.prev[i * 3 + 1], s.prev[i * 3 + 2]);
      this.wet[i] = s.wet[i];
      this.mud[i] = s.mud[i];
    }
    if (this.prey) {
      this.prey.root.position.set(...s.preyPos);
      this.prey.root.rotation.y = s.preyYaw;
      this.prey.time = s.preyTime;
      this.prey.struggleTimer = s.preyStruggle;
      this.prey.squeezeLevel = s.preySqueeze;
      this.prey.syncCapsules();
    }
    this.updateFrames(1.0);
    this.updateHeadRig(0);
    this.rebuildSkinMesh();
    if (this.gizmos.visible) this.updateGizmos();
  }

  step(dt: number, riverYAt: (x: number, z: number) => number, wake: WaterWake) {
    const clampedDt = Math.min(0.033, Math.max(1 / 240, dt));
    const subSteps = 2;
    const h = clampedDt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      this.time += h;
      this.stepSub(h, riverYAt, wake);
    }

    this.updateFrames(Math.min(1, clampedDt * 9));
    this.updateHeadRig(clampedDt);
    this.rebuildSkinMesh();
    this.drips.update(clampedDt, 0, wake);
    this.splashes.update(clampedDt, 0, wake);

    // Carve continuous terrain-conformed glossy mud furrow ribbon beneath heavy mid-body ventral contact!
    if ((this.scenario === 'root_slalom' || this.scenario === 'ambush_hunt') && this.contact[18] > 0.35 && this.pos[18].y > 0.12) {
      const m = this.pos[18];
      this.trails.stamp(m.x, m.y, m.z, this.fwd[18].x, this.fwd[18].z, this.rad[18], this.gorge.heightAt);
    }
    if (this.gizmos.visible) this.updateGizmos();
  }

  private stepSub(dt: number, riverYAt: (x: number, z: number) => number, wake: WaterWake) {
    const t = this.time;
    const isArboreal = this.scenario === 'bough_coil' || this.scenario === 'tree_climb' || this.scenario === 'macro_anatomy';

    // 1. Verlet inertial integration + anisotropic directional friction + live wetness & mud coating!
    const maxStep = 0.22;
    for (let i = 0; i < N; i++) {
      const p = this.pos[i], pr = this.prev[i];
      let vx = p.x - pr.x, vy = p.y - pr.y, vz = p.z - pr.z;
      const spd = Math.hypot(vx, vy, vz);
      if (spd > maxStep) {
        const k = maxStep / spd;
        vx *= k; vy *= k; vz *= k;
      }
      pr.copy(p);

      const f = this.fwd[i];
      const vPar = vx * f.x + vy * f.y + vz * f.z;
      const perpX = vx - f.x * vPar;
      const perpY = vy - f.y * vPar;
      const perpZ = vz - f.z * vPar;

      const waterY = riverYAt(p.x, p.z);
      const subWater = p.y < waterY + this.rad[i] * 0.4;
      const hasContact = this.contact[i] > 0.25 || subWater;
      const muPar = this.anchor[i] > 0.5 ? 0.88 : (hasContact ? MU_PAR : 0.04);
      const muPerp = this.anchor[i] > 0.5 ? 0.94 : (subWater ? 0.72 : (hasContact ? MU_PERP : 0.08));

      const keepPar = Math.max(0.05, 1.0 - muPar * 16.0 * dt);
      const keepPerp = Math.max(0.02, 1.0 - muPerp * 26.0 * dt);

      p.x += f.x * vPar * keepPar + perpX * keepPerp;
      p.y += f.y * vPar * keepPar + perpY * keepPerp;
      p.z += f.z * vPar * keepPar + perpZ * keepPerp;

      const submersion = clamp((waterY - (p.y - this.rad[i])) / (2 * this.rad[i]), 0, 1);
      const grav = isArboreal ? -4.2 : -9.2;
      const buoy = submersion * 9.85;
      p.y += (grav + buoy) * dt * dt;

      if (submersion > 0.16) {
        this.wet[i] = Math.min(1.0, this.wet[i] + dt * 5.0);
        // Swimming in river washes mud cleanly off scales!
        this.mud[i] = Math.max(0.0, this.mud[i] - dt * 1.4);
        if (i % 5 === 0 && spd > 0.002 && Math.random() < 0.24) {
          wake.stamp(p.x, p.z, this.rad[i] * 2.2, Math.min(0.65, spd * 14.0));
        }
      } else {
        this.wet[i] = Math.max(0.32, this.wet[i] - dt * 0.045);
        // Dragging over low wet riverbank mud transfers glossy mud onto ventral & lower flank scales!
        if (!isArboreal && this.contact[i] > 0.35 && p.y > waterY + 0.05 && p.y < 1.15) {
          this.mud[i] = Math.min(0.78, this.mud[i] + dt * (0.12 + spd * 4.5));
        }
        if (this.wet[i] > 0.72 && p.y > waterY + 0.22 && (i === 0 || i % 4 === 0) && Math.random() < (i === 0 ? 0.44 : 0.08)) {
          // Spawn glistening chin water drips right under the snout/jaw tip when hauling out of the river (D1.jpg!)
          const chinFwd = i === 0 ? (0.16 + Math.random() * 0.26) : 0;
          this.drips.spawn(
            p.x + this.fwd[i].x * chinFwd + (Math.random() - 0.5) * this.rad[i] * 0.45,
            p.y + this.fwd[i].y * chinFwd - this.rad[i] * 0.78,
            p.z + this.fwd[i].z * chinFwd + (Math.random() - 0.5) * this.rad[i] * 0.45,
            vx * 4, -0.36, vz * 4,
            i === 0 ? 0.30 : 0.16,
          );
        }
      }
    }

    // 2. Scenario neuromuscular controllers
    this.anchor.fill(0);
    let huntStage: HuntStage | '' = '';
    if (this.scenario === 'prey_constriction' && this.prey) {
      this.prey.update(dt);
      if (this.prey.struggleIntensity > 0.55 && this.prevStruggle <= 0.55) {
        const tailP = this.prey.capsules[4].b;
        this.splashes.burst(tailP.x, Math.max(0.05, tailP.y), tailP.z, 24, 2.4, true);
      }
      this.prevStruggle = this.prey.struggleIntensity;
    }
    if (this.scenario === 'bough_coil') this.driveBoughCoil(dt, t);
    else if (this.scenario === 'tree_climb') this.driveTreeClimb(dt, t);
    else if (this.scenario === 'river_emergence' || this.scenario === 'phenacodus_run') this.driveRiverEmergence(dt, t, riverYAt);
    else if (this.scenario === 'prey_constriction') this.drivePreyConstriction(dt, t);
    else if (this.scenario === 'ambush_hunt') huntStage = this.driveAmbushHunt(dt, t, wake);
    else if (this.scenario === 'root_slalom') this.driveRootSlalom(dt, t, riverYAt);
    else if (this.scenario === 'macro_anatomy') this.driveMacroAnatomy(dt, t);

    // 3. 8-Iteration Interleaved XPBD Projection + Hydrostatic Soft-Tissue Squish Accumulation
    this.squishAmt.fill(0);
    // hunt: once the jaws close the BITE is the anchor (pinning joint 12 dragged the head ~0.2 m per frame around the
    // croc as the coils were thrown)
    const pinIdx = this.scenario === 'bough_coil' ? 14 : this.scenario === 'prey_constriction' ? 12
      : (this.scenario === 'ambush_hunt' && t >= this.huntStrikeT + 0.35) ? 0 : -1;
    for (let it = 0; it < 8; it++) {
      this.enforceLength(it % 2 === 0, pinIdx);
      this.enforceBendLimit(0.52);
      this.resolveWorldAndCypress(isArboreal, it === 7);
      this.resolveSelfCollision(it === 7);
    }
    this.enforceLength(true, pinIdx);
    this.enforceLength(false, pinIdx);
    // fast phases (strike lunge, hunt wrap / loop sorting) need extra length passes to stay inextensible
    const fastPhase = this.strikeTimer > 0 || huntStage === 'wrap' || huntStage === 'stalk' || (huntStage === 'squeeze' && this.coilSlip);
    if (fastPhase) {
      for (let k = 0; k < this.fastPasses; k++) { this.enforceLength(true, pinIdx); this.enforceLength(false, pinIdx); }
    }
    const { barkPen: maxBarkPen, preyPen: maxPreyPen, limbPen: maxLimbPen } = this.resolveWorldAndCypress(isArboreal, true);
    const maxSelfPen = this.resolveSelfCollision(true);
    this.enforceLength(true, pinIdx);
    this.enforceLength(false, pinIdx);
    if (fastPhase) {
      for (let k = 0; k < (huntStage ? 3 : 1); k++) { this.enforceLength(true, pinIdx); this.enforceLength(false, pinIdx); }
    }

    // 3b. Hunt cinch: while loops are still sorting, a last pull toward the helix AFTER the projection (the drive alone
    // reached an equilibrium against the pinned length solve: loops locked 0.4-1.3 m off their spots, a heap)
    if (this.scenario === 'ambush_hunt' && this.coilSlip && huntStage === 'squeeze') {
      for (let i = this.coilI0; i <= this.coilI1; i++) {
        this.sampleConstrictWorld(this.arcM[i], _e);
        this.moveAroundCroc(i, _e, clamp(this.cinchK * dt, 0, 0.2));
      }
      for (let k = 0; k < 2; k++) { this.enforceLength(true, pinIdx); this.enforceLength(false, pinIdx); }
    }

    // 3c. Hunt bite: the head is re-seated on the bite after the solve (self-collision with passing loops nudged it up
    // to 0.24 m off, a visible head jitter), the body follows from it
    if (this.scenario === 'ambush_hunt' && t >= this.huntStrikeT + 0.35) {
      this.sampleConstrictWorld(0, _e);
      this.pos[0].lerp(_e, t >= this.huntStrikeT + 0.6 ? 1 : 0.5);
      // ...and the neck is seated behind it along the bite path (the first segments were knocked round the pinned head
      // by passing loops / the hull at up to ~3,300 deg/s, swinging the body tube out from behind the skull: the head
      // looked torn off the body). Ramped in over the end of the strike so the lunge line hands over smoothly.
      const k = smoothstep(0.35, 1.1, t - this.huntStrikeT);
      for (let i = 1; i <= 3; i++) {
        this.sampleConstrictWorld(this.arcM[i], _e);
        this.pos[i].lerp(_e, k * [0, 1, 0.7, 0.35][i]);
      }
      // the seat moves joints: re-solve the whole chain from the bite so it stays inextensible
      for (let it = 0; it < 4; it++) { this.enforceLength(true, 0); this.enforceLength(false, 0); }
    }

    // 4. Exact physics invariant metrics
    let maxSegRatio = 1, wetSum = 0, contacts = 0;
    for (let i = 0; i < N; i++) {
      wetSum += this.wet[i];
      if (this.contact[i] > 0.25) contacts++;
      if (i > 0) {
        const r = this.pos[i].distanceTo(this.pos[i - 1]) / this.segLen[i - 1];
        if (r > maxSegRatio) maxSegRatio = r;
      }
    }
    const instFwd = this.pos[0].distanceTo(this.prev[0]) / dt;
    this.headSpeedSmooth = this.headSpeedSmooth * 0.92 + instFwd * 0.08;
    const isConstrict = this.scenario === 'prey_constriction' || (this.scenario === 'ambush_hunt' && t >= this.huntStrikeT + 1.6);
    this.metrics = {
      scenario: this.scenario,
      huntStage,
      maxSegRatio: +maxSegRatio.toFixed(4),
      maxSelfPen: +maxSelfPen.toFixed(4),
      maxBarkPen: +maxBarkPen.toFixed(4),
      maxPreyPen: +maxPreyPen.toFixed(4),
      maxLimbPen: +maxLimbPen.toFixed(4),
      chinClearance: +this.lastChinClearance.toFixed(4),
      crocHeadPen: +(this.prey?.body && (isConstrict || this.scenario === 'ambush_hunt') ? this.prey.body.headPen : 0).toFixed(4),
      wetMean: +(wetSum / N).toFixed(2),
      contactCount: contacts,
      fwdSpeed: +this.headSpeedSmooth.toFixed(2),
      jawOpen: +this.currentJawOpen().toFixed(2),
      squeeze: +(isConstrict && this.prey ? this.prey.squeezeLevel : 0).toFixed(2),
      headPos: [+this.pos[0].x.toFixed(2), +this.pos[0].y.toFixed(2), +this.pos[0].z.toFixed(2)],
    };
  }

  /** Compute 3-phase ballistic boid ambush envelope: negative = silent coil-cock pullback, positive = explosive snap lunge! */
  private strikeLungeCurve(): number {
    if (this.strikeTimer <= 0) return 0;
    const el = 1.85 - this.strikeTimer; // elapsed 0 .. 1.85 s
    if (el < 0.42) {
      // Phase 1: Slow taut S-coil compression pulling head back (-0.30) to store elastic energy!
      return -0.32 * smoothstep(0.0, 0.42, el);
    }
    if (el < 0.58) {
      // Phase 2: Explosive ~160 ms ballistic extension (-0.32 -> +1.05)!
      return -0.32 + 1.37 * smoothstep(0.42, 0.58, el);
    }
    // Phase 3: Heavy inertial recoil & controlled serpentine pull-back (+1.05 -> 0)
    const r = smoothstep(0.58, 1.85, el);
    return (1.05 - r * 1.05) + Math.sin(r * Math.PI * 2.0) * 0.06 * (1 - r);
  }

  /** B1 Hero Pose: tight gravity-draped bough coils + prehensile tail anchor + 3-phase ballistic ambush strike! */
  private driveBoughCoil(dt: number, t: number) {
    const target = _e;
    const neckJoint = 14;
    const neckArc = this.arcM[neckJoint];
    const creep = Math.sin(t * 0.26) * 0.20;

    for (let i = neckJoint; i < N; i++) {
      const a = Math.max(0, this.arcM[i] - neckArc + creep);
      this.sampleArcCurve(this.boughCoilCurve, this.boughCoilArc, a, target);
      const gripK = i > 42 ? 26.0 : 20.0;
      this.pos[i].lerp(target, clamp(gripK * dt, 0, 0.36));
      if (i > 40) this.anchor[i] = 1.0;
    }

    if (this.strikeTimer > 0) this.strikeTimer = Math.max(0, this.strikeTimer - dt);
    const lunge = this.strikeLungeCurve();
    if (lunge > 0.65 && !this.strikeSplashDone && this.pos[0].y < 1.15) {
      this.strikeSplashDone = true;
      this.splashes.burst(this.pos[0].x, Math.max(0.05, this.pos[0].y - 0.18), this.pos[0].z, 22, 2.7, false);
    }

    const exitNow = this.pos[neckJoint];
    const isSnapping = lunge > 0.1;
    for (let i = neckJoint - 1; i >= 0; i--) {
      const u = (neckJoint - i) / neckJoint; // 0 at bough exit -> 1 at skull
      this.sampleArcCurve(this.boughNeckCurve, this.boughNeckArc, neckArc - this.arcM[i], target);
      target.add(exitNow);
      // Silent predatory sway + 3-phase coil-cock pullback / explosive forward snap!
      const swayK = 1.0 - clamp(Math.abs(lunge) * 0.9, 0, 0.9);
      target.x += Math.sin(t * 0.85 - u * 1.4) * 0.12 * u * swayK + lunge * 0.56 * u;
      target.y += (lunge < 0 ? -lunge * 0.16 : -lunge * 0.50) * u;
      target.z += Math.cos(t * 0.68 - u * 1.1) * 0.10 * u * swayK + lunge * 0.30 * u;
      const gain = isSnapping ? 16.0 : (lunge < 0 ? 11.0 : 8.0);
      this.pos[i].lerp(target, clamp(gain * dt, 0, 0.34));
    }
  }

  /** Autonomous Alternating Concertina Trunk Climb -> Bough Wrap! */
  private driveTreeClimb(dt: number, t: number) {
    const maxCurve = this.climbCurveArc[this.climbCurveArc.length - 1];
    // Genuine concertina gait cycle: posterior locks -> anterior lunges upward -> anterior locks -> posterior pulls up!
    const phase = t * 2.2;
    const reachWave = 0.5 + 0.5 * Math.sin(phase);
    const speed = 0.32 + 0.92 * reachWave * reachWave;
    if (this.climbHeadProgress < maxCurve - 0.35) {
      this.climbHeadProgress = Math.min(maxCurve - 0.35, this.climbHeadProgress + speed * dt);
    } else {
      this.climbHeadProgress = maxCurve - 0.35 + Math.sin(t * 0.45) * 0.18;
    }

    const target = _e;
    for (let i = 0; i < N; i++) {
      // Traveling longitudinal concertina bunching/extension offset along the climb spline!
      const wave = Math.sin(phase - i * 0.24);
      const isAnchoring = wave > 0.20;
      this.anchor[i] = isAnchoring ? 1.0 : 0.0;
      // No arc shift along the path: per-joint arc offsets asked segments to stretch ~19% (seen as 1.2x stretch).
      // The gait reads from the pulsed head speed plus grip (anchor) / release travelling down the body.
      const a = Math.max(0, this.climbHeadProgress - this.arcM[i]);
      this.sampleClimbCurve(a, target);
      // One follow gain for every joint: different gains for gripping vs released joints made them lag by
      // different amounts, and every grip/release boundary became a stretch. Grip only changes friction/weight.
      this.pos[i].lerp(target, clamp(22.0 * dt, 0, 0.3));
    }
  }

  /** Refresh skull orientation, kinetic jaw clearance guard & morph targets immediately (e.g. while paused). */
  refreshHead() {
    this.updateHeadRig(0);
    this.rebuildSkinMesh();
    this.metrics.chinClearance = +this.lastChinClearance.toFixed(4);
    this.metrics.jawOpen = +this.currentJawOpen().toFixed(2);
  }

  /** D1 River Swim & Mossy Boulder Haul-Out (exact D1.jpg hero composition facing 3/4 toward camera!). */
  private driveRiverEmergence(dt: number, t: number, riverYAt: (x: number, z: number) => number) {
    // Every joint follows the D1 path by its own arc length, so the body can never be squeezed shorter
    // than it is. Life comes from a slow station-holding creep along the path, a gentle head sway and a
    // small backward-travelling swim wave (grows toward the tail) on the submerged body.
    const target = _e;
    const creep = Math.sin(t * 0.31) * 0.10;
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, this.arcM[i] + creep * smoothstep(0, 4, i));
      this.sampleArcCurve(this.d1Curve, this.d1Arc, a, target);
      if (i < 6) {
        const w = 1 - i / 6;
        target.x += Math.sin(t * 0.55) * 0.10 * w;
        target.y += Math.sin(t * 0.85) * 0.04 * w;
        target.z += Math.cos(t * 0.48) * 0.08 * w;
      }
      const wy = riverYAt(target.x, target.z);
      if (target.y < wy + 0.05 && i >= 12) {
        // Horizontal normal to the path for the lateral swim wave
        this.sampleArcCurve(this.d1Curve, this.d1Arc, a + 0.12, _d);
        _d.sub(target); _d.y = 0;
        const l = _d.length();
        if (l > 1e-4) {
          const u = (i - 12) / (N - 13);
          const amp = (0.03 + 0.09 * u) * smoothstep(12, 18, i);
          const wave = Math.sin(t * 1.7 - this.arcM[i] * 1.6) * amp;
          target.x += (-_d.z / l) * wave;
          target.z += (_d.x / l) * wave;
        }
        // Submerged body rides with the surface ripple instead of a fixed height
        target.y += wy;
      }
      this.pos[i].lerp(target, clamp((i < 15 ? 6.0 : 4.0) * dt, 0, 0.2));
    }
  }

  /**
   * Continuous End-to-End Ambush Hunt (M5 Whip-Wrap + Coupled Prey Recoil!):
   *   1. Stalk (0–3.2s): Croc hauls onto E1 mud clearing; Titanoboa creeps forward locking head onto nape.
   *   2. Ballistic Strike & Latch (3.2–4.6s): Explosive bite onto croc shoulders knocks croc sideways in mud + spray!
   *   3. Sequential Helical Whip-Wrap (4.6–8.6s): Coils whip sequentially neck->tail over the rolling croc!
   *   4. Reactive Peristaltic Squeeze (8.6s+): Coupled tight constriction rocking dynamically with croc struggles!
   */
  private driveAmbushHunt(dt: number, t: number, wake: WaterWake): HuntStage {
    if (!this.prey || !this.prey.body) return 'stalk';
    const target = _e;
    const croc = this.prey;
    const body = croc.body!;

    if (t < this.huntStrikeT) {
      // Stage 1 — STALK: croc high-walks to the clearing; the snake holds still in the shallows, head tracking.
      croc.update(dt);
      _a.copy(body.ringP[0]);                                   // croc occiput
      _b.copy(body.ringF[0]);
      const snout = _c.copy(_a).addScaledVector(_b, 0.95);
      for (let i = 0; i < N; i++) {
        target.copy(this.ambushReadyPos[i]);
        if (i < 8) {
          // slow head/neck orientation toward the croc's snout, staying low at the surface
          const w = (1 - i / 8) ** 2;
          _d.subVectors(snout, this.ambushReadyPos[0]); _d.y = 0;
          const dl = _d.length();
          if (dl > 1e-3) target.addScaledVector(_d, (Math.min(0.35, dl * 0.15) * w) / dl);
          target.y += Math.sin(t * 0.8) * 0.01 * w;
        }
        this.pos[i].lerp(target, clamp(6 * dt, 0, 0.2));
      }
      // Strike when the croc's snout is in range (or it has stopped on the clearing)
      const range = snout.distanceTo(this.pos[0]);
      const stopped = body.goal ? Math.hypot(body.goal.x - _a.x, body.goal.z - _a.z) < 0.35 && body.speed < 0.15 : false;
      if (range < 1.55 || stopped || t > 14) this.huntStrikeT = t;
      return 'stalk';
    }
    const ts = t - this.huntStrikeT;                             // time since the strike

    if (ts < 1.4) {
      // Stage 2 — BALLISTIC STRIKE & BITE LATCH: croc seized, thrashes and is heaved onto the first coils
      if (!this.huntSplashDone) {
        this.huntSplashDone = true;
        this.strikeTimer = 1.42;
        croc.constricted = true;
        croc.struggleTimer = 1.9;
        croc.nextStruggleT = croc.time + 3.2;
        croc.applyRecoil(0.18, 0.1, -0.25, 0.22);
        const hp = this.pos[0];
        this.splashes.burst(hp.x, Math.max(0.05, hp.y), hp.z, 36, 3.2, false);
        this.splashes.burst(hp.x, Math.max(0.05, hp.y), hp.z, 24, 2.4, true);
        wake.stamp(hp.x, hp.z, 1.6, 0.9);
      }
      body.coilLift = 0.3 * smoothstep(0.3, 1.4, ts);
      croc.update(dt);
      if (this.strikeFrom.length !== N) {
        this.strikeFrom = this.pos.map((q) => q.clone());
        // Strike path: bite point on the croc's neck -> back to where the head was -> the ambush S. Each joint
        // slides forward along it by the lunge distance (the held S extends), instead of being dragged into a rod.
        this.sampleConstrictWorld(0, _c);
        const pts = [_c.clone()];
        const head0 = this.strikeFrom[0];
        const lunge = _c.distanceTo(head0);
        const nB = Math.max(2, Math.ceil(lunge / 0.1));
        for (let k = 1; k <= nB; k++) {
          const q = _c.clone().lerp(head0, k / nB);
          q.y += Math.sin((k / nB) * Math.PI) * 0.15; // lunge arcs up out of the water
          pts.push(q);
        }
        for (let i = 1; i < N; i++) pts.push(this.strikeFrom[i].clone());
        extendArcPath(pts, TOTAL_LEN + lunge + 0.5);
        const arcs = [0];
        for (let k = 1; k < pts.length; k++) arcs.push(arcs[k - 1] + pts[k].distanceTo(pts[k - 1]));
        this.strikePath = { pts, arcs, lunge };
      }
      const sp = this.strikePath!;
      // the bite point rides on the recoiling croc: the path's head end follows it live (a frozen path left the head
      // ~0.25 m off the bite at the end of the strike, and the wrap then snapped it there in one frame)
      this.sampleConstrictWorld(0, _f);
      _f.sub(sp.pts[0]);
      for (let i = 0; i < N; i++) {
        // fast ballistic advance (~160 ms snap), body following along the same path
        const adv = sp.lunge * smoothstep(0.0, 0.35, ts);
        const pa = this.arcM[i] + sp.lunge - adv;
        this.sampleArcCurve(sp.pts, sp.arcs, pa, target);
        target.addScaledVector(_f, clamp(1 - pa / Math.max(0.3, sp.lunge), 0, 1));
        this.pos[i].lerp(target, clamp(30.0 * dt, 0, 0.5));
      }
      return 'strike';
    }

    if (ts < this.wrapEnd) {
      // Stage 3 — SEQUENTIAL HELICAL WHIP-WRAP over the struggling croc
      croc.update(dt);
      body.coilLift = 0.3 + 0.14 * Math.sin(Math.PI * smoothstep(1.4, 9.0, ts)); // heaved up while loops pass under
      const uWrap = smoothstep(1.4, this.wrapEnd, ts);
      // Deliver periodic coil-cinch recoil impulses to the crocodile as each loop locks on!
      const loopMilestone = Math.floor(uWrap * 3.0);
      if (loopMilestone > this.huntWrapRecoil) {
        this.huntWrapRecoil = loopMilestone;
        this.prey.triggerStruggle();
        this.prey.applyRecoil((loopMilestone % 2 === 0 ? 1 : -1) * 0.05, 0.03, 0.12, (loopMilestone % 2 === 0 ? -0.06 : 0.06));
        const tailP = this.prey.capsules[4].b;
        this.splashes.burst(tailP.x, Math.max(0.06, tailP.y), tailP.z, 20, 2.4, true);
      }
      // Body feeds forward into the coils: the coil front advances (feed), joints behind it slide forward along
      // their own strike path toward the croc, and each joint blends onto its coil spot only as it reaches the
      // front (a straight interpolation hoisted the trailing body into a hovering bar).
      const sp = this.strikePath!;
      const feed = uWrap * (TOTAL_LEN + 0.6);
      const loosen = 1 - smoothstep(0.55, 1.0, uWrap);              // loops thrown wide, cinched in the last part
      this.coilSlip = uWrap > 0.55;
      _m4.copy(croc.root.matrixWorld).invert();
      for (let i = 0; i < N; i++) {
        const a = this.arcM[i];
        this.sampleConstrictWorld(a, _c, loosen);                    // coil spot (loose -> tight)
        // trailing spot: the joint's own place on the strike path, sliding forward as the body feeds in (continuous with
        // the end of the strike; a 1.2 m clamp here yanked the head off the bite and stacked the neck on one point)
        this.sampleArcCurve(sp.pts, sp.arcs, Math.max(0, a - feed * 0.8), _d);
        // the head holds the bite (its coil spot) through the whole wrap; the neck and body blend off the strike line
        const w = i === 0 ? 0 : smoothstep(feed - 1.4, feed + 0.1, a);   // 0 = coiled, 1 = still trailing
        if (w <= 0.001) target.copy(_c);
        else if (w >= 0.999) target.copy(_d);
        else {
          // Blend in cylindrical coordinates about the croc's body axis (angle from the dorsal midline, radius,
          // position along the body): the loop sweeps over the back and around, never through the croc.
          _c.applyMatrix4(_m4); _d.applyMatrix4(_m4);
          const th1 = Math.atan2(_c.x, _c.y), th0 = Math.atan2(_d.x, _d.y);
          // Angle still to travel, kept CONTINUOUS. Wrapping each joint to the shortest way
          // independently flipped neighbours at +-pi: one loop went over the back while its spot was under the belly,
          // and the croc hull then locked it there (hunt coils 0.39 m mean / 1.24 m max off their helix).
          let dth = th0 - th1;
          // continuity IN TIME per joint; a joint entering the blend seeds from the neighbour that entered before it
          const ref = Number.isFinite(this.wrapD[i]) ? this.wrapD[i] : (i > 0 && Number.isFinite(this.wrapD[i - 1]) ? this.wrapD[i - 1] : 0);
          while (dth - ref > Math.PI) dth -= Math.PI * 2;
          while (dth - ref < -Math.PI) dth += Math.PI * 2;
          this.wrapD[i] = dth;
          const th = th1 + dth * w;
          const r1 = Math.hypot(_c.x, _c.y), r0 = Math.hypot(_d.x, _d.y);
          const z = _c.z + (_d.z - _c.z) * w;
          const sAt = clamp(CROC_ROOT - z, 0, 3.9);
          const rClear = crocW(sAt) + 0.3;
          const rr = Math.max(r1 + (r0 - r1) * w, rClear) + Math.sin(w * Math.PI) * 0.12;
          target.set(Math.sin(th) * rr, Math.cos(th) * rr, z).applyMatrix4(croc.root.matrixWorld);
        }
        // travel around the croc's axis (a straight lerp cut through the hull and landed loops on the wrong side)
        if (w < 0.999) this.moveAroundCroc(i, target, clamp((w < 0.05 ? this.coiledK : 16.0) * dt, 0, 0.6));
        else this.pos[i].lerp(target, clamp(16.0 * dt, 0, 0.36));
      }
      return 'wrap';
    }

    // Stage 4 — COUPLED REACTIVE PERISTALTIC SQUEEZE
    // Coil turns may slide past each other until the loops have actually sorted onto their helix (a fixed 8.6 s cut-off
    // locked crossed loops into a heap: 0.39 m mean / 1.24 m max off target, forever). Hysteresis: once sorted, stays off.
    if (this.coilSlip || ts < 8.6) {
      let err = 0;
      for (let i = this.coilI0; i <= this.coilI1; i++) { this.sampleConstrictWorld(this.arcM[i], _f); err = Math.max(err, _f.distanceTo(this.pos[i])); }
      this.coilSlip = ts < 8.6 || (err > 0.12 && ts < 20);
    }
    if (!this.huntSqueezeTrig) {
      this.huntSqueezeTrig = true;
      this.prey.triggerStruggle();
    }
    this.prey.update(dt);
    if (this.prey.struggleIntensity > 0.55 && this.prevStruggle <= 0.55) {
      const tailP = this.prey.capsules[4].b;
      this.splashes.burst(tailP.x, Math.max(0.06, tailP.y), tailP.z, 24, 2.5, true);
    }
    this.prevStruggle = this.prey.struggleIntensity;
    this.drivePreyConstriction(dt, t);
    return 'squeeze';
  }

  /** Move joint i toward a world target by `k`, travelling around the croc's body axis (never through it). */
  private moveAroundCroc(i: number, target: Vector3, k: number) {
    const p = this.pos[i];
    if (!this.prey || p.distanceToSquared(target) < 0.09) { p.lerp(target, k); return; }
    _m4.copy(this.prey.root.matrixWorld).invert();
    _f.copy(p).applyMatrix4(_m4);
    _b.copy(target).applyMatrix4(_m4);
    const th0 = Math.atan2(_f.x, _f.y), th1 = Math.atan2(_b.x, _b.y);
    let dth = th1 - th0;
    while (dth > Math.PI) dth -= Math.PI * 2;
    while (dth < -Math.PI) dth += Math.PI * 2;
    const th = th0 + dth * k;
    const r0 = Math.hypot(_f.x, _f.y), r1 = Math.hypot(_b.x, _b.y);
    const z = _f.z + (_b.z - _f.z) * k;
    const rClear = crocW(clamp(CROC_ROOT - z, 0, 3.9)) + 0.28;
    const rr = Math.max(r0 + (r1 - r0) * k, Math.min(rClear, Math.max(r0, r1)));
    p.set(Math.sin(th) * rr, Math.cos(th) * rr, z).applyMatrix4(this.prey.root.matrixWorld);
  }

  /** E1 Coupled Multi-Loop Peristaltic Constriction (rotates & rocks dynamically with struggling dyrosaurid!). */
  private drivePreyConstriction(dt: number, t: number) {
    if (!this.prey || this.constrictLocal.length === 0) return;
    const target = _e;
    const center = this.prey.torsoCenter;
    const axis = this.prey.torsoAxis;
    const sq = this.prey.squeezeLevel;
    const st = this.prey.struggleIntensity;

    for (let i = 0; i < N; i++) {
      this.sampleConstrictWorld(this.arcM[i], target);
      if (i >= this.coilI0 && i <= this.coilI1) {
        const wave = 0.5 + 0.5 * Math.sin(t * 3.8 - i * 0.32);
        // gentle squeeze pulse only: the coil path already hugs the croc hull (bigger pulls drove coils into it)
        const pullIn = (0.003 + sq * 0.008) * (0.45 + 0.55 * wave);
        _a.subVectors(target, center);
        _a.addScaledVector(axis, -_a.dot(axis));
        const rLen = _a.length();
        if (rLen > 0.1) target.addScaledVector(_a, -pullIn / rLen);
        this.anchor[i] = sq > 0.58 ? 1.0 : 0.45;
      } else if (i < this.coilI0) {
        target.y += Math.sin(t * 2.2) * 0.012 + st * 0.018;
      }
      // loops still sorting after the hunt wrap: a hard pull (gentle 13-20/s locked crossed loops in place)
      const kSort = this.coilSlip && i >= this.coilI0 && i <= this.coilI1 ? this.coiledK : 13.0 + sq * 7.0;
      this.moveAroundCroc(i, target, clamp(kSort * dt, 0, 0.6));
    }
  }

  /**
   * True Muscle-Torque Anisotropic-Friction Ground Slithering (root_slalom):
   * Applies internal muscular curvature bends across adjacent joint triplets (p[i-1], p[i], p[i+1])
   * so pushing laterally against anisotropic scale friction (MU_PERP=0.93 vs MU_PAR=0.07) genuinely drives
   * forward slither locomotion and threads trailing coils smoothly along the carved mud track!
   */
  private driveRootSlalom(dt: number, _t: number, riverYAt: (x: number, z: number) => number) {
    const sl = this.slither;
    sl.update(dt, riverYAt, this.rad[0]);
    this.lurePos.copy(sl.lure);
    const target = _e;
    for (let i = 0; i < N; i++) {
      const p = this.pos[i];
      const sw = sl.swimAt(p.x, p.z, riverYAt(p.x, p.z));
      this.swimBlend[i] += (sw - this.swimBlend[i]) * Math.min(1, dt * 3);
      const u = this.arcM[i] / TOTAL_LEN;
      sl.jointTarget(i, this.arcM[i], this.rad[i], u, this.swimBlend[i], riverYAt, target);
      // Land: the trail is the path (scale friction holds the body on it); water: softer, buoyant follow
      const k = i === 0 ? 20 : 15 - 6 * this.swimBlend[i];
      p.lerp(target, clamp(k * dt, 0, 0.3));
    }
  }

  private driveMacroAnatomy(dt: number, t: number) {
    const target = _e;
    if (this.strikeTimer > 0) this.strikeTimer = Math.max(0, this.strikeTimer - dt);
    const lunge = this.strikeLungeCurve();
    const gape = this.currentJawOpen();
    const gapeK = clamp(gape / 0.78, 0, 1);
    const strikeLift = Math.max(0, lunge) * 0.16;
    // Authentic boid threat-gape elevation: lift head & anterior neck smoothly off the mossy bough
    // so the articulating lower mandible clears the bark cleanly with zero tree clipping!
    const threatLift = gapeK * 0.30;

    for (let i = 0; i < N; i++) {
      this.sampleArcCurve(this.macroCurve, this.macroArc, this.arcM[i], target);
      if (i < 9) {
        const liftW = 1.0 - smoothstep(0.0, 8.5, i);
        target.y += (threatLift + strikeLift) * liftW;
        // Slight backward S-coil retraction along bough axis keeps spine length invariant while lifting
        target.x -= threatLift * 0.24 * liftW;
        if (i === 0) target.z += Math.sin(t * 0.65) * 0.014;
      }
      this.pos[i].lerp(target, clamp(18.0 * dt, 0, 0.38));
    }
  }

  private enforceLength(forwardFirst: boolean, pinIdx: number) {
    const solvePair = (a: number, b: number) => {
      const pa = this.pos[a], pb = this.pos[b];
      const dx = pb.x - pa.x, dy = pb.y - pa.y, dz = pb.z - pa.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-6) return;
      const rest = this.segLen[Math.min(a, b)];
      const err = (d - rest) / d;
      let wa = a === pinIdx ? 0.15 : (this.anchor[a] > 0.5 ? 0.25 : 0.5);
      let wb = b === pinIdx ? 0.15 : (this.anchor[b] > 0.5 ? 0.25 : 0.5);
      const ws = wa + wb;
      wa /= ws; wb /= ws;
      pa.x += dx * err * wa; pa.y += dy * err * wa; pa.z += dz * err * wa;
      pb.x -= dx * err * wb; pb.y -= dy * err * wb; pb.z -= dz * err * wb;
    };
    if (forwardFirst) {
      for (let i = 0; i < N - 1; i++) solvePair(i, i + 1);
      for (let i = N - 2; i >= 0; i--) solvePair(i, i + 1);
    } else {
      for (let i = N - 2; i >= 0; i--) solvePair(i, i + 1);
      for (let i = 0; i < N - 1; i++) solvePair(i, i + 1);
    }
  }

  private enforceBendLimit(maxAngleRad: number) {
    const minCos = Math.cos(maxAngleRad);
    for (let i = 1; i < N - 1; i++) {
      const p0 = this.pos[i - 1], p1 = this.pos[i], p2 = this.pos[i + 1];
      _a.subVectors(p1, p0);
      _b.subVectors(p2, p1);
      const l1 = _a.length(), l2 = _b.length();
      if (l1 < 1e-5 || l2 < 1e-5) continue;
      _a.divideScalar(l1);
      _b.divideScalar(l2);
      const cosA = _a.dot(_b);
      if (cosA < minCos) {
        const relax = (minCos - cosA) * 0.18;
        const mx = (p0.x + p2.x) * 0.5, my = (p0.y + p2.y) * 0.5, mz = (p0.z + p2.z) * 0.5;
        p1.x += (mx - p1.x) * relax;
        p1.y += (my - p1.y) * relax;
        p1.z += (mz - p1.z) * relax;
      }
    }
  }

  /** Outward unit normal of a collider triangle (BVH face index). */
  private bvhFaceNormal(face: number, out: Vector3): Vector3 {
    const g = this.gorge.bvh.geometry;
    const idx = g.index!, pos = g.getAttribute('position');
    const a = idx.getX(face * 3), b = idx.getX(face * 3 + 1), c = idx.getX(face * 3 + 2);
    const ax = pos.getX(a), ay = pos.getY(a), az = pos.getZ(a);
    const e1x = pos.getX(b) - ax, e1y = pos.getY(b) - ay, e1z = pos.getZ(b) - az;
    const e2x = pos.getX(c) - ax, e2y = pos.getY(c) - ay, e2z = pos.getZ(c) - az;
    out.set(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
    const l = out.length();
    return l > 1e-12 ? out.divideScalar(l) : out.set(0, 1, 0);
  }

  private recordSquish(i: number, nx: number, ny: number, nz: number, amt: number) {
    if (amt > this.squishAmt[i]) {
      this.squishAmt[i] = Math.min(1.0, amt);
      this.squishDir[i].set(nx, ny, nz);
    }
  }

  private resolveWorldAndCypress(isArboreal: boolean, recordSquishPass = false): { barkPen: number; preyPen: number; limbPen: number } {
    let maxBarkPen = 0;
    let maxPreyPen = 0;
    let maxLimbPen = 0;
    const trunk = this.gorge.cypressPath.trunk;
    const bough = this.gorge.cypressPath.bough;

    const pushChain = (nodes: SpineNode[], p: Vector3, r: number, i: number, barkExtra: number) => {
      let bestDist = 1e9;
      let bestR = 0;
      const closest = _a;
      for (let k = 0; k < nodes.length - 1; k++) {
        const t = closestPointOnSegment(p, nodes[k].p, nodes[k + 1].p, _b);
        const d = p.distanceTo(_b);
        const rb = nodes[k].r + (nodes[k + 1].r - nodes[k].r) * t + barkExtra;
        const margin = d - (rb + r);
        if (margin < bestDist) {
          bestDist = margin;
          bestR = rb;
          closest.copy(_b);
        }
      }
      if (bestDist < 0) {
        const pen = -bestDist;
        if (pen > maxBarkPen) maxBarkPen = pen;
        _c.subVectors(p, closest);
        const len = _c.length();
        if (len > 1e-5) _c.divideScalar(len); else _c.set(0, 1, 0);
        p.copy(closest).addScaledVector(_c, bestR + r);
        this.contact[i] = 1;
        this.contactN[i].copy(_c);
        if (recordSquishPass) this.recordSquish(i, _c.x, _c.y, _c.z, 0.72);
      } else if (bestDist < 0.065) {
        const cK = 1 - bestDist / 0.065;
        this.contact[i] = Math.max(this.contact[i], cK);
        _c.subVectors(p, closest).normalize();
        this.contactN[i].copy(_c);
        if (recordSquishPass) this.recordSquish(i, _c.x, _c.y, _c.z, cK * 0.55);
      }
    };

    const preyActive = (this.scenario === 'prey_constriction' || (this.scenario === 'ambush_hunt' && this.time >= this.huntStrikeT + 1.0)
      || (this.scenario === 'root_slalom' && this.roamPrey && !!this.prey?.root.visible)) && this.prey !== null;

    for (let i = 0; i < N; i++) {
      this.contact[i] = 0;
      const p = this.pos[i];
      const r = this.rad[i];

      const gy = this.gorge.heightAt(p.x, p.z);
      // while hunt loops are still sorting (coilSlip) they push deeper through the soft mud to pass under the croc's belly
      const mudYield = preyActive && i >= this.coilI0 && i <= this.coilI1 ? (this.coilSlip ? 0.5 : 0.24) : 0.0;
      const floorY = gy + r * 0.84 - mudYield;
      if (p.y < floorY) {
        p.y = floorY;
        this.contact[i] = 1;
        const nx = this.gorge.heightAt(p.x - 0.15, p.z) - this.gorge.heightAt(p.x + 0.15, p.z);
        const nz = this.gorge.heightAt(p.x, p.z - 0.15) - this.gorge.heightAt(p.x, p.z + 0.15);
        this.contactN[i].set(nx, 0.3, nz).normalize();
        if (recordSquishPass) this.recordSquish(i, this.contactN[i].x, this.contactN[i].y, this.contactN[i].z, 0.65);
      }

      pushChain(trunk, p, r, i, 0.030);
      pushChain(bough, p, r, i, 0.026);

      // While hunt loops are still sorting onto their helix (coilSlip), a coil joint below the croc's mid-plane may pass
      // through the lower hull: that is the only way a loop thrown over the back can reach its spot under the belly
      // (the belly-to-mud gap is narrower than the snake), and it happens out of sight between belly and mud.
      let underPass = false;
      if (preyActive && this.prey && this.coilSlip && i >= this.coilI0 && i <= this.coilI1) {
        _d.setFromMatrixColumn(this.prey.root.matrixWorld, 1).normalize();
        underPass = _c.subVectors(p, this.prey.torsoCenter).dot(_d) < -0.04;
      }
      // jaws clamped on the croc's neck: the head is ON the prey, not pushed off it by the hull
      const clamped = this.scenario === 'ambush_hunt' && i <= 1 && this.time >= this.huntStrikeT + 0.35;
      if (preyActive && this.prey && !underPass && !clamped) {
        for (let cIdx = 0; cIdx < this.prey.capsules.length; cIdx++) {
          const cap = this.prey.capsules[cIdx];
          closestPointOnSegment(p, cap.a, cap.b, _b);
          _c.subVectors(p, _b);
          const d = _c.length();
          const minR = cap.r + r * 0.92;
          if (d < minR) {
            const pen = minR - d;
            if (pen > maxPreyPen) maxPreyPen = pen;
            if (d > 1e-5) _c.divideScalar(d); else _c.set(0, 1, 0);
            p.copy(_b).addScaledVector(_c, minR);
            this.contact[i] = 1;
            this.contactN[i].copy(_c);
            if (recordSquishPass) this.recordSquish(i, _c.x, _c.y, _c.z, 0.88);
          } else if (d < minR + 0.08) {
            const cK = 1 - (d - minR) / 0.08;
            this.contact[i] = Math.max(this.contact[i], cK);
            if (d > 1e-5) {
              this.contactN[i].copy(_c).divideScalar(d);
              if (recordSquishPass) this.recordSquish(i, this.contactN[i].x, this.contactN[i].y, this.contactN[i].z, cK * 0.65);
            }
          }
        }
        if (i >= this.coilI0 && i <= this.coilI1) {
          closestPointOnSegment(p, this.prey.capsules[0].a, this.prey.capsules[0].b, _b);
          _c.subVectors(p, _b);
          if (_c.lengthSq() > 1e-5) {
            this.contact[i] = 1;
            this.contactN[i].copy(_c).normalize();
          }
        }
      }

      // Arboreal: trunk/bough are solved analytically against the wrapped path; real-mesh push only near the ground
      // (pushing off buttress fins / root knees higher up fought the climb path -> stretch pops).
      if ((!isArboreal || p.y < gy + r + 0.45) && !(preyActive && i >= this.coilI0 && i <= this.coilI1)) {
        const res = this.gorge.bvh.closestPointToPoint(p, _hit, 0, r + 0.08);
        if (res && res.distance < r * 0.96) {
          // Use the triangle's outward normal to tell outside from inside. Pushing along (p - closest) when the
          // joint is already inside the mesh drove it deeper / flipped it through (1.7x stretch pops on roots).
          const n = this.bvhFaceNormal(res.faceIndex, _f);
          _d.subVectors(p, res.point);
          const signed = _d.dot(n);
          const dist = _d.length();
          let pushDir: Vector3 | null = null, push = 0;
          if (signed < 0) { pushDir = n; push = dist + r * 0.96; }            // inside: out along the face normal
          else if (dist > 1e-5) { pushDir = _d.divideScalar(dist); push = r * 0.96 - dist; }
          else { pushDir = n; push = r * 0.96; }
          if (pushDir.y > -0.35 || p.y > gy + r + 0.25) {
            if (push > 0.06 && signed < 0) push = Math.min(push, 0.06 + (push - 0.06) * 0.5); // soften deep recoveries
            p.addScaledVector(pushDir, push);
            this.contact[i] = 1;
            this.contactN[i].copy(pushDir);
            if (recordSquishPass) this.recordSquish(i, pushDir.x, pushDir.y, pushDir.z, 0.68);
          }
        }
      }
    }

    // Exact segment-vs-capsule collision against ALL 4 crocodile limbs (8 live capsules) -> zero arm/leg clipping!
    if (preyActive && this.prey) {
      const limbs = this.prey.limbCapsules;
      for (let i = 0; i < N - 1; i++) {
        const a0 = this.pos[i], a1 = this.pos[i + 1];
        const rS = (this.rad[i] + this.rad[i + 1]) * 0.5;
        for (let lIdx = 0; lIdx < limbs.length; lIdx++) {
          const cap = limbs[lIdx];
          const minR = cap.r + rS + 0.012;
          const res = closestSegSeg(a0, a1, cap.a, cap.b, _a, _b);
          if (res.distSq < minR * minR) {
            const d = Math.sqrt(res.distSq);
            const pen = minR - d;
            if (pen > maxLimbPen) maxLimbPen = pen;
            if (pen > maxPreyPen) maxPreyPen = pen;
            if (d > 1e-5) _c.subVectors(_a, _b).divideScalar(d); else _c.set(0, 1, 0);
            const w0 = 1 - res.s, w1 = res.s;
            const normW = Math.max(0.25, w0 * w0 + w1 * w1);
            const step = pen / normW;
            a0.addScaledVector(_c, step * w0);
            a1.addScaledVector(_c, step * w1);
            if (recordSquishPass) {
              this.recordSquish(i, _c.x, _c.y, _c.z, 0.72 * w0);
              this.recordSquish(i + 1, _c.x, _c.y, _c.z, 0.72 * w1);
            }
          }
        }
      }
    }

    return { barkPen: maxBarkPen, preyPen: maxPreyPen, limbPen: maxLimbPen };
  }

  private resolveSelfCollision(recordSquishPass = false): number {
    let maxPen = 0;
    const pA = _a, pB = _b;
    for (let i = 0; i < N - 1; i++) {
      const a0 = this.pos[i], a1 = this.pos[i + 1];
      const rA = (this.rad[i] + this.rad[i + 1]) * 0.5;
      for (let j = i + 3; j < N - 1; j++) {
        const rB = (this.rad[j] + this.rad[j + 1]) * 0.5;
        const arcGap = this.arcM[j] - this.arcM[i + 1];
        if (arcGap < (rA + rB) * 1.28) continue;
        // while the hunt's loops cinch, coil turns may slide past each other into order (see driveAmbushHunt)
        if (this.coilSlip && i >= this.coilI0 && j <= this.coilI1) continue;

        const b0 = this.pos[j], b1 = this.pos[j + 1];
        const minSep = (rA + rB) * 0.94 + 0.008;

        const mx = (a0.x + a1.x - b0.x - b1.x) * 0.5;
        const my = (a0.y + a1.y - b0.y - b1.y) * 0.5;
        const mz = (a0.z + a1.z - b0.z - b1.z) * 0.5;
        const bound = minSep + (this.segLen[i] + this.segLen[j]) * 0.55;
        if (mx * mx + my * my + mz * mz > bound * bound) continue;

        const res = closestSegSeg(a0, a1, b0, b1, pA, pB);
        if (res.distSq < (minSep + 0.05) * (minSep + 0.05)) {
          const dist = Math.sqrt(Math.max(1e-10, res.distSq));
          let nx = 0, ny = 1, nz = 0;
          if (dist > 1e-5) {
            nx = (pA.x - pB.x) / dist;
            ny = (pA.y - pB.y) / dist;
            nz = (pA.z - pB.z) / dist;
          }
          if (recordSquishPass) {
            const prox = clamp(1 - (dist - minSep) / 0.05, 0, 1);
            if (prox > 0.1) {
              this.recordSquish(i, nx, ny, nz, prox * 0.82);
              this.recordSquish(i + 1, nx, ny, nz, prox * 0.82);
              this.recordSquish(j, -nx, -ny, -nz, prox * 0.82);
              this.recordSquish(j + 1, -nx, -ny, -nz, prox * 0.82);
            }
          }
          if (dist < minSep) {
            const pen = minSep - dist;
            if (pen > maxPen) maxPen = pen;
            const push = pen * 0.52;
            const wa0 = 1 - res.s, wa1 = res.s;
            const wb0 = 1 - res.t, wb1 = res.t;
            a0.x += nx * push * wa0; a0.y += ny * push * wa0; a0.z += nz * push * wa0;
            a1.x += nx * push * wa1; a1.y += ny * push * wa1; a1.z += nz * push * wa1;
            b0.x -= nx * push * wb0; b0.y -= ny * push * wb0; b0.z -= nz * push * wb0;
            b1.x -= nx * push * wb1; b1.y -= ny * push * wb1; b1.z -= nz * push * wb1;
          }
        }
      }
    }
    return maxPen;
  }

  /** Stabilized Parallel-Transport Bishop Frame + Gaussian twist-diffusion filter (eliminates bough-exit neck kinks!). */
  private updateFrames(blend: number) {
    for (let i = 0; i < N; i++) {
      if (i === 0) _a.subVectors(this.pos[0], this.pos[1]);
      else if (i === N - 1) _a.subVectors(this.pos[N - 2], this.pos[N - 1]);
      else _a.subVectors(this.pos[i - 1], this.pos[i + 1]);
      if (_a.lengthSq() < 1e-8) _a.set(0, 0, 1);
      this.fwd[i].copy(_a).normalize();

      if (this.contact[i] > 0.25) _b.copy(this.contactN[i]);
      else _b.set(0, 1, 0);

      if (i > 0) {
        _q.setFromUnitVectors(this.fwd[i - 1], this.fwd[i]);
        _c.copy(this.up[i - 1]).applyQuaternion(_q);
        _b.lerp(_c, this.contact[i] > 0.25 ? 0.45 : 0.72);
      }
      _b.addScaledVector(this.fwd[i], -_b.dot(this.fwd[i]));
      if (_b.lengthSq() < 1e-6) _b.set(0, 1, 0).addScaledVector(this.fwd[i], -this.fwd[i].y);
      _b.normalize();

      this.up[i].lerp(_b, blend).normalize();
      this.up[i].addScaledVector(this.fwd[i], -this.up[i].dot(this.fwd[i])).normalize();
    }

    // 3-pass Gaussian twist diffusion along spine -> silky smooth ventral-to-air roll transitions (fixes B1 neck pinch!)
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < N - 1; i++) {
        _a.copy(this.up[i - 1]).add(this.up[i + 1]).multiplyScalar(0.25).addScaledVector(this.up[i], 0.5);
        _a.addScaledVector(this.fwd[i], -_a.dot(this.fwd[i]));
        if (_a.lengthSq() > 1e-6) this.up[i].copy(_a).normalize();
      }
    }

    for (let i = 0; i < N; i++) {
      this.right[i].crossVectors(this.up[i], this.fwd[i]).normalize();
      if (i > 0 && i < N - 1) {
        _d.subVectors(this.pos[i - 1], this.pos[i]).normalize();
        _e.subVectors(this.pos[i], this.pos[i + 1]).normalize();
        this.bendK[i] = clamp(1.0 - _d.dot(_e), 0, 1) * 3.5;
      } else {
        this.bendK[i] = 0;
      }
    }
  }

  /** Sweep 178 Catmull-Rom rings with hydrostatic soft-tissue contact flattening, triphasic breathing & mud coating! */
  private rebuildSkinMesh() {
    const pos = this.skinPos, nrm = this.skinNrm, wetA = this.skinWet, bendA = this.skinBend, conA = this.skinContact, mudA = this.skinMud;
    const pC = _a, fC = _b, uC = _c, rC = _d, curV = _e, sqDir = _f;
    const breathPhase = reptileBreath(this.time);

    for (let r = 0; r < this.ringCount; r++) {
      const segF = r / SUB_PER_SEG;
      const i1 = Math.min(N - 2, Math.floor(segF));
      const t = segF - i1;
      const i0 = Math.max(0, i1 - 1);
      const i2 = Math.min(N - 1, i1 + 1);
      const i3 = Math.min(N - 1, i1 + 2);

      const t2 = t * t, t3 = t2 * t;
      const p0 = this.pos[i0], p1 = this.pos[i1], p2 = this.pos[i2], p3 = this.pos[i3];
      pC.set(
        0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
        0.5 * ((2 * p1.z) + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
      );

      fC.lerpVectors(this.fwd[i1], this.fwd[i2], t).normalize();
      uC.lerpVectors(this.up[i1], this.up[i2], t);
      uC.addScaledVector(fC, -uC.dot(fC)).normalize();
      rC.crossVectors(uC, fC).normalize();

      const rad0 = this.rad[i1] + (this.rad[i2] - this.rad[i1]) * t;
      const wet = this.wet[i1] + (this.wet[i2] - this.wet[i1]) * t;
      const mud = this.mud[i1] + (this.mud[i2] - this.mud[i1]) * t;
      const con = this.contact[i1] + (this.contact[i2] - this.contact[i1]) * t;
      const bend = this.bendK[i1] + (this.bendK[i2] - this.bendK[i1]) * t;
      const sqAmt = this.squishAmt[i1] + (this.squishAmt[i2] - this.squishAmt[i1]) * t;
      sqDir.lerpVectors(this.squishDir[i1], this.squishDir[i2], t);
      if (sqDir.lengthSq() > 1e-6) sqDir.normalize(); else sqDir.copy(uC);

      const arc = this.arcM[i1] + this.segLen[i1] * t;
      const uNorm = arc / TOTAL_LEN;
      const collarDist = arc - this.segLen[0] * NECK_JOIN_RING / SUB_PER_SEG;
      const collarBlend = this.collarPos && r >= NECK_JOIN_RING ? 1 - smoothstep(0, 0.48, collarDist) : 0;
      // Triphasic costal lung expansion along anterior third!
      const lungMask = Math.exp(-(((uNorm - 0.20) / 0.12) ** 2));
      const breath = 1.0 + lungMask * breathPhase * 0.052;
      const collarTuck = r === 0 ? 0.96 : (r === 1 ? 0.985 : 1.0);

      curV.subVectors(p1, p0).sub(p2).add(p1);
      // Express squish normal in local ring (rC, uC) coordinates for directional hydrostatic compression!
      const sqR = sqDir.dot(rC);
      const sqU = sqDir.dot(uC);

      const rowBase = r * (RING_V + 1);
      for (let j = 0; j <= RING_V; j++) {
        const ang = (j / RING_V) * Math.PI * 2;
        const ca = Math.cos(ang); // +1 dorsal (+uC), -1 ventral (-uC)
        const sa = Math.sin(ang); // +1 left (+rC), -1 right (-rC)

        const dorsalRidge = ca > 0.55 ? ((ca - 0.55) / 0.45) ** 2 * 0.075 : 0;
        const ventFlat = ca < -0.35 ? (1.0 - (0.14 + 0.16 * con) * ((-ca - 0.35) / 0.65)) : 1.0;
        // Hydrostatic soft-tissue squish: flatten along contact normal (-sqDir side!) & bulge orthogonally!
        const towardContact = -(sa * sqR + ca * sqU); // +1 on contacting face, -1 on opposite face
        const sqFlat = sqAmt > 0.02
          ? (towardContact > 0.20 ? 1.0 - sqAmt * 0.20 * ((towardContact - 0.20) / 0.80) : 1.0 + sqAmt * 0.085 * (1.0 - Math.abs(towardContact)))
          : 1.0;

        const rx = rad0 * 1.06 * breath * collarTuck * sqFlat;
        const ry = rad0 * (0.96 + dorsalRidge) * ventFlat * collarTuck * sqFlat;

        const ox = rC.x * sa * rx + uC.x * ca * ry;
        const oy = rC.y * sa * rx + uC.y * ca * ry;
        const oz = rC.z * sa * rx + uC.z * ca * ry;

        const idx = rowBase + j;
        pos[idx * 3] = pC.x + ox;
        pos[idx * 3 + 1] = pC.y + oy;
        pos[idx * 3 + 2] = pC.z + oz;

        const nx = rC.x * (sa / Math.max(0.01, rx)) + uC.x * (ca / Math.max(0.01, ry));
        const ny = rC.y * (sa / Math.max(0.01, rx)) + uC.y * (ca / Math.max(0.01, ry));
        const nz = rC.z * (sa / Math.max(0.01, rx)) + uC.z * (ca / Math.max(0.01, ry));
        const nl = Math.hypot(nx, ny, nz) || 1;
        nrm[idx * 3] = nx / nl;
        nrm[idx * 3 + 1] = ny / nl;
        nrm[idx * 3 + 2] = nz / nl;

        if (collarBlend > 0 && this.collarPos && this.collarNrm) {
          // Exact shared rim, then a smooth release into the freely bending / breathing neck over 48 cm.
          _g.fromArray(this.collarPos, j * 3);
          _g.z -= collarDist;
          _g.applyQuaternion(this.headGroup.quaternion).add(this.headGroup.position);
          pos[idx * 3] += (_g.x - pos[idx * 3]) * collarBlend;
          pos[idx * 3 + 1] += (_g.y - pos[idx * 3 + 1]) * collarBlend;
          pos[idx * 3 + 2] += (_g.z - pos[idx * 3 + 2]) * collarBlend;
          _g.fromArray(this.collarNrm, j * 3).applyQuaternion(this.headGroup.quaternion);
          _h.fromArray(nrm, idx * 3).lerp(_g, collarBlend).normalize().toArray(nrm, idx * 3);
        }

        wetA[idx] = wet + (this.wet[0] - wet) * collarBlend;
        mudA[idx] = mud + (this.mud[0] - mud) * collarBlend;
        const outDot = (ox * curV.x + oy * curV.y + oz * curV.z) > 0 ? 1 : 0;
        bendA[idx] = bend * outDot * (1 - collarBlend);
        conA[idx] = Math.max(con * smoothstep(-0.2, -0.85, ca), sqAmt * smoothstep(0.15, 0.85, towardContact) * 0.85) * (1 - collarBlend);
      }
    }

    const tipIdx = this.ringCount * (RING_V + 1);
    const tailP = this.pos[N - 1], tailF = this.fwd[N - 1];
    pos[tipIdx * 3] = tailP.x - tailF.x * 0.06;
    pos[tipIdx * 3 + 1] = tailP.y - tailF.y * 0.06;
    pos[tipIdx * 3 + 2] = tailP.z - tailF.z * 0.06;
    nrm[tipIdx * 3] = -tailF.x;
    nrm[tipIdx * 3 + 1] = -tailF.y;
    nrm[tipIdx * 3 + 2] = -tailF.z;
    wetA[tipIdx] = this.wet[N - 1];
    mudA[tipIdx] = this.mud[N - 1];
    bendA[tipIdx] = 0;
    conA[tipIdx] = 0;

    (this.skinGeo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('normal') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('aWet') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('aBend') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('aContact') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('aMud') as BufferAttribute).needsUpdate = true;
  }

  /** Jaw opens mid-flight during Phase 2 ballistic strike (not during silent Phase 1 coil-cock!). */
  private currentJawOpen(): number {
    let strikeGape = 0;
    if (this.strikeTimer > 0) {
      const el = 1.85 - this.strikeTimer;
      if (el >= 0.40 && el <= 1.05) {
        strikeGape = Math.sin(clamp((el - 0.40) / 0.65, 0, 1) * Math.PI) * 0.76;
      }
    }
    return clamp(Math.max(this.jawOverride, strikeGape), 0, 0.82);
  }

  /** Evaluate exact signed air clearance (m) from the lower jaw chin/throat profile to cypress bark & terrain. */
  private evalChinClearance(headPos: Vector3, headQ: Quaternion, gape: number): number {
    const py = -0.030, pz = 0.035;
    const cg = Math.cos(gape), sg = Math.sin(gape);
    // 3 ventral chin-hull probes along LowerJaw (mid-throat, mid-chin, chin tip) with true ventral thickness
    const probes: [number, number, number][] = [
      [0.16, -0.088, 0.018],
      [0.30, -0.070, 0.016],
      [0.43, -0.048, 0.014],
    ];
    const bough = this.gorge.cypressPath.bough;
    const trunk = this.gorge.cypressPath.trunk;
    let minClear = 1e9;
    for (let pi = 0; pi < probes.length; pi++) {
      const [zr, yr, pad] = probes[pi];
      // Rotate probe in LowerJaw local frame around +X by +gape, then transform into world space
      const ly = py + (yr * cg - zr * sg);
      const lz = pz + (yr * sg + zr * cg);
      _d.set(0, ly, lz).applyQuaternion(headQ).add(headPos);

      const gClear = (_d.y - pad) - this.gorge.heightAt(_d.x, _d.z);
      if (gClear < minClear) minClear = gClear;

      for (const chain of [bough, trunk]) {
        for (let k = 0; k < chain.length - 1; k++) {
          const t = closestPointOnSegment(_d, chain[k].p, chain[k + 1].p, _e);
          const rb = chain[k].r + (chain[k + 1].r - chain[k].r) * t + 0.024;
          const clr = _d.distanceTo(_e) - (rb + pad);
          if (clr < minClear) minClear = clr;
        }
      }
    }
    return minClear;
  }

  /** Horizon-stabilized skull, kinetic jaw + elastic BuccalWeb & SalivaStrands, gaze tracking & triphasic throat flutter! */
  private updateHeadRig(dt: number) {
    // Horizon stabilization: blend skull dorsal-up cleanly toward world +Y so head stays eerily predatory & level!
    const headFwd = _a.copy(this.fwd[0]);
    const headUp = _b.copy(this.up[0]).lerp(_up, 0.58);
    headUp.addScaledVector(headFwd, -headUp.dot(headFwd));
    if (headUp.lengthSq() < 1e-5) headUp.copy(this.up[0]); else headUp.normalize();
    const headRight = _c.crossVectors(headUp, headFwd).normalize();

    _m4.makeBasis(headRight, headUp, headFwd);
    const baseQ = _q.setFromRotationMatrix(_m4);

    const gape = this.currentJawOpen();
    // Real ophidian threat gape elevates the upper cranium (~36% of gape) while the mandible swings down!
    // Plus an analytic chin-clearance guard guarantees the open lower jaw NEVER clips into cypress bark or terrain!
    let upPitch = gape * 0.36;
    _q2.setFromAxisAngle(_xAxis, -upPitch);
    _q3.copy(baseQ).multiply(_q2);
    let chinClear = this.evalChinClearance(this.pos[0], _q3, gape);

    const clampedOnPrey = this.scenario === 'ambush_hunt' && this.time > this.huntStrikeT + 0.5;
    if (gape > 0.02 && chinClear < 0.04 && !clampedOnPrey) {   // (the guard steps the pitch: never while biting)
      // Incrementally pitch cranium upward (up to 0.96 * gape) so chin stays cleanly above mossy bark even while paused!
      for (let step = 1; step <= 14; step++) {
        const tryPitch = upPitch + (Math.max(0.05, gape * 0.96 - upPitch)) * (step / 14);
        _q2.setFromAxisAngle(_xAxis, -tryPitch);
        _q3.copy(baseQ).multiply(_q2);
        const c = this.evalChinClearance(this.pos[0], _q3, gape);
        if (c > chinClear) { chinClear = c; upPitch = tryPitch; }
        if (chinClear >= 0.045) break;
      }
    }
    this.lastChinClearance = chinClear;

    _q2.setFromAxisAngle(_xAxis, -upPitch);
    this.headGroup.position.copy(this.pos[0]);
    // Skull orientation is critically damped (~35 ms): a muscular head never snaps through a whole turn in one frame
    // when the neck path changes (dt = 0: placement / restore, take the pose exactly)
    _q3.copy(baseQ).multiply(_q2);
    // jaws clamped on the croc (hunt wrap / squeeze): the skull is LOCKED to the prey (orientation captured in the
    // croc's frame when the bite closes); the neck bends behind it while the loops are thrown. Aiming the skull down
    // the neck instead spun it as the neck swung round the croc.
    const biting = this.scenario === 'ambush_hunt' && this.time > this.huntStrikeT + 0.35 && this.prey !== null;
    if (biting) {
      // the E1 bite pose (board): head lying along the top of the croc's neck, facing the way the coil path leaves the
      // bite, dorsal side up with the croc. Built from the constriction path in the croc's frame, so it only moves
      // with the croc; the skull damping below carries it there from the strike in ~0.5 s.
      this.prey!.root.updateMatrixWorld();
      this.sampleConstrictWorld(0, _f);
      this.sampleConstrictWorld(0.3, _g);
      const bf = _f.sub(_g).normalize();
      const bu = _g.setFromMatrixColumn(this.prey!.root.matrixWorld, 1).normalize();
      bu.addScaledVector(bf, -bu.dot(bf)).normalize();
      const br = _h.crossVectors(bu, bf).normalize();
      _m4.makeBasis(br, bu, bf);
      _q3.setFromRotationMatrix(_m4).multiply(_q2);
    }
    if (dt > 0 && this.headQInit) this.headGroup.quaternion.slerp(_q3, 1 - Math.exp(-dt / (biting ? 0.3 : 0.035)));
    else this.headGroup.quaternion.copy(_q3);
    this.headQInit = true;
    // the skull stays on the neck: its forward axis may turn at most HEAD_NECK_MAX from the neck (joint 1 -> 0).
    // The bite pose (latched to the croc) used to swing the skull up to ~130 deg off the neck right after the strike,
    // baring the end of the body tube: the head looked torn off the body for ~1.5 s.
    {
      const nk = _f.subVectors(this.pos[0], this.pos[1]);
      if (nk.lengthSq() > 1e-8) {
        nk.normalize();
        const sf = _g.set(0, 0, 1).applyQuaternion(this.headGroup.quaternion);
        const ang = Math.acos(clamp(sf.dot(nk), -1, 1));
        if (ang > HEAD_NECK_MAX) {
          _q5.setFromUnitVectors(sf, nk);
          _q4.identity().slerp(_q5, (ang - HEAD_NECK_MAX) / ang);
          this.headGroup.quaternion.premultiply(_q4).normalize();
        }
      }
    }

    SERPENT_UNIFORMS.uHeadWet.value = this.wet[0];
    SERPENT_UNIFORMS.uHeadMud.value = this.mud[0];
    const isCocking = this.strikeTimer > 1.40;
    // Pupils dilate noticeably during ambush coil-cock & explosive strike!
    SERPENT_UNIFORMS.uPupil.value = 0.105 + gape * 0.24 + (this.strikeTimer > 0 ? (isCocking ? 0.16 : 0.12) : 0);
    SERPENT_UNIFORMS.uStrikeTint.value = clamp(this.strikeTimer * 0.50, 0, 0.72);
    // Subtle living predatory eye gaze micro-tracking
    SERPENT_UNIFORMS.uEyeGazeX.value = Math.sin(this.time * 0.55) * 0.28;
    SERPENT_UNIFORMS.uEyeGazeY.value = Math.cos(this.time * 0.42) * 0.16 - (this.scenario === 'bough_coil' ? 0.22 : 0);

    const openK = clamp(gape / 0.78, 0, 1);
    const breath = reptileBreath(this.time);
    const gularFlutter = Math.sin(this.time * 5.2) * 0.06 * (1 - breath * 0.5);

    if (this.lowerJaw) {
      this.lowerJaw.rotation.x = gape;
      const infl = this.lowerJaw.morphTargetInfluences;
      if (infl && infl.length >= 2) {
        infl[0] = clamp(breath * 0.34 + gularFlutter + gape * 0.58, 0, 1); // ThroatSwell
        infl[1] = clamp(gape * 1.15, 0, 1);                                 // JawSpread
      }
    }
    if (this.upperSkull?.morphTargetInfluences && this.upperSkull.morphTargetInfluences.length >= 2) {
      const tense = clamp(gape * 1.2 + (this.strikeTimer > 0 ? 0.78 : 0.14), 0, 1);
      this.upperSkull.morphTargetInfluences[0] = tense;        // BrowTense
      this.upperSkull.morphTargetInfluences[1] = gape * 0.85;  // SnoutFlare
    }
    // Stretch glossy elastic buccal webbing & translucent saliva strands synchronously with kinetic jaw gape!
    if (this.buccalWeb) {
      this.buccalWeb.visible = gape > 0.03;
      if (this.buccalWeb.morphTargetInfluences && this.buccalWeb.morphTargetInfluences.length > 0) {
        this.buccalWeb.morphTargetInfluences[0] = openK;
      }
    }
    if (this.saliva) {
      this.saliva.visible = gape > 0.18;
      if (this.saliva.morphTargetInfluences && this.saliva.morphTargetInfluences.length > 0) {
        this.saliva.morphTargetInfluences[0] = openK;
      }
    }

    // Periodic lifelike bifurcated tongue flick
    if (this.tongue) {
      if (gape > 0.18) {
        this.tongue.visible = false;
      } else {
        if (this.tonguePhase <= 0 && this.time >= this.nextTongueT) {
          this.tonguePhase = 0.001;
          this.nextTongueT = this.time + (this.scenario === 'root_slalom' ? 2.4 : 3.6);
        }
        if (this.tonguePhase > 0) {
          this.tonguePhase += dt * 1.55;
          if (this.tonguePhase >= 1.0) {
            this.tonguePhase = 0;
            this.tongue.visible = false;
          } else {
            this.tongue.visible = true;
            const ext = Math.sin(this.tonguePhase * Math.PI);
            this.tongue.position.z = this.tongueBaseZ - 0.16 + ext * 0.22;
            const flick = Math.sin(this.tonguePhase * Math.PI * 6.0);
            this.tongue.rotation.x = flick * 0.24 * ext;
            if (this.tongue.morphTargetInfluences && this.tongue.morphTargetInfluences.length > 0) {
              this.tongue.morphTargetInfluences[0] = Math.max(0, flick) * ext;
            }
          }
        } else {
          const peek = this.scenario === 'macro_anatomy' ? (0.45 + 0.45 * Math.sin(this.time * 2.2)) : 0;
          this.tongue.visible = peek > 0.1;
          this.tongue.position.z = this.tongueBaseZ - 0.14 + peek * 0.16;
          this.tongue.rotation.x = Math.sin(this.time * 12.0) * 0.10 * peek;
        }
      }
    }
  }

  private updateGizmos() {
    for (let i = 0; i < N; i++) {
      const p = this.pos[i];
      this.spineLinePos[i * 3] = p.x;
      this.spineLinePos[i * 3 + 1] = p.y;
      this.spineLinePos[i * 3 + 2] = p.z;

      const b = i * 12;
      const cLen = this.contact[i] > 0.2 ? 0.45 : 0;
      this.vecLinePos[b] = p.x; this.vecLinePos[b + 1] = p.y; this.vecLinePos[b + 2] = p.z;
      this.vecLinePos[b + 3] = p.x + this.contactN[i].x * cLen;
      this.vecLinePos[b + 4] = p.y + this.contactN[i].y * cLen;
      this.vecLinePos[b + 5] = p.z + this.contactN[i].z * cLen;

      const aLen = this.anchor[i] > 0.5 ? 0.55 : 0.18;
      this.vecLinePos[b + 6] = p.x; this.vecLinePos[b + 7] = p.y; this.vecLinePos[b + 8] = p.z;
      this.vecLinePos[b + 9] = p.x + this.right[i].x * aLen;
      this.vecLinePos[b + 10] = p.y + this.right[i].y * aLen;
      this.vecLinePos[b + 11] = p.z + this.right[i].z * aLen;
    }
    (this.spineLineGeo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.vecLineGeo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    this.lureRing.position.copy(this.lurePos);
    this.lureRing.visible = this.scenario === 'root_slalom' && !this.roamPrey;
  }
}
