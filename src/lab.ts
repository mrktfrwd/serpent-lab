import { FreeRoam } from './sim/free_roam';
/**
 * SERPENT LAB — Milestone 5 Hyper-Realism Paleocene Titanoboa Biomechanics Studio
 *
 * Milestone 5 Additions:
 *   - Dynamic hero-fitted directional shadow frustum (sub-centimeter macro shadows in C1, 3x sharper coils in E1/B1!)
 *   - Half-res Planar River Mirror Reflections + Depth-Aware 35mm Wildlife Bokeh DoF (autofocused w/ Aperture slider!)
 *   - Upgraded C1/B1/D1/E1 documentary camera framing & full M5 headless inspection API
 */
import './lab_styles.css';
import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, FloatType, Group,
  HemisphereLight, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PerspectiveCamera, PMREMGenerator, Raycaster, Scene, SphereGeometry, Vector2, Vector3,
} from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { Renderer } from './core/render';
import { hdrSkyMean, makeEnvSky, makeSky, SKY } from './world/sky';
import { loadScans, WORLD } from './world/materials';
import { buildGorgeArena } from './world/gorge';
import { WORLD_CENTER, worldSdf } from './world/world_bounds';
import { makeCanopyFall } from './world/fall';
import { makeFootprints } from './world/prints';
import { River, riverCenterX, WATER, waterLevelAt } from './water/river';
import { FALLS_PLUNGE, fallsSheetStats, makeFallsWater } from './world/falls';
import { FALLS, fallsWorld, FALLS_H, RAMP } from './water/falls_field';
import { WaterWake } from './water/wake';
import { Titanoboa, type SerpentScenario } from './sim/serpent';
import { DyrosauridPrey } from './sim/dyrosaurid';
import { RiverBird } from './sim/river_bird';
import { Phenacodus, PhenacodusDirector } from './sim/phenacodus';
import { restoreState, snapState } from './sim/state_snap';
import { Walker } from './walk';
import { Soundscape } from './audio';
import { OrbWebs, type WebSpec } from './world/orb_web';
import { installShadowCascade } from './core/cascade';
import { Menu, type LabItem, type LabTab, type Quality } from './ui/menu';
installShadowCascade();   // near + far sun shadow cascades (before any material compiles)

const ENV_SKY_MEAN = 0.22;
const Q = new URLSearchParams(location.search);
const EXPLORER = document.documentElement.dataset.mode === 'explorer';
const TEST = Q.has('test');
const CLEAN = Q.has('clean');

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ui = document.getElementById('lab-ui')!;
if (CLEAN) ui.classList.add('clean');

// ------------------------------------------------------------------ renderer, sky & lighting
const R = new Renderer(canvas, TEST);
const gl = R.gl;
R.msaa = Q.get('msaa') === '0' ? 0 : 4;

const world = new Scene(), water = new Scene(), fx = new Scene();
const baseSunDir = SKY.uSunDir.value.clone().normalize();
const baseSunAz = Math.atan2(baseSunDir.x, baseSunDir.z);
const baseSunEl = Math.asin(Math.max(-0.99, Math.min(0.99, baseSunDir.y)));
WORLD.uSunDir.value.copy(SKY.uSunDir.value);
const sky = makeSky();
world.add(sky);

{
  const hdr = await new HDRLoader().setDataType(FloatType).loadAsync(new URL('hdr/overcast.hdr', document.baseURI).href);
  const envScene = new Scene();
  envScene.add(makeEnvSky(hdr, ENV_SKY_MEAN / hdrSkyMean(hdr)));
  const pm = new PMREMGenerator(gl);
  world.environment = pm.fromScene(envScene, 0, 0.1, 2000).texture;
  pm.dispose();
  hdr.dispose();
}
await loadScans(Math.min(16, gl.capabilities.getMaxAnisotropy()));
world.environmentIntensity = 0.86;

const sun = new DirectionalLight(new Color(1.0, 0.91, 0.72), 3.25);
sun.position.copy(SKY.uSunDir.value).multiplyScalar(80);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 10, far: 180 });
sun.shadow.bias = -0.00035;
sun.shadow.normalBias = 0.024;
world.add(sun, sun.target);
// far cascade: same sun, adds no light, only a wide shadow map that light 0 falls back to outside its tight frustum
const sunFar = new DirectionalLight(new Color(1, 1, 1), 0);
sunFar.castShadow = true;
sunFar.shadow.mapSize.set(2048, 2048);
Object.assign(sunFar.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 10, far: 180 });
sunFar.shadow.bias = -0.00035;
sunFar.shadow.normalBias = 0.045;
world.add(sunFar, sunFar.target);

const hemi = new HemisphereLight(new Color(0.58, 0.66, 0.60), new Color(0.10, 0.12, 0.08), 0.56);
world.add(hemi);

const studioAmb = new AmbientLight(new Color(0.75, 0.84, 0.80), 0.08);
const studioFill = new DirectionalLight(new Color(0.84, 0.90, 0.88), 0);
studioFill.position.set(-22, 18, 24);
world.add(studioAmb, studioFill);

// ------------------------------------------------------------------ gorge arena, river, dyrosaurid prey & live Titanoboa
const gorge = await buildGorgeArena();
world.add(gorge.root);
const riverBird = new RiverBird();
world.add(riverBird.group);
let birdFollow = false;
fx.add(gorge.motes);
// leaves and needles drifting down out of the canopy around the walker
const canopyFall = makeCanopyFall();
fx.add(canopyFall.mesh);
const prints = makeFootprints();
fx.add(prints.mesh);
let printSide = 1;
const _pn = new Vector3();

// Dew-beaded orb webs (from ARACHNID LAB's silk) hung between real horsetail stems on the banks
const orbWebs = (() => {
  const stems = gorge.occluders.filter((o) => o.r > 0.1 && o.r < 0.14 && o.y1 - o.y0 > 0.9);
  const specs: WebSpec[] = [];
  for (let i = 0; i < stems.length && specs.length < 7; i++) {
    const a = stems[(i * 37) % stems.length];
    if (specs.some((w) => Math.hypot(w.c.x - a.x, w.c.z - a.z) < 5)) continue;
    const b = stems.find((o) => o !== a && Math.hypot(o.x - a.x, o.z - a.z) > 0.6 && Math.hypot(o.x - a.x, o.z - a.z) < 1.3);
    if (!b) continue;
    // only at the edge of a stand: open air on both faces of the web (inside a clump it vanished among the stems)
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, dx = b.x - a.x, dz = b.z - a.z, dl = Math.hypot(dx, dz);
    const nx = -dz / dl, nz = dx / dl;
    const blocked = (sgn: number) => stems.some((o) => o !== a && o !== b && Math.hypot(o.x - (mx + nx * sgn * 0.6), o.z - (mz + nz * sgn * 0.6)) < 0.45);
    if (blocked(1) && blocked(-1)) continue;
    const face = blocked(1) ? -1 : 1;   // the open face looks out of the stand
    const ya = gorge.heightAt(a.x, a.z), yb = gorge.heightAt(b.x, b.z);
    const c = new Vector3((a.x + b.x) / 2, (ya + yb) / 2 + 0.75, (a.z + b.z) / 2);
    const d = new Vector3(b.x - a.x, 0, b.z - a.z);
    const span = d.length();
    specs.push({ c, n: new Vector3(-d.z, 0, d.x).normalize().multiplyScalar(face), r: Math.min(0.34, span * 0.42),
      anchors: [new Vector3(a.x, ya + 1.05, a.z), new Vector3(b.x, yb + 0.95, b.z), new Vector3(a.x, ya + 0.35, a.z), new Vector3(b.x, yb + 0.45, b.z)] });
  }
  return new OrbWebs(specs);
})();
fx.add(orbWebs.group);

const river = new River(84, 144);
water.add(river.mesh);
const falls = makeFallsWater();
water.add(falls.sheet);
fx.add(falls.mist);
const wake = new WaterWake();

const crocPos = new Vector3(-5.7, gorge.heightAt(-5.7, 4.3) + 0.42, 4.3);
const prey = new DyrosauridPrey(crocPos, 1.18);
await prey.load({ groundY: (x, z) => gorge.heightAt(x, z), surfaceY: (x, z) => gorge.surfaceTopAt(x, z), waterY: () => 0 });
world.add(prey.root);

// Phenacodus (first mammal): visible / simulated only in the phenacodus_run scenario
const phen = new Phenacodus({
  groundY: (x, z) => gorge.heightAt(x, z), surfaceY: (x, z) => gorge.surfaceTopAt(x, z), waterY: () => 0,
});
phen.group.visible = false;
world.add(phen.group);
R.reflSkip.push(phen.fur);
const _furV = new Vector3();
const phenDirector = new PhenacodusDirector(phen);
let phenFollow = true;

const serpent = new Titanoboa(gorge, prey);
await serpent.loadHead();
// Walk / explore free roam: every animal out at once (pause menu > Walk > World)
const roam = new FreeRoam(serpent, prey, phen, riverBird, (x, z) => gorge.heightAt(x, z), (x, z) => gorge.surfaceTopAt(x, z));
let roamPrev: SerpentScenario = 'bough_coil';
let roamApplying = false;
function setFreeRoam(on: boolean) {
  if (on === roam.enabled) return;
  roamApplying = true;
  if (on) {
    roamPrev = serpent.scenario;
    applyScenario('root_slalom', false);
    roam.start();
    birdFollow = false; phenFollow = false;
  } else {
    roam.stop();
    applyScenario(roamPrev, false);
  }
  roamApplying = false;
  refreshUI();
}
world.add(serpent.root);
fx.add(serpent.drips.mesh, serpent.trails.mesh, serpent.splashes.mesh, serpent.gizmos, gorge.islandMist.mesh);

const camera = new PerspectiveCamera(52, 1, 0.06, 900);
world.add(camera);

