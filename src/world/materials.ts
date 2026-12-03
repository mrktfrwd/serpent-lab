/**
 * Paleocene Cloud-Forest PBR Materials (Milestone 5 Hyper-Realism Pass — tuned against board_v0.jpg A1-F1)
 *   - Loads 2K CC0 Poly Haven scans + newly baked anatomical head plates & botanical fern/moss atlases
 *   - Shared animated dappled canopy light gobo (CANOPY_GOBO_GLSL) across terrain, bark, flora, snake & croc
 *   - Glossy sky-reflecting standing puddles in the E1 wet-mud constriction clearing
 *   - Botanical pinnate fern texture atlas + normal map & wispy hanging moss garlands
 */
import { Vector4,
  ClampToEdgeWrapping, Color, DoubleSide, ImageBitmapLoader, LinearMipmapLinearFilter, MeshStandardMaterial, NoColorSpace,
  RepeatWrapping, SRGBColorSpace, Texture, TextureLoader, Vector3, type IUniform,
} from 'three';
import { NOISE_GLSL } from './sky';
import { RIVER_CX_GLSL } from '../water/channel';
import { FALLS_GLSL } from '../water/falls_field';
import { WORLD_SDF_GLSL } from './world_bounds';

export const SCAN = {
  tBark: { value: null as Texture | null }, tBarkN: { value: null as Texture | null },
  tMud: { value: null as Texture | null }, tMudN: { value: null as Texture | null },
  tStone: { value: null as Texture | null }, tStoneN: { value: null as Texture | null },
  tHeadPlates: { value: null as Texture | null }, tHeadNor: { value: null as Texture | null },
  tFern: { value: null as Texture | null }, tFernNor: { value: null as Texture | null },
  tMossTuft: { value: null as Texture | null },
  tConifer: { value: null as Texture | null }, tConiferNor: { value: null as Texture | null },
  tBroadleaf: { value: null as Texture | null }, tBroadleafNor: { value: null as Texture | null },
  uScan: { value: 0 } as IUniform<number>,
};

export async function loadScans(anisotropy = 8) {
  const L = new TextureLoader();
  const one = async (file: string, srgb: boolean, wrapS: typeof RepeatWrapping | typeof ClampToEdgeWrapping = RepeatWrapping, wrapT: typeof RepeatWrapping | typeof ClampToEdgeWrapping = RepeatWrapping) => {
    const t = await L.loadAsync(new URL(`tex/${file}`, document.baseURI).href);
    t.wrapS = wrapS;
    t.wrapT = wrapT;
    t.anisotropy = anisotropy;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    return t;
  };
  const [b, bn, m, mn, s, sn, hp, hn, fa, fn, mt, cb, cbn, bb, bbn] = await Promise.all([
    one('bark_diff.jpg', true), one('bark_nor.jpg', false),
    one('mud_diff.jpg', true), one('mud_nor.jpg', false),
    one('stone_diff.jpg', true), one('stone_nor.jpg', false),
    one('head_plates.png', false, ClampToEdgeWrapping, RepeatWrapping),
    one('head_nor.png', false, ClampToEdgeWrapping, RepeatWrapping),
    one('fern_atlas.png', true, ClampToEdgeWrapping, ClampToEdgeWrapping),
    one('fern_nor.png', false, ClampToEdgeWrapping, ClampToEdgeWrapping),
    one('moss_tuft.png', true, ClampToEdgeWrapping, ClampToEdgeWrapping),
    one('conifer_bough_atlas.png', true, ClampToEdgeWrapping, ClampToEdgeWrapping),
    one('conifer_bough_nor.png', false, ClampToEdgeWrapping, ClampToEdgeWrapping),
    one('broadleaf_bough_atlas.png', true, ClampToEdgeWrapping, ClampToEdgeWrapping),
    one('broadleaf_bough_nor.png', false, ClampToEdgeWrapping, ClampToEdgeWrapping),
  ]);
  SCAN.tBark.value = b; SCAN.tBarkN.value = bn;
  SCAN.tMud.value = m; SCAN.tMudN.value = mn;
  SCAN.tStone.value = s; SCAN.tStoneN.value = sn;
  SCAN.tHeadPlates.value = hp; SCAN.tHeadNor.value = hn;
  SCAN.tFern.value = fa; SCAN.tFernNor.value = fn;
  SCAN.tMossTuft.value = mt;
  SCAN.tConifer.value = cb; SCAN.tConiferNor.value = cbn;
  SCAN.tBroadleaf.value = bb; SCAN.tBroadleafNor.value = bbn;
  SCAN.uScan.value = 1;
}

/**
 * Linear RGBA data map (height / tone / cavity / spots) without alpha premultiplication: an <img> upload loses
 * RGB wherever alpha is 0. No flip at upload (glTF UV convention: v = 0 at the top row of the file).
 */
