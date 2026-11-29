/**
 * Paleocene Cloud-Forest River Surface (Milestone 5 Hyper-Realism Pass — A1.jpg, B1.jpg, D1.jpg, F1.jpg)
 *
 * Major Upgrades over M4:
 *   - True half-res Planar Mirror Reflection (uReflTex + uReflVP): overhanging cypress bough, coiled Titanoboa,
 *     mossy boulders, and forest canopy reflect crisply in the dark bottle-green & tea-amber current!
 *   - Silky flow-aligned directional wavelets + distance-filtered specular AA (eliminates gravelly mid-water noise
 *     and single-pixel orange specular bloom fireflies!)
 *   - Capillary shoreline & emergent-body waterline meniscus sheen + live 256x256 GPU WaterWake V-ripples
 */
import {
  DoubleSide, Matrix4, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, Vector4,
  type IUniform, type Texture,
} from 'three';
import { SKY, SKY_GLSL } from '../world/sky';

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
  uReflTex: { value: null as Texture | null } as IUniform<Texture | null>,
  uReflVP: { value: new Matrix4() } as IUniform<Matrix4>,
  uHasRefl: { value: 0 } as IUniform<number>,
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
  h += sin(xz.y * 1.15 - t * 2.1 + xz.x * 0.4) * 0.012;
  h += cos(xz.x * 1.9 + xz.y * 0.85 - t * 1.7) * 0.009;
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
uniform vec3 uCamPos; uniform vec2 uRes; uniform mat4 uProj, uInvProj, uReflVP;
uniform sampler2D uSceneColor, uSceneDepth, uReflTex; uniform float uSunAmt, uHasRefl;
varying vec3 vW;

