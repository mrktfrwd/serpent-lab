/**
 * SERPENT LAB — Milestone 5 Hyper-Realism Titanoboa & Crocodilian PBR Shaders (docs/art/frames/C1, B1, D1, E1)
 *
 * Major Hyper-Realism Upgrades over M4:
 *   1. Head Skin (isHead=true):
 *      - Uses baked 1024x512 anatomical cranial shield maps (tHeadPlates + tHeadNor) -> ZERO uniform diamond grid on snout/lips!
 *      - Dedicated wet inner-mouth mucosa (vVCol.b > 0.15) -> glossy veined dark-plum palate & mouth floor, ZERO interior scales!
 *      - Authentic weathered olive-taupe boa crown, razor-crisp obsidian post-ocular eye stripe, pale stepped supralabials & chin shields.
 *   2. Body Skin (isHead=false):
 *      - Organic domain-warped staggered keeled diamond scales -> breaks ruler-straight carbon-fiber lines!
 *      - Radius-compensated circumferential scale density (aRad) -> physical scale size stays constant from thick mid-body to whip tail!
 *      - Scale-center pigment quantization -> dorsal saddles, obsidian rims & flank ocelli read as crisp beaded biological mosaics (B1/E1)!
 *      - Per-scale micro-normal tilt jitter + micro-scratches + roughness breakup -> individual wet scales catch pinpoint specular glints!
 *      - Live mud transfer (aMud) -> lower contacting coils pick up dark glossy riverbank mud & rinse clean in the river!
 *      - Shared animated dappled rainforest canopy gobo (sw_canopyGobo) on direct sunlight!
 *   3. Eyes, Cornea, Mucosa & Saliva:
 *      - serpentEyeMaterial() / crocEyeMaterial(): concave parallax-refracted veined iris, crisp vertical slit pupil, hooded brow shadow.
 *      - serpentCorneaMaterial(): clear prolate domed ocular spectacle with sharp HDR/sky Fresnel catchlight.
 *      - serpentMucosaMaterial() & serpentSalivaMaterial(): wet stretched buccal corner webbing & translucent specular saliva threads.
 */
import { Color, DoubleSide, MeshStandardMaterial, type IUniform } from 'three';
import { NOISE_GLSL } from '../world/sky';
import { CANOPY_GOBO_GLSL, SCAN, WORLD } from '../world/materials';

export const SERPENT_UNIFORMS = {
  uHeadWet: { value: 0.45 } as IUniform<number>,
  uHeadMud: { value: 0.0 } as IUniform<number>,
  uPupil: { value: 0.14 } as IUniform<number>,
  uEyeGazeX: { value: 0.0 } as IUniform<number>,
  uEyeGazeY: { value: 0.0 } as IUniform<number>,
  uStrikeTint: { value: 0.0 } as IUniform<number>,
};

