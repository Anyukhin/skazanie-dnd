import * as T from 'three'
import type { MeetingPose } from './npc-meeting-motion'
import type { ActorModel } from './actor-models'
import type { BoardAnimationActor } from './TacticalBoard'
import { residentRig } from './resident-rig'
import { courtGesture, type CourtRole } from './astohan-performance'
import { workTools } from './resident-tools'

const { sin, cos, PI } = Math
const { smoothstep, lerp, damp } = T.MathUtils
const half = PI / 2
type Cell = { x: number; y: number }

function humanRigBones(model: ActorModel) {
  const body = model.getObjectByName('Body')
  if (!(body instanceof T.SkinnedMesh) || !['hero-male', 'hero-female'].includes(model.modelKey)) return
  const bones = body.skeleton.bones
  const names = new Set(bones.map(b => b.name))
  if (!['spine_01', 'neck_01', 'Head', ...['l', 'r'].flatMap(s => [
    'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot',
    ...['index', 'middle', 'ring', 'pinky'].flatMap(f => [f + '_01', f + '_02', f + '_03']),
  ].map(key => key + '_' + s))].every(name => names.has(name))) return

  return bones
}

/** Та же посадка и опора стоп, что в трактире. Снимаем калибровку в
 * локальных координатах фигуры, с выходом из позы возвращаем управление микшеру. */
export function sitAtCouncil(model: ActorModel) {
  const bones = humanRigBones(model)
  if (!bones) return
  const rest = bones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()] as const)
  const origin = model.position.clone()
  const parent = model.parent
  model.removeFromParent()
  const rig = residentRig(model, new T.Group())
  parent?.add(model)
  const k = model.modelHeight / 1.17
  rig.shift.set(0, .373 + .063 * k - rig.hip.y, .025)
  rig.bend(.12, 0, 0, .13, 0)
  for (const [i, leg] of rig.legs.entries()) {
    const side = i ? 1 : -1
    leg.sole(new T.Vector3(side * .102 * k, leg.ankle, .265 * k), 0)
    const wrist = new T.Vector3(side * .155 * k, .53, .21 * k)
    const arm = i ? rig.left : rig.right
    arm.wrist(wrist, .72, -side * .2, -side * half, .32)
  }
  return () => {
    model.position.copy(origin)
    bones.forEach((b, i) => {
      const [position, rotation, scale] = rest[i]
      b.position.copy(position)
      b.quaternion.copy(rotation)
      b.scale.copy(scale)
    })
  }
}

