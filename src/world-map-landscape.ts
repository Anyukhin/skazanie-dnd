import type { WorldMapLocation, WorldMapRegion, WorldMapRoute } from './types'

export type Point = { x: number; y: number }
export type Road = { kind: WorldMapRoute['kind']; points: Point[] }
export type Landscape = {
  name: string; width: number; height: number
  regions: WorldMapRegion[]
  places: WorldMapLocation[]
  roads: Road[]
}

export function randomFor(value: string) {
  let state = 2166136261
  for (const char of value) state = Math.imul(state ^ char.charCodeAt(0), 16777619)
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

// Изгибы на разных расстояниях придают трактам и руслам собственный рисунок.
// Для просеки на подложке и линии выбранного пути берём одни и те же точки.
export function roadPoints(route: WorldMapRoute, from: Point, to: Point) {
  const random = randomFor(route.id)
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy) || 1
  const count = Math.ceil(length / 6)
  const phases = [random(), random(), random()].map(value => value * 2 * Math.PI)
  const bend = Math.min(24, length * .09) * (route.kind === 'sea' ? .35 : route.kind === 'river' ? 1.4 : 1)
  return Array.from({ length: count + 1 }, (_, index) => {
    if (!index) return { x: from.x, y: from.y }
    if (index === count) return { x: to.x, y: to.y }
    const t = index / count
    const d = t * length
    const w = Math.sin(t * Math.PI) * bend * (
      Math.sin(d / 54 + phases[0]) + .36 * Math.sin(d / 17 + phases[1]) + .11 * Math.sin(d / 6 + phases[2]))
    return { x: from.x + t * dx - w * dy / length, y: from.y + t * dy + w * dx / length }
  })
}

export const clamp = (n: number) => Math.min(1, Math.max(0, n))
function mix(a: number, b: number, t: number) { return a + t * (b - a) }

// Связный шум в координатах карты. Масштаб и перемещение камеры не меняют рельеф.
function noiseFor(name: string) {
  const random = randomFor(name)
  const grid = Float32Array.from({ length: 256 * 256 }, () => random() * 2 - 1)
  return (x: number, y: number, step: number) => {
    const u = x / step, v = y / step
    const a = Math.floor(u), b = Math.floor(v)
    const i = a & 255, j = (a + 1) & 255, m = (b & 255) << 8, n = ((b + 1) & 255) << 8
    const t = u - a, s = v - b
    const k = t * t * (3 - 2 * t)
    return mix(mix(grid[m + i], grid[m + j], k), mix(grid[n + i], grid[n + j], k), s * s * (3 - 2 * s))
  }
}

export function isHighland(name: string) {
  return /(?:^|[\s-])(?:горн|гора|горы|кряж|пик|скал|ут[её]с|хреб|перевал|плато|вершин)/iu.test(name)
}

export function isPort(p: WorldMapLocation) {
  return p.kind === 'port' || /(?:^|\s)(?:порт|гавань|пристань)(?:\s|$)/iu.test(p.name)
}

