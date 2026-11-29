/**
 * SERPENT LAB — Milestone 5 Hyper-Realism Juvenile Paleocene Dyrosaurid Crocodile (docs/art/frames/E1.jpg!)
 *
 * Upgrades over M4:
 *   - Ellipsoidal multi-section anatomical prey hull (shoulders/chest/abdomen/pelvis/neck/tail)
 *     so constricting Titanoboa coils hug the real croc silhouette with ZERO hollow tunnel gap!
 *   - Organic non-checkerboard crocodilian osteoderm shader + canopy gobo + glossy mud splatter
 *   - Real golden-chartreuse vertical-slit crocodilian eyes (crocEyeMaterial)
 *   - Physical impulse recoil (roll/yaw/skid offset) coupled to Titanoboa strike & constriction coils!
 */
import { Color, Group, Matrix4, Mesh, MeshStandardMaterial, Object3D, type Texture, Vector3, type IUniform } from 'three';
import { BODY_LEN, CrocBody, type CrocMode, type CrocWorld, heightAt, S_HIP, S_ROOT, S_SHOULDER, widthAt } from './croc_body';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NOISE_GLSL } from '../world/sky';
import { CANOPY_GOBO_GLSL, loadDataMap, WORLD } from '../world/materials';
import { crocEyeMaterial } from './serpent_mat';

export interface PreyCapsule {
  a: Vector3;
  b: Vector3;
  r: number;
}

const CROC_UNIFORMS = {
  uSqueeze: { value: 0.35 } as IUniform<number>,
};

/**
 * Hide shader for the procedural skinned body. Body: baked atlas croc_hide.png (u = spine metres / BODY_LEN,
 * v = around, 0 dorsal); crest / limbs / feet: tileable croc_limb.png with uv in 0.24 m tiles. Both maps:
 * R height (+-4 mm) G tone B cavity A pigment. colour.r AO, .g ventral, .b part (0 body, .25 crest, .5 limb,
 * .75 foot / digit, 1 claw).
 */
