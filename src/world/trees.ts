/**
 * Paleocene Cloud-Forest Tree Archetypes & Hero Cypress Crown (Micro + Macro Overhaul — Pass 2):
 *
 *   - 3 anatomically branching 3D tree archetypes:
 *       0. CypressSpire: 8 overlapping irregular whorls of curved boughs + ~112 feathery Metasequoia sprays
 *       1. BroadleafCanopy: gnarled spreading limbs carrying cohesive multi-lobed cloud-forest laurel domes (~118 sprays)
 *       2. SubCanopyCypress: compact wind-pruned rim & mid-story cypress (~62 sprays)
 *   - Every bough spray is a curved, V-cupped 3D mesh rooted directly onto real wooden limbs/forks (zero floating cards,
 *     zero bare spikes, zero ladder gaps!).
 *   - Encodes volumetric crown dome normals + custom `aCrown = vec3(ao, heightGrad, toneSeed)` for 4K aerial relief
 *     and photorealistic micro walk-scale canopy silhouettes.
 */
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface TreeArchetype {
  name: string;
  wood: BufferGeometry;
  canopy: BufferGeometry;
  kind: 'conifer' | 'broadleaf';
  /** unscaled crown top height (m above ground y=0) for CanopyGrid */
  topY: number;
  /** unscaled crown radius (m) for CanopyGrid */
  crownR: number;
  /** unscaled trunk collision radius at eye height (m) */
  trunkR: number;
}

function h2(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Sweep a smooth-normal, non-indexed tapered organic bark tube along 3D polyline `pts` with radii `radii`.
 * Encodes 4-component vertex color `(ao, 0.5, 0.5, moss)` matching `cypressBarkMaterial`!
 */
function makeBarkTube(
  pts: Vector3[],
  radii: number[],
  sides: number,
  fluteAmp: number,
  baseFlare: number,
  seed: number,
  mossBase = 0.25,
  aoBase = 0.62,
): BufferGeometry {
  const n = pts.length;
  const rings: Vector3[][] = [];
  const ringN: Vector3[][] = [];
  const ringCol: [number, number, number, number][][] = [];
  const prevN = new Vector3(1, 0, 0);
  const t = new Vector3(), b = new Vector3(), nrm = new Vector3(), radDir = new Vector3();

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const u = i / Math.max(1, n - 1);
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(n - 1, i + 1)];
    t.subVectors(pNext, pPrev).normalize();
    if (Math.abs(t.dot(prevN)) > 0.92) {
      if (Math.abs(t.z) < 0.85) prevN.set(0, 0, 1);
      else prevN.set(1, 0, 0);
    }
    b.crossVectors(t, prevN).normalize();
    nrm.crossVectors(b, t).normalize();
    prevN.copy(nrm);

    const r0 = radii[i];
    const flare = baseFlare > 0 ? 1 + baseFlare * Math.max(0, 1 - u / 0.16) ** 2 : 1;
    const ring: Vector3[] = [];
    const rn: Vector3[] = [];
    const rc: [number, number, number, number][] = [];

    for (let j = 0; j < sides; j++) {
      const ang = (j / sides) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      radDir.set(nrm.x * ca + b.x * sa, nrm.y * ca + b.y * sa, nrm.z * ca + b.z * sa);
      const buttress = baseFlare > 0 ? (0.78 + 0.22 * Math.sin(ang * 4 + seed * 3.1)) : 1;
      const flute = fluteAmp > 0
        ? 1 + fluteAmp * Math.sin(ang * 6 + u * 2.4 + seed) * (1 - u) ** 1.4
          + fluteAmp * 0.28 * Math.sin(ang * 11 + u * 7.5)
        : 1;
      const r = Math.max(0.014, r0 * (1 + (flare - 1) * buttress) * flute);
      ring.push(new Vector3(p.x + radDir.x * r, p.y + radDir.y * r, p.z + radDir.z * r));
      rn.push(radDir.clone());
      const fluteAo = fluteAmp > 0 ? Math.max(0.45, Math.min(1, 0.84 + 0.16 * Math.sin(ang * 6 + u * 2.4 + seed))) : 1;
      const ao = Math.min(1, (aoBase + (1 - aoBase) * Math.min(1, u * 1.4)) * fluteAo);
      const moss = Math.max(0, Math.min(1, mossBase + Math.max(0, radDir.y) * 0.65));
      rc.push([ao, 0.5, 0.5, moss]);
    }
    rings.push(ring);
    ringN.push(rn);
    ringCol.push(rc);
  }

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  const pushV = (i: number, j: number) => {
    const jj = j % sides;
    const v = rings[i][jj], vn = ringN[i][jj], vc = ringCol[i][jj];
    pos.push(v.x, v.y, v.z);
    norm.push(vn.x, vn.y, vn.z);
    uv.push(j / sides, i / Math.max(1, n - 1));
    col.push(vc[0], vc[1], vc[2], vc[3]);
  };

  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < sides; j++) {
      pushV(i, j); pushV(i + 1, j); pushV(i + 1, j + 1);
      pushV(i, j); pushV(i + 1, j + 1); pushV(i, j + 1);
    }
  }
  const tipCenter = pts[n - 1];
  const tipDir = t.clone().normalize();
  for (let j = 0; j < sides; j++) {
    pushV(n - 1, j);
    pos.push(tipCenter.x, tipCenter.y, tipCenter.z);
    norm.push(tipDir.x, tipDir.y, tipDir.z);
    uv.push(0.5, 1);
    col.push(0.85, 0.5, 0.5, mossBase);
    pushV(n - 1, j + 1);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('color', new BufferAttribute(new Float32Array(col), 4));
  return geo;
}