/* Silky flow-aligned documentary forest-river wavelets (zero gravelly aliasing noise!) */
float rWave(vec2 p, vec2 flowDir, float t, float distAtten){
  float ph0 = fract(t * 0.14), ph1 = fract(ph0 + 0.5);
  float blend = abs(2.0 * ph0 - 1.0);
  vec2 p0 = p - flowDir * ph0 * 3.4;
  vec2 p1 = p - flowDir * ph1 * 3.4 + vec2(3.7, 5.1);
  // Smooth elongated downstream current ribbons + soft broad glassy swells
  float a0 = sw_fbm(vec2(p0.x * 1.85, p0.y * 0.62)) * 0.55 + sw_n2(vec2(p0.x * 4.2, p0.y * 1.8) + vec2(0.0, -t * 1.1)) * 0.24 * distAtten;
  float a1 = sw_fbm(vec2(p1.x * 1.85, p1.y * 0.62)) * 0.55 + sw_n2(vec2(p1.x * 4.2, p1.y * 1.8) + vec2(0.0, -t * 1.1)) * 0.24 * distAtten;
  // Subtle directional capillary wind ripples only in immediate foreground (< 9m)
  float cap = sin(p.x * 4.8 + p.y * 2.2 - t * 2.1 + a0 * 2.6) * 0.042 * distAtten * distAtten;
  return mix(a0, a1, blend) + cap;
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

  // Smooth distance-filtered slope normal + live GPU WaterWake ripple gradient
  float eps = mix(0.075, 0.18, clamp((viewDist - 5.0) / 22.0, 0.0, 1.0));
  float distAtten = exp(-max(0.0, viewDist - 3.5) * 0.075);
  float h0 = rWave(vW.xz, fDir, uTime, distAtten);
  float hx = rWave(vW.xz + vec2(eps, 0.0), fDir, uTime, distAtten);
  float hz = rWave(vW.xz + vec2(0.0, eps), fDir, uTime, distAtten);
  vec2 grad = vec2(hx - h0, hz - h0) / eps * (0.044 + 0.024 * speedK) * mix(1.0, 0.42, clamp(viewDist / 26.0, 0.0, 1.0));

  float wakeFoam = 0.0;
  if (uWakeBox.w > 0.5) {
    vec2 wuv = (vW.xz - uWakeBox.xy) / uWakeBox.z + 0.5;
    if (wuv.x > 0.03 && wuv.x < 0.97 && wuv.y > 0.03 && wuv.y < 0.97) {
      float px = 1.0 / 256.0;
      float wc = texture2D(uWakeTex, wuv).r;
      float wx = texture2D(uWakeTex, wuv + vec2(px, 0.0)).r;
      float wz = texture2D(uWakeTex, wuv + vec2(0.0, px)).r;
      grad += vec2(wx - wc, wz - wc) * 1.45;
      wakeFoam = texture2D(uWakeTex, wuv).b;
    }
  }
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  if (!gl_FrontFacing) {
    // SEEN FROM BELOW (walk mode, head under): Snell's window. Rays within the critical angle (48.6 deg) of the
    // normal leave the water and show the canopy / sky above, rippled; outside it the surface is a mirror of the dark
    // tannin water and bed (total internal reflection), with the window rim bright and soft.
    vec3 up = N;                                  // surface normal pointing up, away from the eye below
    vec3 rd = normalize(vW - uCamPos);            // eye -> surface, travelling up
    float c = clamp(dot(rd, up), 0.0, 1.0);
    float sinT = sqrt(max(0.0, 1.0 - c * c)) * 1.333;
    float Tw = sinT < 1.0 ? 1.0 - pow(1.0 - c, 5.0) * 0.98 - smoothstep(0.80, 1.0, sinT) * 0.85 : 0.0;   // transmission
    vec2 wuv = clamp(suv + grad * 0.9, 0.002, 0.998);
    vec3 above = texture2D(uSceneColor, wuv).rgb;
    float dAbove = texture2D(uSceneDepth, wuv).r;
    if (dAbove < 1.0 && linearizeDepth(dAbove) < linearizeDepth(gl_FragCoord.z) + 0.02) above = vec3(0.0);    // nothing in front
    above = max(above, sw_sky(normalize(vec3(rd.x, max(rd.y, 0.05), rd.z))) * 0.35);
    vec3 tir = mix(vec3(0.010, 0.012, 0.006), vec3(0.050, 0.036, 0.012), 0.5 + 0.5 * grad.x * 8.0) * (0.55 + 0.45 * uSunAmt);
    vec3 col = mix(tir, above * 0.92, clamp(Tw, 0.0, 1.0));
    col += vec3(0.10, 0.09, 0.06) * smoothstep(0.86, 1.0, sinT) * step(sinT, 1.02) * (0.5 + 0.5 * uSunAmt);   // window rim
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  float dSurf = linearizeDepth(gl_FragCoord.z);
  float dBg0 = linearizeDepth(texture2D(uSceneDepth, suv).r);
  float rawThick = max(0.0, dBg0 - dSurf);
  vec2 rOff = N.xz * clamp(rawThick * 0.050, 0.0, 0.024) / max(1.0, viewDist * 0.08);
  vec2 ruv = clamp(suv + rOff, 0.002, 0.998);
  float dBg = linearizeDepth(texture2D(uSceneDepth, ruv).r);
  if (dBg < dSurf) { ruv = suv; dBg = dBg0; }
  float waterDist = max(0.0, dBg - dSurf);
  vec3 bgCol = texture2D(uSceneColor, ruv).rgb;

  // Tannin-rich mahogany/tea-amber shallow clarity -> deep glassy bottle-green channel (A1/D1/F1!)
  vec3 sigma = vec3(0.46, 0.96, 2.45);
  vec3 Tr = exp(-sigma * waterDist * 1.48);
  vec3 deepScatter = mix(vec3(0.008, 0.017, 0.011), vec3(0.082, 0.046, 0.011), exp(-waterDist * 0.92)) * (0.58 + 0.42 * uSunAmt);
  vec3 refr = bgCol * Tr + deepScatter * (1.0 - Tr);

  // Real Planar Mirror Reflection of overhanging cypress bough, coiled Titanoboa, boulders & forest canopy!
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.036 + 0.964 * pow(max(1e-4, 1.0 - ndv), 4.2);
  vec3 R = reflect(-V, N);
  vec3 skyRefl = sw_sky(vec3(R.x, max(R.y, 0.02), R.z));
  vec3 canopyFallback = mix(vec3(0.012, 0.022, 0.013), skyRefl, (1.0 - smoothstep(0.24, 0.88, bankT)) * 0.85);
  vec3 refl = canopyFallback;

  if (uHasRefl > 0.5 && gl_FrontFacing) {
    vec4 rp = uReflVP * vec4(vW.x, uLevel, vW.z, 1.0);
    if (rp.w > 0.01) {
      vec2 baseUv = rp.xy / rp.w * 0.5 + 0.5;
      // Ripple distortion scales cleanly with viewing angle and distance
      vec2 distOff = N.xz * vec2(0.055, 0.085) / (0.65 + viewDist * 0.045);
      vec2 sampleUv = clamp(baseUv + distOff, 0.004, 0.996);
      float edgeFade = smoothstep(0.0, 0.06, baseUv.x) * smoothstep(1.0, 0.94, baseUv.x)
                     * smoothstep(0.0, 0.06, baseUv.y) * smoothstep(1.0, 0.94, baseUv.y);
      vec3 planar = min(texture2D(uReflTex, sampleUv).rgb, vec3(1.25));
      // Soft 3-tap ripple-blur average on reflection for liquid glassy realism (B1.jpg / D1.jpg!)
      planar = planar * 0.56
        + min(texture2D(uReflTex, clamp(sampleUv + vec2(0.0028, 0.0018), 0.004, 0.996)).rgb, vec3(1.25)) * 0.22
        + min(texture2D(uReflTex, clamp(sampleUv - vec2(0.0028, 0.0018), 0.004, 0.996)).rgb, vec3(1.25)) * 0.22;
      // Slightly darken reflected forest canopy near shaded riverbanks so root knees sit in dark mirror water (E1.jpg!)
      float bankShade = mix(0.88, 0.52, smoothstep(0.55, 1.0, bankT));
      refl = mix(canopyFallback, planar * bankShade, edgeFade * 0.92);
    }
  }

  // Silky diffused overcast specular AA (crisp forest-river sheen with ZERO glowing orange bokeh orbs!)
  vec3 H = normalize(uSunDir + V);
  float specPow = mix(110.0, 34.0, clamp(viewDist / 24.0, 0.0, 1.0));
  float specAmp = mix(0.62, 0.24, clamp(viewDist / 24.0, 0.0, 1.0));
  float spec = pow(max(dot(N, H), 1e-4), specPow) * specAmp + pow(max(dot(N, H), 1e-4), 28.0) * 0.12;
  refl += vec3(0.98, 0.91, 0.72) * min(spec, 0.52) * uBreak * uSunAmt;

  vec3 col = mix(refr, refl, clamp(F * 0.92, 0.0, 0.94));

  // Organic patchy capillary waterline meniscus + delicate intermittent lace foam (no uniform white rings around root knees!)
  float menNoise = smoothstep(0.30, 0.76, sw_fbm(vW.xz * 2.6 + 1.4));
  float meniscus = smoothstep(0.09, 0.016, waterDist) * smoothstep(0.0, 0.018, waterDist) * menNoise;
  col += vec3(0.08, 0.10, 0.09) * meniscus * (0.40 + 0.60 * F);

  float lace = smoothstep(0.56, 0.84, sw_fbm(vW.xz * 4.4 - fDir * uTime * 1.1));
  float shoreFoam = smoothstep(0.14, 0.022, waterDist) * smoothstep(0.0, 0.025, waterDist) * lace * 0.20;
  float totalFoam = clamp(shoreFoam + wakeFoam * (0.42 + 0.58 * lace) * 0.74, 0.0, 0.84);
  vec3 foamCol = vec3(0.42, 0.44, 0.38) * (0.62 + 0.38 * uSunAmt);
  col = mix(col, foamCol, totalFoam);

  float alpha = smoothstep(0.0, 0.052, waterDist);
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

  heightAt(x: number, z: number, time: number, flow = 1.0): number {
    const t = time * flow;
    return WATER.uLevel.value
      + Math.sin(z * 1.15 - t * 2.1 + x * 0.4) * 0.012
      + Math.cos(x * 1.9 + z * 0.85 - t * 1.7) * 0.009;
  }
}
