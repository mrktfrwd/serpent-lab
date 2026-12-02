/**
 * Paleocene Cloud-Forest River Gorge Arena (Milestone 5 Hyper-Realism Pass):
 *   - Botanical pinnate fern texture atlas + normal map, wispy moss_tuft hanging garlands
 *   - 3D silhouette velvety moss cushions crowning the hero cypress bough (B1 & C1 macro!)
 *   - Glossy wet decaying leaf litter & forest twigs scattered around the E1 mud constriction clearing
 *   - Rich dark understory framing behind C1 macro skull + mossy foreground boulder haul for D1
 */
import { Euler, DataTexture, LinearFilter,
  AdditiveBlending, BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, PlaneGeometry, Points, Quaternion, Ray, ShaderMaterial, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import {
  boulderMaterial, cypressBarkMaterial, fallenLogMaterial, floraMaterial, fungiMaterial, gorgeTerrainMaterial, WORLD,
} from './materials';
import { riverCenterX, riverPerpDist, RIVER_HALF_WIDTH } from '../water/river';
import { distToAnyTrail, distToTrail, trailBlocks } from './trails';
import { buildUnderstory, frond } from './understory';
import { gorgeHeightAt } from './terrain';
import { corridorHalfWidth, FALLS_H, fallsField, fallsLevel, fallsLocal, fallsWorld, inFallsClearing, islandHalf, pointBar, POOL_W, valleyFloor } from '../water/falls_field';
const POOL_RIM_C = POOL_W - 2.5;
import { makeFallsLandform } from './falls';
import { worldSdf } from './world_bounds';
import { CanopyGrid, makeDioramaPlinth, makeIslandMist, type IslandMist } from './diorama';

export interface Occluder { x: number; z: number; r: number; y0: number; y1: number }
export interface SpineNode { p: Vector3; r: number }
export interface CypressPath { trunk: SpineNode[]; bough: SpineNode[] }

export interface GorgeArena {
  root: Group;
  motes: Points;
  bvh: MeshBVH;
  collider: BufferGeometry;
  heightAt: (x: number, z: number) => number;
  /** top of everything solid (terrain, boulders, root knees, logs) within 1.6 m above the terrain; 5 cm memo grid */
  surfaceTopAt: (x: number, z: number) => number;
  cypressPos: Vector3;
  cypressPath: CypressPath;
  wakeObstructions: { x: number; z: number; r: number }[];
  /** vertical-cylinder sight blockers (flora, trunks) for camera line-of-sight tests */
  occluders: Occluder[];
  boughMid: Vector3;
  mudClearing: Vector3;
  /** 0..1 forest-floor fern density (understory.ts) */
  floraDensity: (x: number, z: number) => number;
  /** smooth 2D canopy-top elevation map built from all placed trees (for zoomed-out orbit clearance) */
  canopyHeightAt: (x: number, z: number) => number;
  /** drifting Paleocene cloud-mist veil hugging the floating island keel when zoomed out */
  islandMist: IslandMist;
}

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Memoised downward ray onto the collider from 1.6 m above the terrain (so the overhead bough is never hit).
 * Lazily filled 5 cm cells: creatures only ever query the few square metres they stand on.
 */
function makeSurfaceTop(bvh: MeshBVH) {
  const memo = new Map<number, number>();
  const ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
  const CELL = 0.05;
  return (x: number, z: number) => {
    const ix = Math.round(x / CELL), iz = Math.round(z / CELL);
    const key = (ix + 20000) * 40000 + (iz + 20000);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    const cx = ix * CELL, cz = iz * CELL;
    const g = gorgeHeightAt(cx, cz);
    ray.origin.set(cx, g + 1.6, cz);
    const h = bvh.raycastFirst(ray, DoubleSide, 0, 1.7);
    const y = h ? Math.max(g, h.point.y) : g;
    memo.set(key, y);
    return y;
  };
}

export { gorgeHeightAt } from './terrain';

function stripForBvh(g: BufferGeometry): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(n.attributes)) if (k !== 'position') n.deleteAttribute(k);
  return n;
}

function prepMesh(g: BufferGeometry): BufferGeometry {
  const n = g.index ? g.toNonIndexed() : g;
  if (!n.getAttribute('normal')) n.computeVertexNormals();
  return n;
}

function makeHorsetailGeo(): BufferGeometry {
  // Equisetum stem: 10 ridged faces, 6 rings for the sway, whorls of thin jointed branches angled up from the nodes
  // (uv.y runs along every part so the shader puts the dark node sheaths at the joints)
  const parts: BufferGeometry[] = [];
  const h = 1.28;
  // slim (giant horsetails are 1-3 cm across) and tapering to a point: walk mode saw thick flat-topped tubes
  const stem = new CylinderGeometry(0.0016, 0.0135, h, 10, 8);
  {
    const pa = stem.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const u = (pa.getY(i) + h / 2) / h;
      // near-constant girth up the stem, then the last ~15 % narrows to the tip
      const k = (0.62 + 0.38 * (1 - u)) * (u > 0.85 ? 1 - (u - 0.85) / 0.15 * 0.75 : 1) / ((0.0016 + (0.0135 - 0.0016) * (1 - u)) / 0.0135);
      pa.setX(i, pa.getX(i) * k); pa.setZ(i, pa.getZ(i) * k);
    }
  }
  stem.translate(0, h * 0.5, 0);
  parts.push(prepMesh(stem));
  for (let w = 0; w < 6; w++) {
    const wy = 0.26 + w * 0.165;
    const len = 0.23 - w * 0.026;
    const nb = 8;
    for (let k = 0; k < nb; k++) {
      const ang = (k / nb) * Math.PI * 2 + w * 0.41;
      const br = new CylinderGeometry(0.0008, 0.0026, len, 3, 1);
      br.translate(0, len * 0.5, 0);
      br.rotateZ(0.62 - w * 0.03);
      br.rotateY(ang);
      br.translate(0, wy, 0);
      parts.push(prepMesh(br));
    }
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** Graceful arched Paleocene fern rosette mapped cleanly to 1024px botanical fern_atlas.png & fern_nor.png! */
function makeTreeFernGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let f = 0; f < 9; f++) {
    const az = (f / 9) * Math.PI * 2 + (f % 2) * 0.22;
    const frondLen = 1.58 + (f % 3) * 0.26;
    const frondW = 0.72 + (f % 2) * 0.14;
    const g = new PlaneGeometry(frondW, frondLen, 2, 6);
    const pa = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < pa.count; i++) {
      const lx = pa.getX(i);
      const ly = pa.getY(i);
      const u = (ly + frondLen * 0.5) / frondLen;
      uv.setXY(i, (lx / frondW) + 0.5, u);
      const dist = u * frondLen;
      const droop = Math.sin(u * Math.PI * 0.80) * 0.64 - u * u * 0.44;
      const vFold = -Math.abs(lx) * 0.24;
      pa.setXYZ(i, lx, 0.40 + droop + vFold, dist);
    }
    g.rotateY(az);
    g.computeVertexNormals();
    parts.push(prepMesh(g));
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** Delicate wispy hanging cloud-forest moss garlands mapped to moss_tuft.png (uv.y=1 top attachment, 0 bottom tips)! */
function makeHangingMossGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const ang of [0, Math.PI * 0.52]) {
    const g = new PlaneGeometry(0.42, 0.96, 2, 5);
    const pa = g.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i);
      const u = (0.48 - y) / 0.96;
      pa.setX(i, pa.getX(i) * (1 - u * 0.35) + Math.sin(u * 5.0 + ang) * 0.025);
    }
    g.translate(0, -0.48, 0);
    g.rotateY(ang);
    parts.push(prepMesh(g));
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** Plush velvety 3D silhouette moss cushions crowning the mossy cypress bough (B1/C1 macro!). */
function makeMossCushionGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const ang of [0, Math.PI * 0.35, Math.PI * 0.70]) {
    const g = new PlaneGeometry(0.24, 0.048, 2, 2);
    g.translate(0, 0.018, 0);
    g.rotateY(ang);
    parts.push(prepMesh(g));
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

function makeBromeliadGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let ring = 0; ring < 2; ring++) {
    const count = ring === 0 ? 7 : 10;
    for (let k = 0; k < count; k++) {
      const az = (k / count) * Math.PI * 2 + ring * 0.42;
      const len = ring === 0 ? 0.42 : 0.64;
      const w = ring === 0 ? 0.11 : 0.14;
      const g = new PlaneGeometry(w, len, 2, 6);
      const pa = g.getAttribute('position');
      const uv = g.getAttribute('uv');
      for (let i = 0; i < pa.count; i++) {
        const lx = pa.getX(i), ly = pa.getY(i);
        const u = (ly + len * 0.5) / len;
        uv.setXY(i, (lx / w) + 0.5, u);
        const arch = ring === 0
          ? u * 0.34 - u * u * 0.12
          : Math.sin(u * Math.PI * 0.72) * 0.34 - u * u * 0.24;
        const dist = u * len * (ring === 0 ? 0.65 : 0.96);
        const cup = Math.abs(lx) * 0.18;
        pa.setXYZ(i, lx, 0.04 + arch + cup, dist);
      }
      g.rotateY(az);
      g.computeVertexNormals();
      parts.push(prepMesh(g));
    }
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** tree-fern trunk top in the trunk's own frame (the crown and the dead-frond skirt are placed here) */
const TF_TOP = new Vector3(Math.sin(2.4) * 0.22, 3.25, 0);
function makeTallTreeFernTrunkGeo(): BufferGeometry {
  // columnar (tree-fern trunks barely taper), a swollen fibrous root mantle at the foot, and a knob of frond bases at
  // the top that the crown grows out of (walk mode: the trunk came to a point under a crown floating ~0.4 m above it)
  const g = new CylinderGeometry(0.14, 0.19, 3.4, 10, 10);
  const pa = g.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i) + 1.7;
    const u = y / 3.4;
    const mantle = 1 + 0.55 * Math.max(0, 1 - u / 0.14) ** 2;
    const ang = Math.atan2(pa.getZ(i), pa.getX(i));
    const knobble = 1 + 0.06 * Math.sin(ang * 5 + y * 7) * Math.sin(y * 13);
    pa.setX(i, pa.getX(i) * mantle * knobble + Math.sin(u * 2.4) * 0.22);
    pa.setZ(i, pa.getZ(i) * mantle * knobble);
    pa.setY(i, y - 0.15);
  }
  g.computeVertexNormals();
  const knob = new IcosahedronGeometry(0.2, 2);
  knob.scale(1, 0.75, 1);
  knob.translate(TF_TOP.x, TF_TOP.y + 0.02, TF_TOP.z);
  const m = mergeGeometries([prepMesh(g), prepMesh(knob)], false)!;
  return m;
}

