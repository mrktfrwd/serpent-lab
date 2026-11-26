/**
 * SERPENT LAB — Milestone 5 Terrain-Conformed Sculpted Wet Mud Furrow Ribbon
 *
 * Replaces flat horizontal circular discs with a continuous heightfield-conformed track ribbon
 * directly hugging sloped riverbanks: darkened glossy depressed ventral scute trough in center
 * flanked by glistening displaced mud berms along both edges!
 */
import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, ShaderMaterial,
} from 'three';
import { WORLD } from '../world/materials';

const TRAIL_VS = /* glsl */ `
attribute float aAlpha;
varying vec2 vUv;
varying vec3 vW;
varying float vAlpha;
void main(){
  vUv = uv;
  vAlpha = aAlpha;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TRAIL_FS = /* glsl */ `
uniform vec3 uSunDir;
uniform float uSunAmt;
varying vec2 vUv;
varying vec3 vW;
varying float vAlpha;
void main(){
  if (vAlpha < 0.01) discard;
  float edge = abs(vUv.x - 0.5) * 2.0; // 0 = center trough, 1 = outer berm fade
  if (edge > 0.98) discard;
  // Depressed glossy ventral scute trough (center) + raised wet displaced mud ridges along flanks!
  float trough = smoothstep(0.76, 0.14, edge);
  float berm = exp(-pow((edge - 0.72) / 0.16, 2.0));
  float scuteRib = 0.84 + 0.16 * sin(vUv.y * 16.0);

  vec3 V = normalize(cameraPosition - vW);
  float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.8);
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(0.0, H.y), 48.0) * uSunAmt;

  vec3 darkTrough = vec3(0.016, 0.013, 0.008) * scuteRib;
  vec3 wetBerm = vec3(0.042, 0.032, 0.020);
  vec3 col = mix(darkTrough, wetBerm, berm * 0.65);
  col += vec3(0.24, 0.27, 0.25) * fres * (trough * 0.42 + berm * 0.28);
  col += vec3(0.55, 0.48, 0.34) * spec * trough * 0.35;

  float alpha = clamp((trough * 0.56 + berm * 0.40) * vAlpha, 0.0, 0.72);
  gl_FragColor = vec4(col, alpha);
}
`;

export class MudTrails {
  readonly mesh: Mesh;
  private geo: BufferGeometry;
  private maxPts: number;
  private pos: Float32Array;
  private uv: Float32Array;
  private alpha: Float32Array;
  private count = 0;
  private arcLen = 0;
  private lastX = 999;
  private lastZ = 999;

  constructor(maxPts = 220) {
    this.maxPts = maxPts;
    const vCount = maxPts * 2;
    this.pos = new Float32Array(vCount * 3);
    this.uv = new Float32Array(vCount * 2);
    this.alpha = new Float32Array(vCount);
    const idx: number[] = [];
    for (let i = 0; i < maxPts - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }

    this.geo = new BufferGeometry();
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('uv', new BufferAttribute(this.uv, 2).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new BufferAttribute(this.alpha, 1).setUsage(DynamicDrawUsage));
    this.geo.setIndex(idx);
    this.geo.setDrawRange(0, 0);

    const mat = new ShaderMaterial({
      uniforms: { uSunDir: WORLD.uSunDir, uSunAmt: WORLD.uSunAmt },
      vertexShader: TRAIL_VS,
      fragmentShader: TRAIL_FS,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.mesh = new Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  clear() {
    this.count = 0;
    this.arcLen = 0;
    this.lastX = 999;
    this.lastZ = 999;
    this.alpha.fill(0);
    this.geo.setDrawRange(0, 0);
    (this.geo.getAttribute('aAlpha') as BufferAttribute).needsUpdate = true;
  }

  /** Append one terrain-conformed furrow cross-section sample whenever snake glides over wet mud! */
  stamp(
    x: number, _y: number, z: number,
    fwdX: number, fwdZ: number, width: number,
    heightAt?: (px: number, pz: number) => number,
  ) {
    const d = Math.hypot(x - this.lastX, z - this.lastZ);
    if (d < 0.14) return;
    // Start a fresh ribbon break if teleported across a huge jump
    if (d > 1.8 && this.count > 0) this.clear();
    this.lastX = x;
    this.lastZ = z;
    this.arcLen += Math.min(d, 0.5);

    const fLen = Math.hypot(fwdX, fwdZ) || 1;
    const rx = -(fwdZ / fLen) * width * 1.15;
    const rz = (fwdX / fLen) * width * 1.15;

    const lx = x - rx, lz = z - rz;
    const rxp = x + rx, rzp = z + rz;
    const ly = (heightAt ? heightAt(lx, lz) : _y) + 0.016;
    const ry = (heightAt ? heightAt(rxp, rzp) : _y) + 0.016;

    // If full, shift ring buffer down cleanly so oldest tracks fade out smoothly
    if (this.count >= this.maxPts) {
      this.pos.copyWithin(0, 6);
      this.uv.copyWithin(0, 4);
      this.alpha.copyWithin(0, 2);
      this.count = this.maxPts - 1;
    }

    const i = this.count;
    const p0 = i * 6;
    this.pos[p0] = lx; this.pos[p0 + 1] = ly; this.pos[p0 + 2] = lz;
    this.pos[p0 + 3] = rxp; this.pos[p0 + 4] = ry; this.pos[p0 + 5] = rzp;
    const u0 = i * 4;
    this.uv[u0] = 0; this.uv[u0 + 1] = this.arcLen;
    this.uv[u0 + 2] = 1; this.uv[u0 + 3] = this.arcLen;
    this.count++;

    // Smooth entry/exit alpha taper along the ribbon
    for (let k = 0; k < this.count; k++) {
      const headFade = Math.min(1, (this.count - 1 - k) / 3);
      const tailFade = Math.min(1, k / 10);
      const a = headFade * tailFade;
      this.alpha[k * 2] = a;
      this.alpha[k * 2 + 1] = a;
    }

    this.geo.setDrawRange(0, Math.max(0, (this.count - 1) * 6));
    (this.geo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('uv') as BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('aAlpha') as BufferAttribute).needsUpdate = true;
  }
}