interface SprayOpts {
  origin: Vector3;
  dir: Vector3;
  roll: number;
  len: number;
  width: number;
  droop: number;
  cup: number;
  cell: number;
  aoBase: number;
  aoTip: number;
  hGrad: number;
  tone: number;
  domeCenter: Vector3;
  treeCenter: Vector3;
  domeBlend: number;
  detailed?: boolean;
}

function makeSpray(o: SprayOpts): BufferGeometry {
  const fwd = o.dir.clone().normalize();
  const worldUp = new Vector3(0, 1, 0);
  const right = new Vector3().crossVectors(fwd, worldUp);
  if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
  right.normalize();
  const up = new Vector3().crossVectors(right, fwd).normalize();

  const cr = Math.cos(o.roll), sr = Math.sin(o.roll);
  const rAxis = right.clone().multiplyScalar(cr).addScaledVector(up, sr);
  const uAxis = up.clone().multiplyScalar(cr).addScaledVector(right, -sr);

  const nx = 2;
  const ny = o.detailed === false ? 1 : 2;
  const cellCol = o.cell % 2;
  const cellRow = Math.floor(o.cell / 2);
  const pad = 0.002;

  const gridP: Vector3[][] = [];
  const gridU: [number, number][][] = [];
  const gridC: [number, number, number][][] = [];

  for (let iy = 0; iy <= ny; iy++) {
    const v = iy / ny;
    const rowP: Vector3[] = [];
    const rowU: [number, number][] = [];
    const rowC: [number, number, number][] = [];
    const alongArch = Math.sin(v * Math.PI) * o.len * 0.065 - v * v * o.droop;
    const aoV = Math.max(0.14, Math.min(1.0, o.aoBase + (o.aoTip - o.aoBase) * v));
    const hV = Math.max(0, Math.min(1, o.hGrad + v * 0.08));
    for (let ix = 0; ix <= nx; ix++) {
      const u = ix / nx;
      const sx = (u - 0.5) * o.width;
      const edgeT = Math.abs(u - 0.5) * 2;
      const cupOff = (1 - edgeT * edgeT) * o.cup - edgeT * o.width * 0.05;
      const p = o.origin.clone()
        .addScaledVector(fwd, v * o.len)
        .addScaledVector(rAxis, sx)
        .addScaledVector(uAxis, alongArch + cupOff);
      rowP.push(p);
      rowU.push([
        cellCol * 0.5 + pad + u * (0.5 - pad * 2),
        cellRow * 0.5 + pad + v * (0.5 - pad * 2),
      ]);
      const aoE = Math.min(1, aoV * (0.94 + 0.08 * edgeT));
      rowC.push([aoE, hV, o.tone]);
    }
    gridP.push(rowP);
    gridU.push(rowU);
    gridC.push(rowC);
  }

  const gridN: Vector3[][] = [];
  const d1 = new Vector3(), d2 = new Vector3(), gn = new Vector3(), dn = new Vector3(), tn = new Vector3();
  for (let iy = 0; iy <= ny; iy++) {
    const rowN: Vector3[] = [];
    for (let ix = 0; ix <= nx; ix++) {
      const ix0 = Math.max(0, ix - 1), ix1 = Math.min(nx, ix + 1);
      const iy0 = Math.max(0, iy - 1), iy1 = Math.min(ny, iy + 1);
      d1.subVectors(gridP[iy][ix1], gridP[iy][ix0]);
      d2.subVectors(gridP[iy1][ix], gridP[iy0][ix]);
      gn.crossVectors(d1, d2);
      if (gn.lengthSq() < 1e-6) gn.copy(uAxis);
      else gn.normalize();
      if (gn.dot(uAxis) < 0) gn.negate();

      dn.subVectors(gridP[iy][ix], o.domeCenter);
      if (dn.lengthSq() < 1e-4) dn.set(0, 1, 0);
      else dn.normalize();
      tn.subVectors(gridP[iy][ix], o.treeCenter);
      if (tn.lengthSq() < 1e-4) tn.set(0, 1, 0);
      else tn.normalize();
      dn.multiplyScalar(0.55).addScaledVector(tn, 0.45);
      dn.y += 0.24;
      dn.normalize();

      rowN.push(gn.clone().lerp(dn, o.domeBlend).normalize());
    }
    gridN.push(rowN);
  }

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const crown: number[] = [];

  const push = (iy: number, ix: number) => {
    const p = gridP[iy][ix], n = gridN[iy][ix], u = gridU[iy][ix], c = gridC[iy][ix];
    pos.push(p.x, p.y, p.z);
    norm.push(n.x, n.y, n.z);
    uv.push(u[0], u[1]);
    crown.push(c[0], c[1], c[2]);
  };

  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      push(iy, ix); push(iy, ix + 1); push(iy + 1, ix + 1);
      push(iy, ix); push(iy + 1, ix + 1); push(iy + 1, ix);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(norm), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('aCrown', new BufferAttribute(new Float32Array(crown), 3));
  return geo;
}