export async function loadDataMap(file: string, anisotropy = 8): Promise<Texture> {
  const bmp = await new ImageBitmapLoader()
    .setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    .loadAsync(new URL(`tex/${file}`, document.baseURI).href);
  const t = new Texture(bmp as unknown as HTMLImageElement);
  t.flipY = false;
  t.premultiplyAlpha = false;
  t.colorSpace = NoColorSpace;
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

export const WORLD = {
  uWaterY: { value: 0 } as IUniform<number>,
  uTime: { value: 0 } as IUniform<number>,
  uSunDir: { value: new Vector3(0.56, 0.44, -0.70).normalize() } as IUniform<Vector3>,
  uSunAmt: { value: 0.90 } as IUniform<number>,
  /** worn game-trail mask over the 84 m terrain (R: trodden 0..1) */
  tTrail: { value: null } as IUniform<Texture | null>,
  /** world-space canopy ground shade (R) & macro canopy-top elevation (G) baked from placed trees */
  tCanopyShade: { value: null } as IUniform<Texture | null>,
  /** walk mode: walker feet (xyz) + 1 when walking -> plants bend away from the body */
  uWalker: { value: new Vector4(0, -100, 0, 0) } as IUniform<Vector4>,
  /** recent canopy-drip impacts: xz and strength in w. Zero while the orbit cameras are up. */
  uDrips: { value: Array.from({ length: 8 }, () => new Vector4(0, -20, 0, 0)) } as IUniform<Vector4[]>,
  /** zoomed-out orbit mode: 0..1 near-lens conifer canopy dissolve so tall crowns never slap across the lens */
  uCamFade: { value: 0 } as IUniform<number>,
};

/** Gently swaying rainforest canopy dappled-sunlight gobo shared by world & creature shaders! */
export const CANOPY_GOBO_GLSL = /* glsl */ `
${RIVER_CX_GLSL}
float sw_canopyGobo(vec3 wp, vec3 sunDir, float t) {
  // Project world position onto canopy plane along incoming sunlight ray
  vec2 proj = wp.xz - sunDir.xz * (wp.y / max(0.32, sunDir.y));
  vec2 sway = vec2(sin(t * 0.42 + proj.y * 0.14), cos(t * 0.36 + proj.x * 0.12)) * 0.26;
  float n1 = sw_n2((proj + sway) * 0.24);
  float n2 = sw_n2((proj - sway * 0.6) * 0.58 + 7.3);
  float dapple = smoothstep(0.24, 0.78, n1 * 0.62 + n2 * 0.38);
  // canopy cover: the river corridor is an open gap (the presets' light, unchanged); under the closed forest canopy
  // direct sun reaches the floor only in sparse sunflecks (walk mode found the forest floor lit like a clearing)
  float cover = smoothstep(6.5, 11.5, abs(wp.x - sl_riverCX(wp.z)) / sqrt(1.0 + sl_riverSlope(wp.z) * sl_riverSlope(wp.z)));
  float fleck = smoothstep(0.58, 0.84, n1 * 0.55 + n2 * 0.45);
  return mix(mix(0.54, 1.18, dapple), mix(0.10, 1.05, fleck), cover);
}
`;

const COMMON_PARS = /* glsl */ `
uniform float uWaterY, uTime, uSunAmt, uCamFade; uniform vec3 uSunDir;
uniform vec4 uDrips[8];
uniform sampler2D tBark, tBarkN, tMud, tMudN, tStone, tStoneN, tFern, tFernNor, tMossTuft, tConifer, tConiferNor, tBroadleaf, tBroadleafNor, tTrail, tCanopyShade;
uniform float uScan;
varying vec3 vWPos; varying vec3 vWNrm; varying vec4 vVCol; varying vec2 vMUv;
#ifndef SW_NOISE
#define SW_NOISE
${NOISE_GLSL}
#endif
${CANOPY_GOBO_GLSL}
${RIVER_CX_GLSL}
${FALLS_GLSL}
${WORLD_SDF_GLSL}
/** still-water level here (upper river, or the plunge pool / lower river below the ledge falls) */
float sl_wy(vec2 xz){ return uWaterY + sl_fallsLevel(xz); }
vec3 sw_nW = vec3(0.0), sw_emissive = vec3(0.0);
float sw_specK = 1.0, sw_diffK = 1.0, sw_gobo = 1.0, sw_dspecK = 1.0;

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
      .replace('#include <common>', `#include <common>\nuniform float uTime; uniform vec4 uWalker;\nvarying vec3 vWPos; varying vec3 vWNrm; varying vec4 vVCol; varying vec2 vMUv;`)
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
      .replace('#include <common>', `#include <common>\nuniform vec4 uWalker;\n${COMMON_PARS}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${body}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n        totalEmissiveRadiance += sw_emissive;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_nW, sw_nW) > 0.1) { normal = normalize((viewMatrix * vec4(sw_nW, 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= sw_gobo;
        reflectedLight.directSpecular = min(reflectedLight.directSpecular * sw_gobo * sw_dspecK, vec3(1.15));
        reflectedLight.indirectDiffuse *= sw_diffK; reflectedLight.indirectSpecular *= sw_specK;`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** Paleocene riverbank & cobble riverbed: tea-amber pebbles, glossy churned mud puddles in E1 clearing, olive moss (A1/E1/F1). */
export function gorgeTerrainMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.0 });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    // Clip cleanly to the sculpted mini-world island perimeter (tucked 0.55 m inside the solid basalt rim shoulder)
    float wSdf = sl_worldSdf(p.xz);
    if (wSdf > 0.55) discard;
    // the step down at the pool walls is drawn by the basalt face mesh (falls.ts); the coarse terrain under it goes
    if (p.z > 17.0 && sl_fallsCliffBand(p.xz) > 0.5) discard;
    float above = p.y - sl_wy(p.xz);
    float mac = sw_fbm(p.xz * 0.14);
    float micro = sw_fbm(p.xz * 0.95 + 4.2);
    float pebble = sw_fbm(p.xz * 2.6 - 1.7);
    float wet = 1.0 - smoothstep(0.08, 0.50 + mac * 0.18, above);
    float dripWet = 0.0;
    for (int i = 0; i < 8; i++) {
      float r = length(p.xz - uDrips[i].xz);
      float blob = uDrips[i].w * (1.0 - smoothstep(0.05, 0.40, r));
      float ring = uDrips[i].w * smoothstep(0.06, 0.11, r) * (1.0 - smoothstep(0.11, 0.22, r));
      dripWet += blob + ring * 0.7;
    }
    wet = clamp(wet + dripWet, 0.0, 1.0);
    float sub = 1.0 - smoothstep(-0.08, 0.06, above);
    float steep = 1.0 - smoothstep(0.52, 0.88, n.y);

    // Churned glossy liquid-mud puddles inside E1 constriction clearing around (-5.7, 4.3)!
    float e1Dist = length(p.xz - vec2(-5.7, 4.3));
    float e1Zone = 1.0 - smoothstep(1.6, 4.8, e1Dist);
    float churn = sw_fbm(p.xz * 3.8 + 1.9);
    float puddle = e1Zone * smoothstep(0.38, 0.64, micro * 0.65 + (1.0 - churn) * 0.45) * smoothstep(0.02, 0.14, above) * smoothstep(0.62, 0.25, above);

    float moss = smoothstep(0.20, 0.88, above) * smoothstep(0.46, 0.82, n.y) * smoothstep(0.24, 0.70, mac * 0.65 + micro * 0.48) * (1.0 - e1Zone * 0.85);

    vec3 nMud = n, nSt = n;
    vec3 sMud = uScan > 0.5 ? sw_tri(tMud, tMudN, p, n, 0.42, mix(1.05, 0.48, wet), nMud) : vec3(1.0);
    vec3 sSt  = uScan > 0.5 ? sw_tri(tStone, tStoneN, p, n, 0.48, mix(0.95, 0.38, wet), nSt) : vec3(1.0);
    float rockMask = clamp(steep * 0.85 + sub * 0.75 + smoothstep(0.54, 0.80, pebble) * 0.45 * (1.0 - e1Zone), 0.0, 1.0);
    sw_nW = normalize(mix(nMud, nSt, rockMask));
    // Standing water puddles level out to mirror-flat liquid sky reflections (E1.jpg!)
    sw_nW = normalize(mix(sw_nW, vec3(0.0, 1.0, 0.0), puddle * 0.92));

    vec3 riverBed = mix(vec3(0.055, 0.036, 0.018), vec3(0.155, 0.102, 0.046), smoothstep(0.28, 0.74, pebble)) * sSt;
    vec3 wetMud = mix(vec3(0.032, 0.024, 0.016), vec3(0.072, 0.054, 0.036), mac) * sMud;
    // Rich dark churned peat mud in E1 clearing
    wetMud = mix(wetMud, vec3(0.026, 0.020, 0.014) * (0.75 + 0.55 * churn), e1Zone * 0.72);
    vec3 oliveMoss = mix(vec3(0.048, 0.078, 0.026), vec3(0.105, 0.148, 0.048), micro) * (0.80 + 0.32 * sMud.g);

    vec3 col = mix(wetMud, riverBed, sub);
    // worn game trail (walk mode): compacted bare earth, no moss, a ragged edge; wet where it runs into the water
    float trail = 0.0;
    {
      vec2 tuv = (p.xz + 42.0) / 84.0;
      float tr = texture2D(tTrail, tuv).r;
      trail = smoothstep(0.25, 0.75, tr + (sw_fbm(p.xz * 3.1) - 0.5) * 0.45) * (1.0 - sub) * step(max(abs(p.x), abs(p.z)), 41.5);
    }
    moss *= 1.0 - trail;
    vec3 trodden = mix(vec3(0.060, 0.044, 0.028), vec3(0.092, 0.070, 0.046), micro) * (0.85 + 0.3 * sMud.r);
    col = mix(col, trodden * mix(1.0, 0.6, wet), trail * 0.85);
    col = mix(col, oliveMoss, moss * (1.0 - wet * 0.68));
    // lower-reach point bar (G1): open grey-ochre sand and gravel with dark basalt cobbles, no moss mat
    float pBar = sl_pointBar(p.xz);
    if (pBar > 0.001) {
      vec3 gravel = mix(vec3(0.105, 0.094, 0.072), vec3(0.205, 0.178, 0.132), smoothstep(0.30, 0.75, pebble)) * sSt;
      float cob = smoothstep(0.56, 0.80, sw_fbm(p.xz * 3.3 + 1.7));
      gravel = mix(gravel, vec3(0.034, 0.035, 0.035) * sSt, cob * 0.75);
      col = mix(col, gravel * mix(1.0, 0.55, wet), pBar * (1.0 - sub));
    }
    // falls basin: the steep walls of the corridor / gully are bedded basalt (strata, joints, moss on the ledges),
    // matching the face mesh, not a smooth 50 deg soil slope
    if (p.z > 17.0) {
      vec4 ff = sl_falls(p.xz);
      float wallK = smoothstep(0.25, 0.7, steep) * smoothstep(17.0, 21.0, p.z) * (1.0 - smoothstep(0.96, 1.0, ff.z) * (1.0 - smoothstep(0.6, 0.85, steep)));
      if (wallK > 0.001) {
        float strata = sw_fbm(vec2(p.y * 2.3, (p.x + p.z) * 0.15));
        // (pass 3) more warp, and the ledge moss below leans on it less: a fract() of height read as ruled contour
        // stripes (alternating rock / moss every ~1.1 m) on the long east bank, view 13, even where the slope is smooth
        float band = smoothstep(0.30, 0.70, fract(p.y * 0.9 + strata * 2.6 + sw_fbm(p.xz * 0.23) * 1.7 + sw_fbm(p.xz * 0.6) * 0.6));
        // joints: warped and patchy (an even comb of dark verticals read as brickwork once the stripes were broken)
        float joint = smoothstep(0.88, 0.97, abs(sin((p.x * 0.74 - p.z * 0.67) * 4.3 + strata * 3.0 + sw_fbm(p.xz * 0.35 + p.y * 0.2) * 4.0)))
                    * smoothstep(0.35, 0.65, sw_fbm(p.xz * 0.21 + vec2(p.y * 0.3, 3.7)));
        vec3 basalt = mix(vec3(0.030, 0.034, 0.036), vec3(0.088, 0.094, 0.092), band * 0.16 + mac * 0.58 + micro * 0.26) * sSt;
        basalt *= 1.0 - joint * 0.40;
        float ledge = smoothstep(0.35, 0.72, n.y) * smoothstep(0.38, 0.70, micro * 0.45 + mac * 0.38 + band * 0.2);
        basalt = mix(basalt, oliveMoss * 0.85, ledge * 0.75 * (1.0 - wet * 0.6));
        col = mix(col, basalt, wallK * (1.0 - sub));
        sw_nW = normalize(mix(sw_nW, nSt, wallK));
        // spray zone: the walls flanking the fall and the pool are kept wet (near-black, glossy) by the mist
        float sprayT = exp(-max(0.0, abs(ff.y) - 3.0) / 3.2) * step(-2.5, ff.x) * (1.0 - smoothstep(6.0, 12.0, ff.x))
                     * (1.0 - smoothstep(-3.0, 0.5, p.y - uWaterY));
        wet = max(wet, sprayT * wallK * 0.9);
      }
    }
    col *= mix(1.0, 0.42, max(wet, puddle * 0.85) * (1.0 - sub * 0.45));
    if (sub > 0.02) {
      float depth = max(0.0, -above);
      float ca = sw_caustic(p.xz + vec2(0.0, -uTime * 0.35), uTime) * exp(-depth * 0.82) * uSunAmt;
      col += vec3(0.24, 0.17, 0.07) * ca * sub * 0.58;
    }
    diffuseColor.rgb = max(col, vec3(0.012));
    float baseRough = mix(mix(0.76, 0.64, moss), 0.13, wet);
    roughnessFactor = mix(baseRough, 0.07, puddle);
    // under the canopy a puddle mirrors mostly dark foliage, not the open overcast sky the env map holds: at eye level
    // the old 3.1x sky gain read as white concrete across the E1 clearing (walk mode)
    sw_specK = mix(mix(0.55, 1.25, wet), 1.35, puddle);
    // horizon occlusion: a low reflection ray sees the dark forest wall, not the open sky in the env map (at eye level
    // every wet bank and the E1 mud read as pale dry sand)
    vec3 sw_Rv = reflect(-normalize(cameraPosition - p), sw_nW);
    sw_specK *= mix(0.12, 1.0, smoothstep(0.12, 0.72, sw_Rv.y));   // sky only above ~40 deg in a forest clearing
    // the sun glint on wet mud / puddles: a soft sheen, not a blown white patch (wet mud is rough at the mm scale)
    sw_dspecK = mix(1.0, 0.32, max(wet, puddle));
    // in the falls gorge the walls close the sky off: wet banks reflect dark rock, not a white rim at the waterline
    if (p.z > 17.0) {
      float wb = wet * (1.0 - sub);
      sw_specK *= mix(1.0, 0.35, wb); sw_dspecK *= mix(1.0, 0.25, wb);
      roughnessFactor = max(roughnessFactor, mix(roughnessFactor, 0.46, wb));   // grazing GGX on a 0.13 band = white rim
    }
    sw_diffK = 0.96;
    sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
    // Soft directional canopy-crown ground shadows & forest-floor occlusion across the entire island!
    {
      vec2 csUv = clamp(vec2((p.x + 176.0) / 224.0, (p.z + 48.0) / 152.0), 0.002, 0.998);
      float treeSh = texture2D(tCanopyShade, csUv).r * (1.0 - sub);
      sw_gobo *= mix(1.0, 0.34, treeSh);
      sw_diffK *= mix(1.0, 0.62, treeSh);
    }
    // Natural mossy-basalt transition right along the outer island cliff brow
    float rimK = smoothstep(-3.2, 0.2, wSdf);
    if (rimK > 0.001) {
      vec3 rimRock = mix(vec3(0.044, 0.048, 0.048), vec3(0.115, 0.120, 0.116), mac) * sSt;
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(rimRock, oliveMoss * 0.85, 0.55), rimK * 0.55);
    }
    // SUBMERGED bed: the water-to-stone interface has almost no specular (n 1.33 -> ~1.5, F0 ~ 0.4 %) and the sun
    // reaching the bed has crossed the water column. The wet-mud sun glint used to stay on under water, so sunlit
    // gaps on the lower-river bed read as glowing orange "flames" through the tannin (outflow view).
    if (sub > 0.02) {
      float dSun = max(0.0, -above) / max(0.25, uSunDir.y);
      sw_gobo *= mix(1.0, exp(-dSun * 0.42), sub);
      sw_dspecK *= mix(1.0, 0.06, sub);
      sw_specK *= mix(1.0, 0.30, sub);
      roughnessFactor = mix(roughnessFactor, 0.6, sub);
    }
  `, 'sl-gorge-terrain-v25');
}

/** Glossy wet-lined craggy volcanic basalt river boulders with velvety olive moss caps (A1/D1/F1). */
export function boulderMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0.0 });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float above = p.y - sl_wy(p.xz);
    float mac = sw_fbm(p.xz * 0.85 + p.y * 0.55);
    float fine = sw_fbm(p.xz * 3.8 + p.y * 3.2);
    float wet = 1.0 - smoothstep(0.16, 0.54 + mac * 0.16, above);
    float moss = smoothstep(0.16, 0.52, above) * smoothstep(0.54, 0.86, n.y) * smoothstep(0.32, 0.68, mac * 0.7 + fine * 0.35);
    vec3 nSt = n;
    vec3 sSt = uScan > 0.5 ? sw_tri(tStone, tStoneN, p, n, 0.78, mix(1.48, 0.72, wet), nSt) : vec3(1.0);
    sw_nW = nSt;
    float edgeHighlight = smoothstep(0.58, 0.88, fine) * (1.0 - wet * 0.35);
    vec3 rock = mix(vec3(0.042, 0.048, 0.048), vec3(0.145, 0.155, 0.152), mac * 0.75 + edgeHighlight * 0.45) * sSt;
    vec3 olive = mix(vec3(0.044, 0.082, 0.024), vec3(0.098, 0.142, 0.042), fine);
    vec3 col = mix(rock, olive, moss * 0.86);
    col *= mix(1.0, 0.36, wet);
    if (above < 0.06) {
      float ca = sw_caustic(p.xz + vec2(0.0, -uTime * 0.35), uTime) * exp(-max(0.0, -above) * 0.88) * uSunAmt;
      col += vec3(0.24, 0.17, 0.06) * ca * (1.0 - smoothstep(-0.08, 0.06, above)) * 0.55;
    }
    diffuseColor.rgb = max(col, vec3(0.012));
    roughnessFactor = mix(mix(0.58, 0.78, moss), 0.22, wet);
    sw_specK = mix(0.85, 1.55, wet);
    sw_diffK = 0.96;
    sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
  `, 'sl-boulder-v6');
}

