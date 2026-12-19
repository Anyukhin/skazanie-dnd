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
import { clamp01, noise } from './spell-particles'
export * from './spell-particles'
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


export const easeOutCubic = (value: number) => 1 - (1 - clamp01(value)) ** 3
export const easeOutBack = (value: number) => {
  const t = clamp01(value) - 1
  return 1 + t * t * (2.7 * t + 1.7)
}
export const signed = (seed: number) => noise(seed) * 2 - 1

export const pointA = new THREE.Vector3()
export const pointB = new THREE.Vector3()
export const pointC = new THREE.Vector3()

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
