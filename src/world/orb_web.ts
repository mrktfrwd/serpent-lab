/**
 * SERPENT LAB — dew-beaded orb webs strung between the bank horsetails (walk-scale detail).
 *
 * Integrated from ARACHNID LAB (`src/sim/silk.ts`): the pixel-constant screen-space silk ribbon with Kajiya-Kay
 * sun glints and the ball-lens dewdrop shader, here on static orb-web geometry (orb weavers long predate the
 * Paleocene). Each web: anchor / frame threads to the stems, 24-32 radii, a capture spiral, hub; dew beads strung
 * along the spiral (0.5-1.5 mm, a few large). A slow breeze bows the whole sheet out of its plane.
 */
import {
  BufferAttribute, BufferGeometry, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, NormalBlending,
  Quaternion, ShaderMaterial, SphereGeometry, Vector2, Vector3,
} from 'three';
import { SKY } from './sky';
import { WORLD } from './materials';

const SWAY_GLSL = /* glsl */ `
  uniform float uTime;
  // breeze: the sheet bows along its normal, most at the hub, zero at the anchors (aW = 0..1 weight)
  vec3 webSway(vec3 p, vec3 n, float w, float seed) {
    float g = sin(uTime * 0.9 + seed) * 0.6 + sin(uTime * 2.3 + seed * 1.7) * 0.25;
    return p + n * g * 0.012 * w;
  }`;

