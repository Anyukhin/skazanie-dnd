import * as T from 'three'
import { worldLoader } from './world-loader'
import { createCitySound } from './city-sound'

// Следопыт Quaternius из public/assets/models/manifest.json, CC0.
// Исходная стойка уже имеет рост 1,80 м, подошвы на y=0 и лицо к +Z.
const ranger = '/assets/models/quaternius/heroes-d7ecad9ee5bd5e3f1283/ranger-male.glb'
const { lerp, smoothstep, damp } = T.MathUtils

export async function createHero(scene: T.Scene) {
  const { scene: model, animations } = await worldLoader().loadAsync(ranger)
  const root = new T.Group()
  root.name = 'Путник'
  root.add(model)
  model.traverse(node => {
    if (node instanceof T.Mesh) node.castShadow = node.receiveShadow = true
  })
  const mixer = new T.AnimationMixer(model)
  const idle = mixer.clipAction(T.AnimationClip.findByName(animations, 'Idle_Loop')!).play()
  const walk = mixer.clipAction(T.AnimationClip.findByName(animations, 'Walk_Loop')!).play()
  walk.paused = true
  walk.weight = 0
  mixer.update(0)
  const bone = (name: string) => model.getObjectByName(name)!
  const spine = bone('spine_01'), neck = bone('neck_01')
  const legs = ['l', 'r'].map((side, i) => {
    const thigh = bone('thigh_' + side), calf = bone('calf_' + side), foot = bone('foot_' + side)
    return {
      thigh, calf, foot, arm: bone('upperarm_' + side), elbow: bone('lowerarm_' + side),
      upper: calf.position.length(), lower: foot.position.length(),
      flat: foot.getWorldQuaternion(new T.Quaternion()), sign: i ? -1 : 1,
    }
  })
  // Микшер пропускает неизменившиеся дорожки. Перед вычислением позы
  // возвращаем кости к исходному образцу, чтобы поправки не накапливались.
  const pose = [spine, neck, ...legs.flatMap(l => [l.thigh, l.calf, l.foot, l.arm, l.elbow])]
    .map(joint => ({ joint, rotation: joint.quaternion.clone() }))
  const parent = new T.Quaternion(), turn = new T.Quaternion(), axis = new T.Vector3()
  function bend(joint: T.Object3D, angle: number) {
    joint.parent!.getWorldQuaternion(parent).invert()
    axis.set(1, 0, 0).applyQuaternion(root.quaternion).applyQuaternion(parent)
    joint.quaternion.premultiply(turn.setFromAxisAngle(axis, angle))
  }
  const to = new T.Vector3(), from = new T.Vector3()
  function aim(joint: T.Object3D, child: T.Object3D, destination: T.Vector3) {
    joint.worldToLocal(to.copy(destination)).normalize()
    joint.quaternion.multiply(turn.setFromUnitVectors(from.copy(child.position).normalize(), to))
  }

  const sound = createCitySound()
  const hip = new T.Vector3(), knee = new T.Vector3(), ankle = new T.Vector3()
  const delta = new T.Vector3(), pole = new T.Vector3(), orientation = new T.Quaternion()
  let phase = 0, motion = 0, run = 0
  function update(dt: number, speed: number, arc=0) {
    motion = damp(motion, speed > .04 ? 1 : 0, 19, dt)
    run = damp(run, smoothstep(speed, 1.65, 7.8), 15, dt)
    const effort = Math.sqrt(run)
    const stride = lerp(1.34, 3.92, effort)
    const next = phase + dt * speed / stride
    if (speed > .25 && Math.floor(next * 2) !== Math.floor(phase * 2)) {
      sound.step(root.position.x, root.position.z, run, next < 1 ? -1 : 1)
    }
    phase = next % 1
    for (const { joint, rotation } of pose) joint.quaternion.copy(rotation)
    idle.weight = 1 - motion
    walk.weight = motion
    walk.time = phase * walk.getClip().duration
    mixer.update(dt)
    for (const { joint, rotation } of pose) rotation.copy(joint.quaternion)
    model.position.y = effort * (.007 - .053 * Math.cos(4 * Math.PI * phase - 1.36))
    if(arc>0){
      bend(spine,.17*arc)
      for(const {thigh,calf,arm,elbow,sign} of legs){
        bend(thigh,-arc*(.72+sign*.29));bend(calf,arc*(1.04-sign*.14))
        bend(arm,arc*sign*.62);bend(elbow,-arc*.8)
      }
      return
    }
    if (motion < .001) return

    bend(spine, .28 * effort)
    bend(neck, -.19 * effort)

    // Фаза опоры укорачивается с ростом скорости. На опоре смещение
    // стопы назад равно пути героя. В воздухе пятка поднимается к бедру.
    const support = lerp(.62, .83, effort)
    const contact = support / stride
    for (const { thigh, calf, foot, arm, elbow, upper, lower, flat, sign } of legs) {
      const t = (phase + (sign < 0 ? .5 : 0)) % 1
      const swing = smoothstep(t, contact, 1)
      const lift = Math.sin(Math.PI * Math.max(0, t - contact) / (1 - contact))
      const reach = Math.cos(2 * Math.PI * t)
      bend(arm, effort * (.23 + .46 * reach))
      bend(elbow, -1.12 * effort)
      thigh.getWorldPosition(hip)
      foot.getWorldPosition(ankle)
      const z = .5 * support - stride * Math.min(t, contact) + support * swing
      const y = .108 + lift * (.14 + effort * (.2 + .15 * (1 - 2 * swing)))
      ankle.lerp(root.localToWorld(delta.set(sign * .093, y, z - effort * .22 * lift * (1 - swing))), motion)
      // Двухзвенная обратная кинематика, колено направлено вперёд.
      delta.subVectors(ankle, hip)
      const distance = Math.min(delta.length(), upper + lower - .0001)
      delta.normalize()
      pole.set(.09 * sign, 0, 1).applyQuaternion(root.quaternion)
      pole.addScaledVector(delta, -pole.dot(delta)).normalize()
      const along = (upper * upper - lower * lower + distance * distance) / (2 * distance)
      knee.copy(hip).addScaledVector(delta, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)))
      foot.getWorldQuaternion(orientation).slerp(parent.copy(root.quaternion).multiply(flat), motion)
      aim(thigh, calf, knee)
      aim(calf, foot, ankle)
      foot.quaternion.copy(calf.getWorldQuaternion(parent).invert().multiply(orientation))
      bend(foot, motion * lift * (.48 + .72 * effort) * (1 - swing))
    }
  }
  scene.add(root)
  return { root, update, sound, setSound: sound.setSound }
}
