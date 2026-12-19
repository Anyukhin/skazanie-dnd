import type { TacticalMap } from './types'
import { cellExists, cellIndex, edgeBetween, edgeList, edgeNeighbor, passableAt, revealedAt } from './tactical-map-client'

/**
 * Сетка освещённости тактической карты — этап L5
 * (`docs/multilevel-map-plan.md`, раздел 7.1).
 *
 * Свет здесь только **считается**. Рисует его `src/board-render.ts`, и рисует
 * один раз на тайл: сетка запекается в тайловый кэш, а не пересчитывается в
 * кадре. Поэтому модуль чистый — ни канвы, ни React, ни состояния кампании.
 *
 * Индекс клетки тот же, что у слоёв карты: `i = y * width + x`. Значение — 0
 * полная тьма, 255 дневной свет.
 */

/** Дневной свет: верх шкалы. */
export const LIGHT_FULL = 255

/**
 * Минимум читаемости. Раскрытая клетка обязана оставаться различимой: игрок
 * читает по карте геометрию, укрытия и дальности, и «честная» тьма в склепе
 * превратила бы боевую карту в чёрный прямоугольник. Ориентир плана — не ниже
 * ~35 % яркости.
 */
export const LIGHT_MIN_READABLE = 90

/** Амбиент открытого неба. Времени суток в MVP нет — снаружи всегда день. */
export const AMBIENT_DAYLIGHT = 248

/**
 * Во сколько раз темнее подвал своего базового амбиента. Верхние этажи света
 * не теряют: окна там те же, что на первом.
 */
export const BASEMENT_AMBIENT_FACTOR = 0.7

/** Свет из окна днём: мягкая полоса на две-три клетки внутрь помещения. */
export const WINDOW_LIGHT_RADIUS = 3
export const WINDOW_LIGHT_STRENGTH = 96
/**
 * Конус окна: полуширина луча в клетках — `base + spread × шаг внутрь`. При
 * узком конусе (0,6 и 0,65) свет падал полосой ровно в одну клетку с
 * резкими краями. Шире конус — и пятно у окна расходится, как дневной свет
 * на полу образца «школа магии».
 */
export const WINDOW_LIGHT_CONE = { base: 1.1, spread: 0.8 } as const

export type ThemeLighting = {
  /** Амбиент клетки во внутренней зоне. */
  interior: number
  /** Амбиент клетки без зоны: пещера и подобные этажи зон не размечают. */
  open: number
}

/**
 * Амбиент по теме сцены. Темы — те же семь, что в `server/scene-themes.mjs` и
 * `src/scene-art.ts`; здесь у каждой два числа, потому что «внутри» у таверны и
 * у пещеры означает разное.
 */
const THEME_LIGHTING: Record<string, ThemeLighting> = {
  // Жилой дом днём светлее храма: окна, побелка, открытые двери. При 176
  // интерьер деревни на доске выходил темнее улицы на целую ступень.
  building: { interior: 200, open: AMBIENT_DAYLIGHT },
  settlement: { interior: 200, open: AMBIENT_DAYLIGHT },
  temple: { interior: 152, open: AMBIENT_DAYLIGHT },
  forest: { interior: 200, open: AMBIENT_DAYLIGHT },
  road: { interior: 200, open: AMBIENT_DAYLIGHT },
  crypt: { interior: 100, open: 100 },
  cave: { interior: 96, open: 96 },
}

/**
 * Темы, которых в реестре нет, но которые приходят из сохранённых кампаний и от
 * архитектора: подземелье, шахта, катакомбы. Опознаются по названию, как и в
 * `SCENE_THEMES`, и получают тёмный амбиент подземелья.
 */
const DARK_THEME_MATCH = /dungeon|crypt|cave|tomb|sewer|mine|catacomb|подзем|склеп|пещер|катаком|шахт|гробниц|каземат/iu

const DEFAULT_THEME_LIGHTING: ThemeLighting = { interior: 160, open: AMBIENT_DAYLIGHT }
const DARK_THEME_LIGHTING: ThemeLighting = { interior: 104, open: 104 }

