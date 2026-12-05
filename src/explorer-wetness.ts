import { MathUtils, MeshStandardMaterial, Object3D, Vector3 } from 'three';

// The instantaneous line is evaluated on the deformed mesh. Independent leg and torso
// samples retain water after each region emerges, with a drying rate per finish.
export function heroWetness(rig: Object3D, materials: Set<MeshStandardMaterial>) {
  const surface = { value: -1000 };
  const point = new Vector3();
  const sites = ['foot_l', 'calf_l', 'pelvis', 'spine_03', 'head', 'foot_r', 'calf_r']
    .map(name => rig.getObjectByName(name)!);
  const exposure = new Float32Array(sites.length);
  const finishes = [...materials].map(mat => {
    const retained = new Float32Array(sites.length);
    const skin = mat.name === 'gl_skin', leather = mat.name === 'gl_leather';
    mat.onBeforeCompile = shader => {
      shader.uniforms.waterline = surface;
      shader.uniforms.retained = { value: retained };
      shader.vertexShader = 'varying vec3 heroHeight;\n' + shader.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\nheroHeight = vec3(position.y, (modelMatrix * vec4(transformed, 1.)).y, position.x);');
      shader.fragmentShader = 'varying vec3 heroHeight; uniform float waterline; uniform float retained[7];\n' + shader.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          float h = heroHeight.x;
          float left = smoothstep(-0.025,0.025,heroHeight.z);
          float ankle = mix(retained[5],retained[0],left);
          float knee = mix(retained[6],retained[1],left);
          float film = mix(ankle,knee,smoothstep(0.09,0.49,h));
          film = mix(film,retained[2],smoothstep(0.49,0.94,h));
          film = mix(film,retained[3],smoothstep(0.94,1.40,h));
          film = mix(film,retained[4],smoothstep(1.40,1.69,h));
          film = max(film, 1.0 - smoothstep(waterline-0.015,waterline+0.025,heroHeight.y));
          diffuseColor.rgb *= 1.0 - film * ${skin ? '0.10' : leather ? '0.29' : '0.38'};
        `).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, min(roughnessFactor, ${skin ? '0.32' : leather ? '0.29' : '0.53'}), film);`);
    };
    mat.customProgramCacheKey = () => 'explorer-water-' + mat.name;
    return { retained, drying: skin ? 0.32 : leather ? 0.13 : 0.08 };
  });
  return (dt: number, level: number, depth: number) => {
    surface.value = depth > 0.01 ? level : -1000;
    sites.forEach((node, i) => {
      node.getWorldPosition(point);
      exposure[i] = 1 - MathUtils.smoothstep(point.y - surface.value, -0.02, 0.02);
    });
    for (const { retained, drying } of finishes) {
      for (let i = 0; i < retained.length; i++) {
        retained[i] = MathUtils.damp(retained[i], exposure[i], exposure[i] > retained[i] ? 10 : drying, dt);
      }
    }
  };
}
