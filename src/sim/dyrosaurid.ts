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
import { Color, Group, Mesh, MeshStandardMaterial, Vector3, type IUniform } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NOISE_GLSL } from '../world/sky';
import { CANOPY_GOBO_GLSL, WORLD } from '../world/materials';
import { crocEyeMaterial } from './serpent_mat';

export interface PreyCapsule {
  a: Vector3;
  b: Vector3;
  r: number;
}

const CROC_UNIFORMS = {
  uSqueeze: { value: 0.35 } as IUniform<number>,
};

function dyrosauridMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.44, metalness: 0.0, vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, CROC_UNIFORMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm; varying vec2 vCUV; varying vec4 vVCol;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        { vec4 wp = modelMatrix * vec4(transformed, 1.0);
          vWPos = wp.xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal); vCUV = uv;
          #ifdef USE_COLOR_ALPHA
          vVCol = color;
          #elif defined(USE_COLOR)
          vVCol = vec4(color, 0.0);
          #else
          vVCol = vec4(1.0, 0.0, 0.5, 1.0);
          #endif
        }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uWaterY, uSunAmt, uSqueeze, uTime;
        uniform vec3 uSunDir;
        varying vec3 vWPos; varying vec3 vWNrm; varying vec2 vCUV; varying vec4 vVCol;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif
        ${CANOPY_GOBO_GLSL}
        vec3 sw_cn = vec3(0.0);
        float sw_gobo = 1.0;`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec3 p = vWPos, n = normalize(vWNrm);
        float vAo = mix(0.36, 1.0, clamp(vVCol.r, 0.0, 1.0));
        float vent = clamp(vVCol.g, 0.0, 1.0);

        // Organically warped armored crocodilian osteoderm plates & bumpy flank tubercles (breaks mechanical checkerboard!)
        vec2 warp = vec2(sw_n2(vCUV * 6.5) - 0.5, sw_n2(vCUV * 6.5 + 11.3) - 0.5) * 0.28;
        vec2 scP = vec2(vCUV.x * 24.0, vCUV.y * 20.0) + warp;
        vec2 id = floor(scP);
        vec2 f = fract(scP) - 0.5;
        float scRnd = sw_h21(id);
        float scRnd2 = sw_h21(id * 1.7 + 5.3);
        // Rounded beveled osteoderm dome + median bony keel ridge!
        float boxD = max(abs(f.x) * 1.08, abs(f.y) * 1.02) + (scRnd - 0.5) * 0.08;
        float plate = smoothstep(0.49, 0.22, boxD);
        float keel = smoothstep(0.18, 0.0, abs(f.y)) * smoothstep(0.42, 0.12, abs(f.x)) * (1.0 - vent);

        // Quantized per-scute dark-olive & banded-tan hide pattern (E1.jpg!)
        vec2 cellUV = (id + 0.5) / vec2(24.0, 20.0);
        float band = smoothstep(0.34, 0.70, sin(cellUV.x * 16.5 + sw_fbm(cellUV * 5.0) * 2.4) * 0.5 + 0.5);
        vec3 darkOlive = mix(vec3(0.048, 0.056, 0.036), vec3(0.112, 0.118, 0.080), scRnd);
        vec3 tanHide = mix(vec3(0.155, 0.150, 0.108), vec3(0.245, 0.232, 0.168), scRnd2);
        vec3 dorsal = mix(darkOlive, tanHide, band * 0.65);
        dorsal += vec3(0.038, 0.036, 0.024) * keel * 0.55;
        vec3 belly = vec3(0.34, 0.31, 0.22) * (0.80 + 0.34 * scRnd);

        vec3 col = mix(dorsal, belly, vent);
        col *= mix(0.46, 1.10, plate) * vAo;

        // Heavy wet mud splatter along lower flanks, feet & tail (E1.jpg!)
        float mudMask = smoothstep(0.52, 0.16, p.y - uWaterY) * smoothstep(0.30, 0.68, sw_fbm(p.xz * 4.5 + p.y * 6.0));
        vec3 mudCol = vec3(0.034, 0.026, 0.017);
        col = mix(col, mudCol, mudMask * 0.72);

        // Analytical osteoderm plate + keel normal perturbation
        vec3 dPdx = dFdx(p), dPdy = dFdy(p);
        vec2 dUdx = dFdx(vCUV), dUdy = dFdy(vCUV);
        float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
        vec3 T = normalize((dPdx * dUdy.y - dPdy * dUdx.y) * sign(det + 1e-7) + vec3(1e-5, 0.0, 0.0));
        vec3 B = normalize(cross(n, T));
        T = normalize(cross(B, n));
        float kSlope = -sign(f.y) * smoothstep(0.20, 0.02, abs(f.y)) * (1.0 - vent) * 0.45;
        sw_cn = normalize(n + (T * (-f.x * 0.58 + (scRnd - 0.5) * 0.15) + B * (-f.y * 0.58 + kSlope)) * plate);

        float wet = clamp(0.48 + mudMask * 0.46 + (1.0 - smoothstep(0.0, 0.42, p.y - uWaterY)) * 0.45, 0.26, 0.96);
        col *= mix(1.0, 0.70, wet);
        diffuseColor.rgb = max(col, vec3(0.014));
        roughnessFactor = clamp(mix(0.52 + (scRnd2 - 0.5) * 0.12, 0.12, wet) + (1.0 - plate) * 0.24, 0.08, 0.88);
        sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_cn, sw_cn) > 0.1) { normal = normalize((viewMatrix * vec4(sw_cn, 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= sw_gobo; reflectedLight.directSpecular *= sw_gobo;`);
  };
  m.customProgramCacheKey = () => 'sl-dyrosaurid-v5';
  return m;
}

