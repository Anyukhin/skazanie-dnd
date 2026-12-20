import * as THREE from 'three'
import { wingLayer } from './spell-showcase-wings'
import { radiance } from './spell-showcase-radiance'
import type { SpellEffectDetail } from './spell-effects'
import type { SpellMotif } from './spell-motifs'
import { additive, batch, clamp01, easeOutCubic, glow, smoothstep, type resources } from './spell-showcase-kit'

const TAU = Math.PI * 2
type Knot = [x: number, y: number, radius: number, z?: number]

/**
 * У штриха есть хребет и два полупрозрачных края. Ширина меняется вдоль
 * изгиба, ребро подсвечено. Все прожилки листа или звенья цепи входят в одну
 * геометрию, все её повторы у всех целей укладываются в один InstancedMesh.
 */
function strokeGeometry(shape: SpellMotif['shape']) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  function sweep(path: Knot[]) {
    for (let i = 0; i < path.length; i++) {
      const [x, y, radius, z = 0] = path[i]
      const a = path[Math.max(0, i - 1)], b = path[Math.min(i + 1, path.length - 1)]
      const dx = b[0] - a[0], dy = b[1] - a[1]
      const width = radius / (Math.hypot(dx, dy) || 1)
      const j = positions.length / 3
      positions.push(x - dy * width, y + dx * width, z, x, y, z + radius * .8, x + dy * width, y - dx * width, z)
      const t = i / (path.length - 1)
      const level = .66 + .34 * Math.sin(Math.PI * t)
      colors.push(.013, .018, .03, level, level, level, .24, .19, .12)
      if (i) indices.push(j - 3, j - 2, j, j, j - 2, j + 1, j - 2, j - 1, j + 1, j + 1, j - 1, j + 2)
    }
  }
  function curve(steps: number, at: (t: number) => Knot) {
    sweep(Array.from({ length: steps + 1 }, (_, index) => at(index / steps)))
  }
  switch (shape) {
    case 'petal':
      curve(12, t => [.09 * Math.sin(t * Math.PI), t - .55,
        .32 * Math.sin(Math.PI * t ** 1.34) ** .68, .18 * Math.sin(Math.PI * t) - .07 * t])
      curve(9, t => [.09 * Math.sin(t * Math.PI), t - .55, .023 * (1 - t), .4 * Math.sin(Math.PI * t) - .07 * t])
      break
    case 'feather':
      curve(15, t => [-.24 + .46 * t + .074 * Math.sin(t * Math.PI), 1.3 * t - .66, .026 * (1 - .75 * t), .14 * Math.sin(Math.PI * t)])
      for (let i = 0; i < 9; i++) {
        const t = .16 + .076 * i, arch = Math.sin(t * Math.PI)
        const x = -.24 + .46 * t + .074 * arch, y = 1.3 * t - .66
        const w = .24 * arch
        sweep([[x - .72 * w, y + .31, 0], [x - .54 * w, y + .16, .05, .06], [x, y, .052, .14 * arch],
          [x + .79 * w, y + .085, .046, .12], [x + 1.27 * w, y + .24, 0, .04]])
      }
      break
    case 'vine':
      curve(12, t => [.17 * Math.sin(t * TAU), 1.5 * (t - .5), .082 * (1 - t * .8), .15 * Math.cos(t * TAU)])
      for (const sign of [-1, 1]) sweep([[sign * .14, -sign * .31, .035], [sign * .3, -sign * .31 + .1, .107], [sign * .4, -sign * .31 + .31, 0, .09]])
      break
    case 'wave':
      curve(12, t => [1.65 * (t - .5), .24 * Math.sin(t * TAU), .14 * Math.sin(Math.PI * t), .15 * Math.cos(t * TAU)])
      break
    case 'shard':
      sweep([[-.12, -.62, 0], [-.09, -.35, .19, .12], [.03, .03, .14, .09], [.19, .7, 0]])
      break
    case 'ember':
      sweep([[0, -.52, 0], [-.05, -.34, .24], [-.02, -.09, .26], [.12, .23, .1, .15], [-.11, .69, 0]])
      sweep([[0, -.38, .08], [.24, -.09, .08], [.36, .34, 0, -.1]])
      break
    case 'rune':
      sweep([[-.3, -.48, 0], [-.24, .18, .066], [.04, .54, .08], [.29, .17, .055], [-.1, -.14, .042], [.4, -.47, 0]])
      break
    case 'eye':
      for (const sign of [-1, 1]) curve(8, t => [1.35 * (t - .5), sign * .32 * Math.sin(Math.PI * t), .05, .15 * Math.sin(Math.PI * t)])
      sweep([[0, -.26, 0, .17], [0, 0, .16, .21], [0, .26, 0, .17]])
      break
    case 'prism':
      for (const sign of [-1, 1]) sweep([[0, -.66, .02], [sign * .32, -.1, .085], [sign * .26, .27, .066], [0, .66, .02]])
      sweep([[0, -.66, 0], [0, -.1, .065, .29], [0, .66, 0]])
      break
    case 'veil':
      curve(10, t => [.2 * Math.sin(t * TAU), 1.7 * (t - .5), .39 * Math.sin(t * Math.PI) ** .65, .25 * Math.cos(t * TAU)])
      break
    case 'fang':
      sweep([[-.27, .47, .04], [-.12, .3, .19], [.07, .03, .145, .09], [.12, -.34, .08, .11], [.04, -.69, 0, .14]])
      break
    case 'star':
      for (let i = 0; i < 6; i++) {
        const x = Math.sin(i * TAU / 6), y = Math.cos(i * TAU / 6)
        sweep([[0, 0, .06], [x * .12, y * .12, .078], [x * .5, y * .74, 0, .1]])
      }
      break
    case 'gate':
      sweep([[-.49, -.77, 0], [-.49, .24, .08], [-.35, .55, .082], [0, .75, .1, .1], [.35, .55, .082], [.49, .24, .08], [.49, -.77, 0]])
      break
    case 'chain':
      for (const side of [-1, 1]) curve(12, t => [.16 * Math.cos(t * TAU), .33 * Math.sin(t * TAU) + side * .24, .064, side * .18 * Math.cos(t * TAU)])
      break
    case 'spiral':
      curve(18, t => [.5 * Math.cos(t * TAU * 1.6), 1.3 * (t - .5), .086 * Math.sin(t * Math.PI), .5 * Math.sin(t * TAU * 1.6)])
      break
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  return geometry
}

