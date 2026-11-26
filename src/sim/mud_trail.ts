/**
 * SERPENT LAB — Persistent Glossy Wet Mud Slither Trails (root_slalom & ambush_hunt!)
 * Stamps subtle darkened, glistening pressed ventral tracks onto the wet Paleocene riverbank
 * mud directly beneath heavy contacting Titanoboa segments so locomotion visibly marks the earth.
 */
import {
  InstancedMesh, Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3,
} from 'three';

const TRAIL_VS = /* glsl */ `
varying vec2 vUv;
varying vec3 vW;
void main(){
  vUv = uv;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TRAIL_FS = /* glsl */ `
varying vec2 vUv;
varying vec3 vW;
void main(){
  vec2 q = (vUv - 0.5) * 2.0;
  float r = length(q);
  if (r > 1.0) discard;
  // Soft darkened pressed furrow center + slight glistening wet rim sheen
  float core = smoothstep(1.0, 0.18, r);
  float scuteRib = 0.88 + 0.12 * sin(vUv.y * 18.0);
  vec3 mudDark = vec3(0.020, 0.016, 0.010) * scuteRib;
  vec3 sheen = vec3(0.14, 0.15, 0.13) * smoothstep(0.55, 0.12, r) * 0.22;
  gl_FragColor = vec4(mudDark + sheen, core * 0.44);
}
`;

export class MudTrails {
  readonly mesh: InstancedMesh;
  private maxTracks: number;
  private cursor = 0;
  private mat4 = new Matrix4();
  private q = new Quaternion();
  private sc = new Vector3();
  private pos = new Vector3();
  private up = new Vector3(0, 1, 0);
  private lastStampPos = new Vector3(999, 0, 999);

  constructor(maxTracks = 220) {
    this.maxTracks = maxTracks;
    const geo = new PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new ShaderMaterial({
      vertexShader: TRAIL_VS,
      fragmentShader: TRAIL_FS,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.mesh = new InstancedMesh(geo, mat, maxTracks);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.clear();
  }

  clear() {
    this.cursor = 0;
    this.lastStampPos.set(999, 0, 999);
    this.mat4.makeScale(0, 0, 0);
    for (let i = 0; i < this.maxTracks; i++) this.mesh.setMatrixAt(i, this.mat4);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  stamp(x: number, y: number, z: number, fwdX: number, fwdZ: number, width: number) {
    if (Math.hypot(x - this.lastStampPos.x, z - this.lastStampPos.z) < 0.24) return;
    this.lastStampPos.set(x, y, z);
    const yaw = Math.atan2(fwdX, fwdZ);
    this.pos.set(x, y + 0.018, z);
    this.q.setFromAxisAngle(this.up, yaw);
    this.sc.set(width * 1.9, 1, width * 2.5);
    this.mat4.compose(this.pos, this.q, this.sc);
    this.mesh.setMatrixAt(this.cursor, this.mat4);
    this.cursor = (this.cursor + 1) % this.maxTracks;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