/**
 * Columnar basalt of the falls face and lip (docs/art/frames/waterfall/W2, W3): near-black and glossy where the spray
 * and seepage keep it wet (beside the sheet, low on the face, along vertical seep streaks), cool dark slate where it
 * dries higher up and away from the water; deep olive moss cushions on the ledge tops and the drier upper face, dark
 * liverwort films on wet verticals. Joint lines between the columns and the strata ledges are darkened (AO-ish).
 */
export function fallsRockMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    vec4 fl = sl_falls(p.xz);
    float wy = sl_wy(p.xz);
    float above = p.y - wy;
    // vertex colour: r = cavity / joint occlusion, g = ledge-top (moss) mask, b = column id
    float cav = clamp(vVCol.r, 0.0, 1.0), ledge = clamp(vVCol.g, 0.0, 1.0), col = vVCol.b;
    float mac = sw_fbm(p.xz * 0.6 + p.y * 0.42 + col * 3.1);
    float fine = sw_fbm(vec2(p.x * 2.3 + p.z * 1.9, p.y * 1.6));
    // wetness: splash line at the pool, spray beside the sheet (stronger low down), vertical seep streaks
    float nearSheet = exp(-max(0.0, abs(fl.y) - 2.0) / 3.6) * step(-2.5, fl.x) * (1.0 - smoothstep(7.0, 12.0, fl.x));
    float spray = nearSheet * mix(0.45, 1.0, smoothstep(-0.5, -4.5, p.y - uWaterY));
    float seep = smoothstep(0.55, 0.8, sw_n2(vec2((p.x - p.z) * 1.3 + col * 7.0, p.y * 0.12))) * smoothstep(0.2, -2.0, p.y - uWaterY);
    float splash = 1.0 - smoothstep(0.25, 0.9 + mac * 0.3, above);
    float wet = clamp(max(max(spray, seep * 0.85), splash) + 0.20, 0.0, 1.0);
    vec3 nSt = n;
    vec3 sSt = uScan > 0.5 ? sw_tri(tStone, tStoneN, p, n, 0.66, mix(1.35, 0.6, wet), nSt) : vec3(1.0);
    sw_nW = nSt;
    vec3 slate = mix(vec3(0.050, 0.054, 0.056), vec3(0.150, 0.156, 0.152), mac * 0.75 + fine * 0.3);
    slate *= 0.86 + 0.28 * fract(col * 13.7);                         // column-to-column tone
    vec3 rock = slate * sSt;
    // moss: ledge tops and up-facing facets, mostly on the drier rock; liverwort film on the wet verticals
    float up = smoothstep(0.45, 0.85, n.y);
    float moss = clamp(max(ledge, up) * smoothstep(0.30, 0.68, mac * 0.7 + fine * 0.4) * (1.0 - spray * 0.55), 0.0, 1.0);
    moss *= smoothstep(0.08, 0.35, above);
    vec3 olive = mix(vec3(0.036, 0.062, 0.020), vec3(0.090, 0.128, 0.040), fine);
    float liver = (1.0 - up) * wet * smoothstep(0.45, 0.75, fine) * 0.55;
    vec3 c = mix(rock, vec3(0.020, 0.032, 0.012), liver);
    c = mix(c, olive, moss * 0.88);
    c *= mix(1.0, 0.40, wet * (1.0 - moss * 0.6));                      // wet basalt goes near-black
    c *= mix(0.42, 1.0, cav);
    if (above < 0.06) {
      float ca = sw_caustic(p.xz + vec2(0.0, -uTime * 0.35), uTime) * exp(-max(0.0, -above) * 0.88) * uSunAmt;
      c += vec3(0.20, 0.15, 0.06) * ca * (1.0 - smoothstep(-0.08, 0.06, above)) * 0.45;
    }
    diffuseColor.rgb = max(c, vec3(0.008));
    roughnessFactor = mix(mix(0.66, 0.80, moss), 0.17, wet * (1.0 - moss * 0.7));
    sw_specK = mix(0.75, 1.5, wet) * mix(0.55, 1.0, cav);
    sw_dspecK = mix(1.0, 0.6, wet);
    sw_diffK = 0.92;
    sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
  `, 'sl-falls-basalt-v3');
}

/**
 * Self-contained Paleocene mini-world basalt escarpment & bedrock keel (diorama.ts):
 *   - Top 0..1.8 m below the rim: dark peaty root-soil horizon & olive forest moss blending seamlessly into terrain
 *   - Cliff face: stratified dark volcanic columnar basalt with weathered slate ledges & olive moss cushions
 *   - Underside keel: deeply shadowed fractured basalt bedrock with subtle cool mist sky-bounce for crisp 3D relief
 */
export function dioramaPlinthMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float cav = clamp(vVCol.r, 0.0, 1.0);
    float ledge = clamp(vVCol.g, 0.0, 1.0);
    float colId = vVCol.b;
    float rimDepth = max(0.0, vMUv.y);

    float mac = sw_fbm(p.xz * 0.16 + p.y * 0.14 + colId * 2.3);
    float fine = sw_fbm(p.xz * 1.15 + p.y * 0.95);
    vec3 nSt = n, nStMac = n, nMd = n;
    vec3 sSt = uScan > 0.5 ? sw_tri(tStone, tStoneN, p, n, 0.42, 1.55, nSt) : vec3(1.0);
    // Large-scale volcanic fracture normals stay razor-sharp even when zoomed out to 200 m (no mipmap muddiness)
    vec3 sStMac = uScan > 0.5 ? sw_tri(tStone, tStoneN, p, n, 0.11, 1.85, nStMac) : vec3(1.0);
    vec3 sMd = uScan > 0.5 ? sw_tri(tMud, tMudN, p, n, 0.44, 1.12, nMd) : vec3(1.0);
    vec3 rockScan = mix(sSt, sStMac, 0.48);
    vec3 nRock = normalize(mix(nSt, nStMac, 0.52));

    // Geological strata bands + fractured volcanic column joints
    float strata = sw_fbm(vec2(p.y * 0.62, (p.x + p.z) * 0.08));
    float band = smoothstep(0.18, 0.82, fract(p.y * 0.42 + strata * 1.8 + mac * 0.9));
    float seam = smoothstep(0.76, 0.94, abs(sin((p.x * 0.36 - p.z * 0.31) * 2.8 + strata * 2.2)));
    float crack = smoothstep(0.64, 0.88, sw_fbm(vec2(p.x * 0.75 + p.z * 0.75, p.y * 1.8)));
    float mineralEdge = smoothstep(0.56, 0.86, fine) * (1.0 - seam);

    vec3 basalt = mix(vec3(0.024, 0.029, 0.032), vec3(0.145, 0.152, 0.148), band * 0.38 + mac * 0.34 + mineralEdge * 0.34) * rockScan;
    basalt *= 0.78 + 0.44 * fract(colId * 13.7);
    basalt *= 1.0 - seam * 0.48 - crack * 0.28;

    // Dark peaty forest topsoil & moss lip right below the forest edge (blends cleanly into gorgeTerrainMaterial)
    float soilBand = 1.0 - smoothstep(0.25, 1.8 + mac * 0.9, rimDepth);
    vec3 peat = mix(vec3(0.028, 0.020, 0.013), vec3(0.068, 0.050, 0.032), mac) * sMd;
    vec3 oliveMoss = mix(vec3(0.042, 0.078, 0.022), vec3(0.112, 0.165, 0.046), fine) * (0.82 + 0.32 * sMd.g);

    float up = smoothstep(0.32, 0.78, n.y);
    float rimMoss = (1.0 - smoothstep(0.08, 1.1, rimDepth)) * smoothstep(0.22, 0.72, n.y);
    float ledgeMoss = clamp(max(ledge * 0.85, up) * smoothstep(0.28, 0.68, mac * 0.6 + fine * 0.45), 0.0, 1.0)
                    * (1.0 - smoothstep(6.0, 16.0, rimDepth));
    float mossMask = clamp(max(rimMoss * 0.92, ledgeMoss * 0.82), 0.0, 0.92);

    vec3 col = mix(basalt, peat, soilBand * 0.82);
    col = mix(col, oliveMoss, mossMask);
    // Subtle dark wet mineral seep bands along mid-cliff strata
    float seep = smoothstep(0.56, 0.80, sw_n2(vec2((p.x - p.z) * 0.22 + colId * 5.0, p.y * 0.05))) * smoothstep(1.6, 5.5, rimDepth) * (1.0 - smoothstep(18.0, 28.0, rimDepth));
    col *= mix(1.0, 0.48, seep * 0.72);
    col *= mix(0.28, 1.0, cav);

    // Subtle cool cloud-sea bounce under the keel so downward basalt facets retain crisp sculptural shading
    float underFac = smoothstep(0.10, -0.65, n.y);
    sw_emissive += vec3(0.024, 0.032, 0.031) * underFac * (0.40 + 0.60 * cav) * (0.65 + 0.35 * uSunAmt);

    sw_nW = normalize(mix(nRock, nMd, soilBand * 0.62));
    diffuseColor.rgb = max(col, vec3(0.009));
    roughnessFactor = mix(mix(0.58, 0.80, mossMask), 0.24, seep * 0.65);
    sw_specK = mix(0.82, 1.38, seep * 0.65) * mix(0.42, 1.0, cav);
    sw_diffK = 0.98;
    sw_gobo = mix(1.0, sw_canopyGobo(p, uSunDir, uTime), soilBand * 0.85);
  `, 'sl-diorama-plinth-v3');
}

