import { ShaderChunk } from 'three';

/**
 * Two-cascade sun shadow. Directional light 0 (the sun) carries a tight NEAR shadow frustum (hero / walker
 * foreground, sub-cm texels); directional light 1 (`sunFar`, intensity 0, castShadow) carries a wide FAR frustum.
 * Light 0's shadow term samples the near map inside its frustum and cross-fades to the far map at its border, so
 * nothing past the near frustum is left unshadowed (the old single-frustum compromise: +-22 m in walk mode = 4x
 * coarser, 4x more normal bias than the orbit camera -> soft, detached walk-mode shadows). Light 1 adds no light.
 * Only active when exactly two directional lights cast shadows (the lab's sun + sunFar).
 */
// whitespace-tolerant (the bundled build of three strips blank lines / indentation from the chunks)
const DIR_BLOCK = /#if \( NUM_DIR_LIGHTS > 0 \) && defined\( RE_Direct \)[\s\S]*?#pragma unroll_loop_end\s*#endif/;
const BODY_START = /(\s*)directionalLight = directionalLights\[ i \];/;
const SHADOW_LINE = /(\s*)directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \],[^\n]*/;
const RE_LINE = /(RE_Direct\( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight \);)(\s*\})/;

export function installShadowCascade() {
  const src = ShaderChunk.lights_fragment_begin;
  if (src.includes('SL_CASCADE')) return true;
  const m = src.match(DIR_BLOCK);
  if (!m || !BODY_START.test(m[0]) || !SHADOW_LINE.test(m[0]) || !RE_LINE.test(m[0])) {
    console.warn('[cascade] three lights_fragment_begin changed; cascade not installed');
    return false;
  }
  let dir = m[0];
  dir = dir.replace(BODY_START, (_a, ws) => `${ws}#if !( NUM_DIR_LIGHT_SHADOWS == 2 && UNROLLED_LOOP_INDEX == 1 ) // SL_CASCADE: the far cascade adds no light${ws}directionalLight = directionalLights[ i ];`);
  dir = dir.replace(SHADOW_LINE, (line) => `
		#if NUM_DIR_LIGHT_SHADOWS == 2 && UNROLLED_LOOP_INDEX == 0
		{
			vec3 slc = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
			vec2 sle = min( slc.xy, 1.0 - slc.xy );
			float slw = smoothstep( 0.0, 0.07, min( sle.x, sle.y ) ) * step( slc.z, 1.0 );
			float slN = 1.0, slF = 1.0;
			if ( slw > 0.0 ) slN = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
			if ( slw < 1.0 ) slF = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
			directLight.color *= ( directLight.visible && receiveShadow ) ? mix( slF, slN, slw ) : 1.0;
		}
		#else${line}
		#endif`);
  dir = dir.replace(RE_LINE, (_a, re, close) => `${re}\n\t\t#endif${close}`);
  ShaderChunk.lights_fragment_begin = src.replace(m[0], dir);
  return true;
}
