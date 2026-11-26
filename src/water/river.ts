/**
 * Paleocene Cloud-Forest River Surface (docs/art/frames/A1.jpg, D1.jpg, F1.jpg)
 *
 * Flowing channel shader with:
 *   - Dual-phase flow-advected ripples aligned to the meandering river tangent (+Z downstream)
 *   - True scene-depth & scene-color refraction (crystal-clear tea-amber shallow cobbles -> dark bottle-green channel!)
 *   - Crisp silver-grey overcast Fresnel sky reflection + oblique muted warm amber sun-break glint
 *   - Delicate shoreline/root-knee lace foam + live 256x256 GPU WaterWake V-ripples
 */
import {
  DoubleSide, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, Vector4,
  type IUniform, type Texture,
} from 'three';
import { SKY, SKY_GLSL } from '../world/sky';

/** Exact meandering river centerline X(z) shared by gorge terrain, river flow map, and Titanoboa swim AI! */
export function riverCenterX(z: number): number {
  return 1.65 * Math.sin(z * 0.085) + 0.65 * Math.cos(z * 0.045);
}
export function riverSlopeX(z: number): number {
  return 1.65 * 0.085 * Math.cos(z * 0.085) - 0.65 * 0.045 * Math.sin(z * 0.045);
}
export const RIVER_HALF_WIDTH = 4.9;

export const WATER = {
  uLevel: { value: 0 } as IUniform<number>,
  uTime: { value: 0 } as IUniform<number>,
  uFlow: { value: 1.0 } as IUniform<number>,
  uCamPos: { value: new Vector3() } as IUniform<Vector3>,
  uSceneColor: { value: null as Texture | null } as IUniform<Texture | null>,
  uSceneDepth: { value: null as Texture | null } as IUniform<Texture | null>,
  uRes: { value: new Vector2(1280, 720) } as IUniform<Vector2>,
  uProj: { value: new Matrix4() } as IUniform<Matrix4>,
  uInvProj: { value: new Matrix4() } as IUniform<Matrix4>,
  uWakeTex: { value: null as Texture | null } as IUniform<Texture | null>,
  uWakeBox: { value: new Vector4(0, 0, 44, 0) } as IUniform<Vector4>,
  uSunAmt: { value: 0.85 } as IUniform<number>,
};

export const RIVER_HEIGHT_GLSL = /* glsl */ `
uniform float uLevel, uTime, uFlow;
uniform sampler2D uWakeTex; uniform vec4 uWakeBox;
float sl_riverH(vec2 xz){
  float t = uTime * uFlow;
  float h = uLevel;
  h += sin(xz.y * 1.15 - t * 2.1 + xz.x * 0.4) * 0.014;
  h += cos(xz.x * 1.9 + xz.y * 0.85 - t * 1.7) * 0.010;
  if (uWakeBox.w > 0.5) {
    vec2 wuv = (xz - uWakeBox.xy) / uWakeBox.z + 0.5;
    if (wuv.x > 0.02 && wuv.x < 0.98 && wuv.y > 0.02 && wuv.y < 0.98) {
      h += texture2D(uWakeTex, wuv).r * 0.18;
    }
  }
  return h;
}
`;

const RIVER_VS = /* glsl */ `
${RIVER_HEIGHT_GLSL}
varying vec3 vW;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  wp.y = sl_riverH(wp.xz);
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const RIVER_FS = /* glsl */ `
${SKY_GLSL}
${RIVER_HEIGHT_GLSL}
uniform vec3 uCamPos; uniform vec2 uRes; uniform mat4 uProj, uInvProj;
uniform sampler2D uSceneColor, uSceneDepth; uniform float uSunAmt;
varying vec3 vW;

/* Hyper-crisp documentary forest-river current streaks & distance-filtered capillary ripples (A1/D1/F1!) */
float rWave(vec2 p, vec2 flowDir, float t, float distAtten){
  float ph0 = fract(t * 0.16), ph1 = fract(ph0 + 0.5);
  float blend = abs(2.0 * ph0 - 1.0);
  vec2 p0 = p - flowDir * ph0 * 3.6;
  vec2 p1 = p - flowDir * ph1 * 3.6 + vec2(3.7, 5.1);
  // Elongated downstream current threads + fine cross-eddy capillary wavelets (filtered cleanly with distance!)
  float a0 = sw_fbm(vec2(p0.x * 2.5, p0.y * 0.88)) * 0.46 + sw_n2(vec2(p0.x * 6.5, p0.y * 3.4) + vec2(0.0, -t * 1.35)) * 0.24 * distAtten;
  float a1 = sw_fbm(vec2(p1.x * 2.5, p1.y * 0.88)) * 0.46 + sw_n2(vec2(p1.x * 6.5, p1.y * 3.4) + vec2(0.0, -t * 1.35)) * 0.24 * distAtten;
  float fine = sw_n2(p * 13.0 - flowDir * t * 1.8) * 0.14 * distAtten + sw_n2(p * 24.0 + vec2(t * 0.5, -t * 2.4)) * 0.06 * distAtten * distAtten;
  return mix(a0, a1, blend) + fine;
}

float linearizeDepth(float d){
  vec4 p = uInvProj * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0);
  return -p.z / p.w;
}