export function crocSkinMaterial(hide: Texture, limb: Texture): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.0, vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, CROC_UNIFORMS, { tHide: { value: hide }, tLimb: { value: limb } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm; varying vec2 vCUV; varying vec4 vVCol;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        { vec4 wp = modelMatrix * vec4(transformed, 1.0);
          vWPos = wp.xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal); vCUV = uv; vVCol = color; }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWaterY, uSunAmt, uSqueeze, uTime;
        uniform vec3 uSunDir;
        uniform sampler2D tHide, tLimb;
        varying vec3 vWPos; varying vec3 vWNrm; varying vec2 vCUV; varying vec4 vVCol;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif
        ${CANOPY_GOBO_GLSL}
        ${CROC_HIDE_GLSL}
        vec3 sw_cn = vec3(0.0);
        float sw_gobo = 1.0;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec3 p = vWPos, n = normalize(vWNrm);
        float ao = mix(0.40, 1.0, clamp(vVCol.r, 0.0, 1.0));
        float vent = clamp(vVCol.g, 0.0, 1.0);
        float part = vVCol.b;
        float isBody = 1.0 - step(0.12, part);
        const float HR = 0.008;
        // body atlas
        const vec2 TB = vec2(1.0 / 2048.0, 1.0 / 1024.0);
        vec4 hb = texture2D(tHide, vCUV);
        float bU = (texture2D(tHide, vCUV + vec2(TB.x, 0.0)).r - texture2D(tHide, vCUV - vec2(TB.x, 0.0)).r) * HR / (2.0 * TB.x);
        float bV = (texture2D(tHide, vCUV + vec2(0.0, TB.y)).r - texture2D(tHide, vCUV - vec2(0.0, TB.y)).r) * HR / (2.0 * TB.y);
        // limb tile
        const float TL = 1.0 / 512.0;
        vec4 hl = texture2D(tLimb, vCUV);
        float lU = (texture2D(tLimb, vCUV + vec2(TL, 0.0)).r - texture2D(tLimb, vCUV - vec2(TL, 0.0)).r) * HR / (2.0 * TL);
        float lV = (texture2D(tLimb, vCUV + vec2(0.0, TL)).r - texture2D(tLimb, vCUV - vec2(0.0, TL)).r) * HR / (2.0 * TL);
        vec4 hm = mix(hl, hb, isBody);
        float dHdu = mix(lU, bU, isBody), dHdv = mix(lV, bV, isBody);
        float tone = hm.g, cav = hm.b, pig = hm.a;

        float ar = vCUV.y;
        float aD = min(fract(ar), 1.0 - fract(ar));        // body: 0 dorsal midline .. 0.5 belly
        float sM = vCUV.x * 3.9;
        float mott = sw_fbm(vec2(sM * 2.2, ar * 9.0));
        vec3 dorsal = mix(CG_DORSAL, CG_DORSAL_TAN, smoothstep(0.3, 0.85, tone * 0.55 + mott * 0.6) * 0.8);
        vec3 flank = mix(CG_FLANK, CG_FLANK_LIGHT, tone * 0.7);
        vec3 col;
        if (part < 0.12) {
          col = mix(dorsal, flank, smoothstep(0.10, 0.24, aD));
          col = mix(col, CG_BELLY * (0.9 + 0.2 * tone), vent);
        } else if (part < 0.37) {
          col = mix(CG_DORSAL * 0.8, CG_DORSAL_TAN, tone * 0.5);       // crest scutes
        } else if (part < 0.87) {
          col = mix(mix(dorsal, flank, 0.45), CG_BELLY * 0.75, vent);  // limbs, feet, webs
        } else {
          col = vec3(0.030, 0.026, 0.020) * (0.8 + 0.4 * tone);        // claws
        }
        col *= mix(1.0, 0.34, pig * (1.0 - vent * 0.8));
        col *= (1.0 - cav * 0.48) * ao;

        // wet mud: lower flanks, feet, belly; drier up the back
        float low = smoothstep(0.5, 0.08, p.y - uWaterY);
        float mudMask = low * smoothstep(0.32, 0.7, sw_fbm(p.xz * 4.5 + p.y * 6.0));
        // feet: patchy drying mud (lighter, browner), never a solid coat that hides the toes and claws
        float footMud = step(0.6, part) * step(part, 0.87) * 0.32 * smoothstep(0.35, 0.7, sw_fbm(p.xz * 9.0 + p.y * 14.0));
        col = mix(col, CG_MUD, mudMask * 0.72);
        col = mix(col, CG_MUD * 2.6 + vec3(0.02, 0.014, 0.006), footMud);
        mudMask = max(mudMask, footMud * 0.6);
        sw_cn = cg_bump(n, p, vCUV, dHdu, dHdv);

        float wet = clamp(0.40 + mudMask * 0.45 + (1.0 - smoothstep(0.0, 0.4, p.y - uWaterY)) * 0.45, 0.22, 0.96);
        col *= mix(1.0, 0.74, wet);
        diffuseColor.rgb = max(col, vec3(0.01));
        roughnessFactor = clamp(mix(0.62 + (tone - 0.5) * 0.14, 0.17, wet) + cav * 0.22, 0.1, 0.92);
        if (part > 0.87) roughnessFactor = 0.32;
        sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_cn, sw_cn) > 0.1) { normal = normalize((viewMatrix * vec4(sw_cn, 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= sw_gobo; reflectedLight.directSpecular *= sw_gobo;`);
  };
  m.customProgramCacheKey = () => 'sl-croc-skin-v4';
  return m;
}

/**
 * Shared crocodile hide palette + height-map bump (surface-gradient, works for any UV scale: the maps hold height
 * in metres, the chain rule through dFdx(uv) converts texel slopes into world-space slopes).
 */
export const CROC_HIDE_GLSL = /* glsl */ `
vec3 cg_bump(vec3 N, vec3 wp, vec2 uv, float dHdu, float dHdv) {
  vec3 dpx = dFdx(wp), dpy = dFdy(wp);
  vec2 dux = dFdx(uv), duy = dFdy(uv);
  float dHx = dHdu * dux.x + dHdv * dux.y;
  float dHy = dHdu * duy.x + dHdv * duy.y;
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dHx * r1 + dHy * r2);
  return normalize(abs(det) * N - grad);
}
// E1 palette: dark olive-charcoal back with tan crossbands, grey-tan flanks, cream belly
const vec3 CG_DORSAL = vec3(0.046, 0.048, 0.033);
const vec3 CG_DORSAL_TAN = vec3(0.128, 0.117, 0.074);
const vec3 CG_FLANK = vec3(0.163, 0.150, 0.098);
const vec3 CG_FLANK_LIGHT = vec3(0.232, 0.210, 0.140);
const vec3 CG_BELLY = vec3(0.340, 0.312, 0.228);
const vec3 CG_MUD = vec3(0.034, 0.026, 0.017);
`;

/**
 * Sculpted head (croc_head.glb): baked 2048x1024 map, R height (+-4 mm) G tone B cavity A sensory pits / blotches;
 * COLOR_0 R AO, G mouth mucosa, B ventral (throat). Region from the head-space normal (dorsal / side / under).
 */
export function crocHeadMaterial(map: Texture): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.0, vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, CROC_UNIFORMS, { tCrocHead: { value: map } });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm; varying vec2 vCUV; varying vec4 vVCol; varying vec3 vONrm;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        { vec4 wp = modelMatrix * vec4(transformed, 1.0);
          vWPos = wp.xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal); vCUV = uv; vVCol = color; vONrm = objectNormal; }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWaterY, uSunAmt, uSqueeze, uTime;
        uniform vec3 uSunDir;
        uniform sampler2D tCrocHead;
        varying vec3 vWPos; varying vec3 vWNrm; varying vec2 vCUV; varying vec4 vVCol; varying vec3 vONrm;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif
        ${CANOPY_GOBO_GLSL}
        ${CROC_HIDE_GLSL}
        vec3 sw_cn = vec3(0.0);
        float sw_gobo = 1.0;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec3 p = vWPos, n = normalize(vWNrm);
        vec4 hm = texture2D(tCrocHead, vCUV);
        const vec2 TX = vec2(1.0 / 2048.0, 1.0 / 1024.0);
        const float HR = 0.008;
        float dHdu = (texture2D(tCrocHead, vCUV + vec2(TX.x, 0.0)).r - texture2D(tCrocHead, vCUV - vec2(TX.x, 0.0)).r) * HR / (2.0 * TX.x);
        float dHdv = (texture2D(tCrocHead, vCUV + vec2(0.0, TX.y)).r - texture2D(tCrocHead, vCUV - vec2(0.0, TX.y)).r) * HR / (2.0 * TX.y);
        float ao = mix(0.30, 1.0, clamp(vVCol.r, 0.0, 1.0));
        float muc = clamp(vVCol.g, 0.0, 1.0);
        float ventral = clamp(vVCol.b, 0.0, 1.0);
        vec3 on = normalize(vONrm);
        float dors = smoothstep(0.35, 0.8, on.y) * (1.0 - ventral);
        float tone = hm.g, cav = hm.b, spot = hm.a;
        float mott = sw_fbm(vCUV * vec2(40.0, 18.0));
        vec3 dorsal = mix(CG_DORSAL, CG_DORSAL_TAN, smoothstep(0.35, 0.8, tone * 0.6 + mott * 0.6) * 0.75);
        vec3 side = mix(CG_FLANK, CG_FLANK_LIGHT, tone * 0.8);
        side = mix(side, CG_DORSAL * 0.9, smoothstep(0.45, 0.75, spot) * 0.8);   // dark blotches + sensory pits
        vec3 col = mix(side, dorsal, dors);
        col = mix(col, CG_BELLY * (0.9 + 0.2 * tone), ventral);
        col = mix(col, vec3(0.40, 0.29, 0.22) * (0.85 + 0.25 * tone), muc);     // pale wet mouth lining
        col *= (1.0 - cav * 0.5 * (1.0 - muc)) * ao;
        float mudMask = smoothstep(0.45, 0.10, p.y - uWaterY) * smoothstep(0.35, 0.75, sw_fbm(p.xz * 6.0 + p.y * 8.0)) * (1.0 - muc);
        col = mix(col, CG_MUD, mudMask * 0.6);
        sw_cn = cg_bump(n, p, vCUV, dHdu, dHdv);
        float wet = clamp(0.40 + mudMask * 0.4 + (1.0 - smoothstep(0.0, 0.35, p.y - uWaterY)) * 0.45, 0.2, 0.95);
        col *= mix(1.0, 0.74, wet);
        diffuseColor.rgb = max(col, vec3(0.01));
        roughnessFactor = clamp(mix(0.60 + (tone - 0.5) * 0.12, 0.18, wet) + cav * 0.2, 0.1, 0.92);
        roughnessFactor = mix(roughnessFactor, 0.16, muc);
        sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_cn, sw_cn) > 0.1) { normal = normalize((viewMatrix * vec4(sw_cn, 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= sw_gobo; reflectedLight.directSpecular *= sw_gobo;`);
  };
  m.customProgramCacheKey = () => 'sl-croc-head-v1';
  return m;
}

