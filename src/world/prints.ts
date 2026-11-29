/**
 * Wet footprints (walk mode): each footfall on mud leaves a dark, glossy boot print (heel + sole, toe cleats) pressed
 * into the bank, fading out over ~40 s. A ring buffer of instanced decals lying on the ground.
 */
import { DoubleSide, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from 'three';
import { WORLD } from './materials';

export function makeFootprints(max = 64) {
  const geo = new PlaneGeometry(0.13, 0.30);
  geo.rotateX(-Math.PI / 2);
  const born = new Float32Array(max).fill(-1e4);
  const aBorn = new InstancedBufferAttribute(born, 1);
  geo.setAttribute('aBorn', aBorn);
  const mat = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { uTime: WORLD.uTime },
    vertexShader: /* glsl */ `
      attribute float aBorn; varying vec2 vUv; varying float vAge;
      uniform float uTime;
      void main(){ vUv = uv; vAge = uTime - aBorn; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vAge;
      void main(){
        if (vAge < 0.0 || vAge > 40.0) discard;
        vec2 q = (vUv - 0.5) * vec2(2.0, 2.0);
        // sole (front) + heel (back), a waisted boot outline
        float sole = length((q - vec2(0.0, 0.34)) / vec2(0.92, 0.62));
        float heel = length((q - vec2(0.0, -0.55)) / vec2(0.78, 0.38));
        float d = min(sole, heel);
        if (d > 1.0) discard;
        float cleat = step(0.5, fract(q.y * 5.0)) * step(d, 0.8);
        float rim = smoothstep(0.75, 1.0, d);
        float fade = 1.0 - smoothstep(18.0, 40.0, vAge);
        // pressed mud is darker and wet (water seeping in), with a slightly lighter squeezed-up rim
        vec3 c = mix(vec3(0.012, 0.009, 0.006), vec3(0.05, 0.04, 0.028), rim) * (0.9 + 0.2 * cleat);
        gl_FragColor = vec4(c, (0.62 - 0.25 * rim) * fade);
      }`,
  });
  const mesh = new InstancedMesh(geo, mat, max);
  mesh.frustumCulled = false;
  mesh.name = 'Footprints';
  const zero = new Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < max; i++) mesh.setMatrixAt(i, zero);
  let k = 0;
  const q = new Quaternion(), qn = new Quaternion(), p = new Vector3(), s = new Vector3(1, 1, 1), up = new Vector3(0, 1, 0), n = new Vector3();
  return {
    mesh,
    /** a print at (x, y, z) with the foot pointing along yaw (three: -Z at 0), on ground normal `nrm` */
    add(x: number, y: number, z: number, yaw: number, side: number, nrm: Vector3, time: number) {
      const rx = Math.cos(yaw), rz = -Math.sin(yaw);
      p.set(x + rx * 0.11 * side, y + 0.004, z + rz * 0.11 * side);
      q.setFromAxisAngle(up, yaw + side * 0.06);
      qn.setFromUnitVectors(up, n.copy(nrm).normalize());
      mesh.setMatrixAt(k, new Matrix4().compose(p, qn.multiply(q), s));
      born[k] = time; aBorn.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
      k = (k + 1) % max;
    },
  };
}
