import { cellAt, cellExists, revealedAt } from './tactical-map-client'
import { roadObstacles, ROAD_ZONE } from './board3d-roads'
import type { TacticalMap } from './types'
import type { SurroundingsBiome } from './board3d-surroundings'

type Side = 'n' | 's' | 'e' | 'w'
type Biome = Exclude<SurroundingsBiome, 'indoor'>
type Border = { side: Side; length: number; x: number; z: number; nx: number; nz: number }
type Outlet = { kind: 'road' | 'water'; elevation: number; inset: number }
export type HorizonRoute = Outlet & {
  edge: Border; center: number; width: number; phase: number; pace: number; bend: number
}
export type HorizonPlot = {
  x: number; z: number; width: number; depth: number; yaw: number; seed: number
  use: 'crop' | 'farm' | 'mill'
}
export type HorizonPlan = {
  seed: number
  sides: Record<Side, Biome>
  routes: HorizonRoute[]
  plots: HorizonPlot[]
}

/** Локальный генератор. Выбор варианта здесь не сдвигает последовательность бросков в игре. */
export function horizonRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

/** Начинаем с первой существующей клетки: просматривать туман в поисках пути нельзя. */
function boundary(map: TacticalMap, edge: Border, along: number, grassland: boolean, blocked: ReadonlySet<number>): Outlet | null {
  for (let inset = 0; inset <= 6; inset++) {
    const x = Math.floor(edge.x + (edge.nz ? along + .5 : 0) - edge.nx * (inset + .5))
    const z = Math.floor(edge.z + (edge.nx ? along + .5 : 0) - edge.nz * (inset + .5))
    if (!cellExists(map, x, z)) continue
    if (!revealedAt(map, x, z)) return null
    const cell = cellAt(map, x, z)!
    const zone = map.zones.find(zone => zone.id === cell.zone)
    if (zone?.kind !== 'exterior') return null
    const elevation = cell.elevation / 5
    if (cell.surface === 'water') return { kind: 'water', elevation, inset }
    if (!cell.passable || cell.surface !== 'none' || blocked.has(z * map.width + x)) return null
    // Генератор лесов и трактов иногда ведёт просёлок через зону «поле».
    const lane = grassland && cell.zone === 'field' && cell.material === 'earth'
    if (lane || ROAD_ZONE.test(cell.zone)) {
      return { kind: 'road', elevation, inset }
    }
    return null
  }
  return null
}

/** Координаты вдоль и наружу от одной из четырёх сторон прямоугольника. */
function at(edge: Border, along: number, out: number) {
  return {
    x: edge.x + edge.nx * out + (edge.nz ? along : 0),
    z: edge.z + edge.nz * out + (edge.nx ? along : 0),
  }
}

function offset(route: HorizonRoute, d: number) {
  if (d <= 1) return route.center
  const p = (d - 1) * route.pace, t = Math.min(1, (d - 1) / 10)
  return route.center + route.bend * t * (Math.sin(p + route.phase) + .43 * Math.sin(.47 * p - route.phase) + .14 * Math.sin(2.4 * p))
}

function halfWidth(route: HorizonRoute, d: number) {
  const part = Math.max(0, Math.min(1, d / 16))
  const width = route.width / 2
  if (route.kind === 'road') return width + (Math.min(width, 1.1) - width) * part
  if (route.width > 10) return width * Math.sqrt(Math.max(0, 1 - (Math.max(0, d) / (route.width * .94)) ** 2))
  return width * (1 + part * (.07 + .22 * Math.sin(.21 * d + route.phase)))
}

export function routePoint(route: HorizonRoute, out: number, across = 0) {
  return at(route.edge, offset(route, out) + across * halfWidth(route, out), out)
}

/** Та же граница служит и рисунку, и прореживанию растительности. */
export function routeClearance(route: HorizonRoute, x: number, z: number) {
  const { edge } = route
  const d = edge.nx * (x - edge.x) + edge.nz * (z - edge.z)
  if (d < -route.inset - .01 || d > 78) return Infinity
  const half = halfWidth(route, d)
  return half ? Math.abs((edge.nx ? z : x) - offset(route, d)) - half : Infinity
}

export function horizonOccupied(plan: HorizonPlan, x: number, z: number, margin: number) {
  if (plan.routes.some(route => routeClearance(route, x, z) < margin)) return true
  return plan.plots.some(p => Math.abs(x - p.x) < p.width / 2 + margin && Math.abs(z - p.z) < p.depth / 2 + margin)
}

/**
 * План строится для каждой клиентской карты, включая случайные истории.
 * Дороги, реки и застройка — только координаты для отрисовки. Не добавляем
 * ни клеток, ни точек входа, ни объектов выбора. Внутренность карты не меняем.
 */