// ------------------------------------------------------------------ Walk mode (street-view, human scale)
const walkCaps: { a: Vector3; b: Vector3; r: number }[] = [];
const capPool: { a: Vector3; b: Vector3; r: number }[] = [];
const cap = (k: number) => (capPool[k] ??= { a: new Vector3(), b: new Vector3(), r: 0.1 });
let walkCapsFrame = -1;
function creatureCaps() {
  if (walkCapsFrame === frameNum && walkCaps.length) return walkCaps;
  walkCapsFrame = frameNum;
  walkCaps.length = 0;
  let k = 0;
  for (let i = 0; i + 1 < serpent.pos.length; i++) {
    const c = cap(k++); c.a.copy(serpent.pos[i]); c.b.copy(serpent.pos[i + 1]); c.r = serpent.rad[i]; walkCaps.push(c);
  }
  if (prey.root.visible) for (const pc of prey.capsules) { const c = cap(k++); c.a.copy(pc.a); c.b.copy(pc.b); c.r = pc.r; walkCaps.push(c); }
  if (phen.group.visible) { const c = cap(k++); phen.toWorld(-0.36, -0.12, 0, c.a); phen.toWorld(0.34, -0.12, 0, c.b); c.r = 0.2; walkCaps.push(c); }
  return walkCaps;
}
const sound = new Soundscape({
  riverDist: (x, z) => {
    const cx = riverCenterX(z), wx = Math.max(cx - 4.2, Math.min(cx + 4.2, x));
    return { d: Math.hypot(x - wx, 0), x: wx, z };
  },
  riffle: { x: riverCenterX(8.2) - 1.4, z: 8.2 },
  falls: { x: FALLS_PLUNGE.x, y: FALLS_PLUNGE.y, z: FALLS_PLUNGE.z },
});
const _sv = new Vector3(), _sf = new Vector3(), _sn = new Vector3(), _sc = new Vector3();
const walker = new Walker({
  travelScale: EXPLORER ? 1.85 : 1,
  step: (x, y, z, surf, k) => {
    sound.step(_sv.set(x, y, z), surf, k);
    // wet boot prints pressed into the mud banks (not in the water, not on the leaf litter)
    if (surf === 'mud' && walker.depth < 0.03 && !walker.swimming) {
      printSide = -printSide;
      const e = 0.2;
      _pn.set(gorge.heightAt(x - e, z) - gorge.heightAt(x + e, z), 2 * e, gorge.heightAt(x, z - e) - gorge.heightAt(x, z + e));
      prints.add(x, Math.max(gorge.heightAt(x, z), y), z, walker.yaw, printSide, _pn, simTime);
    }
  },
  gorge,
  waterY: (x, z) => river.heightAt(x, z, simTime, riverFlow),
  bodies: creatureCaps,
  flora: gorge.floraDensity,
  stamp: (x, z, r, s, depth, footfall) => {
    if (!waterOn || (EXPLORER && walker.swimming && footfall)) return;
    wake.stamp(x, z, r, s);
    // a footfall in the shallows throws a little water (more the shallower: the foot lifts clear of the surface)
    if (footfall) serpent.splashes.burst(x, river.heightAt(x, z, simTime, riverFlow) + 0.02, z, depth < 0.45 ? 7 : 3, 0.9 + (0.45 - Math.min(0.45, depth)) * 1.6, false);
  },
});
let walkFocusN = 0;
const attentionTargets: Vector3[] = [];
const mammalPosition = new Vector3();
function visibleWildlife() {
  attentionTargets.length = 0;
  attentionTargets.push(serpent.pos[0]);
  if (riverBird.group.visible) attentionTargets.push(riverBird.group.position);
  if (phen.group.visible) attentionTargets.push(mammalPosition.set(phen.root.x, phen.rootY, phen.root.z));
  if (prey.root.visible && prey.body) attentionTargets.push(prey.body.neck);
  return attentionTargets;
}
const explorer = EXPLORER ? await (await import('./explorer')).loadExplorer(walker, visibleWildlife) : null;
if (explorer) world.add(explorer.model);
const _wDir = new Vector3();

const clayMat = new MeshStandardMaterial({ color: new Color(0.46, 0.48, 0.46), roughness: 0.72, metalness: 0.0 });
const wireMat = new MeshBasicMaterial({ color: 0x62e89e, wireframe: true });
const savedMats = new Map<Mesh, Mesh['material']>();

// ------------------------------------------------------------------ 3D Climbable Spine & Channel Gizmos (G)
const gizmoGroup = new Group();
gizmoGroup.visible = false;
fx.add(gizmoGroup);

function addPathLine(pts: Vector3[], color: number, markerR = 0) {
  const arr = new Float32Array(pts.length * 3);
  pts.forEach((v, i) => { arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z; });
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(arr, 3));
  const line = new Line(geo, new LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.88 }));
  line.renderOrder = 20;
  gizmoGroup.add(line);
  if (markerR > 0) {
    const mGeo = new SphereGeometry(markerR, 10, 8);
    const mMat = new MeshBasicMaterial({ color, wireframe: true, depthTest: false, transparent: true, opacity: 0.62 });
    for (const v of pts) {
      const sp = new Mesh(mGeo, mMat);
      sp.position.copy(v);
      sp.renderOrder = 21;
      gizmoGroup.add(sp);
    }
  }
}
addPathLine(gorge.cypressPath.trunk.map((n) => n.p), 0xffb838, 0.12);
addPathLine(gorge.cypressPath.bough.map((n) => n.p), 0x4ef59c, 0.14);
{
  const rPts: Vector3[] = [];
  for (let z = -22; z <= 16; z += 1.5) rPts.push(new Vector3(riverCenterX(z), 0.06, z));
  addPathLine(rPts, 0x38d8f5, 0);
}

// ------------------------------------------------------------------ camera presets & scenarios
type CamPresetId = 'A1_gorge' | 'B1_bough' | 'C1_macro' | 'D1_emerge' | 'E1_mud' | 'F1_understory' | 'G1_flight' | 'H1_falls' | 'I1_brink' | 'J1_point_bar' | 'W1_world';
type ShadeMode = 'normal' | 'ao' | 'clay' | 'wire';
type LightMode = 'forest' | 'studio';

interface CamPreset { lbl: string; target: [number, number, number]; yaw: number; pitch: number; dist: number; fov: number }
/** orbit preset that puts the camera at `from` looking at `at` (orbit: cam = target + (sin yaw cos p, sin p, cos yaw cos p) * dist) */
function lookFrom(from: { x: number; z: number }, fy: number, at: { x: number; z: number }, ay: number, lbl: string, fov: number): CamPreset {
  const dx = from.x - at.x, dy = fy - ay, dz = from.z - at.z, dist = Math.hypot(dx, dy, dz);
  return { lbl, target: [at.x, ay, at.z], yaw: Math.atan2(dx, dz), pitch: Math.asin(dy / dist), dist, fov };
}
const CAM_PRESETS: Record<CamPresetId, CamPreset> = {
  A1_gorge:      { lbl: 'A1 Gorge',      target: [-0.8, 1.75, -2.2], yaw: 0.08, pitch: 0.06, dist: 14.0, fov: 54 },
  B1_bough:      { lbl: 'B1 Bough',      target: [gorge.boughMid.x + 0.18, gorge.boughMid.y - 0.36, gorge.boughMid.z + 0.25], yaw: 0.10, pitch: 0.04, dist: 5.65, fov: 45 },
  C1_macro:      { lbl: 'C1 Macro Head', target: [0, 3.0, 0], yaw: 0.35, pitch: 0.08, dist: 1.25, fov: 35 },
  D1_emerge:     { lbl: 'D1 River Bank', target: [1.18, 0.56, 0.88], yaw: -0.22, pitch: 0.14, dist: 4.95, fov: 44 },
  E1_mud:        { lbl: 'E1 Constrict',  target: [crocPos.x + 0.14, crocPos.y + 0.06, crocPos.z + 0.08], yaw: 0.16, pitch: 0.18, dist: 3.45, fov: 42 },
  G1_flight: { lbl: 'G1 River Flight', target: [0, 3, 7], yaw: 1.15, pitch: 0.22, dist: 2.35, fov: 40 },
  // falls frame (falls_field): a = metres downstream of the lip, c = across (+ = left / east bank)
  H1_falls: lookFrom(fallsWorld(13.5, -3.2), -FALLS_H + 1.5, fallsWorld(0.6, 0.2), -FALLS_H * 0.55, 'H1 Falls', 44),
  I1_brink: lookFrom(fallsWorld(-6.0, 1.2), 2.6, fallsWorld(7, 0), -FALLS_H, 'I1 Brink', 50),
  // lower reach point bar (frame G1), the falls gorge upstream behind
  J1_point_bar: lookFrom({ x: -48.6, z: 44.6 }, -FALLS_H + 1.15, { x: -41.6, z: 41.8 }, -FALLS_H + 0.05, 'J1 Point Bar', 50),
  F1_understory: { lbl: 'F1 Understory', target: [4.2, 0.55, 5.4], yaw: -0.46, pitch: 0.09, dist: 6.2, fov: 50 },
  // full self-contained Paleocene mini-world floating island overview
  W1_world:      { lbl: 'W1 Mini World', target: [...WORLD_CENTER] as [number, number, number], yaw: 0.56, pitch: 0.44, dist: 195, fov: 45 },
};

const SCENARIOS: { id: SerpentScenario; lbl: string; cam: CamPresetId }[] = [
  { id: 'bough_coil',        lbl: 'Bough Coil (B1)',   cam: 'B1_bough' },
  { id: 'ambush_hunt',       lbl: 'Ambush Hunt ★',     cam: 'E1_mud' },
  { id: 'tree_climb',        lbl: 'Tree Climb',        cam: 'A1_gorge' },
  { id: 'river_emergence',   lbl: 'River Swim (D1)',   cam: 'D1_emerge' },
  { id: 'prey_constriction', lbl: 'Constriction (E1)', cam: 'E1_mud' },
  { id: 'root_slalom',       lbl: 'Root Slalom',       cam: 'A1_gorge' },
  { id: 'macro_anatomy',     lbl: 'Macro Skull (C1)',  cam: 'C1_macro' },
  { id: 'phenacodus_run',    lbl: 'Phenacodus Run ★',  cam: 'A1_gorge' },
];

let activePreset: CamPresetId = 'B1_bough';
let shadeMode: ShadeMode = 'normal';
let lightMode: LightMode = 'forest';
let waterOn = true;
let showGizmos = false;
let paused = false;
/** pass 3: pause menu / HUD (created with the UI below; declared here so drawFrame can test it before then) */
let menu: Menu | undefined;
let simSpeed = 1.0;
let sunAzDeg = 0;
let sunBreak = 0.92;
let mistDens = 0;
let riverFlow = 1.0;
let dofStrength = 0.48;
let simTime = 0;
let frameNum = 0;
let perfMs = 0, perfAccum = 0, perfSamples = 0;
/** one back-step entry: the serpent's own snapshot + generic dynamic state of everything else that moves */
interface FrameSnap { serp: ReturnType<Titanoboa['captureSnapshot']>; hunt: Record<string, unknown>; prey: Record<string, unknown>; croc: Record<string, unknown> | null; phen: Record<string, unknown> | null; phenDir: Record<string, unknown> | null; simTime: number }
const SKIP_CROC = ['group', 'mesh', 'geo', 'headAnchor', 'probes', 'posAttr', 'relief', 'world'];
const snapHistory: FrameSnap[] = [];
const MAX_HIST = 180;

