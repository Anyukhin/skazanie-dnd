import * as THREE from 'three'

import { smoothNoise, TILE_JITTER } from './board3d-landscape'
import { terrainHeightAt } from './board3d-terrain'
import { approachDistance, doorApproaches } from './board3d-roads'
import { cellAt } from './tactical-map-client'
import type { TacticalCell, TacticalMap } from './types'

/**
 * Мягкая граница травы и остальных открытых покрытий в 3D.
 *
 * Пол строится по клеткам, поэтому тропа через поляну читалась лесенкой из
 * квадратов, а пятно земли — прямоугольником. Здесь граница травы считается
 * полем, а не сеткой: доля травы в точке — билинейная смесь соседних клеток
 * плюс плавный шум. Изолиния 0,5 срезает выпуклые углы, заполняет вогнутые и
 * идёт волной вдоль прямых участков; ступени диагональной тропы сливаются в
 * ленту. Поверх пола кладутся две кромки: трава заходит на соседнее покрытие,
 * а оно — на траву (`createGroundFringeGeometry`), травинки сажаются по тому
 * же полю (`createGrassTufts`).
 *
 * Уступ между открытыми природными покрытиями — не отвесная стенка по
 * сторонам клеток, а откос: высота у подножия уступа — поле расстояния до
 * верхних клеток, поэтому выпуклые углы холма скругляются конусом, вогнутые
 * смыкаются сами, а ширина откоса гуляет шумом (`createGroundSlopeGeometry`).
 * Откос лежит на нижней клетке и закрывает прежнюю стенку.
 *
 * Это только рисунок: клетки, проходимость и попадание по клику не меняются.
 * Помещения в смешении не участвуют — граница пола там идёт по стене; в
 * руинах стены разрушены, и трава заходит на плиты.
 */

export const GROUND_BLEND_GRASS = 'grass'
/** Размах шума в долях травы: кромка гуляет до половины этого числа в клетках. */
export const GROUND_BLEND_NOISE = .34
/** На сколько частей делится сторона клетки при обходе изолинии. */
export const GROUND_BLEND_STEPS = 6
/** Подъём кромки над ровным ковром: выше пола, ниже оверлеев доски (.022). */
export const GROUND_BLEND_LIFT = .006
/** Средняя ширина откоса у подножия уступа, в клетках: середина нижней клетки остаётся ровной. */
export const GROUND_SLOPE_RUN = .36
/** На сколько частей делится сторона клетки под откосом. */
export const GROUND_SLOPE_STEPS = 8
/** Подножие откоса у воды уходит под гладь (она на .07 ниже клетки). */
export const GROUND_SLOPE_WATER_TOE = .1

const RUINS_THEME = /ruin|руин|развалин/iu

export type GroundBlend = {
  /** Покрытие клетки, если она участвует в смешении. */
  keyAt(x: number, y: number): string | null
  /** Клетка, через которую или рядом с которой идёт граница травы. */
  touched(x: number, y: number): boolean
  /** Доля травы в точке: больше 0,5 — трава; −1 — клетка не участвует. */
  grassAt(px: number, pz: number): number
  /** Покрытие, которое заходит на клетку травы (или null). */
  fillKeyAt(x: number, y: number): string | null
  /**
   * Высота откоса над нижней клеткой в точке, в клетках мира; 0 — откоса нет.
   * `cellX`, `cellY` — клетка, чьим подножием считать точку (по умолчанию — своя).
   */
  liftAt(px: number, pz: number, cellX?: number, cellY?: number): number
  /** Покрытие верхней клетки, с которой на эту клетку сходит откос (или null). */
  slopeKeyAt(x: number, y: number): string | null
  /** Полный перепад откоса на клетке: по нему темнеет подножие. */
  slopeRiseAt(x: number, y: number): number
  /** Высота подножия откоса на клетке: пол нижней клетки или дно у берега. */
  slopeBaseAt(x: number, y: number): number
}