function ribbonMaterial(widthPx: number, opacity: number, res: Vector2) {
  return new ShaderMaterial({
    uniforms: { uSunDir: SKY.uSunDir, uSunAmt: WORLD.uSunAmt, uRes: { value: res }, uWidth: { value: widthPx }, uOpacity: { value: opacity }, uTime: WORLD.uTime },
    transparent: true, depthWrite: false, blending: NormalBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aTan; attribute float aSide; attribute vec3 aNrm; attribute vec2 aWS;
      uniform vec2 uRes; uniform float uWidth;
      varying vec3 vWPos; varying vec3 vTan; varying float vSide;
      ${SWAY_GLSL}
      void main() {
        vec3 p = webSway(position, aNrm, aWS.x, aWS.y);
        vec4 c = projectionMatrix * viewMatrix * vec4(p, 1.0);
        vec4 c2 = projectionMatrix * viewMatrix * vec4(p + aTan * 0.02, 1.0);
        vec2 sdir = (c2.xy / c2.w - c.xy / c.w) * uRes;
        sdir = length(sdir) > 1e-5 ? normalize(sdir) : vec2(1.0, 0.0);
        c.xy += vec2(-sdir.y, sdir.x) * aSide * uWidth / uRes * c.w;
        vWPos = p; vTan = aTan; vSide = aSide;
        gl_Position = c;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir; uniform float uSunAmt, uOpacity;
      varying vec3 vWPos; varying vec3 vTan; varying float vSide;
      void main() {
        vec3 T = normalize(vTan), V = normalize(cameraPosition - vWPos), L = normalize(uSunDir), H = normalize(L + V);
        float TH = dot(T, H), sinTH = sqrt(max(0.0, 1.0 - TH * TH));
        float glint = pow(sinTH, 160.0) * 7.0 + pow(sinTH, 24.0) * 0.6;
        float TL = dot(T, L);
        float diff = 0.30 + 0.45 * sqrt(max(0.0, 1.0 - TL * TL));
        float prof = 1.0 - vSide * vSide;
        // silk is nearly invisible against the forest except where it catches the light, and fades with distance
        float fadeD = 1.0 - smoothstep(4.0, 11.0, length(cameraPosition - vWPos));
        vec3 col = vec3(0.80, 0.80, 0.74) * diff * 0.5 + vec3(1.0, 0.86, 0.58) * glint * uSunAmt;
        float a = prof * clamp(uOpacity * (0.35 + 0.65 * min(glint, 1.0)), 0.0, 1.0) * fadeD;
        if (a < 0.02) discard;
        gl_FragColor = vec4(col, a);
      }`,
  });
}

function dewMaterial() {
  return new ShaderMaterial({
    uniforms: { uSunDir: SKY.uSunDir, uSunAmt: WORLD.uSunAmt, uTime: WORLD.uTime },
    transparent: true, depthWrite: true,
    vertexShader: /* glsl */ `
      attribute vec3 aNrm; attribute vec2 aWS;
      varying vec3 vWPos; varying vec3 vWNrm;
      ${SWAY_GLSL}
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec4 c0 = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        wp.xyz += webSway(c0.xyz, aNrm, aWS.x, aWS.y) - c0.xyz;
        vWPos = wp.xyz;
        vWNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir; uniform float uSunAmt;
      varying vec3 vWPos; varying vec3 vWNrm;
      void main() {
        vec3 N = normalize(vWNrm), V = normalize(cameraPosition - vWPos), L = normalize(uSunDir);
        float ndv = clamp(dot(N, V), 0.0, 1.0), fres = pow(1.0 - ndv, 3.0);
        // ball lens: the forest seen inverted through the drop, a pin-sharp glint, a focused caustic on the far side
        vec3 R = refract(-V, N, 0.75);
        vec3 inv = mix(vec3(0.05, 0.06, 0.025), vec3(0.30, 0.26, 0.12), clamp(-R.y * 0.5 + 0.5, 0.0, 1.0));
        vec3 H = normalize(L + V);
        float glint = pow(max(dot(N, H), 0.0), 600.0) * 14.0;
        float caustic = pow(max(dot(-N, L), 0.0), 18.0) * pow(ndv, 0.5) * 3.5;
        vec3 col = inv * (1.0 - fres) + vec3(0.55, 0.62, 0.55) * fres * 0.6 + vec3(1.0, 0.93, 0.74) * (glint + caustic) * uSunAmt;
        // under an overcast canopy each drop mirrors the bright sky gap above: a soft highlight cap that makes the
        // beaded spiral read as a lit disc in the gloom
        col += vec3(0.62, 0.66, 0.60) * pow(max(N.y, 0.0), 3.0) * 0.55;
        float fadeD = 1.0 - smoothstep(5.0, 14.0, length(cameraPosition - vWPos));
        gl_FragColor = vec4(col, clamp(0.55 + fres * 0.4 + glint, 0.0, 1.0) * fadeD);
      }`,
  });
}

export interface WebSpec { c: Vector3; n: Vector3; r: number; anchors: Vector3[] }

/** a deterministic 0..1 hash */
const h1 = (x: number) => { const s = Math.sin(x * 127.1) * 43758.5453; return s - Math.floor(s); };

export class OrbWebs {
  readonly group = new Group();
  readonly res = new Vector2(1920, 1080);
  readonly centres: number[][] = [];
  private segs: number[] = [];   // pairs of points: [ax,ay,az,bx,by,bz, ...] + per-pair (normal, weight a, weight b, seed)
  private meta: number[] = [];

  constructor(specs: WebSpec[]) {
    this.group.name = 'OrbWebs';
    const beads: { p: Vector3; r: number; n: Vector3; w: number; seed: number }[] = [];
    specs.forEach((sp, wi) => {
      this.centres.push([+sp.c.x.toFixed(2), +sp.c.y.toFixed(2), +sp.c.z.toFixed(2), +Math.atan2(sp.n.x, sp.n.z).toFixed(2)]);
      const seed = wi * 3.7 + 1.3;
      // in-plane basis
      const n = sp.n.clone().normalize();
      const u = new Vector3(0, 1, 0).addScaledVector(n, -n.y).normalize();
      const v = new Vector3().crossVectors(n, u);
      const at = (ang: number, rr: number) => sp.c.clone().addScaledVector(u, Math.cos(ang) * rr).addScaledVector(v, Math.sin(ang) * rr);
      const nR = 24 + Math.floor(h1(seed) * 9);
      const rim = (a: number) => sp.r * (0.82 + 0.18 * Math.sin(a * 3 + seed) + 0.06 * Math.sin(a * 7 + seed * 2));
      const add = (a: Vector3, b: Vector3, wa: number, wb: number) => { this.segs.push(a.x, a.y, a.z, b.x, b.y, b.z); this.meta.push(n.x, n.y, n.z, wa, wb, seed); };
      // anchors / frame: from the rim to the stems
      for (const an of sp.anchors) {
        const ang = Math.atan2(an.clone().sub(sp.c).dot(v), an.clone().sub(sp.c).dot(u));
        add(at(ang, rim(ang)), an, 0.15, 0);
      }
      // radii
      for (let k = 0; k < nR; k++) {
        const a = (k / nR) * Math.PI * 2 + (h1(seed + k) - 0.5) * 0.08;
        add(at(a, 0.012), at(a, rim(a)), 1, 0.15);
      }
      // capture spiral (the hub is clear, the spiral denser toward the outside, as orb weavers build it)
      const turns = 26 + Math.floor(h1(seed * 2) * 10);
      const steps = turns * nR;
      let prev = at(0, sp.r * 0.12);
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const a = (k / nR) * Math.PI * 2;
        const rr = (0.12 + 0.86 * Math.pow(t, 0.92)) * rim(a);
        const p = at(a, rr);
        const w = 1 - 0.85 * (rr / sp.r);
        add(prev, p, w, w);
        // dew strung along the sticky spiral: beads every ~1-2 cm, a few large
        if (h1(seed * 13 + k * 0.37) < 0.85) {
          const big = h1(k * 1.7 + seed) > 0.95;
          beads.push({ p: p.clone(), r: (0.0008 + h1(k * 0.91 + seed) * 0.0010) * (big ? 1.9 : 1), n, w, seed });
        }
        prev = p;
      }
    });
    this.buildRibbons();
    // dew
    const dg = new SphereGeometry(1, 12, 8);
    const mesh = new InstancedMesh(dg, dewMaterial(), beads.length);
    const nrm = new Float32Array(beads.length * 3), ws = new Float32Array(beads.length * 2);
    const m = new Matrix4(), q = new Quaternion(), sc = new Vector3();
    beads.forEach((b, i) => {
      sc.set(b.r, b.r * 1.15, b.r);   // a little elongated by gravity
      mesh.setMatrixAt(i, m.compose(b.p, q, sc));
      nrm.set([b.n.x, b.n.y, b.n.z], i * 3); ws.set([b.w, b.seed], i * 2);
    });
    dg.setAttribute('aNrm', new InstancedBufferAttribute(nrm, 3));   // per-instance: web normal, sway weight / seed
    dg.setAttribute('aWS', new InstancedBufferAttribute(ws, 2));
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    this.group.add(mesh);
  }

  private buildRibbons() {
    const nSeg = this.segs.length / 6;
    const pos = new Float32Array(nSeg * 4 * 3), tan = new Float32Array(nSeg * 4 * 3), side = new Float32Array(nSeg * 4);
    const nrm = new Float32Array(nSeg * 4 * 3), ws = new Float32Array(nSeg * 4 * 2);
    const idx: number[] = [];
    for (let i = 0; i < nSeg; i++) {
      const s = this.segs, o = i * 6, mo = i * 6;
      const ax = s[o], ay = s[o + 1], az = s[o + 2], bx = s[o + 3], by = s[o + 4], bz = s[o + 5];
      const tx = bx - ax, ty = by - ay, tz = bz - az, tl = Math.hypot(tx, ty, tz) || 1;
      const P = [[ax, ay, az, -1, this.meta[mo + 3]], [ax, ay, az, 1, this.meta[mo + 3]], [bx, by, bz, -1, this.meta[mo + 4]], [bx, by, bz, 1, this.meta[mo + 4]]];
      P.forEach((q, k) => {
        const vi = i * 4 + k;
        pos.set([q[0], q[1], q[2]], vi * 3); tan.set([tx / tl, ty / tl, tz / tl], vi * 3); side[vi] = q[3];
        nrm.set([this.meta[mo], this.meta[mo + 1], this.meta[mo + 2]], vi * 3); ws.set([q[4], this.meta[mo + 5]], vi * 2);
      });
      const b0 = i * 4; idx.push(b0, b0 + 1, b0 + 2, b0 + 1, b0 + 3, b0 + 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('aTan', new BufferAttribute(tan, 3));
    g.setAttribute('aSide', new BufferAttribute(side, 1));
    g.setAttribute('aNrm', new BufferAttribute(nrm, 3));
    g.setAttribute('aWS', new BufferAttribute(ws, 2));
    g.setIndex(idx);
    const mesh = new Mesh(g, ribbonMaterial(1.2, 0.7, this.res));
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.group.add(mesh);
  }

  setResolution(w: number, h: number) { this.res.set(w, h); }
}

