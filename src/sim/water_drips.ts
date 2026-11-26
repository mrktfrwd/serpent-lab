/**
 * SERPENT LAB — Milestone 5 Refractive Beaded River Water Drips (docs/art/frames/D1.jpg!)
 * Slender Fresnel-lit beaded water filaments dripping from the jaw tip and elevated wet coils
 * after emerging from the river, stamping subtle concentric ripples into WaterWake on impact!
 */
import {
  CylinderGeometry, DoubleSide, InstancedMesh, Matrix4, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';
import { WORLD } from '../world/materials';
import type { WaterWake } from '../water/wake';

interface Drip {
  active: boolean;
  pos: Vector3;
  vel: Vector3;
  age: number;
  life: number;
  len: number;
  rad: number;
}

const DRIP_VS = /* glsl */ `
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
void main(){
  vUv = uv;
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DRIP_FS = /* glsl */ `
uniform vec3 uSunDir;
uniform float uSunAmt;
varying vec2 vUv;
varying vec3 vW;
varying vec3 vN;
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float ndv = abs(dot(N, V));
  float fres = pow(1.0 - ndv, 2.2);
  vec3 H = normalize(uSunDir + V);
  float glint = pow(max(0.0, dot(N, H)), 96.0) * 2.2 * uSunAmt;
  // Beaded swelling drop near bottom tip (vUv.y ~ 0.12) + delicate tapered filament thread above!
  float bead = exp(-pow((vUv.y - 0.14) / 0.12, 2.0));
  float thread = sin(vUv.y * 3.14159) * (0.45 + 0.55 * bead);
  vec3 col = vec3(0.45, 0.54, 0.48) * 0.45 + vec3(0.88, 0.94, 0.90) * fres * 0.85 + vec3(1.0, 0.92, 0.72) * glint;
  float alpha = clamp(thread * (0.18 + 0.62 * fres + 0.40 * bead + glint * 0.45), 0.0, 0.76);
  gl_FragColor = vec4(col, alpha);
}
`;

export class WaterDrips {
  readonly mesh: InstancedMesh;
  private drips: Drip[] = [];
  private cursor = 0;
  private mat4 = new Matrix4();
  private q = new Quaternion();
  private sc = new Vector3();

  constructor(maxDrips = 88) {
    const geo = new CylinderGeometry(0.0018, 0.0056, 1.0, 6, 4, true);
    // Slightly swell the bottom vertex ring into a teardrop bulb!
    const pa = geo.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i); // -0.5 .. +0.5
      const u = y + 0.5;    // 0 bottom -> 1 top
      const bulb = 1.0 + Math.exp(-(((u - 0.14) / 0.14) ** 2)) * 0.85;
      pa.setX(i, pa.getX(i) * bulb);
      pa.setZ(i, pa.getZ(i) * bulb);
    }
    geo.computeVertexNormals();
    const mat = new ShaderMaterial({
      uniforms: { uSunDir: WORLD.uSunDir, uSunAmt: WORLD.uSunAmt },
      vertexShader: DRIP_VS,
      fragmentShader: DRIP_FS,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    this.mesh = new InstancedMesh(geo, mat, maxDrips);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 14;
    for (let i = 0; i < maxDrips; i++) {
      this.drips.push({
        active: false,
        pos: new Vector3(0, -100, 0),
        vel: new Vector3(),
        age: 0,
        life: 0.45,
        len: 0.14,
        rad: 1,
      });
      this.mat4.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(i, this.mat4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x: number, y: number, z: number, vx = 0, vy = -0.25, vz = 0, len = 0.20) {
    const d = this.drips[this.cursor];
    this.cursor = (this.cursor + 1) % this.drips.length;
    d.active = true;
    d.pos.set(x, y, z);
    d.vel.set(vx, vy, vz);
    d.age = 0;
    d.life = 0.36 + Math.random() * 0.34;
    d.len = len;
    d.rad = 0.65 + Math.random() * 0.65;
  }

  update(dt: number, waterY: number, wake?: WaterWake) {
    for (let i = 0; i < this.drips.length; i++) {
      const d = this.drips[i];
      if (!d.active) {
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      d.age += dt;
      d.vel.y -= 9.0 * dt;
      d.pos.addScaledVector(d.vel, dt);
      if (d.age >= d.life || d.pos.y < waterY - 0.04) {
        if (wake && d.pos.y <= waterY + 0.04) {
          wake.stamp(d.pos.x, d.pos.z, 0.22, 0.16);
        }
        d.active = false;
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      const stretch = Math.min(0.42, d.len + Math.abs(d.vel.y) * 0.052);
      const fade = 1.0 - d.age / d.life;
      this.sc.set(d.rad * (0.42 + 0.58 * fade), stretch, d.rad * (0.42 + 0.58 * fade));
      this.mat4.compose(d.pos, this.q, this.sc);
      this.mesh.setMatrixAt(i, this.mat4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