export class DyrosauridPrey {
  readonly root = new Group();
  private torso: Mesh | null = null;
  private head: Mesh | null = null;
  private jaw: Mesh | null = null;
  private tail: Mesh | null = null;
  private legs: Mesh[] = [];

  time = 0;
  struggleTimer = 0;
  nextStruggleT = 2.6;
  struggleIntensity = 0;
  squeezeLevel = 0.42;

  // Dynamic recoil state coupled to Titanoboa ambush strike & constriction torque!
  recoilOffset = new Vector3();
  recoilYaw = 0;
  recoilRoll = 0;

  readonly homePos = new Vector3();
  readonly homeYaw: number;

  readonly torsoCenter = new Vector3();
  readonly torsoAxis = new Vector3(1, 0, 0);
  // Multi-capsule anatomical hull (chest, abdomen, pelvis, head/snout, tail) -> coils hug actual torso contour!
  readonly capsules: PreyCapsule[] = [
    { a: new Vector3(), b: new Vector3(), r: 0.165 }, // 0: main mid-thorax (slightly broader!)
    { a: new Vector3(), b: new Vector3(), r: 0.135 }, // 1: anterior shoulder / neck base
    { a: new Vector3(), b: new Vector3(), r: 0.135 }, // 2: posterior waist / pelvis
    { a: new Vector3(), b: new Vector3(), r: 0.105 }, // 3: head & long dyrosaurid snout
    { a: new Vector3(), b: new Vector3(), r: 0.095 }, // 4: muscular tail base
  ];

  constructor(pos: Vector3, yawRad: number) {
    this.homePos.copy(pos);
    this.homeYaw = yawRad;
    this.root.position.copy(pos);
    this.root.rotation.y = yawRad;
    this.root.visible = false;
    this.syncCapsules();
  }

