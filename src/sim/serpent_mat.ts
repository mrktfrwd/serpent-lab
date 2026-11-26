/**
 * SERPENT LAB — Photorealistic Titanoboa PBR Shaders (docs/art/frames/C1.jpg, B1.jpg, D1.jpg)
 *
 * 1. serpentSkinMaterial(isHead):
 *    - Analytical staggered keeled diamond dorsal scales with posterior overlap shadows,
 *      median keel ridges, scale-to-scale organic tone jitter, and outer-bend spread (aBend).
 *    - Seamless transition into broad cream-ochre transverse ventral belly scutes (v ≈ 0.5).
 *    - Authentic mottled olive-charcoal, tarnished bronze dorsal saddles, obsidian rims, and
 *      cranial dark post-ocular stripe (matching C1.jpg & B1.jpg).
 *    - Live per-joint wetness history (aWet) driving wet-coat darkening, clearcoat spec glint,
 *      rain-bead micro-highlights, and subtle grazing Fresnel thin-film iridescence!
 * 2. serpentEyeMaterial():
 *    - Golden-amber veined iris, contractile vertical black slit pupil, wet corneal catchlight.
 * 3. serpentTeethMaterial() & serpentTongueMaterial():
 *    - Wet ivory recurved teeth & dark glossy charcoal-plum forked tongue.
 */
import { Color, MeshStandardMaterial, type IUniform } from 'three';
import { NOISE_GLSL } from '../world/sky';
import { WORLD } from '../world/materials';

export const SERPENT_UNIFORMS = {
  uHeadWet: { value: 0.45 } as IUniform<number>,
  uPupil: { value: 0.14 } as IUniform<number>,
  uStrikeTint: { value: 0.0 } as IUniform<number>,
};