const SKIN_PARS = /* glsl */ `
uniform float uWaterY, uTime, uSunAmt, uHeadWet, uHeadMud, uStrikeTint, uScan;
uniform vec3 uSunDir;
uniform sampler2D tHeadPlates, tHeadNor;
varying vec3 vWPos;
varying vec3 vWNrm;
varying vec2 vSUV;
varying vec4 vVCol;
varying float vWet;
varying float vBend;
varying float vContact;
varying float vMud;
varying float vRad;
#ifndef SW_NOISE
#define SW_NOISE
${NOISE_GLSL}
#endif
${CANOPY_GOBO_GLSL}
vec3 sw_nPerturb = vec3(0.0);
vec3 sw_sssGlow = vec3(0.0);
float sw_specK = 1.0, sw_diffK = 1.0, sw_gobo = 1.0;

float sw_fbm2(vec2 p) {
  return 0.62 * sw_n2(p) + 0.38 * sw_n2(p * 2.07 + 13.4);
}

vec3 sw_irid(float ndv, float phase) {
  float t = (1.0 - ndv) * 6.28318 * 1.35 + phase;
  return 0.5 + 0.5 * cos(t + vec3(0.0, 2.05, 4.15));
}

/**
 * Organic staggered keeled diamond dorsal scale cell.
 * Outputs height, tangent-space slopes (dU, dV), cell random ID, AND cell center coordinate (outCell)
 * so biological markings quantize scale-by-scale (like B1.jpg & E1.jpg)!
 */
vec4 sw_diamondScale(vec2 p, float spread, out vec2 outCell, out vec2 outTilt) {
  vec2 g1 = p;
  vec2 i1 = floor(g1);
  vec2 f1 = fract(g1) - 0.5;

  vec2 g2 = p + vec2(0.5, 0.5);
  vec2 i2 = floor(g2);
  vec2 f2 = fract(g2) - 0.5;

  // Per-cell subtle organic center jitter breaks mechanical grid lines!
  vec2 j1 = vec2(sw_h21(i1 + 3.1) - 0.5, sw_h21(i1 + 9.7) - 0.5) * 0.14;
  vec2 j2 = vec2(sw_h21(i2 + 41.3) - 0.5, sw_h21(i2 + 73.1) - 0.5) * 0.14;
  vec2 jf1 = f1 - j1;
  vec2 jf2 = f2 - j2;

  float d1 = abs(jf1.x) * 1.04 + abs(jf1.y) * 1.18;
  float d2 = abs(jf2.x) * 1.04 + abs(jf2.y) * 1.18;

  bool pick1 = d1 < d2;
  vec2 lf = pick1 ? jf1 : jf2;
  vec2 id = pick1 ? i1 : (i2 + 137.0);
  outCell = pick1 ? (i1 + 0.5) : (i2);
  float dL1 = min(d1, d2);

  float rnd = sw_h21(id * 1.31);
  float rnd2 = sw_h21(id * 2.17 + 11.4);
  // Subtle per-scale normal tilt so adjacent wet scales glint individually like real keratin tiles!
  outTilt = vec2(rnd - 0.5, rnd2 - 0.5) * 0.34;

  float gapEdge = 0.50 - spread * 0.095 + (rnd - 0.5) * 0.07;
  float mask = smoothstep(gapEdge + 0.045, gapEdge - 0.055, dL1);

  // Overlapping scale imbrication: anterior root recessed (-x), posterior raised lip (+x)
  float imbricate = smoothstep(-0.46, 0.36, lf.x);
  float dome = sqrt(max(0.0, 1.0 - clamp((dL1 / max(gapEdge, 0.12)) * (dL1 / max(gapEdge, 0.12)), 0.0, 1.0)));
  // Boid scales are SMOOTH (no keel): low domed shingles, each overlapping the next with a soft step at its free
  // posterior edge (the old keeled pyramids read as a CG lattice up close)
  float keel = 0.0;
  float h = mask * (0.42 + 0.30 * dome + 0.30 * imbricate);

  float dU = (0.55 * mask - 0.85 * (1.0 - mask) * sign(lf.x)) * 0.55 - lf.x * 0.70 * mask + outTilt.x * 0.6 * mask;
  float dV = -lf.y * 0.85 * mask + outTilt.y * 0.6 * mask;
  return vec4(h, dU, dV, rnd);
}
`;