export function planHorizon(map: TacticalMap, biome: Biome): HorizonPlan {
  const { width, height } = map
  const edges: Border[] = [
    { side: 'n', length: width, x: 0, z: 0, nx: 0, nz: -1 },
    { side: 's', length: width, x: 0, z: height, nx: 0, nz: 1 },
    { side: 'w', length: height, x: 0, z: 0, nx: -1, nz: 0 },
    { side: 'e', length: height, x: width, z: 0, nx: 1, nz: 0 },
  ]
  let seed = 2166136261
  for (const c of map.seed || map.locationId || '') seed = Math.imul(seed ^ c.charCodeAt(0), 16777619)
  const sides: Record<Side, Biome> = { n: biome, s: biome, w: biome, e: biome }
  const plan: HorizonPlan = { seed, sides, routes: [], plots: [] }
  const blocked = roadObstacles(map)
  let grass = 0, visible = 0, burnt = false
  for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) {
    if (!revealedAt(map, x, z)) continue
    const cell = cellAt(map, x, z)!
    visible++
    if (cell.material === 'grass') grass++
    if (cell.zone === 'burn-scar' || cell.zone === 'wasteland') burnt = true
  }
  for (const edge of edges) {
    const side = map.surroundings?.sides?.[edge.side]
    sides[edge.side] = side === 'sea' || side === 'mountain' || side === 'forest' || side === 'deadwood' || side === 'meadow' || side === 'rock'
      ? side : burnt && biome === 'meadow' ? 'deadwood' : biome
    const outlets = Array.from({ length: edge.length }, (_, i) => boundary(map, edge, i, grass > visible * .12, blocked))
    for (let i = 0, count = 0; i < edge.length && count < 5; i++) {
      const first = outlets[i]
      if (!first) continue
      let end = i + 1
      while (end < outlets.length && outlets[end]?.kind === first.kind && Math.abs(outlets[end]!.inset - first.inset) <= 1) end++
      const width = end - i
      if (first.kind === 'water' && width >= edge.length * .72 && !side) sides[edge.side] = 'sea'
      const road = first.kind === 'road'
      if (sides[edge.side] !== 'sea' && (road ? width <= 7 : width > 1)) {
        const rand = horizonRandom(seed ^ Math.imul(edge.side.charCodeAt(0) * 113 + i, 0x85ebca6b))
        const inset = Math.min(...outlets.slice(i, end).map(cell => cell!.inset))
        const previous = plan.routes.at(-1)
        const route = {
          ...first, inset, edge, width, center: (i + end) / 2, phase: rand() * Math.PI * 2,
          pace: .108 + rand() * .047, bend: (road ? 2.4 : 3.65) + rand() * 1.95,
        }
        // Если тропа тянется вдоль берега, она повторяет его повороты.
        if (previous?.edge === edge && i - previous.center - previous.width / 2 < 7) {
          route.phase = previous.phase
          route.pace = previous.pace
          route.bend = previous.bend
        }
        plan.routes.push(route)
        count++
      }
      i = end - 1
    }
  }

  if (biome !== 'meadow' || burnt) return plan
  const village = map.theme === 'settlement'
  let hasMill = false
  if (!village && !plan.routes.some(route => route.kind === 'road')) return plan
  // Пахотные полосы, отдельные дворы и мельницы группируются по сторонам.
  // Кварталы не заходят на дорогу даже на внешнем изгибе.
  for (const edge of edges) {
    if (sides[edge.side] !== 'meadow') continue
    const rand = horizonRandom(seed ^ Math.imul(edge.side.charCodeAt(0), 0x9e3779b1))
    let farms = 0
    for (let d = 5; d < (village ? 54 : 31); d += 11) {
      for (let u = -d * .55; u < edge.length + d * .48;) {
        const w = 7 + rand() * 8, h = 6 + rand() * 4
        const along = u + w / 2
        u += w + .7
        const out = d + h / 2 + (rand() - .5) * 2.2
        const { x, z } = at(edge, along, out)
        const chance = rand()
        if (chance > (village ? .68 : .27)) continue
        if (plan.routes.some(route => routeClearance(route, x, z) < Math.max(w, h) * .58 + 1.6)) continue
        const farm = farms < 2 && d >= 16 && (chance < .15 || (village && !farms))
        const mill = farm && village && !hasMill && d >= 27
        if (farm) farms++
        if (mill) hasMill = true
        plan.plots.push({
          x, z, width: edge.nx ? h : w, depth: edge.nx ? w : h,
          seed: Math.floor(rand() * 0x100000000), yaw: (rand() - .5) * .38,
          use: mill ? 'mill' : farm ? 'farm' : 'crop',
        })
      }
    }
  }
  return plan
}
