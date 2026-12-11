import type { TacticalMap } from './types'
import { cellIndex, doorStates, edgeBetween, edgeList, passableAt, revealedAt } from './tactical-map-client'

/**
 * Окклюзия света на 2D-доске (пятый круг отрисовки карт). Пятно огня и окна
 * гаснет плавным радиальным спадом, а обрезается не квадратами клеток, а
 * геометрией: отрезками стен и закрытых дверей. За концом стены и в проёме
 * двери тень ложится клином с прямым краем, как от настоящей стены.
 *
 * Два шага. Досягаемость — обход клеток без лимита шагов в радиусе источника с
 * запасом в клетку: на краю пятна свет уже погас, и квадрат последней клетки не
 * виден. Видимость — многоугольник лучей из центра источника до ближайшего
 * отрезка, который свет не пропускает. Обе функции чистые и кэшируются по
 * карте: тайл перерисовывается без пересчёта.
 */

type Point = readonly [x: number, y: number]
type Segment = readonly [x0: number, y0: number, x1: number, y1: number]
type Position = { x: number; y: number; radius: number }

/** Запас досягаемости сверх радиуса, клеток: пятно гаснет раньше края маски. */
export const LIGHT_REACH_MARGIN = 1
/** Число лучей по кругу, кроме лучей на концы отрезков: край многоугольника — дуга. */
const CIRCLE_RAYS = 48
const ANGLE_EPSILON = 1e-4

type Cache = { signature: string; reach: Map<string, Uint8Array>; polygons: Map<string, Point[] | null> }
const caches = new WeakMap<TacticalMap, Cache>()

function cacheFor(map: TacticalMap): Cache {
  const signature = `${map.terrainHash}:${map.width}:${map.height}`
  const cached = caches.get(map)
  if (cached?.signature === signature) return cached
  const fresh: Cache = { signature, reach: new Map(), polygons: new Map() }
  caches.set(map, fresh)
  return fresh
}

function passesLight(map: TacticalMap, states: Map<string, string>, ax: number, ay: number, bx: number, by: number) {
  const edge = edgeBetween(map, ax, ay, bx, by)
  if (!edge || edge.kind !== 'wall' && edge.kind !== 'door') return true
  if (edge.kind === 'wall') return false
  const state = edge.doorId ? states.get(edge.doorId) ?? 'closed' : 'closed'
  return state === 'open' || state === 'broken'
}

/**
 * Клетки, куда пятно источника может лечь: связный обход через рёбра, которые
 * пропускают свет, по проходимым раскрытым клеткам, в радиусе `radius + 1`.
 */
export function lightReachCells(map: TacticalMap, source: Position): Uint8Array {
  const cache = cacheFor(map)
  const key = `${source.x},${source.y},${source.radius}`
  const cached = cache.reach.get(key)
  if (cached) return cached
  const width = Math.max(0, map.width)
  const reach = new Uint8Array(width * Math.max(0, map.height))
  const origin = cellIndex(map, source.x, source.y)
  if (origin >= 0 && revealedAt(map, source.x, source.y) && source.radius > 0) {
    const states = doorStates(map) as Map<string, string>
    const limit = source.radius + LIGHT_REACH_MARGIN
    const queue = [origin]
    reach[origin] = 1
    for (let head = 0; head < queue.length; head += 1) {
      const index = queue[head]
      const x = index % width
      const y = (index - x) / width
      if (head > 0 && !passableAt(map, x, y)) continue
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx
        const ny = y + dy
        const next = cellIndex(map, nx, ny)
        if (next < 0 || reach[next] || !revealedAt(map, nx, ny)) continue
        if (Math.hypot(nx - source.x, ny - source.y) > limit) continue
        if (!passesLight(map, states, x, y, nx, ny)) continue
        reach[next] = 1
        queue.push(next)
      }
    }
  }
  cache.reach.set(key, reach)
  return reach
}

/** Отрезки рёбер, которые свет не пропускает, в квадрате `reach` вокруг точки. */
function occluders(map: TacticalMap, cx: number, cy: number, reach: number): Segment[] {
  const states = doorStates(map) as Map<string, string>
  const result: Segment[] = []
  for (const edge of edgeList(map)) {
    const [bx, by] = edge.dir === 'e' ? [edge.x + 1, edge.y] : [edge.x, edge.y + 1]
    if (passesLight(map, states, edge.x, edge.y, bx, by)) continue
    // Ребро у массива скалы или кладки обрезает маска клеток со сглаженной
    // кромкой; отрезок по сетке вырезал бы из неё квадрат.
    if (!passableAt(map, edge.x, edge.y) || !passableAt(map, bx, by)) continue
    const segment: Segment = edge.dir === 'e'
      ? [edge.x + 1, edge.y, edge.x + 1, edge.y + 1]
      : [edge.x, edge.y + 1, edge.x + 1, edge.y + 1]
    const nearX = Math.max(segment[0], Math.min(cx, segment[2]))
    const nearY = Math.max(segment[1], Math.min(cy, segment[3]))
    if (Math.hypot(nearX - cx, nearY - cy) <= reach) result.push(segment)
  }
  return result
}

/** Расстояние по лучу `(dx, dy)` из `(ox, oy)` до отрезка или `Infinity`. */
function rayHit(ox: number, oy: number, dx: number, dy: number, [x0, y0, x1, y1]: Segment) {
  const ex = x1 - x0
  const ey = y1 - y0
  const denominator = dx * ey - dy * ex
  if (Math.abs(denominator) < 1e-12) return Infinity
  const t = ((x0 - ox) * ey - (y0 - oy) * ex) / denominator
  const s = ((x0 - ox) * dy - (y0 - oy) * dx) / denominator
  return t > 1e-9 && s >= -1e-9 && s <= 1 + 1e-9 ? t : Infinity
}

/**
 * Многоугольник видимости источника в клетках карты (центр клетки источника —
 * начало лучей) или `null`, если рядом нет ни одного отрезка-преграды и
 * обрезать нечего.
 */
export function lightVisibilityPolygon(map: TacticalMap, source: Position): Point[] | null {
  const cache = cacheFor(map)
  const key = `${source.x},${source.y},${source.radius}`
  if (cache.polygons.has(key)) return cache.polygons.get(key) ?? null
  const ox = source.x + 0.5
  const oy = source.y + 0.5
  const reach = source.radius + LIGHT_REACH_MARGIN + 0.75
  const segments = occluders(map, ox, oy, reach)
  let polygon: Point[] | null = null
  if (segments.length) {
    const angles: number[] = []
    for (let index = 0; index < CIRCLE_RAYS; index += 1) angles.push((index / CIRCLE_RAYS) * Math.PI * 2 - Math.PI)
    for (const [x0, y0, x1, y1] of segments) {
      for (const [px, py] of [[x0, y0], [x1, y1]]) {
        const angle = Math.atan2(py - oy, px - ox)
        angles.push(angle - ANGLE_EPSILON, angle, angle + ANGLE_EPSILON)
      }
    }
    angles.sort((a, b) => a - b)
    polygon = []
    for (const angle of angles) {
      const dx = Math.cos(angle)
      const dy = Math.sin(angle)
      let distance = reach
      for (const segment of segments) distance = Math.min(distance, rayHit(ox, oy, dx, dy, segment))
      polygon.push([ox + dx * distance, oy + dy * distance])
    }
  }
  cache.polygons.set(key, polygon)
  return polygon
}