/** Только уже проверенные точки формы. Запаздывание считается в долях familyBeat. */
export type MotifAnchor = { feet: THREE.Vector3; width?: number; delay?: number; strength?: number; yaw?: number }

export function motifLayer(
  rig: Pick<ReturnType<typeof resources>, 'track' | 'material'> & { group: THREE.Group },
  motif: SpellMotif, color: string, anchors: readonly MotifAnchor[], detail: SpellEffectDetail = 'full',
) {
  const { shape, movement, count, power } = motif
  if (shape === 'wing') return wingLayer(rig, anchors, motif, detail)
  const material = rig.material(additive(glow(color, 1.4), shape === 'veil' ? .44 : .72, {
    vertexColors: true, side: THREE.DoubleSide,
  }))
  material.forceSinglePass = true
  const layer = batch(rig.group, rig.track(strokeGeometry(shape)), material, count * anchors.length)
  const haze = detail === 'minimal' ? null : radiance(rig.group, rig, count * anchors.length, color, .14)
  const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), euler = new THREE.Euler()
  const size = (.75 + power * .078) * (count === 1 ? 1.34 : count >= 6 ? .81 : 1)
  return (progress: number) => {
    for (let target = 0; target < anchors.length; target++) {
      const { feet, width = 1, delay = 0, strength = 1 } = anchors[target]
      const scale = Math.max(1, width * .8)
      for (let i = 0; i < count; i++) {
        const slot = target * count + i
        const stagger = movement === 'split' ? 0 : .085 * i / count
        const t = clamp01((progress - delay - stagger) / Math.max(.15, .95 - delay - stagger))
        if (t <= 0 || t >= 1) { layer.hide(slot); haze?.hide(slot); continue }
        const open = smoothstep(0, .29, t), close = smoothstep(.62, 1, t)
        const arc = Math.sin(Math.PI * t)
        const spread = easeOutCubic(t)
        let angle = TAU * i / count + .35, radius = .52, height = .84, pitch = -.32, roll = 0
        let length = 1
        switch (movement) {
          case 'bloom':
            radius = .12 + .56 * open
            height = .24 + .38 * open + .42 * close
            pitch = .05 + 1.07 * open
            break
          case 'gather':
            radius = 1.22 - .95 * spread
            angle += 2.25 * t
            height = 1.38 - .7 * spread
            pitch = -1.08 * (1 - close)
            break
          case 'orbit':
            angle += t * TAU * .82
            height += .34 * Math.sin(angle * 2)
            radius += .13 * arc
            roll = -.58
            break
          case 'rise':
            height = .14 + 1.68 * t
            angle += 1.25 * t
            length = .7 + .52 * arc
            break
          case 'fall':
            height = 2.17 - 1.84 * smoothstep(0, .74, t)
            if (shape === 'chain') {
              radius = 1.04 - .67 * smoothstep(.14, .67, t)
              height += .62
              angle += .66 * open
            }
            radius += .24 * (1 - t)
            pitch = .4
            length = .65 + .62 * arc
            break
          case 'surge':
            radius = .12 + .98 * spread
            pitch = 1.34
            height = .24 + .59 * arc
            length = .64 + .74 * arc
            break
          case 'pulse': {
            const beat = Math.sin(Math.PI * t * 2) ** 2
            radius = .47 + .18 * beat
            height += .19 * beat
            length = .69 + .51 * beat
            break
          }
          case 'split':
            angle += (i % 2 ? -1 : 1) * .32 * open
            height += (i % 2 ? -1 : 1) * .3 * open
            radius = .14 + .76 * open + .32 * close
            if (shape === 'spiral') {
              // Из памяти поднимаются нити и скручиваются обратно к вискам.
              radius *= 1 - .78 * smoothstep(.46, .88, t)
              height += .44 + .34 * arc
              angle += 2.8 * t
              pitch = -.8 + 1.7 * t
            }
            roll = (i % 2 ? -1 : 1) * .64 * arc
            break
        }
        if (shape === 'fang' && movement === 'bloom') {
          // Из земли выходят когти и загибаются к центру круга призыва.
          pitch = Math.PI - .46 * open
          length = 1.36
          height = .54 * open
          radius = .83 - .16 * close
        }
        if (count === 1 && (shape === 'gate' || shape === 'eye')) {
          radius = 0
          height += .58
        }
        position.set(feet.x + Math.sin(angle) * radius * scale, feet.y + height * scale, feet.z + Math.cos(angle) * radius * scale)
        rotation.setFromEuler(euler.set(pitch, angle, roll, 'YXZ'))
        const s = scale * size * (.36 + .64 * open) * (1 - .45 * close)
        const level = open * (1 - close) * strength
        layer.place(slot, position, s, s * length, s, level, rotation)
        haze?.place(slot, position, s * .69, s * length * .92, s * .66, level, rotation)
      }
    }
    layer.commit()
    haze?.commit()
  }
}