void main(){
  vec2 suv = gl_FragCoord.xy / uRes;
  vec3 V = normalize(uCamPos - vW);
  float viewDist = length(uCamPos - vW);

  float cx = 1.65 * sin(vW.z * 0.085) + 0.65 * cos(vW.z * 0.045);
  float slopeX = 1.65 * 0.085 * cos(vW.z * 0.085) - 0.65 * 0.045 * sin(vW.z * 0.045);
  float bankT = clamp(abs(vW.x - cx) / 4.9, 0.0, 1.0);
  float speedK = (1.0 - 0.58 * bankT * bankT) * uFlow;
  vec2 fDir = normalize(vec2(slopeX, 1.0)) * speedK;

  // Crisp glossy capillary slope normal + live GPU WaterWake ripple gradient (smooths gently at far distance!)
  float eps = 0.062;
  float distAtten = exp(-max(0.0, viewDist - 4.0) * 0.055);
  float h0 = rWave(vW.xz, fDir, uTime, distAtten);
  float hx = rWave(vW.xz + vec2(eps, 0.0), fDir, uTime, distAtten);
  float hz = rWave(vW.xz + vec2(0.0, eps), fDir, uTime, distAtten);
  vec2 grad = vec2(hx - h0, hz - h0) / eps * (0.052 + 0.028 * speedK);

  float wakeFoam = 0.0;
  if (uWakeBox.w > 0.5) {
    vec2 wuv = (vW.xz - uWakeBox.xy) / uWakeBox.z + 0.5;
    if (wuv.x > 0.03 && wuv.x < 0.97 && wuv.y > 0.03 && wuv.y < 0.97) {
      float px = 1.0 / 256.0;
      float wc = texture2D(uWakeTex, wuv).r;
      float wx = texture2D(uWakeTex, wuv + vec2(px, 0.0)).r;
      float wz = texture2D(uWakeTex, wuv + vec2(0.0, px)).r;
      grad += vec2(wx - wc, wz - wc) * 1.15;
      wakeFoam = texture2D(uWakeTex, wuv).b;
    }
  }
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  if (!gl_FrontFacing) N = -N;

  float dSurf = linearizeDepth(gl_FragCoord.z);
  float dBg0 = linearizeDepth(texture2D(uSceneDepth, suv).r);
  float rawThick = max(0.0, dBg0 - dSurf);
  vec2 rOff = N.xz * clamp(rawThick * 0.045, 0.0, 0.022) / max(1.0, viewDist * 0.08);
  vec2 ruv = clamp(suv + rOff, 0.002, 0.998);
  float dBg = linearizeDepth(texture2D(uSceneDepth, ruv).r);
  if (dBg < dSurf) { ruv = suv; dBg = dBg0; }
  float waterDist = max(0.0, dBg - dSurf);
  vec3 bgCol = texture2D(uSceneColor, ruv).rgb;

  // Tannin-rich mahogany/tea-amber shallow clarity -> deep glassy bottle-green channel (A1/D1/F1!)
  vec3 sigma = vec3(0.46, 0.96, 2.45);
  vec3 Tr = exp(-sigma * waterDist * 1.52);
  vec3 deepScatter = mix(vec3(0.009, 0.018, 0.012), vec3(0.078, 0.044, 0.010), exp(-waterDist * 0.95)) * (0.58 + 0.42 * uSunAmt);
  vec3 refr = bgCol * Tr + deepScatter * (1.0 - Tr);

  // Sharp dark canopy reflection near banks vs luminous silver overcast corridor down center ripples (A1/D1!)
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.032 + 0.968 * pow(max(1e-4, 1.0 - ndv), 4.2);
  vec3 R = reflect(-V, N);
  vec3 skyRefl = sw_sky(vec3(R.x, max(R.y, 0.02), R.z));
  vec3 canopyRefl = vec3(0.010, 0.018, 0.011);
  // Modulate corridor reflection by ripple crest tilt so wavelets sparkle silver against dark reflections (A1.jpg!)
  float crestSky = smoothstep(0.06, 0.36, R.y + 0.14);
  float openCorridor = (1.0 - smoothstep(0.22, 0.86, bankT)) * crestSky;
  vec3 refl = mix(canopyRefl, skyRefl * 1.12, openCorridor * 0.88 + 0.12 * crestSky);

  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(N, H), 1e-4), 420.0) * 4.8 + pow(max(dot(N, H), 1e-4), 56.0) * 0.22;
  refl += vec3(1.0, 0.90, 0.66) * spec * uBreak * uSunAmt;

  vec3 col = mix(refr, refl, clamp(F * 0.92, 0.0, 0.95));

  float lace = smoothstep(0.46, 0.78, sw_fbm(vW.xz * 4.4 - fDir * uTime * 1.2));
  float shoreFoam = smoothstep(0.18, 0.02, waterDist) * smoothstep(0.0, 0.025, waterDist) * lace * 0.34;
  float totalFoam = clamp(shoreFoam + wakeFoam * (0.45 + 0.55 * lace) * 0.72, 0.0, 0.85);
  vec3 foamCol = vec3(0.56, 0.58, 0.52) * (0.62 + 0.38 * uSunAmt);
  col = mix(col, foamCol, totalFoam);

  float alpha = smoothstep(0.0, 0.032, waterDist);
  gl_FragColor = vec4(col, alpha);
}
`;

export class River {
  readonly mesh: Mesh;
  readonly mat: ShaderMaterial;

  constructor(size = 84, segs = 144) {
    const geo = new PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);
    this.mat = new ShaderMaterial({
      vertexShader: RIVER_VS,
      fragmentShader: RIVER_FS,
      uniforms: { ...SKY, ...WATER },
      transparent: true,
      depthWrite: true,
      side: DoubleSide,
    });
    this.mesh = new Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
  }

  /** CPU water height query matching sl_riverH for snake buoyancy & dripping water-line */
  heightAt(x: number, z: number, time: number, flow = 1.0): number {
    const t = time * flow;
    return WATER.uLevel.value
      + Math.sin(z * 1.15 - t * 2.1 + x * 0.4) * 0.014
      + Math.cos(x * 1.9 + z * 0.85 - t * 1.7) * 0.010;
  }
}