/** Амбиент темы. Неизвестная тема — умеренный интерьер, а не тьма. */
export function themeLighting(theme: string): ThemeLighting {
  const key = String(theme ?? '').trim().toLowerCase()
  const known = THEME_LIGHTING[key]
  if (known) return known
  return DARK_THEME_MATCH.test(key) ? DARK_THEME_LIGHTING : DEFAULT_THEME_LIGHTING
}

/**
 * Огненные предметы реестра и их свет: радиус в клетках, прибавка к амбиенту в
 * точке источника. Костёр и очаг светят на всю комнату, факел и канделябр —
 * на пару шагов вокруг себя.
 *
 * Мерцание — этап L7 и живёт на слое эффектов; здесь только статичная часть.
 */
export const LIGHT_SOURCE_ASSETS: Record<string, { radius: number; strength: number }> = {
  campfire: { radius: 7, strength: 150 },
  fireplace: { radius: 7, strength: 140 },
  hearth_fire: { radius: 6, strength: 132 },
  brazier: { radius: 6, strength: 130 },
  torch_wall: { radius: 5, strength: 120 },
  lantern_wall: { radius: 5, strength: 112 },
  lamp_post: { radius: 5, strength: 112 },
  candelabra: { radius: 4, strength: 92 },
  chandelier: { radius: 4, strength: 92 },
  candle: { radius: 2, strength: 48 },
}

const LIGHT_WALK_FACTOR = 1.5
/** До этой клетки раскрытие может менять запечённый свет, включая сглаживание углов. */
export const LIGHT_REVEAL_MARGIN = 1 + Math.ceil(Math.max(WINDOW_LIGHT_RADIUS,
  ...Object.values(LIGHT_SOURCE_ASSETS).map(({ radius }) => radius)) * LIGHT_WALK_FACTOR)

/**
 * Старые обозначения и авторские предметы со своим огнём. Письменный стол
 * со свечой освещает только небольшой участок, как отдельная свеча.
 */
const LIGHT_ASSET_ALIASES: Record<string, string> = {
  torch: 'torch_wall',
  campfire: 'campfire',
  fireplace: 'fireplace',
  guard_brazier: 'brazier',
  candle_rack: 'candelabra',
  desk_candlestick: 'candle',
  candle_desk: 'candle',
}

export type LightSource = {
  x: number
  y: number
  radius: number
  strength: number
  /** Огонь красит свет тёплым; окно — нет. Ореол рисуется только у огня. */
  warm: boolean
  /** Для окна — направление луча от стены внутрь помещения. */
  inward?: readonly [number, number]
}

/** Светится ли предмет с таким идентификатором ассета. */
export function lightSourceAssetId(assetId: string, state?: string): string | null {
  if (state === 'burning-object' || state === 'burning-intact') return 'campfire'
  if (state === 'toppled' || state === 'broken' || state === 'burned') return null
  const id = String(assetId ?? '')
  const resolved = LIGHT_ASSET_ALIASES[id] ?? id
  return Object.hasOwn(LIGHT_SOURCE_ASSETS, resolved) ? resolved : null
}

/**
 * Источники света карты в детерминированном порядке: сначала огонь по порядку
 * предметов, затем окна по порядку рёбер.
 *
 * Окно освещает ту сторону, которая не под открытым небом: снаружи и так день,
 * а внутрь падает дневная полоса. Разметки зон может не быть вовсе — тогда
 * освещаются обе стороны, и это дешевле, чем гадать.
 */
const lightSourceCache = new WeakMap<TacticalMap, { signature: string; sources: LightSource[] }>()