const orbit = { yaw: 0.10, pitch: 0.04, dist: 5.65, fov: 45, target: new Vector3(), pan: new Vector3() };

function focusHead(yaw = 1.12, pitch = 0.07, dist = 1.16, fov = 34) {
  const headCenter = serpent.pos[0].clone().addScaledVector(serpent.fwd[0], 0.22);
  orbit.target.copy(headCenter);
  orbit.pan.set(0, 0, 0);
  const headYaw = Math.atan2(serpent.fwd[0].x, serpent.fwd[0].z);
  orbit.yaw = headYaw + yaw;
  orbit.pitch = pitch;
  orbit.dist = dist;
  orbit.fov = fov;
}

function applyPreset(id: CamPresetId) {
  birdFollow = id === 'G1_flight';
  phenFollow = false;
  activePreset = id;
  if (id === 'C1_macro') {
    focusHead(1.12, 0.07, 1.16, 34);
  } else {
    const c = CAM_PRESETS[id];
    orbit.target.set(...c.target);
    orbit.pan.set(0, 0, 0);
    orbit.yaw = c.yaw;
    orbit.pitch = c.pitch;
    orbit.dist = c.dist;
    orbit.fov = c.fov;
  }
  refreshUI();
}

function applyScenario(id: SerpentScenario, autoCam = true) {
  if (roam.enabled && !roamApplying) roam.stop();
  birdFollow = false;
  serpent.setScenario(id);
  phen.group.visible = id === 'phenacodus_run';
  if (id === 'phenacodus_run') { phenDirector.reset(); phenFollow = true; }
  simTime = 0;
  frameNum = 0;
  snapHistory.length = 0;
  if (autoCam) {
    if (id === 'phenacodus_run') {
      activePreset = 'A1_gorge';
      orbit.target.set(phen.root.x, phen.rootY, phen.root.z);
      orbit.pan.set(0, 0, 0);
      orbit.yaw = 2.35;
      orbit.pitch = 0.16;
      orbit.dist = 4.2;
      orbit.fov = 40;
    } else if (id === 'ambush_hunt') {
      activePreset = 'E1_mud';
      orbit.target.set(-4.8, 0.70, 4.7);
      orbit.pan.set(0, 0, 0);
      orbit.yaw = 0.06;
      orbit.pitch = 0.22;
      orbit.dist = 5.2;
      orbit.fov = 46;
    } else {
      const meta = SCENARIOS.find((s) => s.id === id);
      if (meta) applyPreset(meta.cam);
    }
  }
  refreshUI();
}

function applySunAzimuth(deg: number) {
  sunAzDeg = deg;
  const az = baseSunAz + (deg * Math.PI) / 180;
  const ce = Math.cos(baseSunEl);
  SKY.uSunDir.value.set(Math.sin(az) * ce, Math.sin(baseSunEl), Math.cos(az) * ce).normalize();
  WORLD.uSunDir.value.copy(SKY.uSunDir.value);
}

function applyLighting(mode: LightMode) {
  lightMode = mode;
  if (mode === 'studio') {
    world.environmentIntensity = 1.15;
    sun.intensity = 2.95;
    hemi.intensity = 0.72;
    studioAmb.intensity = 0.34;
    studioFill.intensity = 1.18;
  } else {
    world.environmentIntensity = 0.86;
    sun.intensity = 3.25;
    hemi.intensity = 0.56;
    studioAmb.intensity = 0.08;
    studioFill.intensity = 0;
  }
}

function applyShade(mode: ShadeMode) {
  shadeMode = mode;
  R.aoDebug = mode === 'ao';
  if (savedMats.size > 0) {
    for (const [m, orig] of savedMats) m.material = orig;
    savedMats.clear();
  }
  if (mode === 'clay' || mode === 'wire') {
    const ov = mode === 'clay' ? clayMat : wireMat;
    world.traverse((o) => {
      if (o instanceof Mesh && o !== sky) {
        savedMats.set(o, o.material);
        o.material = ov;
      }
    });
  }
}

// ------------------------------------------------------------------ simulation & render
function handRipple(x: number, z: number, strength: number) {
  if (waterOn) wake.stamp(x, z, 0.20, strength);
}
const riverHeight = (x: number, z: number) => river.heightAt(x, z, simTime, riverFlow);

function stepSim(dt: number, recordSnap = true) {
  // free roam keeps no rewind history (its behaviour state is not in the snapshots, and the copies cost ~2 ms a frame)
  if (recordSnap && !roam.enabled) {
    const phenOn = serpent.scenario === 'phenacodus_run';
    snapHistory.push({
      serp: serpent.captureSnapshot(),
      hunt: snapState(serpent, ['pos', 'prev', 'wet', 'mud', 'gorge', 'prey', 'ambushReadyPos', 'constrictLocal', 'macroCurve', 'macroArc', 'boughCoilCurve', 'boughCoilArc', 'd1Curve', 'd1Arc']),
      prey: snapState(prey, ['body', 'root', 'skinHolder', 'headHolder', 'jaw', 'homePos']),
      croc: prey.body ? snapState(prey.body, SKIP_CROC) : null,
      phen: phenOn ? snapState(phen, ['group', 'skin', 'fur', 'world', 'events']) : null,
      phenDir: phenOn ? snapState(phenDirector) : null,
      simTime,
    });
    if (snapHistory.length > MAX_HIST) snapHistory.shift();
  }
  simTime += dt;
  frameNum++;
  serpent.step(dt, riverHeight, wake);
  if (roam.enabled) {
    roam.update(dt, walker.active ? { x: walker.feet.x, z: walker.feet.z, running: walker.input.run || walker.analog.run, crouched: walker.crouch > 0.5, depth: walker.depth } : null);
  } else if (serpent.scenario === 'phenacodus_run') phenDirector.update(dt);

  if ((frameNum % 10) === 0 && waterOn) {
    for (let i = 0; i < gorge.wakeObstructions.length; i++) {
      const ob = gorge.wakeObstructions[i];
      if (((frameNum / 10 + i) | 0) % 3 === 0) {
        wake.stamp(ob.x, ob.z + ob.r * 0.45, ob.r * 1.1, 0.14 * riverFlow);
      }
    }
  }
}

function stepBackFrame() {
  paused = true;
  const snap = snapHistory.pop();
  if (snap) {
    restoreState(serpent, snap.hunt);
    restoreState(prey, snap.prey);
    if (snap.croc && prey.body) { restoreState(prey.body, snap.croc); prey.body.refreshAfterRestore(); }
    if (snap.phen) { restoreState(phen, snap.phen); phen.refreshAfterRestore(); }
    if (snap.phenDir) restoreState(phenDirector, snap.phenDir);
    serpent.restoreSnapshot(snap.serp);
    simTime = snap.simTime;
    frameNum = Math.max(0, frameNum - 1);
  }
  refreshUI();
}

function stepForwardFrame() {
  paused = true;
  stepSim(1 / 60, true);
  refreshUI();
}

function seekToTime(targetSec: number) {
  const sc = serpent.scenario;
  applyScenario(sc, false);
  const steps = Math.max(0, Math.round(targetSec * 60));
  for (let i = 0; i < steps; i++) stepSim(1 / 60, i >= steps - MAX_HIST);
  drawFrame(1 / 60);
  refreshUI();
}

