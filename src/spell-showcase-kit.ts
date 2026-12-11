/**
 * Общий набор образцовых 3D-эффектов заклинаний (приём «Огненного шара»):
 * светящиеся аддитивные материалы, слой одинаковых деталей одной отрисовкой
 * (`batch`), готовые геометрии (звено, мягкое пятно, сектор, язык пламени,
 * столб света) и доступ к данным такта — клетки области, цели с известным
 * исходом, туман войны.
 *
 * Правила для эффекта, собранного из набора:
 * - область и цели — только из такта; скрытая точка эффект не рисует,
 *   частично скрытая область отдаётся прежнему пути (`openCells` → `null`);
 * - повторяющиеся детали — `batch` (InstancedMesh), своих шейдеров нет;
 * - свет — через `effectLightRig`, не больше двух источников, к progress 1 гаснет;
 * - `update(progress)` не выделяет память: временные точки — `pointA…pointC`.
 */

import * as THREE from 'three'
import { visualPoint } from './board3d-spell-effects'
import { cellAt, revealedAt } from './tactical-map-client'
import { spellBurstCells, targetOutcomeIsConfirmed, type SpellEffectDetail } from './spell-effects'
import type { ActorFootprint, TacticalMap } from './types'
import type { BoardPoint, SpellAnimationCue } from './combat-animation'

export type Actor = BoardPoint & { id: string; footprint?: ActorFootprint }
export type Effect = { group: THREE.Group; update: (progress: number) => void; dispose: () => void }
export type BurstCue = Extract<SpellAnimationCue, { kind: 'burst' }>
export type ProjectileCue = Extract<SpellAnimationCue, { kind: 'projectile' }>
export type ChannelCue = Extract<SpellAnimationCue, { kind: 'channel' }>


export const clamp01 = (value: number) => Math.max(0, Math.min(1, Number(value) || 0))
export const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / Math.max(1e-6, to - from))
  return t * t * (3 - 2 * t)
}
export const easeOutCubic = (value: number) => 1 - (1 - clamp01(value)) ** 3
export const easeOutBack = (value: number) => {
  const t = clamp01(value) - 1
  return 1 + t * t * (2.7 * t + 1.7)
}
/** Детерминированный шум: рисунок один и тот же при повторе реплики. */
export const noise = (seed: number) => {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return value - Math.floor(value)
}
export const signed = (seed: number) => noise(seed) * 2 - 1

export const UP = new THREE.Vector3(0, 1, 0)
export const matrix = new THREE.Matrix4()
export const quaternion = new THREE.Quaternion()
export const identity = new THREE.Quaternion()
export const scaleVector = new THREE.Vector3()
export const direction = new THREE.Vector3()
export const tint = new THREE.Color()
export const pointA = new THREE.Vector3()
export const pointB = new THREE.Vector3()
export const pointC = new THREE.Vector3()
export const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0)

export function glow(color: THREE.ColorRepresentation, strength: number) {
  return new THREE.Color(color).multiplyScalar(strength)
}

export function additive(color: THREE.ColorRepresentation, opacity: number, extra: THREE.MeshBasicMaterialParameters = {}) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, ...extra })
}

export function resources() {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  return {
    track: <T extends THREE.BufferGeometry>(geometry: T) => { geometries.add(geometry); return geometry },
    material: <T extends THREE.Material>(value: T) => { materials.add(value); return value },
    dispose(group: THREE.Group) {
      group.removeFromParent()
      // Матрицы и цвета экземпляров принадлежат самому InstancedMesh.
      group.traverse((child) => { if (child instanceof THREE.InstancedMesh) child.dispose() })
      geometries.forEach((geometry) => geometry.dispose())
      materials.forEach((entry) => entry.dispose())
    },
  }
}

/** Слой одинаковых деталей одной отрисовкой. Яркость — цветом экземпляра. */
export function batch(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, count: number) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count))
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  for (let index = 0; index < mesh.count; index += 1) {
    mesh.setMatrixAt(index, HIDDEN)
    mesh.setColorAt(index, tint.setScalar(1))
  }
  group.add(mesh)
  return {
    mesh,
    /** Деталь в точке: масштаб по осям, яркость 0…1. */
    place(index: number, position: THREE.Vector3, sx: number, sy = sx, sz = sx, brightness = 1, rotation: THREE.Quaternion = identity) {
      if (index >= mesh.count) return
      mesh.setMatrixAt(index, matrix.compose(position, rotation, scaleVector.set(sx, sy, sz)))
      mesh.setColorAt(index, tint.setScalar(clamp01(brightness)))
    },
    /** Деталь с основанием в `from`, вытянутая до `to` (геометрия растёт вдоль +Y от нуля). */
    stretch(index: number, from: THREE.Vector3, to: THREE.Vector3, radius: number, brightness = 1) {
      if (index >= mesh.count) return
      direction.subVectors(to, from)
      const length = direction.length()
      if (length < 1e-4 || brightness <= .004) { mesh.setMatrixAt(index, HIDDEN); return }
      quaternion.setFromUnitVectors(UP, direction.multiplyScalar(1 / length))
      mesh.setMatrixAt(index, matrix.compose(from, quaternion, scaleVector.set(radius, length, radius)))
      mesh.setColorAt(index, tint.setScalar(clamp01(brightness)))
    },
    hide(index: number) {
      if (index < mesh.count) mesh.setMatrixAt(index, HIDDEN)
    },
    hideAll() {
      for (let index = 0; index < mesh.count; index += 1) mesh.setMatrixAt(index, HIDDEN)
    },
    commit() {
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
  }
}