export function lightSourcesOf(map: TacticalMap): LightSource[] {
  const cached = lightSourceCache.get(map)
  if (cached?.signature === map.terrainHash) return cached.sources
  const sources: LightSource[] = []
  for (const prop of map.props) {
    const assetId = lightSourceAssetId(prop.assetId, prop.state)
    if (!assetId) continue
    const x = Math.floor(prop.x)
    const y = Math.floor(prop.y)
    if (!revealedAt(map, x, y) || prop.footprint.some((point) => !revealedAt(map, point.x, point.y))) continue
    const profile = LIGHT_SOURCE_ASSETS[assetId]
    sources.push({ x, y, radius: profile.radius, strength: profile.strength, warm: true })
  }
  const exteriorZones = new Set(map.zones.filter((zone) => zone.kind === 'exterior').map((zone) => zone.id))
  const zoneOf = (x: number, y: number) => {
    const index = cellIndex(map, x, y)
    if (index < 0) return ''
    const code = map.layers.zoneId[index]
    return code > 0 ? (map.zones[code - 1]?.id ?? '') : ''
  }
  for (const edge of edgeList(map)) {
    if (edge.kind !== 'window') continue
    const neighbor = edgeNeighbor(edge)
    for (const side of [{ x: edge.x, y: edge.y }, neighbor]) {
      if (!revealedAt(map, side.x, side.y)) continue
      if (exteriorZones.has(zoneOf(side.x, side.y))) continue
      const direction = side === neighbor ? 1 : -1
      sources.push({
        x: side.x, y: side.y, radius: WINDOW_LIGHT_RADIUS, strength: WINDOW_LIGHT_STRENGTH, warm: false,
        inward: edge.dir === 'e' ? [direction, 0] : [0, direction],
      })
    }
  }
  lightSourceCache.set(map, { signature: map.terrainHash, sources })
  return sources
}

/**
 * Пропускает ли граница между соседними клетками свет. Стена и запертая или
 * закрытая дверь — нет; окно, перила, бойница и решётка — да.
 *
 * Это грубая отсечка по рёбрам, а не честный raycast: плана она держится
 * буквально (раздел 7.1), а бюджет запекания — с запасом.
 */
function lightPasses(map: TacticalMap, doorState: Map<string, string>, ax: number, ay: number, bx: number, by: number) {
  const edge = edgeBetween(map, ax, ay, bx, by)
  if (!edge) return true
  if (edge.kind === 'wall') return false
  if (edge.kind !== 'door') return true
  const state = edge.doorId ? doorState.get(edge.doorId) ?? 'closed' : 'closed'
  return state === 'open' || state === 'broken'
}

const NEIGHBORS: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]]

type LightSourcePosition = Pick<LightSource, 'x' | 'y' | 'radius'>

/**
 * Клетки, до которых доходит конкретный источник. Сетка нужна не только для
 * силы света: декоративный ореол тоже обязан быть обрезан стенами и дверями.
 * Поэтому оба слоя используют один и тот же обход, а не два слегка разных
 * raycast-а.
 */
function computeLightSourceVisibility(map: TacticalMap, source: LightSourcePosition): Uint8Array {
  const width = Math.max(0, map.width)
  const height = Math.max(0, map.height)
  const visible = new Uint8Array(width * height)
  const originIndex = cellIndex(map, source.x, source.y)
  if (!revealedAt(map, source.x, source.y) || source.radius <= 0) return visible

  const doorState = new Map<string, string>()
  for (const door of map.doors) doorState.set(door.id, door.state)
  const visited = new Uint8Array(visible.length)
  const queue = new Int32Array(visible.length)
  const stepOf = new Int32Array(visible.length)
  const stepLimit = Math.ceil(source.radius * LIGHT_WALK_FACTOR)
  let head = 0
  let tail = 0
  queue[tail] = originIndex
  tail += 1
  visited[originIndex] = 1
  stepOf[originIndex] = 0
  while (head < tail) {
    const index = queue[head]
    head += 1
    const step = stepOf[index]
    const x = index % width
    const y = (index - x) / width
    if (Math.hypot(x - source.x, y - source.y) <= source.radius) visible[index] = 1
    if (step >= stepLimit) continue
    // Как и в расчёте силы света: источник может стоять на непроходимой
    // клетке, но дальше массивной клетки свет не проходит.
    if (step > 0 && !passableAt(map, x, y)) continue
    for (const [dx, dy] of NEIGHBORS) {
      const nx = x + dx
      const ny = y + dy
      const neighborIndex = cellIndex(map, nx, ny)
      if (neighborIndex < 0 || visited[neighborIndex] || !revealedAt(map, nx, ny)) continue
      if (!lightPasses(map, doorState, x, y, nx, ny)) continue
      visited[neighborIndex] = 1
      stepOf[neighborIndex] = step + 1
      queue[tail] = neighborIndex
      tail += 1
    }
  }
  return visible
}

