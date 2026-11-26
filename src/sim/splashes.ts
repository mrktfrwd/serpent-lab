/**
 * SERPENT LAB — Milestone 5 Hyper-Realism Ballistic Water Spray & Wet Mud Splash System
 *
 * Upgrades over M4 (eliminates opaque white vertical "pill" droplets in m4_ui_hunt.jpg!):
 *   - Velocity-aligned droplet orientation (every droplet stretches cleanly along its true 3D arc!)
 *   - Fine natural droplet scale (0.007–0.018 m) with Fresnel clear-glass water shading
 *     (transparent interior + bright sky-silver specular rim glint — never flat opaque white!)
 *   - Glossy dark-earth wet mud splatter droplets on riverbank strikes & crocodile tail whips
 *   - Stamps subtle impact ripples back into GPU WaterWake when droplets fall back onto the river!
 */
import {
  Color, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';
import { WORLD } from '../world/materials';
import type { WaterWake } from '../water/wake';

interface Drop {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  size: number;
  isMud: boolean;
}

const SPLASH_VS = /* glsl */ `
varying vec3 vColor;
varying vec3 vW;
varying vec3 vN;
void main(){
  #ifdef USE_INSTANCING_COLOR
  vColor = instanceColor;
  #else
  vColor = vec3(0.85, 0.90, 0.88);
  #endif
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SPLASH_FS = /* glsl */ `
uniform vec3 uSunDir;
uniform float uSunAmt;
varying vec3 vColor;
varying vec3 vW;
varying vec3 vN;
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.4);
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(0.0, dot(N, H)), 64.0) * 1.8 * uSunAmt;
  // Distinguish clear water spray (bright sky/water color) from dark opaque wet mud clumps!
  float isWater = step(0.35, vColor.r + vColor.g);
  // Water droplet: clear translucent center, crisp sky-silver Fresnel rim & sun glint!
  vec3 waterCol = vec3(0.34, 0.42, 0.36) * 0.45 + vec3(0.82, 0.88, 0.84) * fres * 0.85 + vec3(1.0, 0.92, 0.72) * spec;
  float waterAlpha = clamp(0.10 + fres * 0.52 + spec * 0.45, 0.0, 0.72);
  // Mud clod: glossy wet peat-umber with crisp sky glint!
  vec3 mudCol = vColor * (0.45 + 0.55 * max(0.0, N.y)) + vec3(0.35, 0.38, 0.34) * fres * 0.42 + vec3(0.75, 0.68, 0.52) * spec * 0.35;
  float mudAlpha = 0.88;
  gl_FragColor = vec4(mix(mudCol, waterCol, isWater), mix(mudAlpha, waterAlpha, isWater));
}
`;

const _up = new Vector3(0, 1, 0);
const _dir = new Vector3();

export class SplashSystem {
  readonly mesh: InstancedMesh;
  private drops: Drop[] = [];
  private cursor = 0;
  private mat4 = new Matrix4();
  private q = new Quaternion();
  private sc = new Vector3();
  private cWater = new Color(0.68, 0.76, 0.72);
  private cMud = new Color(0.055, 0.040, 0.024);

  constructor(maxDrops = 220) {
    // Compact natural water/mud droplet radius (~1.2 cm base, scaled 0.45..1.25x & velocity-stretched!)
    const geo = new IcosahedronGeometry(0.014, 1);
    const mat = new ShaderMaterial({
      uniforms: { uSunDir: WORLD.uSunDir, uSunAmt: WORLD.uSunAmt },
      vertexShader: SPLASH_VS,
      fragmentShader: SPLASH_FS,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new InstancedMesh(geo, mat, maxDrops);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 15;
    for (let i = 0; i < maxDrops; i++) {
      this.drops.push({
        active: false,
        pos: new Vector3(0, -100, 0),
        vel: new Vector3(),
        age: 0,
        life: 0.55,
        size: 1,
        isMud: false,
      });
      this.mat4.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(i, this.mat4);
      this.mesh.setColorAt(i, this.cWater);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  burst(x: number, y: number, z: number, count = 24, speed = 2.6, isMud = false) {
    for (let k = 0; k < count; k++) {
      const d = this.drops[this.cursor];
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % this.drops.length;
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.90);
      d.active = true;
      d.pos.set(x + (Math.random() - 0.5) * 0.40, y + 0.04 + Math.random() * 0.08, z + (Math.random() - 0.5) * 0.40);
      // Fan splashes naturally outward in low violent grazing arcs instead of straight-up fountains!
      d.vel.set(Math.cos(ang) * spd * 0.85, spd * (0.38 + Math.random() * 0.62), Math.sin(ang) * spd * 0.85);
      d.age = 0;
      d.life = 0.34 + Math.random() * 0.40;
      d.size = (isMud ? 0.85 : 0.72) * (0.45 + Math.random() * 0.95);
      d.isMud = isMud;
      this.mesh.setColorAt(idx, isMud ? this.cMud : this.cWater);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() {
    this.mat4.makeScale(0, 0, 0);
    for (let i = 0; i < this.drops.length; i++) {
      this.drops[i].active = false;
      this.mesh.setMatrixAt(i, this.mat4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, waterY: number, wake?: WaterWake) {
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (!d.active) {
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      d.age += dt;
      d.vel.y -= 9.8 * dt;
      // Subtle aerodynamic drag so fine spray arcs realistically
      d.vel.multiplyScalar(Math.max(0.5, 1.0 - dt * 0.65));
      d.pos.addScaledVector(d.vel, dt);
      if (d.age >= d.life || d.pos.y < waterY - 0.08) {
        if (wake && d.pos.y < waterY + 0.04 && !d.isMud && (i % 4 === 0)) {
          wake.stamp(d.pos.x, d.pos.z, 0.24, 0.14);
        }
        d.active = false;
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      const spd = d.vel.length();
      if (spd > 1e-4) {
        _dir.copy(d.vel).divideScalar(spd);
        this.q.setFromUnitVectors(_up, _dir);
      } else {
        this.q.identity();
      }
      const fade = Math.min(1.0, (1.0 - d.age / d.life) * 1.4);
      const stretch = 1.0 + Math.min(3.4, spd * 0.55);
      const thin = d.size * fade * (0.65 / Math.sqrt(stretch));
      this.sc.set(thin, d.size * fade * stretch, thin);
      this.mat4.compose(d.pos, this.q, this.sc);
      this.mesh.setMatrixAt(i, this.mat4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