function workPose(model: ActorModel, kind: string, role?: string, court?: CourtRole) {
  const bones = humanRigBones(model)
  if (!bones) return
  // Калибровка в локальной системе доски без поворота и смещения клетки.
  // При смене режима вернём микшеру исходные кости, в том числе пальцы.
  const rest = bones.map(b => [b.position.clone(), b.quaternion.clone(), b.scale.clone()] as const)
  const origin = model.position.clone()
  const k = model.modelHeight / 1.17
  const tools = workTools(court === 'ares' ? 'idle' : kind, role, k)
  const parent = model.parent
  model.removeFromParent()
  const rig = residentRig(model, tools.right ?? tools.left ?? new T.Group())
  const leftGrip = (kind === 'carry'
    ? role === 'водонос' ? new T.Vector3(-.023, -.075, .071) : new T.Vector3(-.161, .027, .048)
    : new T.Vector3(-.052, .023, .074)).multiplyScalar(k)
  const rightGrip = new T.Vector3(.014, 0, .068).multiplyScalar(k)
  if (tools.left) rig.left.hold(leftGrip, -half, tools.left)
  if (tools.right) rig.right.hold(rightGrip, half, tools.right)
  parent?.add(model)
  const target = new T.Vector3(), center = new T.Vector3()
  function pose(t: number, stride: number, walk: number, effort: number, gaze: number, nod: number, gesture?: ReturnType<typeof courtGesture>, weight = 0, meeting?: MeetingPose) {
    const cycle = stride * 2 * PI
    const sway = sin(cycle) * walk
    const breath = sin(t * 1.91)
    const dip = kind === 'watch' ? 0 : kind === 'pray' ? .31 : .2
    const turn = gaze * .33
    const heave = kind === 'haunt' ? .044 + .034 * sin(t * 2) : 0
    rig.shift.set(.014 * sway + .012 * sin(.95 * t), heave - .008 - (.024 + .012 * cos(2 * cycle)) * walk, 0)
      .multiplyScalar(k)
    rig.bend(.035 + (meeting?.lean ?? 0) + .068 * effort + .018 * breath, turn + .07 * sway, .014 * sin(t) - .026 * sway,
      lerp(dip * effort, gesture?.nod ?? 0, weight) + .024 * breath + nod, gaze)
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1
      const phase = (stride + i * .5) % 1
      const lift = Math.max(0, -sin(phase * PI * 2)) * walk
      const reach = phase < .5 ? .125 - phase * .5 : .125 * cos(phase * PI * 2)
      const leg = rig.legs[i]
      target.set(side * .081 * k, leg.ankle + (heave + .068 * lift) * k, (-.041 + lerp(side * .031, reach, walk)) * k)
      // На развороте каждая стопа остаётся в мировой точке опоры,
      // пока вторая переступает. Большой поворот делим на четверти круга.
      const pivot = meeting?.pivot
      if (pivot && Math.abs(pivot.delta) > .02) {
        const parts = Math.ceil(Math.abs(pivot.delta) / half)
        const step = pivot.delta / parts
        const local = (pivot.progress * parts) % 1
        const first = side * step > 0
        const progress = smoothstep(local, first ? 0 : .5, first ? .5 : 1)
        const correction = (progress - local) * step
        const { x, z } = target
        target.x = x * cos(correction) + z * sin(correction)
        target.z = z * cos(correction) - x * sin(correction)
        target.y += .051 * sin(PI * progress) * Math.min(1, Math.abs(step)) * k
      }
      leg.sole(target, lift * (.19 - .22 * cos(phase * PI * 2)))
    }
    const beat = sin(t * 3.6), wave = cos(t * 3.6)
    const lift = .745 + .063 * effort + .008 * breath
    const depth = .205 + .058 * effort
    const open = role === 'водонос'
    if (tools.left) {
      center.set(.086, lift, depth)
      if (kind === 'carry') center.set(open ? .112 : 0, (open ? .669 : .745) + effort * .037, .244)
      if (kind === 'tend' || kind === 'fish') center.set(.062, lift, depth)
      if (kind === 'cook') center.set(.018, lift, depth)
      if (gesture) center.lerp(target.set(gesture.x, gesture.y, gesture.z), weight)
      rig.left.carry(center.multiplyScalar(k), leftGrip, kind === 'study' || kind === 'trade' ? -.44 : 0, 0)
    } else {
      target.set(.197, .632 + .03 * Math.abs(sway), .042 + .13 * sway)
      if (kind === 'craft') target.lerp(center.set(.061, .896 + .023 * beat, .237), effort)
      if (kind === 'pray') target.lerp(center.set(.038, .875, .199), effort)
      if (gesture) target.lerp(center.set(gesture.x, gesture.y, gesture.z), weight)
      // В разговоре свободная ладонь сопровождает акцент. Если в ней
      // инструмент, сохраняем хват, а отклик читается по корпусу и голове.
      const offer = meeting?.call ?? meeting?.hand ?? 0
      if (offer) target.lerp(meeting?.call ? center.set(.174, 1.018, .168) : center.set(.174, .843, .291), offer)
      rig.left.wrist(target.multiplyScalar(k), 1.25 - .45 * sway - effort - 1.49 * offer, -.24, -half + .88 * offer, .4 - .28 * offer)
    }
    if (tools.right) {
      if (kind === 'cook') {
        center.set(.008 + .04 * beat * effort, lift + .107 + (1 - effort) * .045, depth + .034 * wave * effort)
        rig.right.carry(center.multiplyScalar(k), rightGrip, -.27 + .16 * wave * effort, -.14)
      } else {
        center.set(-.164 + .116 * effort, .689 + .108 * effort, .117 + .123 * effort)
        rig.right.carry(center.multiplyScalar(k), rightGrip, .39 + .27 * beat * effort, -.12 + .51 * effort)
      }
    } else {
      target.set(-.192, .634 + .032 * Math.abs(sway), .039 - .13 * sway)
      let gesture = court ? 0 : effort
      switch (kind) {
        case 'study': case 'trade': center.set(-.016, lift + .053, depth - .044 + .045 * beat); break
        case 'tend': case 'fish': center.set(-.062 + .042 * beat, lift + .078, depth - .064 + .022 * wave); break
        case 'carry':
          center.set(open ? -.053 : -.17, open ? .738 : .742 + effort * .037, .196)
          gesture = open ? effort : 1
          break
        case 'watch': center.set(-.119, 1.095, .137); break
        case 'pray': center.set(-.038, .875, .199); break
        default: center.set(-.18, .77, .124)
      }
      if (tools.left && kind !== 'carry' && meeting?.hand) {
        center.set(-.174, .84, .281)
        gesture = meeting.hand
      }
      target.lerp(center, gesture)
      rig.right.wrist(target.multiplyScalar(k), lerp(1.25 + .45 * sway, -.27, gesture),
        .27 + .52 * gesture, half - (kind === 'watch' ? 1.38 : .24) * gesture, .42 - .24 * gesture)
    }
  }
  const release = () => {
    for (const prop of [tools.right, tools.left]) if (prop) {
      prop.removeFromParent()
      prop.geometry.dispose()
      prop.material.dispose()
    }
    model.position.copy(origin)
    bones.forEach((b, i) => {
      const [position, rotation, scale] = rest[i]
      b.position.copy(position)
      b.quaternion.copy(rotation)
      b.scale.copy(scale)
    })
  }
  return { pose, release }
}

