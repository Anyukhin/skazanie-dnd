import * as T from 'three'
import type { ActorModel } from '../../src/actor-models'
import type { TavernPose } from './tavern-actors'
import { contactShadows, tableware } from './tavern-motion-props'
import { residentRig } from '../../src/resident-rig'

const { clamp, lerp, smoothstep } = T.MathUtils
const { sin, cos, PI } = Math
const half = PI / 2
const trayGrip = new T.Vector3(-.099, .038, .064)
const ragGrip = new T.Vector3(0, -.034, .064)
const rim = new T.Vector3(0, .06, -.044)
const vertical = new T.Vector3(0, 1, 0)
const across = new T.Vector3(1, 0, 0)

export function poseResident(actor: ActorModel, id: string, index: number) {
  const prop = tableware(id, index)
  const rig = residentRig(actor, prop)
  const root = new T.Group()
  root.name = id
  root.visible = false
  const body = new T.Group()
  body.add(actor)
  root.add(body)
  const shade = contactShadows(root)
  shade.cup(.505, 0)
  const tim = id === 'tim', elsa = id === 'elsa'
  // Запасной узел для той же геометрии и материала. Во время поворота
  // гость отпускает ручку, посуда остаётся на своём месте на столе.
  const parked = tim || elsa ? null : prop.clone()
  if (parked) {
    parked.visible = false
    root.add(parked)
  }
  const grip = new T.Vector3(.096, 0, actor.modelKey === 'hero-female' ? .067 : .081)
  if (tim) rig.left.hold(trayGrip, -PI)
  else rig.right.hold(elsa ? ragGrip : grip, elsa ? 0 : half)

  const point = new T.Vector3(), center = new T.Vector3(), tilt = new T.Quaternion()
  let previous: number | undefined, sit = 0, seat = .292, table = .505
  let gaze = 0, voice = 0, pace = 0
  function step(p: TavernPose, seconds: number) {
    const first = previous == null || seconds < previous
    const dt = first ? 1 : clamp(seconds - previous!, 0, 1)
    previous = seconds
    root.visible = true
    root.position.set(p.x, 0, p.z)
    root.rotation.y = p.yaw
    const t = seconds + 1.53 * index
    const seated = p.seat != null
    if (seated) { seat = p.seat!; table = p.table ?? .505 }
    sit = clamp(sit + (seated ? 1 : -1) * dt / .85, 0, 1)
    const settled = smoothstep(sit, .16, 1)
    const bending = sin(PI * sit)
    const drink = p.drink ?? 0, serve = p.serve ?? 0
    const target = p.lookAt
    const bearing = target ? Math.atan2(target.x - p.x, target.z - p.z) - p.yaw : 0
    const angle = Math.atan2(sin(bearing), cos(bearing))
    // Сохраняем сторону поворота, когда собеседник проходит за спиной.
    const facing = Math.abs(angle) > 2.85 && Math.abs(gaze) > .3 ? Math.sign(gaze) : Math.sign(angle)
    const turn = facing * Math.min(Math.abs(angle), 2.73)
    gaze = T.MathUtils.damp(gaze, turn, 7, dt)
    voice = T.MathUtils.damp(voice, p.talk ?? 0, 10, dt)
    pace = T.MathUtils.damp(pace, (p.walk ?? 0) * (1 - settled), 17, dt)
    const glance = (gaze + .075 * sin(t * 1.63) + .038 * sin(t * 3.17)) * (1 - drink)
    const release = drink || settled < 1 ? 0 : smoothstep(Math.abs(glance), .94, 1.49)
    const swivel = Math.sign(glance) * Math.max(0, Math.abs(glance) - 1.38) * .66 * release
    body.rotation.y = swivel
    const head = glance - swivel
    const lean = .26 * head + .19 * swivel
    const breath = sin(t * (1.84 + .045 * index))
    const cycle = (p.stride ?? 0) / .81
    const swing = sin(cycle * 2 * PI) * pace
    const bounce = .5 - .5 * cos(cycle * 4 * PI)
    const nod = sin(t * 6.5) * voice + .26 * sin(t * 3.4)
    const effort = elsa ? serve * .25 : serve * .16
    rig.shift.set(.014 * swing, lerp(-.006 - (.033 - .022 * bounce) * pace,
      seat + (id === 'lea' ? .078 : .063) - rig.hip.y, settled), .035 * settled + .034 * bending)
    rig.bend(.035 + .103 * settled + .32 * bending + effort + .022 * breath + .035 * voice,
      lean + .08 * swing, -.026 * swing + .016 * sin(t),
      .04 + .058 * nod + .08 * bending + effort - .225 * drink - .1 * voice - .2 * release, head)

    // На опорной половине шага стопа перемещается назад ровно на путь
    // персонажа. На переносе каблук поднимается, затем догоняет носок.
    for (let i = 0; i < 2; i++) {
      const side = i * 2 - 1, leg = rig.legs[i], step = (cycle + i * .5) % 1
      const lift = Math.max(0, -sin(2 * PI * step)) * pace
      const depth = step < .5 ? .2025 - .81 * step : .2025 * cos(2 * PI * step)
      const foot = smoothstep(sit, 0, .69)
      const travel = lerp(-.042 + side * (.033 + .012 * sin(index)) * (1 - pace) + depth * pace,
        .264 + side * .016 * cos(index), foot)
      point.set(side * (.081 + .023 * foot), leg.ankle - (id === 'lea' ? .0077 : 0) + .075 * lift + .076 * bending, travel)
      shade.foot(i, point.x * cos(swivel) + point.z * sin(swivel), point.z * cos(swivel) - point.x * sin(swivel), lift)
      leg.sole(point, lift * (.195 - .22 * cos(2 * PI * step)))
    }

    const beat = (.56 + .25 * sin(t * 5.3) + .19 * sin(t * 3.2)) * voice
    function gesture(side: number) {
      const arm = side > 0 ? rig.left : rig.right
      const active = beat * (side > 0 ? 1 : .64)
      const wave = side * swing
      point.set(side * (.19 + .038 * active + .016 * sin(index + t * 1.4)),
        lerp(.644, table + .056, settled) + .194 * active + .035 * Math.abs(wave),
        lerp(.031 + .11 * wave, .224, settled) + (.17 - .17 * settled) * active)
      // При разговоре через плечо локоть отводится от кромки стола.
      point.z -= .106 * release
      point.y += .043 * release
      point.applyAxisAngle(vertical, lean * release)
      if (side < 0 && p.mug) {
        point.x = lerp(-.108 - grip.x, point.x, release)
        point.y = lerp(table + .06, point.y, release)
        point.z = lerp(.318 - grip.z, point.z, release)
      }
      const pitch = lerp(1.33 - .45 * wave, .073, settled) * (1 - active) - .46 * active
      const free = side < 0 && p.mug ? release : 1
      arm.wrist(point, pitch * free, (lean * release - side * (.28 + .33 * active)) * free,
        lerp(half, -side * (lerp(half, .4, settled) + active * 1.76), free), lerp(1, .35 - .25 * active, free))
    }

    if (tim) {
      prop.children[0].visible = p.mug
      center.set(0, .813 + .062 * serve + .008 * bounce * pace, .254 + .058 * serve)
      rig.left.wrist(point.copy(center).sub(trayGrip), 0, 0, -PI, .08)
      rig.right.wrist(point.copy(center).sub(trayGrip).setX(-.099), 0, 0, PI, .08)
      return
    }
    gesture(1)
    if (elsa) {
      center.set(-.101 + serve * sin(t * 4.4) * .096, .726 + (1 - serve) * .07,
        .152 + serve * (.203 + cos(t * 4.4) * .022))
      rig.right.wrist(point.copy(center).sub(ragGrip), 0, 0, 0, .07)
      return
    }
    const resting = release > 0 && drink === 0 && settled === 1
    prop.visible = p.mug && !resting
    if (parked) {
      parked.visible = p.mug && resting
      parked.position.set(-.108, table + .06, .318)
    }
    shade.cup(table, p.mug ? smoothstep(settled, .93, 1) * (1 - smoothstep(drink, 0, .21)) : 0)
    if (resting || (!p.mug && !serve)) {
      gesture(-1)
      return
    }
    // Кружка всё время закреплена в кисти. В конце глотка кромка касается губ.
    const tip = -(.87 + .053 * sin(t * 4.3)) * smoothstep(drink, .58, 1)
    tilt.setFromAxisAngle(across, tip)
    point.copy(rim).applyQuaternion(tilt).negate().add(rig.mouth)
    center.set(-.108, lerp(.81 - .04 * serve, table + .06, settled), lerp(.234 + .122 * serve, .318, settled))
      .lerp(point, drink)
    center.y += sin(PI * drink) * .043
    rig.right.carry(center, grip, tip, -.25 * drink)
  }

  return { root, step, dispose() { shade.dispose(); actor.dispose() } }
}
