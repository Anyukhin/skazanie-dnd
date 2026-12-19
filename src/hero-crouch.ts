import { MathUtils, Quaternion, Vector3, type Object3D } from 'three'
import { pointBoneAt } from './bone-direction'

// Сохраняем опору и перекат из клипа шага. После смещения таза заново
// решаем треугольник бедро — колено — лодыжка в мировых координатах.
export function createHeroCrouch(root: Object3D) {
  const bone = (name: string) => root.getObjectByName(name)
  const pelvis = bone('pelvis'), spine = bone('spine_01'), neck = bone('neck_01')
  if (!pelvis?.parent || !spine || !neck) return
  const legs = ['l', 'r'].flatMap((side, i) => {
    const thigh = bone('thigh_' + side), calf = bone('calf_' + side), foot = bone('foot_' + side)
    return thigh && calf && foot ? [{ thigh, calf, foot, sign: i ? -1 : 1,
      ankle: new Vector3(), flat: new Quaternion(), upper: 0, lower: 0 }] : []
  })
  if (legs.length !== 2) return
  const bones = [spine, neck, ...legs.flatMap(l => [l.thigh, l.calf, l.foot])]
    .map(joint => ({ joint, rotation: new Quaternion() }))
  const origin = new Vector3(), hip = new Vector3(), knee = new Vector3(), delta = new Vector3()
  const pole = new Vector3(), axis = new Vector3(), body = new Quaternion(), parent = new Quaternion()
  const turn = new Quaternion()
  let applied = false, phase = 0

  const restore = () => {
    if (!applied) return
    pelvis.position.copy(origin)
    for (const { joint, rotation } of bones) joint.quaternion.copy(rotation)
    applied = false
  }
  function lean(joint: Object3D, angle: number) {
    joint.parent!.getWorldQuaternion(parent).invert()
    axis.set(1, 0, 0).applyQuaternion(body).applyQuaternion(parent)
    joint.quaternion.premultiply(turn.setFromAxisAngle(axis, angle))
  }
  const update = (hidden: boolean, dt: number, grounded = true) => {
    const next = grounded ? MathUtils.clamp(phase + (hidden ? 1 : -1) * dt / .3, 0, 1) : 0
    if (next === phase && (applied || !next)) return undefined
    restore()
    phase = next
    if (!phase) return false
    const weight = MathUtils.smoothstep(phase, 0, 1)
    root.getWorldQuaternion(body)
    origin.copy(pelvis.position)
    for (const { joint, rotation } of bones) rotation.copy(joint.quaternion)
    for (const leg of legs) {
      leg.thigh.getWorldPosition(hip)
      leg.calf.getWorldPosition(knee)
      leg.foot.getWorldPosition(leg.ankle)
      leg.foot.getWorldQuaternion(leg.flat)
      leg.upper = hip.distanceTo(knee)
      leg.lower = knee.distanceTo(leg.ankle)
    }
    const length = legs[0].upper + legs[0].lower
    delta.set(0, -.33, -.13).multiplyScalar(length * weight).applyQuaternion(body)
    pelvis.position.copy(pelvis.parent!.worldToLocal(pelvis.getWorldPosition(hip).add(delta)))
    lean(spine, .48 * weight)
    lean(neck, -.38 * weight)
    for (const { thigh, calf, foot, sign, ankle, flat, upper, lower } of legs) {
      thigh.getWorldPosition(hip)
      delta.subVectors(ankle, hip)
      const distance = Math.max(.0001, delta.length())
      delta.normalize()
      pole.set(.22 * sign, 0, 1).applyQuaternion(body)
      pole.addScaledVector(delta, -pole.dot(delta)).normalize()
      const along = (upper * upper - lower * lower + distance * distance) / (2 * distance)
      knee.copy(delta).multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)))
      pointBoneAt(thigh, calf, knee)
      pointBoneAt(calf, foot, delta.subVectors(ankle, calf.getWorldPosition(hip)))
      foot.quaternion.copy(calf.getWorldQuaternion(parent).invert().multiply(flat))
    }
    applied = true
    return phase < 1
  }
  return { restore, update }
}