export function createResidentMotion(model: ActorModel, actor: BoardAnimationActor, homeYaw: number, court?: CourtRole) {
  const kind = actor.activity!.kind
  const rig = model.source === 'glb' && (!model.equipment || model.equipment === 'unknown' || model.equipment === 'unarmed')
    ? workPose(model, kind, actor.archetype, court) : undefined
  const offset = [...actor.label].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 0) / 997
  let yaw = homeYaw, gaze = 0, attention = 0, time = 0, near = false, arrived = -10
  let cell: Cell = actor
  let moving: { from: Cell; start: number } | null = null
  let wasWalking = false
  function move(to: Cell, now: number, canStep: (from: Cell) => boolean) {
    if (cell.x !== to.x || cell.y !== to.y) {
      moving = Math.abs(cell.x - to.x) + Math.abs(cell.y - to.y) === 1 && canStep(cell)
        ? { from: cell, start: now } : null
      cell = to
    } else if (moving && !canStep(moving.from)) moving = null
  }
  function frame(now: number, dt: number, hero: Cell | undefined, talking: boolean,
    exchange?: { partner: Cell; speaking: boolean; elapsed: number }, meeting?: MeetingPose) {
    if (talking || (moving && now - moving.start >= 1.04)) moving = null
    // Любая настоящая смена клетки немедленно возвращает управление игре.
    if (meeting && !talking && !moving) {
      near = !!hero
      arrived = -10
      time += dt
      attention = damp(attention, 1, 5, dt)
      yaw = meeting.yaw
      gaze = meeting.gaze
      const scale = model.modelHeight ? model.modelHeight / 1.17 : 1
      const stride = meeting.distance * 2 / scale
      if (rig) rig.pose(time * (.93 + offset * .14) + offset * 13, stride, meeting.gait, 0,
        gaze, meeting.nod, undefined, 0, meeting)
      else {
        if (meeting.walking) model.setPose('walk', stride % 1)
        else if (wasWalking) model.setPose('idle')
        model.update(dt)
      }
      wasWalking = meeting.walking
      return { x: meeting.x, y: meeting.y, yaw, walking: meeting.walking, greeting: false }
    }
    const amount = moving ? smoothstep(now - moving.start, 0, 1.04) : 1
    const gait = moving ? smoothstep(amount, 0, .1) * (1 - smoothstep(amount, .9, 1)) : 0
    const x = moving ? lerp(moving.from.x, cell.x, amount) : cell.x
    const y = moving ? lerp(moving.from.y, cell.y, amount) : cell.y
    if (!talking) time += dt
    const t = time * (.93 + offset * .14) + offset * 13
    const cycle = (t % 8.6)
    const work = smoothstep(cycle, 0, 1.2) * (1 - smoothstep(cycle, 5.2, 6.5))
    if (hero && !near) arrived = now
    near = !!hero
    const greeting = hero && !exchange && !talking && !moving && now - arrived < 2.45
    attention = damp(attention, talking || greeting || exchange ? 1 : 0, 5, dt)
    const gesture = court && rig ? courtGesture(court, t) : undefined
    const weight = gesture ? (1 - attention) * (1 - gait) : 0
    const bearing = moving ? Math.atan2(cell.x - moving.from.x, cell.y - moving.from.y)
      : exchange ? Math.atan2(exchange.partner.x - x, exchange.partner.y - y)
      : hero && (talking || greeting) ? Math.atan2(hero.x - x, hero.y - y)
        : homeYaw + (gesture?.yaw ?? .17 * sin(t * .81))
    const turn = bearing - yaw
    yaw += Math.atan2(sin(turn), cos(turn)) * (1 - Math.exp(-dt * (moving ? 15 : 4)))
    const scan = gesture?.gaze ?? (kind === 'watch' ? .65 * sin(t * 1.05) : (.11 + .38 * (1 - work)) * sin(1.42 * t))
    gaze = damp(gaze, moving || talking ? 0 : greeting || exchange ? T.MathUtils.clamp(Math.sin(turn), -.75, .75) : scan, 7, dt)
    const nod = exchange ? exchange.speaking
      ? .048 * sin(exchange.elapsed * 7) * smoothstep(exchange.elapsed, 0, .45)
      : .14 * sin(PI * smoothstep(exchange.elapsed, 1.25, 2.05))
      : greeting ? .14 * Math.max(0, sin((now - arrived - .35) * 5)) * (1 - smoothstep(now - arrived, .7, 1.15)) : 0
    if (rig) rig.pose(t, amount * 2, gait, work * (1 - attention) * (1 - gait), gaze, nod, gesture, weight)
    else if (!talking) {
      if (moving) model.setPose('walk', (amount * 2) % 1)
      else if (wasWalking) model.setPose('idle')
      model.update(dt)
    }
    wasWalking = !!moving
    return { x, y, yaw, walking: !!moving, greeting }
  }
  return { model, kind, court, frame, move, release() {
    if (rig) rig.release()
    else if (wasWalking) model.setPose('idle', 0)
  } }
}
