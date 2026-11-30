/**
 * Canopy fall (walk-mode life pass): leaves and needle clusters drifting down out of the canopy around the viewer.
 * A 26 x 12 x 26 m box of ~220 flakes that wraps around the camera (so the fall never runs out), each one fluttering
 * (pendulum sway + tumble, falling at 0.35-0.8 m/s), double-sided, lit by the sky and brighter where it crosses the
 * same canopy gobo that throws the sunflecks and shafts. Drawn opaque with an alpha cut so the post fog / DoF treat
 * them like the rest of the scene.
 */
import { BufferAttribute, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector3, Vector4 } from 'three';
import { CANOPY_GOBO_GLSL, WORLD } from './materials';
import { NOISE_GLSL } from './sky';

export function makeCanopyFall(count = 220) {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const h = (k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
    seed.set([h(1), h(2), h(3), h(4)], i * 4);
  }
  const seeds = seed;
  g.setAttribute('aSeed', new InstancedBufferAttribute(seed, 4));
  g.instanceCount = count;
  const uCam = { value: new Vector3() };
  const uOn = { value: 0 };
  const mat = new ShaderMaterial({
    side: DoubleSide,
    uniforms: { uTime: WORLD.uTime, uSunDir: WORLD.uSunDir, uSunAmt: WORLD.uSunAmt, uCam, uOn },
    vertexShader: /* glsl */ `
      uniform float uTime, uOn; uniform vec3 uCam;
      attribute vec4 aSeed;
      varying vec2 vQ; varying vec3 vW; varying float vKind; varying float vFace;
      const vec3 BOX = vec3(26.0, 12.0, 26.0);
      void main(){
        float t = uTime;
        // aSeed.z > 0.84 is a canopy drip (fast, thin); the rest stay leaves and needles
        float drip = step(0.84, aSeed.z);
        float fall = mix(0.35 + 0.45 * aSeed.w, 2.6 + 1.3 * aSeed.w, drip);
        // base cell position, falling, wrapped into a box centred on the camera (y: from 9 m above the eye down to 3 m below)
        vec3 p0 = aSeed.xyz * BOX;
        p0.y -= t * fall;
        vec3 rel = mod(p0 - uCam + vec3(BOX.x * 0.5, 3.0, BOX.z * 0.5), BOX) - vec3(BOX.x * 0.5, 3.0, BOX.z * 0.5);
        vec3 c = uCam + rel;
        // flutter: pendulum sway and a slow drift with the air. Drips fall straighter.
        float ph = t * (1.6 + aSeed.x * 1.4) + aSeed.y * 40.0;
        float flutter = mix(1.0, 0.22, drip);
        c.x += (sin(ph) * 0.28 + sin(t * 0.21 + aSeed.z * 9.0) * 0.6) * flutter;
        c.z += cos(ph * 0.83) * 0.22 * flutter;
        // tumble: the flake's plane rotates (needle clusters spin faster, drips stay near-vertical)
        float needle = step(0.55, aSeed.z) * (1.0 - drip);
        vKind = drip > 0.5 ? 2.0 : needle;
        float a1 = ph * (drip > 0.5 ? 0.15 : (vKind > 0.5 ? 2.2 : 0.9)), a2 = t * 0.7 + aSeed.x * 6.0;
        vec2 q = position.xy;
        vQ = q;
        float sz = drip > 0.5 ? 0.05 : (vKind > 0.5 ? 0.06 : (0.05 + 0.04 * aSeed.y));
        float sx = drip > 0.5 ? 0.12 : (vKind > 0.5 ? 0.35 : 0.75);
        float sy = drip > 0.5 ? 2.6 : 1.3;
        vec3 ax = vec3(cos(a2), 0.0, sin(a2));
        vec3 ay = normalize(vec3(-sin(a2) * sin(a1), cos(a1), cos(a2) * sin(a1)));
        vec3 wp = c + (ax * q.x * sx + ay * q.y * sy) * sz;
        vW = wp;
        vFace = abs(dot(normalize(cross(ax, ay)), normalize(uCam - wp)));
        // fade near the box edges (no popping) and right at the eye
        float r = length(rel.xz) / (BOX.x * 0.5);
        float keep = (1.0 - smoothstep(0.75, 1.0, r)) * smoothstep(1.2, 2.4, length(rel)) * uOn;
        gl_Position = projectionMatrix * viewMatrix * vec4(mix(uCam - vec3(0.0, 100.0, 0.0), wp, step(0.01, keep)), 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uSunAmt; uniform vec3 uSunDir;
      varying vec2 vQ; varying vec3 vW; varying float vKind; varying float vFace;
      #ifndef SW_NOISE
      #define SW_NOISE
      ${NOISE_GLSL}
      #endif
      ${CANOPY_GOBO_GLSL}
      void main(){
        vec2 q = vQ * 2.0;
        if (vKind > 1.5) {
          float bead = smoothstep(0.28, 0.0, abs(q.x)) * smoothstep(0.95, 0.2, abs(q.y));
          if (bead < 0.3) discard;
          vec3 water = vec3(0.74, 0.80, 0.76);
          gl_FragColor = vec4(water * (0.22 + 0.95 * pow(vFace, 1.3)) * (0.5 + 0.5 * uSunAmt), 1.0);
          return;
        }
        // leaf: pointed oval; needle cluster: a few thin strands
        float leaf = abs(q.x) / max(0.08, 1.0 - q.y * q.y) * 1.3;
        float needles = abs(fract(q.x * 2.5 + q.y * 0.4) - 0.5) * 3.5;
        float m = vKind > 0.5 ? needles : leaf;
        if (m > 1.0) discard;
        float sh = fract(sin(dot(floor(vW.xz * 3.0), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 albedo = vKind > 0.5 ? vec3(0.10, 0.075, 0.035) : mix(vec3(0.12, 0.075, 0.030), vec3(0.11, 0.12, 0.040), sh);
        float gobo = sw_canopyGobo(vW, uSunDir, uTime);
        vec3 sky = vec3(0.30, 0.34, 0.33) * (0.6 + 0.4 * vFace);
        vec3 sun = vec3(1.0, 0.85, 0.6) * 2.2 * uSunAmt * smoothstep(0.75, 1.1, gobo) * (0.35 + 0.65 * vFace);
        // thin leaves glow when backlit
        gl_FragColor = vec4(albedo * (sky + sun) + albedo * sun * 0.6 * (1.0 - vFace), 1.0);
      }`,
  });
  const mesh = new Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.name = 'CanopyFall';
  const glslMod = (a: number, b: number) => a - Math.floor(a / b) * b;
  /** Landed drips become short-lived wet spots on the terrain (the same wrap the shader uses). */
  function stampDrips(time: number, dt: number, cam: Vector3, heightAt: (x: number, z: number) => number, slots: Vector4[]) {
    for (const s of slots) s.w = Math.max(0, s.w - dt * 0.42);
    const BOX = [26, 12, 26];
    let placed = 0;
    for (let i = 0; i < count; i++) {
      const sx = seeds[i * 4], sy = seeds[i * 4 + 1], sz = seeds[i * 4 + 2], sw = seeds[i * 4 + 3];
      if (sz <= 0.84) continue;
      const fall = 2.6 + 1.3 * sw;
      const p0y = sy * BOX[1] - time * fall;
      const relx = glslMod(sx * BOX[0] - cam.x + BOX[0] * 0.5, BOX[0]) - BOX[0] * 0.5;
      const rely = glslMod(p0y - cam.y + 3, BOX[1]) - 3;
      const relz = glslMod(sz * BOX[2] - cam.z + BOX[2] * 0.5, BOX[2]) - BOX[2] * 0.5;
      const ph = time * (1.6 + sx * 1.4) + sy * 40;
      const x = cam.x + relx + (Math.sin(ph) * 0.28 + Math.sin(time * 0.21 + sz * 9) * 0.6) * 0.22;
      const z = cam.z + relz + Math.cos(ph * 0.83) * 0.22 * 0.22;
      const ground = heightAt(x, z);
      if (ground < 0.08) continue;
      const h = cam.y + rely - ground;
      if (h < 0.04 || h > 0.32) continue;
      if (slots.some((s) => s.w > 0.08 && Math.hypot(s.x - x, s.z - z) < 0.45)) continue;
      const slot = slots.reduce((a, b) => (a.w <= b.w ? a : b));
      if (slot.w > 0.2) continue;
      slot.set(x, ground, z, 1);
      if (++placed >= 2) break;
    }
  }
  return { mesh, uCam, uOn, stampDrips };
}