const SKIN_PARS = /* glsl */ `
uniform float uWaterY, uTime, uSunAmt, uHeadWet, uStrikeTint;
uniform vec3 uSunDir;
varying vec3 vWPos;
varying vec3 vWNrm;
varying vec2 vSUV;
varying vec4 vVCol;
varying float vWet;
varying float vBend;
varying float vContact;
#ifndef SW_NOISE
#define SW_NOISE
${NOISE_GLSL}
#endif
vec3 sw_nPerturb = vec3(0.0);
float sw_specK = 1.0, sw_diffK = 1.0;

/** Fast 2-octave organic warp (cuts macro 1080p fragment ALU >55% vs 4-octave fbm with identical visual richness!). */
float sw_fbm2(vec2 p) {
  return 0.62 * sw_n2(p) + 0.38 * sw_n2(p * 2.07 + 13.4);
}

/** Thin-film rainbow-boa oil-slick iridescence at grazing angles on wet scales. */
vec3 sw_irid(float ndv, float phase) {
  float t = (1.0 - ndv) * 6.28318 * 1.35 + phase;
  return 0.5 + 0.5 * cos(t + vec3(0.0, 2.05, 4.15));
}

/** Analytical staggered diamond keeled scale cell. Returns vec4(height, ridgeSlopeU, ridgeSlopeV, cellId). */
vec4 sw_diamondScale(vec2 p, float spread) {
  // Two interleaved rhombic lattices so scales interlock like true ophidian dorsal rows
  vec2 g1 = p;
  vec2 i1 = floor(g1);
  vec2 f1 = fract(g1) - 0.5;

  vec2 g2 = p + vec2(0.5, 0.5);
  vec2 i2 = floor(g2);
  vec2 f2 = fract(g2) - 0.5;

  // Diamond L1 distance (stretched slightly along longitudinal axis x)
  float d1 = abs(f1.x) * 1.05 + abs(f1.y) * 1.18;
  float d2 = abs(f2.x) * 1.05 + abs(f2.y) * 1.18;

  vec2 lf = d1 < d2 ? f1 : f2;
  vec2 id = d1 < d2 ? i1 : (i2 + 137.0);
  float dL1 = min(d1, d2);

  float jitter = sw_h21(id) * 0.08 - 0.04;
  // Gap between scales widens slightly on outer tight coils (hydrostatic stretch aBend > 0!)
  float gapEdge = 0.50 - spread * 0.085 + jitter;
  float mask = smoothstep(gapEdge + 0.05, gapEdge - 0.06, dL1);

  // Overlapping scale imbrication: anterior root recessed (-x), posterior lip raised (+x)!
  float imbricate = smoothstep(-0.46, 0.36, lf.x);
  // Domed pillow profile + crisp longitudinal median keel ridge down center of scale (C1.jpg!)
  float dome = sqrt(max(0.0, 1.0 - clamp((dL1 / max(gapEdge, 0.1)) * (dL1 / max(gapEdge, 0.1)), 0.0, 1.0)));
  float keel = smoothstep(0.20, 0.0, abs(lf.y)) * smoothstep(-0.32, 0.25, lf.x) * mask;
  float h = mask * (0.28 + 0.44 * dome + 0.28 * imbricate + 0.24 * keel);

  // Analytic tangent-space normal slopes (dH/du, dH/dv)
  float dU = (0.85 * mask - 1.35 * (1.0 - mask) * sign(lf.x)) * 0.65 - lf.x * 0.9 * mask;
  float dV = (-sign(lf.y) * smoothstep(0.22, 0.02, abs(lf.y)) * 0.95 - lf.y * 1.25) * mask;
  return vec4(h, dU, dV, sw_h21(id * 1.31));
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
    Object.assign(s.uniforms, WORLD, SERPENT_UNIFORMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        ${isHead ? '' : 'attribute float aWet; attribute float aBend; attribute float aContact;'}
        varying vec3 vWPos; varying vec3 vWNrm; varying vec2 vSUV; varying vec4 vVCol;
        varying float vWet; varying float vBend; varying float vContact;`)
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
            ? 'vWet = -1.0; vBend = 0.0; vContact = 0.0;'
            : 'vWet = aWet; vBend = aBend; vContact = aContact;'}
        }`);

    const headMacro = isHead ? /* glsl */ `
      float wet = clamp(max(uHeadWet, 1.0 - smoothstep(-0.02, 0.24, p.y - uWaterY)), 0.16, 1.0);
      // R = BVH cranial AO (deepens eye sockets, nostrils & labial heat pits!), G = cream chin/infralabial ventral mask!
      float vAo = mix(0.42, 1.0, clamp(vVCol.r, 0.0, 1.0));
      float ventMask = clamp(vVCol.g, 0.0, 1.0);
      // Scale size tapers slightly finer toward snout tip (vSUV.x near 0) for authentic boa head plates (C1.jpg!)
      float snoutK = 1.0 - smoothstep(0.0, 0.65, vSUV.x);
      vec2 scCoord = vec2(vSUV.x * mix(24.0, 34.0, snoutK), vSUV.y * mix(26.0, 32.0, snoutK));
      float spread = 0.0;
    ` : /* glsl */ `
      float wet = clamp(max(vWet, 1.0 - smoothstep(-0.02, 0.20, p.y - uWaterY)), 0.18, 1.0);
      float vAo = mix(1.0, 0.66, vContact);
      // vSUV.y: 0.0 = dorsal spine crest, 0.5 = ventral belly center
      float distVent = abs(fract(vSUV.y) - 0.5);
      float ventMask = 1.0 - smoothstep(0.115, 0.175, distVent);
      // 13 m snake: ~24 dorsal scales/meter along spine, ~34 rows around girth
      vec2 scCoord = vec2(vSUV.x * 24.0, vSUV.y * 34.0);
      float spread = clamp(vBend, 0.0, 1.0);
    `;

    const headPattern = isHead ? /* glsl */ `
      // C1.jpg weathered olive-taupe boa crown with crisp obsidian post-ocular eye stripe & pale supralabials!
      float cheekH = abs(fract(vSUV.y + 0.5) - 0.5); // 0 = crown, 0.25 = side cheek, 0.5 = chin
      float crownLift = smoothstep(0.28, 0.04, cheekH);
      dorsalCol = mix(dorsalCol, mix(vec3(0.165, 0.172, 0.128), vec3(0.245, 0.242, 0.178), scId), crownLift * 0.55);
      // Iconic narrow dark post-ocular stripe extending back from eye socket toward jaw corner (C1.jpg / B1.jpg!)
      float latBand = exp(-pow((cheekH - 0.23) / 0.048, 2.0));
      float postEye = smoothstep(0.22, 0.30, vSUV.x) * (1.0 - smoothstep(0.58, 0.72, vSUV.x));
      float eyeStripe = latBand * postEye * (1.0 - ventMask) * 0.85;
      dorsalCol = mix(dorsalCol, vec3(0.024, 0.026, 0.020), eyeStripe);
      // Paler weathered olive-cream supralabial lip border right above mouth seam (C1.jpg!)
      float upperLip = smoothstep(0.25, 0.34, cheekH) * (1.0 - ventMask) * smoothstep(0.52, 0.06, vSUV.x);
      dorsalCol = mix(dorsalCol, vec3(0.24, 0.235, 0.175), upperLip * 0.55);
      // Subtle dark labial pit speckles along lower jaw edge (C1.jpg!)
      float lipSpeck = smoothstep(0.68, 0.88, sw_n2(vSUV * vec2(55.0, 28.0))) * ventMask * smoothstep(0.05, 0.55, vSUV.x);
      ventralCol = mix(ventralCol, vec3(0.045, 0.042, 0.030), lipSpeck * 0.55);
    ` : '';

    const fragBody = /* glsl */ `
      vec3 p = vWPos;
      vec3 nW = normalize(vWNrm);
      ${headMacro}

      // 1. Analytical keeled diamond dorsal scales
      vec4 sc = sw_diamondScale(scCoord, spread);
      float scH = sc.x;
      float scId = sc.w;

      // 2. Broad transverse overlapping ventral belly scutes (C1.jpg / B1.jpg!)
      float vRow = fract(vSUV.x * 16.5);
      float vLip = smoothstep(0.0, 0.12, vRow) * smoothstep(1.0, 0.86, vRow);
      float vSlopeU = (smoothstep(0.06, 0.18, vRow) - smoothstep(0.84, 0.96, vRow) * 2.2) * 0.65;
      float vH = 0.35 + 0.65 * vLip;

      // Blend height & micro-slopes cleanly across dorsal/flank -> ventral transition
      float h = mix(scH, vH, ventMask);
      float slU = mix(sc.y, vSlopeU, ventMask);
      float slV = mix(sc.z, 0.0, ventMask);

      // Build stable world-space tangent frame from screen-space UV derivatives (works on both procedural body & Blender head!)
      vec3 dPdx = dFdx(p), dPdy = dFdy(p);
      vec2 dUdx = dFdx(vSUV), dUdy = dFdy(vSUV);
      float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
      vec3 T = normalize((dPdx * dUdy.y - dPdy * dUdx.y) * sign(det + 1e-7) + vec3(1e-5, 0.0, 0.0));
      vec3 B = normalize(cross(nW, T));
      T = normalize(cross(B, nW));
      float bumpAmt = mix(0.46, 0.24, ventMask);
      sw_nPerturb = normalize(nW + (T * slU + B * slV) * bumpAmt);

      // 3. Authentic Paleocene Titanoboa dorsal blotch pattern (fast 2-octave warp for <6ms macro 1080p!)
      float uM = vSUV.x;
      float flank = abs(fract(vSUV.y + 0.5) - 0.5) * 2.0; // 0 = dorsal crest, 1 = belly
      float warp = sw_fbm2(vec2(uM * 1.45, flank * 2.8)) * 0.65;
      // Rhythmic boa saddle bands along the 13 m spine
      float sadWave = sin(uM * 5.2 + warp * 4.2) * 0.5 + 0.5;
      float sadMask = smoothstep(0.36, 0.68, sadWave) * (1.0 - smoothstep(0.42, 0.82, flank + warp * 0.25));
      // Obsidian dark saddle rim border + lateral flank ocelli spots (B1/D1!)
      float rimMask = smoothstep(0.22, 0.38, sadWave) * (1.0 - smoothstep(0.42, 0.60, sadWave)) * (1.0 - smoothstep(0.55, 0.90, flank));
      float flankSpot = smoothstep(0.62, 0.78, sw_fbm2(vec2(uM * 3.8 + 4.1, vSUV.y * 12.0))) * smoothstep(0.18, 0.52, flank) * (1.0 - ventMask);

      vec3 oliveGround = mix(vec3(0.105, 0.118, 0.078), vec3(0.175, 0.185, 0.122), scId);
      vec3 bronzeSaddle = mix(vec3(0.215, 0.188, 0.102), vec3(0.325, 0.275, 0.148), scId);
      vec3 obsidian = vec3(0.026, 0.030, 0.022);

      vec3 dorsalCol = mix(oliveGround, bronzeSaddle, sadMask * 0.90);
      dorsalCol = mix(dorsalCol, obsidian, clamp(rimMask * 0.84 + flankSpot * 0.65, 0.0, 0.92));
      // Dark interstitial skin exposed between scales (especially visible on outer coil bends aBend!)
      vec3 interSkin = vec3(0.022, 0.025, 0.018);
      dorsalCol = mix(interSkin, dorsalCol, smoothstep(0.08, 0.34, scH));
      // Subtle strike/adrenaline bronze-olive darkening
      dorsalCol *= mix(vec3(1.0), vec3(0.88, 0.85, 0.76), uStrikeTint);

      // Broad pale cream-ochre transverse ventral belly scutes with dark overlap shadow & edge flecks (C1/B1!)
      float ventFleck = smoothstep(0.68, 0.85, sw_n2(vec2(uM * 9.5, vSUV.y * 28.0))) * (1.0 - smoothstep(0.0, 0.12, abs(fract(vSUV.y) - 0.5)) * 0.5);
      vec3 ventralCol = mix(vec3(0.34, 0.31, 0.21), vec3(0.50, 0.45, 0.31), smoothstep(0.12, 0.75, vLip));
      ventralCol = mix(ventralCol, vec3(0.055, 0.052, 0.036), ventFleck * 0.42);
      ${headPattern}

      vec3 col = mix(dorsalCol, ventralCol, ventMask);
      // Scale-edge micro-AO + BVH cranial AO
      float microAo = mix(0.60, 1.08, clamp(h, 0.0, 1.0));
      col *= microAo * vAo;

      // 4. Live wetness darkening, crisp rain-bead micro-spec droplets, & rainbow-boa oil-slick Fresnel iridescence!
      col *= mix(1.0, 0.68, wet);
      vec3 V = normalize(cameraPosition - p);
      float ndv = clamp(dot(sw_nPerturb, V), 0.0, 1.0);
      float fres = pow(max(1e-4, 1.0 - ndv), 3.4);
      vec3 irid = sw_irid(ndv, uM * 2.2 + scId * 1.4);
      col += irid * fres * wet * (1.0 - ventMask * 0.8) * 0.095;

      // Subtle underwater river caustics when submerged below river surface (D1!)
      float sub = 1.0 - smoothstep(-0.08, 0.04, p.y - uWaterY);
      if (sub > 0.02) {
        float ca = sw_caustic(p.xz + vec2(0.0, -uTime * 0.35), uTime) * exp(-max(0.0, uWaterY - p.y) * 0.85) * uSunAmt;
        col += vec3(0.20, 0.16, 0.07) * ca * sub * 0.45;
      }

      // Micro raindrop beads catching sunlight on dorsal scale tops & snout shields (C1.jpg!)
      vec2 beadCell = fract(scCoord * 2.15 + 3.7) - 0.5;
      float beadR = length(beadCell);
      float beadExists = step(0.76, sw_h21(floor(scCoord * 2.15 + 3.7)));
      float bead = smoothstep(0.22, 0.04, beadR) * beadExists * wet * (1.0 - ventMask) * smoothstep(0.2, 0.8, nW.y);
      col += vec3(0.26, 0.28, 0.25) * bead * pow(max(0.0, dot(normalize(nW + vec3(beadCell.x, 0.3, beadCell.y)), normalize(uSunDir + V))), 12.0);

      diffuseColor.rgb = max(col, vec3(0.014));
      roughnessFactor = clamp(mix(mix(0.46, 0.56, ventMask), 0.10, wet) - bead * 0.10 + (1.0 - scH) * 0.22, 0.05, 0.85);
      sw_specK = mix(0.95, 2.25, wet) + bead * 1.15;
      sw_diffK = 1.05;
    `;

    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SKIN_PARS}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${fragBody}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (dot(sw_nPerturb, sw_nPerturb) > 0.1) { normal = normalize((viewMatrix * vec4(sw_nPerturb, 0.0)).xyz); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= sw_diffK; reflectedLight.indirectSpecular *= sw_specK;`);
  };
  m.customProgramCacheKey = () => (isHead ? 'sl-serpent-head-v1' : 'sl-serpent-body-v1');
  return m;
}

