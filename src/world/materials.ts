/**
 * Paleocene Cloud-Forest PBR Materials (tuned directly against docs/art/frames/A1.jpg, B1.jpg, C1.jpg, F1.jpg)
 */
import {
  Color, DoubleSide, MeshStandardMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace,
  Texture, TextureLoader, Vector3, type IUniform,
} from 'three';
import { NOISE_GLSL } from './sky';

export const SCAN = {
  tBark: { value: null as Texture | null }, tBarkN: { value: null as Texture | null },
  tMud: { value: null as Texture | null }, tMudN: { value: null as Texture | null },
  tStone: { value: null as Texture | null }, tStoneN: { value: null as Texture | null },
  uScan: { value: 0 } as IUniform<number>,
};

export async function loadScans(anisotropy = 8) {
  const L = new TextureLoader();
  const one = async (name: string, srgb: boolean) => {
    const t = await L.loadAsync(new URL(`tex/${name}.jpg`, document.baseURI).href);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = anisotropy;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    return t;
  };
  const [b, bn, m, mn, s, sn] = await Promise.all([
    one('bark_diff', true), one('bark_nor', false),
    one('mud_diff', true), one('mud_nor', false),
    one('stone_diff', true), one('stone_nor', false),
  ]);
  SCAN.tBark.value = b; SCAN.tBarkN.value = bn;
  SCAN.tMud.value = m; SCAN.tMudN.value = mn;
  SCAN.tStone.value = s; SCAN.tStoneN.value = sn;
  SCAN.uScan.value = 1;
}

export const WORLD = {
  uWaterY: { value: 0 } as IUniform<number>,
  uTime: { value: 0 } as IUniform<number>,
  uSunDir: { value: new Vector3(0.56, 0.44, -0.70).normalize() } as IUniform<Vector3>,
  uSunAmt: { value: 0.90 } as IUniform<number>,
};

const COMMON_PARS = /* glsl */ `
uniform float uWaterY, uTime, uSunAmt; uniform vec3 uSunDir;
uniform sampler2D tBark, tBarkN, tMud, tMudN, tStone, tStoneN; uniform float uScan;
varying vec3 vWPos; varying vec3 vWNrm; varying vec4 vVCol; varying vec2 vMUv;
#ifndef SW_NOISE
#define SW_NOISE
${NOISE_GLSL}
#endif
vec3 sw_nW = vec3(0.0), sw_emissive = vec3(0.0);
float sw_specK = 1.0, sw_diffK = 1.0;

vec3 sw_tri(sampler2D tC, sampler2D tN, vec3 p, vec3 n, float k, float nk, out vec3 nW){
  vec3 w = pow(abs(n), vec3(5.0)); w /= max(w.x + w.y + w.z, 1e-4);
  vec3 dx = dFdx(p) * k, dy = dFdy(p) * k;
  const mat2 R = mat2(0.8, -0.6, 0.6, 0.8); const float S = 0.44;
  float m = smoothstep(0.28, 0.72, sw_n2(p.xz * 0.14 + p.y * 0.11 + 2.3));
  vec3 meanC = max(textureLod(tC, vec2(0.5), 11.0).rgb, vec3(1e-3));
  vec3 alb = vec3(0.0); nW = vec3(0.0);
  for (int i = 0; i < 3; i++){
    float wi = i == 0 ? w.x : i == 1 ? w.y : w.z; if (wi < 0.01) continue;
    vec2 uv = i == 0 ? p.zy * k : i == 1 ? p.xz * k : p.xy * k;
    vec2 gx = i == 0 ? dx.zy : i == 1 ? dx.xz : dx.xy;
    vec2 gy = i == 0 ? dy.zy : i == 1 ? dy.xz : dy.xy;
    vec2 uvB = R * uv * S + 0.37, gxB = R * gx * S, gyB = R * gy * S;
    vec3 c = mix(textureGrad(tC, uv, gx, gy).rgb, textureGrad(tC, uvB, gxB, gyB).rgb, m) / meanC;
    vec3 ta = textureGrad(tN, uv, gx, gy).xyz * 2.0 - 1.0;
    vec3 tb = textureGrad(tN, uvB, gxB, gyB).xyz * 2.0 - 1.0; tb.xy = tb.xy * R;
    vec3 t = normalize(mix(ta, tb, m)); t.xy *= nk;
    vec3 wn = i == 0 ? vec3(t.xy + n.zy, abs(t.z) * n.x).zyx : i == 1 ? vec3(t.xy + n.xz, abs(t.z) * n.y).xzy : vec3(t.xy + n.xy, abs(t.z) * n.z);
    alb += c * wi; nW += wn * wi;
  }
  nW = normalize(nW);
  return alb;
}
`;

