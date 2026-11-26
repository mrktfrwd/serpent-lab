/**
 * Paleocene Cloud-Forest River Gorge Arena (v2 — photorealistic organic forest, feathery ferns, lacy moss, dense cobbles)
 */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CylinderGeometry, Group, IcosahedronGeometry,
  InstancedMesh, Matrix4, Mesh, PlaneGeometry, Points, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import {
  boulderMaterial, cypressBarkMaterial, fallenLogMaterial, floraMaterial, fungiMaterial, gorgeTerrainMaterial, WORLD,
} from './materials';
import { riverCenterX, RIVER_HALF_WIDTH } from '../water/river';

export interface SpineNode { p: Vector3; r: number }
export interface CypressPath { trunk: SpineNode[]; bough: SpineNode[] }

export interface GorgeArena {
  root: Group;
  motes: Points;
  bvh: MeshBVH;
  collider: BufferGeometry;
  heightAt: (x: number, z: number) => number;
  cypressPos: Vector3;
  cypressPath: CypressPath;
  wakeObstructions: { x: number; z: number; r: number }[];
  boughMid: Vector3;
  mudClearing: Vector3;
}

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function gorgeHeightAt(x: number, z: number): number {
  const cx = riverCenterX(z);
  const dx = x - cx;
  const adx = Math.abs(dx);
  const bankT = smoothstep(RIVER_HALF_WIDTH * 0.42, RIVER_HALF_WIDTH * 1.28, adx);
  const ridgeT = smoothstep(RIVER_HALF_WIDTH * 1.15, 22.0, adx);
  let y = -1.32 + bankT * 1.95 + ridgeT * 4.8;

  // Shallow foreground cobble shoal around z = 5..12 for A1/F1 tea-amber cobble refraction
  const shoal = Math.exp(-(((z - 8.2) / 4.6) ** 2)) * Math.exp(-(((dx + 1.4) / 5.2) ** 2));
  y += shoal * 0.84;

  // Far gorge valley bends gently upward behind z < -28 so misty hills & forest close the horizon naturally (no flat river dropoff!)
  const farHill = smoothstep(-24, -40, z) * (2.6 + Math.sin(x * 0.16) * 1.2);
  y += farHill;

  // Muddy constriction bank clearing on left bank around (-6.6, z = 4.2) (E1!)
  const clearD = Math.hypot(x - (-6.6), z - 4.2);
  const clearK = 1 - smoothstep(1.2, 4.4, clearD);
  y = y * (1 - clearK * 0.65) + 0.24 * (clearK * 0.65);

  const undul =
    Math.sin(x * 0.28 + z * 0.19) * 0.22
    + Math.cos(x * 0.54 - z * 0.41) * 0.11
    + Math.sin(x * 1.15 + z * 0.92) * 0.045;
  y += undul * (0.35 + 0.65 * bankT);
  return y;
}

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

/** Segmented Equisetum horsetail reed stalk with delicate tiered whorl shoots (A1/F1). */
function makeHorsetailGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const h = 1.28;
  const stem = new CylinderGeometry(0.012, 0.024, h, 6, 6);
  stem.translate(0, h * 0.5, 0);
  parts.push(prepMesh(stem));
  for (let w = 0; w < 5; w++) {
    const wy = 0.28 + w * 0.20;
    const len = 0.22 - w * 0.025;
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2 + w * 0.55;
      const br = new CylinderGeometry(0.003, 0.007, len, 4, 1);
      br.translate(0, len * 0.5, 0);
      br.rotateZ(0.58);
      br.rotateY(ang);
      br.translate(0, wy, 0);
      parts.push(prepMesh(br));
    }
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** Sculpted Paleocene tree fern using gracefully arched continuous frond ribbons carved by procedural pinnate alpha cutout! */
function makeTreeFernGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let f = 0; f < 10; f++) {
    const az = (f / 10) * Math.PI * 2 + (f % 2) * 0.22;
    const frondLen = 1.55 + (f % 3) * 0.25;
    const frondW = 0.62 + (f % 2) * 0.14;
    const g = new PlaneGeometry(frondW, frondLen, 4, 10);
    const pa = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < pa.count; i++) {
      const lx = pa.getX(i);
      const ly = pa.getY(i);
      const u = (ly + frondLen * 0.5) / frondLen; // 0 base -> 1 tip
      uv.setXY(i, (lx / frondW) + 0.5, u);
      const dist = u * frondLen;
      const droop = Math.sin(u * Math.PI * 0.82) * 0.62 - u * u * 0.42;
      const vFold = -Math.abs(lx) * 0.26;
      pa.setXYZ(i, lx, 0.42 + droop + vFold, dist);
    }
    g.rotateY(az);
    g.computeVertexNormals();
    parts.push(prepMesh(g));
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** Slender delicate lacy hanging Spanish moss drape (alpha-cutout strands!). */
function makeHangingMossGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const ang of [0, Math.PI * 0.48]) {
    const g = new PlaneGeometry(0.32, 0.85, 2, 5);
    const pa = g.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i);
      const u = (0.425 - y) / 0.85;
      pa.setX(i, pa.getX(i) * (1 - u * 0.55) + Math.sin(u * 6.0 + ang) * 0.03);
    }
    g.translate(0, -0.425, 0);
    g.rotateY(ang);
    parts.push(prepMesh(g));
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** Epiphytic cloud-forest bromeliad rosette perched on mossy boughs & cypress buttresses (B1.jpg / A1.jpg!). */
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