type VisibilityCache = { signature: string; grids: Map<string, Uint8Array> }
const visibilityCache = new WeakMap<TacticalMap, VisibilityCache>()

function lightSourceKey(source: LightSourcePosition) {
  return `${source.x}:${source.y}:${source.radius}`
}

/** Запоминает окклюзию источника вместе с картой, чтобы не обходить её для каждого тайла. */
export function lightSourceVisibilityFor(map: TacticalMap, source: LightSourcePosition): Uint8Array {
  const signature = `${map.terrainHash}:${map.width}:${map.height}`
  const cached = visibilityCache.get(map)
  const entry = cached?.signature === signature
    ? cached
    : { signature, grids: new Map<string, Uint8Array>() }
  const key = lightSourceKey(source)
  const existing = entry.grids.get(key)
  if (existing) return existing
  const visibility = computeLightSourceVisibility(map, source)
  entry.grids.set(key, visibility)
  visibilityCache.set(map, entry)
  return visibility
}

/** Амбиент каждой клетки по зоне и теме, до источников и клампа. */
export function lightAmbientOf(map: TacticalMap, theme: string = map.theme): Float64Array {
  const light = new Float64Array(Math.max(0, map.width) * Math.max(0, map.height))
  const lighting = themeLighting(theme)
  const levelFactor = map.levelIndex < 0 ? BASEMENT_AMBIENT_FACTOR : 1
  // Амбиент зоны заранее: зон единицы, клеток тысячи.
  const zoneAmbient = map.zones.map((zone) => {
    const level = zone.lightLevel.toLowerCase()
    const factor = level === 'dark' || level === 'darkness' ? 0.64 : level === 'dim' || level === 'low' ? 0.9 : 1
    const base = zone.kind === 'exterior' ? AMBIENT_DAYLIGHT : lighting.interior
    return Math.max(LIGHT_MIN_READABLE, Math.round(base * levelFactor * factor))
  })
  const openAmbient = Math.round(lighting.open * levelFactor)
  for (let index = 0; index < light.length; index += 1) {
    const code = map.layers.zoneId[index]
    light[index] = code > 0 ? (zoneAmbient[code - 1] ?? openAmbient) : openAmbient
  }
  return light
}

/**
 * Вклад источника в точку, смещённую на `(dx, dy)` клеток от центра его клетки:
 * линейный спад к радиусу, у окна — ещё и конус. Сетка берёт центр клетки,
 * 2D-доска — любую точку пола, поэтому край пятна у неё круглый, а не по клеткам.
 * `core` — ядро без спада: на доске свет клетки источника начинается от её края,
 * и пятно доходит до той же клетки, что и у сетки с её значением на всю клетку.
 */
export function lightSourceContribution(source: LightSource, dx: number, dy: number, core = 0): number {
  const distance = Math.max(0, Math.hypot(dx, dy) - core)
  let strength = source.strength
  if (source.inward) {
    const [ix, iy] = source.inward
    const forward = dx * ix + dy * iy
    if (forward < 0) return 0
    const across = Math.abs(dx * iy - dy * ix)
    strength *= Math.max(0, 1 - across / (WINDOW_LIGHT_CONE.base + forward * WINDOW_LIGHT_CONE.spread))
  }
  return strength * (1 - distance / source.radius)
}

/**
 * Сетка освещённости карты. Функция чистая и детерминированная: одинаковая
 * карта и тема дают побайтово одинаковый результат.
 *
 * Порядок: амбиент по зоне и теме → источники → кламп. Амбиент считается
 * прямо по слою `zoneId`, без сборки логической клетки: на карте 100×100 это
 * десять тысяч объектов на пустом месте.
 */