function inject(m: MeshStandardMaterial, body: string, key: string, vertExtra = '') {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, SCAN);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec3 vWPos; varying vec3 vWNrm; varying vec4 vVCol; varying vec2 vMUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertExtra}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        { vec4 wp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          #endif
          wp = modelMatrix * wp; vWPos = wp.xyz;
          vec3 on = objectNormal;
          #ifdef USE_INSTANCING
          on = mat3(instanceMatrix) * on;
          #endif
          vWNrm = normalize(mat3(modelMatrix) * on);
          vMUv = uv;
          #ifdef USE_COLOR_ALPHA
          vVCol = color;
          #elif defined(USE_COLOR)
          vVCol = vec4(color, 0.5);
          #else
          vVCol = vec4(1.0, 1.0, 1.0, 0.5);
          #endif
        }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON_PARS}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${body}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n        totalEmissiveRadiance += sw_emissive;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_nW, sw_nW) > 0.1) { normal = normalize((viewMatrix * vec4(sw_nW, 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= sw_diffK; reflectedLight.indirectSpecular *= sw_specK;`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** Paleocene riverbank & cobble riverbed: tea-amber pebbles + caustics underwater, glossy wet mud, olive mossy banks (A1/F1). */
export function gorgeTerrainMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.0 });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float above = p.y - uWaterY;
    float mac = sw_fbm(p.xz * 0.14);
    float micro = sw_fbm(p.xz * 0.95 + 4.2);
    float pebble = sw_fbm(p.xz * 2.6 - 1.7);
    float wet = 1.0 - smoothstep(0.08, 0.48 + mac * 0.16, above);
    float sub = 1.0 - smoothstep(-0.08, 0.06, above);
    float steep = 1.0 - smoothstep(0.52, 0.88, n.y);
    float moss = smoothstep(0.18, 0.85, above) * smoothstep(0.46, 0.82, n.y) * smoothstep(0.24, 0.70, mac * 0.65 + micro * 0.48);

    vec3 nMud = n, nSt = n;
    vec3 sMud = uScan > 0.5 ? sw_tri(tMud, tMudN, p, n, 0.36, mix(0.88, 0.40, wet), nMud) : vec3(1.0);
    vec3 sSt  = uScan > 0.5 ? sw_tri(tStone, tStoneN, p, n, 0.48, mix(0.95, 0.38, wet), nSt) : vec3(1.0);
    float rockMask = clamp(steep * 0.85 + sub * 0.75 + smoothstep(0.54, 0.80, pebble) * 0.45, 0.0, 1.0);
    sw_nW = normalize(mix(nMud, nSt, rockMask));

    // Submerged warm tannin-brown & dark basalt pebbles (F1.jpg!)
    vec3 riverBed = mix(vec3(0.055, 0.036, 0.018), vec3(0.155, 0.102, 0.046), smoothstep(0.28, 0.74, pebble)) * sSt;
    vec3 wetMud = mix(vec3(0.038, 0.030, 0.022), vec3(0.078, 0.060, 0.042), mac) * sMud;
    vec3 oliveMoss = mix(vec3(0.048, 0.078, 0.026), vec3(0.105, 0.148, 0.048), micro) * (0.80 + 0.32 * sMud.g);

    vec3 col = mix(wetMud, riverBed, sub);
    col = mix(col, oliveMoss, moss * (1.0 - wet * 0.68));
    // Rich dark wet-line darkening right above waterline so shoreline reads crisp & earthy (A1/D1/E1!)
    col *= mix(1.0, 0.44, wet * (1.0 - sub * 0.45));
    if (sub > 0.02) {
      float depth = max(0.0, -above);
      float ca = sw_caustic(p.xz + vec2(0.0, -uTime * 0.35), uTime) * exp(-depth * 0.82) * uSunAmt;
      col += vec3(0.24, 0.17, 0.07) * ca * sub * 0.58;
    }
    diffuseColor.rgb = max(col, vec3(0.012));
    roughnessFactor = mix(mix(0.76, 0.64, moss), 0.13, wet);
    sw_specK = mix(0.60, 1.85, wet);
    sw_diffK = 0.96;
  `, 'sl-gorge-terrain-v3');
}

/** Glossy wet-lined craggy volcanic basalt river boulders with velvety olive moss caps (A1/D1/F1). */
export function boulderMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.0 });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float above = p.y - uWaterY;
    float mac = sw_fbm(p.xz * 0.85 + p.y * 0.55);
    float fine = sw_fbm(p.xz * 3.8 + p.y * 3.2);
    float wet = 1.0 - smoothstep(0.16, 0.54 + mac * 0.16, above);
    float moss = smoothstep(0.16, 0.52, above) * smoothstep(0.54, 0.86, n.y) * smoothstep(0.32, 0.68, mac * 0.7 + fine * 0.35);
    vec3 nSt = n;
    // Crisp high-frequency fractured volcanic basalt normal relief (F1.jpg!)
    vec3 sSt = uScan > 0.5 ? sw_tri(tStone, tStoneN, p, n, 0.78, mix(1.48, 0.72, wet), nSt) : vec3(1.0);
    sw_nW = nSt;
    // Dark cool wet slate-basalt with bright weathered mineral glint edges (F1.jpg!)
    float edgeHighlight = smoothstep(0.58, 0.88, fine) * (1.0 - wet * 0.35);
    vec3 rock = mix(vec3(0.042, 0.048, 0.048), vec3(0.145, 0.155, 0.152), mac * 0.75 + edgeHighlight * 0.45) * sSt;
    vec3 olive = mix(vec3(0.044, 0.082, 0.024), vec3(0.098, 0.142, 0.042), fine);
    vec3 col = mix(rock, olive, moss * 0.86);
    // Near-black glossy wet-line darkening right along water splash zone!
    col *= mix(1.0, 0.38, wet);
    if (above < 0.06) {
      float ca = sw_caustic(p.xz + vec2(0.0, -uTime * 0.35), uTime) * exp(-max(0.0, -above) * 0.88) * uSunAmt;
      col += vec3(0.24, 0.17, 0.06) * ca * (1.0 - smoothstep(-0.08, 0.06, above)) * 0.55;
    }
    diffuseColor.rgb = max(col, vec3(0.012));
    roughnessFactor = mix(mix(0.58, 0.78, moss), 0.09, wet);
    sw_specK = mix(0.90, 2.35, wet);
    sw_diffK = 0.96;
  `, 'sl-boulder-v3');
}

/** Hero gnarled cypress bark: silver-grey weathered bark ridges, deep umber fissures, velvety emerald moss cushions & lichen (A1/B1/C1). */
export function cypressBarkMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.76, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float above = p.y - uWaterY;
    float mac = sw_fbm(p.xz * 0.38 + p.y * 0.28);
    float micro = sw_fbm(p.xz * 1.75 + p.y * 1.25);
    float grain = sw_fbm(vec2(p.x * 2.6 + p.z * 2.6, p.y * 0.65));
    float wet = 1.0 - smoothstep(0.16, 0.68 + mac * 0.18, above);
    float vAo = mix(0.42, 1.0, clamp(vVCol.r, 0.0, 1.0));
    float vMoss = clamp(vVCol.a, 0.0, 1.0);
    vec3 nBk = n;
    vec3 sBk = uScan > 0.5 ? sw_tri(tBark, tBarkN, p, n, 0.58, mix(1.48, 0.85, wet), nBk) : vec3(1.0);
    sw_nW = nBk;
    // Deep furrowed dark umber grooves contrasting against silvery-taupe weathered outer bark ridges (A1/B1!)
    float ridge = smoothstep(0.36, 0.74, grain * 0.65 + sBk.r * 0.38);
    vec3 barkGroove = vec3(0.055, 0.044, 0.032) * sBk;
    vec3 barkRidge = mix(vec3(0.145, 0.128, 0.102), vec3(0.245, 0.222, 0.185), mac) * sBk;
    vec3 bark = mix(barkGroove, barkRidge, ridge);
    // Pale sage-silver crustose lichen patches on upper bark (A1/C1!)
    vec3 lichen = vec3(0.32, 0.35, 0.29) * smoothstep(0.66, 0.84, micro) * 0.36 * smoothstep(0.6, 2.8, above);
    // Velvety emerald-olive moss cushions crowning the overhanging bough & buttress shoulders (B1/C1!)
    vec3 mossCol = mix(vec3(0.042, 0.088, 0.022), vec3(0.128, 0.186, 0.046), micro);
    float mossAmt = clamp((vMoss * 0.90 + smoothstep(0.42, 0.84, n.y) * 0.62) * smoothstep(0.20, 0.68, mac * 0.55 + micro * 0.55) * (1.0 - wet * 0.42), 0.0, 0.94);
    vec3 col = mix(bark + lichen, mossCol, mossAmt);
    col *= mix(1.0, 0.48, wet) * vAo;
    diffuseColor.rgb = max(col, vec3(0.015));
    roughnessFactor = mix(mix(0.72, 0.86, mossAmt), 0.16, wet);
    sw_specK = mix(0.68, 1.75, wet);
    sw_diffK = 1.08;
  `, 'sl-cypress-bark-v3');
}

