import {
  AnimationClip, Euler, Group, Object3D, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack,
} from 'three'
import { heldOrientation, type EquipmentRig } from './equipment-rig'

type Point = [number, number, number]
type Style = 'slash' | 'stab' | 'chop' | 'twohanded' | 'unarmed' | 'shaft' | 'spear' | 'staff'
type Swing = [grip: Point, axis: Point]

// Центр хвата и направление предмета в кадре фигурки ростом 1,3.
// +Z смотрит в соседнюю клетку. После касания кисть продолжает движение.
const SWINGS: Record<Style, [Swing, Swing, Swing]> = {
  slash: [
    [[-.42, 1.04, -.12], [-.72, .68, -.3]],
    [[-.12, .86, .49], [.16, .08, 1]],
    [[.21, .63, .34], [.78, -.43, .52]],
  ],
  stab: [
    [[-.25, .79, -.09], [.2, .14, 1]],
    [[-.07, .88, .54], [.04, .02, 1]],
    [[-.08, .85, .45], [.04, -.07, 1]],
  ],
  chop: [
    [[-.24, 1.23, .02], [-.22, .7, -.72]],
    [[-.09, .89, .51], [.05, -.13, 1]],
    [[-.05, .62, .42], [.08, -.68, .75]],
  ],
  twohanded: [
    [[-.08, 1.22, .21], [-.37, .88, -.34]],
    [[0, .88, .46], [.04, .04, 1]],
    [[.12, .63, .33], [.45, -.46, .78]],
  ],
  shaft: [
    [[-.14, .99, .15], [.22, .95, .25]],
    [[-.10, .80, .115], [.3, .15, 1]],
    [[-.04, .72, .10], [.43, -.31, .87]],
  ],
  spear: [
    [[-.25, .79, -.09], [.2, .14, 1]],
    [[-.085, .9, .47], [.04, .02, 1]],
    [[-.11, .83, .35], [.04, -.11, 1]],
  ],
  staff: [
    [[-.37, 1.07, .01], [-.42, .84, -.32]],
    [[-.10, .87, .43], [.08, .11, 1]],
    [[-.06, .66, .32], [.23, -.46, .84]],
  ],
  unarmed: [
    [[-.2, .94, .08], [0, 0, 1]],
    [[-.05, .98, .55], [0, 0, 1]],
    [[-.09, .95, .4], [0, 0, 1]],
  ],
}

export function heroStrikeStyle(style: string, key: string) {
  if (style === 'unarmed') return style
  if (key === 'quarterstaff') return 'staff'
  if (['spear', 'javelin', 'trident', 'lance', 'pike'].includes(key)) return 'spear'
  if (key === 'glaive' || key === 'halberd') return 'polearm'
  if (style === 'twohanded' && key !== 'greatsword') return 'shaft'
  return style
}

const position = (node: Object3D) => node.getWorldPosition(new Vector3())
const rotation = (node: Object3D) => node.getWorldQuaternion(new Quaternion())
function orient(node: Object3D, target: Quaternion) {
  node.quaternion.copy(rotation(node.parent!).invert().multiply(target))
}

function point(node: Object3D, end: Object3D, direction: Vector3) {
  const turn = new Quaternion().setFromUnitVectors(position(end).sub(position(node)).normalize(), direction.normalize())
  orient(node, turn.multiply(rotation(node)))
}

// Два звена постоянной длины. Направление сгиба выбирает сторону локтя
// или колена. За пределом досягаемости конечность почти выпрямляется.
function reach(start: Object3D, mid: Object3D, end: Object3D, target: Vector3, bend: Vector3) {
  const origin = position(start)
  const a = position(mid).distanceTo(origin)
  const b = position(mid).distanceTo(position(end))
  const axis = target.clone().sub(origin)
  const d = Math.max(Math.abs(a - b) + .001, Math.min(axis.length(), (a + b) * .998))
  axis.normalize()
  const along = (a * a + d * d - b * b) / (2 * d)
  const across = Math.sqrt(Math.max(0, a * a - along * along))
  const elbow = bend.addScaledVector(axis, -bend.dot(axis)).normalize().multiplyScalar(across).addScaledVector(axis, along)
  point(start, mid, elbow.clone())
  point(mid, end, axis.multiplyScalar(d).sub(elbow))
}

/**
 * Собираем клипы в стойке калибровки. В бою их играет обычный AnimationMixer,
 * включая покадровую прокрутку, разворот всей фигурки и возврат в idle.
 */