/**
 * Archetype 0: Lush Ancient Paleocene Metasequoia / Bald-Cypress Spire.
 * 8 overlapping organic whorls of curved boughs (zero ladder gaps!) + ~118 feathery branch-rooted sprays.
 * Unscaled height: ~12.4 m, crown radius ~3.3 m.
 */
function buildCypressSpire(seed = 11): TreeArchetype {
  const woodParts: BufferGeometry[] = [];
  const canopyParts: BufferGeometry[] = [];
  const H = 11.2;
  const treeCenter = new Vector3(0, 7.1, 0);

  const trunkPts: Vector3[] = [];
  const trunkR: number[] = [];
  for (let i = 0; i <= 8; i++) {
    const u = i / 8;
    const y = -0.8 + u * (H + 0.8);
    const sx = Math.sin(u * 2.5 + seed) * 0.16 * u;
    const sz = Math.cos(u * 2.1 - seed * 0.7) * 0.13 * u;
    trunkPts.push(new Vector3(sx, y, sz));
    trunkR.push(0.48 * Math.pow(1 - u * 0.92, 1.15) + 0.022);
  }
  const trunkAt = (u: number) => {
    const f = Math.max(0, Math.min(1, u)) * 8;
    const i0 = Math.min(7, Math.floor(f));
    return trunkPts[i0].clone().lerp(trunkPts[i0 + 1], f - i0);
  };
  woodParts.push(makeBarkTube(trunkPts, trunkR, 12, 0.16, 0.56, seed, 0.22, 0.52));

  // 8 overlapping organic whorls from y = 3.8 m up to y = 10.6 m -> dense, billowing, zero bare ladder gaps!
  let sprayId = 0;
  const tiers = 8;
  for (let ti = 0; ti < tiers; ti++) {
    const tv = ti / (tiers - 1);
    const nLimbs = ti < 3 ? 4 : 3;
    const tierY = 3.8 + tv * 6.8;
    const tierU = (tierY + 0.8) / (H + 0.8);
    const baseReach = (2.65 - tv * 1.78) * (0.90 + 0.22 * Math.sin(tv * Math.PI * 0.88));

    for (let li = 0; li < nLimbs; li++) {
      const h = (k: number) => h2(ti * 37 + li * 13 + seed, k);
      const az = (li / nLimbs) * Math.PI * 2 + ti * 1.42 + (h(1.3) - 0.5) * 0.55;
      const limbLen = baseReach * (0.82 + h(2.7) * 0.36);
      const uRoot = Math.min(0.95, Math.max(0.30, tierU + (h(3.1) - 0.5) * 0.055));
      const root = trunkAt(uRoot);
      const dx = Math.cos(az), dz = Math.sin(az);
      const pitch0 = -0.10 + tv * 0.42 + (h(4.3) - 0.5) * 0.18;
      const r0 = 0.108 * (1 - tv * 0.58) * (0.85 + h(5.1) * 0.3);

      const lPts: Vector3[] = [];
      const lRad: number[] = [];
      for (let s = 0; s <= 3; s++) {
        const su = s / 3;
        const droopY = Math.sin(su * Math.PI) * (0.14 - tv * 0.05) - su * su * (0.26 * (1 - tv * 0.65));
        const sweep = (h(6.1) - 0.5) * 0.36 * su * su;
        lPts.push(new Vector3(
          root.x + dx * su * limbLen - dz * sweep,
          root.y + su * limbLen * Math.sin(pitch0) + droopY,
          root.z + dz * su * limbLen + dx * sweep,
        ));
        lRad.push(r0 * (1 - su * 0.78) + 0.014);
      }
      woodParts.push(makeBarkTube(lPts, lRad, 4, 0, 0, seed + ti * 7 + li, 0.45, 0.60));

      const domeCenter = lPts[2].clone().add(new Vector3(0, -0.35, 0));
      const limbDir = lPts[3].clone().sub(lPts[1]).normalize();
      const perp = new Vector3(-limbDir.z, 0, limbDir.x).normalize();
      const sc = 1.04 - tv * 0.28;

      // Secondary wooden fork on lower/mid tiers
      if (ti < 4 && li % 2 === 0) {
        const fSide = (li + ti) % 2 === 0 ? 1 : -1;
        const fRoot = lPts[1].clone().lerp(lPts[2], 0.45);
        const fAz = az + fSide * (0.60 + h(7.3) * 0.25);
        const fLen = limbLen * 0.50;
        const fMid = fRoot.clone().add(new Vector3(Math.cos(fAz) * fLen * 0.55, 0.05, Math.sin(fAz) * fLen * 0.55));
        const fTip = fRoot.clone().add(new Vector3(Math.cos(fAz) * fLen, -0.10 + tv * 0.16, Math.sin(fAz) * fLen));
        woodParts.push(makeBarkTube([fRoot, fMid, fTip], [lRad[1] * 0.7, lRad[2] * 0.58, 0.013], 4, 0, 0, seed + li * 19, 0.4, 0.64));
      }

      // (a) Inner shaded core spray hugging the trunk-to-mid limb (fills vertical gaps & gives rich dark inner depth!)
      canopyParts.push(makeSpray({
        origin: lPts[0].clone().lerp(lPts[1], 0.55),
        dir: limbDir.clone().addScaledVector(perp, (h(12.3) - 0.5) * 0.55).add(new Vector3(0, -0.16 + tv * 0.22, 0)).normalize(),
        roll: (h(12.9) - 0.5) * 0.85,
        len: (1.28 + h(13.3) * 0.36) * sc,
        width: (1.12 + h(13.9) * 0.26) * sc,
        droop: 0.30 * sc,
        cup: 0.16,
        cell: (sprayId++) % 4,
        aoBase: 0.18 + tv * 0.20,
        aoTip: 0.62 + tv * 0.22,
        hGrad: Math.min(1, tv * 0.82),
        tone: h(14.1),
        domeCenter,
        treeCenter,
        domeBlend: 0.78,
        detailed: false,
      }));

      // (b) Left & right lush weeping Metasequoia outer plumes fanning off each limb
      for (const side of [-1, 1]) {
        const sDir = limbDir.clone()
          .addScaledVector(perp, side * (0.45 + h(15.1 + side) * 0.28))
          .add(new Vector3(0, -0.14 + tv * 0.20, 0))
          .normalize();
        canopyParts.push(makeSpray({
          origin: lPts[1].clone().lerp(lPts[2], 0.65),
          dir: sDir,
          roll: side * (0.28 + h(16.7 + side) * 0.32),
          len: (1.22 + h(17.3 + side) * 0.40) * sc,
          width: (1.05 + h(18.1 + side) * 0.28) * sc,
          droop: 0.34 * sc,
          cup: 0.15,
          cell: (sprayId++) % 4,
          aoBase: 0.38 + tv * 0.22,
          aoTip: 0.88 + tv * 0.12,
          hGrad: Math.min(1, tv * 0.92 + 0.06),
          tone: h(19.3 + side),
          domeCenter,
          treeCenter,
          domeBlend: 0.76,
          detailed: true,
        }));
      }

      // (c) Tilted/ascending outer volume spray bridging between tiers so side & aerial silhouettes stay lush!
      canopyParts.push(makeSpray({
        origin: lPts[2].clone().lerp(lPts[3], 0.35),
        dir: limbDir.clone().add(new Vector3(0, 0.22 + tv * 0.20, 0)).normalize(),
        roll: (h(21.1) > 0.5 ? 1 : -1) * (0.68 + h(21.7) * 0.32),
        len: (1.08 + h(22.3) * 0.32) * sc,
        width: (0.94 + h(22.9) * 0.24) * sc,
        droop: 0.22 * sc,
        cup: 0.14,
        cell: (sprayId++) % 4,
        aoBase: 0.46 + tv * 0.22,
        aoTip: 0.95 + tv * 0.05,
        hGrad: Math.min(1, tv * 0.96 + 0.08),
        tone: h(23.7),
        domeCenter,
        treeCenter,
        domeBlend: 0.78,
        detailed: false,
      }));
    }
  }

  // Soft, natural, tapering feathered crown apex (envelops trunk tip cleanly from y=9.8..12.2 m)
  const apexBase = trunkAt(0.88);
  const apexTip = trunkAt(1.0);
  const apexCenter = apexBase.clone().add(new Vector3(0, 0.3, 0));
  for (let k = 0; k < 12; k++) {
    const h = (m: number) => h2(k * 47 + seed, m);
    const ring = k < 7 ? 0 : 1;
    const az = (k / (ring === 0 ? 7 : 5)) * Math.PI * 2 + ring * 0.62 + (h(1.1) - 0.5) * 0.28;
    const orig = ring === 0 ? apexBase.clone().lerp(apexTip, 0.25 + h(2.3) * 0.45) : apexTip.clone().add(new Vector3(0, -0.22, 0));
    const elev = ring === 0 ? (0.24 + h(3.7) * 0.28) : (0.68 + h(3.7) * 0.35);
    const dir = new Vector3(Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)).normalize();
    canopyParts.push(makeSpray({
      origin: orig,
      dir,
      roll: (h(4.9) - 0.5) * 0.65,
      len: ring === 0 ? (1.10 + h(5.3) * 0.26) : (0.85 + h(5.3) * 0.22),
      width: ring === 0 ? (0.94 + h(6.1) * 0.20) : (0.74 + h(6.1) * 0.18),
      droop: ring === 0 ? 0.20 : 0.10,
      cup: 0.13,
      cell: (sprayId++) % 4,
      aoBase: 0.62 + ring * 0.14,
      aoTip: 1.0,
      hGrad: 0.88 + ring * 0.12,
      tone: h(7.1),
      domeCenter: apexCenter,
      treeCenter,
      domeBlend: 0.78,
      detailed: ring === 0,
    }));
  }

  return {
    name: 'CypressSpire',
    wood: mergeGeometries(woodParts, false)!,
    canopy: mergeGeometries(canopyParts, false)!,
    kind: 'conifer',
    topY: 12.2,
    crownR: 3.3,
    trunkR: 0.54,
  };
}