/** Weathered copper-brown decaying fallen log (warm tonal accent in F1.jpg). */
export function fallenLogMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.70, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float mac = sw_fbm(p.xz * 0.8 + p.y);
    float wet = 1.0 - smoothstep(0.08, 0.42, p.y - uWaterY);
    float vAo = mix(0.48, 1.0, clamp(vVCol.r, 0.0, 1.0));
    vec3 nBk = n;
    vec3 sBk = uScan > 0.5 ? sw_tri(tBark, tBarkN, p, n, 0.68, 1.15, nBk) : vec3(1.0);
    sw_nW = nBk;
    vec3 copperWood = mix(vec3(0.17, 0.082, 0.038), vec3(0.32, 0.158, 0.072), mac) * sBk;
    vec3 mossCol = vec3(0.058, 0.094, 0.032);
    float moss = smoothstep(0.58, 0.86, n.y) * smoothstep(0.42, 0.74, mac) * 0.55;
    diffuseColor.rgb = max(mix(copperWood, mossCol, moss) * mix(1.0, 0.62, wet) * vAo, vec3(0.016));
    roughnessFactor = mix(0.70, 0.24, wet);
    sw_specK = mix(0.65, 1.35, wet);
    sw_diffK = 1.05;
  `, 'sl-fallen-log-v2');
}

/** Pale ochre-cream shingled shelf fungi brackets on decaying logs (F1.jpg). */
export function fungiMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: new Color(0.62, 0.52, 0.36), roughness: 0.56, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float vAo = mix(0.42, 1.0, clamp(vVCol.r, 0.0, 1.0));
    float ring = sin(length(p.xz * 26.0) + sw_n2(p.xz * 8.0) * 3.4) * 0.5 + 0.5;
    float rim = smoothstep(0.28, 0.86, ring);
    diffuseColor.rgb = mix(vec3(0.28, 0.17, 0.09), vec3(0.78, 0.67, 0.47), rim) * (0.80 + 0.30 * max(0.0, n.y)) * vAo;
    roughnessFactor = 0.52;
    sw_specK = 0.58;
    sw_diffK = 1.18;
  `, 'sl-shelf-fungi-v4');
}