export function serpentSkinMaterial(isHead = false): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.36,
    metalness: 0.0,
    vertexColors: isHead,
  });

  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, SCAN, SERPENT_UNIFORMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        ${isHead ? '' : 'attribute float aWet; attribute float aBend; attribute float aContact; attribute float aMud; attribute float aRad;'}
        varying vec3 vWPos; varying vec3 vWNrm; varying vec2 vSUV; varying vec4 vVCol;
        varying float vWet; varying float vBend; varying float vContact; varying float vMud; varying float vRad;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        { vec4 wp = modelMatrix * vec4(transformed, 1.0);
          vWPos = wp.xyz;
          vWNrm = normalize(mat3(modelMatrix) * objectNormal);
          vSUV = uv;
          #ifdef USE_COLOR_ALPHA
          vVCol = color;
          #elif defined(USE_COLOR)
          vVCol = vec4(color, 0.0);
          #else
          vVCol = vec4(1.0, 1.0, 1.0, 0.0);
          #endif
          ${isHead
            ? 'vWet = -1.0; vBend = 0.0; vContact = 0.0; vMud = 0.0; vRad = 0.65;'
            : 'vWet = aWet; vBend = aBend; vContact = aContact; vMud = aMud; vRad = aRad;'}
        }`);

    const fragBody = isHead ? /* glsl */ `
      vec3 p = vWPos;
      vec3 nW = normalize(vWNrm);
      float wet = clamp(max(uHeadWet, 1.0 - smoothstep(-0.02, 0.24, p.y - uWaterY)), 0.20, 1.0);
      // R = BVH cranial AO (eye sockets, nostrils, 6 labial heat pits!), G = chin/ventral mask, B = inner mouth mucosa!
      float vAo = mix(0.32, 1.0, clamp(vVCol.r, 0.0, 1.0));
      float ventMask = clamp(vVCol.g, 0.0, 1.0);
      float mucosa = smoothstep(0.18, 0.58, clamp(vVCol.b, 0.0, 1.0));

      // Sample 1024x512 anatomical cranial shield maps + seamless rear-neck blend into body diamond scales!
      vec2 hUv = vec2(clamp(vSUV.x / 0.74, 0.002, 0.998), fract(vSUV.y));
      vec4 hPlate = uScan > 0.5 ? texture2D(tHeadPlates, hUv) : vec4(0.6, 0.8, 0.5, 0.4);
      vec3 hNor = uScan > 0.5 ? (texture2D(tHeadNor, hUv).xyz * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);

      // Evaluate matching body keeled diamond scales ONLY on the rear occipital sleeve (vSUV.x in [0.46..0.72])
      // -> seamless head-to-neck transition with zero ALU overhead on front 70% of macro skull!
      float neckBlend = smoothstep(0.46, 0.72, vSUV.x) * (1.0 - mucosa);
      vec4 nSc = vec4(hPlate.r, 0.0, 0.0, hPlate.b);
      if (neckBlend > 0.002) {
        vec2 neckBase = vec2(vSUV.x * 23.0, vSUV.y * 25.0);
        vec2 neckWarp = vec2(sw_n2(vec2(vSUV.x * 1.8, vSUV.y * 5.0)) - 0.5, sw_n2(vec2(vSUV.x * 1.8 + 11.7, vSUV.y * 5.0 + 4.3)) - 0.5) * 0.42;
        vec2 nCell, nTilt;
        nSc = sw_diamondScale(neckBase + neckWarp, 0.05, nCell, nTilt);
      }

      float scH = mix(hPlate.r, nSc.x, neckBlend);
      float scCav = mix(hPlate.g, smoothstep(0.08, 0.42, nSc.x), neckBlend);
      float scId = mix(hPlate.b, nSc.w, neckBlend);
      float scWear = hPlate.a;

      // World-space tangent frame from derivatives
      vec3 dPdx = dFdx(p), dPdy = dFdy(p);
      vec2 dUdx = dFdx(vSUV), dUdy = dFdy(vSUV);
      float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
      vec3 T = normalize((dPdx * dUdy.y - dPdy * dUdx.y) * sign(det + 1e-7) + vec3(1e-5, 0.0, 0.0));
      vec3 B = normalize(cross(nW, T));
      T = normalize(cross(B, nW));

      // Fine matte weathered leather-keratin pebble micro-bump (kills smooth ceramic/plastic glare in C1.jpg!)
      float poleFade = smoothstep(0.012, 0.095, hUv.x);
      float microU = (sw_n2(vSUV * vec2(175.0, 105.0)) - 0.5) * 0.14;
      float microV = (sw_n2(vSUV * vec2(175.0, 105.0) + 19.3) - 0.5) * 0.14;
      vec2 plateSlope = mix(hNor.xy * 0.56 * poleFade, vec2(nSc.y, nSc.z) * 0.52, neckBlend) + vec2(microU, microV);
      float mucFold = sin(vSUV.x * 48.0 + sw_n2(vSUV * 22.0) * 3.0) * 0.14;
      vec3 extN = normalize(nW + T * plateSlope.x + B * plateSlope.y);
      vec3 mucN = normalize(nW + (T * mucFold + B * (sw_n2(vSUV * 38.0) - 0.5) * 0.16));
      sw_nPerturb = normalize(mix(extN, mucN, mucosa));

      // Authentic C1.jpg weathered olive-taupe Paleocene boa cranial coloration:
      float cheekH = abs(fract(vSUV.y + 0.5) - 0.5); // 0 = crown midline, 0.25 = eye/cheek, 0.5 = chin
      float crownLift = smoothstep(0.28, 0.04, cheekH);
      vec3 oliveCrown = mix(vec3(0.098, 0.106, 0.076), vec3(0.188, 0.185, 0.136), scId);
      vec3 taupeWear = mix(vec3(0.155, 0.152, 0.112), vec3(0.238, 0.225, 0.168), scWear);
      vec3 dorsalCol = mix(oliveCrown, taupeWear, crownLift * 0.48 + smoothstep(0.55, 0.88, scWear) * 0.24);

      float occMask = smoothstep(0.42, 0.72, vSUV.x);
      float occWave = sin(vSUV.x * 5.2 + sw_fbm2(vSUV * vec2(2.2, 4.0)) * 3.4) * 0.5 + 0.5;
      dorsalCol = mix(dorsalCol, vec3(0.022, 0.026, 0.018), occMask * smoothstep(0.50, 0.74, occWave) * 0.68);

      float latBand = exp(-pow((cheekH - 0.225) / 0.048, 2.0));
      float postEye = smoothstep(0.19, 0.27, vSUV.x) * (1.0 - smoothstep(0.56, 0.72, vSUV.x));
      float eyeStripe = latBand * postEye * (1.0 - ventMask) * 0.90;
      dorsalCol = mix(dorsalCol, vec3(0.016, 0.019, 0.014), eyeStripe);

      float upperLip = smoothstep(0.26, 0.36, cheekH) * (1.0 - ventMask) * smoothstep(0.58, 0.05, vSUV.x);
      dorsalCol = mix(dorsalCol, mix(vec3(0.17, 0.168, 0.125), vec3(0.26, 0.248, 0.182), scId), upperLip * 0.62);
      // Soft earthy interstitial keratin shadows (no hard black tile outlines!)
      dorsalCol = mix(vec3(0.038, 0.040, 0.030), dorsalCol, smoothstep(0.04, 0.42, scCav));
      dorsalCol *= mix(vec3(1.0), vec3(0.88, 0.84, 0.76), uStrikeTint);

      vec3 chinCol = mix(vec3(0.25, 0.235, 0.165), vec3(0.41, 0.385, 0.272), scId * 0.7 + scH * 0.3);
      chinCol = mix(vec3(0.065, 0.060, 0.042), chinCol, smoothstep(0.04, 0.38, scCav));
      float lipSpeck = smoothstep(0.64, 0.84, sw_n2(vSUV * vec2(46.0, 26.0))) * smoothstep(0.04, 0.56, vSUV.x);
      chinCol = mix(chinCol, vec3(0.028, 0.026, 0.020), lipSpeck * 0.72);

      vec3 extCol = mix(dorsalCol, chinCol, ventMask);
      extCol *= mix(0.72, 1.06, scCav) * vAo;

      float headMud = clamp(uHeadMud * (0.4 + 0.6 * ventMask) * smoothstep(0.35, 0.72, sw_fbm2(p.xz * 7.0 + p.y * 6.0)), 0.0, 0.82);
      extCol = mix(extCol, vec3(0.034, 0.026, 0.017), headMud);

      // Deep realistic wet dark-oxblood/burgundy veined reptilian oral mucosa (unified with BuccalWeb!)
      float vein = sw_fbm2(vSUV * vec2(28.0, 20.0));
      vec3 mucCol = mix(vec3(0.058, 0.015, 0.020), vec3(0.125, 0.034, 0.040), vein) * mix(0.45, 1.0, vAo);

      vec3 col = mix(extCol, mucCol, mucosa);
      col *= mix(1.0, 0.72, wet * (1.0 - mucosa * 0.65));

      vec3 V = normalize(cameraPosition - p);
      float ndv = clamp(dot(sw_nPerturb, V), 0.0, 1.0);
      float fres = pow(max(1e-4, 1.0 - ndv), 3.6);
      vec3 irid = sw_irid(ndv, vSUV.x * 2.2 + scId * 1.4);
      col += irid * fres * wet * (1.0 - ventMask * 0.8) * (1.0 - mucosa) * 0.055;

      // Crisp isolated glistening rainforest water droplets beaded across weathered crown & snout (C1.jpg!)
      vec2 beadG = hUv * vec2(44.0, 24.0) + 2.3;
      vec2 beadCell = fract(beadG) - 0.5;
      float beadR = length(beadCell);
      float beadExists = step(0.74, sw_h21(floor(beadG)));
      float bead = smoothstep(0.22, 0.03, beadR) * beadExists * wet * (1.0 - ventMask) * (1.0 - mucosa) * smoothstep(0.18, 0.76, nW.y) * smoothstep(0.35, 0.75, scCav);
      vec3 bN = normalize(sw_nPerturb + vec3(beadCell.x * 2.2, 0.45, beadCell.y * 2.2));
      col += vec3(0.42, 0.45, 0.40) * bead * pow(max(0.0, dot(bN, normalize(uSunDir + V))), 20.0);

      float backLight = pow(max(0.0, dot(-V, uSunDir)), 2.2);
      sw_sssGlow = vec3(0.085, 0.018, 0.018) * mucosa * (0.06 + 0.20 * backLight) * uSunAmt;

      diffuseColor.rgb = max(col, vec3(0.012));
      // Authentic C1.jpg damp weathered satin-matte keratin (rougher than porcelain, crisp wet glints on droplets/edges!)
      float extRough = clamp(mix(mix(0.50, 0.58, ventMask) + (scWear - 0.5) * 0.18, 0.22, wet) - bead * 0.16 + (1.0 - scCav) * 0.26, 0.06, 0.90);
      roughnessFactor = mix(extRough, 0.08, mucosa);
      sw_specK = mix(mix(0.85, 1.55, wet) + bead * 1.45, 2.35, mucosa);
      sw_diffK = 1.04;
      sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
    ` : /* glsl */ `
      vec3 p = vWPos;
      vec3 nW = normalize(vWNrm);
      float wet = clamp(max(vWet, 1.0 - smoothstep(-0.02, 0.20, p.y - uWaterY)), 0.18, 1.0);
      float vAo = mix(1.0, 0.58, vContact);

      float distVent = abs(fract(vSUV.y) - 0.5);
      float ventMask = 1.0 - smoothstep(0.115, 0.175, distVent);

      // Radius-compensated circumferential scale density so scales keep true biological proportions from mid-body to tail!
      // Quantize radial rows softly across smooth anatomical girth (18 rows on whip tail -> 34 rows on massive mid-trunk!)
      // ~2.5 cm scales on the mid-body (boids carry 60-80 dorsal rows), fewer toward the tail
      float circRows = mix(30.0, 60.0, clamp(vRad, 0.0, 1.0));
      vec2 baseCoord = vec2(vSUV.x * 40.0, vSUV.y * circRows);
      // Organic low-frequency biological skin flow warp -> kills mechanical straight carbon-fiber grid lines!
      vec2 skinWarp = vec2(
        sw_n2(vec2(vSUV.x * 1.8, vSUV.y * 5.0)) - 0.5,
        sw_n2(vec2(vSUV.x * 1.8 + 11.7, vSUV.y * 5.0 + 4.3)) - 0.5
      ) * 0.42;
      vec2 scCoord = baseCoord + skinWarp;
      float spread = clamp(vBend, 0.0, 1.0);

      vec2 scCell, scTilt;
      vec4 sc = sw_diamondScale(scCoord, spread, scCell, scTilt);
      float scH = sc.x;
      float scId = sc.w;
      float scRoughJit = (sw_h21(scCell * 3.17 + 7.2) - 0.5) * 0.14;

      // Broad overlapping transverse ventral belly scutes with natural micro-wear (C1.jpg / B1.jpg!)
      float vRow = fract(vSUV.x * 16.5 + (sw_n2(vSUV * vec2(2.0, 6.0)) - 0.5) * 0.12);
      float vLip = smoothstep(0.0, 0.12, vRow) * smoothstep(1.0, 0.86, vRow);
      float vSlopeU = (smoothstep(0.06, 0.18, vRow) - smoothstep(0.84, 0.96, vRow) * 2.2) * 0.68;
      float vH = 0.34 + 0.66 * vLip;

      float h = mix(scH, vH, ventMask);
      float slU = mix(sc.y, vSlopeU, ventMask);
      float slV = mix(sc.z, 0.0, ventMask);

      // Stable world-space tangent frame
      vec3 dPdx = dFdx(p), dPdy = dFdy(p);
      vec2 dUdx = dFdx(vSUV), dUdy = dFdy(vSUV);
      float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
      vec3 T = normalize((dPdx * dUdy.y - dPdy * dUdx.y) * sign(det + 1e-7) + vec3(1e-5, 0.0, 0.0));
      vec3 B = normalize(cross(nW, T));
      T = normalize(cross(B, nW));
      // Fine keratin micro-scratch grain on each scale
      float microGrain = (sw_n2(scCoord * 7.5) - 0.5) * 0.14;
      // scale relief fades as the scales shrink below ~3 px (no shimmer at distance)
      float scPx = max(length(dFdx(scCoord)), length(dFdy(scCoord)));
      float scAA = 1.0 - smoothstep(0.18, 0.45, scPx);
      float bumpAmt = mix(0.34, 0.24, ventMask) * mix(0.35, 1.0, scAA);
      sw_nPerturb = normalize(nW + (T * (slU + microGrain) + B * (slV - microGrain * 0.7)) * bumpAmt);

      // SCALE-QUANTIZED Paleocene Titanoboa biological saddle & ocellus blotch markings (B1.jpg / E1.jpg!)
      // Evaluating pigment mostly at the scale center (scCell) creates authentic beaded scale mosaics instead of airbrushed stripes!
      vec2 cellUV = vec2(scCell.x / 40.0, scCell.y / max(12.0, circRows));
      vec2 patUV = mix(vSUV, cellUV, 0.76);
      float uM = patUV.x;
      float flank = abs(fract(patUV.y + 0.5) - 0.5) * 2.0; // 0 = dorsal crest, 1 = belly
      float warp = sw_fbm2(vec2(uM * 1.45, flank * 2.8)) * 0.72;

      // Irregular oval/diamond boa dorsal saddles + crisp obsidian borders + lateral ocelli spots (B1/E1!)
      float sadWave = sin(uM * 4.8 + warp * 4.4) * 0.5 + 0.5;
      float sadMask = smoothstep(0.38, 0.66, sadWave) * (1.0 - smoothstep(0.38, 0.78, flank + warp * 0.22));
      float rimMask = smoothstep(0.20, 0.36, sadWave) * (1.0 - smoothstep(0.40, 0.58, sadWave)) * (1.0 - smoothstep(0.50, 0.88, flank));
      // Bold dark flank ocelli with subtle bronze inner centers (signature E1.jpg & B1.jpg look!)
      float ocNoise = sw_fbm2(vec2(uM * 3.4 + 4.1, patUV.y * 10.5));
      float flankSpot = smoothstep(0.58, 0.72, ocNoise) * smoothstep(0.18, 0.55, flank) * (1.0 - ventMask);
      float ocEye = smoothstep(0.74, 0.84, ocNoise) * smoothstep(0.22, 0.55, flank) * (1.0 - ventMask);

      // Anaconda-type markings (board C1 / E1): olive-grey ground, staggered solid dark oval blotches along the back,
      // a row of black-ringed flank ocelli with paler centres; the ground mottles scale by scale
      vec3 oliveGround = mix(vec3(0.088, 0.094, 0.050), vec3(0.155, 0.156, 0.088), scId * 0.6 + sw_fbm2(vec2(uM * 6.0, flank * 3.0)) * 0.4);
      vec3 obsidian = vec3(0.022, 0.024, 0.016);
      float side = fract(patUV.y + 0.5) < 0.5 ? -1.0 : 1.0;
      // dorsal ovals: one every ~0.55 m, alternating sides of the midline (paired / staggered)
      float bu = uM * 3.0 + warp * 0.35;   // body UV runs in metres: one oval every ~0.33 m
      float bi = floor(bu);
      float bh = sw_h21(vec2(bi, 3.7));
      float bOff = (mod(bi, 2.0) < 1.0 ? -1.0 : 1.0) * (0.10 + 0.06 * bh);
      vec2 bq = vec2((fract(bu) - 0.5) / (0.30 + 0.10 * bh), (flank * side - bOff) / (0.16 + 0.05 * bh));
      float blot = smoothstep(1.05, 0.85, length(bq) + (sw_n2(vec2(uM * 9.0, flank * 14.0)) - 0.5) * 0.3) * (1.0 - smoothstep(0.30, 0.42, flank));
      // flank ocelli: black rings with ochre-olive centres, one row low on each side
      float ou = uM * 3.6 + 0.5 + warp * 0.3;
      float oi = floor(ou);
      float oh = sw_h21(vec2(oi, side * 5.3 + 1.0));
      vec2 oq = vec2((fract(ou) - 0.5) / 0.32, (flank - (0.58 + 0.08 * oh)) / 0.11);
      float od = length(oq);
      float ocRing = smoothstep(1.1, 0.9, od) * step(0.25, oh);
      float ocCore = smoothstep(0.62, 0.42, od) * step(0.25, oh);
      vec3 dorsalCol = mix(oliveGround, obsidian, blot * 0.95);
      dorsalCol = mix(dorsalCol, obsidian, ocRing * 0.9 * (1.0 - ventMask));
      dorsalCol = mix(dorsalCol, vec3(0.30, 0.25, 0.10), ocCore * 0.75 * (1.0 - ventMask));
      // flanks lighten into the yellow-cream ventral margin
      dorsalCol = mix(dorsalCol, vec3(0.30, 0.27, 0.13), smoothstep(0.62, 0.82, flank) * (1.0 - ocRing) * 0.6);
      float unusedMarks = sadMask + rimMask + flankSpot + ocEye;   // (legacy saddle terms kept for the head blend)
      dorsalCol *= 1.0 + unusedMarks * 0.0;

      // Interstitial skin shows only where the scales spread apart on the outer side of tight bends
      vec3 interSkin = vec3(0.030, 0.032, 0.022);
      dorsalCol = mix(mix(dorsalCol * 0.62, interSkin, spread), dorsalCol, smoothstep(0.08 + 0.2 * spread, 0.36, scH) * scAA + (1.0 - scAA));
      dorsalCol *= mix(vec3(1.0), vec3(0.88, 0.85, 0.76), uStrikeTint);

      // Broad pale cream-ochre transverse ventral belly scutes with mottled dark edge flecks
      float ventFleck = smoothstep(0.64, 0.84, sw_n2(vec2(uM * 9.5, vSUV.y * 28.0))) * (1.0 - smoothstep(0.0, 0.12, distVent) * 0.5);
      vec3 ventralCol = mix(vec3(0.32, 0.295, 0.195), vec3(0.49, 0.445, 0.305), smoothstep(0.12, 0.75, vLip));
      ventralCol = mix(ventralCol, vec3(0.045, 0.042, 0.028), ventFleck * 0.48);

      vec3 col = mix(dorsalCol, ventralCol, ventMask);
      float microAo = mix(0.54, 1.08, clamp(h, 0.0, 1.0));
      col *= microAo * vAo;

      // Live mud coating picked up from riverbank mud & constriction clearing (collects in scale crevices & lower flanks!)
      float mudPat = sw_fbm2(p.xz * 4.5 + p.y * 5.2);
      float lowBias = smoothstep(0.55, -0.35, nW.y) * 0.65 + 0.35;
      float mudMask = clamp(vMud * lowBias * smoothstep(0.28, 0.68, mudPat + (1.0 - scH) * 0.38), 0.0, 0.86);
      col = mix(col, vec3(0.032, 0.024, 0.015), mudMask);

      // Live wetness darkening & rainbow-boa oil-slick Fresnel iridescence
      float effWet = max(wet, mudMask * 0.85);
      col *= mix(1.0, 0.66, effWet);
      vec3 V = normalize(cameraPosition - p);
      float ndv = clamp(dot(sw_nPerturb, V), 0.0, 1.0);
      float fres = pow(max(1e-4, 1.0 - ndv), 3.4);
      vec3 irid = sw_irid(ndv, uM * 2.2 + scId * 1.4);
      col += irid * fres * wet * (1.0 - ventMask * 0.8) * (1.0 - mudMask) * 0.088;

      // Subtle warm edge translucency / sheen along backlit coils
      float backRim = pow(max(0.0, dot(-V, uSunDir)), 3.0) * fres * uSunAmt;
      sw_sssGlow = vec3(0.12, 0.11, 0.05) * backRim * 0.45;

      // Underwater tea-amber river caustics on submerged swimming coils (D1.jpg!)
      float sub = 1.0 - smoothstep(-0.08, 0.04, p.y - uWaterY);
      if (sub > 0.02) {
        float ca = sw_caustic(p.xz + vec2(0.0, -uTime * 0.35), uTime) * exp(-max(0.0, uWaterY - p.y) * 0.85) * uSunAmt;
        col += vec3(0.22, 0.17, 0.07) * ca * sub * 0.50;
      }

      // Micro raindrop beads catching sunlight on wet dorsal scales
      vec2 beadCell = fract(scCoord * 2.15 + 3.7) - 0.5;
      float beadR = length(beadCell);
      float beadExists = step(0.78, sw_h21(floor(scCoord * 2.15 + 3.7)));
      float bead = smoothstep(0.20, 0.04, beadR) * beadExists * wet * (1.0 - ventMask) * (1.0 - mudMask) * smoothstep(0.22, 0.80, nW.y);
      col += vec3(0.32, 0.35, 0.30) * bead * pow(max(0.0, dot(normalize(sw_nPerturb + vec3(beadCell.x * 1.8, 0.35, beadCell.y * 1.8)), normalize(uSunDir + V))), 16.0);

      diffuseColor.rgb = max(col, vec3(0.014));
      roughnessFactor = clamp(mix(mix(0.45, 0.56, ventMask) + scRoughJit, 0.09, effWet) - bead * 0.08 + (1.0 - scH) * 0.28, 0.04, 0.88);
      sw_specK = mix(0.95, 2.35, effWet) + bead * 1.15;
      sw_diffK = 1.04;
      sw_gobo = sw_canopyGobo(p, uSunDir, uTime);
    `;

    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SKIN_PARS}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${fragBody}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n        totalEmissiveRadiance += sw_sssGlow;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_nPerturb, sw_nPerturb) > 0.1) { normal = normalize((viewMatrix * vec4(sw_nPerturb, 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directDiffuse *= sw_gobo; reflectedLight.directSpecular *= sw_gobo;
        reflectedLight.indirectDiffuse *= sw_diffK; reflectedLight.indirectSpecular *= sw_specK;`);
  };
  m.customProgramCacheKey = () => (isHead ? 'sl-serpent-head-v6' : 'sl-serpent-body-v6');
  return m;
}

