import * as THREE from 'three'
import { pointBoneAt, type ActorModel } from '../../src/actor-models'

// В исходном Walk_Loop стопа проходит 0,98 м/с относительно таза во время
// опоры. Масштаб миниатюры переносит эту скорость в координаты карты.
export function locomotion(actor: ActorModel) {
  const supportSpeed = .98 * actor.modelHeight / 1.87
  let walking = false, sprint = 0, cycle = 0, still = 1
  const overrides = new Map<THREE.Object3D, THREE.Quaternion>()
  const axis = new THREE.Vector3(), parent = new THREE.Quaternion(), turn = new THREE.Quaternion()
  const joints = new Map<string, THREE.Object3D>()
  actor.traverse(node => { if (node instanceof THREE.Bone) joints.set(node.name, node) })
  // Поворот относительно поперечной оси тела, а не локальных осей правой
  // и левой костей. Перед следующим обновлением возвращаем образец клипа.
  function bend(name: string, radians: number) {
    const joint = joints.get(name)
    if (!joint?.parent) return
    if (!overrides.has(joint)) overrides.set(joint, joint.quaternion.clone())
    joint.parent.getWorldQuaternion(parent)
    axis.set(1, 0, 0).applyQuaternion(actor.quaternion).applyQuaternion(parent.invert())
    joint.quaternion.premultiply(turn.setFromAxisAngle(axis, radians * sprint))
  }
  // У исходного Idle_Loop длинная боевая стойка. После остановки
  // подводим щиколотки под таз, сохраняя высоту и ориентацию обеих стоп.
  const hip = new THREE.Vector3(), knee = new THREE.Vector3(), sole = new THREE.Vector3()
  const direction = new THREE.Vector3(), bendPlane = new THREE.Vector3()
  const footRotation = new THREE.Quaternion()
  function stand(side: string, sign: number) {
    const a = joints.get('thigh_' + side), b = joints.get('calf_' + side), c = joints.get('foot_' + side)
    if (!a || !b || !c) return
    a.getWorldPosition(hip)
    b.getWorldPosition(knee)
    c.getWorldPosition(sole)
    c.getWorldQuaternion(footRotation)
    const upper = hip.distanceTo(knee), lower = knee.distanceTo(sole)
    const forward = direction.set(0, 0, 1).applyQuaternion(actor.quaternion)
    const depth = bendPlane.subVectors(sole, actor.position).dot(forward)
    knee.sub(hip)
    sole.addScaledVector(forward, (sign * .022 - .034 - depth) * still)
    direction.subVectors(sole, hip)
    const d = direction.length()
    if (!d || d > upper + lower) return
    direction.normalize()
    bendPlane.set(sign * .23, 0, 1).applyQuaternion(actor.quaternion)
    knee.addScaledVector(direction, -knee.dot(direction)).normalize()
    bendPlane.addScaledVector(direction, -bendPlane.dot(direction)).normalize()
    bendPlane.lerp(knee, 1 - still).normalize()
    const projection = (upper * upper - lower * lower + d * d) / (2 * d)
    knee.copy(direction).multiplyScalar(projection).addScaledVector(bendPlane, Math.sqrt(Math.max(0, upper * upper - projection * projection)))
    for (const joint of [a, b, c]) overrides.set(joint, joint.quaternion.clone())
    pointBoneAt(a, b, knee)
    b.getWorldPosition(knee)
    pointBoneAt(b, c, sole.sub(knee))
    c.quaternion.copy(b.getWorldQuaternion(parent).invert().multiply(footRotation))
  }
  return (dt: number, speed: number) => {
    overrides.forEach((value, bone) => bone.quaternion.copy(value))
    overrides.clear()
    if (walking !== (speed > .09)) {
      walking = !walking
      actor.setPose(walking ? 'walk' : 'idle')
      cycle = 0
    }
    const elapsed = dt * (walking ? THREE.MathUtils.clamp(speed / supportSpeed, .6, 2.53) : 1)
    actor.update(elapsed)
    still = THREE.MathUtils.damp(still, walking ? 0 : 1, 21, dt)
    if (still > .012 && actor.source === 'glb') {
      stand('l', 1)
      stand('r', -1)
    }
    if (!walking) { sprint = 0; return }
    cycle = (cycle + elapsed / (40 / 30)) % 1
    if (actor.source === 'procedural') { actor.walk?.(cycle); return }
    sprint = THREE.MathUtils.damp(sprint, THREE.MathUtils.smoothstep(speed, 1.4, 2.36), 17, dt)
    if (sprint < .001) return
    bend('spine_01', .23)
    bend('neck_01', -.14)
    for (const [side, sign] of [['l', 1], ['r', -1]] as const) {
      const swing = Math.cos(2 * Math.PI * cycle) * sign
      const lift = Math.max(0, -Math.sin(2 * Math.PI * cycle) * sign)
      bend('upperarm_' + side, .27 + swing * .38)
      bend('lowerarm_' + side, -1.02)
      bend('thigh_' + side, -.22 * swing - .34 * lift)
      bend('calf_' + side, .44 * lift)
      bend('foot_' + side, .22 * swing - .1 * lift)
    }
  }
}
