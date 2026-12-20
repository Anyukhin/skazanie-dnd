import * as THREE from 'three'
import { additive, batch, byDetail, clamp01, noise, smoothstep, UP, type resources } from './spell-showcase-kit'
import { radiance } from './spell-showcase-radiance'
import type { SpellEffectDetail } from './spell-effects'

// Одна небольшая карта температуры на все клубы. Низкие частоты дают
// завиток, высокие разрывают остывающий край. Без загрузки и без canvas.
function makePlume() {
  const side = 80
  const pixels = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const u = (2 * x + 1) / side - 1, v = (2 * y + 1) / side - 1
    const radius = Math.hypot(u, v)
    const twist = 3.4 * radius
    const a = u * Math.cos(twist) + v * Math.sin(twist)
    const b = v * Math.cos(twist) - u * Math.sin(twist)
    const billow = Math.sin(9 * a + 3 * b) * Math.cos(11 * b - a)
    const curl = Math.sin(29 * a - 13 * b + billow) * Math.cos(31 * b + 8 * a)
    const heat = clamp01(.86 - radius + .22 * billow + .14 * curl + .07 * Math.sin(74 * u + 50 * v + 3 * curl))
    const i = (y * side + x) * 4
    pixels[i] = 255
    pixels[i + 1] = 3 + 140 * heat ** 3.2
    pixels[i + 2] = 41 * heat ** 5
    pixels[i + 3] = 255 * smoothstep(.08, .73, heat) * (1 - smoothstep(.65, 1, radius))
  }
  return pixels
}
let plume: ReturnType<typeof makePlume> | undefined

export function fireCloud(
  group: THREE.Group, surface: Pick<ReturnType<typeof resources>, 'track' | 'material'>,
  detail: SpellEffectDetail, center: THREE.Vector3, floor: number, radius: number,
) {
  const count = byDetail(detail, 54, 32, 16)
  const cloud = radiance(group, surface, count, '#ffffff', .32, plume ??= makePlume())
  const glow = radiance(group, surface, 1, '#ff6314', .51)
  const cinders = batch(group, surface.track(new THREE.OctahedronGeometry()),
    surface.material(additive('#ffca62', .96)), count * 2)
  const position = new THREE.Vector3(), axis = new THREE.Vector3(), spin = new THREE.Quaternion()
  const seeds = Array.from({ length: count * 2 }, (_, i) => ({
    angle: 2.4 * i, speed: noise(3.2 * i), lift: noise(7.7 * i), spin: noise(13 * i), delay: noise(i * 5 + .31),
  }))
  return (orb: THREE.Vector3, from: THREE.Vector3, flying: boolean, blast: boolean, travel: number, age: number) => {
    cloud.mesh.visible = glow.mesh.visible = cinders.mesh.visible = flying || blast
    if (!flying && !blast) return
    cloud.hideAll(); glow.hideAll(); cinders.hideAll()
    if (flying) {
      glow.place(0, orb, 1.1 + .26 * travel)
      const trail = Math.min(count, 13)
      for (let i = 0; i < trail; i++) {
        const t = i / trail, phase = travel * 17 - t * 9
        position.lerpVectors(orb, from, .43 * t)
        position.y += .15 * Math.sin(phase) + t * .1
        position.z += .14 * Math.cos(phase)
        const size = (.58 - .37 * t) * (.8 + .2 * seeds[i].speed)
        spin.setFromAxisAngle(UP, phase)
        cloud.place(i, position, size, size, size, (1 - t) ** 2, spin)
      }
    } else {
      const expand = 1 - (1 - clamp01(age / .55)) ** 3
      const fade = 1 - smoothstep(.21, .89, age)
      const spread = radius * (.53 + expand * .52)
      glow.place(0, center, spread, radius * .15, spread, fade ** 3)
      for (let i = 0; i < count; i++) {
        const s = seeds[i]
        const t = clamp01((age - s.delay * .095) / .86)
        if (t <= 0 || t >= 1) continue
        const front = 1 - (1 - clamp01(2 * t)) ** 3
        const angle = s.angle + .34 * t
        const reach = radius * front * (.21 + .65 * s.speed)
        const height = radius * (.046 + .29 * t) * (.51 + s.lift)
        position.set(center.x + Math.cos(angle) * reach, floor + height, center.z + Math.sin(angle) * reach)
        const size = radius * (.17 + .15 * s.spin) * (.68 + .52 * front) * (1 - .41 * t)
        spin.setFromAxisAngle(UP, angle + t * (s.spin - .45) * 6)
        cloud.place(i, position, size, size * (.73 + t * .86), size, fade ** 2.8 * (.24 + .48 * s.lift), spin)
      }
    }
    // Быстрые крупицы опережают клубы и под действием тяжести падают на пол.
    for (let i = 0; i < (flying ? count / 2 : count * 2); i++) {
      const s = seeds[i]
      const t = flying ? (s.delay + travel * 3) % 1 : clamp01((age - .085 * s.delay) / .83)
      if (t <= 0 || t >= 1) continue
      const v = flying ? .32 : radius * (.49 + .54 * s.speed)
      axis.set(v * Math.cos(s.angle), (.18 + .58 * s.lift) * (flying ? .57 : radius), v * Math.sin(s.angle))
      if (flying) position.lerpVectors(orb, from, t * .53).addScaledVector(axis, t)
      else {
        position.copy(center).addScaledVector(axis, 1 - (1 - t) ** 3)
        position.y = floor + .17 + radius * (t * (.56 + .81 * s.lift) - 1.52 * t * t)
        if (position.y < floor) continue
        axis.y -= 2.4 * t * radius
      }
      spin.setFromUnitVectors(UP, axis.normalize())
      const r = (.008 + .022 * s.spin) * (1 - t ** 2)
      cinders.place(i, position, r, r * (flying ? 2 : 5.2 - 4.1 * t), r, 1 - t, spin)
    }
    cloud.commit(); glow.commit(); cinders.commit()
  }
}