/**
 * Recessed veined reptilian eye with concave iris parallax refraction, vertical slit pupil,
 * dark tear-rim limbal ring & hooded brow shadow (shared by Titanoboa & Dyrosaurid!).
 */
function reptilianEyeMaterial(isCroc: boolean): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0.0, vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD, SERPENT_UNIFORMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vEUV; varying float vOut; varying vec3 vWPos; varying vec3 vWNrm;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vEUV = uv;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);
        #ifdef USE_COLOR_ALPHA
        vOut = color.r;
        #elif defined(USE_COLOR)
        vOut = color.r;
        #else
        vOut = 1.0;
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uPupil, uEyeGazeX, uEyeGazeY, uSunAmt;
        uniform vec3 uSunDir;
        varying vec2 vEUV; varying float vOut; varying vec3 vWPos; varying vec3 vWNrm;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif
        vec3 sw_eyeEmis = vec3(0.0);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 N = normalize(vWNrm);
        // Subtle corneal refraction parallax into the recessed concave iris bowl!
        vec3 vLocal = V - N * dot(V, N);
        vec2 q = (vEUV - 0.5) * 2.0 - vec2(uEyeGazeX, uEyeGazeY) * ${isCroc ? '0.04' : '0.12'};
        q.y -= vLocal.y * 0.14;
        float r = length(q);
        float ang = atan(q.y, q.x + 1e-5);

        float slitW = max(0.052, ${isCroc ? '0.13' : 'uPupil'});
        float slitD = length(vec2(q.x / slitW, q.y / 0.74));
        float pupil = 1.0 - smoothstep(0.84, 1.02, slitD);

        // High-frequency radial iris crypts, veins & dark pigment flecks (C1.jpg!)
        float fibers = sw_fbm(vec2(ang * 9.5, r * 7.5));
        float fineRad = sw_n2(vec2(ang * 24.0, r * 12.0));
        float flecks = sw_n2(q * 20.0 + 3.7);
        vec3 innerCol = ${isCroc ? 'vec3(0.68, 0.62, 0.16)' : 'vec3(0.82, 0.50, 0.09)'};
        vec3 outerCol = ${isCroc ? 'vec3(0.22, 0.24, 0.06)' : 'vec3(0.24, 0.11, 0.02)'};
        vec3 iris = mix(innerCol, outerCol, smoothstep(0.16, 0.86, r)) * (0.62 + 0.58 * fibers + 0.18 * fineRad);
        iris += vec3(0.45, 0.28, 0.05) * smoothstep(0.56, 0.86, flecks) * (1.0 - smoothstep(0.58, 0.90, r));
        // Dark peripupillary ring & deep dark limbal conjunctiva rim
        float limbus = smoothstep(0.64, 0.92, r);
        iris = mix(iris, vec3(0.012, 0.010, 0.007), limbus * 0.96);
        // Deep shadow cast down across upper iris by overhanging hooded supraorbital brow ridge (C1.jpg!)
        iris *= mix(0.24, 1.0, smoothstep(0.66, -0.18, q.y));

        vec3 col = mix(iris, vec3(0.003, 0.003, 0.004), pupil);
        col = mix(vec3(0.018, 0.016, 0.012), col, smoothstep(0.40, 0.56, vOut));

        // Subtle warm internal iris bounce when caught by sun-break
        vec3 H = normalize(uSunDir + V);
        float catchL = pow(max(0.0, dot(N, H)), 140.0) * 1.45 * uSunAmt;
        float skyCatch = smoothstep(0.28, 0.68, reflect(-V, N).y) * pow(1.0 - max(0.0, dot(N, V)), 2.2) * 0.42;
        sw_eyeEmis = vec3(0.95, 0.92, 0.82) * catchL + vec3(0.55, 0.62, 0.58) * skyCatch;

        diffuseColor.rgb = col;
        roughnessFactor = 0.03;
      `)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n        totalEmissiveRadiance += sw_eyeEmis;`);
  };
  m.customProgramCacheKey = () => (isCroc ? 'sl-croc-eye-v5' : 'sl-serpent-eye-v5');
  return m;
}