/** Hero gnarled cypress bark: deep umber crevices, silver-taupe bark ridges, velvety emerald moss & lichen (A1/B1/C1). */
export function cypressBarkMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.76, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float above = p.y - uWaterY;
    float mac = sw_fbm(p.xz * 0.38 + p.y * 0.28);
    float micro = sw_fbm(p.xz * 1.85 + p.y * 1.35);
    float grain = sw_fbm(vec2(p.x * 2.8 + p.z * 2.8, p.y * 0.72));
    float wet = 1.0 - smoothstep(0.16, 0.72 + mac * 0.18, above);
    float vAo = mix(0.36, 1.0, clamp(vVCol.r, 0.0, 1.0));
    float vMoss = clamp(vVCol.a, 0.0, 1.0);
    vec3 nBk = n;
    vec3 sBk = uScan > 0.5 ? sw_tri(tBark, tBarkN, p, n, 0.66, mix(1.65, 0.92, wet), nBk) : vec3(1.0);
    // Lightweight zero-fetch procedural close-range fibrous bark & bryophyte micro-detail (razor-sharp under C1 skull @ <12 ms!)
    float detailK = 1.0 - smoothstep(1.8, 5.2, length(cameraPosition - p));
    float barkFiber = detailK > 0.01 ? (sw_n2(vec2(p.x * 9.5 + p.z * 9.5, p.y * 28.0)) * 0.6 + sw_n2(p.xz * 26.0 + p.y * 18.0) * 0.4) : 0.5;
    if (detailK > 0.01) {
      sBk *= mix(1.0, 0.74 + 0.52 * barkFiber, detailK * 0.78);
      float fb = (barkFiber - 0.5) * 0.58 * detailK;
      nBk = normalize(nBk + vec3(fb, 0.0, -fb * 0.85));
    }
    sw_nW = nBk;
    float ridge = smoothstep(0.34, 0.74, grain * 0.65 + sBk.r * 0.38);
    vec3 barkGroove = vec3(0.040, 0.030, 0.020) * sBk;
    vec3 barkRidge = mix(vec3(0.130, 0.112, 0.086), vec3(0.228, 0.204, 0.166), mac) * sBk;
    vec3 bark = mix(barkGroove, barkRidge, ridge);
    vec3 lichen = vec3(0.32, 0.36, 0.28) * smoothstep(0.64, 0.84, micro) * 0.42 * smoothstep(0.6, 2.8, above);
    // Rich dark-emerald velvety moss cushions with fine macro bryophyte texture (C1.jpg / B1.jpg!)
    vec3 mossCol = mix(vec3(0.032, 0.072, 0.018), vec3(0.128, 0.192, 0.042), micro * 0.68 + barkFiber * 0.36);
    float mossAmt = clamp((vMoss * 0.92 + smoothstep(0.38, 0.82, n.y) * 0.68) * smoothstep(0.18, 0.66, mac * 0.52 + micro * 0.58) * (1.0 - wet * 0.32), 0.0, 0.95);
    vec3 col = mix(bark + lichen, mossCol, mossAmt);
    col *= mix(1.0, 0.44, wet) * vAo;
    diffuseColor.rgb = max(col, vec3(0.014));
    roughnessFactor = mix(mix(0.70, 0.88, mossAmt), 0.14, wet);
    sw_specK = mix(0.68, 1.85, wet);
    sw_diffK = 1.06;
    sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
  `, 'sl-cypress-bark-v5');
}

/** Weathered copper-brown decaying fallen log (warm tonal accent in F1.jpg). */
export function fallenLogMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.70, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float mac = sw_fbm(p.xz * 0.8 + p.y);
    float wet = 1.0 - smoothstep(0.08, 0.42, p.y - uWaterY);
    float vAo = mix(0.45, 1.0, clamp(vVCol.r, 0.0, 1.0));
    vec3 nBk = n;
    vec3 sBk = uScan > 0.5 ? sw_tri(tBark, tBarkN, p, n, 0.68, 1.22, nBk) : vec3(1.0);
    sw_nW = nBk;
    vec3 copperWood = mix(vec3(0.17, 0.082, 0.038), vec3(0.33, 0.162, 0.072), mac) * sBk;
    vec3 mossCol = vec3(0.056, 0.094, 0.030);
    float moss = smoothstep(0.56, 0.86, n.y) * smoothstep(0.42, 0.74, mac) * 0.58;
    diffuseColor.rgb = max(mix(copperWood, mossCol, moss) * mix(1.0, 0.60, wet) * vAo, vec3(0.016));
    roughnessFactor = mix(0.68, 0.22, wet);
    sw_specK = mix(0.65, 1.40, wet);
    sw_diffK = 1.05;
    sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
  `, 'sl-fallen-log-v5');
}

