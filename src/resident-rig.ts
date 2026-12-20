import * as T from 'three'
import type { ActorModel } from './actor-models'

const V = T.Vector3, Q = T.Quaternion
const right = new V(1, 0, 0), up = new V(0, 1, 0), forward = new V(0, 0, 1)
const half = Math.PI / 2

// Вся кинематика ведётся в клетках относительно пола под человеком.
// Координаты и локальные оси суставов берём из исходной T-позы конкретного GLB.
export function residentRig(model: ActorModel, prop: T.Object3D) {
  const body = model.getObjectByName('Body')
  if (!(body instanceof T.SkinnedMesh)) throw new Error('Для жестов нужен риг человека')
  body.skeleton.pose()
  model.updateMatrixWorld(true)
  function joint(name: string) {
    const bone = model.getObjectByName(name)!
    const at = bone.getWorldPosition(new V())
    const rest = bone.getWorldQuaternion(new Q())
    const parentInverse = bone.parent!.getWorldQuaternion(new Q()).invert()
    function rotate(turn: T.Quaternion, parentTurn?: T.Quaternion) {
      const q = bone.quaternion.copy(parentInverse)
      if (parentTurn) q.multiply(inverse.copy(parentTurn).invert())
      q.multiply(turn).multiply(rest)
    }
    return { bone, at, rest, rotate }
  }

  const inverse = new Q(), chest = joint('spine_01'), neck = joint('neck_01')
  const hip = joint('thigh_r').at, face = joint('Head').at
  const shoulder = new V(), shift = model.position, torso = new Q(), look = new Q()
  const euler = new T.Euler(0, 0, 0, 'YXZ')
  const mouth = new V()
  function bend(pitch: number, yaw: number, roll: number, nod: number, turn: number) {
    torso.setFromEuler(euler.set(pitch, yaw, roll, 'YXZ'))
    look.setFromEuler(euler.set(nod, turn, -roll * .26, 'YXZ'))
    chest.rotate(torso)
    neck.rotate(look, torso)
    shoulder.subVectors(neck.at, chest.at).applyQuaternion(torso).add(chest.at).add(shift)
    mouth.copy(face).add(lips).sub(neck.at).applyQuaternion(look).add(shoulder)
  }
  const lips = new V(0, .003, model.modelKey === 'hero-female' ? .054 : .06)
  const axis = new V(), hinge = new V(), aim = new V()
  const upper = new Q(), lower = new Q(), tilt = new Q(), hand = new Q()
  function limb(side: number, arm: boolean) {
    const suffix = side > 0 ? '_l' : '_r'
    const a = joint((arm ? 'upperarm' : 'thigh') + suffix)
    const b = joint((arm ? 'lowerarm' : 'calf') + suffix)
    const c = joint((arm ? 'hand' : 'foot') + suffix)
    const top = b.at.clone().sub(a.at), bottom = c.at.clone().sub(b.at)
    const u = top.length(), v = bottom.length()
    top.normalize()
    bottom.normalize()

    function reach(target: T.Vector3, rotation: T.Quaternion) {
      shoulder.copy(a.at)
      if (arm) shoulder.sub(chest.at).applyQuaternion(torso).add(chest.at)
      shoulder.add(shift)
      axis.subVectors(target, shoulder)
      const length = T.MathUtils.clamp(axis.length(), Math.abs(u - v) + .0001, u + v - .0001)
      axis.normalize()
      // Локти расходятся наружу, колени сгибаются вперёд. Высоту сустава
      // над прямой между его концами даёт теорема косинусов.
      if (arm) hinge.set(side * .56, -1, -.76)
      else hinge.set(side * .13, 0, 1)
      hinge.addScaledVector(axis, -axis.dot(hinge)).normalize()
      const along = (u * u - v * v + length * length) / (2 * length)
      hinge.multiplyScalar(Math.sqrt(Math.max(0, u * u - along * along))).addScaledVector(axis, along)
      upper.setFromUnitVectors(top, aim.copy(hinge).normalize())
      lower.setFromUnitVectors(bottom, aim.copy(axis).multiplyScalar(length).sub(hinge).normalize())
      a.rotate(upper, arm ? torso : undefined)
      b.rotate(lower, upper)
      c.rotate(rotation, lower)
    }

    // Кисть в исходной позе смотрит вбок, ладонью вниз.
    const facing = new Q().setFromAxisAngle(up, -side * half)
    const fingers: { bone: T.Object3D, rest: T.Quaternion, axis: T.Vector3, curl: number }[] = []
    function hold(offset: T.Vector3, palm: number, held = prop) {
      const rest = new Q().setFromAxisAngle(forward, palm).multiply(facing).multiply(c.rest).invert()
      const scale = 1 / c.bone.getWorldScale(new V()).x
      c.bone.add(held)
      held.scale.setScalar(scale)
      held.position.copy(offset).applyQuaternion(rest).multiplyScalar(scale)
      held.quaternion.copy(rest)
    }
    if (arm) for (const finger of ['index', 'middle', 'ring', 'pinky']) {
      for (let i = 1; i <= 3; i++) {
        const part = joint(finger + '_0' + i + suffix)
        fingers.push({ bone: part.bone, rest: part.bone.quaternion.clone(),
          axis: forward.clone().applyQuaternion(part.rest.invert()), curl: -side * [.88, 1.24, .81][i - 1] })
      }
    }
    function wrist(target: T.Vector3, pitch: number, yaw: number, palm: number, curl: number) {
      hand.setFromEuler(euler.set(pitch, yaw, palm, 'YXZ')).multiply(facing)
      reach(target, hand)
      for (const finger of fingers) finger.bone.quaternion.copy(finger.rest)
        .multiply(tilt.setFromAxisAngle(finger.axis, finger.curl * curl))
    }
    function carry(center: T.Vector3, offset: T.Vector3, pitch: number, yaw: number) {
      hand.setFromEuler(euler.set(pitch, yaw, 0, 'YXZ'))
      const target = aim.copy(offset).applyQuaternion(hand).negate().add(center)
      wrist(target, pitch, yaw, -side * half, 1)
    }
    function sole(target: T.Vector3, pitch: number) {
      reach(target, tilt.setFromAxisAngle(right, pitch))
    }
    return { hold, wrist, carry, sole, ankle: c.at.y }
  }
  return { hip, shift, mouth, bend, right: limb(-1, true), left: limb(1, true),
    legs: [limb(-1, false), limb(1, false)] }
}
