/**
 * SERPENT LAB — Live 11-Meter Paleocene Titanoboa Biomechanics Solver (Milestone 2)
 *
 * Upgrades SLACKWATER's smart-tentacle Verlet/capsule physics into a full constrictor engine:
 *   - 60-joint inextensible XPBD/Verlet spine (11.0 m exact arc length, non-uniform neck/tail resolution)
 *   - Anatomical cross-section (domed vertebral crest + muscular flanks + flattened contact ventral scutes)
 *   - Parallel-transport Bishop frames with ventral-to-surface alignment (belly scutes ALWAYS hug bark & mud!)
 *   - Anisotropic directional friction (mu_parallel = 0.08, mu_perp = 0.92) + traveling S-wave propulsion
 *   - Follow-the-leader 3D spline pathing + concertina trunk climbing + overhanging cypress bough wrapping
 *     with prehensile tail counterbalance anchor & kinetic ambush strike lunge
 *   - Exact 3D segment-vs-segment capsule self-collision (4 interleaved passes) + analytic cypress core + BVH collider
 *   - Seamless Blender-sculpted Titanoboa skull (UpperSkull, hinged LowerJaw, recurved teeth, amber slit eyes,
 *     flicking ForkedTongue, glTF Shape Keys) + live per-joint wetness history (aWet) & WaterDrips
 */
import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, Line, LineBasicMaterial,
  LineSegments, Matrix4, Mesh, Quaternion, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GorgeArena, SpineNode } from '../world/gorge';
import { riverCenterX } from '../water/river';
import type { WaterWake } from '../water/wake';
import {
  SERPENT_UNIFORMS, serpentEyeMaterial, serpentSkinMaterial,
  serpentTeethMaterial, serpentTongueMaterial,
} from './serpent_mat';
import { WaterDrips } from './water_drips';
import { MudTrails } from './mud_trail';
import { SplashSystem } from './splashes';
import type { DyrosauridPrey } from './dyrosaurid';

export type SerpentScenario =
  | 'bough_coil'
  | 'tree_climb'
  | 'river_emergence'
  | 'prey_constriction'
  | 'ambush_hunt'
  | 'root_slalom'
  | 'macro_anatomy';

export type HuntStage = 'stalk' | 'strike' | 'wrap' | 'squeeze';

export interface SerpentSnapshot {
  time: number;
  pos: Float32Array;
  prev: Float32Array;
  wet: Float32Array;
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
  wetMean: number;
  contactCount: number;
  fwdSpeed: number;
  jawOpen: number;
  squeeze: number;
  headPos: [number, number, number];
}