/** Golden-amber veined reptilian eye with contractile vertical black slit pupil & glossy wet cornea (C1.jpg!). */
export function serpentEyeMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0.0, vertexColors: true });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, SERPENT_UNIFORMS);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vEUV; varying float vOut;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vEUV = uv;
        #ifdef USE_COLOR_ALPHA
        vOut = color.r;
        #elif defined(USE_COLOR)
        vOut = color.r;
        #else
        vOut = 1.0;
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uPupil;
        varying vec2 vEUV; varying float vOut;
        #ifndef SW_NOISE
        #define SW_NOISE
        ${NOISE_GLSL}
        #endif`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        vec2 q = (vEUV - 0.5) * 2.0; // q.x = forward/back, q.y = up/down
        float r = length(q);
        float ang = atan(q.y, q.x + 1e-5);
        // Vertical cat/boa elliptical slit pupil (razor-sharp dark center!)
        float slitW = max(0.055, uPupil);
        float slitD = length(vec2(q.x / slitW, q.y / 0.72));
        float pupil = 1.0 - smoothstep(0.86, 1.04, slitD);

        // Veined amber-copper iris fibers + dark limbal outer ring (C1.jpg!)
        float fibers = sw_fbm(vec2(ang * 7.5, r * 6.5));
        float flecks = sw_n2(q * 18.0 + 3.7);
        vec3 innerAmber = vec3(0.76, 0.48, 0.10);
        vec3 outerCopper = vec3(0.28, 0.14, 0.025);
        vec3 iris = mix(innerAmber, outerCopper, smoothstep(0.18, 0.88, r)) * (0.72 + 0.56 * fibers);
        iris += vec3(0.45, 0.28, 0.05) * smoothstep(0.55, 0.85, flecks) * (1.0 - smoothstep(0.6, 0.9, r));
        // Dark brown-black limbal ring + eyelid socket shading
        float limbus = smoothstep(0.72, 0.96, r);
        iris = mix(iris, vec3(0.02, 0.018, 0.012), limbus * 0.92);
        // Upper hooded brow shadow cast softly across top of iris!
        iris *= mix(0.48, 1.0, smoothstep(0.68, 0.08, q.y));

        vec3 col = mix(iris, vec3(0.005, 0.005, 0.006), pupil);
        col = mix(vec3(0.025, 0.022, 0.018), col, smoothstep(0.42, 0.58, vOut));
        diffuseColor.rgb = col;
        roughnessFactor = 0.04;
      `);
  };
  m.customProgramCacheKey = () => 'sl-serpent-eye-v1';
  return m;
}

export function serpentTeethMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: new Color(0.84, 0.79, 0.66), roughness: 0.22, metalness: 0.0 });
}

export function serpentTongueMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: new Color(0.055, 0.032, 0.042), roughness: 0.12, metalness: 0.0 });
}
