/**
 * SERPENT LAB — Articulated Juvenile Paleocene Dyrosaurid Crocodile (docs/art/frames/E1.jpg!)
 *
 * Loads public/models/dyrosaurid.glb with custom armored crocodilian osteoderm PBR shader
 * (keeled scute bump, mud splatter on belly & claws, wet riverbank sheen), exposes exact
 * world-space capsule volume for zero-clipping 4-loop Titanoboa constriction, and drives
 * living struggle bursts (tail whip shape keys, clawed leg bracing, jaw snap, RibCompress).
 */
import { Color, Group, Mesh, MeshStandardMaterial, Vector3, type IUniform } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NOISE_GLSL } from '../world/sky';
import { WORLD } from '../world/materials';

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
        uniform float uWaterY, uSunAmt, uSqueeze;
        varying vec3 vWPos; varying vec3 vWNrm; varying vec2 vCUV; varying vec4 vVCol;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif
        vec3 sw_cn = vec3(0.0);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec3 p = vWPos, n = normalize(vWNrm);
        float vAo = mix(0.42, 1.0, clamp(vVCol.r, 0.0, 1.0));
        float vent = clamp(vVCol.g, 0.0, 1.0);

        // Square armored crocodilian osteoderm plates & bumpy flank tubercles (E1.jpg!)
        vec2 scP = vec2(vCUV.x * 26.0, vCUV.y * 22.0);
        vec2 f = fract(scP) - 0.5;
        vec2 id = floor(scP);
        float plate = smoothstep(0.49, 0.24, max(abs(f.x), abs(f.y)));
        float scRnd = sw_h21(id);
        float band = smoothstep(0.32, 0.72, sin(vCUV.x * 16.0 + sw_fbm(vCUV * 6.0) * 2.4) * 0.5 + 0.5);

        vec3 darkOlive = mix(vec3(0.062, 0.070, 0.048), vec3(0.118, 0.125, 0.088), scRnd);
        vec3 tanHide = mix(vec3(0.165, 0.162, 0.118), vec3(0.245, 0.232, 0.172), scRnd);
        vec3 dorsal = mix(darkOlive, tanHide, band * 0.62);
        vec3 belly = vec3(0.34, 0.31, 0.23) * (0.82 + 0.32 * scRnd);

        vec3 col = mix(dorsal, belly, vent);
        col *= mix(0.54, 1.08, plate) * vAo;

        // Wet dark mud splatter along lower mud-contact flanks & clawed toes (E1.jpg!)
        float mudMask = smoothstep(0.48, 0.16, p.y - uWaterY) * smoothstep(0.35, 0.72, sw_fbm(p.xz * 4.5 + p.y * 6.0));
        vec3 mudCol = vec3(0.042, 0.032, 0.022);
        col = mix(col, mudCol, mudMask * 0.65);

        // Analytical osteoderm plate normal bevel
        vec3 dPdx = dFdx(p), dPdy = dFdy(p);
        vec2 dUdx = dFdx(vCUV), dUdy = dFdy(vCUV);
        float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
        vec3 T = normalize((dPdx * dUdy.y - dPdy * dUdx.y) * sign(det + 1e-7) + vec3(1e-5, 0.0, 0.0));
        vec3 B = normalize(cross(n, T));
        T = normalize(cross(B, n));
        sw_cn = normalize(n - (T * f.x + B * f.y) * plate * 0.52);

        float wet = clamp(0.45 + mudMask * 0.45 + (1.0 - smoothstep(0.0, 0.4, p.y - uWaterY)) * 0.45, 0.25, 0.96);
        col *= mix(1.0, 0.72, wet);
        diffuseColor.rgb = max(col, vec3(0.015));
        roughnessFactor = mix(0.52, 0.14, wet);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_cn, sw_cn) > 0.1) { normal = normalize((viewMatrix * vec4(sw_cn, 0.0)).xyz); }`);
  };
  m.customProgramCacheKey = () => 'sl-dyrosaurid-v1';
  return m;
}

export class DyrosauridPrey {
  readonly root = new Group();
  private torso: Mesh | null = null;
  private head: Mesh | null = null;
  private jaw: Mesh | null = null;
  private tail: Mesh | null = null;
  private legs: Mesh[] = [];

  // Struggle & constriction state
  time = 0;
  struggleTimer = 0;
  nextStruggleT = 2.6;
  struggleIntensity = 0;
  squeezeLevel = 0.42;

  // Home constriction pose on E1 mud clearing
  readonly homePos = new Vector3();
  readonly homeYaw: number;

  // World-space constriction geometry (updated when root transforms)
  readonly torsoCenter = new Vector3();
  readonly torsoAxis = new Vector3(1, 0, 0); // local +Z in world space
  readonly capsules: PreyCapsule[] = [
    { a: new Vector3(), b: new Vector3(), r: 0.175 }, // main armored thorax (coil target!)
    { a: new Vector3(), b: new Vector3(), r: 0.11 },  // head & snout
    { a: new Vector3(), b: new Vector3(), r: 0.10 },  // muscular tail base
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
    const teethMat = new MeshStandardMaterial({ color: new Color(0.84, 0.79, 0.65), roughness: 0.20, metalness: 0.0 });
    const eyeMat = new MeshStandardMaterial({ color: new Color(0.58, 0.50, 0.16), roughness: 0.05, metalness: 0.0 });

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

  reset() {
    this.root.position.copy(this.homePos);
    this.root.rotation.y = this.homeYaw;
    this.time = 0;
    this.struggleTimer = 0.65;
    this.nextStruggleT = 3.8;
    this.struggleIntensity = 0;
    this.squeezeLevel = 0.45;
    this.update(0);
  }

  /** Set crocodile position/yaw explicitly during the Ambush Hunt swim-to-bank approach! */
  setPose(pos: Vector3, yaw: number, swimWave = 0, jawOpen = 0.06) {
    this.root.position.copy(pos);
    this.root.rotation.y = yaw;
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
    this.torsoCenter.copy(this.root.position).add(new Vector3(0, 0.04, 0));

    // 0: Main ribcage capsule (z_local = -0.50 .. +0.52, r = 0.175 m compressed cleanly under heavy coils!)
    this.capsules[0].a.copy(this.torsoCenter).addScaledVector(fwd, -0.50);
    this.capsules[0].b.copy(this.torsoCenter).addScaledVector(fwd, 0.52);
    this.capsules[0].r = 0.175 * (1.0 - this.squeezeLevel * 0.08);

    // 1: Head & long dyrosaurid snout (z_local = +0.62 .. +1.18, r = 0.11 m)
    this.capsules[1].a.copy(this.torsoCenter).addScaledVector(fwd, 0.62);
    this.capsules[1].b.copy(this.torsoCenter).addScaledVector(fwd, 1.18);
    this.capsules[1].r = 0.11;

    // 2: Tail base (z_local = -0.58 .. -1.45, r = 0.10 m)
    this.capsules[2].a.copy(this.torsoCenter).addScaledVector(fwd, -0.58);
    this.capsules[2].b.copy(this.torsoCenter).addScaledVector(fwd, -1.45);
    this.capsules[2].r = 0.10;
  }

  /** Step living prey struggle bursts & reactive ribcage compression from Titanoboa constriction! */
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

    // Reactive constriction: Titanoboa cinches tighter whenever dyrosaurid struggles, then sustains slow breathing squeeze!
    const targetSqueeze = 0.42 + this.struggleIntensity * 0.56 + Math.sin(this.time * 1.4) * 0.06;
    this.squeezeLevel += (targetSqueeze - this.squeezeLevel) * Math.min(1, dt * 3.8);
    CROC_UNIFORMS.uSqueeze.value = this.squeezeLevel;

    const st = this.struggleIntensity;
    const t = this.time;

    // 1. Ribcage compression under Titanoboa peristaltic coils!
    if (this.torso?.morphTargetInfluences && this.torso.morphTargetInfluences.length > 0) {
      this.torso.morphTargetInfluences[0] = Math.min(1, this.squeezeLevel * 0.95);
    }

    // 2. Head bucking & gasping jaw snap
    if (this.head) {
      this.head.rotation.y = Math.sin(t * 7.5) * 0.18 * st + Math.sin(t * 0.9) * 0.03;
      this.head.rotation.x = -0.05 - Math.abs(Math.sin(t * 5.2)) * 0.14 * st;
    }
    if (this.jaw) {
      this.jaw.rotation.x = 0.08 + st * (0.28 + 0.18 * Math.sin(t * 8.5));
    }

    // 3. Muscular swimming tail whipping laterally against the wet mud!
    if (this.tail) {
      const whip = Math.sin(t * 8.2) * st + Math.sin(t * 1.1) * 0.08;
      this.tail.rotation.y = whip * 0.28;
      const infl = this.tail.morphTargetInfluences;
      if (infl && infl.length >= 2) {
        infl[0] = Math.max(0, whip);
        infl[1] = Math.max(0, -whip);
      }
    }

    // 4. Clawed limbs digging & bracing desperately in the dark mud!
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      const phase = t * 9.5 + i * 1.6;
      leg.rotation.y = Math.sin(phase) * 0.24 * st;
      leg.rotation.z = Math.cos(phase) * 0.14 * st;
    }

    this.syncCapsules();
  }
}