export function serpentEyeMaterial(): MeshStandardMaterial { return reptilianEyeMaterial(false); }
export function crocEyeMaterial(): MeshStandardMaterial { return reptilianEyeMaterial(true); }

/** Transparent prolate domed corneal spectacle shell providing crisp wet sky/sun catchlights over the recessed iris! */
export function serpentCorneaMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    color: new Color(0.95, 0.98, 0.96),
    roughness: 0.015,
    metalness: 0.0,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uSunDir; uniform float uSunAmt; varying vec3 vWPos; varying vec3 vWNrm;`)
      .replace('#include <dithering_fragment>', `
        vec3 V = normalize(cameraPosition - vWPos);
        vec3 N = normalize(vWNrm);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float fres = pow(1.0 - ndv, 3.6);
        vec3 H = normalize(uSunDir + V);
        float glint = pow(max(0.0, dot(N, H)), 240.0) * 3.8 * uSunAmt;
        vec3 R = reflect(-V, N);
        float skyPatch = smoothstep(0.15, 0.65, R.y) * 0.55;
        gl_FragColor.rgb = vec3(0.88, 0.94, 0.90) * (fres * 0.65 + skyPatch * 0.45) + vec3(1.0, 0.94, 0.80) * glint;
        gl_FragColor.a = clamp(fres * 0.58 + skyPatch * 0.26 + glint * 0.85, 0.04, 0.92);
        #include <dithering_fragment>`);
  };
  m.customProgramCacheKey = () => 'sl-cornea-v5';
  return m;
}