/** Towering Paleocene Cyathea tree-fern trunk + sweeping canopy rosette rising in the sunlit mid-ground (A1.jpg!). */
function makeTallTreeFernTrunkGeo(): BufferGeometry {
  const g = new CylinderGeometry(0.11, 0.22, 3.4, 8, 6);
  const pa = g.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i) + 1.7;
    const u = y / 3.4;
    pa.setX(i, pa.getX(i) + Math.sin(u * 2.4) * 0.22);
    pa.setY(i, y - 0.15);
  }
  g.computeVertexNormals();
  return prepMesh(g);
}

/** Gently drifting backlit forest mist motes / spores catching the oblique amber sun-break shaft (A1.jpg!). */
function makeSunMotes(): Points {
  const count = 180;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = -6 + hash2(i, 81.1) * 20;
    pos[i * 3 + 1] = 0.6 + hash2(i, 83.7) * 7.2;
    pos[i * 3 + 2] = -16 + hash2(i, 87.3) * 24;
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
        gl_PointSize = clamp((18.0 * aSeed.z) / max(1.0, -mv.z), 1.5, 5.5);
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
        gl_FragColor = vec4(vec3(0.95, 0.84, 0.58) * glow * 0.28 * uSunAmt, glow * vAlpha * 0.42);
      }
    `,
  });
  const pts = new Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 15;
  return pts;
}

/** Organic misty Paleocene cloud-forest conifer canopy spray (tiered feathery cross-plates down to fern line). */
function makeConiferCanopyGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let tier = 0; tier < 8; tier++) {
    const u = tier / 7;
    const y = 3.0 + u * 13.5;
    const rad = (5.0 - u * 2.5) * (0.9 + (tier % 2) * 0.16);
    for (let k = 0; k < 3; k++) {
      const az = k * 2.09 + tier * 0.72;
      const g = new PlaneGeometry(rad * 1.48, rad * 1.28, 2, 2);
      g.rotateX(-Math.PI * 0.5 + 0.34 + (k % 2) * 0.14);
      g.rotateY(az);
      g.translate(Math.cos(az) * rad * 0.25, y, Math.sin(az) * rad * 0.25);
      parts.push(prepMesh(g));
    }
  }
  const merged = mergeGeometries(parts, false)!;
  merged.computeVertexNormals();
  return merged;
}

/** Organic gnarled background conifer trunk with buttress flare & 3 upper limbs (never straight smooth poles!). */
function makeBgTrunkGeo(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const trunk = new CylinderGeometry(0.24, 0.92, 18.5, 10, 8);
  const pa = trunk.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i), y = pa.getY(i) + 9.25, z = pa.getZ(i);
    const u = y / 18.5;
    const ang = Math.atan2(z, x);
    const flute = 1 + 0.22 * Math.sin(ang * 5 + u * 2.5) * ((1 - u) ** 1.5);
    const bendX = Math.sin(u * 2.8) * 0.32;
    pa.setXYZ(i, x * flute + bendX, y - 0.8, z * flute);
  }
  trunk.computeVertexNormals();
  parts.push(prepMesh(trunk));
  for (let b = 0; b < 3; b++) {
    const by = 6.5 + b * 3.1;
    const az = b * 2.2 + 0.4;
    const limb = new CylinderGeometry(0.08, 0.22, 4.4 - b * 0.6, 6, 3);
    limb.translate(0, (4.4 - b * 0.6) * 0.5, 0);
    limb.rotateZ(1.08);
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

  // 1. Continuous river gorge terrain mesh (84 m x 84 m, 128 x 128)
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

  // 2. Hero Buttressed Bald-Cypress (cypress.glb) + climbable spine
  const loader = new GLTFLoader();
  const cypressPos = new Vector3(-5.6, 0.25, -1.8);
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
    }
  });
  root.add(cGltf.scene);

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
    { x: cypressPos.x + 3.15, z: cypressPos.z + 0.95, r: 0.42 },
    { x: cypressPos.x + 3.65, z: cypressPos.z + 1.55, r: 0.35 },
    { x: cypressPos.x + 2.85, z: cypressPos.z - 0.75, r: 0.38 },
  );

  // 3. Copper-Brown Fallen Log + Shingled Shelf Fungi (nestled tightly into wet cobbles like F1.jpg!)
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

  // 4. Craggy Fractured Volcanic Basalt River Boulders & Ledges + Dense Cobble Shoal (A1/D1/F1!)
  const boulderSpecs: [number, number, number, number, number][] = [
    [-1.4, 8.6, 0.78, 0.40, 0.62], [0.2, 9.2, 0.60, 0.32, 0.50], [1.6, 8.4, 0.88, 0.44, 0.72],
    [3.8, 7.6, 1.08, 0.58, 0.88], [4.6, 6.4, 0.82, 0.46, 0.68], [5.8, 7.8, 0.96, 0.54, 0.80],
    [3.3, 6.1, 0.72, 0.38, 0.58], [2.7, 4.9, 0.62, 0.34, 0.52], [4.9, 4.1, 0.90, 0.48, 0.74],
    [4.4, 2.2, 1.28, 0.74, 1.06], [5.4, 0.9, 0.98, 0.62, 0.88], [3.5, 3.6, 0.78, 0.44, 0.68],
    [-3.4, 2.8, 0.95, 0.54, 0.80], [-3.8, 7.1, 0.86, 0.46, 0.74], [-2.8, -5.2, 1.02, 0.56, 0.84],
    [-3.6, 6.4, 0.98, 0.50, 0.80], [-2.5, 7.2, 0.72, 0.38, 0.58], [-4.4, 1.2, 0.90, 0.48, 0.72],
    [0.8, 4.4, 0.65, 0.32, 0.56], [-1.6, 3.2, 0.60, 0.30, 0.50], [2.4, -2.5, 0.85, 0.46, 0.76],
    [4.8, -4.6, 1.18, 0.66, 0.96], [3.8, -8.5, 1.25, 0.72, 0.98], [-4.5, -9.2, 1.38, 0.76, 1.14],
    [1.8, -11.5, 0.80, 0.40, 0.66], [-1.8, -13.5, 0.95, 0.52, 0.80], [5.2, -14.0, 1.48, 0.84, 1.20],
    // Extra foreground fractured basalt shelf rocks framing A1 & F1 waterline!
    [2.2, 7.4, 0.68, 0.32, 0.56], [-0.4, 7.8, 0.56, 0.28, 0.48], [6.2, 6.2, 0.84, 0.46, 0.72],
    [3.9, 5.1, 0.58, 0.32, 0.48], [-2.9, 8.8, 0.82, 0.42, 0.66],
  ];
  const bMat = boulderMaterial();
  const boulderGeos: BufferGeometry[] = [];
  for (let i = 0; i < boulderSpecs.length; i++) {
    const [bx, bz, rx, ry, rz] = boulderSpecs[i];
    const g = new IcosahedronGeometry(1, 3);
    const pa = g.getAttribute('position');
    for (let vi = 0; vi < pa.count; vi++) {
      const vx = pa.getX(vi), vy = pa.getY(vi), vz = pa.getZ(vi);
      // Angular ridged fractured basalt planes (sharp cleavage ledges instead of smooth round eggs — F1.jpg!)
      const r1 = 1.0 - Math.abs(Math.sin(vx * 2.6 + i * 1.9 + vz * 1.4));
      const r2 = 1.0 - Math.abs(Math.cos(vz * 3.4 - i * 1.3 + vy * 2.1));
      const ridge = 0.78 + 0.20 * (r1 * 0.6 + r2 * 0.4) + 0.08 * Math.sin(vx * 5.8 - vz * 4.9 + i);
      const flatTop = vy > 0.48 ? 0.48 + (vy - 0.48) * 0.52 : (vy < 0 ? vy * 0.55 : vy);
      pa.setXYZ(vi, vx * rx * ridge, flatTop * ry * ridge, vz * rz * ridge);
    }
    const by = gorgeHeightAt(bx, bz) + ry * 0.20;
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

  // Instanced fractured river cobbles densely carpeting both rocky waterlines & foreground tea-amber shoal (A1/F1!)
  const cobbleGeo = new IcosahedronGeometry(0.28, 2);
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
  for (let i = 0; i < 360; i++) {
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
  const cobMesh = new InstancedMesh(cobbleGeo, bMat, cobMats.length);
  cobMats.forEach((m, i) => cobMesh.setMatrixAt(i, m));
  cobMesh.castShadow = true; cobMesh.receiveShadow = true;
  root.add(cobMesh);

  // Submerged & bankside weathered driftwood branches tucked into shallow amber cobbles (A1/F1!)
  const driftGeo = new CylinderGeometry(0.032, 0.068, 2.2, 7, 5);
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
  ];
  const driftMesh = new InstancedMesh(driftGeo, logMat, driftSpecs.length);
  driftSpecs.forEach(([dx, dz, ry, s], i) => {
    p.set(dx, gorgeHeightAt(dx, dz) + 0.05, dz);
    q.setFromAxisAngle(new Vector3(0, 1, 0), ry);
    sc.set(s, s, s);
    driftMesh.setMatrixAt(i, new Matrix4().compose(p, q, sc));
  });
  driftMesh.castShadow = true; driftMesh.receiveShadow = true;
  root.add(driftMesh);

  // 5. Dense Clumped Equisetum Horsetail Reed Stands lining both wet banks (A1 & F1!)
  const htGeo = makeHorsetailGeo();
  const htMat = floraMaterial([0.098, 0.175, 0.052], 'solid');
  const htMats: Matrix4[] = [];
  // Group stalks into dense organic wetland tufts of 6-8 reeds each so shoreline feels lush & alive!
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
      const s = 0.72 + hash2(cl * 11 + k, 5.1) * 0.95;
      p.set(x, y - 0.05, z);
      q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(cl * 11 + k, 7.7) * Math.PI * 2);
      sc.set(s * 1.12, s * (0.88 + hash2(cl * 11 + k, 9.1) * 0.46), s * 1.12);
      htMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  const htMesh = new InstancedMesh(htGeo, htMat, htMats.length);
  htMats.forEach((m, i) => htMesh.setMatrixAt(i, m));
  htMesh.castShadow = true; htMesh.receiveShadow = true;
  root.add(htMesh);

  // 6. Lush Dense Bank Understory Ferns (280 serrated rosettes) + 26 Towering Cyathea Tree Ferns (A1 & F1!)
  const fernGeo = makeTreeFernGeo();
  const fernMat = floraMaterial([0.078, 0.162, 0.044], 'fern');
  const fernMats: Matrix4[] = [];
  for (let i = 0; i < 280; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = -30 + hash2(i, 11.4) * 46;
    const cx = riverCenterX(z);
    const bankOff = RIVER_HALF_WIDTH * 0.94 + hash2(i, 13.7) * 11.5;
    const x = cx + side * bankOff;
    // Keep E1 wet mud constriction clearing & camera sightline 100% unobstructed (E1.jpg!)
    if (Math.hypot(x - (-5.8), z - 5.2) < 5.6) continue;
    if (Math.hypot(x - cypressPos.x, z - cypressPos.z) < 2.6) continue;
    const y = gorgeHeightAt(x, z);
    if (y < 0.14) continue;
    const s = 0.58 + hash2(i, 17.2) * 1.18;
    p.set(x, y - 0.14, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 19.3) * Math.PI * 2);
    sc.set(s, s * 0.92, s);
    fernMats.push(new Matrix4().compose(p, q, sc));
  }
  // Towering Cyathea tree ferns on fibrous trunks rising in the sunlit misty right-bank mid-ground (A1.jpg!)
  const tfTrunkGeo = makeTallTreeFernTrunkGeo();
  const tfTrunkMats: Matrix4[] = [];
  for (let i = 0; i < 26; i++) {
    const side = i % 3 === 0 ? -1 : 1; // emphasize sunlit right bank like A1.jpg!
    const z = -22 + hash2(i, 71.3) * 32;
    const cx = riverCenterX(z);
    const x = cx + side * (RIVER_HALF_WIDTH * 1.48 + hash2(i, 73.7) * 7.5);
    if (Math.hypot(x - cypressPos.x, z - cypressPos.z) < 4.5) continue;
    const y = gorgeHeightAt(x, z);
    const s = 0.78 + hash2(i, 77.1) * 0.65;
    const rotY = hash2(i, 79.3) * Math.PI * 2;
    q.setFromAxisAngle(new Vector3(0, 1, 0), rotY);
    p.set(x, y - 0.1, z);
    sc.set(s, s, s);
    tfTrunkMats.push(new Matrix4().compose(p, q, sc));
    // Crown rosette atop trunk
    p.set(x, y + 3.15 * s, z);
    sc.set(s * 1.38, s * 1.15, s * 1.38);
    fernMats.push(new Matrix4().compose(p, q, sc));
  }
  const fernMesh = new InstancedMesh(fernGeo, fernMat, fernMats.length);
  fernMats.forEach((m, i) => fernMesh.setMatrixAt(i, m));
  fernMesh.castShadow = true; fernMesh.receiveShadow = true;
  const tfTrunks = new InstancedMesh(tfTrunkGeo, barkMat, tfTrunkMats.length);
  tfTrunkMats.forEach((m, i) => tfTrunks.setMatrixAt(i, m));
  tfTrunks.castShadow = true; tfTrunks.receiveShadow = true;
  root.add(fernMesh, tfTrunks);

  // 6b. Epiphytic Bromeliad Rosettes perched along the mossy hero cypress bough & buttress forks (B1.jpg & A1.jpg!)
  const bromGeo = makeBromeliadGeo();
  const bromMat = floraMaterial([0.095, 0.185, 0.048], 'bromeliad');
  const bromMats: Matrix4[] = [];
  // Keep main snake coil span (indices 5..14) clear so bromeliads frame the left trunk fork & outer bough tip cleanly like B1.jpg!
  const boughEpiIndices = [2, 3, 4, 15, 17, 19, 21, 23];
  for (let k = 0; k < boughEpiIndices.length; k++) {
    const idx = Math.min(cypressPath.bough.length - 1, boughEpiIndices[k]);
    const node = cypressPath.bough[idx];
    const sideOff = (k % 2 === 0 ? 1 : -1) * node.r * 0.32;
    p.set(node.p.x, node.p.y + node.r * 0.88, node.p.z + sideOff);
    q.setFromAxisAngle(new Vector3(0, 1, 0), k * 1.7 + 0.5);
    const s = 0.88 + (k % 3) * 0.24;
    sc.set(s, s, s);
    bromMats.push(new Matrix4().compose(p, q, sc));
  }
  // Plus epiphytes tucked into mossy cypress root buttresses & fallen log flank!
  for (let k = 0; k < 6; k++) {
    const ang = -0.9 + k * 0.58;
    const rad = 1.45 + (k % 2) * 0.45;
    const ex = cypressPos.x + Math.cos(ang) * rad;
    const ez = cypressPos.z + Math.sin(ang) * rad;
    p.set(ex, gorgeHeightAt(ex, ez) + 0.65 + (k % 2) * 0.45, ez);
    q.setFromAxisAngle(new Vector3(0, 1, 0), k * 1.3);
    sc.set(1.05, 1.05, 1.05);
    bromMats.push(new Matrix4().compose(p, q, sc));
  }
  const bromMesh = new InstancedMesh(bromGeo, bromMat, bromMats.length);
  bromMats.forEach((m, i) => bromMesh.setMatrixAt(i, m));
  bromMesh.castShadow = true; bromMesh.receiveShadow = true;
  root.add(bromMesh);

  // 7. Delicate lacy hanging Spanish moss wisps clustered sparingly near knots under the hero bough (A1/B1!)
  const mossGeo = makeHangingMossGeo();
  const mossMat = floraMaterial([0.095, 0.145, 0.056], 'moss');
  const mossMats: Matrix4[] = [];
  for (let i = 5; i < cypressPath.bough.length - 2; i += 2) {
    const node = cypressPath.bough[i];
    for (let k = 0; k < 2; k++) {
      const ox = (hash2(i, k * 3.1) - 0.5) * 0.45;
      const oz = (hash2(i, k * 5.7) - 0.5) * 0.45;
      p.set(node.p.x + ox, node.p.y - node.r * 0.62, node.p.z + oz);
      q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, k * 9.3) * Math.PI);
      sc.set(0.65 + hash2(i, k * 2.1) * 0.55, 0.55 + hash2(i, k * 4.3) * 0.85, 0.65);
      mossMats.push(new Matrix4().compose(p, q, sc));
    }
  }
  const mossMesh = new InstancedMesh(mossGeo, mossMat, mossMats.length);
  mossMats.forEach((m, i) => mossMesh.setMatrixAt(i, m));
  root.add(mossMesh);

  // 8. Organic Misty Paleocene Cloud-Forest Conifers (gnarled branching trunks + feathery alpha-cutout canopy sprays!)
  const bgTrunkGeo = makeBgTrunkGeo();
  const bgCanopyGeo = makeConiferCanopyGeo();
  const bgCanopyMat = floraMaterial([0.078, 0.125, 0.062], 'conifer');
  const bgTrunkMats: Matrix4[] = [];
  const bgCanopyMats: Matrix4[] = [];
  for (let i = 0; i < 88; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = -39 + hash2(i, 23.1) * 58;
    const cx = riverCenterX(z);
    // Curve misty trees cleanly across the distant upper gorge behind z < -22 so the river disappears into mist!
    const farClose = z < -23 ? (hash2(i, 27.3) * 0.85) : 1.0;
    const bankOff = (RIVER_HALF_WIDTH * 1.85 + hash2(i, 29.7) * 22) * farClose;
    const x = cx + side * bankOff;
    if (Math.hypot(x - cypressPos.x, z - cypressPos.z) < 8.4) continue;
    // Keep foreground river channel and A1 camera framing clean!
    if (z > -22 && Math.abs(x - cx) < RIVER_HALF_WIDTH * 1.55) continue;
    if (z > 2 && x < -4 && x > -14) continue;
    const y = gorgeHeightAt(x, z);
    const s = 0.72 + hash2(i, 31.3) * 1.05;
    p.set(x, y - 0.8, z);
    q.setFromAxisAngle(new Vector3(0, 1, 0), hash2(i, 37.9) * Math.PI * 2);
    sc.set(s, s * (0.9 + hash2(i, 41.1) * 0.45), s);
    const m = new Matrix4().compose(p, q, sc);
    bgTrunkMats.push(m);
    bgCanopyMats.push(m);
  }
  const bgTrunks = new InstancedMesh(bgTrunkGeo, barkMat, bgTrunkMats.length);
  const bgCanopies = new InstancedMesh(bgCanopyGeo, bgCanopyMat, bgCanopyMats.length);
  bgTrunkMats.forEach((m, i) => { bgTrunks.setMatrixAt(i, m); bgCanopies.setMatrixAt(i, m); });
  bgTrunks.castShadow = true; bgTrunks.receiveShadow = true;
  root.add(bgTrunks, bgCanopies);

  // 9. Unified BVH collider (terrain + hero cypress + fallen log + river boulders)
  const collider = mergeGeometries(collideParts, false)!;
  const bvh = new MeshBVH(collider);
  const motes = makeSunMotes();

  return {
    root,
    motes,
    bvh,
    collider,
    heightAt: gorgeHeightAt,
    cypressPos,
    cypressPath,
    wakeObstructions,
    boughMid,
    mudClearing: new Vector3(-6.6, gorgeHeightAt(-6.6, 4.2), 4.2),
  };
}