export class DyrosauridPrey {
  /**
   * Torso frame (S_ROOT on the spine) for consumers that work in croc-local space (constriction coils).
   * The skinned body itself is generated in world space under `skinHolder`, which counter-transforms root.
   */
  readonly root = new Group();
  private readonly skinHolder = new Group();
  body: CrocBody | null = null;
  headHolder: Object3D | null = null;
  private jaw: Mesh | null = null;

  time = 0;
  struggleTimer = 0;
  nextStruggleT = 2.6;
  struggleIntensity = 0;
  squeezeLevel = 0.42;
  /** when false the owner drives mode/goal itself (hunt); update() only runs struggle logic if constricted */
  constricted = true;

  readonly homePos = new Vector3();
  readonly homeYaw: number;

  readonly torsoCenter = new Vector3();
  readonly torsoAxis = new Vector3(1, 0, 0);
  /**
   * Hull for coil collisions. 0 thorax, 1 shoulder/neck, 2 pelvis, 3 head/snout, 4 tail (semantics kept for the
   * serpent code); 5.. are lateral twins that widen the torso to its true flat-ellipse cross-section.
   */
  readonly capsules: PreyCapsule[] = Array.from({ length: 11 }, () => ({ a: new Vector3(), b: new Vector3(), r: 0.2 }));
  /** upper + lower capsule per leg from the live IK chain (FL, FR, BL, BR) */
  readonly limbCapsules: PreyCapsule[] = Array.from({ length: 8 }, () => ({ a: new Vector3(), b: new Vector3(), r: 0.06 }));