  async load() {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(new URL('models/dyrosaurid.glb', document.baseURI).href);
    const hideMat = dyrosauridMaterial();
    const teethMat = new MeshStandardMaterial({ color: new Color(0.84, 0.79, 0.65), roughness: 0.18, metalness: 0.0 });
    const eyeMat = crocEyeMaterial();

    gltf.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.name === 'CrocTorso') { o.material = hideMat; this.torso = o; }
      else if (o.name === 'CrocHead') { o.material = hideMat; this.head = o; }
      else if (o.name === 'CrocLowerJaw') { o.material = hideMat; this.jaw = o; }
      else if (o.name === 'CrocTail') { o.material = hideMat; this.tail = o; }
      else if (o.name.startsWith('Leg')) { o.material = hideMat; this.legs.push(o); }
      else if (o.name.includes('Teeth')) { o.material = teethMat; }
      else if (o.name.includes('Eye')) { o.material = eyeMat; }
    });
    this.root.add(gltf.scene);
    this.syncCapsules();
  }

  triggerStruggle() {
    this.struggleTimer = 1.85;
  }

  /** Apply physical recoil impulse (e.g. from ambush strike impact or coil cinch). */
  applyRecoil(dx: number, dz: number, dYaw: number, dRoll: number) {
    this.recoilOffset.x = Math.max(-0.26, Math.min(0.26, this.recoilOffset.x + dx));
    this.recoilOffset.z = Math.max(-0.26, Math.min(0.26, this.recoilOffset.z + dz));
    this.recoilYaw = Math.max(-0.22, Math.min(0.22, this.recoilYaw + dYaw));
    this.recoilRoll = Math.max(-0.18, Math.min(0.18, this.recoilRoll + dRoll));
  }

  reset() {
    this.recoilOffset.set(0, 0, 0);
    this.recoilYaw = 0;
    this.recoilRoll = 0;
    this.root.position.copy(this.homePos);
    this.root.rotation.set(0, this.homeYaw, 0);
    this.time = 0;
    this.struggleTimer = 0.65;
    this.nextStruggleT = 3.8;
    this.struggleIntensity = 0;
    this.squeezeLevel = 0.45;
    this.update(0);
  }

  setPose(pos: Vector3, yaw: number, swimWave = 0, jawOpen = 0.06) {
    this.recoilOffset.set(0, 0, 0);
    this.recoilYaw = 0;
    this.recoilRoll = 0;
    this.root.position.copy(pos);
    this.root.rotation.set(0, yaw, 0);
    if (this.torso?.morphTargetInfluences && this.torso.morphTargetInfluences.length > 0) {
      this.torso.morphTargetInfluences[0] = 0;
    }
    if (this.head) { this.head.rotation.y = -swimWave * 0.14; this.head.rotation.x = -0.02; }
    if (this.jaw) this.jaw.rotation.x = jawOpen;
    if (this.tail) {
      this.tail.rotation.y = swimWave * 0.34;
      const infl = this.tail.morphTargetInfluences;
      if (infl && infl.length >= 2) {
        infl[0] = Math.max(0, swimWave);
        infl[1] = Math.max(0, -swimWave);
      }
    }
    for (let i = 0; i < this.legs.length; i++) {
      this.legs[i].rotation.y = Math.sin(this.time * 4.5 + i * 1.5) * 0.22;
      this.legs[i].rotation.z = 0;
    }
    this.squeezeLevel = 0;
    this.struggleIntensity = 0;
    CROC_UNIFORMS.uSqueeze.value = 0;
    this.syncCapsules();
  }

  syncCapsules() {
    this.root.updateMatrixWorld(true);
    const fwd = new Vector3(0, 0, 1).applyQuaternion(this.root.quaternion).normalize();
    this.torsoAxis.copy(fwd);
    this.torsoCenter.copy(this.root.position).add(new Vector3(0, 0.035, 0));

    const sqComp = 1.0 - this.squeezeLevel * 0.08;
    // 0: Mid-thorax barrel (z = -0.34 .. +0.34)
    this.capsules[0].a.copy(this.torsoCenter).addScaledVector(fwd, -0.34);
    this.capsules[0].b.copy(this.torsoCenter).addScaledVector(fwd, 0.34);
    this.capsules[0].r = 0.162 * sqComp;

    // 1: Shoulder / neck taper (z = +0.34 .. +0.58)
    this.capsules[1].a.copy(this.torsoCenter).addScaledVector(fwd, 0.34);
    this.capsules[1].b.copy(this.torsoCenter).addScaledVector(fwd, 0.58);
    this.capsules[1].r = 0.132 * sqComp;

    // 2: Pelvis taper (z = -0.58 .. -0.34)
    this.capsules[2].a.copy(this.torsoCenter).addScaledVector(fwd, -0.58);
    this.capsules[2].b.copy(this.torsoCenter).addScaledVector(fwd, -0.34);
    this.capsules[2].r = 0.134 * sqComp;

    // 3: Head & long dyrosaurid snout (z = +0.66 .. +1.28)
    this.capsules[3].a.copy(this.torsoCenter).addScaledVector(fwd, 0.66);
    this.capsules[3].b.copy(this.torsoCenter).addScaledVector(fwd, 1.28);
    this.capsules[3].r = 0.105;

    // 4: Muscular swimming tail (z = -0.62 .. -1.65)
    this.capsules[4].a.copy(this.torsoCenter).addScaledVector(fwd, -0.62);
    this.capsules[4].b.copy(this.torsoCenter).addScaledVector(fwd, -1.65);
    this.capsules[4].r = 0.095;
  }

  /** Step living prey struggle bursts, coupled physical roll/rocking & ribcage compression! */
  update(dt: number) {
    this.time += dt;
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

    // Spring-damper physical recoil + subtle thrashing rock on the wet mud bank!
    const damp = Math.max(0, 1 - dt * 3.4);
    this.recoilOffset.multiplyScalar(damp);
    this.recoilYaw *= damp;
    this.recoilRoll *= damp;

    const st = this.struggleIntensity;
    const t = this.time;
    const rockRoll = Math.sin(t * 6.8) * 0.095 * st + this.recoilRoll;
    const rockYaw = Math.sin(t * 5.2) * 0.065 * st + this.recoilYaw;
    this.root.position.set(
      this.homePos.x + this.recoilOffset.x + Math.sin(t * 7.2) * 0.025 * st,
      this.homePos.y + Math.abs(Math.sin(t * 6.8)) * 0.018 * st,
      this.homePos.z + this.recoilOffset.z + Math.cos(t * 6.4) * 0.022 * st,
    );
    this.root.rotation.set(0, this.homeYaw + rockYaw, rockRoll);

    if (this.torso?.morphTargetInfluences && this.torso.morphTargetInfluences.length > 0) {
      this.torso.morphTargetInfluences[0] = Math.min(1, this.squeezeLevel * 0.95);
    }
    if (this.head) {
      this.head.rotation.y = Math.sin(t * 7.5) * 0.18 * st + Math.sin(t * 0.9) * 0.03;
      this.head.rotation.x = -0.05 - Math.abs(Math.sin(t * 5.2)) * 0.14 * st;
    }
    if (this.jaw) {
      this.jaw.rotation.x = 0.08 + st * (0.28 + 0.18 * Math.sin(t * 8.5));
    }
    if (this.tail) {
      const whip = Math.sin(t * 8.2) * st + Math.sin(t * 1.1) * 0.08;
      this.tail.rotation.y = whip * 0.28;
      const infl = this.tail.morphTargetInfluences;
      if (infl && infl.length >= 2) {
        infl[0] = Math.max(0, whip);
        infl[1] = Math.max(0, -whip);
      }
    }
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      const phase = t * 9.5 + i * 1.6;
      leg.rotation.y = Math.sin(phase) * 0.24 * st;
      leg.rotation.z = Math.cos(phase) * 0.14 * st;
    }

    this.syncCapsules();
  }
}