// Грубая сетка хранит расстояния до берега и просек, веса природных зон.
// Мелкие неровности и цвет бумаги уточняются уже в каждом пикселе.
export function relief({ name, width, height, places, regions, roads }: Landscape) {
  const step = 4
  const cols = Math.ceil(width / step) + 2, rows = Math.ceil(height / step) + 2
  const noise = noiseFor(name)
  const field = () => new Float32Array(rows * cols)
  const sea = field().fill(-300), clearing = field(), woods = field(), rock = field()
  const marsh = field(), sand = field(), cold = field(), ash = field(), water = field().fill(-300)
  function stamp(target: Float32Array, p: Point, radius: number, edge = false) {
    const reach = radius + (edge ? 72 : 0)
    const left = Math.max(0, Math.floor((p.x - reach) / step)), right = Math.min(cols, (p.x + reach) / step + 1)
    const top = Math.max(0, Math.floor((p.y - reach) / step)), bottom = Math.min(rows, (p.y + reach) / step + 1)
    for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) {
      const d = Math.sqrt((i * step - p.x) ** 2 + (j * step - p.y) ** 2)
      const idx = j * cols + i
      target[idx] = Math.max(target[idx], edge ? radius - d : clamp(1 - d / radius))
    }
  }
  function bay(p: Point, span: number) {
    const edges = [{ x: 0, y: p.y }, { x: width, y: p.y }, { x: p.x, y: 0 }, { x: p.x, y: height }]
    const distance = (q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
    const exit = edges.sort((a, b) => distance(a) - distance(b))[0]
    const len = distance(exit) || 1
    for (let d = 0; d < len + 30; d += 24) {
      stamp(sea, { x: p.x + (exit.x - p.x) * d / len, y: p.y + (exit.y - p.y) * d / len }, span + .52 * d, true)
    }
  }
  for (const region of regions) {
    const r = region.radius
    switch (region.biome) {
      case 'coast': bay(region, r * .8); break
      case 'forest': stamp(woods, region, r * 1.52); break
      case 'mountains': stamp(rock, region, r * 1.49); break
      case 'tundra': stamp(cold, region, r * 1.6); stamp(rock, region, r * .88); break
      case 'marsh': stamp(marsh, region, r * 1.4); break
      case 'desert': stamp(sand, region, r * 1.65); break
      case 'wastes': stamp(ash, region, r * 1.65); break
    }
  }
  for (const p of places) {
    if (isPort(p)) bay(p, 34)
    if (/(?:^|[\s-])(?:лес|бор(?:[\s-]|$)|роща|чащ|пущ)/iu.test(p.name)) stamp(woods, p, 118)
    if (isHighland(p.name)) stamp(rock, p, 128)
    if (/топи|болот|трясин/iu.test(p.name)) stamp(marsh, p, 125)
    stamp(clearing, p, isPort(p) ? 42 : 75)
  }
  for (const road of roads) for (const p of road.points) {
    if (road.kind === 'sea') stamp(water, p, 29, true)
    else if (road.kind === 'river') stamp(water, p, 6, true)
    else stamp(clearing, p, 16 + 17 * (1 + noise(p.x, p.y, 37)))
  }
  function sample(f: Float32Array, i: number, a: number, b: number) {
    return mix(mix(f[i], f[i + 1], a), mix(f[i + cols], f[i + cols + 1], a), b)
  }
  return (x: number, y: number) => {
    const u = x / step, v = y / step
    const i = Math.floor(v) * cols + Math.floor(u)
    const a = u % 1, b = v % 1
    const clear = sample(clearing, i, a, b)
    const broad = noise(x, y, 85), medium = noise(x, y, 29), fine = noise(x, y, 9)
    const rough = medium * .55 + fine * .25 + noise(x, y, 3) * .14 + noise(x, y, 1.5) * .06
    const wet = sample(marsh, i, a, b)
    const depth = Math.max(
      sample(sea, i, a, b) + 62 * broad + 49 * rough,
      wet > .16 ? (wet - .75 + rough * .69 + noise(x, y * 2, 23) * .35) * 55 : -300,
      sample(water, i, a, b) + 2 * rough,
    )
    const forest = sample(woods, i, a, b)
    const ridge = sample(rock, i, a, b)
    const barren = sample(sand, i, a, b)
    const waste = sample(ash, i, a, b)
    const snow = sample(cold, i, a, b)
    return {
      shore: Math.min(depth, (.43 - clear) * 105 + 35 * rough + 140 * clamp(1 - 4 * clear)),
      wood: clamp(.18 + forest * .99 + broad * .26 + rough * .59 - clear - .7 * (ridge + barren + waste + snow)),
      rock: clamp(ridge + rough * .22 - clear), wet, barren, waste, snow,
      tone: broad * .56 + rough, clear,
    }
  }
}