export function computeLightGrid(map: TacticalMap, theme: string = map.theme): Uint8Array {
  const width = Math.max(0, map.width)
  const height = Math.max(0, map.height)
  const grid = new Uint8Array(width * height)
  if (grid.length === 0) return grid

  const light = lightAmbientOf(map, theme)
  for (const source of lightSourcesOf(map)) {
    const visibility = lightSourceVisibilityFor(map, source)
    for (let index = 0; index < visibility.length; index += 1) {
      if (!visibility[index]) continue
      const x = index % width
      const y = (index - x) / width
      light[index] += lightSourceContribution(source, x - source.x, y - source.y)
    }
  }

  for (let index = 0; index < grid.length; index += 1) {
    grid[index] = Math.max(LIGHT_MIN_READABLE, Math.min(LIGHT_FULL, Math.round(light[index])))
  }
  return grid
}

/** Освещённость клетки; за пределами карты — дневной свет, а не тьма. */
export function lightAt(grid: Uint8Array, map: TacticalMap, x: number, y: number): number {
  const index = cellIndex(map, x, y)
  return index < 0 ? LIGHT_FULL : grid[index]
}

/**
 * Отпечаток, при смене которого сетку надо считать заново. `terrainHash`
 * покрывает клетки, рёбра, двери, предметы, зоны и тему (`terrainHashOf` в
 * `src/tactical-map-client.ts`), поэтому открытая дверь, переставленный факел и
 * раскрытие новой области меняют его сами. Этаж в отпечаток карты не входит —
 * его добавляем здесь: подвал светится иначе первого этажа.
 */
export function lightSignature(map: TacticalMap, theme: string = map.theme): string {
  return `${map.terrainHash}:${map.levelIndex}:${theme}`
}

/** Бит связи: свет проходит к восточному соседу. */
export const LIGHT_LINK_EAST = 1
/** Бит связи: свет проходит к южному соседу. */
export const LIGHT_LINK_SOUTH = 2

const lightLinkCache = new WeakMap<TacticalMap, { signature: string; links: Uint8Array }>()

/**
 * Связи света между соседними клетками: по клетке байт с битами
 * `LIGHT_LINK_EAST` и `LIGHT_LINK_SOUTH`. Та же отсечка по рёбрам, что у
 * сетки (`lightPasses`): стена и закрытая дверь связь рвут. По ним 2D-доска
 * сглаживает тьму внутри комнаты и не размывает её через стену.
 */
export function lightLinksFor(map: TacticalMap): Uint8Array {
  const signature = `${map.terrainHash}:${map.width}:${map.height}`
  const cached = lightLinkCache.get(map)
  if (cached && cached.signature === signature) return cached.links
  const width = Math.max(0, map.width)
  const height = Math.max(0, map.height)
  const links = new Uint8Array(width * height)
  const doorState = new Map<string, string>()
  for (const door of map.doors) doorState.set(door.id, door.state)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!cellExists(map, x, y)) continue
      let bits = 0
      if (cellExists(map, x + 1, y) && lightPasses(map, doorState, x, y, x + 1, y)) bits |= LIGHT_LINK_EAST
      if (cellExists(map, x, y + 1) && lightPasses(map, doorState, x, y, x, y + 1)) bits |= LIGHT_LINK_SOUTH
      links[y * width + x] = bits
    }
  }
  lightLinkCache.set(map, { signature, links })
  return links
}

const lightGridCache = new WeakMap<TacticalMap, { signature: string; grid: Uint8Array }>()

/**
 * Сетка освещённости карты с запоминанием. Ключ — сам объект карты: панорама и
 * зум его не меняют, и пересчёта на них не происходит. Новая карта приходит с
 * клиента новым объектом (`decodeTacticalMap`), а сверка отпечатка страхует от
 * правки карты на месте.
 */
export function lightGridFor(map: TacticalMap, theme: string = map.theme): Uint8Array {
  const signature = lightSignature(map, theme)
  const cached = lightGridCache.get(map)
  if (cached && cached.signature === signature) return cached.grid
  const grid = computeLightGrid(map, theme)
  lightGridCache.set(map, { signature, grid })
  return grid
}