const camFocus = new Vector3();
const _worldCenter = new Vector3(...WORLD_CENTER);
let lastEffPitch = orbit.pitch;
function ss(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
/**
 * Resolve the orbit camera so it never clips beneath terrain or inside conifer canopies when zoomed out,
 * and smoothly centers the self-contained mini world at full diorama distances (> 95 m) while leaving all
 * close-up / preset views (dist <= 24 m) untouched.
 */
function resolveOrbitCamera() {
  const dioramaK = ss(95, 185, orbit.dist);
  camFocus.copy(orbit.target).lerp(_worldCenter, dioramaK).add(orbit.pan);
  camFocus.x = Math.max(-185, Math.min(65, camFocus.x));
  camFocus.y = Math.max(-18, Math.min(36, camFocus.y));
  camFocus.z = Math.max(-60, Math.min(115, camFocus.z));

  const zoomK = ss(24, 42, orbit.dist);
  let effPitch = orbit.pitch;
  const sinY = Math.sin(orbit.yaw), cosY = Math.cos(orbit.yaw);

  // Iterate fixed-point pitch clearance along the orbit sphere so camera clears local terrain and (when zoomed out
  // over the forested island) rises smoothly above the conifer crowns with an unobstructed view into the gorge.
  for (let iter = 0; iter < 5; iter++) {
    const cp = Math.cos(effPitch);
    const cx = camFocus.x + sinY * cp * orbit.dist;
    const cy = camFocus.y + Math.sin(effPitch) * orbit.dist;
    const cz = camFocus.z + cosY * cp * orbit.dist;
    const sdf = worldSdf(cx, cz);
    const inIsland = 1 - ss(-1.5, 10.0, sdf);
    if (inIsland <= 0.001) break;

    const gy = gorge.heightAt(cx, cz);
    const groundMargin = 0.45 + 1.55 * zoomK;
    let reqY = gy + groundMargin;
    if (zoomK > 0.001) {
      let canopyY = gorge.canopyHeightAt(cx, cz) + 5.5;
      // Also clear foreground treetops right in front of the lens along the sightline toward camFocus
      const qx = cx + (camFocus.x - cx) * 0.22, qz = cz + (camFocus.z - cz) * 0.22;
      if (worldSdf(qx, qz) < -2.0) {
        const fgTop = gorge.canopyHeightAt(qx, qz) + 2.2;
        const neededCamY = camFocus.y + (fgTop - camFocus.y) / 0.78;
        if (neededCamY > canopyY) canopyY = canopyY + (neededCamY - canopyY) * 0.75;
      }
      reqY = Math.max(reqY, gy + groundMargin + (canopyY - (gy + groundMargin)) * zoomK);
    }
    const targetY = cy + (Math.max(cy, reqY) - cy) * inIsland;
    if (targetY <= cy + 0.02) break;
    const sinReq = Math.max(-0.94, Math.min(0.975, (targetY - camFocus.y) / Math.max(0.5, orbit.dist)));
    const nextPitch = Math.max(effPitch, Math.asin(sinReq));
    if (nextPitch - effPitch < 1e-4) break;
    effPitch = effPitch + (nextPitch - effPitch) * 0.72;
  }

  // Final hard guard in case dist is too small to clear a steep slope purely by pitching up
  const cp = Math.cos(effPitch);
  let cx = camFocus.x + sinY * cp * orbit.dist;
  let cy = camFocus.y + Math.sin(effPitch) * orbit.dist;
  let cz = camFocus.z + cosY * cp * orbit.dist;
  const sdf = worldSdf(cx, cz);
  const inIsland = 1 - ss(-1.5, 10.0, sdf);
  if (inIsland > 0.001) {
    const gy = gorge.heightAt(cx, cz);
    const minY = gy + (0.45 + 1.55 * zoomK);
    const canopyMin = zoomK > 0.001 ? gorge.canopyHeightAt(cx, cz) + 4.0 : minY;
    const floorY = minY + (Math.max(minY, canopyMin) - minY) * zoomK;
    const clampedY = cy + (Math.max(cy, floorY) - cy) * inIsland;
    if (clampedY > cy) {
      cy = clampedY;
      effPitch = Math.atan2(cy - camFocus.y, Math.hypot(cx - camFocus.x, cz - camFocus.z));
    }
  }
  lastEffPitch = effPitch;
  camera.position.set(cx, cy, cz);
  camera.lookAt(camFocus);
  camera.fov = orbit.fov;
  camera.updateProjectionMatrix();
}
/** test-only render overrides (parity probe) */
const qOverride: { rays?: number; refl?: number; sheet?: number; mist?: number; islandMist?: number } = {};
const _c3 = new Vector3();
let walkFocusTarget = 6;
const _shF = new Vector3(), _shR = new Vector3(), _shU = new Vector3();
/** Fit a frustum (half-size `half`, centred on `c`) to a shadow light, texel-quantised against shimmer. */
function fitShadow(light: DirectionalLight, half: number, c: Vector3) {
  const sc = light.shadow.camera;
  const lightDist = Math.max(75, half * 1.45);
  const farNeed = Math.max(180, lightDist * 2.25);
  if (Math.abs(sc.right - half) > 0.05 || Math.abs(sc.far - farNeed) > 1.0) {
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half;
    sc.far = farNeed;
    sc.updateProjectionMatrix();
  }
  // snap the centre to whole shadow texels IN LIGHT SPACE (across the sun direction): a moving walker / orbit
  // then slides the frustum without the shadow edges crawling
  const d = SKY.uSunDir.value as Vector3;
  _shR.set(0, 1, 0).cross(d).normalize(); _shU.crossVectors(d, _shR);
  const texel = (half * 2) / light.shadow.mapSize.x;
  const r = Math.round(c.dot(_shR) / texel) * texel, u = Math.round(c.dot(_shU) / texel) * texel, f = c.dot(d);
  light.target.position.copy(d).multiplyScalar(f).addScaledVector(_shR, r).addScaledVector(_shU, u);
  light.position.copy(d).multiplyScalar(lightDist).add(light.target.position);
  light.shadow.normalBias = Math.max(0.004, half * 0.0016);
}
/**
 * Two sun shadow cascades (src/core/cascade.ts). NEAR (sun): the tight hero frustum -- orbit: fitted to the focus
 * distance as before; walk: +-7 m centred ~5 m ahead of the eye, the same texel density the orbit camera gets at the
 * hand-over distance (it used to be ONE +-22 m frustum in walk mode: 3.8x coarser texels, 3.8x the normal bias ->
 * soft, detached shadows = the walk-mode quality dip). FAR (sunFar): +-28 m (expanding up to +-145 m when zoomed out
 * to cover the entire self-contained mini world).
 */
function updateHeroShadow() {
  if (walker.active) {
    const ch = Math.max(0.25, Math.cos(walker.pitch));            // looking down: the near frustum centres under you
    _c3.set(_wDir.x, 0, _wDir.z).normalize();
    _shF.copy(walker.eye).addScaledVector(_c3, 5.0 * ch); _shF.y = walker.feet.y;
    fitShadow(sun, 7.0, _shF);
    _shF.copy(walker.eye).addScaledVector(_c3, 16.0 * ch); _shF.y = walker.feet.y;
    fitShadow(sunFar, 28.0, _shF);
  } else {
    const nearHalf = orbit.dist <= 22 ? Math.max(2.6, Math.min(22.0, orbit.dist * 1.45)) : Math.min(54.0, 22.0 + (orbit.dist - 22.0) * 0.45);
    const farHalf = Math.max(28.0, Math.min(145.0, orbit.dist * 1.12));
    fitShadow(sun, nearHalf, camFocus);
    fitShadow(sunFar, farHalf, camFocus);
  }
}

function drawFrame(dt: number) {
  const t0 = performance.now();
  if (phen.group.visible) phen.furLod(camera.position.distanceTo(_furV.set(phen.root.x, phen.rootY, phen.root.z)));
  if (!roam.enabled) riverBird.update(simTime);
  if (birdFollow && !walker.active) orbit.target.copy(riverBird.group.position);
  if (phenFollow && serpent.scenario === 'phenacodus_run') {
    // soft follow (keeps the user's orbit yaw / distance)
    _phenT.set(phen.root.x, phen.rootY - 0.05, phen.root.z);
    orbit.target.lerp(_phenT, Math.min(1, dt * 3.5));
  }
  // gamepad: Start toggles walk mode; sticks drive the walker
  // gamepad Start opens / closes the pause menu; while it is open the pad drives the menu, not the walker
  const padInMenu = menu ? menu.pollGamepad(dt) : false;
  if (walker.active) {
    if ((padInMenu || !walker.pollGamepad(dt)) && touch.stick < 0) { walker.analog.f = walker.analog.s = walker.analog.lookX = walker.analog.lookY = 0; }
    // Keep traversal in real time across expensive frames, using bounded collision steps.
    const movementSteps = Math.max(1, Math.ceil(dt / 0.05));
    for (let i = 0; i < movementSteps; i++) walker.update(dt / movementSteps);
    walker.dir(_wDir);
    camera.position.copy(walker.eye);
    camFocus.copy(walker.eye).addScaledVector(_c3.set(_wDir.x, 0, _wDir.z).normalize(), 10);   // shadow frustum centred ahead
    camera.lookAt(_c3.copy(walker.eye).add(_wDir));
    const wv = walker.view();
    if (wv.roll) camera.rotateZ(wv.roll);                            // stride / wading sway roll, strafe lean
    camera.fov = wv.fov;                                             // + run FOV kick
    camera.updateProjectionMatrix();
    // lens autofocus on what you look at (measured every 3rd frame, eased like a lens hunting)
    if (explorer) explorer.update(dt, camera, gorge, riverHeight, handRipple);
    else if ((walkFocusN++ % 3) === 0) walkFocusTarget = walker.measureFocus();
    if (!explorer) walker.focus += (walkFocusTarget - walker.focus) * Math.min(1, dt * 7);
  } else {
    resolveOrbitCamera();
  }

  updateHeroShadow();

  // the 44 m wake field scrolls with the walker (centre on the scenario area otherwise)
  if (walker.active) wake.update(gl, dt, walker.feet.x, walker.feet.z); else wake.update(gl, dt, 0, 0);
  river.mesh.visible = waterOn;
  falls.sheet.visible = falls.mist.visible = waterOn;
  if (qOverride.sheet !== undefined) falls.sheet.visible = waterOn && qOverride.sheet > 0;
  if (qOverride.mist !== undefined) falls.mist.visible = waterOn && qOverride.mist > 0;
  if (walker.active) canopyFall.stampDrips(simTime, dt, camera.position, gorge.heightAt, WORLD.uDrips.value);
  else for (const spot of WORLD.uDrips.value) spot.w = 0;
  WATER.uTime.value = simTime;
  WATER.uFlow.value = riverFlow;
  WATER.uCamPos.value.copy(camera.position);
  WATER.uWakeTex.value = wake.texture;
  WATER.uWakeBox.value.copy(wake.box);
  WATER.uSunAmt.value = sunBreak;
  WORLD.uTime.value = simTime;
  if (walker.active) WORLD.uWalker.value.set(walker.feet.x, walker.feet.y, walker.feet.z, 1); else WORLD.uWalker.value.w = 0;
  WORLD.uSunAmt.value = sunBreak;
  const overviewK = walker.active ? 0 : ss(28, 72, orbit.dist);
  WORLD.uCamFade.value = walker.active ? 0 : ss(18, 32, orbit.dist);
  gorge.islandMist.uOverview.value = overviewK;
  gorge.islandMist.mesh.visible = overviewK > 0.01 && (qOverride.islandMist === undefined || qOverride.islandMist > 0);
  SKY.uSkyTime.value = simTime;
  SKY.uBreak.value = sunBreak;
  const baseFog = lightMode === 'studio' ? mistDens * 0.55 : mistDens;
  R.post.uOverview.value = overviewK;
  R.post.uFogStart.value = 7.5 + overviewK * Math.max(0, orbit.dist * 1.05 - 7.5);
  R.post.uFogDens.value = baseFog * (1 - overviewK * 0.93);
  R.post.uSharp.value = 0.65 + overviewK * 0.16;
  // walk-only canopy shafts: kept, but at 0.55 -- at full strength the veil (+4..10 levels) and its grain were most of
  // the remaining walk-vs-orbit quality gap once the shadow cascades matched (tools/walk_parity.mjs)
  R.post.uRays.value = qOverride.rays ?? (walker.active ? 0.55 : 0);
  const submerged = walker.active && (explorer?.underwater ?? walker.underwater);
  canopyFall.uOn.value = walker.active && !submerged ? 1 : 0;
  canopyFall.uCam.value.copy(camera.position);
  R.post.uLensWet.value = walker.active && !submerged ? Math.max(0, 1 - (explorer?.sinceSurface ?? walker.sinceSurface) / 2.4) ** 1.5 : 0;

  // Physical wildlife-lens autofocus & skip planar reflection on close-up macro shots (zero river visible -> <5 ms!)
  const focusD = walker.active ? walker.focus : camera.position.distanceTo(camFocus);
  R.planarRefl = qOverride.refl !== undefined ? qOverride.refl > 0 : (walker.active || focusD > 2.2);
  R.post.uFocusDist.value = focusD;
  const macroBoost = focusD < 2.4 ? 1.38 : (focusD < 7.0 ? 1.0 : 0.52);
  // walking: a human eye's depth of field is shallow only up close; zoomed-out overview switches to crisp infinite landscape focus (0 DoF)
  const walkK = walker.active ? 0.55 : (1 - ss(24, 48, orbit.dist));
  R.post.uDofAmt.value = (shadeMode === 'normal' || shadeMode === 'clay') ? dofStrength * macroBoost * walkK : 0.0;

  const reflWaterY = (!walker.active && orbit.dist > 30) ? waterLevelAt(camFocus.x, camFocus.z) : undefined;
  R.render(world, water, fx, camera, simTime, reflWaterY);
  if (sound.ctx) {
    camera.getWorldDirection(_sf);
    // nearest snake joint to the listener (scale rasp when the body slides near you)
    let best = 1e9;
    for (let i = 0; i < serpent.pos.length; i += 3) { const d2 = serpent.pos[i].distanceToSquared(camera.position); if (d2 < best) { best = d2; _sn.copy(serpent.pos[i]); } }
    const crocOn = prey.root.visible;
    if (crocOn) _sc.copy(prey.capsules[3].a);
    sound.update(dt, camera.position, _sf, {
      underwater: submerged,
      wadeSpeed: walker.active && walker.depth > 0.08 ? Math.hypot(walker.vel.x, walker.vel.z) : 0,
      crocStruggle: crocOn ? prey.struggleIntensity : 0, croc: crocOn ? _sc : null,
      snakeNear: best < 64 ? _sn : null, snakeSpeed: paused ? 0 : serpent.metrics.fwdSpeed + (serpent.metrics.huntStage === 'wrap' ? 1.2 : 0),
    });
  }

  perfAccum += performance.now() - t0;
  perfSamples++;
  if (perfSamples >= 20) {
    perfMs = perfAccum / perfSamples;
    perfAccum = 0;
    perfSamples = 0;
  }
}

// ------------------------------------------------------------------ pointer orbit, Shift+Click scent lure & hotkeys
const raycaster = new Raycaster();
const _phenT = new Vector3();
const ndc = new Vector2();
let dragBtn = -1, lastX = 0, lastY = 0;

// touch in walk mode: left 40 % of the screen is a virtual stick (move), the rest drags the view
const touch = { stick: -1, sx: 0, sy: 0, look: -1, lx: 0, ly: 0, t0: 0, travel: 0 };
function touchDown(e: PointerEvent) {
  if (e.clientX < innerWidth * 0.4 && touch.stick < 0) { touch.stick = e.pointerId; touch.sx = e.clientX; touch.sy = e.clientY; }
  else if (touch.look < 0) { touch.look = e.pointerId; touch.lx = e.clientX; touch.ly = e.clientY; touch.t0 = performance.now(); touch.travel = 0; }
  canvas.setPointerCapture(e.pointerId);
}
canvas.addEventListener('pointerdown', (e) => {
  if (walker.active && e.pointerType === 'touch') { touchDown(e); return; }
  if (walker.active) {
    if (!TEST && !explorer && e.button === 0 && document.pointerLockElement !== canvas) { try { (canvas.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => { /* lock cooldown after Esc */ }); } catch { /* unsupported */ } }
    dragBtn = e.button; lastX = e.clientX; lastY = e.clientY;
    if (explorer) canvas.setPointerCapture(e.pointerId);
    return;
  }
  if (e.shiftKey && e.button === 0) {
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects([gorge.root, river.mesh], true);
    if (hits.length > 0) {
      serpent.setLure(hits[0].point);
      if (serpent.scenario !== 'root_slalom') applyScenario('root_slalom', false);
    }
    return;
  }
  dragBtn = e.button; lastX = e.clientX; lastY = e.clientY;
  canvas.setPointerCapture(e.pointerId);
});
function endPointer(e: PointerEvent) {
  if (e.pointerId === touch.stick) {
    touch.stick = -1;
    walker.analog.f = walker.analog.s = 0;
    walker.analog.run = false;
  }
  if (e.pointerId === touch.look) {
    if (e.type === 'pointerup' && walker.active && performance.now() - touch.t0 < 220 && touch.travel < 12) walker.jump();
    touch.look = -1;
  }
  dragBtn = -1;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('lostpointercapture', endPointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('mousemove', (e) => {
  if (walker.active && document.pointerLockElement === canvas) walker.look(e.movementX, e.movementY);
});
canvas.addEventListener('pointermove', (e) => {
  if (walker.active && e.pointerType === 'touch') {
    if (e.pointerId === touch.stick) {
      walker.analog.s = Math.max(-1, Math.min(1, (e.clientX - touch.sx) / 70));
      walker.analog.f = Math.max(-1, Math.min(1, -(e.clientY - touch.sy) / 70));
      walker.analog.run = Math.hypot(e.clientX - touch.sx, e.clientY - touch.sy) > 120;
    } else if (e.pointerId === touch.look) {
      touch.travel += Math.hypot(e.clientX - touch.lx, e.clientY - touch.ly);
      walker.look(-(e.clientX - touch.lx) * 1.4, -(e.clientY - touch.ly) * 1.4); touch.lx = e.clientX; touch.ly = e.clientY;
    }
    return;
  }
  if (walker.active) {
    if (document.pointerLockElement !== canvas && dragBtn >= 0) { walker.look(-(e.clientX - lastX) * 1.6, -(e.clientY - lastY) * 1.6); lastX = e.clientX; lastY = e.clientY; }
    return;
  }
  if (dragBtn < 0) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  if (dragBtn === 0) {
    orbit.yaw -= dx * 0.0065;
    // Sync pitch if camera was lifted above canopy/terrain so upward drag responds immediately with zero dead-zone
    if (dy > 0 && orbit.pitch < lastEffPitch) orbit.pitch = lastEffPitch;
    orbit.pitch = Math.max(-1.25, Math.min(1.35, orbit.pitch + dy * 0.0065));
  } else {
    const right = new Vector3(Math.cos(orbit.yaw), 0, -Math.sin(orbit.yaw));
    orbit.pan.addScaledVector(right, -dx * orbit.dist * 0.0014);
    orbit.pan.y += dy * orbit.dist * 0.0014;
  }
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (walker.active) { walker.zoom(e.deltaY); return; }
  orbit.dist = Math.max(0.65, Math.min(240, orbit.dist * Math.exp(e.deltaY * 0.0012)));
}, { passive: false });

// sound starts on the first gesture (browser rule); never in the headless test harness
if (!TEST) for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => sound.start(), { capture: true });
const WALK_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'KeyC', 'ControlLeft', 'KeyQ', 'Space']);
window.addEventListener('keyup', (e) => { if (walker.active && WALK_KEYS.has(e.code)) walker.key(e.code, false); });
window.addEventListener('blur', () => walker.clearKeys());
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (menu?.open) return;   // the pause menu owns the keyboard
  if (explorer) {
    if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
    if (WALK_KEYS.has(e.code)) { e.preventDefault(); walker.key(e.code, true); }
    if (e.code === 'KeyM') sound.setMuted(!sound.muted);
    return;
  }
  if (e.code === 'KeyV') { setWalk(!walker.active); return; }
  if (e.code === 'KeyM') { sound.setMuted(!sound.muted); return; }
  if (walker.active && WALK_KEYS.has(e.code)) { e.preventDefault(); walker.key(e.code, true); return; }
  if (walker.active && e.code === 'Escape') { if (document.pointerLockElement !== canvas) setWalk(false); return; }
  if (e.code === 'Space') { e.preventDefault(); paused = !paused; refreshUI(); }
  else if (e.code === 'KeyG') {
    showGizmos = !showGizmos;
    gizmoGroup.visible = showGizmos;
    serpent.gizmos.visible = showGizmos;
    refreshUI();
  }
  else if (e.code === 'KeyF') { serpent.triggerStrike(); }
  else if (e.code === 'KeyS') { prey.triggerStruggle(); }
  else if (e.code === 'BracketLeft') { stepBackFrame(); }
  else if (e.code === 'BracketRight') { stepForwardFrame(); }
  else if (e.code === 'KeyH') { ui.classList.toggle('clean'); }
  else if (e.code === 'KeyW') { waterOn = !waterOn; refreshUI(); }
  else if (e.code === 'KeyL') { applyLighting(lightMode === 'forest' ? 'studio' : 'forest'); refreshUI(); }
  else if (e.code === 'KeyR') { applyScenario(serpent.scenario, true); }
});