/** the skirt of dead fronds hanging under a tree-fern crown */
function makeTreeFernSkirtGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let f = 0; f < 8; f++) {
    const az = (f / 8) * Math.PI * 2 + hash2(f, 3.3) * 0.5;
    parts.push(frond(0.75 + hash2(f, 5.1) * 0.35, 0.34, -1.05 - hash2(f, 7.7) * 0.35, -0.25, az, 5, 0));
  }
  const m = mergeGeometries(parts, false)!;
  m.translate(TF_TOP.x, TF_TOP.y - 0.04, TF_TOP.z);
  m.computeVertexNormals();
  return m;
}

function makeSunMotes(): Points {
  const count = 180;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = -6 + hash2(i, 81.1) * 20;
    pos[i * 3 + 1] = 2.6 + hash2(i, 83.7) * 6.5;
    pos[i * 3 + 2] = -16 + hash2(i, 87.3) * 22;
    seed[i * 3] = hash2(i, 91.1);
    seed[i * 3 + 1] = hash2(i, 93.7);
    seed[i * 3 + 2] = 0.6 + hash2(i, 97.3) * 1.4;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new BufferAttribute(seed, 3));
  const mat = new ShaderMaterial({
    uniforms: { uTime: WORLD.uTime, uSunAmt: WORLD.uSunAmt },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute vec3 aSeed;
      varying float vAlpha;
      void main(){
        vec3 p = position;
        float t = uTime * 0.22 + aSeed.x * 20.0;
        p.x += sin(t * 0.9 + aSeed.y * 6.28) * 0.45;
        p.y += cos(t * 0.7 + aSeed.x * 6.28) * 0.28;
        p.z += sin(t * 0.6 + aSeed.z * 3.14) * 0.35;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp((16.0 * aSeed.z) / max(1.2, -mv.z), 1.2, 4.5);
        vAlpha = smoothstep(26.0, 4.0, -mv.z) * (0.45 + 0.55 * sin(uTime * 1.2 + aSeed.x * 15.0));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSunAmt;
      varying float vAlpha;
      void main(){
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float glow = pow(1.0 - d, 2.2);
        gl_FragColor = vec4(vec3(0.95, 0.84, 0.58) * glow * 0.22 * uSunAmt, glow * vAlpha * 0.36);
      }
    `,
  });
  const pts = new Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 15;
  return pts;
}

/** tag every vertex of a card with its card id (conifer material: per-card seed for the spray pattern) */
function tagCard(g: BufferGeometry, id: number): BufferGeometry {
  const n = g.getAttribute('position').count;
  g.setAttribute('aCard', new BufferAttribute(new Float32Array(n).fill(id), 1));
  return g;
}

function makeConiferCanopyGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  // crown starts ~5.5 m up the trunk: cloud-forest conifers self-prune their lower boughs (and at walk scale a 7 m card
  // at head height read as a flat green slab).
  // Leaf-scale pass (1 Dec): the crown used to be 8 tiers x 3 cards of up to 7.4 x 6.4 m, so each card's 11 branchlets
  // were ~3 m long fans (read as giant cut-out hands, and as stiff pale starbursts from the orbit cameras). Same crown
  // volume, now ~10 tiers of many 1.9-3.0 m branch sprays scattered through the disc with random lean and azimuth.
  let cid = 0;
  for (let tier = 0; tier < 10; tier++) {
    const u = tier / 9;
    const y = 6.3 + u * 10.8;
    const rad = (5.0 - u * 2.5) * (0.9 + (tier % 2) * 0.16);
    const nCards = Math.max(4, Math.round(4.6 * rad * rad / 5.2));
    for (let k = 0; k < nCards; k++) {
      const h = (m: number) => hash2(tier * 53 + k * 7.31, m);
      const w = 1.9 + h(1.7) * 1.1;
      const g = new PlaneGeometry(w, w * (0.82 + h(2.9) * 0.14), 1, 1);
      g.rotateX(-Math.PI * 0.5 + 0.22 + h(3.3) * 0.62);
      g.rotateY(h(4.1) * Math.PI * 2);
      const az = h(5.3) * Math.PI * 2, rr = Math.sqrt(h(6.1)) * rad * 0.82;
      g.translate(Math.cos(az) * rr, y + (h(7.7) - 0.5) * 1.3, Math.sin(az) * rr);
      parts.push(tagCard(prepMesh(g), cid++));
    }
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

function makeBgTrunkGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  // Tapered cloud-forest spire trunk tucked cleanly inside conifer canopy cone (zero bare sticks poking into mist!)
  // 18 sides, 10 rings + a buttressed root flare: walk mode stands right next to these
  const trunk = new CylinderGeometry(0.08, 0.92, 15.6, 18, 10);
  const pa = trunk.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i), y = pa.getY(i) + 7.8, z = pa.getZ(i);
    const u = Math.max(0, Math.min(1, y / 15.6));
    const ang = Math.atan2(z, x);
    const flare = 1 + 0.55 * Math.max(0, 1 - u / 0.09) ** 2 * (0.75 + 0.25 * Math.sin(ang * 4 + 1.3));
    const flute = flare * (1 + 0.16 * Math.sin(ang * 7 + u * 2.5) * ((1 - u) ** 1.5) + 0.05 * Math.sin(ang * 13 + u * 9));
    const bendX = Math.sin(u * 2.6) * 0.28;
    pa.setXYZ(i, x * flute + bendX, y - 0.8, z * flute);
  }
  trunk.computeVertexNormals();
  parts.push(prepMesh(trunk));
  for (let b = 0; b < 3; b++) {
    const by = 4.6 + b * 2.4;
    const az = b * 2.2 + 0.4;
    const blen = 2.0 - b * 0.38;
    const limb = new CylinderGeometry(0.03, 0.13, blen, 5, 2);
    limb.translate(0, blen * 0.5, 0);
    limb.rotateZ(1.22);
    limb.rotateY(az);
    limb.translate(0, by, 0);
    parts.push(prepMesh(limb));
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

export async function buildGorgeArena(): Promise<GorgeArena> {
  const root = new Group();
  const collideParts: BufferGeometry[] = [];
  const wakeObstructions: { x: number; z: number; r: number }[] = [];
  const occluders: Occluder[] = [];
  occluders.push({ x: -5.6, z: -1.8, r: 1.5, y0: -1, y1: 30 }); // hero cypress trunk + buttresses

  // 0. Worn game-trail mask (walk mode): 512^2 over the 84 m terrain, 1 on the trail centre line -> 0 by ~0.9 m
  {
    const N = 512, data = new Uint8Array(N * N * 4);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -42 + (i + 0.5) / N * 84, z = -42 + (j + 0.5) / N * 84;
      const d = distToAnyTrail(x, z);
      const v = d < 1.2 ? Math.max(0, Math.min(1, 1 - (d - 0.25) / 0.7)) : 0;
      data[(j * N + i) * 4] = Math.round(v * 255);
    }
    const tex = new DataTexture(data, N, N);
    tex.magFilter = LinearFilter; tex.minFilter = LinearFilter; tex.needsUpdate = true;
    WORLD.tTrail.value = tex;
  }

  // 1. Continuous river gorge terrain mesh
  const terrainGeo = new PlaneGeometry(84, 84, 128, 128);
  terrainGeo.rotateX(-Math.PI / 2);
  {
    const pa = terrainGeo.getAttribute('position');
    for (let i = 0; i < pa.count; i++) pa.setY(i, gorgeHeightAt(pa.getX(i), pa.getZ(i)));
    terrainGeo.computeVertexNormals();
  }
  const terrainMesh = new Mesh(terrainGeo, gorgeTerrainMaterial());
  terrainMesh.receiveShadow = true;
  root.add(terrainMesh);
  collideParts.push(stripForBvh(terrainGeo));
  // 1b. Terrain beyond the original 84 m square, west and downstream, where the lower river runs on from the falls
  // basin (same 84/128 m grid so the seams share vertices; collides: the lower reach west of the basin is walkable)
  {
    const D = 84 / 128;
    const ext = (x0: number, z0: number, nx: number, nz: number, collide = true) => {
      const g = new PlaneGeometry(nx * D, nz * D, nx, nz);
      g.rotateX(-Math.PI / 2);
      g.translate(x0 + nx * D / 2, 0, z0 + nz * D / 2);
      const pa = g.getAttribute('position');
      for (let i = 0; i < pa.count; i++) pa.setY(i, gorgeHeightAt(pa.getX(i), pa.getZ(i)));
      g.computeVertexNormals();
      const m = new Mesh(g, terrainMesh.material);
      m.receiveShadow = true;
      root.add(m);
      if (collide) collideParts.push(stripForBvh(g));   // pass 2: the lower reach (point bar, G1) is walkable now
    };
    ext(-42 - 48 * D, 42, 48 + 128, 48);          // downstream strip, z 42 -> 73.5
    ext(-42 - 48 * D, -42 + 64 * D, 48, 64);       // west strip, z 0 -> 42
    ext(-42 - 112 * D, -42 + 64 * D, 64, 126);     // pass 3: the lower valley (K1/K2), x -115.5 -> -73.5, z 0 -> 82.7
    ext(-42 - 112 * D, -42 + 190 * D, 64, 42, false);   // its south wall top, z 82.7 -> 110.25 (beyond the walk bound)
    ext(-42 - 48 * D, -16 * D, 48, 16, false);          // NW smooth island fillet, x -73.5 -> -42, z -10.5 -> 0
    ext(-42 - 48 * D, 42 + 48 * D, 120, 44, false);     // SW/S smooth island fillet, x -73.5 -> +5.25, z 73.5 -> 102.4
    ext(-42 - 196 * D, 16 * D, 84, 152, false);         // western island closure, x -170.6 -> -115.5, z 10.5 -> 110.25
  }

  // 2. Hero Buttressed Bald-Cypress (cypress.glb) + climbable spine
  const loader = new GLTFLoader();
  const cypressPos = new Vector3(-5.6, 0.25, -1.8);
  const cypParts: BufferGeometry[] = [];
  const barkMat = cypressBarkMaterial();
  const cGltf = await loader.loadAsync(new URL('models/cypress.glb', document.baseURI).href);
  cGltf.scene.position.copy(cypressPos);
  cGltf.scene.updateMatrixWorld(true);
  cGltf.scene.traverse((o) => {
    if (o instanceof Mesh) {
      o.material = barkMat;
      o.castShadow = true;
      o.receiveShadow = true;
      const wg = stripForBvh(o.geometry);
      wg.applyMatrix4(o.matrixWorld);
      collideParts.push(wg);
      cypParts.push(wg);
    }
  });
  root.add(cGltf.scene);
  // the bark surface, for seating epiphytes / moss on it (they were placed at fixed heights and floated once the
  // buttresses were rebuilt)
  const cypBvh = new MeshBVH(mergeGeometries(cypParts.map((g) => g.clone()), false)!);
  const _sr = new Ray(new Vector3(), new Vector3(0, -1, 0));
  /** first bark hit straight down from `above` m over (x, z), or null */
  const barkTop = (x: number, z: number, y: number, above = 1.2) => {
    _sr.origin.set(x, y + above, z);
    const h = cypBvh.raycastFirst(_sr, DoubleSide, 0, above + 2.5);
    return h ? { y: h.point.y, ny: h.face ? h.face.normal.y : 1 } : null;
  };

  // 2a. Hero cypress crown (walk mode looked up at bare stubs): drooping feathery needle sprays (bald-cypress
  // foliage) on the outer halves of the four upper boughs, the trunk top, and above the far end of the river bough and
  // its fork (clear of the coil zone). Same needle-spray card shader as the forest conifers; no cast shadow (card
  // shadows read as rectangles), the canopy dapple carries the light.
  {
    const toW = (x: number, y: number, z: number) => new Vector3(x, y, z).add(cypressPos);
    const limbs: Vector3[][] = [
      [toW(-0.1, 4.6, 0.1), toW(-2.4, 6.2, 1.5), toW(-4.8, 8.1, 2.9)],
      [toW(0, 6.4, -0.05), toW(2.6, 8.2, -1.8), toW(5.4, 10.1, -3.4)],
      [toW(-0.3, 8.2, 0.1), toW(-3.1, 10.4, -1.6), toW(-5.8, 12.2, -3.2)],
      [toW(-0.2, 7.2, 0.1), toW(1.6, 9.4, 2.8), toW(3.2, 11.4, 5.2)],
      [toW(-0.38, 9.2, 0.1), toW(-0.5, 11.6, 0.0), toW(-0.55, 13.8, -0.08)],
      [toW(7.8, 4.45, 0.25), toW(9.4, 5.55, -0.45)],
      [toW(9.35, 4.45, 1.45), toW(10.95, 5.65, 1.75)],
    ];
    const pts: { p: Vector3; s: number }[] = [];
    limbs.forEach((L, li) => {
      const n = L.length === 2 ? 3 : 5;
      for (let k = 0; k < n; k++) {
        const t = (L.length === 2 ? 0.3 : 0.45) + (k / (n - 1)) * (L.length === 2 ? 0.7 : 0.55);
        // quadratic bezier-ish along the control points
        const a = L[0], b = L[1], c = L[L.length - 1];
        const q = L.length === 2 ? a.clone().lerp(b, t) : a.clone().multiplyScalar((1 - t) ** 2).addScaledVector(b, 2 * (1 - t) * t).addScaledVector(c, t * t);
        pts.push({ p: q.add(new Vector3(0, li >= 5 ? 0.9 : 0.35, 0)), s: li === 4 ? 1.35 : 1.0 });
      }
    });
    const cardGeo = new PlaneGeometry(2.2, 2.2, 1, 1);
    cardGeo.rotateX(-Math.PI / 2);
    tagCard(cardGeo, 0);
    const crownMat = floraMaterial([0.085, 0.140, 0.052], 'conifer');
    const mats: Matrix4[] = [];
    const qq = new Quaternion(), e = new Euler(), cp = new Vector3(), cs = new Vector3();
    pts.forEach((c, ci) => {
      for (let k = 0; k < 64; k++) {
        const h = (m: number) => hash2(ci * 17 + k, m);
        const r = 0.35 + h(1.1) * 1.1 * c.s;
        const a = h(2.3) * Math.PI * 2;
        cp.set(c.p.x + Math.cos(a) * r, c.p.y + (h(3.7) - 0.6) * 0.9, c.p.z + Math.sin(a) * r);
        // sprays droop outward from the limb (bald-cypress habit)
        e.set((h(4.1) - 0.5) * 0.7 + Math.sin(a) * 0.35, h(5.3) * Math.PI * 2, (h(6.7) - 0.5) * 0.7 - Math.cos(a) * 0.35);
        qq.setFromEuler(e);
        // bald-cypress spray scale: 0.5-0.85 m cards (were 1.3-2.9 m: each read as a giant starfish leaf)
        const sz = (0.23 + h(7.9) * 0.16) * c.s;
        cs.set(sz, sz, sz);
        mats.push(new Matrix4().compose(cp, qq, cs));
      }
    });
    const crown = new InstancedMesh(cardGeo, crownMat, mats.length);
    mats.forEach((m, i) => crown.setMatrixAt(i, m));
    crown.receiveShadow = true;
    crown.name = 'CypressCrown';
    root.add(crown);
  }

  const rawPath = await (await fetch(new URL('models/cypress_path.json', document.baseURI).href)).json() as {
    trunk: { p: [number, number, number]; r: number }[];
    bough: { p: [number, number, number]; r: number }[];
  };
  const cypressPath: CypressPath = {
    trunk: rawPath.trunk.map((n) => ({ p: new Vector3(...n.p).add(cypressPos), r: n.r })),
    bough: rawPath.bough.map((n) => ({ p: new Vector3(...n.p).add(cypressPos), r: n.r })),
  };
  const boughMid = cypressPath.bough[Math.floor(cypressPath.bough.length * 0.45)].p.clone();

  wakeObstructions.push(
    { x: cypressPos.x + 3.10, z: cypressPos.z + 0.92, r: 0.42 },
    { x: cypressPos.x + 3.65, z: cypressPos.z + 1.55, r: 0.35 },
    { x: cypressPos.x + 2.82, z: cypressPos.z - 0.72, r: 0.38 },
  );

  // 3. Copper-Brown Fallen Log + Shingled Shelf Fungi (F1.jpg!)
  const logGltf = await loader.loadAsync(new URL('models/fallen_log.glb', document.baseURI).href);
  const logMat = fallenLogMaterial();
  const funMat = fungiMaterial();
  logGltf.scene.position.set(4.65, gorgeHeightAt(4.65, 5.3) + 0.14, 5.3);
  logGltf.scene.rotation.set(0.14, -0.50, -0.15);
  logGltf.scene.scale.set(1.12, 1.12, 1.12);
  logGltf.scene.updateMatrixWorld(true);
  logGltf.scene.traverse((o) => {
    if (o instanceof Mesh) {
      o.material = o.name.includes('Fungi') ? funMat : logMat;
      o.castShadow = true;
      o.receiveShadow = true;
      if (!o.name.includes('Fungi')) {
        const wg = stripForBvh(o.geometry);
        wg.applyMatrix4(o.matrixWorld);
        collideParts.push(wg);
      }
    }
  });
  root.add(logGltf.scene);

  // 4. Craggy Fractured Volcanic Basalt River Boulders & Cobble Shoal (A1/D1/F1!)
  const boulderSpecs: [number, number, number, number, number][] = [
    [-1.4, 8.6, 0.78, 0.40, 0.62], [0.2, 9.2, 0.60, 0.32, 0.50], [1.6, 8.4, 0.88, 0.44, 0.72],
    [3.8, 7.6, 1.08, 0.58, 0.88], [4.6, 6.4, 0.82, 0.46, 0.68], [5.8, 7.8, 0.96, 0.54, 0.80],
    [3.3, 6.1, 0.72, 0.38, 0.58], [2.7, 4.9, 0.62, 0.34, 0.52], [4.9, 4.1, 0.90, 0.48, 0.74],
    // Prominent half-submerged glossy mossy volcanic basalt haul boulders for D1.jpg hero silhouette!
    [3.55, 0.65, 1.38, 1.18, 1.15], [2.45, -0.35, 1.18, 0.96, 1.08], [4.75, -0.25, 1.28, 1.02, 1.12],
    [-3.4, 2.8, 0.95, 0.54, 0.80], [-3.8, 7.1, 0.86, 0.46, 0.74], [-2.8, -5.2, 1.02, 0.56, 0.84],
    [-3.6, 6.4, 0.98, 0.50, 0.80], [-2.5, 7.2, 0.72, 0.38, 0.58], [-4.4, 1.2, 0.90, 0.48, 0.72],
    [0.8, 4.4, 0.65, 0.32, 0.56], [-1.6, 3.2, 0.60, 0.30, 0.50], [2.4, -2.5, 0.85, 0.46, 0.76],
    [4.8, -4.6, 1.18, 0.66, 0.96], [3.8, -8.5, 1.25, 0.72, 0.98], [-4.5, -9.2, 1.38, 0.76, 1.14],
    [1.8, -11.5, 0.80, 0.40, 0.66], [-1.8, -13.5, 0.95, 0.52, 0.80], [5.2, -14.0, 1.48, 0.84, 1.20],
    [2.2, 7.4, 0.68, 0.32, 0.56], [-0.4, 7.8, 0.56, 0.28, 0.48], [6.2, 6.2, 0.84, 0.46, 0.72],
    [3.9, 5.1, 0.58, 0.32, 0.48], [-2.9, 8.8, 0.82, 0.42, 0.66],
  ];
  const bMat = boulderMaterial();
  const boulderGeos: BufferGeometry[] = [];
  for (let i = 0; i < boulderSpecs.length; i++) {
    const [bx, bz, rx, ry, rz] = boulderSpecs[i];
    // welded (smooth normals) and one level finer: the non-indexed icosahedron shaded every triangle flat, which read
    // as low-poly CG at walk scale; river basalt is water-rounded (board D1 / F1) with soft fracture ridges
    const g = mergeVertices(new IcosahedronGeometry(1, 4).deleteAttribute('normal').deleteAttribute('uv'), 1e-4);
    const pa = g.getAttribute('position');
    for (let vi = 0; vi < pa.count; vi++) {
      const vx = pa.getX(vi), vy = pa.getY(vi), vz = pa.getZ(vi);
      const r1 = 1.0 - Math.abs(Math.sin(vx * 2.6 + i * 1.9 + vz * 1.4));
      const r2 = 1.0 - Math.abs(Math.cos(vz * 3.4 - i * 1.3 + vy * 2.1));
      const ridge = 0.80 + 0.17 * (r1 * 0.6 + r2 * 0.4) + 0.06 * Math.sin(vx * 5.8 - vz * 4.9 + i)
        + 0.018 * Math.sin(vx * 13.1 + vy * 11.7 + i * 3.1) * Math.cos(vz * 12.3 - vy * 9.4);
      const flatTop = vy > 0.48 ? 0.48 + (vy - 0.48) * 0.52 : (vy < 0 ? vy * 0.55 : vy);
      pa.setXYZ(vi, vx * rx * ridge, flatTop * ry * ridge, vz * rz * ridge);
    }
    const by = gorgeHeightAt(bx, bz) + ry * 0.20;
    occluders.push({ x: bx, z: bz, r: Math.max(rx, rz) * 0.8, y0: by - ry, y1: by + ry * 0.9 });
    g.rotateY(i * 1.37);
    g.translate(bx, by, bz);
    g.computeVertexNormals();
    const ni = prepMesh(g);
    boulderGeos.push(ni);
    collideParts.push(stripForBvh(ni));
    if (by + ry > -0.15 && by - ry < 0.25 && Math.abs(bx - riverCenterX(bz)) < RIVER_HALF_WIDTH + 1.0) {
      wakeObstructions.push({ x: bx, z: bz, r: Math.max(rx, rz) * 0.75 });
    }
  }
  const boulderMesh = new Mesh(mergeGeometries(boulderGeos, false)!, bMat);
  boulderMesh.castShadow = true;
  boulderMesh.receiveShadow = true;
  root.add(boulderMesh);

  // Instanced fractured river cobbles (subdivision 1 = crisp angular basalt at 4x fewer tris!)
  const cobbleGeo = new IcosahedronGeometry(0.28, 1);
  {
    const pa = cobbleGeo.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const vx = pa.getX(i), vy = pa.getY(i), vz = pa.getZ(i);
      const crag = 0.84 + 0.18 * (1 - Math.abs(Math.sin(vx * 9.0 + vz * 7.5)));
      pa.setXYZ(i, vx * crag, vy * 0.46 * crag, vz * crag);
    }
    cobbleGeo.computeVertexNormals();
  }
  const q = new Quaternion(), sc = new Vector3(), p = new Vector3();
  const cobMats: Matrix4[] = [];
  for (let i = 0; i < 320; i++) {
    const z = -15 + hash2(i, 51.3) * 28;
    const cx = riverCenterX(z);
    const bankCluster = i % 3 !== 0;
    const side = i % 2 === 0 ? -1 : 1;
    const dx = bankCluster
      ? side * (RIVER_HALF_WIDTH * 0.58 + hash2(i, 53.7) * 2.8)
      : (hash2(i, 53.7) - 0.5) * 13.8;
    const x = cx + dx;
    const y = gorgeHeightAt(x, z);
    if (y > 0.62 || y < -1.15) continue;
    const sx = 0.62 + hash2(i, 57.1) * 1.65;
    const sz = 0.62 + hash2(i, 59.3) * 1.50;
    const sy = 0.50 + hash2(i, 61.7) * 0.90;
    p.set(x, y + 0.03, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 63.1) * Math.PI * 2);
    sc.set(sx, sy, sz);
    cobMats.push(new Matrix4().compose(p, q, sc));
  }
  // falls basin talus: broken basalt blocks lodged on the steep corridor walls and piled at their foot
  // (sampled on down the lower reach too: the long east-bank slope past z ~ 40 was one smooth soil ramp)
  for (let i = 0; i < 1000 && cobMats.length < 2400; i++) {
    const w = fallsWorld(-2 + hash2(i, 201.3) * 42, (hash2(i, 203.7) - 0.5) * 36);
    const f = fallsField(w.x, w.z);
    if (f.low < 0.05 || f.low > 0.97 || f.cliff > 0) continue;
    if (f.ramp > 0.05 && Math.abs(f.c + 10.2) < 1.9) continue;          // the gully path
    const y = gorgeHeightAt(w.x, w.z);
    const e = 0.4, gx = gorgeHeightAt(w.x + e, w.z) - gorgeHeightAt(w.x - e, w.z), gz = gorgeHeightAt(w.x, w.z + e) - gorgeHeightAt(w.x, w.z - e);
    if (Math.hypot(gx, gz) / (2 * e) < 0.55) continue;
    const k = 1.6 + hash2(i, 205.1) * 2.6;
    p.set(w.x, y - 0.12 * k, w.z);
    q.setFromEuler(new Euler((hash2(i, 207.3) - 0.5) * 0.6, hash2(i, 209.9) * Math.PI * 2, (hash2(i, 211.1) - 0.5) * 0.6));
    sc.set(k * (0.8 + hash2(i, 213.7) * 0.6), k * (0.7 + hash2(i, 215.3) * 0.7), k * (0.8 + hash2(i, 217.9) * 0.6));
    cobMats.push(new Matrix4().compose(p, q, sc));
  }
  const cobMesh = new InstancedMesh(cobbleGeo, bMat, cobMats.length);
  cobMats.forEach((m, i) => cobMesh.setMatrixAt(i, m));
  cobMesh.castShadow = false; cobMesh.receiveShadow = true;
  root.add(cobMesh);

  // Submerged & bankside weathered driftwood sticks + twigs scattered around E1 mud clearing!
  const driftGeo = new CylinderGeometry(0.026, 0.056, 2.0, 7, 5);
  {
    const pa = driftGeo.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i);
      pa.setX(i, pa.getX(i) + Math.sin(y * 2.3) * 0.08);
      pa.setZ(i, pa.getZ(i) + Math.cos(y * 1.9) * 0.06);
    }
    driftGeo.rotateZ(Math.PI * 0.5);
    driftGeo.computeVertexNormals();
  }
  const driftSpecs: [number, number, number, number][] = [
    [-2.4, 7.6, 0.42, 0.95], [1.8, 7.8, -0.58, 0.85], [3.4, 6.9, 0.25, 1.05],
    [-3.8, 2.1, 0.92, 0.90], [4.1, 3.2, -0.82, 0.80], [-1.9, 5.8, 0.15, 0.72],
    [2.6, -1.8, -0.44, 1.10], [-3.2, -4.6, 0.68, 1.0],
    // Small fallen mud twigs framing E1 constriction bank (E1.jpg foreground realism!)
    [-4.8, 5.5, 0.35, 0.42], [-6.8, 5.2, -0.62, 0.48], [-5.2, 3.0, 1.15, 0.38],
    [-7.1, 3.8, 0.22, 0.44], [-4.4, 4.4, -0.28, 0.36], [-6.2, 5.8, 0.88, 0.40],
  ];
  const driftMesh = new InstancedMesh(driftGeo, logMat, driftSpecs.length);
  driftSpecs.forEach(([dx, dz, ry, s], i) => {
    p.set(dx, gorgeHeightAt(dx, dz) + 0.035 * s, dz);
    q.setFromAxisAngle(new Vector3(0, 1, 0), ry);
    sc.set(s, s, s);
    driftMesh.setMatrixAt(i, new Matrix4().compose(p, q, sc));
  });
  driftMesh.castShadow = true; driftMesh.receiveShadow = true;
  root.add(driftMesh);

  // Tiny wet mud-soaked forest leaf litter pressed flush onto the E1 mud bank & cypress roots!
  const leafGeo = new PlaneGeometry(0.068, 0.115);
  leafGeo.rotateX(-Math.PI / 2);
  const leafMat = floraMaterial([0.08, 0.05, 0.02], 'litter');
  const leafMats: Matrix4[] = [];
  for (let i = 0; i < 160; i++) {
    const a = hash2(i, 101.3) * Math.PI * 2;
    const rad = 0.8 + Math.sqrt(hash2(i, 103.7)) * 4.4;
    const lx = -5.7 + Math.cos(a) * rad;
    const lz = 4.3 + Math.sin(a) * rad;
    const ly = gorgeHeightAt(lx, lz);
    if (ly < 0.05) continue;
    p.set(lx, ly + 0.009, lz);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 107.1) * Math.PI * 2);
    const s = 0.65 + hash2(i, 109.7) * 0.85;
    sc.set(s, 1, s);
    leafMats.push(new Matrix4().compose(p, q, sc));
  }
  // Walk mode: the whole forest floor carries litter (patchy drifts, lying on the slope), not just the E1 clearing
  {
    const up = new Vector3(0, 1, 0), nrm = new Vector3(), qa = new Quaternion(), qb = new Quaternion();
    for (let i = 0; i < 26000 && leafMats.length < 14500; i++) {
      const lx = -26 + hash2(i, 211.3) * 52, lz = -32 + hash2(i, 213.9) * 54;
      // drifts: litter collects in patches (low-frequency mask), thin elsewhere
      const patch = 0.5 + 0.5 * Math.sin(lx * 0.43 + Math.cos(lz * 0.31) * 2.1) * Math.cos(lz * 0.37 - lx * 0.12);
      if (hash2(i, 215.1) > 0.25 + 0.75 * patch) continue;
      const ly = gorgeHeightAt(lx, lz);
      if (ly < 0.12) continue;                                   // not in the river / wet margin
      if (Math.hypot(lx + 5.7, lz - 4.3) < 5.2) continue;        // the E1 clearing has its own
      if (distToAnyTrail(lx, lz) < 0.55 && hash2(i, 221.7) > 0.12) continue;   // trodden: little litter on the path
      const e = 0.2;
      nrm.set(gorgeHeightAt(lx - e, lz) - gorgeHeightAt(lx + e, lz), 2 * e, gorgeHeightAt(lx, lz - e) - gorgeHeightAt(lx, lz + e)).normalize();
      qa.setFromUnitVectors(up, nrm);
      qb.setFromAxisAngle(up, hash2(i, 217.7) * Math.PI * 2);
      q.copy(qa).multiply(qb);
      p.set(lx, ly + 0.012, lz);
      const sz = 0.7 + hash2(i, 219.3) * 1.1;
      sc.set(sz, 1, sz);
      leafMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  const leafMesh = new InstancedMesh(leafGeo, leafMat, leafMats.length);
  leafMats.forEach((m, i) => leafMesh.setMatrixAt(i, m));
  leafMesh.receiveShadow = true;
  root.add(leafMesh);

  // 5. Dense Clumped Equisetum Horsetail Reed Stands
  const htGeo = makeHorsetailGeo();
  // dark viridian (A1 / F1), never bamboo-lime: walk mode put these right in front of the lens
  const htMat = floraMaterial([0.062, 0.112, 0.040], 'horsetail');
  const htMats: Matrix4[] = [];
  for (let cl = 0; cl < 140; cl++) {
    const side = cl % 2 === 0 ? -1 : 1;
    const cz = -26 + hash2(cl, 1.3) * 40;
    const rcx = riverCenterX(cz);
    const bankOff = RIVER_HALF_WIDTH * 0.84 + hash2(cl, 2.9) * 5.2;
    const bx = rcx + side * bankOff;
    if (Math.hypot(bx - (-5.8), cz - 4.8) < 4.5) continue;
    if (Math.hypot(bx - cypressPos.x, cz - cypressPos.z) < 2.2) continue;
    const stems = 6 + (cl % 3);
    for (let k = 0; k < stems; k++) {
      const x = bx + (hash2(cl * 11 + k, 3.1) - 0.5) * 0.95;
      const z = cz + (hash2(cl * 11 + k, 4.7) - 0.5) * 0.95;
      const y = gorgeHeightAt(x, z);
      if (y < 0.01 || y > 2.5) continue;
      if (trailBlocks(x, z, 0.25) || distToAnyTrail(x, z) < 0.5) continue;
      const s = 0.72 + hash2(cl * 11 + k, 5.1) * 0.95;
      occluders.push({ x, z, r: 0.12, y0: y, y1: y + 1.2 * s });
      p.set(x, y - 0.05, z);
      q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(cl * 11 + k, 7.7) * Math.PI * 2);
      sc.set(s * 1.12, s * (0.88 + hash2(cl * 11 + k, 9.1) * 0.46), s * 1.12);
      htMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  // the falls basin: horsetail stands on the pool shore, the cobble bar and the lower banks (heights relative to the
  // lower water), a few on the rim above the face
  const basinSpot = (a: number, c: number, lo: number, hi: number) => {
    const w = fallsWorld(a, c);
    const y = gorgeHeightAt(w.x, w.z), rel = y - fallsLevel(w.x, w.z);
    if (rel < lo || rel > hi) return null;
    const f = fallsField(w.x, w.z);
    if (f.cliff > 0 || (f.low > 0.03 && f.low < 0.97 && f.ramp < 0.05)) return null;   // not on the walls
    if (f.ramp > 0.05 && Math.abs(f.c + 10.2) < 2.7) return null;                      // keep the gully path clear (a tree fern stood in it)
    const e = 0.35, gx = gorgeHeightAt(w.x + e, w.z) - gorgeHeightAt(w.x - e, w.z), gz = gorgeHeightAt(w.x, w.z + e) - gorgeHeightAt(w.x, w.z - e);
    if (Math.hypot(gx, gz) / (2 * e) > 0.7) return null;
    return { x: w.x, y, z: w.z };
  };
  for (let cl = 0; cl < 90; cl++) {
    const a = -4 + hash2(cl, 141.3) * 30, c = (hash2(cl, 143.7) - 0.5) * 26;
    const stems = 5 + (cl % 4);
    for (let k = 0; k < stems; k++) {
      const sp = basinSpot(a + (hash2(cl * 7 + k, 145.1) - 0.5) * 1.1, c + (hash2(cl * 7 + k, 147.9) - 0.5) * 1.1, 0.04, 1.3);
      if (!sp) continue;
      const s = 0.7 + hash2(cl * 7 + k, 149.3) * 0.9;
      occluders.push({ x: sp.x, z: sp.z, r: 0.12, y0: sp.y, y1: sp.y + 1.2 * s });
      p.set(sp.x, sp.y - 0.05, sp.z);
      q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(cl * 7 + k, 151.7) * Math.PI * 2);
      sc.set(s * 1.12, s * (0.88 + hash2(cl * 7 + k, 153.1) * 0.46), s * 1.12);
      htMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  const htMesh = new InstancedMesh(htGeo, htMat, htMats.length);
  htMats.forEach((m, i) => htMesh.setMatrixAt(i, m));
  htMesh.castShadow = false; htMesh.receiveShadow = true;
  root.add(htMesh);

  // 6. Botanical Bank Understory Ferns + Towering Cyathea Tree Ferns (including lush C1 bokeh backdrop!)
  const fernGeo = makeTreeFernGeo();
  const fernMat = floraMaterial([0.09, 0.17, 0.05], 'fern');
  const fernMats: Matrix4[] = [];
  for (let i = 0; i < 280; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = -30 + hash2(i, 11.4) * 46;
    const cx = riverCenterX(z);
    const bankOff = RIVER_HALF_WIDTH * 0.94 + hash2(i, 13.7) * 11.5;
    const x = cx + side * bankOff;
    if (Math.hypot(x - (-5.8), z - 5.2) < 5.6) continue;
    if (Math.hypot(x - cypressPos.x, z - cypressPos.z) < 2.6) continue;
    // Keep D1 mossy boulder haul-out face cleanly visible without fern fronds poking across the snake's snout!
    if (Math.hypot(x - 3.4, z - 0.4) < 3.0) continue;
    const y = gorgeHeightAt(x, z);
    if (y < 0.14) continue;
    const s = 0.58 + hash2(i, 17.2) * 1.18;
    if (trailBlocks(x, z, 1.3 * s) || distToAnyTrail(x, z) < 0.35 + 0.8 * s) continue;
    occluders.push({ x, z, r: 1.05 * s, y0: y, y1: y + 0.85 * s });
    p.set(x, y - 0.14, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 19.3) * Math.PI * 2);
    sc.set(s, s * 0.92, s);
    fernMats.push(new Matrix4().compose(p, q, sc));
  }
  const tfTrunkGeo = makeTallTreeFernTrunkGeo();
  const tfTrunkMats: Matrix4[] = [];
  for (let i = 0; i < 28; i++) {
    const side = i % 3 === 0 ? -1 : 1;
    const z = -22 + hash2(i, 71.3) * 32;
    const cx = riverCenterX(z);
    const x = cx + side * (RIVER_HALF_WIDTH * 1.44 + hash2(i, 73.7) * 7.5);
    if (Math.hypot(x - cypressPos.x, z - cypressPos.z) < 4.5) continue;
    if (distToTrail(x, z) < 0.9) continue;
    const y = gorgeHeightAt(x, z);
    const s = 0.78 + hash2(i, 77.1) * 0.65;
    occluders.push({ x, z, r: 0.16 * s, y0: y, y1: y + 3.2 * s }, { x, z, r: 1.6 * s, y0: y + 2.4 * s, y1: y + 4.0 * s });
    const rotY = hash2(i, 79.3) * Math.PI * 2;
    q.setFromAxisAngle(new Vector3(0, 1, 0), rotY);
    p.set(x, y - 0.1, z);
    sc.set(s, s, s);
    tfTrunkMats.push(new Matrix4().compose(p, q, sc));
    // crown on the trunk's actual (bent) top; the rosette's frond bases sit 0.40 up its own frame
    p.copy(TF_TOP).multiplyScalar(s).applyQuaternion(q).add(new Vector3(x, y - 0.1, z));
    sc.set(s * 1.38, s * 1.15, s * 1.38);
    p.y -= 0.40 * sc.y - 0.05;
    fernMats.push(new Matrix4().compose(p, q, sc));
  }
  // Dedicated lush rainforest tree-fern crowns framing the blurred bokeh background behind C1 macro skull!
  const c1Backdrop: [number, number, number][] = [
    [6.8, -5.8, 1.35], [8.5, -8.5, 1.50], [5.8, -11.2, 1.40], [10.2, -3.5, 1.30],
    [-7.9, -6.5, 1.45], [-7.2, -10.4, 1.55],
  ];
  for (let k = 0; k < c1Backdrop.length; k++) {
    const [bx, bz, bs] = c1Backdrop[k];
    const by = gorgeHeightAt(bx, bz);
    occluders.push({ x: bx, z: bz, r: 0.16 * bs, y0: by, y1: by + 3.2 * bs }, { x: bx, z: bz, r: 1.6 * bs, y0: by + 2.4 * bs, y1: by + 4.0 * bs });
    q.setFromAxisAngle(new Vector3(0, 1, 0), k * 1.4);
    p.set(bx, by - 0.1, bz);
    sc.set(bs, bs, bs);
    tfTrunkMats.push(new Matrix4().compose(p, q, sc));
    p.copy(TF_TOP).multiplyScalar(bs).applyQuaternion(q).add(new Vector3(bx, by - 0.1, bz));
    sc.set(bs * 1.45, bs * 1.25, bs * 1.45);
    p.y -= 0.40 * sc.y - 0.05;
    fernMats.push(new Matrix4().compose(p, q, sc));
  }
  // Young rosettes colonise damp margins in small groups, leaving the worn trail clear.
  for (let i = 0; i < 64; i++) {
    const z = -30 + 54 * hash2(i, 129.3);
    const x = riverCenterX(z) + (i % 2 ? 1 : -1) * (RIVER_HALF_WIDTH + 4 * hash2(i, 99.2));
    for (let k = 0; k < 3; k++) {
      const xx = x + hash2(i, k + 10.5) - 0.5, zz = z + hash2(i, k + 20.7) - 0.5;
      const y = gorgeHeightAt(xx, zz);
      if (y < 0.09 || y > 1.4 || distToAnyTrail(xx, zz) < 0.55) continue;
      const size = 0.09 + 0.14 * hash2(i, k + 51.2);
      p.set(xx, y - 0.36 * size, zz);
      q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, k + 64.2) * Math.PI * 2);
      fernMats.push(new Matrix4().compose(p, q, sc.set(size, size * 0.85, size)));
    }
  }
  // falls basin: bank ferns on the shore and lower banks, ferns crowding the rim above the face, tree ferns below
  for (let i = 0; i < 150; i++) {
    const rim = i % 3 === 0;
    const a = rim ? -1 + hash2(i, 161.3) * 11 : -3 + hash2(i, 161.3) * 30;
    const c = rim ? (hash2(i, 163.7) < 0.5 ? -1 : 1) * (POOL_RIM_C + hash2(i, 165.1) * 3) : (hash2(i, 163.7) - 0.5) * 28;
    const sp = rim ? (() => { const w = fallsWorld(a, c); const f = fallsField(w.x, w.z); if (f.dPool < 1.9 || f.dPool > 4.5 || f.low > 0.02) return null; return { x: w.x, y: gorgeHeightAt(w.x, w.z), z: w.z }; })()
      : basinSpot(a, c, 0.2, 2.2);
    if (!sp) continue;
    const s = 0.55 + hash2(i, 167.2) * 1.0;
    occluders.push({ x: sp.x, z: sp.z, r: 1.0 * s, y0: sp.y, y1: sp.y + 0.85 * s });
    p.set(sp.x, sp.y - 0.14, sp.z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 169.3) * Math.PI * 2);
    sc.set(s, s * 0.92, s);
    fernMats.push(new Matrix4().compose(p, q, sc));
  }
  for (let i = 0; i < 16; i++) {
    const sp = basinSpot(2 + hash2(i, 171.3) * 22, (hash2(i, 173.7) < 0.5 ? -1 : 1) * (7.5 + hash2(i, 175.1) * 5), 0.5, 2.6);
    if (!sp) continue;
    const s = 0.8 + hash2(i, 177.1) * 0.6;
    occluders.push({ x: sp.x, z: sp.z, r: 0.16 * s, y0: sp.y, y1: sp.y + 3.2 * s }, { x: sp.x, z: sp.z, r: 1.6 * s, y0: sp.y + 2.4 * s, y1: sp.y + 4.0 * s });
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 179.3) * Math.PI * 2);
    p.set(sp.x, sp.y - 0.1, sp.z);
    sc.set(s, s, s);
    tfTrunkMats.push(new Matrix4().compose(p, q, sc));
    p.copy(TF_TOP).multiplyScalar(s).applyQuaternion(q).add(new Vector3(sp.x, sp.y - 0.1, sp.z));
    sc.set(s * 1.38, s * 1.15, s * 1.38);
    p.y -= 0.40 * sc.y - 0.05;
    fernMats.push(new Matrix4().compose(p, q, sc));
  }
  // lower valley (pass 3, K2): the mid-channel island carries a stand of tree ferns over a fern floor; ferns and a
  // few tree ferns line the floodplain at the foot of the valley walls (the gravel bars stay open)
  for (let i = 0, nTF = 0; i < 2600; i++) {
    const x = -112 + hash2(i, 701.3) * 66, z = 40 + hash2(i, 703.7) * 42;
    const v = valleyFloor(x, z);
    if (v.w < 0.6 || v.zone === 'water') continue;
    const island = v.zone === 'island';
    const edge = !island && Math.abs(v.p) > corridorHalfWidth(v.a) - 4.2;
    if (!island && !edge) continue;
    const y = gorgeHeightAt(x, z);
    if (y < -FALLS_H + 0.12) continue;
    const tree = nTF < 34 && hash2(i, 705.1) < (island ? 0.16 : 0.05) && (!island || Math.abs(v.p) < islandHalf(v.a) - 0.9);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 707.3) * Math.PI * 2);
    if (tree) {
      const s = 0.75 + hash2(i, 709.1) * 0.6;
      occluders.push({ x, z, r: 0.16 * s, y0: y, y1: y + 3.2 * s }, { x, z, r: 1.6 * s, y0: y + 2.4 * s, y1: y + 4.0 * s });
      p.set(x, y - 0.1, z); sc.set(s, s, s);
      tfTrunkMats.push(new Matrix4().compose(p, q, sc));
      p.copy(TF_TOP).multiplyScalar(s).applyQuaternion(q).add(new Vector3(x, y - 0.1, z));
      sc.set(s * 1.38, s * 1.15, s * 1.38);
      p.y -= 0.40 * sc.y - 0.05;
      fernMats.push(new Matrix4().compose(p, q, sc));
      nTF++;
    } else if (hash2(i, 711.9) < (island ? 0.9 : 0.5)) {
      const s = 0.5 + hash2(i, 713.3) * 0.8;
      p.set(x, y - 0.12, z); sc.set(s, s * 0.9, s);
      fernMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  // gorge walls: ferns rooted on the basalt ledges (flat steps) of the corridor walls down the lower reach -- the
  // walls were bare soil/rock slopes (trees stay off them, so nothing else grew there)
  for (let i = 0, placed = 0; i < 7000 && placed < 220; i++) {
    const w = fallsWorld(-1 + hash2(i, 401.3) * 44, (hash2(i, 403.7) - 0.5) * 38);
    const f = fallsField(w.x, w.z);
    if (f.low < 0.06 || f.low > 0.95 || f.cliff > 0 || f.dPool < 1.2) continue;
    if (f.ramp > 0.02 && Math.abs(f.c + 10.2) < 3.0) continue;           // the gully path
    const y = gorgeHeightAt(w.x, w.z);
    const e = 0.3, gx = gorgeHeightAt(w.x + e, w.z) - gorgeHeightAt(w.x - e, w.z), gz = gorgeHeightAt(w.x, w.z + e) - gorgeHeightAt(w.x, w.z - e);
    const slope = Math.hypot(gx, gz) / (2 * e);
    if (slope > 1.6) continue;                                            // ledges and the less sheer pitches
    if (y - fallsLevel(w.x, w.z) < 0.5) continue;                         // above the splash line
    const s = 0.45 + hash2(i, 405.1) * 0.75;
    p.set(w.x, y - 0.12 - 0.08 * slope, w.z);
    // lean the crown halfway toward the slope normal so fronds hang off the wall rather than spear into it
    const nrm = new Vector3(-gx / (2 * e), 1, -gz / (2 * e)).normalize();
    const up = new Vector3(0, 1, 0).lerp(nrm, 0.5).normalize();
    q.setFromUnitVectors(new Vector3(0, 1, 0), up).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 407.3) * Math.PI * 2));
    sc.set(s, s * 0.9, s);
    fernMats.push(new Matrix4().compose(p, q, sc));
    placed++;
  }
  const fernMesh = new InstancedMesh(fernGeo, fernMat, fernMats.length);
  fernMats.forEach((m, i) => fernMesh.setMatrixAt(i, m));
  fernMesh.castShadow = false; fernMesh.receiveShadow = true;
  const tfTrunks = new InstancedMesh(tfTrunkGeo, barkMat, tfTrunkMats.length);
  tfTrunkMats.forEach((m, i) => tfTrunks.setMatrixAt(i, m));
  tfTrunks.castShadow = true; tfTrunks.receiveShadow = true;
  // dead fronds hang in a brown skirt under each crown (tint ratio vs the live fern tint turns the atlas brown)
  const skirt = new InstancedMesh(makeTreeFernSkirtGeo(), floraMaterial([0.085, 0.052, 0.026], 'fern'), tfTrunkMats.length);
  tfTrunkMats.forEach((m, i) => skirt.setMatrixAt(i, m));
  skirt.receiveShadow = true;
  root.add(fernMesh, tfTrunks, skirt);

  // 6b. Epiphytic Bromeliad Rosettes perched along the mossy hero cypress bough & buttresses
  const bromGeo = makeBromeliadGeo();
  const bromMat = floraMaterial([0.095, 0.185, 0.048], 'bromeliad');
  const bromMats: Matrix4[] = [];
  const boughEpiIndices = [2, 3, 4, 15, 17, 19, 21, 23];
  for (let k = 0; k < boughEpiIndices.length; k++) {
    const idx = Math.min(cypressPath.bough.length - 1, boughEpiIndices[k]);
    const node = cypressPath.bough[idx];
    const sideOff = (k % 2 === 0 ? 1 : -1) * node.r * 0.32;
    p.set(node.p.x, node.p.y + node.r * 0.88, node.p.z + sideOff);
    const bt = barkTop(p.x, p.z, node.p.y + node.r, 0.6);
    if (bt) p.y = bt.y - 0.03;
    q.setFromAxisAngle(new Vector3(0, 1, 0), k * 1.7 + 0.5);
    const s = 0.88 + (k % 3) * 0.24;
    sc.set(s, s, s);
    bromMats.push(new Matrix4().compose(p, q, sc));
  }
  // rosettes in the crotches of the buttress roots: seated on the bark (a near-level top), never in the air
  for (let k = 0, placed = 0; k < 40 && placed < 6; k++) {
    const ang = -0.9 + k * 0.58 + (k >= 6 ? hash2(k, 4.1) * 0.5 : 0);
    const rad = 1.2 + hash2(k, 6.3) * 1.2;
    const ex = cypressPos.x + Math.cos(ang) * rad;
    const ez = cypressPos.z + Math.sin(ang) * rad;
    const bt = barkTop(ex, ez, gorgeHeightAt(ex, ez), 3.0);
    if (!bt || bt.ny < 0.6 || bt.y < gorgeHeightAt(ex, ez) + 0.2 || bt.y < 0.15) continue;
    p.set(ex, bt.y - 0.04, ez);
    q.setFromAxisAngle(new Vector3(0, 1, 0), k * 1.3);
    sc.set(0.85, 0.85, 0.85);
    bromMats.push(new Matrix4().compose(p, q, sc));
    placed++;
  }
  const bromMesh = new InstancedMesh(bromGeo, bromMat, bromMats.length);
  bromMats.forEach((m, i) => bromMesh.setMatrixAt(i, m));
  bromMesh.castShadow = true; bromMesh.receiveShadow = true;
  root.add(bromMesh);

  // 6c. 3D Velvety Silhouette Moss Cushions crowning the hero bough edge (breaks smooth bark edge in B1 & C1 macro!)
  const cushGeo = makeMossCushionGeo();
  const cushMat = floraMaterial([0.08, 0.15, 0.04], 'moss_cushion');
  const cushMats: Matrix4[] = [];
  for (let i = 2; i < cypressPath.bough.length - 1; i++) {
    const node = cypressPath.bough[i];
    for (let k = 0; k < 3; k++) {
      const ang = (hash2(i, k * 7.3) - 0.5) * 1.4; // spread across top +/- 40 deg arc of bough
      const ox = (hash2(i, k * 2.9) - 0.5) * 0.22;
      const ny = Math.cos(ang) * node.r * 0.94;
      const nz = Math.sin(ang) * node.r * 0.94;
      p.set(node.p.x + ox, node.p.y + ny, node.p.z + nz);
      const bt = barkTop(p.x, p.z, node.p.y + node.r, 0.5);
      if (bt && Math.abs(bt.y - p.y) < 0.25) p.y = bt.y - 0.01;
      q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, k * 11.7) * Math.PI);
      const s = 0.65 + hash2(i, k * 5.3) * 0.72;
      sc.set(s, s * 0.85, s);
      cushMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  const cushMesh = new InstancedMesh(cushGeo, cushMat, cushMats.length);
  cushMats.forEach((m, i) => cushMesh.setMatrixAt(i, m));
  cushMesh.receiveShadow = true;
  root.add(cushMesh);

  // 7. Delicate Wispy Hanging Cloud-Forest Moss Garlands (using moss_tuft.png!)
  const mossGeo = makeHangingMossGeo();
  const mossMat = floraMaterial([0.095, 0.145, 0.056], 'moss');
  const mossMats: Matrix4[] = [];
  for (let i = 4; i < cypressPath.bough.length - 2; i += 2) {
    const node = cypressPath.bough[i];
    for (let k = 0; k < 2; k++) {
      const ox = (hash2(i, k * 3.1) - 0.5) * 0.45;
      const oz = (hash2(i, k * 5.7) - 0.5) * 0.45;
      p.set(node.p.x + ox, node.p.y - node.r * 0.62, node.p.z + oz);
      q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, k * 9.3) * Math.PI);
      sc.set(0.70 + hash2(i, k * 2.1) * 0.55, 0.58 + hash2(i, k * 4.3) * 0.92, 0.70);
      mossMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  const mossMesh = new InstancedMesh(mossGeo, mossMat, mossMats.length);
  mossMats.forEach((m, i) => mossMesh.setMatrixAt(i, m));
  root.add(mossMesh);

  // 8. Misty Paleocene Cloud-Forest Conifers (closing distant river bend into lush atmospheric forest!)
  const bgTrunkGeo = makeBgTrunkGeo();
  const bgCanopyGeo = makeConiferCanopyGeo();
  const bgCanopyMat = floraMaterial([0.072, 0.120, 0.058], 'conifer');
  const bgTrunkMats: Matrix4[] = [];
  const bgCanopyMats: Matrix4[] = [];
  for (let i = 0; i < 96; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = -39 + hash2(i, 23.1) * 58;
    const cx = riverCenterX(z);
    const farClose = z < -21 ? (hash2(i, 27.3) * 0.85) : 1.0;
    const bankOff = (RIVER_HALF_WIDTH * 1.78 + hash2(i, 29.7) * 22) * farClose;
    const x = cx + side * bankOff;
    if (Math.hypot(x - cypressPos.x, z - cypressPos.z) < 8.4) continue;
    if (z > -20 && Math.abs(x - cx) < RIVER_HALF_WIDTH * 1.48) continue;
    if (riverPerpDist(x, z) < RIVER_HALF_WIDTH * 1.3) continue;
    if (z > 2 && x < -4 && x > -14) continue;
    if (distToTrail(x, z) < 1.2) continue;
    if (inFallsClearing(x, z)) continue;
    if (z > 17 && gorgeHeightAt(x, z) < fallsLevel(x, z) + 0.2) continue;   // no trunks standing in the lower river
    const y = gorgeHeightAt(x, z);
    if (worldSdf(x, z) > -4.2) continue;
    occluders.push({ x, z, r: 0.45, y0: y - 0.8, y1: y + 14 });
    const s = 0.72 + hash2(i, 31.3) * 1.05;
    p.set(x, y - 0.8, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 37.9) * Math.PI * 2);
    sc.set(s, s * (0.9 + hash2(i, 41.1) * 0.45), s);
    const m = new Matrix4().compose(p, q, sc);
    bgTrunkMats.push(m);
    bgCanopyMats.push(m);
  }
  const nRiverTrees = bgTrunkMats.length;
  // 8b. Walk mode: the forest closes all around the walkable set (the presets only ever looked along the river, so the
  // ridges were bare hill against grey sky). Trees stand on the gorge walls and beyond the walk bounds, clear of the
  // river corridor, the cypress, the E1 clearing / hunt bank and the Phenacodus trail.
  for (let i = 0; i < 260; i++) {
    const x = -41 + hash2(i, 51.3) * 82, z = -41 + hash2(i, 53.9) * 82;
    if (riverPerpDist(x, z) < RIVER_HALF_WIDTH * 2.0) continue;
    if (Math.hypot(x - cypressPos.x, z - cypressPos.z) < 9.5) continue;
    if (x > -15 && x < -2.5 && z > -1 && z < 13) continue;
    if (distToTrail(x, z) < 1.8) continue;
    if (z > -20 && z < 19 && riverPerpDist(x, z) < RIVER_HALF_WIDTH * 2.6 && hash2(i, 55.1) < 0.5) continue; // sparser near the banks
    if (inFallsClearing(x, z)) continue;
    if (z > 17 && gorgeHeightAt(x, z) < fallsLevel(x, z) + 0.2) continue;   // no trunks standing in the lower river
    const y = gorgeHeightAt(x, z);
    if (worldSdf(x, z) > -4.2) continue;
    occluders.push({ x, z, r: 0.45, y0: y - 0.8, y1: y + 14 });
    const s = 0.8 + hash2(i, 57.7) * 1.1;
    p.set(x, y - 0.8, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 59.3) * Math.PI * 2);
    sc.set(s, s * (0.9 + hash2(i, 61.9) * 0.45), s);
    const m = new Matrix4().compose(p, q, sc);
    bgTrunkMats.push(m);
    bgCanopyMats.push(m);
  }
  // 8c. Far tree line closing the horizon in every direction (taller trees kept strictly inside the island cliff rim)
  for (let i = 0; i < 170; i++) {
    const a = (i / 170) * Math.PI * 2 + (hash2(i, 71.1) - 0.5) * 0.05;
    const r = 32.5 + hash2(i, 73.7) * 6.5;
    const x = Math.sin(a) * r, z = Math.cos(a) * r;
    if (Math.abs(x) > 41.5 || Math.abs(z) > 41.5) continue;
    if (worldSdf(x, z) > -4.2) continue;
    if (Math.abs(z) < 34 && riverPerpDist(x, z) < RIVER_HALF_WIDTH * 1.25) continue;   // the river runs on round the bends; across the closures beyond, trees
    if (inFallsClearing(x, z)) continue;
    if (z > 17 && gorgeHeightAt(x, z) < fallsLevel(x, z) + 0.2) continue;   // no trunks standing in the lower river
    const y = gorgeHeightAt(x, z);
    const s = 1.08 + hash2(i, 75.3) * 0.62;
    p.set(x, y - 0.8, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 77.9) * Math.PI * 2);
    sc.set(s, s * (0.90 + hash2(i, 79.1) * 0.28), s);
    const m = new Matrix4().compose(p, q, sc);
    bgTrunkMats.push(m);
    bgCanopyMats.push(m);
  }
  // 8d. Forest on the closures across the channel past both bends (the far views down the river end here)
  for (let i = 0; i < 120; i++) {
    const up = i % 3 !== 2;
    const z = up ? -34.2 - hash2(i, 81.3) * 5.2 : 34.5 + hash2(i, 81.3) * 6.5;
    const x = up ? -36 + hash2(i, 83.9) * 72 : -40 + hash2(i, 83.9) * 80;
    if (worldSdf(x, z) > -3.8) continue;
    if (inFallsClearing(x, z)) continue;
    if (z > 17 && gorgeHeightAt(x, z) < fallsLevel(x, z) + 0.2) continue;   // no trunks standing in the lower river
    const y = gorgeHeightAt(x, z);
    if (up && y < 0.15) continue;
    const s = 1.05 + hash2(i, 85.1) * 0.72;
    p.set(x, y - 0.8, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 87.7) * Math.PI * 2);
    sc.set(s, s * (0.92 + hash2(i, 89.3) * 0.30), s);
    const m = new Matrix4().compose(p, q, sc);
    bgTrunkMats.push(m);
    bgCanopyMats.push(m);
  }
  // Close the far upstream gorge headwall (z -39..-35.4) with misty conifers so aerial / north views stay lush
  for (let i = 0; i < 28; i++) {
    const x = -5 + hash2(i, 181.3) * 26;
    const z = -35.4 - hash2(i, 183.7) * 3.2;
    if (worldSdf(x, z) > -2.2) continue;
    const y = gorgeHeightAt(x, z);
    if (y < 0.05) continue;
    const s = 1.05 + hash2(i, 185.1) * 0.55;
    p.set(x, y - 0.8, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 187.9) * Math.PI * 2);
    sc.set(s, s * (0.95 + hash2(i, 189.3) * 0.28), s);
    const m = new Matrix4().compose(p, q, sc);
    bgTrunkMats.push(m);
    bgCanopyMats.push(m);
  }
  // 8e'. Forest on the terrain beyond the square (west, fillets, lower valley walls and western canyon closure)
  for (let i = 0; i < 1050; i++) {
    const x = i < 480 ? -76 + hash2(i, 91.3) * 116 : -164 + hash2(i, 91.3) * 92;
    const z = i < 480 ? -8 + hash2(i, 93.9) * 104 : 18 + hash2(i, 93.9) * 84;
    if (x > -41.5 && z < 41.5) continue;
    if (worldSdf(x, z) > -3.8) continue;
    // Keep the river and walkable valley floor open; allow misty forest to close over the far-west rise (x < -128)
    if (x > -128 && riverPerpDist(x, z) < RIVER_HALF_WIDTH * 1.6) continue;
    const y = gorgeHeightAt(x, z);
    if (y < fallsLevel(x, z) + 0.65) continue;
    if (x > -124 && x < -28 && z > 34 && (pointBar(x, z).w > 0 || riverPerpDist(x, z) < corridorHalfWidth(fallsLocal(x, z).a) + 3.0)) continue;
    // Avoid perching giant trunks on sheer valley cliff walls where roots poke out sideways
    const e = 0.7;
    const gx = gorgeHeightAt(x + e, z) - gorgeHeightAt(x - e, z), gz = gorgeHeightAt(x, z + e) - gorgeHeightAt(x, z - e);
    if (Math.hypot(gx, gz) / (2 * e) > 0.85) continue;
    const s = 0.96 + hash2(i, 95.1) * 0.78;
    p.set(x, y - 0.8, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 97.7) * Math.PI * 2);
    sc.set(s, s * (0.92 + hash2(i, 99.3) * 0.32), s);
    const m = new Matrix4().compose(p, q, sc);
    bgTrunkMats.push(m);
    bgCanopyMats.push(m);
  }
  const bgTrunks = new InstancedMesh(bgTrunkGeo, barkMat, nRiverTrees);
  const bgCanopies = new InstancedMesh(bgCanopyGeo, bgCanopyMat, bgCanopyMats.length);
  bgTrunkMats.forEach((m, i) => { if (i < nRiverTrees) bgTrunks.setMatrixAt(i, m); bgCanopies.setMatrixAt(i, m); });
  bgTrunks.castShadow = true; bgTrunks.receiveShadow = true;
  // the walk-mode forest ring receives but does not cast: ~340 straight trunk shadows at this low sun laid the floor in
  // shade cut by hard-edged lit slots (pale 'dashes'); under a real canopy the light is broken by the crowns (gobo)
  const ringTrunks = new InstancedMesh(bgTrunkGeo, barkMat, bgTrunkMats.length - nRiverTrees);
  for (let i = nRiverTrees; i < bgTrunkMats.length; i++) ringTrunks.setMatrixAt(i - nRiverTrees, bgTrunkMats[i]);
  ringTrunks.receiveShadow = true;
  root.add(ringTrunks);
  root.add(bgTrunks, bgCanopies);

  let floraDensity = (_x: number, _z: number) => 0;
  // 8e. Forest-floor understory: ground ferns, aroids, understory palms, deadfall (understory.ts)
  const canopyTrees: { x: number; z: number; r: number; topY: number }[] = [
    { x: cypressPos.x, z: cypressPos.z, r: 8.5, topY: cypressPos.y + 16.5 },
  ];
  {
    const trunks: { x: number; z: number; r: number }[] = [];
    const tv = new Vector3(), ts = new Vector3(), tq = new Quaternion();
    for (const m of bgTrunkMats) {
      m.decompose(tv, tq, ts);
      trunks.push({ x: tv.x, z: tv.z, r: 0.95 * ts.x });
      canopyTrees.push({ x: tv.x, z: tv.z, r: 3.8 * ts.x, topY: tv.y + 17.4 * ts.y });
    }
    for (const m of tfTrunkMats) {
      m.decompose(tv, tq, ts);
      trunks.push({ x: tv.x, z: tv.z, r: 0.3 * ts.x });
      canopyTrees.push({ x: tv.x, z: tv.z, r: 2.0 * ts.x, topY: tv.y + 4.2 * ts.y });
    }
    for (const [bx, bz, rx, , rz] of boulderSpecs) trunks.push({ x: bx, z: bz, r: Math.max(rx, rz) });
    const tmpl = logGltf.scene.clone();
    tmpl.position.set(0, 0, 0); tmpl.rotation.set(0, 0, 0); tmpl.scale.set(1, 1, 1);
    const st = buildUnderstory({
      root, heightAt: gorgeHeightAt, collide: collideParts, occluders, trunks, cypress: cypressPos, barkMat,
      logScene: tmpl, logMat, funMat,
    });
    root.userData.understory = { ferns: st.ferns, aroids: st.aroids, palms: st.palms, logs: st.logs, logSpots: st.logSpots };
    floraDensity = st.density;
  }

  // 8f. Downstream ledge falls: columnar basalt face round the plunge pool + lip blocks (falls.ts)
  {
    const land = makeFallsLandform(gorgeHeightAt);
    root.add(land.cliff, land.rocks);
    for (const g of land.colliders) collideParts.push(g);
  }

  // 8g. Self-contained mini-world geological cliff rim, closed bedrock keel, canopy heightmap & mist veil
  const plinth = makeDioramaPlinth(gorgeHeightAt);
  root.add(plinth);
  const canopyGrid = new CanopyGrid(canopyTrees, gorgeHeightAt);
  const islandMist = makeIslandMist();

  // 9. Unified BVH collider
  const collider = mergeGeometries(collideParts, false)!;
  const bvh = new MeshBVH(collider);
  const motes = makeSunMotes();

  return {
    root,
    motes,
    bvh,
    collider,
    heightAt: gorgeHeightAt,
    surfaceTopAt: makeSurfaceTop(bvh),
    cypressPos,
    cypressPath,
    wakeObstructions,
    occluders,
    boughMid,
    mudClearing: new Vector3(-6.4, gorgeHeightAt(-6.4, 4.2), 4.2),
    floraDensity,
    canopyHeightAt: (x: number, z: number) => canopyGrid.sample(x, z),
    islandMist,
  };
}