/**
 * Archetype 1: Spreading Paleocene Cloud-Forest Broadleaf Canopy Tree (Lauraceae / Cerrejón rainforest habit).
 * Cohesive, billowing multi-lobed rainforest umbrella crown (~120 cupped broadleaf_bough sprays) held aloft by
 * gnarled spreading buttressed limbs — looks like a real aerial rainforest crown from 200 m above AND real veined
 * cloud-forest foliage from walk mode!
 * Unscaled height: ~11.8 m, crown radius ~4.1 m.
 */
function buildBroadleafCanopy(seed = 37): TreeArchetype {
  const woodParts: BufferGeometry[] = [];
  const canopyParts: BufferGeometry[] = [];
  const treeCenter = new Vector3(0, 7.2, 0);

  const trunkPts: Vector3[] = [];
  const trunkR: number[] = [];
  for (let i = 0; i <= 5; i++) {
    const u = i / 5;
    const y = -0.8 + u * 5.6;
    trunkPts.push(new Vector3(Math.sin(u * 2.2 + seed) * 0.16 * u, y, Math.cos(u * 1.9 - seed) * 0.14 * u));
    trunkR.push(0.45 * (1 - u * 0.42));
  }
  woodParts.push(makeBarkTube(trunkPts, trunkR, 12, 0.18, 0.56, seed, 0.28, 0.50));
  const crotch = trunkPts[trunkPts.length - 1].clone();

  let sprayId = 0;
  const addFoliageLobe = (center: Vector3, radius: number, hGrad: number, lSeed: number, count: number) => {
    const domeCenter = center.clone().add(new Vector3(0, -radius * 0.35, 0));
    for (let k = 0; k < count; k++) {
      const h = (m: number) => h2(lSeed * 43 + k * 11, m);
      const az = (k / count) * Math.PI * 2 + h(1.7) * 0.52;
      const isTop = k >= count - 2;
      const elev = isTop ? (0.42 + h(2.3) * 0.36) : (-0.14 + h(2.3) * 0.44);
      const dir = new Vector3(Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)).normalize();
      const orig = center.clone().addScaledVector(dir, -0.26 + h(3.1) * 0.24);
      const len = radius * (1.10 + h(4.1) * 0.36);
      const width = len * (0.90 + h(4.7) * 0.22);
      const aoBase = Math.max(0.16, Math.min(0.62, 0.20 + hGrad * 0.32 + (isTop ? 0.10 : 0)));
      const aoTip = Math.max(0.68, Math.min(1.0, 0.72 + hGrad * 0.26 + (isTop ? 0.08 : 0)));
      canopyParts.push(makeSpray({
        origin: orig,
        dir,
        roll: (h(5.3) - 0.5) * 1.25,
        len,
        width,
        droop: isTop ? 0.22 : 0.34,
        cup: 0.18,
        cell: (sprayId++) % 4,
        aoBase,
        aoTip,
        hGrad: Math.min(1, hGrad + (isTop ? 0.12 : 0)),
        tone: h(6.7),
        domeCenter,
        treeCenter,
        domeBlend: 0.80,
        detailed: k % 2 === 0,
      }));
    }
  };

  // 5 gnarled spreading primary boughs with lower-mid + outer + forked canopy lobes forming one cohesive billowing crown!
  const nMain = 5;
  for (let b = 0; b < nMain; b++) {
    const h = (k: number) => h2(b * 29 + seed, k);
    const az = (b / nMain) * Math.PI * 2 + (h(1.1) - 0.5) * 0.40;
    const isCenter = b === 0;
    const spread = isCenter ? 1.45 : (2.15 + h(2.3) * 0.75);
    const topH = isCenter ? 4.8 : (3.3 + h(3.1) * 1.3);
    const dx = Math.cos(az), dz = Math.sin(az);

    const bPts: Vector3[] = [];
    const bRad: number[] = [];
    for (let s = 0; s <= 4; s++) {
      const u = s / 4;
      const archR = Math.pow(u, 0.82) * spread;
      const archY = Math.sin(u * Math.PI * 0.62) * topH * 1.06;
      const twist = Math.sin(u * Math.PI) * (h(4.1) - 0.5) * 0.48;
      bPts.push(new Vector3(
        crotch.x + dx * archR - dz * twist,
        crotch.y - 0.15 + archY,
        crotch.z + dz * archR + dx * twist,
      ));
      bRad.push((isCenter ? 0.18 : 0.155) * (1 - u * 0.74) + 0.022);
    }
    woodParts.push(makeBarkTube(bPts, bRad, 5, 0, 0, seed + b * 17, 0.55, 0.58));

    // Mid-bough inner foliage bridge (prevents bare stick-Y gaps!)
    const midH = Math.max(0, Math.min(1, (bPts[2].y - 5.5) / 5.5));
    addFoliageLobe(bPts[2].clone().add(new Vector3(0, 0.35, 0)), 1.15, midH * 0.75, b * 10 + 9, 4);

    // Outer bough foliage lobe
    const tipH = Math.max(0, Math.min(1, (bPts[4].y - 5.5) / 5.5));
    addFoliageLobe(bPts[4], 1.32 + h(5.1) * 0.24, tipH, b * 10 + 1, 7);

    // 2 forked secondary branches fanning outward & upward
    for (let f = 0; f < 2; f++) {
      const fSide = f === 0 ? -1 : 1;
      const fStart = bPts[2].clone().lerp(bPts[3], f * 0.35);
      const fAz = az + fSide * (0.48 + h(6.3 + f) * 0.32);
      const fLen = 1.25 + h(7.1 + f) * 0.55;
      const fRise = 0.75 + h(8.3 + f) * 0.80;
      const fMid = fStart.clone().add(new Vector3(Math.cos(fAz) * fLen * 0.52, fRise * 0.58, Math.sin(fAz) * fLen * 0.52));
      const fTip = fStart.clone().add(new Vector3(Math.cos(fAz) * fLen, fRise, Math.sin(fAz) * fLen));
      woodParts.push(makeBarkTube([fStart, fMid, fTip], [bRad[2] * 0.72, bRad[3] * 0.60, 0.016], 4, 0, 0, seed + b * 23 + f, 0.5, 0.64));

      const fH = Math.max(0, Math.min(1, (fTip.y - 5.5) / 5.5));
      addFoliageLobe(fTip, 1.22 + h(9.1 + f) * 0.22, fH, b * 10 + 4 + f * 3, 6);
    }
  }

  // Lush rounded central crown dome uniting the top of the canopy from 4K aerial views
  addFoliageLobe(crotch.clone().add(new Vector3(0, 4.7, 0)), 1.48, 0.96, 99, 8);

  return {
    name: 'BroadleafCanopy',
    wood: mergeGeometries(woodParts, false)!,
    canopy: mergeGeometries(canopyParts, false)!,
    kind: 'broadleaf',
    topY: 11.8,
    crownR: 4.1,
    trunkR: 0.50,
  };
}