export function createGroundBlend(map: TacticalMap, keyOf: (cell: TacticalCell) => string | null, natural: (key: string) => boolean = () => false): GroundBlend {
  const width = Math.max(0, map.width), height = Math.max(0, map.height)
  const zoneKinds = new Map(map.zones.map((zone) => [zone.id, zone.kind]))
  const ruins = RUINS_THEME.test(map.theme ?? '')
  const keys: Array<string | null> = new Array(width * height).fill(null)
  const levels = new Float32Array(width * height)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const cell = cellAt(map, x, y)
    if (!cell?.revealed || !cell.passable || cell.surface === 'water') continue
    if (!ruins && (zoneKinds.get(cell.zone) ?? 'exterior') === 'interior') continue
    keys[y * width + x] = keyOf(cell)
    levels[y * width + x] = terrainHeightAt(map, x, y)
  }
  const keyAt = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? null : keys[y * width + x]
  const approaches = doorApproaches(map, keys)
  /** Трава ли сосед с точки зрения клетки `(ox, oy)`: чужой и недоступный сосед — как сама клетка. */
  const grassSeenFrom = (ox: number, oy: number, x: number, y: number) => {
    const own = keys[oy * width + ox] === GROUND_BLEND_GRASS ? 1 : 0
    const key = keyAt(x, y)
    if (!key || levels[y * width + x] !== levels[oy * width + ox]) return own
    // Улица подхватывает дорожку в месте примыкания, без полоски травы поперёк.
    if (!own && approaches.has(y * width + x)) return 0
    return key === GROUND_BLEND_GRASS ? 1 : 0
  }
  const touchedCells = new Uint8Array(width * height)
  const fillKeys: Array<string | null> = new Array(width * height).fill(null)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const own = keys[y * width + x]
    if (!own) continue
    const grass = own === GROUND_BLEND_GRASS ? 1 : 0
    const counts = new Map<string, number>()
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      if (!dx && !dy) continue
      if (grassSeenFrom(x, y, x + dx, y + dy) === grass) continue
      touchedCells[y * width + x] = 1
      const other = keyAt(x + dx, y + dy)
      // Сосед по стороне весит больше соседа по углу: он и зайдёт на клетку.
      if (grass && other) counts.set(other, (counts.get(other) ?? 0) + (dx && dy ? 1 : 2))
    }
    if (grass && counts.size) fillKeys[y * width + x] = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]
  }
  for (const [index, path] of approaches) {
    touchedCells[index] = 1
    fillKeys[index] = path.key
  }
  const touched = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && touchedCells[y * width + x] === 1
  const grassAt = (px: number, pz: number) => {
    const ox = Math.floor(px), oy = Math.floor(pz)
    const own = keyAt(ox, oy)
    if (!own) return -1
    if (!touchedCells[oy * width + ox]) return own === GROUND_BLEND_GRASS ? 1 : 0
    // Узлы смеси — середины клеток: на прямой границе изолиния 0,5 лежит на стороне клетки.
    const ix = Math.floor(px - .5), iy = Math.floor(pz - .5)
    const s = px - .5 - ix, t = pz - .5 - iy
    const a = grassSeenFrom(ox, oy, ix, iy), b = grassSeenFrom(ox, oy, ix + 1, iy)
    const c = grassSeenFrom(ox, oy, ix, iy + 1), d = grassSeenFrom(ox, oy, ix + 1, iy + 1)
    const smooth = (a + (b - a) * s) * (1 - t) + (c + (d - c) * s) * t
    const wave = (smoothNoise(px * 2.6, pz * 2.6, 57) - .5) * GROUND_BLEND_NOISE + (smoothNoise(px * 6.3, pz * 6.3, 58) - .5) * .1
    const path = approaches.get(oy * width + ox)
    if (path) {
      const distance = approachDistance(path.mask, px - ox - .5, pz - oy - .5)
      return THREE.MathUtils.clamp(Math.min(smooth + wave, .5 + (distance - .36) * 2.4 + wave), 0, 1)
    }
    return THREE.MathUtils.clamp(smooth + wave, 0, 1)
  }
  // Откосы: у каждой нижней природной клетки — верхние природные соседи.
  type SlopeSource = { x: number; y: number; rise: number }
  const slopeSources: Array<SlopeSource[] | null> = new Array(width * height).fill(null)
  const slopeKeys: Array<string | null> = new Array(width * height).fill(null)
  const slopeRises = new Float32Array(width * height)
  // Берег: откос сходит и на клетку воды, подножие прячется под гладью.
  const slopeBases = new Float32Array(width * height)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const own = keys[y * width + x]
    const cell = own ? null : cellAt(map, x, y)
    const water = Boolean(cell?.revealed && cell.surface === 'water')
    if (!water && (!own || !natural(own))) continue
    const ownLevel = water ? terrainHeightAt(map, x, y) : levels[y * width + x]
    const ground = TILE_JITTER + .002 + GROUND_BLEND_LIFT
    slopeBases[y * width + x] = water ? ownLevel - GROUND_SLOPE_WATER_TOE : ownLevel + ground
    const sources: SlopeSource[] = []
    let best = 0, bestKey: string | null = null
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const key = dx || dy ? keyAt(x + dx, y + dy) : null
      if (!key || !natural(key)) continue
      const step = levels[(y + dy) * width + x + dx] - ownLevel
      if (step <= 1e-6) continue
      const rise = water ? step + ground + GROUND_SLOPE_WATER_TOE : step
      sources.push({ x: x + dx, y: y + dy, rise })
      // Сосед по стороне важнее соседа по углу: откос — его продолжение.
      const weight = rise + (dx && dy ? 0 : 1e-3)
      if (weight > best) { best = weight; bestKey = key }
    }
    if (!sources.length) continue
    slopeSources[y * width + x] = sources
    slopeKeys[y * width + x] = bestKey
    slopeRises[y * width + x] = Math.max(...sources.map((source) => source.rise))
  }
  const liftAt = (px: number, pz: number, cellX = Math.floor(px), cellY = Math.floor(pz)) => {
    if (cellX < 0 || cellY < 0 || cellX >= width || cellY >= height) return 0
    const sources = slopeSources[cellY * width + cellX]
    if (!sources) return 0
    const run = GROUND_SLOPE_RUN * (.78 + .44 * smoothNoise(px * 1.7, pz * 1.7, 71))
    let lift = 0
    for (const source of sources) {
      // Расстояние до верхней клетки: у угла оно круглое — угол холма выходит конусом.
      const distance = Math.hypot(Math.max(source.x - px, 0, px - source.x - 1), Math.max(source.y - pz, 0, pz - source.y - 1))
      if (distance >= run) continue
      const t = 1 - distance / run
      lift = Math.max(lift, source.rise * t * t * (3 - 2 * t))
    }
    return lift
  }
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height
  return {
    keyAt, touched, grassAt, liftAt,
    fillKeyAt: (x, y) => inside(x, y) ? fillKeys[y * width + x] : null,
    slopeKeyAt: (x, y) => inside(x, y) ? slopeKeys[y * width + x] : null,
    slopeRiseAt: (x, y) => inside(x, y) ? slopeRises[y * width + x] : 0,
    slopeBaseAt: (x, y) => inside(x, y) ? slopeBases[y * width + x] : 0,
  }
}