  constructor(pos: Vector3, yawRad: number) {
    this.homePos.copy(pos);
    this.homeYaw = yawRad;
    this.root.position.copy(pos);
    this.root.rotation.y = yawRad;
    this.root.visible = false;
    this.skinHolder.matrixAutoUpdate = false;
    this.root.add(this.skinHolder);
  }

  async load(world: CrocWorld) {
    const loader = new GLTFLoader();
    const [gltf, headMap, hideMap, limbMap] = await Promise.all([
      loader.loadAsync(new URL('models/croc_head.glb', document.baseURI).href),
      loadDataMap('croc_head.png'),
      loadDataMap('croc_hide.png'),
      loadDataMap('croc_limb.png'),
    ]);
    const headMat = crocHeadMaterial(headMap);
    const teethMat = new MeshStandardMaterial({ color: new Color(0.74, 0.68, 0.52), roughness: 0.3, metalness: 0.0 });
    const eyeMat = crocEyeMaterial();
    this.body = new CrocBody(crocSkinMaterial(hideMap, limbMap), world);
    this.skinHolder.add(this.body.group);

    gltf.scene.updateMatrixWorld(true);
    let skull: Object3D | null = null;
    gltf.scene.traverse((o) => {
      if (o.name === 'CrocSkull') skull = o;
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.name === 'CrocSkull' || o.name === 'CrocLowerJaw') o.material = headMat;
      if (o.name === 'CrocLowerJaw') this.jaw = o;
      else if (o.name.includes('Teeth')) o.material = teethMat;
      else if (o.name.includes('Eye')) o.material = eyeMat;
    });
    // Sculpted skull hangs off the occiput (head-local origin = occiput, +Z forward)
    if (skull) {
      const sk = skull as Object3D;
      sk.removeFromParent();
      sk.position.set(0, 0.0, -0.02);
      sk.rotation.set(0, 0, 0);
      const holder = new Group();
      holder.scale.setScalar(HEAD_SCALE);
      holder.add(sk);
      this.body.headAnchor.add(holder);
      this.headHolder = holder;
      holder.updateMatrixWorld(true);
      this.body.setHeadProbes(sk, this.jaw);
    }
    this.reset();
  }

  triggerStruggle() {
    this.struggleTimer = 1.85;
  }

  /** Physical recoil impulse (strike impact / coil cinch): sideways shove + yaw/roll kick. */
  applyRecoil(dx: number, dz: number, dYaw: number, dRoll: number) {
    if (!this.body) return;
    const b = this.body;
    // shove sideways relative to the body, small slide in the world
    // impulses feed velocities (smooth), not instant offsets: instant shoves pushed the croc through its coils
    b.recoilVel += (dx + dz * 0.5) * 6;
    b.rollVel += dRoll * 6;
    b.headYaw = Math.max(-0.42, Math.min(0.42, b.headYaw + dYaw));
  }

  /** Rest at home with belly on the mud (prey_constriction start). */
  reset() {
    this.time = 0;
    this.struggleTimer = 0.65;
    this.nextStruggleT = 3.8;
    this.struggleIntensity = 0;
    this.squeezeLevel = 0.45;
    this.constricted = true;
    if (this.body) {
      const fwd = new Vector3(Math.sin(this.homeYaw), 0, Math.cos(this.homeYaw));
      this.body.mode = 'struggle';
      this.body.coilLift = 0.3;
      this.body.goal = null;
      this.body.place(this.homePos.clone().addScaledVector(fwd, S_ROOT), this.homeYaw);
      this.body.update(0);
    }
    this.syncCapsules();
  }

  /** Lay the croc straight at `pos` (torso centre) facing `yaw`, not constricted. */
  place(pos: Vector3, yaw: number, mode: CrocMode = 'rest') {
    this.constricted = false;
    this.struggleIntensity = 0;
    this.squeezeLevel = 0;
    if (!this.body) return;
    const fwd = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    this.body.mode = mode;
    this.body.coilLift = 0;
    this.body.struggle = 0;
    this.body.squeeze = 0;
    this.body.place(pos.clone().addScaledVector(fwd, S_ROOT), yaw);
    this.body.update(0);
    this.syncCapsules();
  }

  /** Legacy kinematic pose (old hunt): drives the body toward pos/yaw instead of teleporting a rigid model. */
  setPose(pos: Vector3, yaw: number, _swimWave = 0, jawOpen = 0.06) {
    if (!this.body) return;
    if (this.constricted || this.body.ringP[0].distanceTo(pos) > 6) this.place(pos, yaw, 'walk');
    const fwd = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    this.body.mode = 'walk';
    this.body.goal = pos.clone().addScaledVector(fwd, S_ROOT + 0.4);
    this.body.jawOpen = jawOpen;
  }

  syncCapsules() {
    const b = this.body;
    if (!b) return;
    const P = new Vector3(), F = new Vector3(), U = new Vector3(), L = new Vector3();
    b.frameAt(S_ROOT, P, F, U, L);
    this.torsoCenter.copy(P);
    this.torsoAxis.copy(F);
    // root = torso frame (croc-local space for the constriction curve): +Z fwd, +Y up, +X left
    _m.makeBasis(L, U, F).setPosition(P);
    this.root.matrix.copy(_m);
    this.root.matrix.decompose(this.root.position, this.root.quaternion, this.root.scale);
    this.root.updateMatrixWorld(true);
    this.skinHolder.matrix.copy(this.root.matrixWorld).invert();
    this.skinHolder.matrixWorldNeedsUpdate = true;

    const seg = (c: PreyCapsule, s0: number, s1: number, lat: number) => {
      const sm = (s0 + s1) * 0.5;
      const w = widthAt(sm), h = heightAt(sm);
      const off = lat * Math.max(0, w - h);
      b.frameAt(s0, c.a, F, U, L); c.a.addScaledVector(L, off);
      b.frameAt(s1, c.b, F, U, L); c.b.addScaledVector(L, off);
      c.r = h * (1 - this.squeezeLevel * 0.05);
    };
    const C = this.capsules;
    seg(C[0], 1.25, S_SHOULDER, 0);
    seg(C[1], S_SHOULDER, 0.0, 0);
    seg(C[2], S_HIP + 0.1, 1.25, 0);
    seg(C[4], S_HIP + 0.1, BODY_LEN - 0.15, 0);
    seg(C[5], 1.25, S_SHOULDER, 1); seg(C[6], 1.25, S_SHOULDER, -1);
    seg(C[7], S_SHOULDER, 0.05, 1); seg(C[8], S_SHOULDER, 0.05, -1);
    seg(C[9], S_HIP + 0.1, 1.25, 1); seg(C[10], S_HIP + 0.1, 1.25, -1);
    C[4].r = 0.16;
    // head / snout from the head anchor
    const ha = b.headAnchor;
    ha.updateMatrixWorld(true);
    C[3].a.set(0, -0.01, 0.06 * HEAD_SCALE).applyMatrix4(ha.matrixWorld);
    C[3].b.set(0, -0.01, 0.58 * HEAD_SCALE).applyMatrix4(ha.matrixWorld);
    C[3].r = 0.1 * HEAD_SCALE;
    for (let i = 0; i < 4; i++) {
      const leg = b.legs[i];
      const up = this.limbCapsules[i * 2], lo = this.limbCapsules[i * 2 + 1];
      up.a.copy(leg.socket); up.b.copy(leg.elbow); up.r = i < 2 ? 0.085 : 0.11;
      lo.a.copy(leg.elbow); lo.b.copy(leg.wrist); lo.r = i < 2 ? 0.058 : 0.072;
    }
  }

  /** Step struggle bursts, rib squeeze, thrash and the body. */
  update(dt: number) {
    this.time += dt;
    const b = this.body;
    if (this.constricted) {
      if (this.struggleTimer <= 0 && this.time >= this.nextStruggleT) {
        this.struggleTimer = 1.75;
        this.nextStruggleT = this.time + 4.8;
      }
      if (this.struggleTimer > 0) {
        this.struggleTimer = Math.max(0, this.struggleTimer - dt);
        const env = Math.sin(Math.min(1, this.struggleTimer / 1.75) * Math.PI);
        this.struggleIntensity = this.struggleIntensity * 0.85 + env * 0.15;
      } else {
        this.struggleIntensity *= Math.max(0, 1 - dt * 2.2);
      }
      const targetSqueeze = 0.44 + this.struggleIntensity * 0.54 + Math.sin(this.time * 1.4) * 0.06;
      this.squeezeLevel += (targetSqueeze - this.squeezeLevel) * Math.min(1, dt * 3.8);
      CROC_UNIFORMS.uSqueeze.value = this.squeezeLevel;
      if (b) {
        const st = this.struggleIntensity;
        const t = this.time;
        b.mode = 'struggle';
        b.struggle = st;
        b.squeeze = this.squeezeLevel;
        b.headYaw += ((Math.sin(t * 7.5) * 0.32 * st + Math.sin(t * 0.9) * 0.05) - b.headYaw) * Math.min(1, dt * 6);
        b.headPitch += ((0.04 + Math.abs(Math.sin(t * 5.2)) * 0.16 * st) - b.headPitch) * Math.min(1, dt * 6);
        // thrash stays within a croc's neck range (stacked recoil + thrash + roll pointed the snout at the sky)
        b.headYaw = Math.max(-0.42, Math.min(0.42, b.headYaw));
        b.headPitch = Math.max(-0.1, Math.min(0.24, b.headPitch));
        b.jawOpen = 0.08 + st * (0.3 + 0.2 * Math.sin(t * 8.5));
      }
    }
    if (b) {
      b.update(dt);
      if (this.jaw) this.jaw.rotation.x = b.jawOpen;
    }
    this.syncCapsules();
  }
}

const _m = new Matrix4();
/** sculpted skull (0.685 m) scaled to the ~4.6 m animal of the E1 board */
const HEAD_SCALE = 1.12;