/** Pale ochre-cream shingled shelf fungi brackets with subtle backlit subsurface glow (F1.jpg). */
export function fungiMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: new Color(0.62, 0.52, 0.36), roughness: 0.54, metalness: 0.0, vertexColors: true });
  return inject(m, /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float vAo = mix(0.40, 1.0, clamp(vVCol.r, 0.0, 1.0));
    float ring = sin(length(p.xz * 26.0) + sw_n2(p.xz * 8.0) * 3.4) * 0.5 + 0.5;
    float rim = smoothstep(0.28, 0.86, ring);
    // pass 3: toned down (read as glowing cream discs in the shade): darker rims, weathered olive-ochre caps
    vec3 base = mix(vec3(0.22, 0.14, 0.075), vec3(0.54, 0.45, 0.30), rim) * (0.78 + 0.22 * max(0.0, n.y)) * vAo;
    vec3 vd = normalize(cameraPosition - p);
    float sss = pow(max(1e-4, dot(-vd, uSunDir)), 2.5) * 0.18 * uSunAmt;
    sw_emissive += base * vec3(0.55, 0.38, 0.18) * sss;
    diffuseColor.rgb = base;
    roughnessFactor = 0.62;
    sw_specK = 0.38;
    sw_diffK = 1.0;
    sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
  `, 'sl-shelf-fungi-v6');
}

/** Prehistoric flora using 2K botanical fern, Metasequoia conifer, broadleaf canopy & moss atlases + backlit SSS! */
export function floraMaterial(
  tint: [number, number, number] = [0.10, 0.16, 0.06],
  cutout: 'solid' | 'fern' | 'moss' | 'moss_cushion' | 'conifer' | 'canopy_broadleaf' | 'bromeliad' | 'litter' | 'horsetail' | 'broadleaf' | 'fern_dense' = 'solid',
): MeshStandardMaterial {
  const isCanopy = cutout === 'conifer' || cutout === 'canopy_broadleaf';
  const m = new MeshStandardMaterial({ color: new Color(...tint), roughness: 0.68, metalness: 0.0, side: DoubleSide });
  // Keep alphaToCoverage off on the MSAA 4x deferred-depth post-process chain (XeGTAO + DoF + fog):
  // fractional A2C sub-sample masks write mixed leaf/sky color with single-sample resolved depth, producing
  // black edge specks and grey bokeh holes; crisp mip-coverage-preserved discard gives 100% color-depth parity!
  const swayVert = (cutout === 'litter' || cutout === 'moss_cushion') ? '' : isCanopy ? /* glsl */ `
    // Gentle breeze sway weighted by crown height & outer tip flex (root near trunk stays locked onto 3D branch!)
    float cFlex = clamp(aCrown.x * 0.75 + aCrown.y * 0.35, 0.0, 1.2);
    float phase = position.x * 0.7 + position.z * 0.6 + position.y * 0.35;
    #ifdef USE_INSTANCING
    phase += instanceMatrix[3][0] * 0.45 + instanceMatrix[3][2] * 0.41;
    #endif
    transformed.x += sin(uTime * 1.15 + phase) * 0.055 * cFlex;
    transformed.z += cos(uTime * 0.90 + phase * 1.25) * 0.038 * cFlex;
    transformed.y += sin(uTime * 1.45 + phase * 0.8) * 0.022 * cFlex;
  ` : /* glsl */ `
    float hFlex = clamp(position.y * 0.55, 0.0, 1.6);
    float phase = position.x * 1.4 + position.z * 1.1;
    #ifdef USE_INSTANCING
    phase += instanceMatrix[3][0] * 0.85 + instanceMatrix[3][2] * 0.75;
    #endif
    transformed.x += sin(uTime * 1.25 + phase) * 0.044 * hFlex * hFlex;
    transformed.z += cos(uTime * 0.95 + phase * 1.3) * 0.028 * hFlex * hFlex;
    // walk mode: stems and fronds part around the walker's body (pushed away horizontally, more toward the tips),
    // instead of the camera passing through the cards
    if (uWalker.w > 0.5) {
      mat4 toW = modelMatrix;
      #ifdef USE_INSTANCING
      toW = modelMatrix * instanceMatrix;
      #endif
      vec3 io = (toW * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 vw = (toW * vec4(transformed, 1.0)).xyz;
      vec2 dxz = vw.xz - uWalker.xz;
      float r = length(dxz);
      float hk = clamp((vw.y - io.y) / 0.9, 0.0, 1.0);
      float reach = (1.0 - smoothstep(0.30, 0.95, r)) * hk * step(vw.y, uWalker.y + 1.9);
      if (reach > 0.001) {
        vec2 pd = dxz / max(r, 1e-3) * 0.42 * reach;
        vec3 push = vec3(pd.x, -0.10 * reach, pd.y);
        transformed += inverse(mat3(toW)) * push;
      }
    }
  `;

  const cutCode = (cutout === 'fern' || cutout === 'fern_dense') ? /* glsl */ `
    // Compute all screen-space derivatives in uniform control flow BEFORE any discard (prevents Metal quad NaNs!)
    vec3 fDPdx = dFdx(vWPos), fDPdy = dFdy(vWPos);
    vec2 fDUdx = dFdx(vMUv), fDUdy = dFdy(vMUv);
    vec2 fPx = (abs(fDUdx) + abs(fDUdy)) * 2048.0;
    float fMip = clamp(log2(max(max(fPx.x, fPx.y), 1.0)), 0.0, 6.0);
    vec4 fTex = texture2D(tFern, vMUv);
    float fAlpha = fTex.a * (1.0 + fMip * 0.14);
    ${cutout === 'fern_dense' ? `
    // forest-floor ferns: a second, lower rank of pinnae half a pinna-spacing along (shaded under the first) fills the
    // gaps, so a dense patch reads as overlapping fronds rather than zebra stripes of black floor between pinnae
    if (fAlpha < 0.44) {
      vec4 f2 = texture2D(tFern, vMUv + vec2(0.0, 0.020));
      float f2a = f2.a * (1.0 + fMip * 0.14);
      if (f2a < 0.44) discard;
      fTex = vec4(f2.rgb * 0.68, f2a);
    }` : 'if (fAlpha < 0.44) discard;'}
    // NaN-proof Gram-Schmidt tangent frame for 2K botanical bipinnate rachis & lateral veins!
    vec3 fn = texture2D(tFernNor, vMUv).xyz * 2.0 - 1.0;
    vec3 fN0 = dot(vWNrm, vWNrm) > 1e-8 ? normalize(vWNrm) : vec3(0.0, 1.0, 0.0);
    float fDet = fDUdx.x * fDUdy.y - fDUdx.y * fDUdy.x;
    vec3 fRawT = (fDPdx * fDUdy.y - fDPdy * fDUdx.y) * (fDet < 0.0 ? -1.0 : 1.0);
    fRawT -= fN0 * dot(fRawT, fN0);
    float fTL2 = dot(fRawT, fRawT);
    if (fTL2 > 1e-8) {
      vec3 T = fRawT * inversesqrt(fTL2);
      vec3 B = cross(fN0, T);
      vec3 fNP = fN0 + (T * fn.x + B * fn.y) * (0.56 * (1.0 - fMip * 0.08));
      sw_nW = dot(fNP, fNP) > 1e-6 ? normalize(fNP) : fN0;
    } else {
      sw_nW = fN0;
    }
    // tint (and per-instance colour) relative to the original bank-fern tint: 1.0 for the bank ferns
    diffuseColor.rgb = fTex.rgb * 1.05 * (diffuseColor.rgb / vec3(0.09, 0.17, 0.05));
    // the atlas is a touch lime for this palette (backlit from below it read neon): pull ~18 % toward its luminance
    diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.30, 0.59, 0.11))), diffuseColor.rgb, 0.82);
    // a raised midrib so an arm's-length frond is a leaf, not a flat card
    float rachis = smoothstep(0.055, 0.0, abs(vMUv.x - 0.5));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.55, 0.85) + vec3(0.01, 0.015, 0.0), rachis * 0.65);
  ` : cutout === 'moss' ? /* glsl */ `
    vec4 mTex = texture2D(tMossTuft, vMUv);
    if (mTex.a < 0.36) discard;
    diffuseColor.rgb = mTex.rgb * 0.90;
  ` : cutout === 'moss_cushion' ? /* glsl */ `
    // Plush low velvety bryophyte moss mound silhouette crowning the hero bough (soft irregular cushion, never spiky grass!)
    float nx = (vMUv.x - 0.5) * 2.0;
    float dome = sqrt(max(0.0, 1.0 - nx * nx));
    float fuzz = sw_fbm(vMUv * vec2(18.0, 12.0) + vWPos.xz * 7.5);
    float hLim = dome * (0.45 + 0.55 * fuzz);
    if (vMUv.y > hLim || dome < 0.08) discard;
    float fine = sw_n2(vMUv * vec2(44.0, 28.0) + vWPos.xz * 14.0);
    diffuseColor.rgb = mix(vec3(0.028, 0.062, 0.016), vec3(0.118, 0.178, 0.038), vMUv.y * 0.65 + fine * 0.45);
  ` : cutout === 'bromeliad' ? /* glsl */ `
    float ax = abs(vMUv.x - 0.5) * 2.0;
    float v = clamp(vMUv.y, 0.0, 1.0);
    float bladeW = pow(max(1.0 - v, 1e-4), 0.62) * smoothstep(0.0, 0.12, v) * 0.95;
    if (ax > bladeW) discard;
  ` : cutout === 'broadleaf' ? /* glsl */ `
    // Aroid (Araceae) leaf: cordate blade with an acuminate drip tip, pale midrib, curving laterals, glossy dark upper
    // face, paler matte underside, a ragged edge, some leaves eaten / torn and browning at the margin. Petioles carry
    // uv.y < 0.
    float leafSeed = sw_h21(floor(vWPos.xz * 1.7) + 3.7);
    if (vMUv.y < -0.5) {
      diffuseColor.rgb *= vec3(1.25, 1.55, 1.05);
    } else {
      vec2 q = vec2((vMUv.x - 0.5) * 2.0, vMUv.y);
      float v = q.y, ax = abs(q.x);
      float f = pow(max(v, 0.0), 0.42) * pow(max(1.0 - v, 0.0), 0.78) / 0.455;
      float hw = min(1.0, f + smoothstep(0.24, 0.0, v) * 0.42);
      float sinus = (1.0 - smoothstep(0.02, 0.12, v)) * (1.0 - smoothstep(0.05, 0.22, ax));
      float edgeN = (sw_n2(vMUv * vec2(11.0, 27.0) + vWPos.xz * 3.0) - 0.5) * 0.07;
      if (ax > hw + edgeN || sinus > 0.5) discard;
      float hole = sw_n2(vMUv * vec2(6.0, 9.0) + leafSeed * 31.0);
      if (leafSeed > 0.62 && hole > 0.83 && ax < hw * 0.85) discard;
      float mid = 1.0 - smoothstep(0.012, 0.03 + 0.03 * (1.0 - v), ax);
      float lat = abs(fract(v * 7.5 - ax * 2.4 + 0.3) - 0.5);
      float lats = smoothstep(0.05, 0.0, lat) * smoothstep(0.04, 0.15, ax) * (1.0 - smoothstep(hw * 0.75, hw * 0.95, ax));
      float mott = sw_fbm(vMUv * vec2(5.0, 8.0) + leafSeed * 9.0);
      vec3 vn = vWNrm * (gl_FrontFacing ? 1.0 : -1.0);
      float under = smoothstep(0.1, -0.2, vn.y);
      vec3 g = diffuseColor.rgb * (0.78 + 0.4 * mott);
      g = mix(g, g * vec3(1.5, 1.75, 1.2), under);
      g = mix(g, g * vec3(1.6, 1.8, 1.1) + vec3(0.02, 0.025, 0.0), mid * 0.75 + lats * 0.25);
      float brown = smoothstep(0.10, 0.0, hw - ax + edgeN) * step(0.45, leafSeed);
      g = mix(g, vec3(0.10, 0.065, 0.025), brown * 0.8);
      diffuseColor.rgb = g;
    }
  ` : cutout === 'horsetail' ? /* glsl */ `
    // Equisetum: jointed, finely ridged stems; at every node a dark toothed sheath over a pale collar (walk-mode scale)
    float seg = vMUv.y * 11.0;
    float f = fract(seg);
    float ridge = 0.5 + 0.5 * cos(vMUv.x * 6.2831 * 12.0);
    float teeth = step(0.5, fract(vMUv.x * 12.0 + 0.25));
    float sheath = (1.0 - smoothstep(0.035, 0.075 + 0.03 * teeth, f));
    float collar = smoothstep(0.075, 0.095, f) * (1.0 - smoothstep(0.10, 0.13, f));
    float rnd = sw_h21(floor(vWPos.xz * 3.0) + floor(seg));
    vec3 g = diffuseColor.rgb * (0.78 + 0.30 * ridge) * (0.88 + 0.22 * rnd) * mix(0.92, 1.08, vMUv.y);
    g = mix(g, vec3(0.020, 0.017, 0.012), sheath * 0.92);
    g = mix(g, vec3(0.30, 0.31, 0.22), collar * 0.55);
    diffuseColor.rgb = g;
  ` : cutout === 'litter' ? /* glsl */ `
    // Tiny irregular mud-soaked decaying forest leaves (dark wet umber, jagged outline -> never bright oval discs!)
    vec2 q = (vMUv - 0.5) * 2.0;
    float jitter = (sw_n2(vMUv * 14.0 + vWPos.xz * 8.0) - 0.5) * 0.34;
    float taper = 1.0 - abs(q.y) * 0.55;
    float leafD = abs(q.x) / max(0.15, taper) * 1.45 + abs(q.y) * 0.62 + jitter;
    if (leafD > 0.92) discard;
    float vein = smoothstep(0.09, 0.0, abs(q.x));
    float rnd = sw_h21(floor(vWPos.xz * 12.0));
    diffuseColor.rgb = mix(vec3(0.032, 0.022, 0.011), vec3(0.068, 0.044, 0.018), rnd) * (0.80 + 0.25 * vein);
  ` : isCanopy ? /* glsl */ `
    // 2K Botanical Bough Atlas (${cutout === 'conifer' ? 'Metasequoia / Bald-Cypress' : 'Paleocene Cloud-Forest Broadleaf'})
    // Compute ALL derivatives in uniform control flow BEFORE any discard so Metal 2x2 quads never produce NaNs!
    vec3 cDPdx = dFdx(vWPos), cDPdy = dFdy(vWPos);
    vec2 cDUdx = dFdx(vMUv), cDUdy = dFdy(vMUv);
    vec2 bPx = (abs(cDUdx) + abs(cDUdy)) * 2048.0;
    float bMip = clamp(log2(max(max(bPx.x, bPx.y), 1.0)), 0.0, 6.5);
    vec4 bTex = texture2D(${cutout === 'conifer' ? 'tConifer' : 'tBroadleaf'}, vMUv);
    // Boost alpha coverage gently at far mip levels (Frostbite/Unreal alpha-mip-preservation) so leaves never thin or fizz
    float bAlpha = bTex.a * (1.0 + bMip * ${cutout === 'conifer' ? '0.26' : '0.22'});
    if (bAlpha < 0.44) discard;

    // NaN-proof Gram-Schmidt 2K tangent-space botanical normal map blended onto baked volumetric crown dome normal!
    // Micro (< 15 m): razor-sharp needle plumes, midribs & tilted leaves; Macro (> 60 m): sculptural 3D crown domes!
    vec3 bn = texture2D(${cutout === 'conifer' ? 'tConiferNor' : 'tBroadleafNor'}, vMUv).xyz * 2.0 - 1.0;
    vec3 domeN = dot(vWNrm, vWNrm) > 1e-8 ? normalize(vWNrm) : vec3(0.0, 1.0, 0.0);
    float cDet = cDUdx.x * cDUdy.y - cDUdx.y * cDUdy.x;
    vec3 cRawT = (cDPdx * cDUdy.y - cDPdy * cDUdx.y) * (cDet < 0.0 ? -1.0 : 1.0);
    cRawT -= domeN * dot(cRawT, domeN);
    float cTL2 = dot(cRawT, cRawT);
    float norAmt = ${cutout === 'conifer' ? '0.58' : '0.72'} * (1.0 - smoothstep(2.5, 6.0, bMip) * 0.55);
    if (cTL2 > 1e-8) {
      vec3 T = cRawT * inversesqrt(cTL2);
      vec3 B = cross(domeN, T);
      vec3 cNP = domeN + (T * bn.x + B * bn.y) * norAmt;
      sw_nW = dot(cNP, cNP) > 1e-6 ? normalize(cNP) : domeN;
    } else {
      sw_nW = domeN;
    }

    // Rich volumetric crown depth AO (vCrown.x), sunlit apex warmth (vCrown.y), and per-cluster micro-variation (vCrown.z)
    // Multiply cleanly with per-instance species tint (diffuseColor.rgb holds material tint * instanceColor)
    float crownAo = clamp(vCrown.x, 0.16, 1.0);
    float crownH  = clamp(vCrown.y, 0.0, 1.0);
    float toneVar = vCrown.z;
    // Macro inter-tree canopy occlusion: lower crowns tucked beside taller emergents sit deeper in humid forest shade!
    vec2 csUv = clamp(vec2((vWPos.x + 176.0) / 224.0, (vWPos.z + 48.0) / 152.0), 0.002, 0.998);
    float localTopY = texture2D(tCanopyShade, csUv).g * 52.0 - 10.0;
    float macroOccl = mix(1.0, 0.56, smoothstep(1.2, 8.5, localTopY - vWPos.y));
    // Slight macro relief variation across the island forest canopy so neighboring stands separate cleanly from 200 m above
    float macroPatch = sw_fbm(vWPos.xz * 0.055 + 3.1);
    vec3 leafCol = bTex.rgb * diffuseColor.rgb * ${cutout === 'conifer' ? '1.34' : '1.40'};
    // Subtle organic shift between deep cool inner forest olive and warm sunlit outer crown-crest foliage
    vec3 crestWarm = leafCol * vec3(1.16, 1.22, 0.90);
    leafCol = mix(leafCol, crestWarm, smoothstep(0.42, 0.96, crownH) * smoothstep(0.46, 0.94, crownAo) * 0.48);
    leafCol *= (0.86 + 0.28 * toneVar) * (0.88 + 0.24 * macroPatch);
    // Deep crown-interior self-occlusion + macro inter-tree occlusion
    float aoCurve = pow(crownAo, 1.32) * macroOccl;
    diffuseColor.rgb = leafCol * mix(0.24, 1.12, aoCurve);
  ` : '';

  const roughExpr = cutout === 'bromeliad'
    ? '0.36 + 0.12 * varN'
    : cutout === 'broadleaf'
      ? '0.34 + 0.16 * varN'
    : cutout === 'canopy_broadleaf'
      ? '0.62 + 0.14 * varN'
    : cutout === 'conifer'
      ? '0.76 + 0.12 * varN'
    : cutout === 'litter'
      ? '0.18 + 0.14 * varN'
      : (cutout === 'fern' || cutout === 'fern_dense')
        ? '0.46 + 0.18 * varN'
        : '0.76 + 0.14 * varN';

  // walk mode: foliage right at the camera dissolves (screen-space dither, so it stays opaque & sorted) -- looking
  // straight down or from a jump the fronds around your legs used to fill the whole view. Ground cover (litter, moss)
  // stays: it IS the ground you are looking at.
  const nearFade = (cutout === 'litter' || cutout === 'moss' || cutout === 'moss_cushion') ? '' : /* glsl */ `
    if (uWalker.w > 0.5) {
      float camD = length(vWPos - cameraPosition);
      // reach grows for what lies BELOW the eye (looking down / mid-jump onto waist-high fronds): ~3 m straight down,
      // ~1.6 m at eye level, so a level view keeps its foreground
      float below = clamp((cameraPosition.y - vWPos.y) / max(camD, 1e-3), 0.0, 1.0);
      below *= below;
      float keep = smoothstep(mix(0.8, 2.0, below), mix(1.65, 3.1, below), camD);
      // the dither pattern walks every frame, so the eye integrates a partly faded frond as translucent, not a screen door
      vec2 dq = gl_FragCoord.xy + 5.588238 * mod(floor(uTime * 60.0), 64.0);
      float ign = fract(52.9829189 * fract(dot(dq, vec2(0.06711056, 0.00583715))));
      if (keep < 0.999 && ign > keep) discard;
    }${isCanopy ? `
    else if (uCamFade > 0.01) {
      // Only dissolve leaves actually grazing the lens (< 2.6 m) so midground crowns never stipple!
      float camD = length(vWPos - cameraPosition);
      float keep = mix(1.0, smoothstep(0.9, 2.6, camD), uCamFade);
      if (keep < 0.999) {
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (ign > keep) discard;
      }
    }` : ''}`;

  const canopyShadeBlock = isCanopy ? /* glsl */ `
    vec3 p = vWPos, n = normalize(sw_nW);
    float varN = sw_fbm(p.xz * 0.42 + p.y * 0.35);
    float aoK = clamp(vCrown.x, 0.16, 1.0);
    vec3 base = diffuseColor.rgb;
    vec3 vd = normalize(cameraPosition - p);
    // Physically grounded backlit subsurface transmission: warm emerald-olive glow when looking UP through sunlit outer
    // foliage toward the sun-break in walk mode, zero washed-out white frost glare on crown crests!
    float backSun = pow(max(1e-4, dot(-vd, uSunDir)), 3.2) * (0.28 * aoK);
    float lookUp = smoothstep(0.10, -0.45, vd.y);
    float sssAmt = (0.06 + 0.26 * lookUp) * aoK * (0.45 + 0.55 * vCrown.y);
    sw_emissive += base * (vec3(0.14, 0.22, 0.08) * sssAmt * 0.38 + vec3(0.32, 0.40, 0.12) * backSun * uSunAmt);
    diffuseColor.rgb = max(base, vec3(0.008));
    roughnessFactor = ${roughExpr};
    // Matte-satin organic foliage specular (eliminates pale chalky silver-white glare on upper sun-facing crowns!)
    sw_specK = ${cutout === 'canopy_broadleaf' ? '0.16' : '0.10'} * mix(0.25, 1.0, aoK);
    sw_dspecK = ${cutout === 'canopy_broadleaf' ? '0.18' : '0.11'} * mix(0.25, 1.0, aoK);
    // Volumetric crown AO attenuates indirect sky bounce inside deep interior crevices -> deep 3D aerial separation!
    sw_diffK = mix(0.44, 1.16, aoK);
    // Upper canopy sits in rich oblique sun-break; lower tucked crowns pick up macro inter-tree shade
    sw_gobo = mix(0.62, 1.16, clamp(vCrown.y * 0.62 + aoK * 0.44, 0.0, 1.0)) * macroOccl;
  ` : /* glsl */ `
    vec3 p = vWPos, n = normalize(vWNrm);
    float varN = sw_fbm(p.xz * 0.65 + p.y * 0.55);
    float tipGlow = smoothstep(0.35, 0.95, vMUv.y) * 0.22;
    vec3 base = diffuseColor.rgb * (0.72 + 0.52 * varN + tipGlow);
    vec3 vd = normalize(cameraPosition - p);
    float backSun = pow(max(1e-4, dot(-vd, uSunDir)), 2.4) * 0.64;
    float topTransmit = 0.24 + 0.36 * max(0.0, uSunDir.y) * uSunAmt;
    sw_emissive += base * (vec3(0.18, 0.25, 0.14) * topTransmit + vec3(0.44, 0.50, 0.24) * backSun * uSunAmt) * ${cutout === 'horsetail' ? '0.45' : '1.0'};
    diffuseColor.rgb = max(base + vec3(0.05, 0.085, 0.022) * max(0.0, abs(n.y)) * uSunAmt, vec3(0.018));
    roughnessFactor = ${roughExpr};
    sw_specK = ${cutout === 'litter' ? '1.65' : (cutout === 'fern' || cutout === 'fern_dense') ? '0.52' : cutout === 'broadleaf' ? '0.42' : '0.28'};
    sw_diffK = 1.18;
    sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
  `;

  const out = inject(m, /* glsl */ `
    ${cutCode}
    ${nearFade}
    ${canopyShadeBlock}
  `, `sl-flora-v14-${cutout}-${tint.join('-')}`, swayVert);
  if (isCanopy) {
    // Pass custom `aCrown = vec3(ao, heightGrad, toneSeed)` cleanly without colliding with Three.js vertexColors / instanceColor
    const base = out.onBeforeCompile;
    out.onBeforeCompile = (s, r) => {
      base.call(out, s, r);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aCrown; varying vec3 vCrown;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n          vCrown = aCrown;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCrown;');
    };
  }
  return out;
}