// ------------------------------------------------------------------ Studio UI
const PRESET_LIST = Object.entries(CAM_PRESETS) as [CamPresetId, CamPreset][];
// pass 3 item 8: the studio rail, telemetry box and timeline bar are gone; their controls live in the pause menu's
// Lab tools (Shading / Optics / Sim / Telemetry). Only the walk crosshair + key hint stay on screen.
ui.innerHTML = EXPLORER ? '' : `
  <div class="walk-hud">
    <div class="walk-dot"></div>
    <div class="walk-hint" id="walk-hint"><b>Click</b> to look · <b>WASD</b> move · <b>Shift</b> run · <b>Space</b> jump · <b>C</b> crouch · <b>Q</b> duck / dive · <b>Scroll</b> lens · <b>M</b> sound · <b>Esc</b> menu · <b>V</b> exit</div>
  </div>
`;

const $ = (s: string) => ui.querySelector(s) as HTMLElement;

// walk settings saved between visits (edited in Settings)
try { Object.assign(walker.settings, JSON.parse(localStorage.getItem('serpent-lab.walk-settings') ?? '{}')); } catch { /* keep defaults */ }
// pass 3 item 6: minimal HUD + pause menu (Esc / P / gamepad Start); the studio rail etc. are its 'Lab tools'
const QUALITY_KEY = 'serpent-lab.quality';
let quality: Quality = 'high';
function setQuality(q: Quality) {
  quality = q;
  R.scale = q === 'low' ? 0.67 : q === 'medium' ? 0.85 : 1;
  R.ao = q === 'low' ? 0 : 0.95;
  R.contact = q === 'low' ? 0 : 0.62;
  resize();
  if (!TEST) try { localStorage.setItem(QUALITY_KEY, q); } catch { /* private mode */ }
}
const walkSpawns = (): Record<string, { x: number; z: number; yaw: number }> => ({
  gorge: { x: WALK_SPAWN.x, z: WALK_SPAWN.z, yaw: Math.atan2(-(WALK_SPAWN.look.x - WALK_SPAWN.x), -(WALK_SPAWN.look.z - WALK_SPAWN.z)) },
  falls: (() => { const b = fallsWorld(RAMP.a1, RAMP.c), P = fallsWorld(3, 0); return { x: b.x, z: b.z, yaw: Math.atan2(-(P.x - b.x), -(P.z - b.z)) }; })(),
  valley: { x: -66, z: 55, yaw: 1.5 },
});
function copyCam() {
  const f = camFocus.toArray().map((n) => +n.toFixed(2));
  const txt = JSON.stringify({ target: f, yaw: +orbit.yaw.toFixed(3), pitch: +orbit.pitch.toFixed(3), dist: +orbit.dist.toFixed(2), fov: orbit.fov });
  navigator.clipboard?.writeText(txt).catch(() => {});
  menu?.toast('Camera copied');
  return txt;
}
function savePng() {
  drawFrame(1 / 60);
  const a = document.createElement('a');
  a.download = `serpent_lab_${serpent.scenario}_${activePreset}.png`;
  a.href = canvas.toDataURL('image/png');
  if (!TEST) a.click();
  menu?.toast(`Saved ${a.download}`);
  return a.download;
}
function opticsControls(): Extract<LabItem, { kind: 'range' }>[] {
  return [
    { kind: 'range', id: 'dof', lbl: 'Lens bokeh DoF', min: 0, max: 1, step: 0.02, get: () => dofStrength, set: (v) => { dofStrength = v; }, fmt: (v) => v.toFixed(2) },
    { kind: 'range', id: 'az', lbl: 'Sun-break azimuth', min: -180, max: 180, step: 5, get: () => sunAzDeg, set: (v) => applySunAzimuth(v), fmt: (v) => `${Math.round(v)}°` },
    { kind: 'range', id: 'brk', lbl: 'Sun-break shafts', min: 0, max: 1.2, step: 0.02, get: () => sunBreak, set: (v) => { sunBreak = v; }, fmt: (v) => v.toFixed(2) },
    { kind: 'range', id: 'mist', lbl: 'Gorge mist density', min: 0, max: 0.06, step: 0.002, get: () => mistDens, set: (v) => { mistDens = v; }, fmt: (v) => v.toFixed(3) },
    { kind: 'range', id: 'flow', lbl: 'River flow speed', min: 0, max: 2.5, step: 0.1, get: () => riverFlow, set: (v) => { riverFlow = v; }, fmt: (v) => `${v.toFixed(1)}×` },
  ];
}