/** Цилиндр единичной длины с основанием в нуле: звено разряда, след, струя. */
export function rodGeometry(radius: number, segments: number) {
  const geometry = new THREE.CylinderGeometry(radius, radius, 1, segments, 1, true)
  geometry.translate(0, .5, 0)
  return geometry
}

/** Мягкое пятно на полу: яркая середина, чёрный край (аддитивно — прозрачный). */
export function softDiscGeometry(segments: number) {
  const geometry = new THREE.CircleGeometry(1, segments)
  geometry.rotateX(-Math.PI / 2)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const level = (1 - clamp01(Math.hypot(positions.getX(index), positions.getZ(index)))) ** 1.6
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/**
 * Сектор на полу с вершиной в нуле вдоль +X: радиус 1, полуугол `half`.
 * Вершинный цвет гаснет к дуге и к краям сектора.
 */
export function fanGeometry(half: number, rings: number, slices: number) {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  for (let ring = 0; ring <= rings; ring += 1) for (let slice = 0; slice <= slices; slice += 1) {
    const radius = ring / rings
    const across = slice / slices * 2 - 1
    const angle = across * half
    positions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
    const level = (1 - radius) ** .8 * (1 - across * across) ** .7 * (radius < .04 ? .4 : 1)
    colors.push(level, level, level)
  }
  const row = slices + 1
  for (let ring = 0; ring < rings; ring += 1) for (let slice = 0; slice < slices; slice += 1) {
    const a = ring * row + slice
    indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  return geometry
}

/** Язык пламени: капля вдоль +Y от нуля до единицы, горячее основание, гаснущий кончик. */
export function flameGeometry(segments: number) {
  const profile: THREE.Vector2[] = []
  const steps = 9
  for (let index = 0; index <= steps; index += 1) {
    const y = index / steps
    profile.push(new THREE.Vector2(Math.max(.001, Math.sin(Math.PI * y ** .62) * (1 - .35 * y)), y))
  }
  const geometry = new THREE.LatheGeometry(profile, segments)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const level = .05 + .95 * (1 - smoothstep(.5, 1, clamp01(positions.getY(index))))
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Столб света с основанием в нуле, гаснущий к верху. */
export function columnGeometry(radiusBottom: number, radiusTop: number, height: number, segments: number) {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 4, true)
  geometry.translate(0, height / 2, 0)
  const positions = geometry.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(positions.count * 3)
  for (let index = 0; index < positions.count; index += 1) {
    const level = (1 - clamp01(positions.getY(index) / height)) ** 1.5
    colors[index * 3] = colors[index * 3 + 1] = colors[index * 3 + 2] = level
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

export function actorFor(actors: readonly Actor[], id: string | undefined) {
  return id ? actors.find((actor) => actor.id === id) ?? null : null
}

export function visible(map: TacticalMap, point: BoardPoint | null | undefined) {
  return Boolean(point && revealedAt(map, Math.floor(point.x), Math.floor(point.y)))
}

export function detailOf(cue: SpellAnimationCue): SpellEffectDetail {
  return cue.detail ?? 'full'
}

export const byDetail = (detail: SpellEffectDetail, full: number, reduced: number, minimal: number) => detail === 'full' ? full : detail === 'reduced' ? reduced : minimal

/** Клетки области: все существующие видны — иначе объём отдаётся прежнему пути. */
export function openCells(map: TacticalMap, cue: BurstCue, actors: readonly Actor[]) {
  const present = spellBurstCells(map, cue, actors, { includeHidden: true })
    .filter((point) => Boolean(cellAt(map, Math.floor(point.x), Math.floor(point.y))))
  if (!present.length || present.some((point) => !revealedAt(map, Math.floor(point.x), Math.floor(point.y)))) return null
  return present
}

export function spread<T>(items: readonly T[], maximum: number) {
  if (items.length <= maximum) return [...items]
  return Array.from({ length: maximum }, (_, index) => items[Math.floor(index * items.length / maximum)])
}

/** Подтверждённые цели такта с точкой груди: вспышка попадания только по известному исходу. */
export function confirmedTargets(cue: SpellAnimationCue & { targetIds: string[] }, actors: readonly Actor[], map: TacticalMap) {
  return cue.targetIds.flatMap((id) => {
    const actor = actorFor(actors, id)
    return actor && visible(map, actor) && targetOutcomeIsConfirmed(cue, id) ? [visualPoint(map, actor, actor, .8)] : []
  })
}


/** Запись реестра образцовых эффектов: вид такта и создатель эффекта. */
export type ShowcaseEntry = {
  kind: SpellAnimationCue['kind']
  create: (cue: SpellAnimationCue, actors: readonly Actor[], map: TacticalMap) => Effect | null
}
export type ShowcaseTable = Readonly<Record<string, ShowcaseEntry>>
