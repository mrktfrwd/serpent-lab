import {
  AnimationMixer, DoubleSide, LoopOnce, Mesh, MeshStandardMaterial, PerspectiveCamera,
  Group, MathUtils, Ray, SRGBColorSpace, TextureLoader, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { heroPose } from './explorer-grounding';
import { heroWetness } from './explorer-wetness';
import { fieldClip } from './explorer-swim';
import type { Walker } from './walk';
import type { GorgeArena } from './world/gorge';

export async function loadExplorer(walker: Walker, wildlife: () => readonly Vector3[]) {
  const loader = new GLTFLoader();
  const textures = new TextureLoader();
  const [body, library, skin, normal] = await Promise.all([
    loader.loadAsync('./explorer/explorer-original.glb'),
    loader.loadAsync('./explorer/gladiator_anims.glb'),
    textures.loadAsync('./explorer/hero_skin_diff.jpg'),
    textures.loadAsync('./explorer/hero_skin_nor.jpg'),
  ]);
  skin.flipY = normal.flipY = false;
  skin.colorSpace = SRGBColorSpace;
  const rig = body.scene;
  const model = new Group();
  model.rotation.order = 'YXZ';
  model.add(rig);
  const fabrics = new Set<MeshStandardMaterial>();
  model.traverse((object) => {
    if (/^(Prop_|Galea|T_|S_|Ocrea|Manica|BalteusPlates)/.test(object.name)) object.visible = false;
    if (!(object instanceof Mesh)) return;
    object.castShadow = object.receiveShadow = true;
    object.frustumCulled = false;
    for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!(mat instanceof MeshStandardMaterial)) continue;
      if (mat.name === 'gl_skin') {
        mat.map = skin;
        mat.normalMap = normal;
        mat.vertexColors = false;
      }
      if (mat.name === 'gl_linen') mat.color.setHex(0x897957);
      if (/^gl_(skin|linen|leather)/.test(mat.name)) fabrics.add(mat);
    }
  });
  const updateWetness = heroWetness(rig, fabrics);
  const pose = heroPose(rig);
  const mixer = new AnimationMixer(rig);
  library.animations.push(fieldClip(rig, 'field_idle'), fieldClip(rig, 'tread'), fieldClip(rig, 'swim'));
  const actions = new Map(library.animations.map(clip => [clip.name, mixer.clipAction(clip)]));
  actions.get('jump_2')!.setLoop(LoopOnce, 1).clampWhenFinished = true;
  let active = actions.get('field_idle')!.play();
  const previous = new Vector3();
  const target = new Vector3();
  const ray = new Ray();
  const hands = ['hand_l', 'hand_r'].map(name => ({
    bone: rig.getObjectByName(name)!, last: new Vector3(), inWater: false,
  }));
  const handPosition = new Vector3();
  let placed = false, afloat = 0, effort = 0, previousSpeed = 0, cameraBoom = 3.65;
  let cameraUnderwater = false, sinceSurface = 99;
  const diveButton = document.querySelector<HTMLButtonElement>('#explorer-dive')!;
  diveButton.addEventListener('pointerdown', e => {
    diveButton.setPointerCapture(e.pointerId);
    diveButton.setAttribute('aria-pressed', 'true');
    walker.key('TouchDive', true);
  });
  const releaseDive = () => {
    diveButton.setAttribute('aria-pressed', 'false');
    walker.key('TouchDive', false);
  };
  diveButton.addEventListener('lostpointercapture', releaseDive);
  window.addEventListener('blur', releaseDive);

  return {
    model,
    get underwater() { return cameraUnderwater; },
    get sinceSurface() { return sinceSurface; },
    update(dt: number, camera: PerspectiveCamera, gorge: GorgeArena,
      waterHeight: (x: number, z: number) => number, ripple: (x: number, z: number, strength: number) => void) {
      const feet = walker.feet;
      const dx = feet.x - previous.x, dz = feet.z - previous.z;
      const speed = placed && dt > 0 ? Math.hypot(dx, dz) / dt : 0;
      if (!placed) model.rotation.y = walker.yaw + Math.PI;
      let turning = 0;
      if (speed > 0.09) {
        const angle = Math.atan2(dx, dz) - model.rotation.y;
        const difference = Math.atan2(Math.sin(angle), Math.cos(angle));
        turning = Math.abs(difference);
        model.rotation.y += MathUtils.clamp(difference * (1 - Math.exp(-12 * dt)), -6.8 * dt, 6.8 * dt);
      }
      previous.copy(feet);
      placed = true;
      model.position.copy(feet);
      afloat = MathUtils.damp(afloat, walker.swimming ? 1 : 0, 5, dt);
      effort = MathUtils.damp(effort, MathUtils.smoothstep(speed, 0.04, 0.85), 4, dt);
      const dive = walker.duck;
      const surface = waterHeight(feet.x, feet.z);
      const crouched = walker.crouch > 0.4 || (!walker.swimming && dive > 0.5);
      const stroke = Math.max(effort, 0.76 * dive);
      const swimPitch = (0.16 + 0.99 * stroke + 0.16 * dive) * afloat;
      model.rotation.x = swimPitch;
      // Rotate around the chest so the swimmer stays centred inside the movement capsule.
      const chestHeight = 1.13;
      const reach = chestHeight * Math.sin(swimPitch);
      model.position.x -= reach * Math.sin(model.rotation.y);
      model.position.z -= reach * Math.cos(model.rotation.y);
      const chestDepth = 0.28 - 0.11 * stroke;
      const soleDepth = chestDepth + chestHeight * Math.cos(swimPitch);
      const immersion = dive * MathUtils.clamp(walker.depth - soleDepth - 0.12, 0, 1.18);
      const heave = 0.018 * Math.sin(active.time * 2 * Math.PI / active.getClip().duration);
      model.position.y = MathUtils.lerp(feet.y, surface - soleDepth - immersion + heave, afloat);
      diveButton.hidden = !walker.swimming;
      if (!walker.swimming && diveButton.getAttribute('aria-pressed') === 'true') releaseDive();
      const moving = speed > 0.09;
      const name = walker.swimming ? (stroke > 0.25 ? 'swim' : 'tread') : walker.air ? 'jump_2' : crouched ? (moving ? 'crouching' : 'crouch_idle')
        : !moving ? 'field_idle' : speed > 2.1 ? 'run' : 'walk';
      const next = actions.get(name)!;
      if (next !== active) {
        next.reset().fadeIn(0.16).play();
        active.fadeOut(0.16);
        active = next;
      }
      const stride = name === 'walk' ? 1.52 : name === 'run' ? 4.18 : name === 'crouching' ? 0.56 : 0;
      active.timeScale = stride ? Math.max(0.35, Math.min(1.7, speed / stride)) : name === 'swim' ? 0.76 + 0.42 * Math.min(speed, 2.65) : 1;
      pose.restore();
      mixer.update(dt);
      pose.update(dt, gorge, feet.y, !walker.air && afloat < 0.12, speed, previousSpeed, model.rotation.y, turning, wildlife(), walker.landingCompression);
      previousSpeed = speed;
      updateWetness(dt, surface, walker.depth);
      for (const hand of hands) {
        if (!walker.swimming || dive > 0.4) { hand.inWater = false; continue; }
        hand.bone.getWorldPosition(handPosition);
        const below = waterHeight(handPosition.x, handPosition.z) - handPosition.y;
        const interacts = below > -0.035 && below < 0.28;
        if (interacts && (!hand.inWater || hand.last.distanceToSquared(handPosition) > 0.025)) {
          ripple(handPosition.x, handPosition.z, hand.inWater ? 0.12 : 0.29);
          hand.last.copy(handPosition);
        }
        hand.inWater = interacts;
      }

      target.copy(feet);
      target.y = MathUtils.lerp(feet.y + 1.28 - 0.38 * walker.crouch,
        surface - 0.02 - immersion, afloat);
      const view = walker.view();
      const pitch = Math.max(-0.32, Math.min(1.1, 0.22 - view.pitch - 0.22 * dive * afloat));
      ray.origin.copy(target);
      ray.direction.set(Math.sin(view.yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(view.yaw) * Math.cos(pitch));
      const distance = 3.65;
      const hit = gorge.bvh.raycastFirst(ray, DoubleSide, 0, distance + 0.16);
      const boom = hit ? Math.max(0.12, hit.distance - 0.16) : distance;
      cameraBoom = Math.min(boom, MathUtils.damp(cameraBoom, boom, 6, dt));
      ray.at(cameraBoom, camera.position);
      camera.position.y = Math.max(camera.position.y, gorge.heightAt(camera.position.x, camera.position.z) + 0.18);
      const cameraSurface = waterHeight(camera.position.x, camera.position.z);
      if (afloat > 0.5 && dive < 0.1) camera.position.y = Math.max(camera.position.y, cameraSurface + 0.09);
      const under = camera.position.y < cameraSurface;
      sinceSurface = cameraUnderwater && !under ? 0 : sinceSurface + dt;
      cameraUnderwater = under;
      camera.lookAt(target);
      walker.focus = camera.position.distanceTo(target);
    },
  };
}