/** Every control of the old rail / telemetry / timeline that is not already in another pane (see PROGRESS item 8). */
function labTabs(): LabTab[] {
  const m = () => serpent.metrics;
  const toggleGizmos = () => { showGizmos = !showGizmos; gizmoGroup.visible = showGizmos; serpent.gizmos.visible = showGizmos; };
  return [
    { id: 'shading', lbl: 'Shading', hint: 'Shading mode, lighting rig, river and debug gizmos.', items: [
      { kind: 'h', lbl: 'Shading mode' },
      { kind: 'btns', seg: true, buttons: (['normal', 'ao', 'clay', 'wire'] as ShadeMode[]).map((k) => ({ id: `shade-${k}`, lbl: { normal: 'PBR', ao: 'AO', clay: 'Clay', wire: 'Wire' }[k], act: () => applyShade(k), on: () => shadeMode === k })) },
      { kind: 'h', lbl: 'Lighting' },
      { kind: 'btns', seg: true, buttons: (['forest', 'studio'] as LightMode[]).map((k) => ({ id: `light-${k}`, lbl: k === 'forest' ? 'Forest' : 'Studio', act: () => applyLighting(k), on: () => lightMode === k })) },
      { kind: 'h', lbl: 'Inspection' },
      { kind: 'toggle', id: 'water', lbl: 'River water (W)', get: () => waterOn, set: (v) => { waterOn = v; } },
      { kind: 'toggle', id: 'gizmo', lbl: 'Gizmos: lure, spine, contact (G)', get: () => showGizmos, set: (v) => { if (v !== showGizmos) toggleGizmos(); } },
    ] },
    { id: 'optics', lbl: 'Optics', hint: 'Lens, sun, atmosphere and river flow.', items: opticsControls() },
    { id: 'sim', lbl: 'Sim', hint: 'Playback, frame stepping, the timeline, and the snake / prey actions.', items: [
      { kind: 'h', lbl: 'Playback', note: 'The menu holds the sim while it is open; Play / Pause sets what Resume goes back to. Frame steps and the timeline act at once.' },
      { kind: 'btns', buttons: [
        { id: 'play', lbl: 'Pause', label: () => (menu?.resumePaused ? 'Play on resume' : 'Pause on resume'), act: () => { if (menu) menu.resumePaused = !menu.resumePaused; }, on: () => !!menu?.resumePaused },
        { id: 'back', lbl: '−1 frame ([)', act: () => stepBackFrame() },
        { id: 'fwd', lbl: '+1 frame (])', act: () => stepForwardFrame() },
        { id: 'reset', lbl: 'Reset (R)', act: () => applyScenario(serpent.scenario, true) },
      ] },
      { kind: 'btns', seg: true, buttons: [0.25, 0.5, 1].map((v) => ({ id: `spd-${String(v).replace('.', '')}`, lbl: `${v}×`, act: () => { simSpeed = v; }, on: () => simSpeed === v })) },
      { kind: 'range', id: 'scrub', lbl: 'Timeline (s)', min: 0, max: 12, step: 0.1, live: true, get: () => Math.min(12, +simTime.toFixed(1)), set: (v) => seekToTime(v), fmt: (v) => `${v.toFixed(1)} s` },
      { kind: 'read', id: 'clock', lbl: 'Clock', get: () => `t=${simTime.toFixed(2)} s · f=${frameNum}` },
      { kind: 'h', lbl: 'Ambush hunt beats', note: 'Jumps to the beat (switches to Ambush hunt).' },
      { kind: 'btns', buttons: ([['Stalk', 2.0], ['Strike', 5.0], ['Wrap', 8.5], ['Squeeze', 13.5]] as [string, number][]).map(([l, t]) => ({ id: `beat-${l.toLowerCase()}`, lbl: l, act: () => { if (serpent.scenario !== 'ambush_hunt') applyScenario('ambush_hunt', true); seekToTime(t); } })) },
      { kind: 'h', lbl: 'Actions' },
      { kind: 'btns', buttons: [
        { id: 'strike', lbl: 'Strike (F)', act: () => serpent.triggerStrike() },
        { id: 'struggle', lbl: 'Prey struggle (S)', act: () => { if (serpent.scenario !== 'prey_constriction') applyScenario('prey_constriction', true); prey.triggerStruggle(); } },
        { id: 'skull', lbl: 'Skull close-up', act: () => { activePreset = 'C1_macro'; focusHead(1.12, 0.07, 1.16, 34); } },
      ] },
      { kind: 'range', id: 'jaw', lbl: 'Kinetic jaw gape', min: 0, max: 0.78, step: 0.02, live: true, get: () => serpent.jawOverride ?? 0, set: (v) => { serpent.jawOverride = v; serpent.refreshHead(); }, fmt: (v) => `${v.toFixed(2)} rad` },
    ] },
    { id: 'tel', lbl: 'Telemetry', hint: 'Live sim invariants and render cost; capture tools.', items: [
      { kind: 'read', id: 'perf', lbl: 'Perf', get: () => `${perfMs.toFixed(1)} ms · ${R.stats.calls} dc · ${(R.stats.tris / 1000).toFixed(0)}k △` },
      { kind: 'read', id: 'sc', lbl: 'Scenario', get: () => (m().huntStage ? `hunt · ${m().huntStage}` : m().scenario) },
      { kind: 'read', id: 'seg', lbl: 'Seg stretch', get: () => `${m().maxSegRatio.toFixed(3)}×`, ok: () => m().maxSegRatio <= 1.04 },
      { kind: 'read', id: 'pen', lbl: 'Pen self / bark / prey', get: () => `${m().maxSelfPen.toFixed(2)} / ${m().maxBarkPen.toFixed(2)} / ${m().maxPreyPen.toFixed(2)} m`, ok: () => m().maxSelfPen < 0.04 && m().maxBarkPen < 0.04 && m().maxPreyPen < 0.04 },
      { kind: 'read', id: 'wet', lbl: 'Wet / squeeze', get: () => `${m().wetMean.toFixed(2)} · sq ${m().squeeze.toFixed(2)}` },
      { kind: 'read', id: 'roam', lbl: 'Free roam', get: () => { const r = roam.state(); return r.enabled ? `snake ${r.snake} · croc ${r.croc} · phen ${r.phen}` : 'off'; } },
      { kind: 'toggle', id: 'overlay', lbl: 'Compact telemetry overlay in play', sub: 'Perf, stretch, penetration and free roam, top right', get: () => !!menu?.overlayOn, set: (v) => menu?.setOverlay(v) },
      { kind: 'h', lbl: 'Capture' },
      { kind: 'btns', buttons: [
        { id: 'copycam', lbl: 'Copy camera', sub: 'orbit JSON to clipboard', act: () => { copyCam(); } },
        { id: 'png', lbl: 'Save PNG', sub: 'current frame', act: () => { savePng(); } },
      ] },
    ] },
  ];
}
if (EXPLORER) {
  const panel = document.querySelector<HTMLElement>('#explorer-optics')!;
  for (const control of opticsControls()) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    const output = document.createElement('output');
    input.type = 'range';
    input.id = 'explorer-' + control.id;
    label.htmlFor = input.id;
    input.setAttribute('aria-label', control.lbl);
    input.min = String(control.min);
    input.max = String(control.max);
    input.step = String(control.step);
    input.value = String(control.get());
    output.value = control.fmt(control.get());
    input.addEventListener('input', () => {
      control.set(input.valueAsNumber);
      output.value = control.fmt(control.get());
    });
    label.append(control.lbl, output, input);
    panel.append(label);
  }
  document.querySelector<HTMLButtonElement>('[popovertarget="explorer-optics"]')!.disabled = false;
} else menu = new Menu({
  root: ui, canvas, test: TEST,
  scenarios: SCENARIOS.map((s) => ({ id: s.id, lbl: s.lbl })),
  presets: PRESET_LIST.map(([id, c]) => ({ id, lbl: c.lbl })),
  currentScenario: () => serpent.scenario,
  pickScenario: (id) => applyScenario(id as SerpentScenario, true),
  pickPreset: (id) => applyPreset(id as CamPresetId),
  walking: () => walker.active,
  setWalk: (on) => setWalk(on),
  freeRoam: () => roam.enabled,
  setFreeRoam,
  spawns: [{ id: 'gorge', lbl: 'Gorge bank (snake bough)' }, { id: 'falls', lbl: 'Falls pool shore' }, { id: 'valley', lbl: 'Lower valley island' }],
  spawn: (id) => { const sp = walkSpawns()[id]; if (!walker.active) setWalk(true, true); walker.place(sp.x, sp.z, sp.yaw, -0.05); },
  paused: () => paused,
  setPaused: (p) => { paused = p; if (p) walker.clearKeys(); refreshUI(); },
  walkSettings: walker.settings,
  getFov: () => walker.active ? walker.fov : walker.settings.fov,
  setFov: (v) => { walker.settings.fov = v; walker.fov = v; },
  saveWalk: () => { try { localStorage.setItem('serpent-lab.walk-settings', JSON.stringify(walker.settings)); } catch { /* private mode */ } },
  quality: () => quality,
  setQuality,
  volume: () => sound.volume,
  setVolume: (v) => sound.setVolume(v),
  muted: () => sound.muted,
  setMuted: (m) => sound.setMuted(m),
  lab: labTabs(),
  overlayReads: ['perf', 'seg', 'pen', 'roam'],
});

