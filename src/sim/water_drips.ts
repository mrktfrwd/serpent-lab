/**
 * SERPENT LAB — Dripping River Water Filaments (docs/art/frames/D1.jpg!)
 * Lightweight instanced translucent glistening water streams & beads falling from the
 * jaw tip and elevated wet coils whenever the Titanoboa hauls out of the Paleocene river.
 */
import {
  CylinderGeometry, DoubleSide, InstancedMesh, Matrix4, Quaternion,
  ShaderMaterial, Vector3,
} from 'three';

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
void main(){
  vUv = uv;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DRIP_FS = /* glsl */ `
varying vec2 vUv;
varying vec3 vW;
void main(){
  float taper = sin(vUv.y * 3.14159);
  float edge = 1.0 - abs(vUv.x - 0.5) * 2.0;
  float alpha = taper * (0.28 + 0.45 * edge);
  vec3 col = mix(vec3(0.42, 0.48, 0.44), vec3(0.88, 0.92, 0.88), edge * taper);
  gl_FragColor = vec4(col, alpha * 0.62);
}
`;

export class WaterDrips {
  readonly mesh: InstancedMesh;
  private drips: Drip[] = [];
  private cursor = 0;
  private mat4 = new Matrix4();
  private q = new Quaternion();
  private sc = new Vector3();

  constructor(maxDrips = 72) {
    const geo = new CylinderGeometry(0.0022, 0.0052, 1.0, 5, 1, true);
    const mat = new ShaderMaterial({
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

  spawn(x: number, y: number, z: number, vx = 0, vy = -0.3, vz = 0, len = 0.22) {
    const d = this.drips[this.cursor];
    this.cursor = (this.cursor + 1) % this.drips.length;
    d.active = true;
    d.pos.set(x, y, z);
    d.vel.set(vx, vy, vz);
    d.age = 0;
    d.life = 0.35 + Math.random() * 0.35;
    d.len = len;
    d.rad = 0.7 + Math.random() * 0.6;
  }

  update(dt: number, waterY: number) {
    for (let i = 0; i < this.drips.length; i++) {
      const d = this.drips[i];
      if (!d.active) {
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      d.age += dt;
      d.vel.y -= 8.8 * dt;
      d.pos.addScaledVector(d.vel, dt);
      if (d.age >= d.life || d.pos.y < waterY - 0.05) {
        d.active = false;
        this.mat4.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.mat4);
        continue;
      }
      const stretch = Math.min(0.45, d.len + Math.abs(d.vel.y) * 0.055);
      const fade = 1.0 - d.age / d.life;
      this.sc.set(d.rad * (0.4 + 0.6 * fade), stretch, d.rad * (0.4 + 0.6 * fade));
      this.mat4.compose(d.pos, this.q, this.sc);
      this.mesh.setMatrixAt(i, this.mat4);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
