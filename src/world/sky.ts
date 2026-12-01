/**
 * Paleocene Cloud-Forest Sky: cool silver-mist overcast deck with one oblique muted warm amber sun-break
 * piercing the canopy (matches docs/art/frames/A1.jpg & F1.jpg). Shared by the sky dome, river Fresnel
 * reflections, and PMREM environment map so every wet stone, bark groove, and river ripple agrees.
 */
import { BackSide, LessEqualDepth, Mesh, ShaderMaterial, SphereGeometry, Vector3, type DataTexture, type IUniform } from 'three';

export const NOISE_GLSL = /* glsl */ `
float sw_h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float sw_n2(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(sw_h21(i), sw_h21(i+vec2(1,0)), u.x), mix(sw_h21(i+vec2(0,1)), sw_h21(i+vec2(1,1)), u.x), u.y); }
float sw_fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a*sw_n2(p); p = p*2.03 + 17.1; a *= 0.5; } return s; }
float sw_caustic(vec2 p, float t){
  vec2 q = p * 0.72; float c = 0.0;
  for (int i = 0; i < 2; i++){
    vec2 w = q + vec2(sin(q.y*1.9 + t*1.1), cos(q.x*1.7 - t*0.9)) * 0.45;
    float v = abs(sin(w.x*2.2 + t*1.2) + sin(w.y*2.4 - t*0.8) + sin((w.x+w.y)*1.4 + t*1.3));
    c += pow(max(0.0, 1.0 - v * 0.62), 4.5);
    q = q * 1.9 + 3.7; t *= 1.18;
  }
  return c;
}
`;

export const SKY = {
  // Oblique muted warm amber sun-break raking from upper-right-back across the cypress bough & mist (A1.jpg)
  uSunDir: { value: new Vector3(0.58, 0.48, -0.66).normalize() } as IUniform<Vector3>,
  uSkyTime: { value: 0 } as IUniform<number>,
  uBreak: { value: 0.92 } as IUniform<number>,
};

export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir; uniform float uSkyTime, uBreak;
#ifndef SW_NOISE
#define SW_NOISE
${NOISE_GLSL}
#endif
vec3 sw_sky(vec3 d){
  d = normalize(d);
  float y = d.y;
  float sd = max(dot(d, uSunDir), 1e-4);
  // Cool misty Paleocene overcast zenith -> luminous pale humid sage-grey horizon (A1.jpg)
  vec3 zen = vec3(0.12, 0.155, 0.148);
  vec3 hor = vec3(0.42, 0.46, 0.43);
  vec3 col = mix(hor, zen, pow(clamp(y, 1e-4, 1.0), 0.52));
  // Soft oblique warm amber sun-break haze (A1.jpg)
  col += vec3(0.88, 0.72, 0.46) * pow(sd, 5.0) * 0.85 * uBreak;
  if (y < 0.0) {
    // Crisp layered Paleocene cloud-sea below the floating mini-world island (clean depth & studio contrast)
    vec3 mistDeep = vec3(0.110, 0.146, 0.152);
    vec3 mistMid  = vec3(0.285, 0.326, 0.312);
    float ny = clamp(-y, 0.0, 1.0);
    vec2 cp = d.xz / (ny + 0.16);
    float ct = uSkyTime * 0.18;
    float cn1 = sw_fbm(cp * 0.32 + vec2(ct * 0.012, -ct * 0.009));
    float cn2 = sw_fbm(cp * 0.85 - vec2(ct * 0.018, ct * 0.011));
    float billow = smoothstep(0.26, 0.76, cn1 * 0.62 + cn2 * 0.38);
    vec3 sea = mix(mistDeep, mistMid, billow * (0.42 + 0.58 * (1.0 - ny)));
    sea += vec3(0.32, 0.25, 0.15) * pow(sd, 3.0) * uBreak * (0.30 + 0.70 * billow) * (1.0 - ny * 0.65);
    // Match exact horizon color + sun haze at y = 0 so there is zero hard horizon seam when looking low across the island
    col = mix(col, sea, smoothstep(0.0, 0.26, ny));
  }
  if (y > -0.02) {
    vec2 p = d.xz / (max(y, 0.0) + 0.10);
    float t = uSkyTime * 0.35;
    float n1 = sw_fbm(p * 0.36 + vec2(t * 0.015, t * 0.008));
    float n2 = sw_fbm(p * 1.05 - vec2(t * 0.025, 0.0));
    float cover = 0.50 - pow(sd, 9.0) * 0.52 * uBreak;
    float dens = smoothstep(cover - 0.28, cover + 0.24, n1 * 0.72 + n2 * 0.34);
    float lit = smoothstep(0.22, 0.85, n2) * (0.35 + 0.65 * pow(sd, 2.5) * uBreak);
    vec3 cc = mix(vec3(0.10, 0.12, 0.115), vec3(0.50, 0.53, 0.50), lit);
    cc += vec3(0.36, 0.26, 0.13) * pow(sd, 4.5) * uBreak * 0.58;
    cc = mix(cc, hor * 0.98, smoothstep(0.26, 0.0, y));
    float a = dens * smoothstep(-0.02, 0.07, y);
    col = mix(col, cc, a);
    // Soft diffused Paleocene overcast amber sun-break (never a harsh 16.0 laser disc creating orange bokeh dots on water!)
    col += vec3(1.0, 0.88, 0.66) * pow(sd, 12.0) * (1.0 - a) * 1.45 * uBreak;
    col += vec3(1.0, 0.92, 0.76) * pow(sd, 48.0) * (1.0 - a) * 1.35 * uBreak;
  }
  return col;
}
`;

export function makeSky(): Mesh {
  const m = new ShaderMaterial({
    uniforms: SKY,
    side: BackSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: LessEqualDepth,
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `${SKY_GLSL} varying vec3 vD; void main(){ gl_FragColor = vec4(sw_sky(vD), 1.0); }`,
  });
  const mesh = new Mesh(new SphereGeometry(1, 36, 20), m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000;
  return mesh;
}

export function hdrSkyMean(hdr: DataTexture): number {
  const d = hdr.image.data as Float32Array;
  const w = hdr.image.width, h = hdr.image.height;
  let sum = 0, n = 0;
  for (let y = 0; y < h >> 1; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const o = (y * w + x) * 4;
      sum += d[o] * 0.2126 + d[o + 1] * 0.7152 + d[o + 2] * 0.0722;
      n++;
    }
  }
  return sum / Math.max(1, n);
}

export function makeEnvSky(hdr: DataTexture, gain: number): Mesh {
  const m = new ShaderMaterial({
    uniforms: { ...SKY, tHdr: { value: hdr }, uGain: { value: gain } },
    side: BackSide,
    depthWrite: false,
    vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${SKY_GLSL} uniform sampler2D tHdr; uniform float uGain; varying vec3 vD;
      void main(){
        vec3 d = normalize(vD);
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5);
        vec3 h = texture2D(tHdr, uv).rgb * uGain;
        // Blend overcast HDRI with Paleocene forest ground bounce & warm sun-break shaft
        vec3 gnd = vec3(0.032, 0.044, 0.028);
        vec3 col = mix(gnd, h * vec3(0.95, 1.02, 0.96), smoothstep(-0.08, 0.14, d.y));
        float sd = max(dot(d, uSunDir), 0.0);
        col += vec3(0.85, 0.70, 0.44) * pow(sd, 12.0) * 1.4 * uBreak;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  return new Mesh(new SphereGeometry(500, 32, 16), m);
}
