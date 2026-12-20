import * as THREE from 'three'
import { batch, byDetail, clamp01, noise, smoothstep, type resources } from './spell-showcase-kit'
import type { MotifAnchor } from './spell-showcase-motifs'
import { radiance } from './spell-showcase-radiance'
import type { SpellEffectDetail } from './spell-effects'
import type { SpellMotif } from './spell-motifs'

/** Маховое перо с выгнутым стержнем, асимметричными опахалами и прорезями. */
function featherGeometry(steps: number) {
  const positions: number[] = [], colors: number[] = [], indices: number[] = []
  const pigment = new THREE.Color(), tip = new THREE.Color(0xfff6bf)
  const plumes = [0x29707d, 0x55dcca, 0xffefb8, 0xfffcd3, 0x91ffdc, 0x2dabae, 0x9fe5bc]
  const widths = [-1, -.64, -.045, .045, .2, .61, .8]
  for (let row = 0; row <= steps; row++) {
    const t = row / steps
    const arch = Math.sin(t * Math.PI)
    const breadth = Math.sin(Math.PI * t ** .86) ** .72
    for (let col = 0; col < widths.length; col++) {
      const across = widths[col]
      const split = row % 5 === 3 && col === 0 && t > .4 ? .58 : 1
      const vein = Math.abs(across) * breadth
      positions.push(t + .094 * vein, -.093 * arch + split * across * breadth, (.32 - .57 * vein) * arch)
      pigment.setHex(plumes[col]).lerp(tip, smoothstep(.72, 1, t) * .94)
      colors.push(pigment.r, pigment.g, pigment.b, (.48 + .5 * t) * (col === 0 ? .52 : 1))
      if (row && col) {
        const i = row * widths.length + col
        const prev = i - widths.length
        indices.push(prev - 1, i - 1, i, i, prev, prev - 1)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  geometry.setIndex(indices)
  return geometry
}

/** Сначала поднимается плечо, затем раскрывается кисть и догоняют концы
 * маховых перьев. При обратном взмахе нижний ряд отстаёт от верхнего. */
export function wingLayer(
  rig: Pick<ReturnType<typeof resources>, 'track' | 'material'> & { group: THREE.Group },
  anchors: readonly MotifAnchor[], motif: SpellMotif, detail: SpellEffectDetail,
) {
  const { count, movement, power } = motif
  const simple = count * anchors.length > 3
  const primaries = simple ? byDetail(detail, 8, 6, 5) : byDetail(detail, 11, 9, 7)
  const coverts = simple ? 0 : byDetail(detail, 8, 6, 0)
  const per = primaries + coverts
  const wings = anchors.length * count
  const material = rig.material(new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, vertexColors: true, side: THREE.DoubleSide, forceSinglePass: true,
  }))
  const feathers = batch(rig.group, rig.track(featherGeometry(simple ? 7 : byDetail(detail, 13, 9, 6))), material, wings * per)
  const veil = detail === 'minimal' ? null : radiance(rig.group, rig, wings, '#40f7d8', .2)
  const seeds = simple ? byDetail(detail, 6, 4, 2) : byDetail(detail, 16, 8, 3)
  const sparks = batch(rig.group, rig.track(new THREE.OctahedronGeometry()),
    rig.material(new THREE.MeshBasicMaterial({ color: '#fff2a1', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })), wings * seeds)
  const origin = new THREE.Vector3(), position = new THREE.Vector3()
  const turn = new THREE.Quaternion(), frame = new THREE.Quaternion(), angles = new THREE.Euler()
  const at = (x: number, y: number, z: number, scale: number) => position.set(x, y, z).multiplyScalar(scale).applyQuaternion(frame).add(origin)
  return (progress: number) => {
    const fade = smoothstep(.03, .17, progress) * (1 - smoothstep(.66, .96, progress))
    material.opacity = fade
    for (let wing = 0; wing < wings; wing++) {
      const { feet, width = 1, delay = 0 } = anchors[Math.floor(wing / count)]
      const t = clamp01(progress - delay)
      const gather = movement === 'gather' ? 1 - smoothstep(.1, .72, t) : 0
      const pulse = movement === 'pulse' ? .19 * Math.sin(t * Math.PI * 4) : 0
      const scale = Math.max(1, width * .8) * (count > 2 ? .62 : 1) * (.85 + .05 * power + pulse + (movement === 'rise' ? .14 * smoothstep(.08, .35, t) : 0))
      const open = smoothstep(.04, .33, t)
      const beat = Math.sin((t - .23) * 11)
      const yaw = wing * Math.PI * 2 / count + (movement === 'orbit' ? t * Math.PI * 2 : movement === 'split' ? .74 * open : 0)
      const ascent = movement === 'rise' ? smoothstep(.26, .63, t) : 0
      const flap = (.13 + .24 * ascent) * beat - .35 * (1 - open) + (movement === 'bloom' ? open * .6 : 0)
      const side = Math.cos(yaw)
      frame.setFromEuler(angles.set(-.3 * side, yaw, flap, 'YXZ'))
      origin.copy(feet)
      const outward = gather * .86 + (movement === 'surge' || movement === 'split' ? open * .57 : 0)
      origin.x += Math.cos(yaw) * outward
      origin.z -= Math.sin(yaw) * outward
      origin.y += (.55 + .19 * open + .59 * ascent + .27 * smoothstep(.6, 1, t)) * scale
      if (movement === 'fall') origin.y += 1.66 * (1 - t)
      veil?.place(wing, at(.83 * open, .4, 0, scale), .96 * scale * open, .76 * scale, .74 * scale, fade)
      for (let i = 0; i < per; i++) {
        const upper = i >= primaries
        const s = upper ? (i - primaries) / (coverts - 1) : i / (primaries - 1)
        const unfurl = smoothstep(.045 + .075 * s, .23 + .13 * s, t)
        const shoulder = Math.sin(s * Math.PI * .61)
        const x = .064 + s * (upper ? .17 : .53) * open
        const y = .025 + shoulder * (upper ? .24 : .58) * open
        const dx = (upper ? .29 + .59 * s : .25 + .92 * s ** .77) * (.24 + .76 * unfurl)
        const dy = (upper ? -.19 + .81 * s : -.34 - .16 * shoulder + 1.13 * s ** 1.8)
          + .12 * s * Math.sin(t * 11 - 1.5 * s) - .46 * (1 - unfurl)
        const length = Math.hypot(dx, dy)
        const size = scale * (.37 + .63 * open) * (1 - .25 * smoothstep(.66, .95, t))
        const breadth = (upper ? .117 : .158) * size * (.68 + .32 * s)
        turn.setFromEuler(angles.set(.12 * Math.sin(9 * t + 5 * s), -.09 * shoulder * side, Math.atan2(dy, dx), 'ZXY')).premultiply(frame)
        feathers.place(wing * per + i, at(x, y, ((upper ? .082 : 0) + .08 * shoulder) * side, scale), length * size, breadth, breadth, upper ? 1 : .84, turn)
      }
      for (let i = 0; i < seeds; i++) {
        const age = clamp01((t - .12 - .46 * noise(i + 2.8)) / .38)
        const r = .015 * Math.sin(Math.PI * age) ** .65 * scale
        sparks.place(wing * seeds + i, at(.25 + 1.45 * noise(i * 3.1) + age * .28,
          -.44 + .91 * noise(i * 1.18) + age * .56, .28 * Math.sin(i * 7 + age * 5), scale), r, r * 2.5, r, .9, frame)
      }
    }
    feathers.commit(); veil?.commit(); sparks.commit()
  }
}