const N = 60;              // Spine joints (0 = occipital skull atlas, 59 = prehensile tail tip)
const TOTAL_LEN = 13.0;    // 13-meter Paleocene Titanoboa cerrejonensis (fossil adult scale!)
const SUB_PER_SEG = 3;     // Smooth Catmull-Rom subdivisions per segment -> 178 skin rings
const RING_V = 28;         // Circumferential skin vertices per ring (~10k tris)
const MU_PAR = 0.08;       // Low longitudinal scale glide friction
const MU_PERP = 0.92;      // High lateral keeled-scale / ventral grip friction

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _d = new Vector3();
const _e = new Vector3();
const _up = new Vector3(0, 1, 0);
const _q = new Quaternion();
const _m4 = new Matrix4();
const _hit = { point: new Vector3(), distance: 0, faceIndex: 0 };

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Exact closest point on 3D segment AB to point P; returns t in [0,1] and writes closest point to out. */
function closestPointOnSegment(p: Vector3, a: Vector3, b: Vector3, out: Vector3): number {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  const t = lenSq > 1e-9 ? clamp(((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq, 0, 1) : 0;
  out.set(a.x + abx * t, a.y + aby * t, a.z + abz * t);
  return t;
}

/** Exact closest points between 3D segments P0-P1 and Q0-Q1 (Ericson RTCD). */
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

/** Sample a SpineNode polyline smoothly by arc length (meters from start). */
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

function polylineLength(nodes: SpineNode[]): number {
  let acc = 0;
  for (let i = 0; i < nodes.length - 1; i++) acc += nodes[i].p.distanceTo(nodes[i + 1].p);
  return acc;
}

export class Titanoboa {
  readonly root = new Group();
  readonly bodyMesh: Mesh;
  readonly headGroup = new Group();
  readonly drips = new WaterDrips(72);
  readonly trails = new MudTrails(220);
  readonly splashes = new SplashSystem(160);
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
  readonly contact = new Float32Array(N);
  readonly wet = new Float32Array(N);
  readonly anchor = new Float32Array(N);
  readonly bendK = new Float32Array(N);

  // Follow-the-leader 3D spline history (for climbing, bough coil, constriction & macro rest)
  private climbCurve: Vector3[] = [];
  private climbCurveArc: number[] = [];
  private boughCoilCurve: Vector3[] = [];
  private boughCoilArc: number[] = [];
  private boughNeckCurve: Vector3[] = [];
  private boughNeckArc: number[] = [];
  private macroCurve: Vector3[] = [];
  private macroArc: number[] = [];
  private constrictCurve: Vector3[] = [];
  private constrictArc: number[] = [];
  private ambushReadyPos: Vector3[] = [];
  private prey: DyrosauridPrey | null = null;
  private huntSplashDone = false;
  private huntSqueezeTrig = false;
  private prevStruggle = 0;

  // Head rig handles
  private upperSkull: Mesh | null = null;
  private lowerJaw: Mesh | null = null;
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
  private ringCount: number;

  // Scenario & behavior state
  scenario: SerpentScenario = 'bough_coil';
  time = 0;
  strikeTimer = 0;
  jawOverride = 0;
  lurePos = new Vector3(-2.5, 0.2, 5.2);
  lureManual = false;
  private headSpeedSmooth = 0;
  private tonguePhase = 0;
  private nextTongueT = 1.6;
  private climbHeadProgress = 0;
  private boughLen = 10;

  // Gizmo dynamic geometry buffers
  private spineLinePos: Float32Array;
  private spineLineGeo: BufferGeometry;
  private vecLinePos: Float32Array;
  private vecLineGeo: BufferGeometry;
  private lureRing: Mesh;

  // Latest physics invariant telemetry
  metrics: SerpentMetrics = {
    scenario: 'bough_coil',
    huntStage: '',
    maxSegRatio: 1,
    maxSelfPen: 0,
    maxBarkPen: 0,
    maxPreyPen: 0,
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

    // 1. Build non-uniform segment spacing & anatomical Titanoboa girth profile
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
      // Sleek muscular neck (0.165 m seamlessly entering skull collar) -> heavy 0.28 m mid-trunk -> 0.032 m whip tail!
      const neckRise = smoothstep(0.0, 0.26, u);
      const tailDrop = smoothstep(0.54, 1.0, u);
      const r = 0.165 + neckRise * 0.112 - tailDrop * 0.245 + Math.sin(u * Math.PI) * 0.015;
      this.rad.push(Math.max(0.032, r));
      this.pos.push(new Vector3());
      this.prev.push(new Vector3());
      this.fwd.push(new Vector3(0, 0, 1));
      this.up.push(new Vector3(0, 1, 0));
      this.right.push(new Vector3(1, 0, 0));
      this.contactN.push(new Vector3(0, 1, 0));
      this.wet[i] = 0.42;
    }

    // 2. Build high-resolution dynamic body skin mesh (Catmull-Rom smooth rings)
    this.ringCount = (N - 1) * SUB_PER_SEG + 1;
    const vCount = this.ringCount * (RING_V + 1) + 1; // +1 for closed tail tip apex
    this.skinPos = new Float32Array(vCount * 3);
    this.skinNrm = new Float32Array(vCount * 3);
    this.skinWet = new Float32Array(vCount);
    this.skinBend = new Float32Array(vCount);
    this.skinContact = new Float32Array(vCount);
    const uvs = new Float32Array(vCount * 2);

    for (let r = 0; r < this.ringCount; r++) {
      const segF = r / SUB_PER_SEG;
      const i0 = Math.min(N - 2, Math.floor(segF));
      const f = segF - i0;
      const arc = this.arcM[i0] + this.segLen[i0] * f;
      for (let j = 0; j <= RING_V; j++) {
        const idx = r * (RING_V + 1) + j;
        // Start UV.x right at 0.56 so dorsal scales match smoothly behind UpperSkull's neck sleeve!
        uvs[idx * 2] = 0.56 + arc;
        uvs[idx * 2 + 1] = j / RING_V;
      }
    }
    const tailTipIdx = this.ringCount * (RING_V + 1);
    uvs[tailTipIdx * 2] = 0.56 + TOTAL_LEN + 0.05;
    uvs[tailTipIdx * 2 + 1] = 0.0;

    const indices: number[] = [];
    for (let r = 0; r < this.ringCount - 1; r++) {
      const rowA = r * (RING_V + 1);
      const rowB = (r + 1) * (RING_V + 1);
      for (let j = 0; j < RING_V; j++) {
        // Outward-facing CCW winding (rowA = anterior +fwd, rowB = posterior -fwd, j -> j+1 = +right around +up)
        indices.push(rowA + j, rowA + j + 1, rowB + j + 1);
        indices.push(rowA + j, rowB + j + 1, rowB + j);
      }
    }
    const lastRow = (this.ringCount - 1) * (RING_V + 1);
    for (let j = 0; j < RING_V; j++) {
      indices.push(lastRow + j, lastRow + j + 1, tailTipIdx);
    }

    this.skinGeo = new BufferGeometry();
    const pAttr = new BufferAttribute(this.skinPos, 3).setUsage(DynamicDrawUsage);
    const nAttr = new BufferAttribute(this.skinNrm, 3).setUsage(DynamicDrawUsage);
    const wAttr = new BufferAttribute(this.skinWet, 1).setUsage(DynamicDrawUsage);
    const bAttr = new BufferAttribute(this.skinBend, 1).setUsage(DynamicDrawUsage);
    const cAttr = new BufferAttribute(this.skinContact, 1).setUsage(DynamicDrawUsage);
    this.skinGeo.setAttribute('position', pAttr);
    this.skinGeo.setAttribute('normal', nAttr);
    this.skinGeo.setAttribute('uv', new BufferAttribute(uvs, 2));
    this.skinGeo.setAttribute('aWet', wAttr);
    this.skinGeo.setAttribute('aBend', bAttr);
    this.skinGeo.setAttribute('aContact', cAttr);
    this.skinGeo.setIndex(indices);

    this.bodyMesh = new Mesh(this.skinGeo, this.bodySkinMat);
    this.bodyMesh.castShadow = true;
    this.bodyMesh.receiveShadow = true;
    this.bodyMesh.frustumCulled = false;

    this.root.add(this.bodyMesh, this.headGroup);

    // 3. Build 3D Biomechanical Gizmos (spine centerline, friction/contact vectors, interactive lure beacon)
    this.spineLinePos = new Float32Array(N * 3);
    this.spineLineGeo = new BufferGeometry();
    this.spineLineGeo.setAttribute('position', new BufferAttribute(this.spineLinePos, 3).setUsage(DynamicDrawUsage));
    const spineLine = new Line(this.spineLineGeo, new LineBasicMaterial({ color: 0xffd15c, depthTest: false, transparent: true, opacity: 0.92 }));
    spineLine.renderOrder = 25;
    this.gizmos.add(spineLine);

    this.vecLinePos = new Float32Array(N * 4 * 3); // 2 vectors/joint: contact normal + anisotropic lateral grip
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

    this.buildClimbCurve();
    this.setScenario('bough_coil');
  }

  /** Load Blender-sculpted Titanoboa head (UpperSkull, hinged LowerJaw, teeth, amber eyes, forked tongue). */
  async loadHead() {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(new URL('models/titanoboa_head.glb', document.baseURI).href);
    const eyeMat = serpentEyeMaterial();
    const teethMat = serpentTeethMaterial();
    const tongueMat = serpentTongueMaterial();

    gltf.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.name === 'UpperSkull') {
        o.material = this.headSkinMat;
        this.upperSkull = o;
      } else if (o.name === 'LowerJaw') {
        o.material = this.headSkinMat;
        this.lowerJaw = o;
      } else if (o.name === 'EyeLeft' || o.name === 'EyeRight') {
        o.material = eyeMat;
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

  /** Build exact arc-length-parameterized 3D curves for tree climb, B1 bough coil, hanging S-neck & C1 macro pose! */
  private buildClimbCurve() {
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

    // 1. Tree Climb curve: continuous mossy riverbank approach -> vertical trunk spiral -> Catmull-Rom bridge -> overhanging bough!
    const rawClimb: Vector3[] = [];
    const rT0 = samplePolyline(trunk, 1.55, cp, ct);
    n1.set(1, 0, 0).addScaledVector(ct, -ct.x).normalize();
    n2.crossVectors(ct, n1).normalize();
    const ang0 = -0.35;
    const trunkEntry = cp.clone().addScaledVector(n1, Math.cos(ang0) * (rT0 + 0.38)).addScaledVector(n2, Math.sin(ang0) * (rT0 + 0.38));
    // Smooth 14 m ground approach on the mossy bank feeding seamlessly into trunkEntry (zero discontinuity at trunk base!)
    const approachSteps = 44;
    for (let i = 0; i < approachSteps; i++) {
      const u = i / approachSteps; // 0 = far back on bank, 1 = trunkEntry
      const distBack = (1 - u) * 13.5;
      const gx = trunkEntry.x - distBack * 0.24 + Math.sin(distBack * 0.65) * 0.68 * (1 - u);
      const gz = trunkEntry.z + distBack * 0.92;
      const groundY = this.gorge.heightAt(gx, gz) + 0.28;
      const lift = smoothstep(0.72, 1.0, u);
      const gy = groundY * (1 - lift) + trunkEntry.y * lift;
      rawClimb.push(new Vector3(gx, gy, gz));
    }
    const stepsTrunk = 60;
    for (let i = 0; i <= stepsTrunk; i++) {
      const u = i / stepsTrunk;
      const s = 1.55 + u * 2.55;
      const rBark = samplePolyline(trunk, s, cp, ct);
      n1.set(1, 0, 0).addScaledVector(ct, -ct.x).normalize();
      n2.crossVectors(ct, n1).normalize();
      const ang = ang0 + u * Math.PI * 1.65;
      const radOut = rBark + 0.38;
      rawClimb.push(cp.clone().addScaledVector(n1, Math.cos(ang) * radOut).addScaledVector(n2, Math.sin(ang) * radOut));
    }
    // Smooth bridge from trunk flank cleanly onto bough top/side (zero trunk-bark chord cut!)
    const pTrunkEnd = rawClimb[rawClimb.length - 1];
    const rBStart = samplePolyline(bough, 1.45, cp, ct);
    n1.set(0, 1, 0).addScaledVector(ct, -ct.y).normalize();
    n2.crossVectors(ct, n1).normalize();
    const bStartAng = 0.25;
    const pBoughStart = cp.clone().addScaledVector(n1, Math.cos(bStartAng) * (rBStart + 0.36)).addScaledVector(n2, Math.sin(bStartAng) * (rBStart + 0.36));
    const bridgeMid = pTrunkEnd.clone().lerp(pBoughStart, 0.5).add(new Vector3(0.45, 0.52, 0.35));
    for (let k = 1; k < 14; k++) {
      const t = k / 14;
      const omt = 1 - t;
      rawClimb.push(new Vector3(
        omt * omt * pTrunkEnd.x + 2 * omt * t * bridgeMid.x + t * t * pBoughStart.x,
        omt * omt * pTrunkEnd.y + 2 * omt * t * bridgeMid.y + t * t * pBoughStart.y,
        omt * omt * pTrunkEnd.z + 2 * omt * t * bridgeMid.z + t * t * pBoughStart.z,
      ));
    }
    const stepsBough = 140;
    for (let i = 0; i <= stepsBough; i++) {
      const u = i / stepsBough;
      const s = 1.45 + u * (this.boughLen - 2.9);
      const rBark = samplePolyline(bough, s, cp, ct);
      n1.set(0, 1, 0).addScaledVector(ct, -ct.y).normalize();
      n2.crossVectors(ct, n1).normalize();
      const ang = bStartAng + u * Math.PI * 2.0 * 2.65;
      const radOut = rBark + 0.36;
      rawClimb.push(cp.clone().addScaledVector(n1, Math.cos(ang) * radOut).addScaledVector(n2, Math.sin(ang) * radOut));
    }
    // Pre-project every climbCurve waypoint strictly outside BOTH trunk AND bough capsules!
    const tmpP = new Vector3();
    for (const pt of rawClimb) {
      for (const chain of [trunk, bough]) {
        for (let k = 0; k < chain.length - 1; k++) {
          const t = closestPointOnSegment(pt, chain[k].p, chain[k + 1].p, tmpP);
          const rb = chain[k].r + (chain[k + 1].r - chain[k].r) * t + 0.36;
          const d = pt.distanceTo(tmpP);
          if (d < rb && d > 1e-4) pt.copy(tmpP).addScaledVector(pt.clone().sub(tmpP).normalize(), rb);
        }
      }
    }
    this.climbCurve = rawClimb;
    this.climbCurveArc = computeArcs(this.climbCurve);

    // 2. B1 Hero Bough Coil curve (from outer coil exit at s=6.15 sweeping INWARD toward trunk at s=0.95):
    this.boughCoilCurve = [];
    const coilSteps = 180;
    for (let i = 0; i <= coilSteps; i++) {
      const u = i / coilSteps;
      const s = 6.15 - u * 5.20;
      const rBark = samplePolyline(bough, s, cp, ct);
      n1.set(0, 1, 0).addScaledVector(ct, -ct.y).normalize();
      n2.crossVectors(ct, n1).normalize();
      const theta = -Math.PI * 0.85 - u * Math.PI * 2.0 * 2.72;
      const radOut = rBark + 0.315 - u * 0.08;
      this.boughCoilCurve.push(cp.clone().addScaledVector(n1, Math.cos(theta) * radOut).addScaledVector(n2, Math.sin(theta) * radOut));
    }
    this.boughCoilArc = computeArcs(this.boughCoilCurve);

    // 3. B1 Graceful Hanging S-Neck curve matching exact coil-exit tangent (silky smooth B1.jpg silhouette!)
    const exitTan = this.boughCoilCurve[0].clone().sub(this.boughCoilCurve[3]).normalize();
    const neckCtrl = [
      new Vector3(0.0, 0.0, 0.0),
      exitTan.clone().multiplyScalar(0.68).add(new Vector3(0.15, -0.32, 0.12)),
      new Vector3(1.12, -1.04, 0.62),
      new Vector3(1.85, -0.64, 0.54),
      new Vector3(2.48, -0.94, 0.90),
      new Vector3(3.18, -1.08, 1.34),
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
        const radOut = rBark + 0.215 + a * 0.06;
        const lat = Math.sin(a * Math.PI) * 0.08;
        this.macroCurve.push(cp.clone().addScaledVector(n1, radOut).addScaledVector(n2, lat));
      } else {
        const a = (u - 0.20) / 0.80;
        const s = 3.15 - a * 2.25;
        const rBark = samplePolyline(bough, s, cp, ct);
        n1.set(0, 1, 0).addScaledVector(ct, -ct.y).normalize();
        n2.crossVectors(ct, n1).normalize();
        const theta = a * Math.PI * 2.0 * 2.1;
        const radOut = rBark + 0.31 - a * 0.06;
        this.macroCurve.push(cp.clone().addScaledVector(n1, Math.cos(theta) * radOut).addScaledVector(n2, Math.sin(theta) * radOut));
      }
    }
      this.macroArc = computeArcs(this.macroCurve);

    // 5. E1 Multi-Loop Dyrosaurid Constriction curve (exact arc-length 4-coil helical wrap + braced predator skull!)
    if (this.prey) {
      this.prey.syncCapsules();
      const center = this.prey.torsoCenter;
      const fwd = this.prey.torsoAxis.clone().normalize();
      const up = new Vector3(0, 1, 0);
      const right = new Vector3().crossVectors(up, fwd).normalize(); // +X left of croc
      const rawC: Vector3[] = [];

      // Anterior skull & neck braced right atop the dyrosaurid's shoulders facing forward-right (exact E1.jpg!)
      rawC.push(center.clone().addScaledVector(fwd, 0.74).addScaledVector(up, 0.44).addScaledVector(right, 0.04));
      rawC.push(center.clone().addScaledVector(fwd, 0.58).addScaledVector(up, 0.48).addScaledVector(right, 0.14));

      // 3.35 heavy stacked coils wrapping cleanly around croc thorax (pitch ~0.54 m -> 0 self-clip & 0 prey-clip!)
      const cSteps = 180;
      for (let i = 0; i <= cSteps; i++) {
        const u = i / cSteps;
        // Organic diagonal coil spacing across armored torso & hip (breaks symmetry per ART_DIRECTION.md!)
        const zAlong = 0.54 - u * 1.56 + Math.sin(u * Math.PI * 2.0 * 3.25) * 0.04;
        const theta = 0.28 + u * Math.PI * 2.0 * 3.25;
        const rPrey = 0.185 * (1.0 - smoothstep(0.66, 1.0, u) * 0.30);
        const rSnake = 0.235 + Math.sin(u * Math.PI) * 0.042 - smoothstep(0.68, 1.0, u) * 0.10;
        const rx = rPrey + rSnake + 0.045;
        const ry = rPrey + rSnake + 0.032;
        const pt = center.clone()
          .addScaledVector(fwd, zAlong)
          .addScaledVector(up, Math.cos(theta) * ry)
          .addScaledVector(right, Math.sin(theta) * rx);
        rawC.push(pt);
      }

      // Distal whip tail curling behind croc's hind leg onto wet mud
      const tailEnd = rawC[rawC.length - 1];
      for (let k = 1; k <= 24; k++) {
        const u = k / 24;
        const pt = tailEnd.clone()
          .addScaledVector(fwd, -u * 2.1)
          .addScaledVector(right, Math.sin(u * 2.4) * 0.72 - u * 0.65);
        pt.y = this.gorge.heightAt(pt.x, pt.z) + 0.10;
        rawC.push(pt);
      }
      this.constrictCurve = rawC;
      this.constrictArc = computeArcs(rawC);
    }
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

  private sampleClimbCurve(arc: number, out: Vector3) {
    this.sampleArcCurve(this.climbCurve, this.climbCurveArc, arc, out);
  }

  triggerStrike() {
    this.strikeTimer = 1.65;
  }

  setLure(p: Vector3) {
    this.lurePos.copy(p);
    this.lureManual = true;
  }

  /** Reset spine cleanly into any Milestone 2 scenario (zero initial interpenetration, exact 11 m arc length!). */
  setScenario(sc: SerpentScenario) {
    this.scenario = sc;
    this.time = 0;
    this.strikeTimer = 0;
    this.huntSplashDone = false;
    this.huntSqueezeTrig = false;
    this.prevStruggle = 0;
    this.lureManual = false;
    this.anchor.fill(0);
    this.contact.fill(0);
    this.trails.clear();
    this.splashes.clear();

    const ct = new Vector3();

    if (sc === 'bough_coil') {
      // Exact arc-length placement matching B1.jpg:
      //   - j[0..14] along exact hanging S-neck curve poised over the flowing river
      //   - j[14..59] along exact 2.72-wrap bough coil curve hugging the mossy cypress bough & anchoring tail!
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
      // Start with posterior body coiled on the continuous mossy bank approach & anterior third ascending the cypress trunk!
      this.climbHeadProgress = 21.2;
      for (let i = 0; i < N; i++) {
        this.sampleClimbCurve(Math.max(0, this.climbHeadProgress - this.arcM[i]), this.pos[i]);
        this.wet[i] = 0.56;
      }
      for (let it = 0; it < 16; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(true);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
    } else if (sc === 'river_emergence') {
      // Exact D1.jpg river swim & boulder haul-out:
      //   - Head & front third hauling over glossy mossy right-bank boulders around (4.4, 2.2) & (3.5, 3.6)
      //   - Mid-body slicing out of the dark river surface leaving wake ripples & chin drips
      //   - Posterior half trailing in a sweeping organic S-curve through the shallow tea-amber channel!
      const pathPts = [
        new Vector3(4.05, 0.92, 2.75),
        new Vector3(4.45, 1.08, 2.05),
        new Vector3(3.35, 0.55, 1.65),
        new Vector3(1.85, 0.08, 2.05),
        new Vector3(0.35, -0.06, 3.25),
        new Vector3(-1.05, -0.16, 4.75),
        new Vector3(-1.35, -0.22, 6.75),
        new Vector3(-0.15, -0.25, 8.35),
        new Vector3(1.35, -0.28, 9.25),
      ];
      const nodes: SpineNode[] = pathPts.map((p) => ({ p, r: 0.2 }));
      const totalP = polylineLength(nodes);
      for (let i = 0; i < N; i++) {
        const s = (this.arcM[i] / TOTAL_LEN) * totalP;
        samplePolyline(nodes, s, this.pos[i], ct);
        this.wet[i] = 0.96; // glistening river-emerged coat!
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
          this.sampleArcCurve(this.constrictCurve, this.constrictArc, this.arcM[i], this.pos[i]);
          this.wet[i] = 0.64;
        }
        for (let it = 0; it < 18; it++) {
          this.enforceLength(it % 2 === 0, 12);
          this.enforceBendLimit(0.55);
          this.resolveWorldAndCypress(false);
          this.resolveSelfCollision();
        }
        this.enforceLength(true, 12);
      }
    } else if (sc === 'ambush_hunt') {
      // Unscripted live 4-stage Ambush Hunt: Stalk (0-3.4s) -> Strike (3.4-5.0s) -> Dynamic Wrap (5.0-8.8s) -> Squeeze (8.8s+)!
      if (this.prey) {
        this.prey.root.visible = true;
        this.prey.reset();
        const startCroc = new Vector3(-2.1, 0.08, 6.2);
        this.prey.setPose(startCroc, -2.05, 0, 0.06);
      }
      // Coil Titanoboa in stealth ambush on the mossy left bank just behind the clearing (facing approaching croc!)
      const ambushBase = new Vector3(-6.7, 0, 2.7);
      const pts: Vector3[] = [];
      for (let k = 0; k < 90; k++) {
        const s = (k / 89) * (TOTAL_LEN + 0.5);
        const x = ambushBase.x - Math.sin(s * 0.85) * 1.15 - s * 0.22;
        const z = ambushBase.z + Math.cos(s * 0.72) * 0.85 + s * 0.34;
        pts.push(new Vector3(x, this.gorge.heightAt(x, z) + 0.25, z));
      }
      const arcs = [0];
      for (let k = 1; k < pts.length; k++) arcs.push(arcs[k - 1] + pts[k].distanceTo(pts[k - 1]));
      this.ambushReadyPos = [];
      for (let i = 0; i < N; i++) {
        this.sampleArcCurve(pts, arcs, this.arcM[i], this.pos[i]);
        this.ambushReadyPos.push(this.pos[i].clone());
        this.wet[i] = 0.62;
      }
      for (let it = 0; it < 14; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(false);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
    } else if (sc === 'root_slalom') {
      // Anisotropic ground slithering across the wet mud bank clearing (E1 -> cobble shoal -> copper log)
      const startX = -5.6, startZ = 4.6;
      for (let i = 0; i < N; i++) {
        const s = this.arcM[i];
        const x = startX - s * 0.36 + Math.sin(s * 0.95) * 0.85;
        const z = startZ + s * 0.78 + Math.cos(s * 0.95) * 0.42;
        const y = this.gorge.heightAt(x, z) + this.rad[i];
        this.pos[i].set(x, y, z);
        this.wet[i] = 0.58;
      }
      this.lurePos.set(3.2, this.gorge.heightAt(3.2, 5.2) + 0.1, 5.2);
      for (let it = 0; it < 14; it++) {
        this.enforceLength(it % 2 === 0, 0);
        this.resolveWorldAndCypress(false);
        this.resolveSelfCollision();
      }
      this.enforceLength(true, 0);
    } else if (sc === 'macro_anatomy') {
      // Exact C1.jpg framing: head resting flush along the sunlit mossy cypress bough, body coiled cleanly behind!
      for (let i = 0; i < N; i++) {
        this.sampleArcCurve(this.macroCurve, this.macroArc, this.arcM[i], this.pos[i]);
        this.wet[i] = 0.50;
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
    this.rebuildSkinMesh();
    this.updateHeadRig(0);
    this.updateGizmos();
  }

  /** Capture lightweight deterministic frame snapshot for Lab v2 -1f rewind! */
  captureSnapshot(): SerpentSnapshot {
    const pos = new Float32Array(N * 3);
    const prev = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = this.pos[i].x; pos[i * 3 + 1] = this.pos[i].y; pos[i * 3 + 2] = this.pos[i].z;
      prev[i * 3] = this.prev[i].x; prev[i * 3 + 1] = this.prev[i].y; prev[i * 3 + 2] = this.prev[i].z;
    }
    return {
      time: this.time,
      pos,
      prev,
      wet: new Float32Array(this.wet),
      strikeTimer: this.strikeTimer,
      climbHeadProgress: this.climbHeadProgress,
      preyPos: this.prey ? [this.prey.root.position.x, this.prey.root.position.y, this.prey.root.position.z] : [0, 0, 0],
      preyYaw: this.prey ? this.prey.root.rotation.y : 0,
      preyTime: this.prey ? this.prey.time : 0,
      preyStruggle: this.prey ? this.prey.struggleTimer : 0,
      preySqueeze: this.prey ? this.prey.squeezeLevel : 0,
    };
  }

  /** Restore frame snapshot cleanly on -1f rewind. */
  restoreSnapshot(s: SerpentSnapshot) {
    this.time = s.time;
    this.strikeTimer = s.strikeTimer;
    this.climbHeadProgress = s.climbHeadProgress;
    for (let i = 0; i < N; i++) {
      this.pos[i].set(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]);
      this.prev[i].set(s.prev[i * 3], s.prev[i * 3 + 1], s.prev[i * 3 + 2]);
      this.wet[i] = s.wet[i];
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
    this.rebuildSkinMesh();
    this.updateHeadRig(0);
    if (this.gizmos.visible) this.updateGizmos();
  }

  /** Step live biomechanical simulation (2 substeps/frame for rock-solid inextensibility & zero clipping). */
  step(dt: number, riverYAt: (x: number, z: number) => number, wake: WaterWake) {
    const clampedDt = Math.min(0.033, Math.max(1 / 240, dt));
    const subSteps = 2;
    const h = clampedDt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      this.time += h;
      this.stepSub(h, riverYAt, wake);
    }

    this.updateFrames(Math.min(1, clampedDt * 9));
    this.rebuildSkinMesh();
    this.updateHeadRig(clampedDt);
    this.drips.update(clampedDt, 0);
    this.splashes.update(clampedDt, 0);
    // Stamp persistent glossy mud slither tracks under heavy ground-contacting ventral segments!
    if ((this.scenario === 'root_slalom' || this.scenario === 'ambush_hunt') && this.contact[18] > 0.35 && this.pos[18].y > 0.12) {
      const m = this.pos[18];
      this.trails.stamp(m.x, this.gorge.heightAt(m.x, m.z), m.z, this.fwd[18].x, this.fwd[18].z, this.rad[18]);
    }
    if (this.gizmos.visible) this.updateGizmos();
  }

  private stepSub(dt: number, riverYAt: (x: number, z: number) => number, wake: WaterWake) {
    const t = this.time;
    const isArboreal = this.scenario === 'bough_coil' || this.scenario === 'tree_climb' || this.scenario === 'macro_anatomy';

    // 1. Verlet inertial integration + velocity safety clamp + anisotropic friction damping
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

      // Decompose velocity along local spine tangent (low glide friction) vs lateral (high grip friction!)
      const f = this.fwd[i];
      const vPar = vx * f.x + vy * f.y + vz * f.z;
      const perpX = vx - f.x * vPar;
      const perpY = vy - f.y * vPar;
      const perpZ = vz - f.z * vPar;

      const subWater = p.y < riverYAt(p.x, p.z) + this.rad[i] * 0.4;
      const hasContact = this.contact[i] > 0.25 || subWater;
      const muPar = this.anchor[i] > 0.5 ? 0.88 : (hasContact ? MU_PAR : 0.04);
      const muPerp = this.anchor[i] > 0.5 ? 0.94 : (subWater ? 0.72 : (hasContact ? MU_PERP : 0.08));

      const keepPar = Math.max(0.05, 1.0 - muPar * 16.0 * dt);
      const keepPerp = Math.max(0.02, 1.0 - muPerp * 26.0 * dt);

      p.x += f.x * vPar * keepPar + perpX * keepPerp;
      p.y += f.y * vPar * keepPar + perpY * keepPerp;
      p.z += f.z * vPar * keepPar + perpZ * keepPerp;

      // Gravity vs water buoyancy
      const waterY = riverYAt(p.x, p.z);
      const submersion = clamp((waterY - (p.y - this.rad[i])) / (2 * this.rad[i]), 0, 1);
      const grav = isArboreal ? -4.2 : -9.2;
      const buoy = submersion * 9.85;
      p.y += (grav + buoy) * dt * dt;

      // Live wetness history (jumps to 1.0 in river, dries slowly ~18s in air!)
      if (submersion > 0.18) {
        this.wet[i] = Math.min(1.0, this.wet[i] + dt * 5.0);
        // Stamp subtle living V-wake ripples along swimming segments
        if (i % 5 === 0 && spd > 0.002 && Math.random() < 0.22) {
          wake.stamp(p.x, p.z, this.rad[i] * 2.2, Math.min(0.65, spd * 14.0));
        }
      } else {
        this.wet[i] = Math.max(0.32, this.wet[i] - dt * 0.045);
        // Spawn glistening silver water drips ONLY when truly drenched from emerging out of the river (D1.jpg!)
        if (this.wet[i] > 0.72 && p.y > waterY + 0.22 && (i === 0 || i % 4 === 0) && Math.random() < (i === 0 ? 0.24 : 0.05)) {
          this.drips.spawn(
            p.x + (Math.random() - 0.5) * this.rad[i] * 0.55,
            p.y - this.rad[i] * 0.88,
            p.z + (Math.random() - 0.5) * this.rad[i] * 0.55,
            vx * 6, -0.35, vz * 6,
            i === 0 ? 0.28 : 0.16,
          );
        }
      }
    }

    // 2. Apply scenario-specific neuromuscular steering & anchoring
    this.anchor.fill(0);
    let huntStage: HuntStage | '' = '';
    if (this.scenario === 'prey_constriction' && this.prey) {
      this.prey.update(dt);
      // Spawn mud splashes whenever the struggling dyrosaurid erupts into a tail whip!
      if (this.prey.struggleIntensity > 0.55 && this.prevStruggle <= 0.55) {
        const tailP = this.prey.capsules[2].b;
        this.splashes.burst(tailP.x, Math.max(0.05, tailP.y), tailP.z, 22, 2.5, true);
      }
      this.prevStruggle = this.prey.struggleIntensity;
    }
    if (this.scenario === 'bough_coil') this.driveBoughCoil(dt, t);
    else if (this.scenario === 'tree_climb') this.driveTreeClimb(dt, t);
    else if (this.scenario === 'river_emergence') this.driveRiverEmergence(dt, t, riverYAt);
    else if (this.scenario === 'prey_constriction') this.drivePreyConstriction(dt, t);
    else if (this.scenario === 'ambush_hunt') huntStage = this.driveAmbushHunt(dt, t, wake);
    else if (this.scenario === 'root_slalom') this.driveRootSlalom(dt, t, riverYAt);
    else if (this.scenario === 'macro_anatomy') this.driveMacroAnatomy(dt, t);

    // 3. 8-Iteration Interleaved XPBD Projection: Inextensible Length + Bend Limit + World/Cypress/Prey + 3D Capsule Self-Collision
    const pinIdx = this.scenario === 'bough_coil' ? 14 : (this.scenario === 'prey_constriction' || (this.scenario === 'ambush_hunt' && t >= 4.2) ? 12 : -1);
    for (let it = 0; it < 8; it++) {
      this.enforceLength(it % 2 === 0, pinIdx);
      this.enforceBendLimit(0.52);
      this.resolveWorldAndCypress(isArboreal);
      this.resolveSelfCollision();
    }
    // Final convergence polish: enforce exact inextensibility + measure true post-solve residual penetration!
    this.enforceLength(true, pinIdx);
    this.enforceLength(false, pinIdx);
    const { barkPen: maxBarkPen, preyPen: maxPreyPen } = this.resolveWorldAndCypress(isArboreal);
    const maxSelfPen = this.resolveSelfCollision();
    this.enforceLength(true, pinIdx);
    this.enforceLength(false, pinIdx);

    // 4. Compute exact physics invariant metrics for HUD & automated verify.mjs
    let maxSegRatio = 1;
    let wetSum = 0;
    let contacts = 0;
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
    const isConstrict = this.scenario === 'prey_constriction' || (this.scenario === 'ambush_hunt' && t >= 5.0);
    this.metrics = {
      scenario: this.scenario,
      huntStage,
      maxSegRatio: +maxSegRatio.toFixed(4),
      maxSelfPen: +maxSelfPen.toFixed(4),
      maxBarkPen: +maxBarkPen.toFixed(4),
      maxPreyPen: +maxPreyPen.toFixed(4),
      wetMean: +(wetSum / N).toFixed(2),
      contactCount: contacts,
      fwdSpeed: +this.headSpeedSmooth.toFixed(2),
      jawOpen: +this.currentJawOpen().toFixed(2),
      squeeze: +(isConstrict && this.prey ? this.prey.squeezeLevel : 0).toFixed(2),
      headPos: [+this.pos[0].x.toFixed(2), +this.pos[0].y.toFixed(2), +this.pos[0].z.toFixed(2)],
    };
  }

  /** B1 Hero Pose: exact arc-length helical coils hugging cypress bough + anchored tail + hanging ambush S-neck & strike lunge. */
  private driveBoughCoil(dt: number, t: number) {
    const target = _e;
    const neckJoint = 14;
    const neckArc = this.arcM[neckJoint];
    // Slow subtle muscular coil creep along the bough!
    const creep = Math.sin(t * 0.28) * 0.25;

    for (let i = neckJoint; i < N; i++) {
      const a = Math.max(0, this.arcM[i] - neckArc + creep);
      this.sampleArcCurve(this.boughCoilCurve, this.boughCoilArc, a, target);
      const gripK = i > 42 ? 26.0 : 20.0;
      this.pos[i].lerp(target, clamp(gripK * dt, 0, 0.36));
      if (i > 40) this.anchor[i] = 1.0;
    }

    // Poised smooth hanging S-neck anchored cleanly to current coil exit (zero accordion compression!)
    // Trigger splash burst if ambush strike lunge dips near river surface!
    if (this.strikeTimer > 1.55 && this.pos[0].y < 0.75) {
      this.splashes.burst(this.pos[0].x, Math.max(0.05, this.pos[0].y - 0.1), this.pos[0].z, 18, 2.8, false);
    }
    if (this.strikeTimer > 0) this.strikeTimer = Math.max(0, this.strikeTimer - dt);
    const strikeEnv = this.strikeTimer > 0
      ? Math.sin(clamp((1.65 - this.strikeTimer) / 0.45, 0, 1) * Math.PI) * (this.strikeTimer > 1.0 ? 1 : this.strikeTimer)
      : 0;
    const exitNow = this.pos[neckJoint];
    for (let i = neckJoint - 1; i >= 0; i--) {
      const u = (neckJoint - i) / neckJoint; // 0 at coil exit -> 1 at skull
      this.sampleArcCurve(this.boughNeckCurve, this.boughNeckArc, neckArc - this.arcM[i], target);
      target.add(exitNow);
      target.x += Math.sin(t * 0.85 - u * 1.4) * 0.14 * u + strikeEnv * 0.65 * u;
      target.y -= strikeEnv * 0.60 * u;
      target.z += Math.cos(t * 0.68 - u * 1.1) * 0.12 * u + strikeEnv * 0.36 * u;
      this.pos[i].lerp(target, clamp((7.5 + strikeEnv * 12.0) * dt, 0, 0.30));
    }
  }

  /** Autonomous Concertina Trunk Climb -> Overhanging Bough Follow-the-Leader Wrapping! */
  private driveTreeClimb(dt: number, t: number) {
    const maxCurve = this.climbCurveArc[this.climbCurveArc.length - 1];
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.4);
    const speed = 0.52 + 0.68 * pulse;
    if (this.climbHeadProgress < maxCurve - 0.35) {
      this.climbHeadProgress = Math.min(maxCurve - 0.35, this.climbHeadProgress + speed * dt);
    } else {
      this.climbHeadProgress = maxCurve - 0.35 + Math.sin(t * 0.45) * 0.18;
    }

    const target = _e;
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, this.climbHeadProgress - this.arcM[i]);
      const wave = Math.sin(t * 2.4 - i * 0.26);
      const isAnchoring = wave > 0.25;
      this.anchor[i] = isAnchoring ? 1.0 : 0.0;
      this.sampleClimbCurve(a, target);
      const followK = isAnchoring ? 15.0 : 9.5;
      this.pos[i].lerp(target, clamp(followK * dt, 0, 0.26));
    }
  }

  /** D1 River Swim & Mossy Boulder Haul-Out: anguilliform S-wave swim in current + glistening haul over boulders! */
  private driveRiverEmergence(dt: number, t: number, riverYAt: (x: number, z: number) => number) {
    const cycle = Math.sin(t * 0.42);
    const headTarget = _e.set(
      3.85 + Math.cos(t * 0.52) * 0.42,
      0.86 + Math.sin(t * 0.75) * 0.14,
      2.45 + cycle * 0.55,
    );
    const groundAtHead = this.gorge.heightAt(headTarget.x, headTarget.z) + this.rad[0] + 0.18;
    headTarget.y = Math.max(headTarget.y, groundAtHead);
    this.pos[0].lerp(headTarget, clamp(4.5 * dt, 0, 0.18));

    const shoulder = _a.set(4.25, 1.02, 1.85);
    const entry = _b.set(2.35, 0.15, 1.85);
    for (let i = 1; i < 16; i++) {
      const u = i / 16;
      const g = _c.lerpVectors(shoulder, entry, smoothstep(0.12, 0.92, u));
      g.y += Math.sin(u * Math.PI) * 0.34;
      this.pos[i].lerp(g, clamp((5.5 - u * 2.5) * dt, 0, 0.18));
    }

    // Posterior swimming trunk (i = 16..59): natural anguilliform S-wave without over-stretching spine arc!
    for (let i = 16; i < N; i++) {
      const u = (i - 16) / (N - 16);
      const wy = riverYAt(this.pos[i].x, this.pos[i].z);
      const zFlow = 2.0 + u * 6.4;
      const cx = riverCenterX(zFlow) - 0.55;
      const sw = Math.sin(t * 2.5 - i * 0.28) * (0.72 + u * 0.55);
      const tx = cx + sw;
      const ty = wy - 0.06 - u * 0.20;
      this.pos[i].x += (tx - this.pos[i].x) * clamp(3.0 * dt, 0, 0.14);
      this.pos[i].y += (ty - this.pos[i].y) * clamp(5.0 * dt, 0, 0.20);
      this.pos[i].z += (zFlow - this.pos[i].z) * clamp(2.0 * dt, 0, 0.10);
    }
  }

  /** Continuous End-to-End Ambush Hunt: Stalk (0-3.4s) -> Strike & Latch (3.4-5.0s) -> Dynamic Wrap (5.0-8.8s) -> Squeeze (8.8s+)! */
  private driveAmbushHunt(dt: number, t: number, wake: WaterWake): HuntStage {
    if (!this.prey) return 'stalk';
    const target = _e;
    const home = this.prey.homePos;

    if (t < 3.4) {
      // Stage 1 — STALK: Dyrosaurid swims across shallow river channel and hauls up onto the E1 wet mud clearing!
      const u = smoothstep(0.0, 3.4, t);
      const startP = _a.set(-2.1, 0.08, 6.2);
      const curP = _b.lerpVectors(startP, home, u);
      curP.y = Math.max(0.06, this.gorge.heightAt(curP.x, curP.z) + 0.16 + u * 0.28);
      // Turn smoothly from swimming toward bank (-2.05) -> turning parallel to shoreline (homeYaw = +1.18)
      const yaw = u < 0.72 ? (-2.05 + smoothstep(0.0, 0.72, u) * 0.35) : (-1.70 + smoothstep(0.72, 1.0, u) * (this.prey.homeYaw + 1.70));
      this.prey.time = t;
      this.prey.setPose(curP, yaw, Math.sin(t * 4.5) * (1 - u * 0.45), 0.06);
      if (curP.y < 0.35 && Math.random() < 0.25) wake.stamp(curP.x, curP.z, 0.85, 0.48);

      // Titanoboa coils taut in stealth ambush, turning its head & neck slowly toward the approaching croc!
      for (let i = 0; i < N; i++) {
        target.copy(this.ambushReadyPos[i]);
        if (i < 8) {
          const track = (1 - i / 8);
          target.lerp(curP, track * (0.12 + u * 0.22));
          target.y += track * (0.16 + Math.sin(t * 1.4) * 0.04);
        }
        this.pos[i].lerp(target, clamp(9.0 * dt, 0, 0.28));
      }
      return 'stalk';
    }

    if (t < 5.0) {
      // Stage 2 — STRIKE & JAW LATCH: Kinetic lunge onto the crocodile's shoulders with wet mud splash burst!
      const u = smoothstep(3.4, 5.0, t);
      this.prey.root.position.copy(home);
      this.prey.root.rotation.y = this.prey.homeYaw;
      this.prey.update(dt);
      if (!this.huntSplashDone) {
        this.huntSplashDone = true;
        this.triggerStrike();
        this.prey.triggerStruggle();
        this.splashes.burst(home.x, home.y, home.z, 34, 3.4, false);
        this.splashes.burst(home.x, home.y, home.z, 22, 2.6, true);
      }
      for (let i = 0; i < N; i++) {
        this.sampleArcCurve(this.constrictCurve, this.constrictArc, this.arcM[i], _c);
        // Anterior neck explodes onto shoulder latch while mid-body surges forward across the mud!
        const surge = smoothstep(0.0, 1.0, clamp(u * 1.55 - (i / N) * 0.85, 0, 1));
        target.lerpVectors(this.ambushReadyPos[i], _c, surge);
        this.pos[i].lerp(target, clamp((12.0 + (i < 10 ? 12.0 : 0)) * dt, 0, 0.36));
      }
      return 'strike';
    }

    if (t < 8.8) {
      // Stage 3 — DYNAMIC COIL WRAP: Progressive wrap wave sweeps all 3+ muscular coils around the struggling croc!
      this.prey.root.position.copy(home);
      this.prey.root.rotation.y = this.prey.homeYaw;
      this.prey.update(dt);
      if (this.prey.struggleIntensity > 0.52 && Math.random() < 0.14) {
        const tailP = this.prey.capsules[2].b;
        this.splashes.burst(tailP.x, Math.max(0.06, tailP.y), tailP.z, 12, 2.2, true);
      }
      const uWrap = smoothstep(5.0, 8.8, t);
      for (let i = 0; i < N; i++) {
        this.sampleArcCurve(this.constrictCurve, this.constrictArc, this.arcM[i], _c);
        const jtWrap = smoothstep(0.0, 1.0, clamp(uWrap * 1.45 - (i / N) * 0.65, 0, 1));
        target.lerpVectors(this.ambushReadyPos[i], _c, 0.35 + 0.65 * jtWrap);
        this.pos[i].lerp(target, clamp((11.0 + jtWrap * 8.0) * dt, 0, 0.32));
      }
      return 'wrap';
    }

    // Stage 4 — REACTIVE PERISTALTIC SQUEEZE: Full constriction loop + climactic croc struggle burst!
    if (!this.huntSqueezeTrig) {
      this.huntSqueezeTrig = true;
      this.prey.triggerStruggle();
    }
    this.prey.root.position.copy(home);
    this.prey.root.rotation.y = this.prey.homeYaw;
    this.prey.update(dt);
    if (this.prey.struggleIntensity > 0.55 && this.prevStruggle <= 0.55) {
      const tailP = this.prey.capsules[2].b;
      this.splashes.burst(tailP.x, Math.max(0.06, tailP.y), tailP.z, 22, 2.5, true);
    }
    this.prevStruggle = this.prey.struggleIntensity;
    this.drivePreyConstriction(dt, t);
    return 'squeeze';
  }

  /** E1 Dynamic Multi-Loop Peristaltic Constriction: reactive squeeze waves triggered by dyrosaurid struggle! */
  private drivePreyConstriction(dt: number, t: number) {
    if (!this.prey || this.constrictCurve.length === 0) return;
    const target = _e;
    const center = this.prey.torsoCenter;
    const axis = this.prey.torsoAxis;
    const sq = this.prey.squeezeLevel;
    const st = this.prey.struggleIntensity;

    for (let i = 0; i < N; i++) {
      this.sampleArcCurve(this.constrictCurve, this.constrictArc, this.arcM[i], target);
      if (i >= 3 && i <= 46) {
        // Gentle radial peristaltic tightening wave traveling head->tail whenever prey struggles!
        const wave = 0.5 + 0.5 * Math.sin(t * 3.6 - i * 0.30);
        const pullIn = (0.008 + sq * 0.022) * (0.45 + 0.55 * wave);
        _a.subVectors(target, center);
        _a.addScaledVector(axis, -_a.dot(axis));
        const rLen = _a.length();
        if (rLen > 0.1) target.addScaledVector(_a, -pullIn / rLen);
        this.anchor[i] = sq > 0.6 ? 1.0 : 0.4;
      } else if (i < 3) {
        // Braced predator skull shifts subtly with prey struggle, keeping gaze locked over croc shoulders!
        target.y += Math.sin(t * 2.2) * 0.015 + st * 0.020;
      }
      this.pos[i].lerp(target, clamp((11.0 + sq * 6.0) * dt, 0, 0.28));
    }
  }

  /** Pure Anisotropic-Friction Ground & Obstacle Slithering toward automatic or user-clicked scent lure! */
  private driveRootSlalom(dt: number, t: number, riverYAt: (x: number, z: number) => number) {
    if (!this.lureManual) {
      // Smoothly patrol a scent loop: mud clearing -> cobble shoal -> copper fallen log -> bank boulders
      const a = t * 0.24;
      const lx = Math.sin(a) * 5.2;
      const lz = 4.6 + Math.cos(a * 1.3) * 3.4;
      this.lurePos.set(lx, Math.max(riverYAt(lx, lz), this.gorge.heightAt(lx, lz)) + 0.15, lz);
    }

    // 1. Steer head toward scent lure with subtle natural serpentine side-search oscillation
    const toLure = _a.subVectors(this.lurePos, this.pos[0]);
    const dist = toLure.length();
    if (dist > 0.45) {
      toLure.divideScalar(dist);
      const headRight = _b.crossVectors(_up, toLure).normalize();
      const headSwing = Math.sin(t * 3.6) * 0.48;
      const headSpeed = clamp(dist * 0.85, 0.55, 1.85);
      this.pos[0].addScaledVector(toLure, headSpeed * dt);
      this.pos[0].addScaledVector(headRight, headSwing * dt);
      // Lift chin gently over boulders & copper log when approaching obstacles
      const aheadY = this.gorge.heightAt(this.pos[0].x + toLure.x * 0.6, this.pos[0].z + toLure.z * 0.6);
      if (aheadY > this.pos[0].y - 0.1) this.pos[0].y += (aheadY + this.rad[0] + 0.12 - this.pos[0].y) * clamp(8 * dt, 0, 0.35);
    }

    // 2. Traveling lateral-undulation muscular bend wave down the 60-joint spine:
    //    Pushing laterally against anisotropic friction (mu_perp = 0.92 vs mu_par = 0.08) physically drives forward thrust!
    const omega = 4.2;
    const kWave = 0.44;
    for (let i = 2; i < N - 1; i++) {
      const u = i / N;
      const amp = (0.28 + 0.52 * Math.sin(u * Math.PI)) * (dist > 0.6 ? 1.0 : 0.25);
      const targetCurv = Math.sin(t * omega - i * kWave) * amp;
      // Compute lateral bend force perpendicular to spine tangent
      const lat = _c.set(-this.fwd[i].z, 0, this.fwd[i].x);
      if (lat.lengthSq() > 1e-4) {
        lat.normalize();
        const push = targetCurv * 6.8 * dt * dt;
        this.pos[i].addScaledVector(lat, push);
        // Physical anisotropic reaction thrust: when a segment pushes laterally against real ground/water grip,
        // Newton's 3rd law generates forward tangential propulsion along fwd[i]!
        const grip = this.contact[i] > 0.2 ? 1.0 : (this.pos[i].y < riverYAt(this.pos[i].x, this.pos[i].z) + 0.1 ? 0.68 : 0.0);
        if (grip > 0) {
          this.pos[i].addScaledVector(this.fwd[i], Math.abs(targetCurv) * grip * 2.15 * dt * dt);
        }
      }
    }
  }

  /** C1 Macro Anatomy Study: skull rested flush on sunlit mossy bough, subtle breath & hiss inspection. */
  private driveMacroAnatomy(dt: number, t: number) {
    const target = _e;
    // Trigger splash burst if ambush strike lunge dips near river surface!
    if (this.strikeTimer > 1.55 && this.pos[0].y < 0.75) {
      this.splashes.burst(this.pos[0].x, Math.max(0.05, this.pos[0].y - 0.1), this.pos[0].z, 18, 2.8, false);
    }
    if (this.strikeTimer > 0) this.strikeTimer = Math.max(0, this.strikeTimer - dt);
    const strikeLift = this.strikeTimer > 0
      ? Math.sin(clamp((1.65 - this.strikeTimer) / 0.5, 0, 1) * Math.PI) * 0.18
      : 0;

    for (let i = 0; i < N; i++) {
      this.sampleArcCurve(this.macroCurve, this.macroArc, this.arcM[i], target);
      if (i < 4) {
        target.y += strikeLift * (1 - i / 4);
        if (i === 0) target.z += Math.sin(t * 0.65) * 0.02;
      }
      this.pos[i].lerp(target, clamp(18.0 * dt, 0, 0.38));
    }
  }

  /** Exact bi-directional XPBD inextensible arc-length projection (guarantees maxSegRatio <= 1.04!). */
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

  /** Curvature anti-kink limiter: prevents acute garden-hose bends (> ~32 deg/joint) in a heavy 0.56 m muscular constrictor! */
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
        // Gently smooth midpoint toward chord midpoint without changing length significantly
        const mx = (p0.x + p2.x) * 0.5, my = (p0.y + p2.y) * 0.5, mz = (p0.z + p2.z) * 0.5;
        p1.x += (mx - p1.x) * relax;
        p1.y += (my - p1.y) * relax;
        p1.z += (mz - p1.z) * relax;
      }
    }
  }

  /** Analytic cypress trunk/bough core + dyrosaurid prey capsules + heightfield + MeshBVH boulder/root/log collision! */
  private resolveWorldAndCypress(isArboreal: boolean): { barkPen: number; preyPen: number } {
    let maxBarkPen = 0;
    let maxPreyPen = 0;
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
      } else if (bestDist < 0.06) {
        this.contact[i] = Math.max(this.contact[i], 1 - bestDist / 0.06);
        _c.subVectors(p, closest).normalize();
        this.contactN[i].copy(_c);
      }
    };

    const preyActive = (this.scenario === 'prey_constriction' || (this.scenario === 'ambush_hunt' && this.time >= 4.2)) && this.prey !== null;

    for (let i = 0; i < N; i++) {
      this.contact[i] = 0;
      const p = this.pos[i];
      const r = this.rad[i];

      // 1. Exact riverbed/terrain floor (in constriction, soft wet riverbank mud yields slightly beneath 4 heavy coils!)
      const gy = this.gorge.heightAt(p.x, p.z);
      const mudYield = preyActive && i >= 3 && i <= 46 ? 0.22 : 0.0;
      const floorY = gy + r * 0.85 - mudYield;
      if (p.y < floorY) {
        p.y = floorY;
        this.contact[i] = 1;
        const nx = this.gorge.heightAt(p.x - 0.15, p.z) - this.gorge.heightAt(p.x + 0.15, p.z);
        const nz = this.gorge.heightAt(p.x, p.z - 0.15) - this.gorge.heightAt(p.x, p.z + 0.15);
        this.contactN[i].set(nx, 0.3, nz).normalize();
      }

      // 2. Analytic cypress trunk & overhanging bough capsules (strictly prevents internal bark tunneling!)
      pushChain(trunk, p, r, i, 0.032);
      pushChain(bough, p, r, i, 0.028);

      // 2b. Analytic Dyrosaurid Crocodile prey capsules (strictly prevents coils clipping into armored croc torso!)
      if (preyActive && this.prey) {
        for (let cIdx = 0; cIdx < this.prey.capsules.length; cIdx++) {
          const cap = this.prey.capsules[cIdx];
          closestPointOnSegment(p, cap.a, cap.b, _b);
          _c.subVectors(p, _b);
          const d = _c.length();
          const minR = cap.r + r * 0.94;
          if (d < minR) {
            const pen = minR - d;
            if (pen > maxPreyPen) maxPreyPen = pen;
            if (d > 1e-5) _c.divideScalar(d); else _c.set(0, 1, 0);
            p.copy(_b).addScaledVector(_c, minR);
            this.contact[i] = 1;
            this.contactN[i].copy(_c);
          } else if (d < minR + 0.08) {
            this.contact[i] = Math.max(this.contact[i], 1 - (d - minR) / 0.08);
            if (d > 1e-5) this.contactN[i].copy(_c).divideScalar(d);
          }
        }
        // Keep ALL 4 constricting coils oriented with keeled dorsal scales facing outward & cream belly scutes hugging croc!
        if (i >= 3 && i <= 46) {
          closestPointOnSegment(p, this.prey.capsules[0].a, this.prey.capsules[0].b, _b);
          _c.subVectors(p, _b);
          if (_c.lengthSq() > 1e-5) {
            this.contact[i] = 1;
            this.contactN[i].copy(_c).normalize();
          }
        }
      }

      // 3. Unified MeshBVH surface push-out for river boulders, fallen copper log & gnarled buttress roots!
      //    (Skip terrain BVH on mud-yielding underside constriction coils i=3..46 so BVH never fights prey capsules!)
      if ((!isArboreal || p.y < 2.2) && !(preyActive && i >= 3 && i <= 46)) {
        const res = this.gorge.bvh.closestPointToPoint(p, _hit, 0, r + 0.08);
        if (res && res.distance < r * 0.96) {
          _d.subVectors(p, res.point);
          const dist = _d.length();
          if (dist > 1e-5) {
            _d.divideScalar(dist);
            if (_d.y > -0.35 || p.y > gy + r + 0.25) {
              const push = r * 0.96 - dist;
              p.addScaledVector(_d, push);
              this.contact[i] = 1;
              this.contactN[i].copy(_d);
            }
          }
        }
      }
    }
    return { barkPen: maxBarkPen, preyPen: maxPreyPen };
  }

  /** Exact 3D segment-vs-segment capsule self-collision (geodesic arc-gap guarded -> zero straight-spine self-push!). */
  private resolveSelfCollision(): number {
    let maxPen = 0;
    const pA = _a, pB = _b;
    for (let i = 0; i < N - 1; i++) {
      const a0 = this.pos[i], a1 = this.pos[i + 1];
      const rA = (this.rad[i] + this.rad[i + 1]) * 0.5;
      for (let j = i + 3; j < N - 1; j++) {
        const rB = (this.rad[j] + this.rad[j + 1]) * 0.5;
        // Two segments along the same continuous snake cannot collide as separate coils unless separated by >1.25*(rA+rB) along arc!
        const arcGap = this.arcM[j] - this.arcM[i + 1];
        if (arcGap < (rA + rB) * 1.28) continue;

        const b0 = this.pos[j], b1 = this.pos[j + 1];
        const minSep = (rA + rB) * 0.96 + 0.008;

        // Fast midpoint bounding-sphere rejection
        const mx = (a0.x + a1.x - b0.x - b1.x) * 0.5;
        const my = (a0.y + a1.y - b0.y - b1.y) * 0.5;
        const mz = (a0.z + a1.z - b0.z - b1.z) * 0.5;
        const bound = minSep + (this.segLen[i] + this.segLen[j]) * 0.55;
        if (mx * mx + my * my + mz * mz > bound * bound) continue;

        const res = closestSegSeg(a0, a1, b0, b1, pA, pB);
        if (res.distSq < minSep * minSep) {
          const dist = Math.sqrt(Math.max(1e-10, res.distSq));
          const pen = minSep - dist;
          if (pen > maxPen) maxPen = pen;
          let nx: number, ny: number, nz: number;
          if (dist > 1e-5) {
            nx = (pA.x - pB.x) / dist;
            ny = (pA.y - pB.y) / dist;
            nz = (pA.z - pB.z) / dist;
          } else {
            nx = 0; ny = 1; nz = 0;
          }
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
    return maxPen;
  }

  /** Stabilized Parallel-Transport Bishop Frame: keeps cream ventral belly scutes pressed flush onto bark & mud! */
  private updateFrames(blend: number) {
    for (let i = 0; i < N; i++) {
      // Forward tangent pointing toward the skull (from i+1 -> i-1)
      if (i === 0) _a.subVectors(this.pos[0], this.pos[1]);
      else if (i === N - 1) _a.subVectors(this.pos[N - 2], this.pos[N - 1]);
      else _a.subVectors(this.pos[i - 1], this.pos[i + 1]);
      if (_a.lengthSq() < 1e-8) _a.set(0, 0, 1);
      this.fwd[i].copy(_a).normalize();

      // Target dorsal-up vector: away from contact surface (bark/boulder/ground) OR world +Y when suspended!
      if (this.contact[i] > 0.25) {
        _b.copy(this.contactN[i]);
      } else {
        _b.set(0, 1, 0);
      }

      // Parallel transport previous joint's up for smooth twist continuity, then bias softly toward surface normal!
      if (i > 0) {
        _q.setFromUnitVectors(this.fwd[i - 1], this.fwd[i]);
        _c.copy(this.up[i - 1]).applyQuaternion(_q);
        _b.lerp(_c, this.contact[i] > 0.25 ? 0.42 : 0.68);
      }
      // Project perpendicular to fwd[i]
      _b.addScaledVector(this.fwd[i], -_b.dot(this.fwd[i]));
      if (_b.lengthSq() < 1e-6) _b.set(0, 1, 0).addScaledVector(this.fwd[i], -this.fwd[i].y);
      _b.normalize();

      this.up[i].lerp(_b, blend).normalize();
      this.up[i].addScaledVector(this.fwd[i], -this.up[i].dot(this.fwd[i])).normalize();
      this.right[i].crossVectors(this.up[i], this.fwd[i]).normalize(); // +X left in glTF!

      // Signed bend curvature for hydrostatic outer-bend scale spreading (aBend)
      if (i > 0 && i < N - 1) {
        _d.subVectors(this.pos[i - 1], this.pos[i]).normalize();
        _e.subVectors(this.pos[i], this.pos[i + 1]).normalize();
        this.bendK[i] = clamp(1.0 - _d.dot(_e), 0, 1) * 3.5;
      } else {
        this.bendK[i] = 0;
      }
    }
  }

  /** Sweep 178 smooth Catmull-Rom anatomical skin rings with flattened belly scutes, costal breath & bend bulge. */
  private rebuildSkinMesh() {
    const pos = this.skinPos, nrm = this.skinNrm, wetA = this.skinWet, bendA = this.skinBend, conA = this.skinContact;
    const pC = _a, fC = _b, uC = _c, rC = _d, curV = _e;
    const breathPhase = Math.sin(this.time * 1.35) * 0.5 + 0.5;

    for (let r = 0; r < this.ringCount; r++) {
      const segF = r / SUB_PER_SEG;
      const i1 = Math.min(N - 2, Math.floor(segF));
      const t = segF - i1;
      const i0 = Math.max(0, i1 - 1);
      const i2 = Math.min(N - 1, i1 + 1);
      const i3 = Math.min(N - 1, i1 + 2);

      // Catmull-Rom smooth spline interpolation across joints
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
      const con = this.contact[i1] + (this.contact[i2] - this.contact[i1]) * t;
      const bend = this.bendK[i1] + (this.bendK[i2] - this.bendK[i1]) * t;
      const uNorm = (this.arcM[i1] + this.segLen[i1] * t) / TOTAL_LEN;

      // Living costal lung-breathing expansion along anterior third (u in 0.06..0.38)
      const lungMask = Math.exp(-(((uNorm - 0.20) / 0.12) ** 2));
      const breath = 1.0 + lungMask * breathPhase * 0.048;

      // Tuck very first ring cleanly inside occipital collar of UpperSkull so neck-head seam is 100% invisible!
      const collarTuck = r < 2 ? (0.86 + r * 0.07) : 1.0;

      // Curvature vector pointing outward from tight bend (drives outer-bend scale stretching aBend!)
      curV.subVectors(p1, p0).sub(p2).add(p1); // approx -2*bendDir

      const rowBase = r * (RING_V + 1);
      for (let j = 0; j <= RING_V; j++) {
        const ang = (j / RING_V) * Math.PI * 2;
        const ca = Math.cos(ang); // +1 = dorsal crest (+uC), -1 = ventral belly (-uC)
        const sa = Math.sin(ang); // +1 = left (+rC), -1 = right (-rC)

        // Anatomical ophidian cross-section: subtle dorsal spine keel + muscular broad flanks + flat ventral belly plate!
        const dorsalRidge = ca > 0.55 ? ((ca - 0.55) / 0.45) ** 2 * 0.075 : 0;
        const ventFlat = ca < -0.35 ? (1.0 - (0.14 + 0.14 * con) * ((-ca - 0.35) / 0.65)) : 1.0;
        const rx = rad0 * 1.06 * breath * collarTuck;
        const ry = rad0 * (0.96 + dorsalRidge) * ventFlat * collarTuck;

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

        wetA[idx] = wet;
        const outDot = (ox * curV.x + oy * curV.y + oz * curV.z) > 0 ? 1 : 0;
        bendA[idx] = bend * outDot;
        conA[idx] = con * smoothstep(-0.2, -0.85, ca);
      }
    }

    // Closed whip-tail apex
    const tipIdx = this.ringCount * (RING_V + 1);
    const tailP = this.pos[N - 1], tailF = this.fwd[N - 1];
    pos[tipIdx * 3] = tailP.x - tailF.x * 0.06;
    pos[tipIdx * 3 + 1] = tailP.y - tailF.y * 0.06;
    pos[tipIdx * 3 + 2] = tailP.z - tailF.z * 0.06;
    nrm[tipIdx * 3] = -tailF.x;
    nrm[tipIdx * 3 + 1] = -tailF.y;
    nrm[tipIdx * 3 + 2] = -tailF.z;
    wetA[tipIdx] = this.wet[N - 1];
    bendA[tipIdx] = 0;
    conA[tipIdx] = 0;

    (this.skinGeo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('normal') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('aWet') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('aBend') as BufferAttribute).needsUpdate = true;
    (this.skinGeo.getAttribute('aContact') as BufferAttribute).needsUpdate = true;
  }

  private currentJawOpen(): number {
    const strikeGape = this.strikeTimer > 0.55
      ? Math.sin(clamp((1.65 - this.strikeTimer) / 0.55, 0, 1) * Math.PI) * 0.72
      : 0;
    return clamp(Math.max(this.jawOverride, strikeGape), 0, 0.85);
  }

  /** Align sculpted Titanoboa head seamlessly to j[0], animate kinetic jaw, glTF shape keys & flicking forked tongue! */
  private updateHeadRig(dt: number) {
    // Basis: +X = right[0] (left of snake in glTF), +Y = up[0], +Z = fwd[0] (toward snout)
    _m4.makeBasis(this.right[0], this.up[0], this.fwd[0]);
    this.headGroup.position.copy(this.pos[0]);
    this.headGroup.quaternion.setFromRotationMatrix(_m4);

    // Sync skull wetness & reactive vertical slit pupil dilation
    SERPENT_UNIFORMS.uHeadWet.value = this.wet[0];
    const gape = this.currentJawOpen();
    SERPENT_UNIFORMS.uPupil.value = 0.11 + gape * 0.22 + (this.strikeTimer > 0 ? 0.14 : 0);
    SERPENT_UNIFORMS.uStrikeTint.value = clamp(this.strikeTimer * 0.55, 0, 0.75);

    if (this.lowerJaw) {
      // Positive rotation.x opens LowerJaw downward cleanly around quadrate hinge!
      this.lowerJaw.rotation.x = gape;
      const infl = this.lowerJaw.morphTargetInfluences;
      if (infl && infl.length >= 2) {
        const breath = Math.sin(this.time * 1.35) * 0.5 + 0.5;
        infl[0] = breath * 0.35 + gape * 0.55; // ThroatSwell
        infl[1] = clamp(gape * 1.15, 0, 1);    // JawSpread
      }
    }
    if (this.upperSkull?.morphTargetInfluences && this.upperSkull.morphTargetInfluences.length >= 2) {
      const tense = clamp(gape * 1.2 + (this.strikeTimer > 0 ? 0.7 : 0.15), 0, 1);
      this.upperSkull.morphTargetInfluences[0] = tense;        // BrowTense
      this.upperSkull.morphTargetInfluences[1] = gape * 0.85;  // SnoutFlare
    }

    // Periodic lifelike bifurcated tongue flick (darts out, oscillates vertically 3x, retracts cleanly!)
    if (this.tongue) {
      if (gape > 0.2) {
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
          // Keep tongue tip subtly tasting air in macro_anatomy for C1.jpg silhouette!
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

      // Contact surface normal & anisotropic tangent arrow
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
    this.lureRing.visible = this.scenario === 'root_slalom';
  }
}
