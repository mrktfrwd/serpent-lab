import { AnimationClip, Bone, Object3D, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';

// Author strokes in body space, then convert each segment's direction to a local
// rotation on the original rig. The mixer can crossfade these clips with the land clips.
export function fieldClip(model: Object3D, mode: 'field_idle' | 'swim' | 'tread') {
  const tread = mode === 'tread';
  const duration = mode === 'field_idle' ? 5.2 : tread ? 1.85 : 1.55;
  const bones = new Map<string, Bone>();
  model.traverse(node => { if (node instanceof Bone) bones.set(node.name, node); });
  const rest = new Map([...bones.values()].map(b => [b, b.quaternion.clone()]));
  const tracks = new Map<Bone, number[]>();
  const times: number[] = [];
  const point = new Vector3(), direction = new Vector3(), goal = new Vector3();
  const parentQ = new Quaternion(), rotation = new Quaternion();
  function aim(name: string, end: string, x: number, y: number, z: number) {
    const bone = bones.get(name)!;
    bone.getWorldPosition(point);
    bones.get(end)!.getWorldPosition(direction).sub(point).normalize();
    bone.parent!.getWorldQuaternion(parentQ).invert();
    direction.applyQuaternion(parentQ);
    goal.set(x, y, z).normalize().applyQuaternion(parentQ);
    rotation.setFromUnitVectors(direction, goal);
    bone.quaternion.premultiply(rotation);
    if (!tracks.has(bone)) tracks.set(bone, []);
    tracks.get(bone)!.push(...bone.quaternion.toArray());
  }
  for (let frame = 0; frame <= 36; frame++) {
    for (const [bone, quaternion] of rest) bone.quaternion.copy(quaternion);
    const phase = frame / 36 * Math.PI * 2;
    times.push(duration * frame / 36);
    if (mode === 'field_idle') {
      const breath = Math.sin(phase);
      aim('neck_01', 'head', 0.022 * breath, 1, 0.05);
      for (const [side, sign] of [['l', 1], ['r', -1]] as const) {
        aim('upperarm_' + side, 'lowerarm_' + side, sign * (0.19 + 0.013 * breath), -1, -0.08);
        aim('lowerarm_' + side, 'hand_' + side, -sign * 0.07, -1, 0.25 + 0.025 * breath);
      }
      continue;
    }
    // Reach, outsweep, draw the elbows in, then extend the hands for the glide.
    const reach = (1 + Math.cos(phase)) / 2;
    const sweep = (1 + Math.sin(phase)) / 2;
    const tuck = (1 - Math.cos(phase - 0.55)) / 2;
    aim('neck_01', 'head', 0, 1, tread ? -0.09 : -0.8);
    for (const [side, sign] of [['l', 1], ['r', -1]] as const) {
      const kick = tread ? (1 + sign * Math.sin(phase)) / 2 : tuck;
      aim('upperarm_' + side, 'lowerarm_' + side, sign * (0.28 + 0.86 * sweep),
        tread ? -0.48 : 1.7 * reach - 0.68, 0.15);
      aim('lowerarm_' + side, 'hand_' + side, sign * (0.74 * sweep - 0.46),
        tread ? -0.22 + 0.32 * reach : 0.35 + 0.8 * reach, 0.29 + 0.65 * (1 - reach));
      aim('thigh_' + side, 'calf_' + side, sign * (0.09 + 0.44 * kick), -1, 0.45 * kick);
      aim('calf_' + side, 'foot_' + side, sign * (0.08 + 0.32 * kick), -1 + 0.88 * kick, -0.96 * kick);
    }
  }
  for (const [bone, quaternion] of rest) bone.quaternion.copy(quaternion);
  model.updateMatrixWorld(true);
  return new AnimationClip(mode, duration,
    [...tracks].map(([bone, values]) => new QuaternionKeyframeTrack(bone.name + '.quaternion', times, values)));
}