/**
 * Archetype 2: Wind-Pruned Compact Rim & Mid-Story Cypress (steps forest down naturally to basalt cliffs & banks).
 * Unscaled height: ~8.2 m, crown radius ~2.5 m.
 */
function buildSubCanopyCypress(seed = 73): TreeArchetype {
  const woodParts: BufferGeometry[] = [];
  const canopyParts: BufferGeometry[] = [];
  const H = 7.4;
  const treeCenter = new Vector3(0, 4.8, 0);

  const trunkPts: Vector3[] = [];
  const trunkR: number[] = [];
  for (let i = 0; i <= 6; i++) {
    const u = i / 6;
    const y = -0.75 + u * (H + 0.75);
    trunkPts.push(new Vector3(Math.sin(u * 2.1 + seed) * 0.18 * u, y, Math.cos(u * 1.8 - seed) * 0.13 * u));
    trunkR.push(0.30 * Math.pow(1 - u * 0.88, 1.1) + 0.018);
  }
  const trunkAt = (u: number) => {
    const f = Math.max(0, Math.min(1, u)) * 6;
    const i0 = Math.min(5, Math.floor(f));
    return trunkPts[i0].clone().lerp(trunkPts[i0 + 1], f - i0);
  };
  woodParts.push(makeBarkTube(trunkPts, trunkR, 10, 0.14, 0.46, seed, 0.25, 0.54));

  let sprayId = 0;
  for (let ti = 0; ti < 5; ti++) {
    const tv = ti / 4;
    const tierY = 2.4 + tv * 4.4;
    const tierU = (tierY + 0.75) / (H + 0.75);
    const nLimbs = 3;
    const reach = (1.85 - tv * 1.05) * (0.92 + 0.15 * Math.sin(tv * Math.PI));
    for (let li = 0; li < nLimbs; li++) {
      const h = (k: number) => h2(ti * 19 + li * 7 + seed, k);
      const az = (li / nLimbs) * Math.PI * 2 + ti * 1.45 + (h(1.1) - 0.5) * 0.48;
      const root = trunkAt(Math.min(0.95, Math.max(0.28, tierU)));
      const len = reach * (0.85 + h(2.3) * 0.30);
      const dx = Math.cos(az), dz = Math.sin(az);
      const mid = root.clone().add(new Vector3(dx * len * 0.52, 0.08 + tv * 0.16, dz * len * 0.52));
      const tip = root.clone().add(new Vector3(dx * len, -0.08 + tv * 0.30, dz * len));
      woodParts.push(makeBarkTube([root, mid, tip], [0.075 * (1 - tv * 0.5), 0.038, 0.013], 4, 0, 0, seed + li * 13, 0.4, 0.60));

      const lDir = tip.clone().sub(root).normalize();
      const perp = new Vector3(-lDir.z, 0, lDir.x).normalize();
      const domeCenter = mid.clone().add(new Vector3(0, -0.25, 0));
      for (const side of [-1, 0, 1]) {
        const sDir = lDir.clone()
          .addScaledVector(perp, side * (0.44 + h(4.1 + side) * 0.22))
          .add(new Vector3(0, side === 0 ? 0.18 : -0.10 + tv * 0.16, 0))
          .normalize();
        canopyParts.push(makeSpray({
          origin: side === 0 ? root.clone().lerp(mid, 0.7) : mid.clone().lerp(tip, 0.35),
          dir: sDir,
          roll: side * 0.34 + (h(5.3 + side) - 0.5) * 0.38,
          len: (1.02 + h(6.1 + side) * 0.30) * (1 - tv * 0.20),
          width: (0.90 + h(6.7 + side) * 0.22) * (1 - tv * 0.20),
          droop: 0.24,
          cup: 0.12,
          cell: (sprayId++) % 4,
          aoBase: 0.30 + tv * 0.26,
          aoTip: 0.86 + tv * 0.14,
          hGrad: Math.min(1, tv * 0.90 + 0.06),
          tone: h(7.7 + side),
          domeCenter,
          treeCenter,
          domeBlend: 0.76,
          detailed: side !== 0,
        }));
      }
    }
  }
  const tipP = trunkAt(1.0);
  const apexCenter = tipP.clone().add(new Vector3(0, -0.2, 0));
  for (let k = 0; k < 7; k++) {
    const h = (m: number) => h2(k * 37 + seed, m);
    const az = (k / 7) * Math.PI * 2 + 0.3;
    const elev = 0.40 + h(1.7) * 0.45;
    const dir = new Vector3(Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev)).normalize();
    canopyParts.push(makeSpray({
      origin: tipP.clone().add(new Vector3(0, -0.35 + h(2.1) * 0.28, 0)),
      dir,
      roll: (h(3.3) - 0.5) * 0.55,
      len: 0.88 + h(4.1) * 0.22,
      width: 0.76 + h(4.7) * 0.18,
      droop: 0.14,
      cup: 0.11,
      cell: (sprayId++) % 4,
      aoBase: 0.66,
      aoTip: 1.0,
      hGrad: 0.95,
      tone: h(5.9),
      domeCenter: apexCenter,
      treeCenter,
      domeBlend: 0.78,
      detailed: k % 2 === 0,
    }));
  }

  return {
    name: 'SubCanopyCypress',
    wood: mergeGeometries(woodParts, false)!,
    canopy: mergeGeometries(canopyParts, false)!,
    kind: 'conifer',
    topY: 8.2,
    crownR: 2.5,
    trunkR: 0.34,
  };
}