/** Default viewpoint: left bank above the E1 clearing, looking across to the cypress and the river. */
const WALK_SPAWN = { x: -9.2, z: 8.8, look: new Vector3(-4.2, 0.6, 1.2) };
let walkHintT = 0;
function setWalk(on: boolean, atSpawn = false) {
  if (on === walker.active) return;
  if (on) {
    // street view from where the orbit camera stood (if that is a legal place to stand), else the bank spawn
    const cp = camera.position;
    let x = cp.x, z = cp.z, yaw: number, pitch = 0;
    _wDir.subVectors(camFocus, cp);
    if (!atSpawn && walker.canStand(x, z) && walker.w_depthAt(x, z) < 0.1 && _wDir.lengthSq() > 1e-6) {
      yaw = Math.atan2(-_wDir.x, -_wDir.z);
      pitch = Math.max(-0.5, Math.min(0.4, Math.atan2(_wDir.y, Math.hypot(_wDir.x, _wDir.z)) * 0.5));
    } else {
      x = WALK_SPAWN.x; z = WALK_SPAWN.z;
      yaw = Math.atan2(-(WALK_SPAWN.look.x - x), -(WALK_SPAWN.look.z - z));
      pitch = -0.06;
    }
    walker.place(x, z, yaw, pitch);
    walker.fov = walker.settings.fov;
    walker.focus = walkFocusTarget = 6;
    birdFollow = false;
    walker.active = true;
    ui.classList.add('walking');
    canvas.classList.add('walk');
    const hint = $('#walk-hint');
    hint?.classList.remove('fade');
    clearTimeout(walkHintT);
    walkHintT = window.setTimeout(() => hint?.classList.add('fade'), 6000);
  } else {
    walker.active = false;
    walker.clearKeys();
    if (document.pointerLockElement === canvas) document.exitPointerLock?.();
    // hand back to the orbit camera looking at the same thing from the same place
    walker.dir(_wDir);
    orbit.target.copy(walker.eye).addScaledVector(_wDir, 4);
    orbit.pan.set(0, 0, 0);
    orbit.dist = 4;
    orbit.yaw = Math.atan2(-_wDir.x, -_wDir.z);
    orbit.pitch = -Math.asin(Math.max(-1, Math.min(1, _wDir.y)));
    orbit.fov = walker.fov;
    phenFollow = false;
    ui.classList.remove('walking');
    canvas.classList.remove('walk');
  }
  refreshUI();
}

/** (the old rail mirrored state here; the menu reads it live now) */
function refreshUI() { /* no-op */ }



