/**
 * SERPENT LAB — Ballistic Water & Wet Mud Splash Bursts
 * Instanced droplet arcs triggered dynamically during ambush strike lunges, river haul-outs,
 * and struggling dyrosaurid crocodile tail whips (E1 / D1 / Ambush Hunt).
 */
import {
  Color, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';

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
varying vec3 vN;
void main(){
  #ifdef USE_INSTANCING_COLOR
  vColor = instanceColor;
  #else
  vColor = vec3(0.75, 0.80, 0.78);
  #endif
  vN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SPLASH_FS = /* glsl */ `
varying vec3 vColor;
varying vec3 vN;
void main(){
  float lit = 0.55 + 0.45 * max(0.0, vN.y);
  gl_FragColor = vec4(vColor * lit, 0.78);
}
`;

export class SplashSystem {
  readonly mesh: InstancedMesh;
  private drops: Drop[] = [];
  private cursor = 0;
  private mat4 = new Matrix4();
  private q = new Quaternion();
  private sc = new Vector3();
  private cWater = new Color(0.74, 0.80, 0.76);
  private cMud = new Color(0.085, 0.065, 0.042);

  constructor(maxDrops = 160) {
    const geo = new IcosahedronGeometry(0.032, 1);
    const mat = new ShaderMaterial({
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
        life: 0.6,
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

  burst(x: number, y: number, z: number, count = 18, speed = 2.6, isMud = false) {
    for (let k = 0; k < count; k++) {
      const d = this.drops[this.cursor];
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % this.drops.length;
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.45 + Math.random() * 0.85);
      d.active = true;
      d.pos.set(x + (Math.random() - 0.5) * 0.35, y + 0.06, z + (Math.random() - 0.5) * 0.35);
      d.vel.set(Math.cos(ang) * spd * 0.72, spd * (0.65 + Math.random() * 0.75), Math.sin(ang) * spd * 0.72);
      d.age = 0;
      d.life = 0.42 + Math.random() * 0.48;
      d.size = (isMud ? 0.8 : 1.0) * (0.55 + Math.random() * 1.15);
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

  update(dt: number, waterY: number) {
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (!d.active) {
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      d.age += dt;
      d.vel.y -= 9.6 * dt;
      d.pos.addScaledVector(d.vel, dt);
      if (d.age >= d.life || d.pos.y < waterY - 0.15) {
        d.active = false;
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      const fade = 1.0 - d.age / d.life;
      const stretch = 1.0 + Math.min(2.4, d.vel.length() * 0.25);
      this.sc.set(d.size * fade, d.size * fade * stretch, d.size * fade);
      this.mat4.compose(d.pos, this.q, this.sc);
      this.mesh.setMatrixAt(i, this.mat4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
