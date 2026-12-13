import * as THREE from 'three'
import motions from './astohan-court-motion.json'
import type { ActorModel } from './actor-models'

// Ключи и мимика из tools/blender-figures/council.blend (24 кадра/с).
// В основной сцене исходная поза и кости принадлежат микшеру фигуры.
export type CourtRole = keyof typeof motions.roles

export function courtGesture(role: CourtRole, seconds: number) {
  const keys = motions.roles[role]
  const frame = (seconds * 24) % keys[keys.length - 1][0]
  const next = keys.findIndex(key => key[0] > frame)
  const a = keys[next - 1], b = keys[next]
  const k = THREE.MathUtils.smoothstep(frame, a[0], b[0])
  const mix = (i: number) => THREE.MathUtils.lerp(a[i], b[i], k)
  return { x: mix(1), y: mix(2), z: mix(3), yaw: mix(4), gaze: mix(5), nod: mix(6) }
}

/** Арес на базовом GLB Quaternius. Индексы привязаны к исходной сетке.
 * Процедурный двойник и сменившаяся геометрия остаются без мимики. */
export function kingSpeech(model: ActorModel) {
  if (model.modelKey !== 'hero-male' || model.source !== 'glb') return
  const parts = Object.entries(motions.jaw).flatMap(([name, shape]) => {
    const mesh = model.getObjectByName(name)
    if (!(mesh instanceof THREE.SkinnedMesh)) return []
    const position = mesh.geometry.getAttribute('position')
    if (position.count !== shape.count) return []
    const points = shape.vertices.map(([index, dy, dz]) =>
      ({ index, dy: dy / 100000, dz: dz / 100000, y: position.getY(index), z: position.getZ(index) }))
    return [{ position, points }]
  })
  if (parts.length !== 2) return
  return (seconds: number) => {
    const frame = seconds < 0 ? 0 : (seconds * 24) % (motions.speech.length - 1)
    const i = Math.floor(frame)
    const value = THREE.MathUtils.lerp(motions.speech[i], motions.speech[i + 1], frame - i)
    for (const { position, points } of parts) {
      for (const p of points) {
        position.setY(p.index, p.y + p.dy * value)
        position.setZ(p.index, p.z + p.dz * value)
      }
      position.needsUpdate = true
    }
  }
}