export function buildTreeArchetypes(): [TreeArchetype, TreeArchetype, TreeArchetype] {
  return [buildCypressSpire(11), buildBroadleafCanopy(37), buildSubCanopyCypress(73)];
}

/**
 * Rebuilds the Hero Bald-Cypress Crown (cypress.glb) using curved 3D feathery Metasequoia bough sprays
 * anchored directly along all 7 sculpted upper limbs & far overhanging bough forks (cleanly clear of coil zone!).
 */
export function buildHeroCypressCrownGeo(cypressPos: Vector3): BufferGeometry {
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
  const treeCenter = toW(0.2, 9.4, 0.0);
  const parts: BufferGeometry[] = [];
  let sid = 0;

  limbs.forEach((L, li) => {
    const isBoughEnd = li >= 5;
    const isApex = li === 4;
    const nNodes = isBoughEnd ? 5 : (isApex ? 7 : 7);
    const a = L[0], b = L[1], c = L[L.length - 1];
    const evalL = (t: number) => (L.length === 2
      ? a.clone().lerp(b, t)
      : a.clone().multiplyScalar((1 - t) ** 2).addScaledVector(b, 2 * (1 - t) * t).addScaledVector(c, t * t));

    for (let k = 0; k < nNodes; k++) {
      const u = k / (nNodes - 1);
      const t = (isBoughEnd ? 0.20 : (isApex ? 0.24 : 0.30)) + u * (isBoughEnd ? 0.80 : (isApex ? 0.76 : 0.70));
      const p = evalL(t);
      const pNext = evalL(Math.min(1, t + 0.05));
      const tang = pNext.sub(p).normalize();
      const domeCenter = p.clone().add(new Vector3(0, -0.45, 0));
      const hGrad = Math.max(0, Math.min(1, (p.y - (cypressPos.y + 4.2)) / 10.0));

      const spraysPerNode = isApex ? 11 : (isBoughEnd ? 8 : 9);
      for (let s = 0; s < spraysPerNode; s++) {
        const h = (m: number) => h2(li * 83 + k * 19 + s * 7, m);
        const az = (s / spraysPerNode) * Math.PI * 2 + k * 0.75 + (h(1.3) - 0.5) * 0.45;
        const elev = isApex ? (0.08 + h(2.1) * 0.62) : (-0.16 + h(2.1) * 0.48);
        const dir = new Vector3(
          Math.cos(az) * Math.cos(elev),
          Math.sin(elev),
          Math.sin(az) * Math.cos(elev),
        ).addScaledVector(tang, isApex ? 0.10 : 0.30).normalize();
        const rOff = 0.08 + h(3.3) * 0.34;
        const orig = p.clone().add(new Vector3(
          Math.cos(az) * rOff,
          (isBoughEnd ? 0.18 : 0.05) + (h(3.9) - 0.5) * 0.30,
          Math.sin(az) * rOff,
        ));
        const sc = isApex ? 1.24 : (isBoughEnd ? 0.96 : 1.14);
        parts.push(makeSpray({
          origin: orig,
          dir,
          roll: (h(4.7) - 0.5) * 0.88,
          len: (0.95 + h(5.3) * 0.52) * sc,
          width: (0.82 + h(6.1) * 0.38) * sc,
          droop: (0.30 + h(6.7) * 0.16) * sc,
          cup: 0.14,
          cell: (sid++) % 4,
          aoBase: 0.28 + hGrad * 0.30,
          aoTip: 0.88 + hGrad * 0.12,
          hGrad,
          tone: h(7.9),
          domeCenter,
          treeCenter,
          domeBlend: 0.74,
          detailed: s % 2 === 0,
        }));
      }
    }
  });

  return mergeGeometries(parts, false)!;
}
