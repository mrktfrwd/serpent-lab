import { MathUtils, Object3D, Quaternion, Vector3 } from 'three';
import type { GorgeArena } from './world/gorge';

// Apply corrections after the mixer, restoring the source pose before it runs again.
// This matters for idle clips which do not write the leg bones on every frame.
export function heroPose(rig: Object3D) {
  const bone = (name: string) => rig.getObjectByName(name)!;
  const neck = bone('neck_01');
  const legs = ['l', 'r'].map(side => {
    const hip = bone('thigh_' + side), knee = bone('calf_' + side), ankle = bone('foot_' + side);
    const rest = ankle.getWorldPosition(new Vector3());
    return { hip, knee, ankle, restHeight: rest.y, plant: new Vector3(), locked: false, lift: 0 };
  });
  const saved = [neck, ...legs.flatMap(l => [l.hip, l.knee, l.ankle])].map(node => ({ node, rotation: node.quaternion.clone() }));
  const hipPos = new Vector3(), kneePos = new Vector3(), anklePos = new Vector3(), goal = new Vector3();
  const axis = new Vector3(), bend = new Vector3(), joint = new Vector3(), from = new Vector3(), to = new Vector3();
  const up = new Vector3(0, 1, 0), normal = new Vector3(), forward = new Vector3();
  const parentInverse = new Quaternion(), parentQ = new Quaternion(), delta = new Quaternion(), ankleWorld = new Quaternion();
  const applyWorldRotation = (node: Object3D, q: Quaternion) => {
    node.parent!.getWorldQuaternion(parentQ);
    parentInverse.copy(parentQ).invert();
    node.quaternion.premultiply(parentInverse.multiply(q).multiply(parentQ));
  };
  function aim(node: Object3D, start: Vector3, end: Vector3, target: Vector3) {
    delta.setFromUnitVectors(from.subVectors(end, start).normalize(), to.subVectors(target, start).normalize());
    applyWorldRotation(node, delta);
  }
  let drop = 0, lean = 0, glanceTime = 0, glanceYaw = 0, glancePitch = 0;
  let subject: Vector3 | undefined;
  return {
    restore() {
      for (const s of saved) s.node.quaternion.copy(s.rotation);
      rig.position.y = rig.position.z = 0;
    },
    update(dt: number, gorge: GorgeArena, floor: number, grounded: boolean, speed: number,
      previousSpeed: number, heading: number, turning: number, animals: readonly Vector3[], landingCompression = 0) {
      for (const s of saved) s.rotation.copy(s.node.quaternion);
      const height = gorge.surfaceTopAt;
      const settling = grounded && (previousSpeed - speed > 0.6 * dt || turning > 0.35);
      lean = MathUtils.damp(lean, settling ? Math.min(0.037, speed * 0.016 + turning * 0.012) : 0, 10, dt);
      rig.position.z = -lean;
      let lowest = 0;
      for (const l of legs) {
        l.ankle.getWorldPosition(anklePos);
        lowest = Math.min(lowest, height(anklePos.x, anklePos.z) - floor);
      }
      drop = MathUtils.damp(drop, grounded ? Math.max(-0.13, lowest) - 0.012 - lean * 0.55 : 0, 14, dt);
      const pelvisOffset = drop - (grounded ? landingCompression : 0);
      rig.position.y = pelvisOffset;
      forward.set(Math.sin(heading), 0, Math.cos(heading));
      for (const l of legs) {
        if (!grounded) { l.locked = false; l.lift = 0; continue; }
        l.hip.getWorldPosition(hipPos);
        l.knee.getWorldPosition(kneePos);
        l.ankle.getWorldPosition(anklePos);
        l.ankle.getWorldQuaternion(ankleWorld);
        const swing = Math.max(0, anklePos.y - floor - pelvisOffset - l.restHeight);
        const contact = 1 - MathUtils.smoothstep(swing, 0.025, 0.135);
        const pin = contact > 0.68 && (speed < 0.23 || settling);
        if (pin && !l.locked) l.plant.copy(anklePos);
        l.locked = pin && Math.hypot(l.plant.x - anklePos.x, l.plant.z - anklePos.z) < 0.14;
        goal.copy(l.locked ? l.plant : anklePos);
        const ground = height(goal.x, goal.z);
        l.lift = MathUtils.damp(l.lift, MathUtils.clamp(ground - floor - drop, -0.16, 0.22), 24, dt);
        goal.y = anklePos.y + contact * (l.lift + drop - pelvisOffset);
        const upper = hipPos.distanceTo(kneePos), lower = kneePos.distanceTo(anklePos);
        axis.subVectors(goal, hipPos);
        const reach = MathUtils.clamp(axis.length(), Math.abs(upper - lower) + 0.001, upper + lower - 0.0002);
        axis.normalize();
        bend.subVectors(kneePos, hipPos).addScaledVector(axis, -bend.dot(axis));
        if (bend.lengthSq() < 0.0001) bend.copy(forward).addScaledVector(axis, -forward.dot(axis));
        const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
        joint.copy(hipPos).addScaledVector(axis, along).addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, upper * upper - along * along)));
        aim(l.hip, hipPos, kneePos, joint);
        l.knee.getWorldPosition(kneePos);
        l.ankle.getWorldPosition(anklePos);
        aim(l.knee, kneePos, anklePos, goal);
        const e = 0.09;
        normal.set(MathUtils.clamp(height(goal.x-e,goal.z)-height(goal.x+e,goal.z),-0.09,0.09),
          2 * e, MathUtils.clamp(height(goal.x,goal.z-e)-height(goal.x,goal.z+e),-0.09,0.09)).normalize();
        delta.identity().slerp(parentQ.setFromUnitVectors(up, normal), contact);
        l.ankle.parent!.getWorldQuaternion(parentQ);
        l.ankle.quaternion.copy(parentQ.invert().multiply(delta).multiply(ankleWorld));
      }
      glanceTime = grounded && speed < 0.10 ? (glanceTime + dt) % 8.4 : 0;
      let yaw = 0, pitch = 0;
      if (glanceTime > 2.4 && glanceTime < 4.15) {
        neck.getWorldPosition(hipPos);
        let best = 64;
        let selected: Vector3 | undefined;
        for (const animal of animals) {
          to.subVectors(animal, hipPos);
          const distance = to.lengthSq(), angle = Math.atan2(to.x, to.z) - heading;
          const relative = Math.atan2(Math.sin(angle), Math.cos(angle));
          const keep = animal === subject;
          if (distance < 64 && (distance < best || keep) && Math.abs(relative) < 1.45) {
            selected = animal;
            best = distance;
            yaw = MathUtils.clamp(relative, -0.56, 0.56);
            pitch = MathUtils.clamp(Math.atan2(to.y, Math.hypot(to.x, to.z)), -0.32, 0.24);
            if (keep) break;
          }
        }
        subject = selected;
      } else subject = undefined;
      glanceYaw = MathUtils.damp(glanceYaw, yaw, 4, dt);
      glancePitch = MathUtils.damp(glancePitch, pitch, 4, dt);
      axis.set(Math.cos(heading + glanceYaw), 0, -Math.sin(heading + glanceYaw));
      delta.setFromAxisAngle(axis, -glancePitch).multiply(parentQ.setFromAxisAngle(up, glanceYaw));
      applyWorldRotation(neck, delta);
    },
  };
}