/** Prehistoric flora with procedural alpha-cutout modes & realistic two-sided leaf translucency (zero black undersides!). */
export function floraMaterial(
  tint: [number, number, number] = [0.10, 0.16, 0.06],
  cutout: 'solid' | 'fern' | 'moss' | 'conifer' | 'bromeliad' = 'solid',
): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: new Color(...tint), roughness: 0.72, metalness: 0.0, side: DoubleSide });
  const swayVert = /* glsl */ `
    float hFlex = clamp(position.y * 0.55, 0.0, 1.6);
    float phase = position.x * 1.4 + position.z * 1.1;
    #ifdef USE_INSTANCING
    phase += instanceMatrix[3][0] * 0.85 + instanceMatrix[3][2] * 0.75;
    #endif
    transformed.x += sin(uTime * 1.25 + phase) * 0.044 * hFlex * hFlex;
    transformed.z += cos(uTime * 0.95 + phase * 1.3) * 0.028 * hFlex * hFlex;
  `;
  const cutCode = cutout === 'fern' ? /* glsl */ `
    // Carve delicate serrated pinnate fern leaflets along vMUv with central rachis & subtle serrated pinnae tips!
    float ax = abs(vMUv.x - 0.5) * 2.0;
    float v = clamp(vMUv.y, 0.0, 1.0);
    float env = pow(max(sin(v * 3.14159), 1e-4), 0.70) * (1.0 - 0.16 * v);
    float pinnaWave = sin((v * 28.0 - ax * 1.25) * 3.14159);
    float subTeeth = sin((ax * 7.0 + v * 14.0) * 3.14159) * 0.14;
    float leaflet = smoothstep(-0.22, 0.24, pinnaWave + subTeeth);
    float stem = smoothstep(0.052, 0.015, ax) * step(v, 0.96);
    float mask = max(stem, leaflet * smoothstep(env, env - 0.07, ax));
    if (mask < 0.42) discard;
  ` : cutout === 'bromeliad' ? /* glsl */ `
    // Sleek pointed strap-like epiphytic cloud-forest bromeliad blades (B1.jpg!)
    float ax = abs(vMUv.x - 0.5) * 2.0;
    float v = clamp(vMUv.y, 0.0, 1.0);
    float bladeW = pow(max(1.0 - v, 1e-4), 0.62) * smoothstep(0.0, 0.12, v) * 0.95;
    if (ax > bladeW) discard;
  ` : cutout === 'moss' ? /* glsl */ `
    // Delicate wispy ragged hanging Spanish moss filaments
    float ax = abs(vMUv.x - 0.5) * 2.0;
    float drop = vMUv.y;
    float strands = sw_n2(vec2(vMUv.x * 16.0 + vWPos.x * 4.1, vMUv.y * 4.5 + vWPos.z * 3.7));
    float wisps = sw_n2(vec2(vMUv.x * 32.0 + vWPos.z * 5.0, vMUv.y * 10.0 + vWPos.x * 4.0));
    float env = (1.0 - ax * ax) * smoothstep(0.04, 0.45, drop);
    float mask = env * (0.45 * strands + 0.55 * wisps);
    if (mask < 0.34) discard;
  ` : cutout === 'conifer' ? /* glsl */ `
    // Organic misty cloud-forest Metasequoia/cypress canopy spray boughs (strict radial fade prevents quad edges!)
    vec2 q = (vMUv - 0.5) * 2.0;
    float r = length(q);
    if (r > 0.96) discard;
    float ang = atan(q.y, q.x + 1e-5);
    float needles = sw_fbm(vec2(ang * 6.5 + vWPos.x * 0.25, r * 6.5 + vWPos.z * 0.25));
    float spray = smoothstep(0.92, 0.26, r + (needles - 0.5) * 0.65);
    float holes = smoothstep(0.24, 0.54, sw_n2(vMUv * 18.0 + vWPos.xz * 0.85));
    if (spray * holes < 0.32) discard;
  ` : '';

  return inject(m, /* glsl */ `
    ${cutCode}
    vec3 p = vWPos, n = normalize(vWNrm);
    float varN = sw_fbm(p.xz * 0.65 + p.y * 0.55);
    float tipGlow = smoothstep(0.35, 0.95, vMUv.y) * 0.28;
    vec3 base = diffuseColor.rgb * (0.66 + 0.62 * varN + tipGlow);
    vec3 vd = normalize(cameraPosition - p);
    float backSun = pow(max(1e-4, dot(-vd, uSunDir)), 2.4) * 0.58;
    float topTransmit = 0.26 + 0.38 * max(0.0, uSunDir.y) * uSunAmt;
    sw_emissive += base * (vec3(0.20, 0.26, 0.15) * topTransmit + vec3(0.48, 0.54, 0.20) * backSun * uSunAmt);
    diffuseColor.rgb = max(base + vec3(0.06, 0.095, 0.025) * max(0.0, abs(n.y)) * uSunAmt, vec3(0.020));
    roughnessFactor = cutout_rough;
    sw_specK = 0.28;
    sw_diffK = 1.22;
  `.replace('cutout_rough', cutout === 'bromeliad' ? '0.42 + 0.12 * varN' : '0.76 + 0.14 * varN'), `sl-flora-v4-${cutout}-${tint.join('-')}`, swayVert);
}