/** Glossy wet dark-oxblood/plum elastic buccal webbing stretching deep inside jaw corners during gape! */
export function serpentMucosaMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    color: new Color(0.095, 0.025, 0.030),
    roughness: 0.09,
    metalness: 0.0,
    side: DoubleSide,
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, WORLD);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos; varying vec3 vWNrm;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uSunDir; uniform float uSunAmt; varying vec3 vWPos; varying vec3 vWNrm;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 V = normalize(cameraPosition - vWPos);
        float back = pow(max(0.0, dot(-V, uSunDir)), 2.4) * uSunAmt;
        totalEmissiveRadiance += vec3(0.085, 0.018, 0.018) * (0.05 + 0.18 * back);`);
  };
  m.customProgramCacheKey = () => 'sl-mucosa-v5c';
  return m;
}

/** Delicate translucent wet saliva strands catching specular glints across the open maw! */
export function serpentSalivaMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    color: new Color(0.88, 0.92, 0.90),
    roughness: 0.03,
    metalness: 0.0,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  return m;
}

export function serpentTeethMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: new Color(0.86, 0.80, 0.66), roughness: 0.14, metalness: 0.0 });
}

export function serpentTongueMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: new Color(0.065, 0.032, 0.048), roughness: 0.09, metalness: 0.0 });
}