function resize() {
  const w = innerWidth, h = innerHeight;
  R.resize(w, h);
  orbWebs.setResolution(w * Math.min(devicePixelRatio, 2), h * Math.min(devicePixelRatio, 2));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
if (!TEST) { try { const q = localStorage.getItem(QUALITY_KEY) as Quality | null; if (q === 'low' || q === 'medium') setQuality(q); } catch { /* private mode */ } }
applyLighting('forest');
// Warm-up: compile every scenario's programs (croc skin/head, Phenacodus coat + fur shells, splashes, their shadow
// variants) and JIT its code paths once at load, so the first switch into a scenario no longer hitches (was 30-70 ms).
for (const sc of (EXPLORER || Q.has('nowarm') ? [] : ['prey_constriction', 'ambush_hunt', 'phenacodus_run', 'river_emergence']) as SerpentScenario[]) {
  applyScenario(sc, true);
  for (let i = 0; i < 3; i++) stepSim(1 / 60, false);
  drawFrame(1 / 60);
}
applyScenario('bough_coil', true);
if (explorer) {
  setWalk(true, true);
  walker.place(-6.2, 8.6, -0.32, -0.08);
  setFreeRoam(true);
  document.querySelector('#explorer-status')!.textContent = matchMedia('(pointer: coarse)').matches
    ? 'Drag left to move · Drag right to look · Tap right to jump · Hold Dive underwater'
    : 'WASD move · Drag to look · Shift run / swim faster · C crouch · Space jump · Hold Q to dive';
} else if (Q.has('walk')) setWalk(true, true);

let last = performance.now();
function loop(now: number) {
  const dt = Math.min(EXPLORER ? 0.15 : 0.05, (now - last) / 1000);
  last = now;
  if (!paused) stepSim(Math.min(0.05, dt) * simSpeed);
  drawFrame(paused ? 1 / 60 : dt * simSpeed);
  menu?.tick(dt);
  menu?.updateHud(walker.active ? (roam.enabled ? 'On foot · free roam' : 'On foot') : (SCENARIOS.find((s) => s.id === serpent.scenario)?.lbl ?? serpent.scenario) + (paused ? ' · paused' : ''));
  if (!TEST) requestAnimationFrame(loop);
}
if (!TEST) requestAnimationFrame((t) => { last = t; loop(t); });
else drawFrame(1 / 60);

// ------------------------------------------------------------------ Headless automation API
const labApi = {
  ready: true,
  scenario(id: SerpentScenario, autoCam = true) { applyScenario(id, autoCam); drawFrame(1 / 60); return this.state(); },
  preset(id: CamPresetId) { applyPreset(id); drawFrame(1 / 60); },
  focusHead(yaw = 1.12, pitch = 0.07, dist = 1.16, fov = 34) { focusHead(yaw, pitch, dist, fov); drawFrame(1 / 60); },
  triggerStrike() { serpent.triggerStrike(); },
  triggerStruggle() { prey.triggerStruggle(); },
  setJaw(rad: number) {
    serpent.jawOverride = rad;
    serpent.refreshHead();
    drawFrame(1 / 60);
  },
  setDof(amt: number) { dofStrength = amt; drawFrame(1 / 60); },
  setLure(x: number, y: number, z: number) { serpent.setLure(new Vector3(x, y, z)); },
  setCam(opts: { target?: [number, number, number]; yaw?: number; pitch?: number; dist?: number; fov?: number }) {
    if (opts.target) { birdFollow = false; orbit.target.set(...opts.target); orbit.pan.set(0, 0, 0); phenFollow = false; }
    if (opts.yaw !== undefined) orbit.yaw = opts.yaw;
    if (opts.pitch !== undefined) orbit.pitch = opts.pitch;
    if (opts.dist !== undefined) orbit.dist = opts.dist;
    if (opts.fov !== undefined) orbit.fov = opts.fov;
    drawFrame(1 / 60);
  },
  phenFollow(on: boolean) { phenFollow = on; },
  phenState() {
    return {
      stage: phenDirector.stage, gait: phen.gait, speed: +phen.speed.toFixed(2), airborne: phen.airborne,
      root: [+phen.root.x.toFixed(2), +phen.rootY.toFixed(3), +phen.root.z.toFixed(2)], pitch: +phen.pitch.toFixed(3),
      clearance: +phen.minClearance().toFixed(3), stats: { ...phen.stats }, dstage: phenDirector.stage, reach: phen.legs.map((l) => +(l.foot.distanceTo(l.joint)).toFixed(3)), feet: phen.legs.map((l) => [+l.foot.x.toFixed(3), +l.foot.y.toFixed(3), +l.foot.z.toFixed(3), l.planted ? 1 : 0]),
    };
  },
  setShade(m: ShadeMode) { applyShade(m); refreshUI(); drawFrame(1 / 60); },
  setLight(m: LightMode) { applyLighting(m); refreshUI(); drawFrame(1 / 60); },
  setSun(azDeg: number, brk?: number) { applySunAzimuth(azDeg); if (brk !== undefined) sunBreak = brk; drawFrame(1 / 60); },
  setWater(on: boolean) { waterOn = on; refreshUI(); drawFrame(1 / 60); },
  /** gorge mist density (Lab tools > Optics slider; default off) */
  setMist(dens: number) { mistDens = Math.max(0, dens); refreshUI(); drawFrame(1 / 60); },
  setGizmos(on: boolean) { showGizmos = on; gizmoGroup.visible = on; serpent.gizmos.visible = on; refreshUI(); drawFrame(1 / 60); },
  stampWake(x: number, z: number, r = 1.2, s = 0.85) { wake.stamp(x, z, r, s); },
  stepBack() { stepBackFrame(); drawFrame(1 / 60); return this.state(); },
  /** Walk mode: on/off, optional placement {x, z, yaw, pitch} */
  walk(on: boolean, at?: { x: number; z: number; yaw: number; pitch?: number }) {
    setWalk(on);
    if (on && at) walker.place(at.x, at.z, at.yaw, at.pitch ?? 0);
    drawFrame(1 / 60);
    return walker.state();
  },
  walkInput(inp: { f?: number; s?: number; run?: boolean; crouch?: boolean; duck?: boolean; fov?: number; yaw?: number; pitch?: number; jump?: boolean }) {
    Object.assign(walker.input, { f: inp.f ?? 0, s: inp.s ?? 0, run: !!inp.run, crouch: !!inp.crouch, duck: !!inp.duck });
    if (inp.jump) walker.jump();
    if (inp.fov !== undefined) walker.fov = inp.fov;
    if (inp.yaw !== undefined) walker.yaw = inp.yaw;
    if (inp.pitch !== undefined) walker.pitch = inp.pitch;
  },
  /** advance sim + walker together (renders every 6th frame), returning the worst body penetration seen */
  walkStep(sec: number) {
    const n = Math.max(1, Math.round(sec * 60));
    let pen = 0, minEye = 9, maxEye = 0, maxDepth = 0, swam = 0, minEyeWater = 9, maxFeetY = -99;
    for (let i = 0; i < n; i++) {
      stepSim(1 / 60, false);
      if (i === n - 1 || (i % 6) === 0) drawFrame(1 / 60); else { walker.update(1 / 60); }
      pen = Math.max(pen, walker.penetration());
      const st = walker.state();
      minEye = Math.min(minEye, st.eyeAboveGround); maxEye = Math.max(maxEye, st.eyeAboveGround); maxDepth = Math.max(maxDepth, st.depth);
      maxFeetY = Math.max(maxFeetY, st.feet[1]);
      if (st.swimming) { swam++; if (!walker.input.duck) minEyeWater = Math.min(minEyeWater, st.eyeAboveWater); }
    }
    return { ...walker.state(), pen: +pen.toFixed(4), minEye, maxEye, maxDepth, swamSec: +(swam / 60).toFixed(2), minEyeWater, maxFeetY };
  },
  walkState() { return walker.state(); },
  copyCam() { return copyCam(); },
  camPos() { return camera.position.toArray().map((n) => +n.toFixed(3)); },
  savePng() { return savePng(); },
  /** free roam on / off (null = leave); returns the behaviour state */
  freeRoam(on: boolean | null = null) { if (on !== null) setFreeRoam(on); return roam.state(); },
  groundAt(x: number, z: number) { return +gorge.heightAt(x, z).toFixed(3); },
  surfaceAt(x: number, z: number) { return +gorge.surfaceTopAt(x, z).toFixed(3); },
  roamBodies() {
    const b = prey.body!;
    return { snakeHead: serpent.pos[0].toArray().map((v) => +v.toFixed(2)), crocNeck: [+b.neck.x.toFixed(2), +b.neck.y.toFixed(2), +b.neck.z.toFixed(2)], crocMode: b.mode,
      phen: [+phen.root.x.toFixed(2), +phen.rootY.toFixed(2), +phen.root.z.toFixed(2)], phenGait: phen.gait, bird: riverBird.group.position.toArray().map((v) => +v.toFixed(2)) };
  },
  /** pass 3 (walk feel probe): step sim + walker at 60 Hz without rendering and record the camera every frame at full
   *  precision; look = mouse px per frame (cycled), applied through the same path as pointer-lock mousemove */
  walkTrace(sec: number, look?: number[]) {
    const n = Math.max(1, Math.round(sec * 60));
    const out = { eye: [] as number[][], yaw: [] as number[], pitch: [] as number[], roll: [] as number[], fov: [] as number[], feetY: [] as number[], air: [] as boolean[] };
    for (let i = 0; i < n; i++) {
      if (look) { const d = look[i % look.length]; if (d) walker.look(d, 0); }
      stepSim(1 / 60, false);
      walker.update(1 / 60);
      const v = walker.view();
      out.eye.push([v.eye.x, v.eye.y, v.eye.z]); out.yaw.push(v.yaw); out.pitch.push(v.pitch); out.roll.push(v.roll); out.fov.push(v.fov);
      out.feetY.push(walker.feet.y); out.air.push(walker.air);
    }
    return out;
  },
  understory() { return gorge.root.userData.understory; },
  /** review: show / hide every object with this name in any scene */
  setVisible(name: string, on: boolean) { let n = 0; for (const sc of [world, water, fx]) sc.traverse((o) => { if (o.name === name) { o.visible = on; n++; } }); drawFrame(1 / 60); return n; },
  webs() { return orbWebs.group.children.length ? (orbWebs as unknown as { centres?: number[][] }).centres ?? [] : []; },
  /** falls probe (verify): sheet ends vs the two water levels, pool depth, the gully path ends */
  falls() {
    const P = fallsWorld(3, 0), U = fallsWorld(-8, 0.35);
    const top = fallsWorld(RAMP.a0 - 1, RAMP.c), bot = fallsWorld(RAMP.a1, RAMP.c);
    return {
      ...fallsSheetStats(), H: FALLS_H,
      upLevel: waterLevelAt(U.x, U.z), poolLevel: waterLevelAt(P.x, P.z), poolBed: gorge.heightAt(P.x, P.z),
      rampTop: [top.x, top.z], rampBot: [bot.x, bot.z], downYaw: Math.atan2(-FALLS.fx, -FALLS.fz),
      pool: [P.x, P.z],
    };
  },
  walkMap(res = 0.25) { return walker.reachMap(WALK_SPAWN.x, WALK_SPAWN.z, res); },
  stepFwd() { stepForwardFrame(); drawFrame(1 / 60); return this.state(); },
  /** record-and-step (like the live loop): n frames with back-step history */
  stepRec(n = 1) { for (let i = 0; i < n; i++) stepSim(1 / 60, true); drawFrame(1 / 60); return this.state(); },
  histLen() { return snapHistory.length; },
  stepOne(dt = 1 / 60) { stepSim(dt, false); drawFrame(dt); return this.state(); },
  /** Advance the sim without rendering (for long behaviour probes). */
  simOnly(sec: number) { const n = Math.max(1, Math.round(sec * 60)); for (let i = 0; i < n; i++) stepSim(1 / 60, false); return this.state(); },
  /** Spine joints with local water & ground height (probe / invariant use). */
  spine() {
    return serpent.pos.map((p, i) => [
      +p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3), +serpent.rad[i].toFixed(3),
      +riverHeight(p.x, p.z).toFixed(3), +gorge.heightAt(p.x, p.z).toFixed(3),
    ]);
  },
  play(sec: number) {
    const n = Math.max(1, Math.round(sec * 60));
    for (let i = 0; i < n; i++) { stepSim(1 / 60, false); if (i === n - 1 || (i % 6) === 0) drawFrame(1 / 60); }
    drawFrame(1 / 60);
    return this.state();
  },
  qOverride(o: { rays?: number; refl?: number; sheet?: number; mist?: number; islandMist?: number }) { Object.assign(qOverride, o); for (const k of Object.keys(o) as (keyof typeof o)[]) if (o[k] === null) delete qOverride[k]; },
  /** render-quality state (walk / orbit parity probe) */
  quality() {
    const sc = sun.shadow.camera;
    return {
      walk: walker.active, shadowHalf: +sc.right.toFixed(2), farHalf: +sunFar.shadow.camera.right.toFixed(2), shadowMap: sun.shadow.mapSize.x, normalBias: +sun.shadow.normalBias.toFixed(4),
      pr: +gl.getPixelRatio().toFixed(2), scale: R.scale, fov: +camera.fov.toFixed(1), near: camera.near, far: camera.far,
      dof: +(R.post.uDofAmt.value as number).toFixed(3), focus: +(R.post.uFocusDist.value as number).toFixed(2),
      rays: R.post.uRays.value, lensWet: +(R.post.uLensWet.value as number).toFixed(2), ao: R.ao, contact: R.contact, refl: R.planarRefl,
    };
  },
  /** frame cost split: sim (with history snapshots, as in play) vs render (GPU finished) */
  perfSplit(frames = 60) {
    const g = gl.getContext();
    drawFrame(1 / 60); g.finish();
    let sim = 0, draw = 0;
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now(); stepSim(1 / 60); const t1 = performance.now(); drawFrame(1 / 60); g.finish(); const t2 = performance.now();
      sim += t1 - t0; draw += t2 - t1;
    }
    return { sim: +(sim / frames).toFixed(2), draw: +(draw / frames).toFixed(2), ms: +((sim + draw) / frames).toFixed(2), calls: R.stats.calls, tris: R.stats.tris };
  },
  perf(frames = 60) {
    const g = gl.getContext();
    drawFrame(1 / 60);
    g.finish();
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) { stepSim(1 / 60); drawFrame(1 / 60); }
    g.finish();
    return { ms: +((performance.now() - t0) / frames).toFixed(2), calls: R.stats.calls, tris: R.stats.tris };
  },
  checkNaN() {
    const g = gl.getContext();
    drawFrame(1 / 60);
    const W = g.drawingBufferWidth, H = g.drawingBufferHeight;
    const buf = new Uint8Array(W * H * 4);
    g.readPixels(0, 0, W, H, g.RGBA, g.UNSIGNED_BYTE, buf);
    let black = 0;
    for (let i = 0; i < buf.length; i += 16) if (buf[i] < 2 && buf[i + 1] < 2 && buf[i + 2] < 2) black++;
    return black;
  },
  /** item 8: the values every Lab tools control drives (menu_check reads them back) */
  labVals() {
    return { shade: shadeMode, light: lightMode, water: waterOn, gizmos: showGizmos, dof: dofStrength, az: sunAzDeg, brk: sunBreak, mist: mistDens, flow: riverFlow,
      speed: simSpeed, t: simTime, frame: frameNum, paused, scenario: serpent.scenario, jaw: serpent.jawOverride ?? null, preset: activePreset, roam: roam.enabled };
  },
  state() {
    return {
      preset: activePreset,
      t: +simTime.toFixed(2),
      trunkPts: gorge.cypressPath.trunk.length,
      boughPts: gorge.cypressPath.bough.length,
      bvhTris: Math.round(gorge.collider.getAttribute('position').count / 3),
      calls: R.stats.calls,
      tris: R.stats.tris,
      ...serpent.metrics,
    };
  },
};
(window as unknown as { __lab: typeof labApi }).__lab = labApi;
Object.assign(window as unknown as Record<string, unknown>, { __sound: sound });
if (TEST) Object.assign(window as unknown as Record<string, unknown>, { __riverBird: riverBird, __serpent: serpent, __walker: walker, __phen: phen, __phenDirector: phenDirector, __prey: prey, __roam: roam, __R: R, __sound: sound });