export function heroStrikeClips(root: Group, rig: EquipmentRig, idle: AnimationClip, height: number) {
  const names = ['pelvis', 'spine_01', 'neck_01', 'thigh_r', 'calf_r', 'foot_r', 'thigh_l', 'calf_l', 'foot_l',
    'upperarm_r', 'lowerarm_r', 'hand_r', 'upperarm_l', 'lowerarm_l', 'hand_l']
  const bones = names.map(name => root.getObjectByName(name))
  const rightGrip = rig.getGrip('right'), leftGrip = rig.getGrip('left')
  const clips = new Map<string, AnimationClip>()
  if (!rightGrip || !leftGrip || !bones.every((bone): bone is Object3D => Boolean(bone?.parent))) return clips
  const [pelvis, spine, neck, thighR, calfR, footR, thighL, calfL, footL, armR, elbowR, handR, armL, elbowL, handL] = bones
  const rest = bones.map(bone => bone.quaternion.clone())
  const hips = pelvis.position.clone()
  const reset = () => {
    bones.forEach((bone, i) => bone.quaternion.copy(rest[i]))
    pelvis.position.copy(hips)
  }
  const size = height / 1.3
  const at = (...p: Point) => new Vector3(...p).multiplyScalar(size)
  const start = position(pelvis), chest = rotation(spine), head = rotation(neck)
  const feet = [footR, footL].map(node => ({ at: position(node), rotation: rotation(node) }))
  const left = rotation(handL), right = rotation(handR)
  const still = idle.tracks.filter(track => !names.some(name => track.name === name + '.quaternion') && track.name !== 'pelvis.position')
    .map(track => track.clone().trim(track.times[0], track.times[0]).shift(-track.times[0]))
  // Глефа и алебарда используют тот же двуручный взмах, но в исходной
  // стойке их древко вертикально, а рукоять секиры наклонена вперёд.
  const styles: (Style | 'polearm')[] = [...Object.keys(SWINGS) as Style[], 'polearm']
  for (const style of styles) {
    const [back, contact, finish] = SWINGS[style === 'polearm' ? 'shaft' : style]
    const shaft = style === 'shaft' || style === 'polearm'
    const heavy = style === 'twohanded' || shaft
    const jab = style === 'unarmed'
    const turn = heavy ? .38 : style === 'slash' ? .68 : .53
    const frames: number[] = [], positions: number[] = []
    const rotations = bones.map(() => [] as number[])
    const rightAngles: number[] = [], leftAngles: number[] = []
    const upright = style === 'spear' || style === 'staff' || style === 'polearm'
    const held = heldOrientation(upright ? 'staff' : 'blade', 'right', new Quaternion())
    const key = (time: number, swing?: Swing, yaw = 0, lean = 0, drop = 0, step = 0, lift = 0) => {
      reset()
      if (swing) {
        pelvis.position.copy(pelvis.parent!.worldToLocal(start.clone().add(at(-.02 * step, -drop, .082 * step))))
        orient(spine, new Quaternion().setFromEuler(new Euler(lean, yaw, -.055 * step)).multiply(chest))
        orient(neck, new Quaternion().setFromEuler(new Euler(lean * .35, yaw * .22, 0)).multiply(head))
        reach(thighR, calfR, footR, feet[0].at.clone().add(at(0, lift, .34 * step)), new Vector3(-.25, 0, 1))
        reach(thighL, calfL, footL, feet[1].at.clone().add(at(0, 0, -.18 * step)), new Vector3(.35, 0, 1))
        orient(footR, feet[0].rotation)
        orient(footL, feet[1].rotation)

        const [spot, direction] = swing
        const axis = new Vector3(...direction).normalize()
        const grip = at(...spot)
        // Кисть продолжает предплечье. Предмет поворачивается в центре
        // ладони независимо от сгиба запястья, щит сохраняет лицевую сторону.
        const guard = heavy ? grip.clone().addScaledVector(axis, (shaft ? .325 : -.072) * size)
          : jab ? at(.15, .95, .19) : at(.24, .84, .25 - step * .17)
        const palm = (arm: Object3D, elbow: Object3D, hand: Object3D, socket: Group, goal: Vector3, side: number) => {
          const offset = goal.clone().sub(position(arm)).normalize().multiplyScalar(socket.position.length() * root.scale.x)
          reach(arm, elbow, hand, goal.clone().sub(offset), new Vector3(side * .75, -1, -.34))
          point(hand, socket, goal.clone().sub(position(hand)))
        }
        palm(armR, elbowR, handR, rightGrip, grip, -1)
        palm(armL, elbowL, handL, leftGrip, guard, 1)
        const aim = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0).applyQuaternion(held), axis)
        rightAngles.push(...rotation(handR).invert().multiply(aim).multiply(right).toArray())
        leftAngles.push(...rotation(handL).invert().multiply(left).toArray())
      } else {
        rightAngles.push(0, 0, 0, 1)
        leftAngles.push(0, 0, 0, 1)
      }
      frames.push(time)
      positions.push(...pelvis.position.toArray())
      bones.forEach((bone, i) => rotations[i].push(...bone.quaternion.toArray()))
    }
    key(0)
    key(.165, back, -.42, -.085, .05, -.14, .025)
    key(.30, contact, turn, .19, .092, 1)
    key(.335, contact, turn, .19, .092, 1)
    key(jab ? .41 : .49, finish, turn * 1.2, .25, .107, .98)
    key(.72, heavy ? [[-.055, .84, .19], [.23, .79, .53]] : [[-.21, .82, .21], [-.2, .36, 1]], .05, .025, .055, .39, .05)
    key(1)
    clips.set('attack:' + style, new AnimationClip('Attack_' + style, 1, [...still,
      new QuaternionKeyframeTrack(rightGrip.uuid + '.quaternion', frames, rightAngles),
      new QuaternionKeyframeTrack(leftGrip.uuid + '.quaternion', frames, leftAngles),
      new VectorKeyframeTrack('pelvis.position', frames, positions),
      ...bones.map((bone, i) => new QuaternionKeyframeTrack(bone.name + '.quaternion', frames, rotations[i])),
    ]))
  }
  reset()
  root.updateMatrixWorld(true)
  return clips
}