/**
 * Откос покрытия `key` у подножия уступа: сетка над нижней клеткой, поднятая
 * по `GroundBlend.liftAt`. У стороны верхней клетки она приходит на её верх,
 * к середине нижней — на её пол. UV мировые, нормали — по полю высоты.
 */
export function createGroundSlopeGeometry(map: TacticalMap, blend: GroundBlend, options: { key: string; uvCells: number }): THREE.BufferGeometry | null {
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = []
  const steps = GROUND_SLOPE_STEPS, stride = steps + 1
  const lifts = new Float32Array(stride * stride)
  const ids = new Int32Array(stride * stride)
  let vertex = 0
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (blend.slopeKeyAt(x, y) !== options.key) continue
    const base = blend.slopeBaseAt(x, y)
    const rise = Math.max(1e-6, blend.slopeRiseAt(x, y))
    for (let j = 0; j <= steps; j += 1) for (let i = 0; i <= steps; i += 1) lifts[j * stride + i] = blend.liftAt(x + i / steps, y + j / steps, x, y)
    ids.fill(-1)
    const node = (i: number, j: number) => {
      const at = j * stride + i
      if (ids[at] >= 0) return ids[at]
      const px = x + i / steps, pz = y + j / steps, lift = lifts[at]
      positions.push(px, base + lift, pz)
      uvs.push(px / options.uvCells, pz / options.uvCells)
      const epsilon = .02
      const slopeX = (blend.liftAt(px + epsilon, pz, x, y) - blend.liftAt(px - epsilon, pz, x, y)) / (2 * epsilon)
      const slopeZ = (blend.liftAt(px, pz + epsilon, x, y) - blend.liftAt(px, pz - epsilon, x, y)) / (2 * epsilon)
      const length = Math.hypot(slopeX, 1, slopeZ)
      normals.push(-slopeX / length, 1 / length, -slopeZ / length)
      // Подножие темнее: откос отбрасывает на себя мягкую тень и «сидит» на земле.
      const tint = (.94 + smoothNoise(px / 3.4, pz / 3.4, 17) * .12) * (.74 + .26 * THREE.MathUtils.smoothstep(lift / rise, 0, .7))
      colors.push(tint, tint, tint)
      ids[at] = vertex
      return vertex++
    }
    for (let j = 0; j < steps; j += 1) for (let i = 0; i < steps; i += 1) {
      if (Math.max(lifts[j * stride + i], lifts[j * stride + i + 1], lifts[(j + 1) * stride + i], lifts[(j + 1) * stride + i + 1]) < .004) continue
      const a = node(i, j), b = node(i, j + 1), c = node(i + 1, j + 1), d = node(i + 1, j)
      indices.push(a, b, c, a, c, d)
    }
  }
  if (!indices.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('uv1', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setIndex(vertex > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Кромка покрытия `key` поверх чужих клеток: для травы — её язык на земле и
 * мощении, для остальных — их заход на клетку травы. UV — те же мировые, что
 * у пола покрытия, поэтому фактура продолжается без шва. `null` — кромки нет.
 */
export function createGroundFringeGeometry(map: TacticalMap, blend: GroundBlend, options: { key: string; uvCells: number }): THREE.BufferGeometry | null {
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = []
  const grassSide = options.key === GROUND_BLEND_GRASS
  const steps = GROUND_BLEND_STEPS
  const values = new Float32Array((steps + 1) * (steps + 1))
  let vertex = 0
  const push = (px: number, level: number, pz: number, inside: number) => {
    positions.push(px, level, pz)
    uvs.push(px / options.uvCells, pz / options.uvCells)
    // Тот же медленный перелив, что у ровного ковра, и тёмный кант у самой
    // кромки: язык травы читается лежащим поверх, а не приклеенным.
    const tint = (.94 + smoothNoise(px / 3.4, pz / 3.4, 17) * .12) * (.82 + .18 * THREE.MathUtils.smoothstep(inside, 0, .14))
    colors.push(tint, tint, tint)
    return vertex++
  }
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (!blend.touched(x, y)) continue
    const own = blend.keyAt(x, y)
    if (grassSide ? own === GROUND_BLEND_GRASS : own !== GROUND_BLEND_GRASS || blend.fillKeyAt(x, y) !== options.key) continue
    const level = terrainHeightAt(map, x, y) + TILE_JITTER + .002 + GROUND_BLEND_LIFT
    let any = false
    for (let j = 0; j <= steps; j += 1) for (let i = 0; i <= steps; i += 1) {
      // Узлы на сторонах клетки сдвинуты внутрь на волос: поле читается своей клеткой.
      const px = x + THREE.MathUtils.clamp(i / steps, 1e-4, 1 - 1e-4), pz = y + THREE.MathUtils.clamp(j / steps, 1e-4, 1 - 1e-4)
      const grass = blend.grassAt(px, pz)
      const value = grassSide ? grass - .5 : .5 - grass
      values[j * (steps + 1) + i] = value
      if (value > 0) any = true
    }
    if (!any) continue
    for (let j = 0; j < steps; j += 1) for (let i = 0; i < steps; i += 1) {
      // Углы ячейки по кругу и их значения; изолиния режет стороны линейно.
      const corners: Array<[number, number, number]> = [
        [x + i / steps, y + j / steps, values[j * (steps + 1) + i]],
        [x + i / steps, y + (j + 1) / steps, values[(j + 1) * (steps + 1) + i]],
        [x + (i + 1) / steps, y + (j + 1) / steps, values[(j + 1) * (steps + 1) + i + 1]],
        [x + (i + 1) / steps, y + j / steps, values[j * (steps + 1) + i + 1]],
      ]
      const polygon: number[] = []
      for (let index = 0; index < 4; index += 1) {
        const [ax, az, av] = corners[index], [bx, bz, bv] = corners[(index + 1) % 4]
        if (av > 0) polygon.push(push(ax, level, az, av))
        if (av > 0 !== bv > 0) {
          const at = av / (av - bv)
          polygon.push(push(ax + (bx - ax) * at, level, az + (bz - az) * at, 0))
        }
      }
      for (let index = 1; index + 1 < polygon.length; index += 1) indices.push(polygon[0], polygon[index], polygon[index + 1])
    }
  }
  if (!indices.length) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('uv1', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const normals = new Float32Array(positions.length)
  for (let at = 1; at < normals.length; at += 3) normals[at] = 1
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geometry.setIndex(vertex > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}
