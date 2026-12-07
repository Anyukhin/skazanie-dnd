import type {
  TacticalCell, TacticalDoorState, TacticalEdge, TacticalEdgeKind, TacticalMap, TacticalMaterial,
  TacticalProp, TacticalSurface, TacticalZone,
} from './types'
import { areaCells, type AreaGeometryVersion, type AreaPoint, type AreaShape } from './area-geometry'
import {
  LIGHT_FULL, LIGHT_LINK_EAST, LIGHT_LINK_SOUTH, LIGHT_MIN_READABLE, LIGHT_REVEAL_MARGIN, lightAmbientOf, lightAt, lightGridFor, lightLinksFor,
  lightSourceContribution, lightSourcesOf,
  themeLighting, BASEMENT_AMBIENT_FACTOR, type LightSource,
} from './board-lighting'
import { LEGACY_CATALOG_REVISION, propModelFit, propModelFloorFit, propModelFor, propModelFrontTurn, type PropModelCatalog } from './prop-model-catalog'
import type { GraphicsStylePack } from './board3d-style'
import { detailPropAlias } from './detail-props'
import { paintScorchBlot, paintStoneScatter, scorchPropReach, scorchPropSeed, SCORCH_PROP_ASSET, STONE_SCATTER_PROPS } from './terrain-marks'
import { paintCanopyClump, paintTreeCanopy, treeCanopyRadius, TREE_CANOPY_PROPS } from './tree-canopy'
import { softNoise, softSeed, softSteps, traceSoftContour, traceSoftRegion } from './soft-ground'
import { LIGHT_REACH_MARGIN, lightReachCells, lightVisibilityPolygon } from './light-occlusion'
import { RUIN_CONTEXT, RUINED_WALL, ruinNoise, ruinedWallLine, ruinedWallShare } from './ruined-walls'
import { cellAt, cellIndex, doorStates, edgeBetween, edgeList, edgeNeighbor, passableAt, revealedAt } from './tactical-map-client'

/**
 * Чистая отрисовка тактической доски. Модуль ничего не знает ни о React, ни о
 * состоянии кампании: он получает карту, палитру и контекст рисования.
 * Именно поэтому порядок слоёв, отбор тайлов, уровни детализации и путь без
 * арта проверяются тестами на поддельном контексте.
 *
 * Порядок слоёв снизу вверх (`docs/tactical-map-plan.md`, раздел 7):
 * фон зоны → тайлы пола → декали → сегменты стен по рёбрам → предметы →
 * запечённый свет → сетка 5 футов → туман войны. Фишки и интерактив живут в
 * DOM поверх холста.
 */

/** Сторона тайла кэша местности в клетках. */
export const TILE_CELLS = 16

/**
 * Уровни детализации предметов (`docs/tactical-map-plan.md`, раздел 7). Порог
 * задаётся размером клетки в пикселях, потому что читается именно он: предмет
 * занимает от половины клетки до нескольких клеток.
 *
 * Ниже `PROP_MIN_CELL_PIXELS` весь предмет — десяток точек, и узнать в нём
 * бочку или стул нельзя ни при какой прорисовке. Но **исчезать он не должен**:
 * при сильном отдалении игрок смотрит на общий план и обязан видеть, где
 * заставлено, а где пусто. Поэтому нижний уровень рисует метку — залитое пятно
 * по габариту предмета, не меньше двух пикселей.
 *
 * Между порогами векторный рисунок заменяется силуэтом характерной формы.
 * Детали вектора — обручи бочки, полки шкафа, доски стола — занимают около
 * одной седьмой его размера: при клетке в 20 px это меньше трёх точек, они
 * сливаются в грязь и стоят лишних вызовов. С 22 px деталь уже различима, и
 * рисунок выводится целиком. Растр — штамп или вид модели сверху — рисуется
 * на обоих уровнях: уменьшенный, он остаётся узнаваемым (`drawProps`).
 */
export const PROP_MIN_CELL_PIXELS = 12
export const PROP_FULL_DETAIL_CELL_PIXELS = 22

/**
 * Доля футпринта, которую занимает рисунок. Остаток — зазор: без него соседние
 * предметы сливаются в сплошное пятно. У предмета 1×1 это даёт прежний радиус
 * в 0.42 клетки, поэтому мелкая мебель выглядит как раньше.
 */
export const PROP_FOOTPRINT_FILL = 0.84

/**
 * Прозрачность декалей. Ковёр, тропа и пятно лежат на полу, а не поверх него,
 * поэтому сквозь них обязан читаться материал клетки.
 */
export const PROP_DECAL_ALPHA = 0.82

/**
 * Толщина сегмента стены — одна пятая клетки. Была шестая; на нарисованной
 * боевой карте стена — самая заметная линия листа, и шестая на общем плане
 * терялась (этап Д4).
 */
export const WALL_THICKNESS_RATIO = 1 / 5
/** Доля толщины стены под тёмный контур с каждой стороны. */
export const WALL_OUTLINE_SHARE = 0.22
/** Светлая кромка верхней грани стены: цвет и непрозрачность. */
export const WALL_TOP_LIGHT = '#efe2c8'
export const WALL_TOP_LIGHT_ALPHA = 0.32
/** Затемнение глуби массива кладки или скалы, вдали от проходимого пола. */
export const MASS_DEPTH_ALPHA = 0.55
const MASS_DEPTH_STEPS = 4
const CAVE_THEME = /cave|grotto|mine|пещер|грот|шахт/iu

/** Деревянные доски повторяются вдвое чаще остальных фактур. */
export const WOOD_TEXTURE_REPEAT_SCALE = 2

/** Предел кэша тайлов: без него панорамирование большой карты растит его без границ. */
export const DEFAULT_TILE_CACHE_LIMIT = 64

/**
 * Подмножество 2D-контекста, которым пользуется отрисовка. Отдельный тип нужен
 * ради тестируемости: и `CanvasRenderingContext2D`, и `OffscreenCanvasRenderingContext2D`,
 * и поддельный контекст, записывающий вызовы, подходят под него одинаково.
 */
export type BoardContext2D = {
  save(): void
  restore(): void
  translate(x: number, y: number): void
  rotate(angle: number): void
  beginPath(): void
  closePath(): void
  clip(): void
  rect(x: number, y: number, width: number, height: number): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void
  fill(): void
  stroke(): void
  fillRect(x: number, y: number, width: number, height: number): void
  strokeRect(x: number, y: number, width: number, height: number): void
  clearRect(x: number, y: number, width: number, height: number): void
  setLineDash(segments: number[]): void
  drawImage(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void
  fillText(text: string, x: number, y: number, maxWidth?: number): void
  fillStyle: string | CanvasGradient | CanvasPattern
  strokeStyle: string | CanvasGradient | CanvasPattern
  font: string
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline
  lineWidth: number
  lineCap?: CanvasLineCap
  globalAlpha: number
  globalCompositeOperation: GlobalCompositeOperation
  /** Качество уменьшения растра; у поддельного контекста тестов его нет. */
  imageSmoothingQuality?: ImageSmoothingQuality
  /*
   * Градиенты, узор и тень холста — необязательны: поддельный контекст тестов
   * их не обязан иметь, и тогда доска рисуется прежним путём из заливок.
   * Приёмы «нарисованной карты» (этап Д4 `docs/vision-plan.md`) спрашивают их наличие.
   */
  createRadialGradient?(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CanvasGradient
  createLinearGradient?(x0: number, y0: number, x1: number, y1: number): CanvasGradient
  createPattern?(image: CanvasImageSource, repetition: string | null): CanvasPattern | null
  shadowColor?: string
  shadowBlur?: number
  shadowOffsetX?: number
  shadowOffsetY?: number
}

/** Растровая текстура: размеры нужны, чтобы вырезать окно по варианту тайла. */
export type BoardTexture = { image: CanvasImageSource; width: number; height: number }

export type BoardPalette = {
  floor: string
  floorAlt: string
  wall: string
  gridLine: string
  door: string
  doorFrame: string
  window: string
  rail: string
  ledge: string
  lock: string
  prop: string
  propAccent: string
  foliage: string
  foliageLight: string
  fog: string
  zoneInterior: string
  zoneExterior: string
  /** Цвет тьмы: им запекается затемнение по сетке освещённости и тень у стен. */
  lightShadow: string
  /** Цвет огня: тёплый ореол вокруг факела, костра и очага. */
  lightWarm: string
}

/**
 * Значения по умолчанию повторяют базовую тему из `src/styles.css`
 * (`--map-floor`, `--map-floor-alt`, `--map-wall`, `--map-grid-line`).
 * Остальные цвета выведены из них и из палитры предметов той же таблицы стилей.
 */
export const DEFAULT_BOARD_PALETTE: BoardPalette = {
  floor: '#8b7658',
  floorAlt: '#927d5e',
  wall: '#493f34',
  gridLine: 'rgba(67,48,29,.2)',
  door: '#8a5a30',
  doorFrame: '#33291f',
  window: '#a9cbd6',
  rail: '#7d6a4f',
  ledge: '#6b5c48',
  lock: '#e0b070',
  prop: '#8c6540',
  propAccent: '#c59a62',
  // Листва — собственный цвет, а не производная зоны. Цвет внешней зоны и цвет
  // материала «трава» — это оба цвета земли, они лежат в одном оливковом
  // диапазоне; крона, выведенная смешением с ними, получала тон в нескольких
  // единицах от газона и на нём просто исчезала — дерево читалось камнем.
  // Крона обязана быть заметно темнее и зеленее газона, просвет — заметно
  // светлее и тоже зеленее, поэтому оба тона задаются здесь напрямую.
  foliage: '#3d6b2b',
  foliageLight: '#7ba63e',
  fog: 'rgba(13,11,9,.62)',
  zoneInterior: '#5b4a35',
  zoneExterior: '#4a5738',
  // Тьма не чёрная, а холодная синеватая: чёрный поверх фактуры съедает её
  // целиком, и пол в тени перестаёт отличаться от кладки.
  lightShadow: '#0d1016',
  lightWarm: '#ffb257',
}

/** Названия переменных темы, которые доска читает из CSS. */
const PALETTE_VARIABLES: Array<[keyof BoardPalette, string]> = [
  ['floor', '--map-floor'],
  ['floorAlt', '--map-floor-alt'],
  ['wall', '--map-wall'],
  ['gridLine', '--map-grid-line'],
  ['lightShadow', '--map-light-shadow'],
  ['lightWarm', '--map-light-warm'],
]

/**
 * Палитра доски по переменным темы. Всё, чего в теме нет, берётся из значений
 * по умолчанию — доска обязана рисоваться и без единой переменной.
 */
export function boardPaletteFrom(read: (name: string) => string | null | undefined): BoardPalette {
  const palette: BoardPalette = { ...DEFAULT_BOARD_PALETTE }
  for (const [key, variable] of PALETTE_VARIABLES) {
    const value = String(read(variable) ?? '').trim()
    if (value) palette[key] = value
  }
  // Производные цвета следуют за темой, иначе дверь на светлом полу теряется.
  palette.doorFrame = shade(palette.wall, -0.35)
  palette.zoneInterior = shade(palette.floor, -0.28)
  return palette
}

/**
 * Палитра для материалов three.js. Переменная темы приходит из
 * `getPropertyValue` неразвёрнутой — `color-mix(in srgb, #ab9f91 80%, #1a120a)`.
 * Холст такую строку принимает, а `THREE.Color` — нет и оставляет белый:
 * ковёр-заглушка в темнице лежал белым листом. Холсты 2D и 3D рисуют прежней
 * палитрой: на ней настроены сетка и производные цвета, которые игрок видит.
 */
export function materialPalette(palette: BoardPalette): BoardPalette {
  const solid = { ...palette }
  for (const key of Object.keys(solid) as Array<keyof BoardPalette>) solid[key] = plainCssColor(solid[key])
  return solid
}

/**
 * Цвет темы в виде `#rrggbb`, а при прозрачности `rgba(…)`. Разбирает то, что
 * остаётся от переменной после подстановки `var()`: шестнадцатеричный цвет,
 * `rgb[a](…)` и `color-mix(in srgb, …)` с вложенными смесями. Чего не
 * разобрать — возвращается как есть.
 */
export function plainCssColor(value: string): string {
  const text = String(value ?? '').trim()
  if (parseColor(text)) return text
  const rgba = parseColorMix(text)
  if (!rgba) return text
  const rgb = rgba.slice(0, 3) as Rgb
  return rgba[3] >= 0.999 ? toHex(rgb) : `rgba(${rgb.map(Math.round).join(',')},${Number(rgba[3].toFixed(3))})`
}

type Rgba = [number, number, number, number]

/** Цвет с прозрачностью: `#hex`, `rgb[a](…)` или смесь `color-mix(in srgb, …)`. */
function parseRgba(text: string): Rgba | null {
  const value = text.trim()
  const rgb = parseColor(value)
  if (rgb) {
    const alpha = /^rgba?\(/i.test(value) ? Number(value.slice(value.indexOf('(') + 1, -1).split(/[,/\s]+/).filter(Boolean)[3] ?? 1) : 1
    return [rgb[0], rgb[1], rgb[2], Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1]
  }
  return parseColorMix(value)
}

/**
 * `color-mix(in srgb, A p%, B q%)` по CSS Color 5: недостающая доля — дополнение
 * до ста, обе пропущены — пополам; сумма меньше ста уходит в прозрачность.
 * Смешение — с предумноженной альфой, как у браузера.
 */
function parseColorMix(text: string): Rgba | null {
  const match = /^color-mix\((.*)\)$/is.exec(text.trim())
  if (!match) return null
  const parts: string[] = []
  let depth = 0, start = 0
  for (let index = 0; index < match[1].length; index += 1) {
    const char = match[1][index]
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === ',' && depth === 0) { parts.push(match[1].slice(start, index)); start = index + 1 }
  }
  parts.push(match[1].slice(start))
  if (parts.length !== 3 || parts[0].trim().toLowerCase() !== 'in srgb') return null
  const stops = parts.slice(1).map((part) => {
    const stop = part.trim()
    const after = /^(.*\S)\s+(-?[\d.]+)%$/s.exec(stop)
    const before = /^(-?[\d.]+)%\s+(.*)$/s.exec(stop)
    const [colorText, share] = after ? [after[1], Number(after[2])] : before ? [before[2], Number(before[1])] : [stop, null]
    return { color: parseRgba(colorText), share }
  })
  const [left, right] = stops
  if (!left.color || !right.color) return null
  let leftShare = left.share ?? (right.share === null ? 50 : 100 - right.share)
  let rightShare = right.share ?? 100 - leftShare
  if (![leftShare, rightShare].every((share) => Number.isFinite(share) && share >= 0)) return null
  const total = leftShare + rightShare
  if (total <= 0) return null
  const multiplier = Math.min(total, 100) / 100
  leftShare /= total
  rightShare /= total
  const alpha = left.color[3] * leftShare + right.color[3] * rightShare
  const channel = (index: number) => alpha
    ? (left.color![index] * left.color![3] * leftShare + right.color![index] * right.color![3] * rightShare) / alpha
    : 0
  return [channel(0), channel(1), channel(2), alpha * multiplier]
}

// --- цвет ----------------------------------------------------------------

type Rgb = [number, number, number]

function parseColor(value: string): Rgb | null {
  const text = String(value ?? '').trim()
  if (/^#[0-9a-f]{3}$/i.test(text)) {
    return [parseInt(text[1] + text[1], 16), parseInt(text[2] + text[2], 16), parseInt(text[3] + text[3], 16)]
  }
  if (/^#[0-9a-f]{6}$/i.test(text)) {
    return [parseInt(text.slice(1, 3), 16), parseInt(text.slice(3, 5), 16), parseInt(text.slice(5, 7), 16)]
  }
  const match = /^rgba?\(([^)]+)\)$/i.exec(text)
  if (match) {
    const parts = match[1].split(/[,/\s]+/).filter(Boolean).map(Number)
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      return [parts[0], parts[1], parts[2]]
    }
  }
  return null
}

function toHex(rgb: Rgb) {
  return `#${rgb.map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0')).join('')}`
}

/** Смешивает два цвета; `ratio` — доля второго. Непрозрачный результат. */
export function mixColors(left: string, right: string, ratio: number) {
  const a = parseColor(left) ?? parseColor(DEFAULT_BOARD_PALETTE.floor) as Rgb
  const b = parseColor(right) ?? a
  const share = Math.max(0, Math.min(1, ratio))
  return toHex([
    a[0] + (b[0] - a[0]) * share,
    a[1] + (b[1] - a[1]) * share,
    a[2] + (b[2] - a[2]) * share,
  ])
}

/** Осветляет (`amount > 0`) или затемняет цвет. Непрозрачный результат. */
export function shade(color: string, amount: number) {
  return mixColors(color, amount >= 0 ? '#ffffff' : '#000000', Math.abs(amount))
}

/** Цвета материалов повторяют фон соответствующих правил `.map-cell.floor.material-*`. */
const MATERIAL_COLORS: Record<TacticalMaterial, string> = {
  stone: '#a58b65',
  wood: '#9b6237',
  earth: '#aa8152',
  grass: '#799345',
  sand: '#cba45b',
  marble: '#c2b69d',
  metal: '#52666d',
  ice: '#7fa8b4',
}

/** Материалы, из которых строят стены: остальные — покрытие пола. */
const BUILT_MATERIALS = new Set<TacticalMaterial>(['stone', 'wood', 'marble', 'metal'])

/** Индекс зон карты по id: клетка помнит только id своей зоны. */
const zoneIndexes = new WeakMap<TacticalMap, Map<string, TacticalZone>>()

export function zoneOfCell(map: TacticalMap, cell: TacticalCell | null | undefined): TacticalZone | undefined {
  if (!cell?.zone) return undefined
  let index = zoneIndexes.get(map)
  if (!index || index.size !== map.zones.length) {
    index = new Map(map.zones.map((zone) => [zone.id, zone]))
    zoneIndexes.set(map, index)
  }
  return index.get(cell.zone)
}

/**
 * Клетка, по которой красится стена на ребре. Пол помещения бывает не из того
 * материала, что стены (`server/room-floors.mjs`: каменная кухня в срубе), а
 * кладка тонкой стены живёт только в материале зоны. Поэтому сперва — клетка
 * кладки, затем материал помещения, и лишь потом прежний выбор по клеткам.
 */
export function wallSideCell(map: TacticalMap, owner: TacticalCell | null, neighbor: TacticalCell | null): TacticalCell | null {
  for (const cell of [owner, neighbor]) {
    if (cell && !cell.passable && BUILT_MATERIALS.has(cell.material)) return cell
  }
  for (const cell of [owner, neighbor]) {
    const zone = cell?.passable ? zoneOfCell(map, cell) : undefined
    if (cell && zone?.kind === 'interior' && BUILT_MATERIALS.has(zone.material)) return { ...cell, material: zone.material }
  }
  return [owner, neighbor].find((cell) => cell && BUILT_MATERIALS.has(cell.material)) ?? owner ?? neighbor
}

/**
 * Смещение тона по варианту тайла (`docs/multilevel-map-plan.md`, 7.2).
 * Генераторы раскидывают вариант позиционным шумом (`floorVariantAt` в
 * `server/tactical-map.mjs`), и это единственная таблица, по которой вариант
 * превращается в цвет: её же читает и заливка `boardFillColor`, и накладка
 * поверх растровой фактуры.
 *
 * Значения нарочно мелкие. Пол — фон, а не рисунок: заметный разброс тонов
 * читается как грязь на доске и мешает видеть фишки и подсветки.
 */
export const FLOOR_VARIANT_SHADES: readonly number[] = [0, -0.04, 0.03, -0.02, 0.05, -0.06]

const SURFACE_COLORS: Record<TacticalSurface, string | null> = {
  none: null,
  water: '#3f7d84',
  ice: '#8fb9c2',
  oil: '#2f2a33',
  mud: '#5c4a34',
  rubble: '#7a7168',
}

/** Что именно закрашивается. Тип нужен для проверки пути без арта (Р6). */
export type BoardFillTarget =
  | { kind: 'floor'; cell: TacticalCell }
  | { kind: 'wall'; cell?: TacticalCell | null }
  | { kind: 'door'; state?: TacticalDoorState }
  | { kind: 'window' }
  | { kind: 'rail' }
  | { kind: 'ledge' }
  | { kind: 'zone'; exterior?: boolean }

/**
 * Цвет заливки элемента доски. `texturesAvailable: false` — путь Р6: текстур и
 * реестра предметов нет, и доска обязана остаться играбельной на плоских
 * заливках. В обоих случаях цвет непрозрачный, а пол, стена и дверь заведомо
 * различаются: без арта разница между ними — единственный носитель планировки.
 */
export function boardFillColor(target: BoardFillTarget, palette: BoardPalette, texturesAvailable: boolean): string {
  if (target.kind === 'zone') {
    return target.exterior ? palette.zoneExterior : palette.zoneInterior
  }
  if (target.kind === 'wall') {
    // Стену подкрашивает только материал, из которого её и правда строят: трава
    // и песок — это грунт под стеной, и от их подмеса кладка сливалась с полем.
    const material = target.cell?.material
    const base = material && material !== 'stone' && BUILT_MATERIALS.has(material)
      ? mixColors(palette.wall, MATERIAL_COLORS[material], 0.22)
      : palette.wall
    // Под текстурой заливка служит подложкой и остаётся ближе к теме; без неё
    // стену приходится уводить темнее, чтобы она не сливалась с полом.
    return texturesAvailable ? base : shade(base, -0.12)
  }
  if (target.kind === 'door') {
    const state = target.state ?? 'closed'
    if (state === 'broken') return shade(palette.door, -0.3)
    if (state === 'open') return shade(palette.door, 0.12)
    return palette.door
  }
  if (target.kind === 'window') return palette.window
  if (target.kind === 'rail') return palette.rail
  if (target.kind === 'ledge') return palette.ledge

  const cell = target.cell
  const parity = (cell.x + cell.y) % 2 === 0
  const base = parity ? palette.floor : palette.floorAlt
  const surface = SURFACE_COLORS[cell.surface]
  if (surface) return mixColors(base, surface, texturesAvailable ? 0.7 : 0.82)
  // Материал под текстурой лишь подкрашивает подложку; без текстуры он и есть
  // единственный признак покрытия, поэтому подмешивается сильнее.
  const material = mixColors(base, MATERIAL_COLORS[cell.material], texturesAvailable ? 0.3 : 0.55)
  const variantShade = FLOOR_VARIANT_SHADES[Math.abs(cell.variant) % FLOOR_VARIANT_SHADES.length]
  const elevated = cell.elevation === 0 ? material : shade(material, Math.max(-0.2, Math.min(0.2, cell.elevation * 0.05)))
  const tinted = shade(elevated, variantShade)
  // Непроходимая клетка без поверхности — это массив породы или кладка, а не
  // стена-граница (Р2): она сохраняет свой материал, но уходит в глухой тон,
  // иначе скалу нельзя отличить от пола.
  return cell.passable ? tinted : mixColors(tinted, palette.wall, 0.55)
}

// --- сцена, тайлы и отбор ------------------------------------------------

export type BoardScene = {
  map: TacticalMap
  palette: BoardPalette
  /** Размер клетки в пикселях холста. */
  cellSize: number
  /** Размер на экране до учёта плотности пикселей и ограничения холста. */
  screenCellSize?: number
  /** Материал → текстура. Пустая карта означает путь без арта. */
  textures?: Map<string, BoardTexture>
  /** Фактуры пола, поверхностей и стен. Их отсутствие — штатный путь Р6. */
  terrain?: TerrainTiles | null
  /** Иллюстрация локации, нарезаемая по клеткам поверх заливки. */
  art?: BoardTexture | null
  /** Ключ иллюстрации: входит в ключ тайла, иначе смена арта не перерисует кэш. */
  artKey?: string
  /** Готовая карта с архитектурой; механика и туман войны остаются серверными. */
  artMode?: 'backdrop' | 'map'
  /** Растровые штампы предметов. Их отсутствие — штатный путь Р6: рисуется вектор. */
  propAtlas?: PropAtlas | null
  /** Штампы набора детализации; спрашиваются, когда в основном атласе кадра нет. */
  detailAtlas?: PropAtlas | null
  /** Preview-атлас моделей окружения; при отсутствии кадра используется propAtlas. */
  modelPropAtlas?: { catalog: PropModelCatalog; texture: BoardTexture; key: string; previewTextures?: ReadonlyMap<string, BoardTexture> } | null
  /** Атлас style pack: выбирается только для style-варианта, базовый atlas не подменяется. */
  styleModelPropAtlas?: { catalog: PropModelCatalog; texture: BoardTexture; key: string; previewTextures?: ReadonlyMap<string, BoardTexture> } | null
  /** Рисовать ли рельеф высоты (светотень, горизонтали, обрывы); у объёмного пола высота уже видна геометрией. */
  showElevationRelief?: boolean
  /**
   * Рисовать ли запечённый свет (`src/board-lighting.ts`): тьму по сетке
   * освещённости, мягкие тени вдоль стен и тёплые ореолы источников.
   *
   * Настройка зрителя, а не мира: `false` гасит только декоративный слой.
   * Туман войны (`drawFog`) и всё, что решает механика — видимость, укрытия,
   * дальности, — от неё не зависят ни на клиенте, ни на сервере. Умолчание —
   * «рисовать»: свет включён, пока его не выключили.
   */
  lighting?: boolean
}

/**
 * Тайлсет местности. Каждая фактура — бесшовная плитка на `cellsPerTile`
 * клеток по стороне, поэтому она раскладывается по карте **непрерывно**:
 * клетка берёт своё окно фактуры по собственным координатам, а не случайное.
 * Так кладка и доски идут через всё помещение единым полотном, а не
 * рассыпаются на самостоятельные квадраты.
 */
export type TerrainTiles = {
  cellsPerTile: number
  /** Материал клетки → фактура пола. */
  floors: Map<string, BoardTexture>
  /** Поверхность поверх пола → фактура. */
  surfaces: Map<string, BoardTexture>
  /** Вид кладки → фактура стены; ключ даёт `wallTextureKeyFor`. */
  walls: Map<string, BoardTexture>
  /** Входит в ключ тайла: подгрузка фактуры обязана обесценить кэш. */
  key: string
}

/**
 * Из чего сложена стена при таком материале клетки. Отдельных материалов
 * стены в контракте карты нет, поэтому вид кладки выводится из материала: у
 * мрамора стена оштукатурена, у металла — та же тёсаная кладка, а земля,
 * трава и песок означают, что это не постройка, а порода.
 */
export function wallTextureKeyFor(material: TacticalMaterial): string {
  if (material === 'wood') return 'wood'
  if (material === 'marble') return 'plaster'
  if (material === 'stone' || material === 'metal') return 'stone'
  return 'cave'
}

/**
 * Фактура стены с учётом вида кладки помещения (`zone.wall`): фахверк
 * городского трактира или крепостная кладка. Без вида — по материалу.
 */
export function wallTextureKeyForSide(map: TacticalMap, side: TacticalCell | null | undefined): string {
  return zoneOfCell(map, side)?.wall ?? wallTextureKeyFor(side?.material ?? 'stone')
}

/**
 * Манифест растровых штампов предметов. Собирается `pnpm props:atlas`; его
 * может не быть — тогда доска рисует предметы вектором (решение Р6 плана).
 * Им же пользуется 3D-доска для плоских предметов без своей модели.
 */
export const PROP_ATLAS_MANIFEST = '/assets/maps/props/prop-atlas.json'

/** Кадр спрайта в атласе: окно в пикселях исходного изображения. */
export type PropFrame = { x: number; y: number; w: number; h: number }

/**
 * Атлас штампов: одна картинка и таблица кадров по `assetId`. Реестр ассетов
 * знает про растр то же самое (`server/asset-registry.mjs`), но доска берёт
 * кадры напрямую из манифеста — по сети идёт карта, а не библиотека рисунков.
 */
export type PropAtlas = {
  texture: BoardTexture
  frames: Record<string, PropFrame>
  /** Входит в ключ тайла: без него подгрузка атласа не перерисует кэш. */
  key: string
}

export type BoardTile = { tileX: number; tileY: number }

/** Окно просмотра в координатах клеток. */
export type BoardViewport = { x: number; y: number; width: number; height: number }

/** Общий ключ рисунка проходимой клетки для 2D и 3D. */
export function terrainFloorKeyFor(map: TacticalMap, cell: TacticalCell): string {
  const zone = zoneOfCell(map, cell)
  if (zone?.floor) return zone.floor
  if ((cell.material === 'earth' || cell.material === 'stone')
    && (zone?.wall === 'cave' || (!zone?.wall && CAVE_THEME.test(map.theme)))) return 'cave'
  return cell.material
}

/**
 * Какие фактуры карте вообще нужны. Набор весит несколько мегабайт, и грузить
 * его целиком ради таверны из дерева и камня незачем: во дворе нет ни льда, ни
 * металла, ни мрамора.
 */
export function terrainKeysFor(map: TacticalMap): { floors: string[]; surfaces: string[]; walls: string[] } {
  const floors = new Set<string>()
  const surfaces = new Set<string>()
  const walls = new Set<string>()
  const cave = CAVE_THEME.test(map.theme)
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const cell = cellAt(map, x, y)
      if (!cell) continue
      if (cell.passable) {
        floors.add(cell.material)
        // Рисунок пола помещения грузится рядом с материалом: пока его нет,
        // клетка рисуется по материалу.
        floors.add(terrainFloorKeyFor(map, cell))
      } else {
        walls.add(wallTextureKeyFor(cell.material))
        const zone = zoneOfCell(map, cell)
        if ((cell.material === 'stone' || cell.material === 'earth')
          && (cave || zone?.wall === 'cave' || (zone?.kind === 'exterior' && !zone.wall && cell.material === 'stone'))) floors.add('cave')
      }
      if (cell.surface !== 'none') {
        surfaces.add(cell.surface)
        // Вода реки рисуется струями своей зоны (`zone.floor`: river).
        const style = cell.surface === 'water' ? zoneOfCell(map, cell)?.floor : undefined
        if (style) surfaces.add(style)
      }
    }
  }
  // Стена живёт на ребре (Р2), и её кладка берётся с той стороны, где
  // постройка. Такой клетки может не быть среди непроходимых вовсе.
  for (const edge of edgeList(map)) {
    if (edge.kind === 'none') continue
    const neighbor = edgeNeighbor(edge)
    const cell = wallSideCell(map, cellAt(map, edge.x, edge.y), cellAt(map, neighbor.x, neighbor.y))
    if (cell) {
      walls.add(wallTextureKeyFor(cell.material))
      const style = zoneOfCell(map, cell)?.wall
      if (style) walls.add(style)
    }
  }
  // Лёд как поверхность рисуется ледяным полом — фактуру надо запросить.
  if (surfaces.has('ice')) floors.add('ice')
  return { floors: [...floors].sort(), surfaces: [...surfaces].sort(), walls: [...walls].sort() }
}

export function texturesAvailableIn(scene: BoardScene) {
  return Boolean((scene.textures && scene.textures.size > 0) || (scene.terrain && scene.terrain.floors.size > 0))
}

/**
 * Тайлы, попадающие в видимое окно с запасом в один тайл. Стоимость кадра
 * определяется размером окна, а не размером карты (Р8).
 */
export function visibleTiles(map: TacticalMap, view: BoardViewport, margin = 1): BoardTile[] {
  const tilesX = Math.max(1, Math.ceil(map.width / TILE_CELLS))
  const tilesY = Math.max(1, Math.ceil(map.height / TILE_CELLS))
  const fromX = Math.max(0, Math.floor(view.x / TILE_CELLS) - margin)
  const toX = Math.min(tilesX - 1, Math.floor((view.x + Math.max(0, view.width)) / TILE_CELLS) + margin)
  const fromY = Math.max(0, Math.floor(view.y / TILE_CELLS) - margin)
  const toY = Math.min(tilesY - 1, Math.floor((view.y + Math.max(0, view.height)) / TILE_CELLS) + margin)
  const tiles: BoardTile[] = []
  for (let tileY = fromY; tileY <= toY; tileY += 1) {
    for (let tileX = fromX; tileX <= toX; tileX += 1) tiles.push({ tileX, tileY })
  }
  return tiles
}

/** Отпечаток раскрытия внутри тайла: только он меняется от хода к ходу. */
/**
 * Насколько далеко за границу тайла может уйти рисунок предмета. Самый широкий
 * предмет реестра — стойка 4×1, самый крупный масштаб — 1.5, поэтому четырёх
 * клеток запаса хватает с избытком.
 */
export const PROP_OVERHANG_CELLS = 4

/**
 * Отпечаток раскрытия тайла. Захватывает поля шириной `PROP_OVERHANG_CELLS`:
 * предмет, чья якорная клетка лежит в соседнем тайле, рисуется и здесь, а его
 * видимость определяется раскрытием именно якорной клетки. Без запаса смена
 * раскрытия у соседа не меняла бы ключ этого тайла, и на шве осталась бы
 * устаревшая половина предмета.
 */
export function tileRevealSignature(map: TacticalMap, tile: BoardTile, margin = PROP_OVERHANG_CELLS) {
  const minX = Math.max(0, tile.tileX * TILE_CELLS - margin)
  const minY = Math.max(0, tile.tileY * TILE_CELLS - margin)
  const maxX = Math.min(map.width, (tile.tileX + 1) * TILE_CELLS + margin)
  const maxY = Math.min(map.height, (tile.tileY + 1) * TILE_CELLS + margin)
  let hash = 0x811c9dc5
  for (let y = minY; y < maxY; y += 1) {
    for (let x = minX; x < maxX; x += 1) {
      hash ^= revealedAt(map, x, y) ? 1 : 2
      hash = Math.imul(hash, 0x01000193)
    }
  }
  return (hash >>> 0).toString(16)
}

/**
 * Ключ тайла: отпечаток местности, выпуск каталога, этаж, размер клетки,
 * координаты тайла и раскрытие внутри него. Тайл перерисовывается только при
 * смене своего ключа.
 *
 * Этаж входит в ключ из-за запечённого света (`src/board-lighting.ts`):
 * `terrainHash` считается без `levelIndex`, а у подвала амбиент свой. Всё
 * остальное, от чего зависит свет — предметы, двери, рёбра, зоны, тема, —
 * в отпечатке местности уже есть, поэтому переставленный факел и открытая
 * дверь обесценивают тайлы тем же механизмом, что и раньше. Панорама и зум
 * ключа не меняют: в нём нет ни окна просмотра, ни смещения.
 */
export function tileKey(scene: BoardScene, tile: BoardTile) {
  const art = scene.art ? `${scene.artKey ?? 'art'}:${scene.artMode ?? 'backdrop'}` : ''
  const textures = texturesAvailableIn(scene) ? 't' : 'f'
  const stamps = `${scene.propAtlas?.key ?? ''}${scene.detailAtlas ? `+${scene.detailAtlas.key}` : ''}`
  const modelCatalogRevision = scene.map.catalogRevision ?? LEGACY_CATALOG_REVISION
  const modelStamps = scene.modelPropAtlas?.key ?? ''
  const styleModelStamps = scene.styleModelPropAtlas?.key ?? ''
  const tiles = scene.terrain?.key ?? ''
  // Свет запечён в тайл, поэтому его выключение обязано обесценить кэш: без
  // этой буквы тумблер настроек не менял бы уже нарисованные тайлы вовсе.
  const light = scene.lighting !== false && !(scene.artMode === 'map' && scene.art)
  const frame = tileFrame(scene, tile)
  const hasLight = light && lightSourcesOf(scene.map).some(({ x, y, radius }) => (
    x + radius + 1 >= frame.minX && x - radius - 1 <= frame.maxX
    && y + radius + 1 >= frame.minY && y - radius - 1 <= frame.maxY
  ))
  const reveal = tileRevealSignature(scene.map, tile, hasLight ? LIGHT_REVEAL_MARGIN : PROP_OVERHANG_CELLS)
  return `${scene.map.terrainHash}:${scene.map.levelIndex}:${scene.cellSize}:${textures}:${art}:${stamps}:${modelCatalogRevision}:${modelStamps}:${styleModelStamps}:${tiles}:${light}:${gridOpacity(scene)}:${gridLineWidth(scene)}:${tile.tileX}:${tile.tileY}:${reveal}`
}

/**
 * Предметы тайла в порядке отрисовки. Пустой список при клетке мельче порога —
 * это и есть уровень детализации.
 *
 * Предмет попадает в тайл, если в него заходит **рисунок**, а не только якорная
 * клетка: стойка 4×1 и дуб 2×2 пересекают границу тайла, и без этого их
 * срезало бы ровно по шву кэша. Раскрытие при этом спрашивается у якорной
 * клетки — предмет либо виден целиком, либо не виден вовсе.
 */
export function visiblePropsOnBoard(map: TacticalMap): TacticalProp[] {
  const visible = map.props.filter((prop) => Number.isFinite(prop.x) && Number.isFinite(prop.y)
    && cellAt(map, Math.floor(prop.x), Math.floor(prop.y))?.revealed === true)
  const supports = new Set(visible.filter((prop) => prop.footprint.every((cell) => revealedAt(map, cell.x, cell.y))).map((prop) => prop.id))
  return visible.filter((prop) => prop.mount?.kind !== 'surface' || supports.has(prop.mount.propId))
}

export function propsInTile(map: TacticalMap, tile: BoardTile, cellSize: number): TacticalProp[] {
  const minX = tile.tileX * TILE_CELLS
  const minY = tile.tileY * TILE_CELLS
  const inside = visiblePropsOnBoard(map).filter((prop) => {
    const reach = propReach(prop)
    // Тень предмета падает к юго-востоку и заходит в соседний тайл: без запаса
    // её срезало бы ровно по шву кэша.
    reach.radius += PROP_SHADOW_REACH_CELLS
    if (reach.x + reach.radius <= minX || reach.x - reach.radius >= minX + TILE_CELLS) return false
    if (reach.y + reach.radius <= minY || reach.y - reach.radius >= minY + TILE_CELLS) return false
    return cellAt(map, Math.floor(prop.x), Math.floor(prop.y))?.revealed === true
  })
  return inside.sort((left, right) => left.zOrder - right.zOrder || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
}

// --- отрисовка местности -------------------------------------------------

/** Окна текстуры по варианту тайла: повторяют смещения правил `.map-cell.variant-*`. */
const VARIANT_WINDOWS: Array<[number, number]> = [[0, 0], [0.13, 0.07], [0.41, 0.29], [0.71, 0.63], [0.91, 0.17], [0.28, 0.87]]

/**
 * Кусок фактуры под прямоугольник, заданный **в клетках карты**. Окно фактуры
 * выбирается по координате клетки по модулю размера плитки, поэтому соседние
 * клетки продолжают друг друга, а не повторяют один и тот же квадрат.
 *
 * Узкая полоса стены на ребре берётся тем же способом: у неё просто дробная
 * ширина в клетках.
 */
function drawTerrainRect(
  context: BoardContext2D, texture: BoardTexture, cellsPerTile: number,
  cellX: number, cellY: number, cellWidth: number, cellHeight: number,
  left: number, top: number, width: number, height: number,
) {
  const perCellX = texture.width / cellsPerTile
  const perCellY = texture.height / cellsPerTile
  const wrap = (value: number) => ((value % cellsPerTile) + cellsPerTile) % cellsPerTile
  const sourceWidth = Math.max(1, cellWidth * perCellX)
  const sourceHeight = Math.max(1, cellHeight * perCellY)
  // Окно, вылезшее за край плитки, сдвигается внутрь. Для клетки это никогда
  // не случается (ровно одна восьмая плитки), а у полосы стены сдвиг меньше её
  // толщины и на глаз не читается.
  const sx = Math.min(wrap(cellX) * perCellX, texture.width - sourceWidth)
  const sy = Math.min(wrap(cellY) * perCellY, texture.height - sourceHeight)
  context.drawImage(texture.image, sx, sy, sourceWidth, sourceHeight, left, top, width, height)
}

/**
 * Во сколько раз растянуть окно исходника на одну клетку. Большее окно
 * уменьшает саму фактуру, не трогая ни лицензированный растровый набор, ни
 * клетку как игровую единицу, и сохраняет непрерывность текстуры по карте.
 *
 * Доски были крупными изначально. Каменная кладка попала сюда после разбора
 * видео: булыжник пола и блоки стен читались размером с полклетки, из-за чего
 * фишка героя выглядела игрушечной рядом с кладкой. Земля, трава и песок
 * остаются как есть — у них нет заметного глазу модуля, и уменьшение
 * превратило бы их в шум.
 */
const TEXTURE_REPEAT_SCALE: Partial<Record<TacticalMaterial, number>> = {
  wood: WOOD_TEXTURE_REPEAT_SCALE,
  stone: 2,
  marble: 2,
  metal: 2,
}

export function terrainCellsPerTileFor(material: TacticalMaterial, cellsPerTile: number) {
  const scale = TEXTURE_REPEAT_SCALE[material] ?? 1
  return scale > 1 ? Math.max(1, cellsPerTile / scale) : cellsPerTile
}

/**
 * Прозрачность поверхности поверх пола. Вода и грязь скрывают пол почти
 * целиком, лёд остаётся полупрозрачным — под ним обязано читаться, что там
 * было.
 */
const SURFACE_TEXTURE_ALPHA: Record<TacticalSurface, number> = {
  none: 0, water: 0.92, ice: 0.72, oil: 0.85, mud: 0.94, rubble: 0.94,
}

/** Фактура поверхности. У льда своей нет — берётся ледяной пол; вода реки — струи зоны. */
function surfaceTextureFor(terrain: TerrainTiles, surface: TacticalSurface, style?: string): BoardTexture | undefined {
  if (surface === 'none') return undefined
  const styled = surface === 'water' && style ? terrain.surfaces.get(style) : undefined
  return styled ?? terrain.surfaces.get(surface) ?? (surface === 'ice' ? terrain.floors.get('ice') : undefined)
}

function drawSurfaceTexture(
  context: BoardContext2D, scene: BoardScene, cell: TacticalCell,
  left: number, top: number, size: number, x: number, y: number,
) {
  const terrain = scene.terrain
  if (!terrain || cell.surface === 'none') return
  const texture = surfaceTextureFor(terrain, cell.surface, scene.map ? zoneOfCell(scene.map, cell)?.floor : undefined)
  if (!texture) return
  context.save()
  context.globalAlpha = SURFACE_TEXTURE_ALPHA[cell.surface]
  drawTerrainRect(context, texture, terrain.cellsPerTile, x, y, 1, 1, left, top, size, size)
  context.restore()
}

/** Фактура пола или породы для клетки: у непроходимой клетки это кладка. */
function terrainTextureFor(scene: BoardScene, cell: TacticalCell): BoardTexture | undefined {
  const terrain = scene.terrain
  if (!terrain) return undefined
  if (!cell.passable) return terrain.walls.get(wallTextureKeyFor(cell.material)) ?? terrain.floors.get(cell.material)
  return terrain.floors.get(terrainFloorKeyFor(scene.map, cell)) ?? terrain.floors.get(cell.material)
}

function drawTexture(context: BoardContext2D, texture: BoardTexture, variant: number, alpha: number, left: number, top: number, size: number) {
  const window = VARIANT_WINDOWS[Math.abs(variant) % VARIANT_WINDOWS.length]
  const sourceWidth = Math.max(1, texture.width / 2.5)
  const sourceHeight = Math.max(1, texture.height / 2.5)
  const sx = Math.min(texture.width - sourceWidth, window[0] * (texture.width - sourceWidth))
  const sy = Math.min(texture.height - sourceHeight, window[1] * (texture.height - sourceHeight))
  context.save()
  context.globalAlpha = alpha
  context.globalCompositeOperation = 'multiply'
  context.drawImage(texture.image, sx, sy, sourceWidth, sourceHeight, left, top, size, size)
  context.restore()
}

function drawFloorTerrainTexture(
  context: BoardContext2D, scene: BoardScene, texture: BoardTexture, cell: TacticalCell,
  left: number, top: number, size: number, floorDirection: string,
) {
  const terrain = scene.terrain
  if (!terrain) return
  const material = cell.passable && texture === terrain.floors.get('cave') ? 'stone' : cell.material
  const cellsPerTile = terrainCellsPerTileFor(material, terrain.cellsPerTile)
  if (cell.passable && floorDirection === 'vertical') {
    context.save()
    context.translate(left + size / 2, top + size / 2)
    context.rotate(Math.PI / 2)
    // Координаты источника меняются местами вместе с поворотом: соседние
    // окна фактуры остаются сшитыми, а не превращаются в набор квадратов.
    drawTerrainRect(context, texture, cellsPerTile, cell.y, cell.x, 1, 1, -size / 2, -size / 2, size, size)
    context.restore()
    return
  }
  drawTerrainRect(context, texture, cellsPerTile, cell.x, cell.y, 1, 1, left, top, size, size)
}

function drawLegacyFloorTexture(
  context: BoardContext2D, texture: BoardTexture, cell: TacticalCell,
  alpha: number, left: number, top: number, size: number, floorDirection: string,
) {
  if (cell.passable && floorDirection === 'vertical') {
    context.save()
    context.translate(left + size / 2, top + size / 2)
    context.rotate(Math.PI / 2)
    drawTexture(context, texture, cell.variant, alpha, -size / 2, -size / 2, size)
    context.restore()
    return
  }
  drawTexture(context, texture, cell.variant, alpha, left, top, size)
}

function drawSceneArt(context: BoardContext2D, scene: BoardScene, cell: TacticalCell, left: number, top: number) {
  const art = scene.art
  if (!art) return
  const sliceWidth = art.width / Math.max(1, scene.map.width)
  const sliceHeight = art.height / Math.max(1, scene.map.height)
  context.save()
  context.globalAlpha = scene.artMode === 'map' ? 1 : scene.map.zones.length ? 0.22 : 0.72
  context.globalCompositeOperation = scene.artMode === 'map' ? 'source-over' : 'multiply'
  context.drawImage(art.image, cell.x * sliceWidth, cell.y * sliceHeight, sliceWidth, sliceHeight, left, top, scene.cellSize, scene.cellSize)
  context.restore()
}

type TileFrame = { minX: number; minY: number; maxX: number; maxY: number; size: number }

function tileFrame(scene: BoardScene, tile: BoardTile): TileFrame {
  return {
    minX: tile.tileX * TILE_CELLS,
    minY: tile.tileY * TILE_CELLS,
    maxX: tile.tileX * TILE_CELLS + TILE_CELLS - 1,
    maxY: tile.tileY * TILE_CELLS + TILE_CELLS - 1,
    size: scene.cellSize,
  }
}

export type LightClipBounds = {
  minX: number
  minY: number
  maxX: number
  maxY: number
  cellSize: number
  /** Клетка карты, которая соответствует (0, 0) текущего контекста. */
  offsetX: number
  offsetY: number
}

/**
 * Обрезает рисунок источника до места, куда он действительно светит: клетки
 * досягаемости (обход без лимита шагов, радиус с запасом — пятно гаснет раньше
 * края маски, и квадрат крайней клетки не виден), а поверх — многоугольник
 * видимости по отрезкам стен и закрытых дверей (`src/light-occlusion.ts`).
 */
export function clipLightSource(
  context: BoardContext2D, map: TacticalMap, source: Pick<LightSource, 'x' | 'y' | 'radius'>,
  bounds: LightClipBounds, revealedOnly = true, accepts: ((x: number, y: number) => boolean) | null = null,
  rockRim = false,
) {
  const visibility = lightReachCells(map, source)
  const reach = source.radius + LIGHT_REACH_MARGIN
  const fromX = Math.max(bounds.minX, Math.floor(source.x - reach))
  const toX = Math.min(bounds.maxX, Math.ceil(source.x + reach))
  const fromY = Math.max(bounds.minY, Math.floor(source.y - reach))
  const toY = Math.min(bounds.maxY, Math.ceil(source.y + reach))
  let hasVisibleCell = false
  // Срез выступа скалы освещается вместе с полом рядом: сглаженная кромка
  // открывает там пол, и без света он темнел бы пятном. Сама скала — нет.
  const cuts = rockRim ? rockStripsFor(map).cuts : null
  const seen = (cx: number, cy: number) => {
    const at = cellIndex(map, cx, cy)
    return at >= 0 && Boolean(visibility[at]) && passableAt(map, cx, cy)
  }
  context.beginPath()
  for (let y = fromY; y <= toY; y += 1) {
    for (let x = fromX; x <= toX; x += 1) {
      if ((revealedOnly && !revealedAt(map, x, y)) || (accepts && !accepts(x, y))) continue
      if (seen(x, y)) {
        context.rect((x - bounds.offsetX) * bounds.cellSize, (y - bounds.offsetY) * bounds.cellSize, bounds.cellSize, bounds.cellSize)
        hasVisibleCell = true
        continue
      }
      const rim = cuts?.get(`${x},${y}`)
      if (!rim || !DITHER_NEIGHBORS.some(([dx, dy]) => seen(x + dx, y + dy))) continue
      for (const cut of rim) {
        cut.forEach(([px, py], index) => {
          const sx = (px - bounds.offsetX) * bounds.cellSize
          const sy = (py - bounds.offsetY) * bounds.cellSize
          if (index === 0) context.moveTo(sx, sy)
          else context.lineTo(sx, sy)
        })
        context.closePath()
        hasVisibleCell = true
      }
    }
  }
  if (!hasVisibleCell) return false
  context.clip()
  const polygon = lightVisibilityPolygon(map, source)
  if (polygon && typeof context.moveTo === 'function') {
    context.beginPath()
    polygon.forEach(([px, py], index) => {
      const sx = (px - bounds.offsetX) * bounds.cellSize
      const sy = (py - bounds.offsetY) * bounds.cellSize
      if (index === 0) context.moveTo(sx, sy)
      else context.lineTo(sx, sy)
    })
    context.closePath()
    context.clip()
  }
  return true
}

/**
 * Клетки, которые источник вправе подсветить пятном. Огонь помещения — всё,
 * кроме улицы: свет через окно наружу днём не виден, а маска видимости окно
 * пропускает, и пятно очага ложилось на траву под окном ступенчатыми клетками.
 * Окно — только сторону внутрь. У огня на улице (костёр, фонарь) фильтра нет.
 */
export function indoorLightCells(map: TacticalMap, source: Pick<LightSource, 'x' | 'y' | 'inward'>): ((x: number, y: number) => boolean) | null {
  // Окно светит только внутрь: маска видимости проходит сквозь стекло и
  // пускала бы дневное пятно на траву за стеной.
  if (source.inward) {
    const [dx, dy] = source.inward
    return (x, y) => (x - source.x) * dx + (y - source.y) * dy >= 0
  }
  const kindOf = (x: number, y: number) => zoneOfCell(map, cellAt(map, x, y))?.kind ?? ''
  if (kindOf(source.x, source.y) !== 'interior') return null
  return (x, y) => kindOf(x, y) !== 'exterior'
}

function drawRestoredFloor(context: BoardContext2D, scene: BoardScene, cell: TacticalCell, frame: TileFrame) {
  const left = (cell.x - frame.minX) * frame.size
  const top = (cell.y - frame.minY) * frame.size
  context.fillStyle = boardFillColor({ kind: 'floor', cell }, scene.palette, texturesAvailableIn(scene))
  context.fillRect(left, top, frame.size, frame.size)
  const texture = terrainTextureFor(scene, cell)
  if (texture && scene.terrain) drawFloorTerrainTexture(context, scene, texture, cell, left, top, frame.size, 'horizontal')
}

/** Слой 1: фон зоны. */
export function drawZoneBackground(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const zoneKind = new Map(scene.map.zones.map((zone) => [zone.id, zone.kind]))
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(scene.map, x, y)
      if (!cell) continue
      context.fillStyle = boardFillColor({ kind: 'zone', exterior: zoneKind.get(cell.zone) === 'exterior' }, scene.palette, texturesAvailableIn(scene))
      context.fillRect((x - frame.minX) * frame.size, (y - frame.minY) * frame.size, frame.size, frame.size)
    }
  }
}

/**
 * Тона накладки варианта. Задаются полностью непрозрачными: силу даёт
 * `globalAlpha`, и она выводится из той же таблицы `FLOOR_VARIANT_SHADES`, что
 * и цвет заливки без фактуры.
 */
const VARIANT_TINT_LIGHT = '#fff3dc'
const VARIANT_TINT_DARK = '#1b1611'

/**
 * Накладка варианта поверх растровой фактуры. Без неё вариант виден только там,
 * где фактур нет: фактура пола раскладывается по карте непрерывно и заливку под
 * собой закрывает целиком, а значит и весь разброс тонов вместе с ней.
 */
function drawVariantTint(context: BoardContext2D, cell: TacticalCell, left: number, top: number, size: number) {
  const shift = FLOOR_VARIANT_SHADES[Math.abs(cell.variant) % FLOOR_VARIANT_SHADES.length]
  if (Math.abs(shift) < 0.005) return
  // На грунте, траве и песке клетка тона не получает: квадрат в клетку на
  // сплошном покрытии читается сеткой на общем плане, а разброс тона там даёт
  // сама фактура и мягкие кромки покрытий.
  if (cell.material === 'grass' || cell.material === 'earth' || cell.material === 'sand') return
  context.save()
  context.globalAlpha = Math.min(0.22, Math.abs(shift) * 2.4)
  context.fillStyle = shift > 0 ? VARIANT_TINT_LIGHT : VARIANT_TINT_DARK
  context.fillRect(left, top, size, size)
  context.globalAlpha = 1
  context.restore()
}

/** Ширина полосы дизеринга на стыке материалов: половина клетки внутрь. */
const MATERIAL_DITHER_BAND = 0.5
const MATERIAL_DITHER_ALPHA = 0.55

const DITHER_NEIGHBORS: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]]

/**
 * Дизеринг стыка материалов (`docs/multilevel-map-plan.md`, 7.2). Граница
 * между досками и камнем идёт по сетке и без этого читается линейкой,
 * прочерченной по линейке же: игрок видит не смену покрытия, а шов.
 *
 * Смешение шахматное и детерминированное: полосу цвета соседа получает только
 * клетка чётной суммы координат, поэтому вдоль стыка тона чередуются через
 * одну и граница рассыпается. Стена стык не размывает — за ней другое
 * помещение, а не продолжение пола.
 */
function drawMaterialDither(
  context: BoardContext2D, scene: BoardScene, cell: TacticalCell,
  left: number, top: number, size: number, available: boolean,
) {
  if (!cell.revealed || !cell.passable || cell.surface !== 'none' || (cell.x + cell.y) % 2 !== 0) return
  const band = size * MATERIAL_DITHER_BAND
  for (const [dx, dy] of DITHER_NEIGHBORS) {
    const neighbor = cellAt(scene.map, cell.x + dx, cell.y + dy)
    if (!neighbor?.revealed || !neighbor.passable || neighbor.surface !== 'none' || neighbor.material === cell.material) continue
    if (edgeBetween(scene.map, cell.x, cell.y, neighbor.x, neighbor.y)?.kind === 'wall') continue
    // Стык природных покрытий рисует мягкая кромка (`drawSoftGround`).
    if (softGroundKey(scene.map, cell) && softGroundKey(scene.map, neighbor)) continue
    context.save()
    context.globalAlpha = MATERIAL_DITHER_ALPHA
    context.fillStyle = boardFillColor({ kind: 'floor', cell: neighbor }, scene.palette, available)
    if (dx === 1) context.fillRect(left + size - band, top, band, size)
    else if (dx === -1) context.fillRect(left, top, band, size)
    else if (dy === 1) context.fillRect(left, top + size - band, size, band)
    else context.fillRect(left, top, size, band)
    context.globalAlpha = 1
    context.restore()
  }
}

/** Шум 0..1 в точке сетки: углы рёбер у соседних клеток общие. */
function blendNoise(seed: string, x: number, y: number) {
  return (decalNoiseAt(seed, x, y) % 1024) / 1023
}

/**
 * Узор фактуры, совмещённый с раскладкой `drawTerrainRect`: начало плитки —
 * на клетке, кратной её размеру в клетках, поэтому язык продолжает соседний
 * пол, а не кладёт поверх случайный кусок. `null` — у контекста нет узоров.
 */
function terrainPatternFor(
  context: BoardContext2D, frame: TileFrame, texture: BoardTexture | undefined, cellsPerTile: number,
): CanvasPattern | null {
  if (!texture || typeof context.createPattern !== 'function' || typeof DOMMatrix === 'undefined') return null
  const pattern = context.createPattern(texture.image, 'repeat')
  if (pattern && typeof pattern.setTransform === 'function') {
    const span = cellsPerTile * frame.size
    const wrap = (value: number) => ((value % span) + span) % span
    pattern.setTransform(new DOMMatrix([span / texture.width, 0, 0, span / texture.height, wrap(-frame.minX * frame.size), wrap(-frame.minY * frame.size)]))
    return pattern
  }
  return null
}

/**
 * Мягкие границы покрытий (этап Д4 `docs/vision-plan.md`, четвёртый круг
 * отрисовки карт). На нарисованной боевой карте трава наползает на тропу,
 * земля — на брусчатку, завал рассыпается веером, и всё это неровным краем, а
 * не по клетке. Граница здесь — линия уровня поля (`src/soft-ground.ts`):
 * индикатор покрытия по центрам клеток, разложенный билинейно, плюс плавный
 * шум от мировых координат. На прямом стыке кромка гуляет около ребра, на
 * углу скругляется, и каждая сторона рисует в своей клетке только свою часть
 * чужого покрытия — соседние клетки и тайлы сходятся без шва.
 *
 * Покрытие участвует, если оно природное или лежит под открытым небом: трава,
 * земля, песок, пол пещеры, брусчатка двора, завал и грязь. Доски, паркет,
 * мрамор и плиты помещений сохраняют ровный край — их граница идёт по стене.
 * Через стену, дверь и любое иное ребро кромка не идёт: за ним другое
 * помещение, а не продолжение земли.
 */
const SOFT_GROUND_RANK: Record<string, number> = { 'surface:rubble': 6, 'surface:mud': 5, grass: 4, earth: 3, sand: 2 }
/** Рисунки пола помещений: у них ровный край даже под открытым небом. */
const BUILT_FLOOR_STYLES: ReadonlySet<string> = new Set(['planks', 'planks-dark', 'parquet', 'checker', 'marble', 'dungeon', 'flagstone', 'straw'])
const BUILT_FLOOR_MATERIALS: ReadonlySet<TacticalMaterial> = new Set(['wood', 'marble', 'metal', 'ice'])
/** Размах шума кромки и перевес «старшего» покрытия, доли клетки. */
const SOFT_GROUND_AMPLITUDE = 0.3
const SOFT_GROUND_BIAS = 0.06
/** Полупрозрачная кайма за кромкой: край мягкий, а не вырезанный ножницами. */
const SOFT_GROUND_HALO = 0.09
/** Наибольший сдвиг кромки с каймой от ребра клетки, доля клетки. */
export const GROUND_BLEND_DEPTH = SOFT_GROUND_BIAS + SOFT_GROUND_AMPLITUDE + SOFT_GROUND_HALO

/** Ключ покрытия клетки для мягкой границы; `null` — клетка держит ровный край. */
export function softGroundKey(map: TacticalMap, cell: TacticalCell | null | undefined): string | null {
  if (!cell?.revealed || !cell.passable) return null
  if (cell.surface !== 'none' && cell.surface !== 'rubble' && cell.surface !== 'mud') return null
  const zone = zoneOfCell(map, cell)
  if (zone && zone.kind !== 'exterior' && !CAVE_THEME.test(map.theme)) return null
  if (cell.surface !== 'none') return `surface:${cell.surface}`
  if (BUILT_FLOOR_MATERIALS.has(cell.material)) return null
  const floor = terrainFloorKeyFor(map, cell)
  if (BUILT_FLOOR_STYLES.has(floor)) return null
  return `${floor}:${cell.material}`
}

function softGroundRank(key: string) {
  return SOFT_GROUND_RANK[key.startsWith('surface:') ? key : key.slice(key.indexOf(':') + 1)] ?? 1
}

/** Лежит ли покрытие `upper` поверх `lower` на их общей кромке (кромка сдвинута к `lower`). */
function softGroundAbove(upper: string, lower: string) {
  const a = softGroundRank(upper)
  const b = softGroundRank(lower)
  return a > b || (a === b && upper > lower)
}

/** Свободен ли путь от клетки к соседу (в том числе по диагонали) без рёбер. */
function softNeighborOpen(map: TacticalMap, x: number, y: number, dx: number, dy: number) {
  const open = (ax: number, ay: number, bx: number, by: number) => {
    const edge = edgeBetween(map, ax, ay, bx, by)
    return !edge || edge.kind === 'none'
  }
  if (dx === 0 || dy === 0) return open(x, y, x + dx, y + dy)
  return (open(x, y, x + dx, y) && open(x + dx, y, x + dx, y + dy)) || (open(x, y, x, y + dy) && open(x, y + dy, x + dx, y + dy))
}

/** Соседи 3×3 вокруг клетки: значение по `classify`, закрытые рёбрами — `closed`. */
function softNeighborhood<T>(map: TacticalMap, x: number, y: number, classify: (cell: TacticalCell | null) => T, closed: T): T[] {
  const result: T[] = []
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const cell = cellAt(map, x + dx, y + dy)
      result.push(dx === 0 && dy === 0 ? classify(cell) : softNeighborOpen(map, x, y, dx, dy) ? classify(cell) : closed)
    }
  }
  return result
}

/**
 * Билинейная доля покрытия в точке `(u, v)` клетки по центрам соседей 3×3:
 * `weight(index)` — 1, если у соседа это покрытие.
 */
function softCoverage(weight: (index: number) => number, u: number, v: number) {
  const ix = u < 0.5 ? 0 : 1
  const iy = v < 0.5 ? 0 : 1
  const fx = u < 0.5 ? u + 0.5 : u - 0.5
  const fy = v < 0.5 ? v + 0.5 : v - 0.5
  const top = weight(iy * 3 + ix) * (1 - fx) + weight(iy * 3 + ix + 1) * fx
  const bottom = weight((iy + 1) * 3 + ix) * (1 - fx) + weight((iy + 1) * 3 + ix + 1) * fx
  return top * (1 - fy) + bottom * fy
}

type SoftPaint = { color: string; pattern: CanvasPattern | null; patternAlpha: number }

/** Кисть покрытия клетки: подложка и фактура, совмещённая с полом тайла. */
function softPaintFor(
  context: BoardContext2D, scene: BoardScene, frame: TileFrame, cell: TacticalCell,
  patterns: Map<BoardTexture, CanvasPattern | null>, surface: boolean,
): SoftPaint {
  const color = boardFillColor({ kind: 'floor', cell }, scene.palette, texturesAvailableIn(scene))
  const terrain = scene.terrain
  if (!terrain) return { color, pattern: null, patternAlpha: 0 }
  const texture = surface
    ? surfaceTextureFor(terrain, cell.surface, zoneOfCell(scene.map, cell)?.floor)
    : terrainTextureFor(scene, cell)
  if (!texture) return { color, pattern: null, patternAlpha: 0 }
  let pattern = patterns.get(texture)
  if (pattern === undefined) {
    const material = !surface && cell.passable && texture === terrain.floors.get('cave') ? 'stone' : cell.material
    pattern = terrainPatternFor(context, frame, texture, surface ? terrain.cellsPerTile : terrainCellsPerTileFor(material, terrain.cellsPerTile))
    patterns.set(texture, pattern)
  }
  return { color, pattern, patternAlpha: surface ? SURFACE_TEXTURE_ALPHA[cell.surface] : 1 }
}

function fillSoftRegion(
  context: BoardContext2D, paint: SoftPaint, alpha: number, field: (u: number, v: number) => number,
  left: number, top: number, size: number, steps: number,
) {
  context.beginPath()
  if (!traceSoftRegion(context, field, left, top, size, steps)) return
  context.globalAlpha = alpha
  context.fillStyle = paint.color
  context.fill()
  if (paint.pattern) {
    context.globalAlpha = alpha * paint.patternAlpha
    context.fillStyle = paint.pattern
    context.fill()
  }
}

/** Кромки покрытий поверх пола тайла: второй проход после всех клеток. */
function drawSoftGround(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const { map } = scene
  const size = frame.size
  const steps = softSteps(size)
  const seed = softSeed(`${map.locationId ?? ''}:${map.seed ?? ''}:ground`)
  const patterns = new Map<BoardTexture, CanvasPattern | null>()
  const keyOf = (cell: TacticalCell | null) => softGroundKey(map, cell)
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const own = softGroundKey(map, cellAt(map, x, y))
      if (!own) continue
      const keys = softNeighborhood(map, x, y, keyOf, null)
      const foreign = [...new Set(keys.filter((key): key is string => Boolean(key) && key !== own))]
      if (!foreign.length) continue
      // Младшее покрытие раньше: старшее ложится сверху там, где сходятся три.
      foreign.sort((a, b) => (softGroundAbove(a, b) ? 1 : -1))
      const left = (x - frame.minX) * size
      const top = (y - frame.minY) * size
      context.save()
      for (const key of foreign) {
        const index = keys.indexOf(key)
        const donor = cellAt(map, x + (index % 3) - 1, y + Math.floor(index / 3) - 1)!
        const paint = softPaintFor(context, scene, frame, donor, patterns, key.startsWith('surface:'))
        const sign = softGroundAbove(key, own) ? 1 : -1
        const weight = (at: number) => (keys[at] === key ? 1 : 0)
        const field = (u: number, v: number) => softCoverage(weight, u, v) - 0.5
          + sign * (SOFT_GROUND_BIAS + SOFT_GROUND_AMPLITUDE * softNoise(seed, x + u, y + v))
        fillSoftRegion(context, paint, 0.42, (u, v) => field(u, v) + SOFT_GROUND_HALO, left, top, size, steps)
        fillSoftRegion(context, paint, 1, field, left, top, size, steps)
      }
      context.restore()
    }
  }
}

/**
 * Берег. Кромка воды — та же линия уровня поля, что у покрытий: вода заходит
 * на сушу и суша на воду не дальше доли клетки, без прямых отрезков по сетке.
 * По кромке — тёмная влажная полоса земли, у самой воды — светлая отмель и
 * две линии ряби.
 */
export const SHORE = {
  /** Перевес суши: вода в среднем чуть уже своей клетки. */
  bias: 0.05,
  amplitude: 0.36,
  /** Ширина влажной полосы на суше и отмели в воде, доли клетки. */
  wet: 0.3,
  shallow: 0.34,
  /** Линии ряби от кромки внутрь воды, доли клетки. */
  ripples: [0.07, 0.15],
} as const

type ShoreClass = 'water' | 'land' | 'other'

function shoreClassOf(cell: TacticalCell | null): ShoreClass {
  if (!cell?.revealed) return 'other'
  if (cell.surface === 'water') return 'water'
  // Скала у воды остаётся скалой: её срез рисует рельеф, а не берег.
  if (!cell.passable && cell.surface === 'none') return 'other'
  return 'land'
}

function drawSoftShores(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const { map } = scene
  const size = frame.size
  const steps = softSteps(size)
  const seed = softSeed(`${map.seed ?? ''}:shore`)
  const patterns = new Map<BoardTexture, CanvasPattern | null>()
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(map, x, y)
      const own = shoreClassOf(cell)
      if (!cell || own === 'other') continue
      const classes = softNeighborhood(map, x, y, shoreClassOf, 'other' as ShoreClass)
      const other: ShoreClass = own === 'water' ? 'land' : 'water'
      const index = [1, 3, 5, 7, 0, 2, 6, 8].find((at) => classes[at] === other)
      if (index === undefined) continue
      const neighbor = cellAt(map, x + (index % 3) - 1, y + Math.floor(index / 3) - 1)!
      const left = (x - frame.minX) * size
      const top = (y - frame.minY) * size
      const ownWater = own === 'water' ? 1 : 0
      // Положительно — сторона воды. Клетка, которая не вода и не суша (скала),
      // считается продолжением своей стороны: к ней кромка не тянется.
      const weight = (at: number) => (classes[at] === 'water' ? 1 : classes[at] === 'land' ? 0 : ownWater)
      const water = (u: number, v: number) => softCoverage(weight, u, v) - 0.5
        - (SHORE.bias + SHORE.amplitude * softNoise(seed, x + u, y + v))
      // Отмель, влажная полоса и рябь живут только у берега: вдали от суши (и у
      // клетки под туманом) шум не рождает островков ряби посреди воды.
      const offshore = (u: number, v: number) => 2 * Math.max(0, softCoverage(weight, u, v) - 0.8)
      const inland = (u: number, v: number) => 2 * Math.max(0, 0.2 - softCoverage(weight, u, v))
      const sand = (own === 'land' ? cell : neighbor).material === 'sand'
      context.save()
      if (own === 'land') {
        fillSoftRegion(context, softPaintFor(context, scene, frame, neighbor, patterns, true), 1, water, left, top, size, steps)
      } else {
        const land = (u: number, v: number) => -water(u, v)
        const landPaint = neighbor.surface === 'none'
          ? softPaintFor(context, scene, frame, neighbor, patterns, false)
          : softPaintFor(context, scene, frame, neighbor, patterns, true)
        fillSoftRegion(context, landPaint, 1, land, left, top, size, steps)
      }
      // Влажная земля: темнее к самой воде.
      const wet = { color: sand ? 'rgba(92,70,38,1)' : 'rgba(34,30,22,1)', pattern: null, patternAlpha: 0 }
      fillSoftRegion(context, wet, 0.24, (u, v) => { const h = water(u, v); return Math.min(h + SHORE.wet - inland(u, v), -h) }, left, top, size, steps)
      fillSoftRegion(context, wet, 0.26, (u, v) => { const h = water(u, v); return Math.min(h + SHORE.wet * 0.42 - inland(u, v), -h) }, left, top, size, steps)
      // Отмель: вода у берега светлее и прозрачнее.
      const shallow = { color: sand ? 'rgba(214,204,160,1)' : 'rgba(146,188,170,1)', pattern: null, patternAlpha: 0 }
      fillSoftRegion(context, shallow, 0.16, (u, v) => { const h = water(u, v); return Math.min(h, SHORE.shallow - h - offshore(u, v)) }, left, top, size, steps)
      fillSoftRegion(context, shallow, 0.2, (u, v) => { const h = water(u, v); return Math.min(h, SHORE.shallow * 0.4 - h - offshore(u, v)) }, left, top, size, steps)
      // Срез берега и рябь — линии по кромке, а не прямые по сетке.
      const strokeLevel = (level: number, color: string, width: number) => {
        context.beginPath()
        let drawn = false
        traceSoftContour((u, v) => water(u, v) - level + offshore(u, v), left, top, size, steps, (x0, y0, x1, y1) => {
          context.moveTo(x0, y0)
          context.lineTo(x1, y1)
          drawn = true
        })
        if (!drawn) return
        context.globalAlpha = 1
        context.strokeStyle = color
        context.lineWidth = width
        context.stroke()
      }
      context.lineCap = 'round'
      strokeLevel(0, 'rgba(20,30,26,.5)', Math.max(1, size * 0.045))
      strokeLevel(SHORE.ripples[0], 'rgba(232,244,236,.62)', Math.max(0.75, size * 0.03))
      strokeLevel(SHORE.ripples[1], 'rgba(232,244,236,.28)', Math.max(0.6, size * 0.022))
      context.restore()
    }
  }
}

/** Глубина массива в клетке: 1 — кладка или скала без пола рядом, 0 — край у пола. */
function massDepthAt(map: TacticalMap, x: number, y: number) {
  const cell = cellAt(map, x, y)
  // За краем карты — та же толща: подземелье уходит в черноту и у рамки.
  if (!cell) return 1
  if (cell.passable || cell.surface !== 'none') return 0
  // Под открытым небом край карты — скала или чаща, и черноты там нет.
  if (zoneOfCell(map, cell)?.kind === 'exterior') return 0
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (cellAt(map, x + dx, y + dy)?.passable) return 0
    }
  }
  return 1
}

/** Глубина в углу `(cornerX, cornerY)`: среднее по четырём клеткам вокруг угла. */
function massDepthCorner(map: TacticalMap, cornerX: number, cornerY: number) {
  return (massDepthAt(map, cornerX - 1, cornerY - 1) + massDepthAt(map, cornerX, cornerY - 1)
    + massDepthAt(map, cornerX - 1, cornerY) + massDepthAt(map, cornerX, cornerY)) / 4
}

/**
 * Контур массива кладки или скалы: тёмная линия по краю непроходимой клетки
 * там, где за ней проходимый пол, — как обводка стены на нарисованной карте.
 * Внутри массива линий нет: кладка читается одним телом, а не сеткой блоков.
 */
function drawMassOutline(context: BoardContext2D, scene: BoardScene, cell: TacticalCell, left: number, top: number, size: number) {
  if (cell.surface !== 'none') return
  // Глубь массива, где рядом нет ни одной проходимой клетки, уходит почти в
  // черноту: на нарисованной карте подземелья за стенами — тьма, а не та же
  // кладка с сеткой, и коридоры читаются сами. Глубина берётся по углам клетки
  // и раскладывается билинейно, как свет: переход к черноте плавный, без
  // ступенек по клеткам.
  const corners = [
    massDepthCorner(scene.map, cell.x, cell.y), massDepthCorner(scene.map, cell.x + 1, cell.y),
    massDepthCorner(scene.map, cell.x, cell.y + 1), massDepthCorner(scene.map, cell.x + 1, cell.y + 1),
  ]
  const low = Math.min(...corners)
  const high = Math.max(...corners)
  if (high > 0.01) {
    context.fillStyle = shade(scene.palette.wall, -0.85)
    if (high - low < 0.01) {
      context.globalAlpha = MASS_DEPTH_ALPHA * high
      context.fillRect(left, top, size, size)
    } else {
      const steps = size < 12 ? 1 : MASS_DEPTH_STEPS
      for (let row = 0; row < steps; row += 1) {
        const y0 = Math.round(top + (row * size) / steps)
        const y1 = Math.round(top + ((row + 1) * size) / steps)
        const v = (row + 0.5) / steps
        for (let column = 0; column < steps; column += 1) {
          const x0 = Math.round(left + (column * size) / steps)
          const x1 = Math.round(left + ((column + 1) * size) / steps)
          const u = (column + 0.5) / steps
          const depth = (corners[0] * (1 - u) + corners[1] * u) * (1 - v) + (corners[2] * (1 - u) + corners[3] * u) * v
          if (depth < 0.01 || x1 <= x0 || y1 <= y0) continue
          context.globalAlpha = MASS_DEPTH_ALPHA * depth
          context.fillRect(x0, y0, x1 - x0, y1 - y0)
        }
      }
    }
    context.globalAlpha = 1
  }
  const line = Math.max(1, size * WALL_THICKNESS_RATIO * WALL_OUTLINE_SHARE)
  context.fillStyle = shade(scene.palette.wall, -0.62)
  // Природный уступ обводит `drawRockRelief` по сглаженной кромке.
  const relief = rockReliefActive(scene)
  const cave = CAVE_THEME.test(scene.map.theme)
  for (const [dx, dy] of DITHER_NEIGHBORS) {
    const other = cellAt(scene.map, cell.x + dx, cell.y + dy)
    if (!other || !other.passable) continue
    if (relief && isNaturalRockFace(scene.map, cell, dx, dy, cave)) continue
    if (dx === 1) context.fillRect(left + size - line, top, line, size)
    else if (dx === -1) context.fillRect(left, top, line, size)
    else if (dy === 1) context.fillRect(left, top + size - line, size, line)
    else context.fillRect(left, top, size, line)
  }
}

/** Слой 2: тайлы пола по материалу и варианту, поверх — иллюстрация локации. */
export function drawFloorTiles(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const textures = scene.textures
  const available = texturesAvailableIn(scene)
  const zoneDirections = new Map(scene.map.zones.map((zone) => [zone.id, zone.floorDirection]))
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(scene.map, x, y)
      if (!cell) continue
      const left = (x - frame.minX) * frame.size
      const top = (y - frame.minY) * frame.size
      if (scene.artMode === 'map' && scene.art) {
        drawSceneArt(context, scene, cell, left, top)
        // Исходная вода уже нарисована. Новые поверхности заклинаний видны поверх.
        if (cell.surface !== 'none' && cell.surface !== 'water') drawSurfaceTexture(context, scene, cell, left, top, frame.size, x, y)
        continue
      }
      context.fillStyle = boardFillColor({ kind: 'floor', cell }, scene.palette, available)
      context.fillRect(left, top, frame.size, frame.size)
      const tile = terrainTextureFor(scene, cell)
      const floorDirection = zoneDirections.get(cell.zone) ?? 'horizontal'
      if (tile && scene.terrain) {
        drawFloorTerrainTexture(context, scene, tile, cell, left, top, frame.size, floorDirection)
        // Непроходимая клетка — это массив породы или кладка. Фактура у неё
        // своя, но без притемнения она на светлом полу читается как пол.
        if (!cell.passable) {
          context.save()
          context.globalAlpha = 0.28
          context.fillStyle = shade(scene.palette.wall, -0.3)
          context.fillRect(left, top, frame.size, frame.size)
          context.restore()
          drawMassOutline(context, scene, cell, left, top, frame.size)
        }
        if (cell.passable) drawVariantTint(context, cell, left, top, frame.size)
        drawSurfaceTexture(context, scene, cell, left, top, frame.size, x, y)
      } else {
        const texture = textures?.get(cell.material)
        if (texture) drawLegacyFloorTexture(context, texture, cell, cell.passable ? 0.55 : 0.72, left, top, frame.size, floorDirection)
      }
      drawMaterialDither(context, scene, cell, left, top, frame.size, available)
      drawSceneArt(context, scene, cell, left, top)
    }
  }
  if (!(scene.artMode === 'map' && scene.art)) {
    drawSoftGround(context, scene, frame)
    drawSoftShores(context, scene, frame)
    drawRockRelief(context, scene, frame)
    drawThicketEdges(context, scene, frame)
    drawExteriorCastShadows(context, scene, frame)
  }
}

type RockPoint = readonly [x: number, y: number]
type RockFace = { from: RockPoint; to: RockPoint; normal: RockPoint; rock: RockPoint; floor: RockPoint }

/**
 * Сглаженная кромка скалы (marching squares со скруглением). Поле толщи —
 * билинейно по центрам клеток (1 — природный скальный массив), кромка — его
 * уровень 0,5: на прямом участке он совпадает с ребром клетки, на углу
 * срезает ступеньку дугой. `reach` — насколько далеко от ребра ищется
 * уровень, `noise` — неровность кромки в клетках, `wavelength` — длина волны
 * неровности. Шум берётся от мировых координат точки, поэтому соседние тайлы
 * сходятся, а кадр одинаков у всех игроков. Клетки, клики и проходимость не
 * меняются: это только рисунок.
 */
export const ROCK_CONTOUR = { reach: 0.46, noise: 0.075, wavelength: 1.6 } as const

function isNaturalRockMass(map: TacticalMap, cell: TacticalCell | null) {
  if (!isRockMass(cell)) return false
  const wall = zoneOfCell(map, cell)?.wall
  return !wall || wall === 'cave'
}

/** Толща в точке карты: 1 — скала. Скрытая туманом или внешняя клетка считается скалой, чтобы кромка не выдавала форму под туманом. */
function rockMassField(map: TacticalMap, px: number, py: number) {
  const gx = px - 0.5
  const gy = py - 0.5
  const x0 = Math.floor(gx)
  const y0 = Math.floor(gy)
  const u = gx - x0
  const v = gy - y0
  const sample = (x: number, y: number) => {
    const cell = cellAt(map, x, y)
    if (!cell?.revealed) return 1
    return isNaturalRockMass(map, cell) ? 1 : 0
  }
  return (sample(x0, y0) * (1 - u) + sample(x0 + 1, y0) * u) * (1 - v)
    + (sample(x0, y0 + 1) * (1 - u) + sample(x0 + 1, y0 + 1) * u) * v
}

function contourNoise(px: number, py: number) {
  const gx = px / ROCK_CONTOUR.wavelength
  const gy = py / ROCK_CONTOUR.wavelength
  const x0 = Math.floor(gx)
  const y0 = Math.floor(gy)
  const smooth = (t: number) => t * t * (3 - 2 * t)
  const u = smooth(gx - x0)
  const v = smooth(gy - y0)
  const at = (x: number, y: number) => ruinNoise(x, y, 57)
  return (at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u) * (1 - v) + (at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u) * v
}

/**
 * Точка сглаженной кромки для точки ступенчатого контура `(x, y)`: сдвиг вдоль
 * нормали `(nx, ny)` (в сторону скалы) до уровня 0,5 поля толщи плюс шум.
 */
export function rockContourPoint(map: TacticalMap, x: number, y: number, nx: number, ny: number): RockPoint {
  const length = Math.hypot(nx, ny)
  if (length < 1e-6) return [x, y]
  // Седло: две клетки скалы касаются углом. Уровень 0,5 там не определён, и
  // сдвиг вдоль нормали тянул бы острый шип; узел остаётся на месте.
  if (Number.isInteger(x) && Number.isInteger(y)) {
    const a = rockMassField(map, x - 0.5, y - 0.5) > 0.5
    const b = rockMassField(map, x + 0.5, y - 0.5) > 0.5
    const c = rockMassField(map, x - 0.5, y + 0.5) > 0.5
    const d = rockMassField(map, x + 0.5, y + 0.5) > 0.5
    if (a === d && b === c && a !== b) return [x, y]
  }
  const dx = nx / length
  const dy = ny / length
  const reach: number = ROCK_CONTOUR.reach
  const field = (t: number) => rockMassField(map, x + dx * t, y + dy * t)
  let low = -reach
  let high = reach
  let offset: number
  if (field(low) >= 0.5) offset = low
  else if (field(high) <= 0.5) offset = high
  else {
    for (let step = 0; step < 12; step += 1) {
      const middle = (low + high) / 2
      if (field(middle) < 0.5) low = middle
      else high = middle
    }
    offset = (low + high) / 2
  }
  offset += (contourNoise(x, y) - 0.5) * 2 * ROCK_CONTOUR.noise
  return [x + dx * offset, y + dy * offset]
}

/** Природный скальный уступ на стороне `(dx, dy)` клетки: его рисует `drawRockRelief`, а не прямая обводка массива. */
function isNaturalRockFace(map: TacticalMap, rock: TacticalCell | null, dx: number, dy: number, cave: boolean) {
  if (!rock || !isNaturalRockContact(map, rock, cellAt(map, rock.x + dx, rock.y + dy), cave)) return false
  const edge = edgeBetween(map, rock.x, rock.y, rock.x + dx, rock.y + dy)
  return !(edge && edge.kind !== 'wall' && edge.kind !== 'none')
}

function rockReliefActive(scene: BoardScene) {
  if (scene.artMode === 'map' && scene.art) return false
  return CAVE_THEME.test(scene.map.theme) || scene.map.zones.some((zone) => zone.wall === 'cave' || zone.kind === 'exterior')
}

function isRockMass(cell: TacticalCell | null): cell is TacticalCell {
  return Boolean(cell?.revealed && !cell.passable && cell.surface === 'none'
    && (cell.material === 'earth' || cell.material === 'stone'))
}

function isRockFloor(cell: TacticalCell | null): cell is TacticalCell {
  return Boolean(cell?.revealed && cell.passable && cell.surface !== 'water')
}

function isNaturalRockContact(map: TacticalMap, rock: TacticalCell | null, floor: TacticalCell | null, cave: boolean) {
  if (!isRockMass(rock) || !isRockFloor(floor)) return false
  const rockZone = zoneOfCell(map, rock)
  const floorWall = zoneOfCell(map, floor)?.wall
  const rockWall = rockZone?.wall
  if ((rockWall && rockWall !== 'cave') || (floorWall && floorWall !== 'cave')) return false
  return cave || rockWall === 'cave' || floorWall === 'cave' || (rockZone?.kind === 'exterior' && rock.material === 'stone')
}

/** Скальный уступ: грани соединяются в узлах карты, а фактура проступает сквозь пласты. */
type RockSample = { x: number; y: number; nx: number; ny: number; noise: number }
/** Грань уступа в координатах карты: точки ступеньки по ребру клетки и они же на сглаженной кромке. */
type RockStrip = { face: RockFace; samples: RockSample[]; staircase: RockPoint[] }

const rockStripCache = new WeakMap<TacticalMap, { signature: string; strips: RockStrip[]; cuts: Map<string, RockPoint[][]> }>()

/**
 * Грани природного уступа по всей карте — одни на все тайлы и на свет.
 * Кэш сбрасывается при смене рельефа и раскрытых клеток.
 */
function rockStripsFor(map: TacticalMap) {
  let revealed = 0
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) if (revealedAt(map, x, y)) revealed += 1
  const signature = `${map.terrainHash}:${map.levelIndex}:${map.theme}:${revealed}`
  const cached = rockStripCache.get(map)
  if (cached && cached.signature === signature) return cached
  const cave = CAVE_THEME.test(map.theme)
  const faces: RockFace[] = []
  const starts = new Map<string, RockFace[]>()
  const ends = new Map<string, RockFace[]>()
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const rock = cellAt(map, x, y)
      if (!isRockMass(rock)) continue
      for (const [dx, dy] of DITHER_NEIGHBORS) {
        if (!isNaturalRockFace(map, rock, dx, dy, cave)) continue
        const from: RockPoint = [x + (dx === 1 || dy === -1 ? 1 : 0), y + (dy === 1 || dx === 1 ? 1 : 0)]
        const to: RockPoint = [from[0] + dy, from[1] - dx]
        const face: RockFace = { from, to, normal: [-dx, -dy], rock: [x, y], floor: [x + dx, y + dy] }
        faces.push(face)
        for (const [point, index] of [[from, starts], [to, ends]] as const) {
          const key = point.join(',')
          const atPoint = index.get(key)
          if (atPoint) atPoint.push(face)
          else index.set(key, [face])
        }
      }
    }
  }
  const seed = `${map.seed}:rock`
  const phase = blendNoise(seed, 0, 0) * Math.PI * 2
  const stratum = (x: number, y: number, noise: number) =>
    0.5 + Math.sin(x * 1.9 + y * 1.7 + phase) * 0.3 + (noise - 0.5) * 0.38
  const strips: RockStrip[] = faces.map((face) => {
    const { from, to, normal: [nx, ny] } = face
    const [tx, ty] = [to[0] - from[0], to[1] - from[1]]
    function joint(point: RockPoint, index: Map<string, RockFace[]>, inset: number): RockSample {
      const candidates = index.get(point.join(',')) ?? []
      // При диагональном касании двух выступов соединяем стороны одной скалы.
      const other = candidates.length > 1
        ? candidates.find(({ normal }) => normal[0] === inset * tx && normal[1] === inset * ty)
        : candidates[0]
      if (!other) return { x: point[0] + inset * tx * 0.055, y: point[1] + inset * ty * 0.055, nx: 0, ny: 0, noise: 0 }
      const [ox, oy] = other.normal
      const corner = (ox !== nx || oy !== ny)
      return { x: point[0], y: point[1], nx: corner ? (nx + ox) * 0.62 : nx, ny: corner ? (ny + oy) * 0.62 : ny,
        noise: stratum(...point, blendNoise(seed, ...point)) }
    }
    const samples: RockSample[] = [joint(from, ends, 1)]
    for (const [index, t] of [0.2, 0.41, 0.67, 0.85].entries()) {
      const grain = blendNoise(`${seed}:${tx}:${ty}:${index}`, ...from)
      const along = t + (grain - 0.5) * 0.13
      const x = from[0] + tx * along
      const y = from[1] + ty * along
      samples.push({ x, y, nx, ny, noise: stratum(x, y, grain) })
    }
    samples.push(joint(to, starts, -1))
    // Ступенчатый контур по рёбрам клеток уходит на сглаженную кромку; конец
    // грани без продолжения остаётся на месте, чтобы не было щели.
    const staircase = samples.map((sample) => [sample.x, sample.y] as RockPoint)
    for (const sample of samples) {
      if (!sample.nx && !sample.ny) continue
      const [cx, cy] = rockContourPoint(map, sample.x, sample.y, sample.nx, sample.ny)
      sample.x = cx
      sample.y = cy
    }
    return { face, samples, staircase }
  })
  // Срез выступа: часть клетки скалы между ступенькой и кромкой. Обход — как
  // у прямоугольника клетки, чтобы в общей маске света срез складывался с
  // клетками пола, а не вычитался из них.
  const cuts = new Map<string, RockPoint[][]>()
  for (const { face, samples, staircase } of strips) {
    const polygonPoints: RockPoint[] = [...staircase, ...samples.map((sample) => [sample.x, sample.y] as RockPoint).reverse()]
    const [tx, ty] = [face.to[0] - face.from[0], face.to[1] - face.from[1]]
    if (tx * face.normal[1] - ty * face.normal[0] < 0) polygonPoints.reverse()
    const key = face.rock.join(',')
    const list = cuts.get(key)
    if (list) list.push(polygonPoints)
    else cuts.set(key, [polygonPoints])
  }
  const entry = { signature, strips, cuts }
  rockStripCache.set(map, entry)
  return entry
}

/** Скальный уступ: грани соединяются в узлах карты, а фактура проступает сквозь пласты. */
function drawRockRelief(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const { map, palette, terrain } = scene
  if (!rockReliefActive(scene)) return
  // Уступ за углом может попасть в соседний тайл: запас — две клетки.
  const near = rockStripsFor(map).strips.filter(({ face: { rock: [x, y] } }) =>
    x >= frame.minX - 2 && x <= frame.maxX + 2 && y >= frame.minY - 2 && y <= frame.maxY + 2)
  if (!near.length) return

  const { size } = frame
  const seed = `${map.seed}:rock`
  const phase = blendNoise(seed, 0, 0) * Math.PI * 2
  const stone = mixColors(palette.wall, '#a59b8a', 0.83)
  const lit = mixColors(stone, '#d8c7a9', 0.51)
  const shadeColor = mixColors(palette.wall, '#131017', 0.74)
  const grain = terrainPatternFor(context, frame, terrain?.floors.get('cave') ?? terrain?.walls.get('cave'), 3.6)
  const stratum = (x: number, y: number, noise: number) =>
    0.5 + Math.sin(x * 1.9 + y * 1.7 + phase) * 0.3 + (noise - 0.5) * 0.38
  const setRockPaint = (color: string, alpha: number) => {
    context.fillStyle = color
    context.globalAlpha = alpha
  }
  function clipRockLayer(allow: (cell: TacticalCell | null) => boolean) {
    context.beginPath()
    for (let y = frame.minY; y <= frame.maxY; y += 1) {
      for (let x = frame.minX; x <= frame.maxX; x += 1) {
        if (allow(cellAt(map, x, y))) context.rect((x - frame.minX) * size, (y - frame.minY) * size, size, size)
      }
    }
    context.clip()
  }

  const strips = near.map(({ face, samples, staircase: steps }) => {
    const { from, normal: [nx, ny] } = face
    const staircase = steps.map(([x, y]) => [(x - frame.minX) * size, (y - frame.minY) * size] as RockPoint)
    const points = (base: number, variation = 0): RockPoint[] => samples.map((sample) => {
      const depth = base + variation * sample.noise
      return [(sample.x - frame.minX + sample.nx * depth) * size, (sample.y - frame.minY + sample.ny * depth) * size]
    })
    // Свет падает с северо-запада. Северные/западные склоны, обращённые к нему, теплее.
    const exposure = stratum(...from, 0.5)
    const light = 0.58 + nx * 0.12 + ny * 0.16 + exposure * 0.14
    const x = (from[0] - frame.minX) * size
    const y = (from[1] - frame.minY) * size
    return { light, points, staircase, x, y, nx, ny, exposure, rock: face.rock, floor: face.floor, fracture: blendNoise(`${seed}:fracture:${nx}:${ny}`, ...from) }
  })

  // Между ступенькой и сглаженной кромкой: во внутреннем углу пол
  // закрывается породой, на выступе скала срезается полом. Фактура соседа
  // кладётся окном той клетки, куда ложится, и продолжает её раскладку.
  const available = texturesAvailableIn(scene)
  const zoneDirections = new Map(map.zones.map((zone) => [zone.id, zone.floorDirection]))
  for (const strip of strips) {
    for (const layer of ['rock', 'floor'] as const) {
      const [targetX, targetY] = layer === 'rock' ? strip.floor : strip.rock
      const [donorX, donorY] = layer === 'rock' ? strip.rock : strip.floor
      if (targetX < frame.minX || targetX > frame.maxX || targetY < frame.minY || targetY > frame.maxY) continue
      const donor = cellAt(map, donorX, donorY)
      if (!donor) continue
      const left = (targetX - frame.minX) * size
      const top = (targetY - frame.minY) * size
      const placed: TacticalCell = { ...donor, x: targetX, y: targetY }
      const texture = terrainTextureFor(scene, donor)
      context.save()
      context.beginPath()
      context.rect(left, top, size, size)
      context.clip()
      const between = [...strip.points(0), ...[...strip.staircase].reverse()]
      context.beginPath()
      context.moveTo(between[0][0], between[0][1])
      for (let index = 1; index < between.length; index += 1) context.lineTo(between[index][0], between[index][1])
      context.closePath()
      context.clip()
      context.globalAlpha = 1
      context.fillStyle = boardFillColor({ kind: 'floor', cell: donor }, palette, available)
      context.fillRect(left, top, size, size)
      if (texture && terrain) drawFloorTerrainTexture(context, scene, texture, placed, left, top, size, zoneDirections.get(donor.zone) ?? 'horizontal')
      if (layer === 'rock') {
        context.globalAlpha = 0.28
        context.fillStyle = shade(palette.wall, -0.3)
        context.fillRect(left, top, size, size)
      }
      context.globalAlpha = 1
      context.restore()
    }
  }

  context.save()
  clipRockLayer((cell) => isRockFloor(cell) || isNaturalRockMass(map, cell))
  for (const { points, x, y, nx, ny, light } of strips) {
    const depth = 0.24 + light * 0.2
    const shade = context.createLinearGradient?.(x, y, x - nx * size * depth, y - ny * size * depth)
    if (shade) {
      shade.addColorStop(0, colorWithAlpha(shadeColor, 0.41 + light * 0.17))
      shade.addColorStop(0.6, colorWithAlpha(shadeColor, 0.12))
      shade.addColorStop(1, colorWithAlpha(shadeColor, 0))
      context.globalAlpha = 1
      context.fillStyle = shade
    } else setRockPaint(shadeColor, 0.22)
    polygon(context, [...points(0), ...points(-depth * 0.58, -depth * 0.42).reverse()])
  }
  context.globalAlpha = 1
  context.restore()

  context.save()
  clipRockLayer((cell) => isRockFloor(cell) || isNaturalRockMass(map, cell))
  for (const { light, points, x, y, nx, ny, exposure, fracture } of strips) {
    const foot = points(0.015)
    const lip = points(0.055, 0.24)
    const shelf = points(0.18, 0.41)
    const shoulder = points(0.32, 0.59)
    const shoulderFace = [...foot, ...[...shoulder].reverse()]
    const grade = context.createLinearGradient?.(x, y, x + nx * size * 0.92, y + ny * size * 0.92)
    if (grade) {
      grade.addColorStop(0, colorWithAlpha(stone, 0.14))
      grade.addColorStop(0.26, colorWithAlpha(stone, light))
      grade.addColorStop(0.56, colorWithAlpha(stone, light * 0.57))
      grade.addColorStop(0.94, colorWithAlpha(stone, 0))
      context.globalAlpha = 1
      context.fillStyle = grade
    } else setRockPaint(stone, light * 0.46)
    polygon(context, shoulderFace)
    if (grain) {
      context.fillStyle = grain
      context.globalAlpha = 0.39 + exposure * 0.21
      context.globalCompositeOperation = 'screen'
      polygon(context, [...lip, ...[...shelf].reverse()])
      context.globalCompositeOperation = 'source-over'
    }
    setRockPaint(shadeColor, 0.27)
    polygon(context, [...foot, ...[...lip].reverse()])

    // Изломы между пластами: они меняют направление внутри грани, а не на швах клеток.
    const ridge = points(0.088, 0.27)
    setRockPaint(lit, light * (0.15 + exposure * 0.7))
    polygon(context, [lip[0], lip[1], lip[2], lip[3], ridge[2], ridge[1]])
    setRockPaint(lit, light * (0.14 + (1 - exposure) * 0.52))
    polygon(context, [lip[3], ridge[4], lip[5], lip[4]])
    if (fracture > 0.20) {
      const start = fracture > 0.65 ? 2 : 1
      setRockPaint(shadeColor, 0.35 + fracture * 0.24)
      polygon(context, [lip[start], shelf[start + 1], shoulder[start + 2], shelf[start + 2], lip[start + 1]])
      setRockPaint(lit, light * (0.17 + (1 - exposure) * 0.55))
      polygon(context, [lip[start + 1], shelf[start + 2], shoulder[start + 2], shelf[start + 3], ridge[start + 3]])
    }
  }
  context.globalAlpha = 1
  context.restore()

  // Обводка по сглаженной кромке вместо прямой линии по ребру клетки.
  context.save()
  clipRockLayer((cell) => isRockFloor(cell) || isNaturalRockMass(map, cell))
  context.strokeStyle = shade(palette.wall, -0.62)
  context.lineWidth = Math.max(1, size * WALL_THICKNESS_RATIO * WALL_OUTLINE_SHARE)
  for (const strip of strips) {
    const foot = strip.points(0)
    context.beginPath()
    context.moveTo(foot[0][0], foot[0][1])
    for (let index = 1; index < foot.length; index += 1) context.lineTo(foot[index][0], foot[index][1])
    context.stroke()
  }
  context.restore()
}

// --- процедурные декали ---------------------------------------------------

/**
 * Как часто клетка получает декаль, в промилле (`docs/multilevel-map-plan.md`,
 * 7.2: примерно одна на 15–25 клеток). Сорок пять на тысячу — это одна на
 * двадцать две: пол перестаёт быть стерильным, но не превращается в сыпь.
 */
export const DECAL_DENSITY_PER_MILLE = 45

/** Вид процедурной декали. `null` — на этом покрытии декалей не бывает. */
export type FloorDecalKind = 'crack' | 'straw' | 'stain' | 'moss'

/**
 * Шум декалей: та же роль, что у `floorVariantAt` на сервере, но здесь он
 * нужен клиенту, а карта приходит уже готовой. Считается от сида карты и
 * координат клетки, поэтому одинаков в любом кадре, на любом зуме и у любого
 * игрока — декаль не «переезжает» при панорамировании и не пересчитывается.
 */
export function decalNoiseAt(seed: string, x: number, y: number) {
  let hash = 0x811c9dc5
  const source = `${seed}|${x}|${y}`
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39)
  return (hash ^ (hash >>> 15)) >>> 0
}

/**
 * Вид декали для клетки. Тематика жёсткая: трещина идёт по камню и мрамору,
 * солома и пятна — по дереву и утоптанной земле, мох — по камню и земле в
 * пещере. Трава, песок, металл и лёд декалей не получают: там либо нечему
 * трескаться, либо декаль читается мусором.
 */
export function floorDecalKindFor(map: TacticalMap, cell: TacticalCell, noise: number): FloorDecalKind | null {
  if (!cell.passable || cell.surface !== 'none') return null
  const cave = CAVE_THEME.test(map.theme)
  if (cave && (cell.material === 'stone' || cell.material === 'earth')) return (noise >>> 10) % 3 === 0 ? 'crack' : 'moss'
  if (cell.material === 'stone' || cell.material === 'marble') return 'crack'
  if (cell.material === 'wood' || cell.material === 'earth') return (noise >>> 10) % 2 === 0 ? 'straw' : 'stain'
  return null
}

const DECAL_COLORS: Record<FloorDecalKind, string> = {
  crack: '#3a2f24',
  straw: '#c9a961',
  stain: '#4a3520',
  moss: '#4f6b39',
}

const DECAL_ALPHA: Record<FloorDecalKind, number> = {
  crack: 0.32, straw: 0.42, stain: 0.26, moss: 0.34,
}

/**
 * Рисунок одной декали. Разброс берётся из битов того же шума — своего
 * генератора случайности здесь нет, иначе декаль перестала бы быть функцией от
 * клетки и «поплыла» бы при каждой перерисовке тайла.
 */
function drawFloorDecal(
  context: BoardContext2D, kind: FloorDecalKind, noise: number,
  left: number, top: number, size: number,
) {
  // Три независимых сдвига в пределах клетки: они же задают и наклон рисунка.
  const jitterX = ((noise >>> 4) & 63) / 63
  const jitterY = ((noise >>> 12) & 63) / 63
  const spin = ((noise >>> 20) & 63) / 63
  const centerX = left + size * (0.28 + jitterX * 0.44)
  const centerY = top + size * (0.28 + jitterY * 0.44)
  context.globalAlpha = DECAL_ALPHA[kind]
  if (kind === 'crack') {
    context.strokeStyle = DECAL_COLORS[kind]
    context.beginPath()
    const reach = size * (0.2 + spin * 0.16)
    const slope = (spin - 0.5) * 1.4
    context.moveTo(centerX - reach, centerY - reach * slope)
    context.lineTo(centerX - reach * 0.2, centerY + reach * 0.28)
    context.lineTo(centerX + reach * 0.35, centerY - reach * 0.18)
    context.lineTo(centerX + reach, centerY + reach * slope * 0.6)
    context.stroke()
    return
  }
  if (kind === 'straw') {
    context.strokeStyle = DECAL_COLORS[kind]
    context.beginPath()
    for (let index = 0; index < 4; index += 1) {
      const angle = (spin + index * 0.27) * Math.PI * 2
      const length = size * (0.1 + ((noise >>> (index * 3)) & 7) / 7 * 0.1)
      const offsetX = centerX + Math.cos(angle * 1.7) * size * 0.1
      const offsetY = centerY + Math.sin(angle * 1.3) * size * 0.1
      context.moveTo(offsetX - Math.cos(angle) * length, offsetY - Math.sin(angle) * length)
      context.lineTo(offsetX + Math.cos(angle) * length, offsetY + Math.sin(angle) * length)
    }
    context.stroke()
    return
  }
  // Пятно и мох — заливки. У пятна одно расплывшееся ядро, у мха — россыпь.
  context.fillStyle = DECAL_COLORS[kind]
  if (kind === 'stain') {
    ellipseShape(context, centerX, centerY, size * (0.14 + spin * 0.1), size * (0.1 + jitterX * 0.09))
    return
  }
  for (let index = 0; index < 3; index += 1) {
    const angle = (spin + index / 3) * Math.PI * 2
    const radius = size * (0.05 + ((noise >>> (index * 5)) & 7) / 7 * 0.05)
    circle(context, centerX + Math.cos(angle) * size * 0.13, centerY + Math.sin(angle) * size * 0.13, radius)
  }
}

/**
 * Процедурные декали пола: трещины, солома, пятна и мох
 * (`docs/multilevel-map-plan.md`, 7.2). Новых ассетов не требуют — рисуются
 * вектором **в тайл**, поэтому стоят ровно один раз на перерисовку тайла, а не
 * каждый кадр.
 *
 * В нераскрытой клетке декали нет: туман полупрозрачный, и рисунок под ним
 * читался бы, выдавая покрытие ещё не разведанного пола.
 */
function drawProceduralDecals(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const seed = scene.map.seed || scene.map.terrainHash
  context.save()
  context.lineWidth = Math.max(1, frame.size / 26)
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(scene.map, x, y)
      if (!cell?.revealed) continue
      const noise = decalNoiseAt(seed, x, y)
      if (noise % 1000 >= DECAL_DENSITY_PER_MILLE) continue
      const kind = floorDecalKindFor(scene.map, cell, noise)
      if (!kind) continue
      drawFloorDecal(context, kind, noise, (x - frame.minX) * frame.size, (y - frame.minY) * frame.size, frame.size)
    }
  }
  context.globalAlpha = 1
  context.restore()
}

/** Слой 3: декали — рябь на воде, трещины на щебне, наледь. */
export function drawDecals(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  drawProceduralDecals(context, scene, frame)
  context.save()
  context.lineWidth = Math.max(1, frame.size / 22)
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(scene.map, x, y)
      if (!cell || cell.surface === 'none') continue
      // Поверхность, нарисованная фактурой, в штриховке не нуждается: поверх
      // настоящей воды эти штрихи читаются грязью, а не рябью.
      if (scene.terrain && surfaceTextureFor(scene.terrain, cell.surface)) continue
      const left = (x - frame.minX) * frame.size
      const top = (y - frame.minY) * frame.size
      context.strokeStyle = shade(SURFACE_COLORS[cell.surface] ?? scene.palette.floor, 0.35)
      context.globalAlpha = 0.5
      context.beginPath()
      if (cell.surface === 'water' || cell.surface === 'ice') {
        context.moveTo(left + frame.size * 0.15, top + frame.size * 0.38)
        context.lineTo(left + frame.size * 0.85, top + frame.size * 0.32)
        context.moveTo(left + frame.size * 0.2, top + frame.size * 0.68)
        context.lineTo(left + frame.size * 0.8, top + frame.size * 0.62)
      } else {
        context.moveTo(left + frame.size * 0.25, top + frame.size * 0.3)
        context.lineTo(left + frame.size * 0.5, top + frame.size * 0.55)
        context.lineTo(left + frame.size * 0.78, top + frame.size * 0.42)
      }
      context.stroke()
      context.globalAlpha = 1
    }
  }
  context.restore()
}

type EdgeGeometry = { left: number; top: number; width: number; height: number; vertical: boolean; length: number; thickness: number }

function edgeGeometry(edge: TacticalEdge, frame: TileFrame): EdgeGeometry {
  const thickness = Math.max(1, frame.size * WALL_THICKNESS_RATIO)
  if (edge.dir === 'e') {
    const centerX = (edge.x + 1 - frame.minX) * frame.size
    const top = (edge.y - frame.minY) * frame.size
    return { left: centerX - thickness / 2, top, width: thickness, height: frame.size, vertical: true, length: frame.size, thickness }
  }
  const centerY = (edge.y + 1 - frame.minY) * frame.size
  const left = (edge.x - frame.minX) * frame.size
  return { left, top: centerY - thickness / 2, width: frame.size, height: thickness, vertical: false, length: frame.size, thickness }
}

/** Тон камня осыпи до смешения с цветом стены темы. */
export const RUBBLE_STONE = '#b8b0a0'

/** Стена развалин: тема, место, этаж или подпись зоны со стороны кладки. */
export function ruinWallContext(map: TacticalMap, side: TacticalCell | null | undefined) {
  const zone = zoneOfCell(map, side)
  return RUIN_CONTEXT.test(`${map.theme ?? ''} ${map.locationId ?? ''} ${map.levelLabel ?? ''} ${zone?.label ?? ''}`.toLowerCase())
}

/**
 * Массив стены развалин на 2D-доске (образец — «разрушенная крепость»):
 * толстая светлая кладка с тёмным контуром. Ширина и тон идут за высотой
 * обломка (`ruinedWallShare`): где стена осела, она уже и темнее, а кромка
 * неровная. Ширина — в долях клетки: `full` у целой стены, `low` — у самого
 * низкого обломка; `jitter` — неровность кромки, `outline` — контур,
 * `samples` — точек на ребро. Ребро остаётся стеной правил: рисунок только
 * толще. Падающая тень — общая у всех стен (`drawSoftWallShadows`).
 */
/** Тон верха кладки развалин до смешения с цветом стены темы: светлый камень образца. */
export const RUIN_WALL_STONE = '#d3ccbd'

export const RUIN_WALL_MASS = { full: .42, low: .26, jitter: .035, outline: .045, samples: 4, shade: .5 } as const

/**
 * Стена здания на 2D-доске — тот же массив, что у развалин, но ровный:
 * ширина `full` клетки, без обломков и осыпи, с фактурой кладки или сруба
 * своей стороны. Прежняя тонкая стена остаётся под ним, ребро правил то же.
 */
export const BUILT_WALL_MASS = { full: .32 } as const

type RuinMass = { edge: TacticalEdge; side: TacticalCell | null; vertical: boolean; ruined: boolean; points: Array<{ at: number; low: number; high: number; share: number }> }

/** Профиль массива ребра в координатах карты: поперёк линии стены — от `low` до `high`. */
function ruinWallMass(map: TacticalMap, edge: TacticalEdge, side: TacticalCell | null, ruined = true): RuinMass {
  const { along, line } = ruinedWallLine(edge)
  const vertical = edge.dir === 'e'
  const center = vertical ? edge.x + 1 : edge.y + 1
  const start = vertical ? edge.y : edge.x
  const kindAt = (x0: number, y0: number, x1: number, y1: number) => edgeBetween(map, x0, y0, x1, y1)?.kind ?? 'none'
  // Продолжается ли стена за угол в узле: тогда массив заходит в узел на
  // полширины и угол закрыт без выемки. У двери и окна — нет: проём открыт.
  const continues = (cornerX: number, cornerY: number) => {
    const kinds = [
      kindAt(cornerX - 1, cornerY - 1, cornerX, cornerY - 1), kindAt(cornerX - 1, cornerY, cornerX, cornerY),
      kindAt(cornerX - 1, cornerY - 1, cornerX - 1, cornerY), kindAt(cornerX, cornerY - 1, cornerX, cornerY),
    ]
    return kinds.filter((kind) => kind === 'wall').length > 1 && !kinds.some((kind) => kind === 'door' || kind === 'window')
  }
  const startCorner = vertical ? continues(edge.x + 1, edge.y) : continues(edge.x, edge.y + 1)
  const endCorner = vertical ? continues(edge.x + 1, edge.y + 1) : continues(edge.x + 1, edge.y + 1)
  const reach = (ruined ? RUIN_WALL_MASS.full : BUILT_WALL_MASS.full) / 2
  const points: RuinMass['points'] = []
  const steps = ruined ? RUIN_WALL_MASS.samples : 1
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps
    const position = along + t
    const share = ruined ? ruinedWallShare(position, line, 0) : 1
    const half = ruined ? (RUIN_WALL_MASS.low + (RUIN_WALL_MASS.full - RUIN_WALL_MASS.low) * share) / 2 : reach
    const key = Math.round(position * steps)
    const jagA = ruined ? (ruinNoise(key, line, 31) - .5) * 2 * RUIN_WALL_MASS.jitter : 0
    const jagB = ruined ? (ruinNoise(key, line, 37) - .5) * 2 * RUIN_WALL_MASS.jitter : 0
    let at = start + t
    if (step === 0 && startCorner) at -= reach
    if (step === steps && endCorner) at += reach
    points.push({ at, low: center - half + jagA, high: center + half + jagB, share })
  }
  return { edge, side, vertical, ruined, points }
}

function ruinMassPolygon(mass: RuinMass, frame: TileFrame, grow: number): Array<readonly [number, number]> {
  const toScreen = (at: number, across: number): readonly [number, number] => mass.vertical
    ? [(across - frame.minX) * frame.size, (at - frame.minY) * frame.size]
    : [(at - frame.minX) * frame.size, (across - frame.minY) * frame.size]
  const first = mass.points[0].at - grow
  const last = mass.points[mass.points.length - 1].at + grow
  const sideA = mass.points.map((point, index) => toScreen(index === 0 ? first : index === mass.points.length - 1 ? last : point.at, point.low - grow))
  const sideB = mass.points.map((point, index) => toScreen(index === 0 ? first : index === mass.points.length - 1 ? last : point.at, point.high + grow)).reverse()
  return [...sideA, ...sideB]
}

/** Массивы стен тайла с запасом (осыпь развалин выходит за ребро почти на клетку): развалины и здания. */
function ruinMassesFor(scene: BoardScene, frame: TileFrame): RuinMass[] {
  if (scene.artMode === 'map' && scene.art) return []
  const map = scene.map
  const cave = CAVE_THEME.test(map.theme)
  const masses: RuinMass[] = []
  for (const edge of edgeList(map)) {
    if (edge.kind !== 'wall' || edge.x < frame.minX - 2 || edge.x > frame.maxX + 1 || edge.y < frame.minY - 2 || edge.y > frame.maxY + 1) continue
    const owner = cellAt(map, edge.x, edge.y)
    const neighborPosition = edgeNeighbor(edge)
    const neighbor = cellAt(map, neighborPosition.x, neighborPosition.y)
    if (!owner?.revealed && !neighbor?.revealed) continue
    if (isNaturalRockContact(map, owner, neighbor, cave) || isNaturalRockContact(map, neighbor, owner, cave)) continue
    const side = wallSideCell(map, owner, neighbor)
    masses.push(ruinWallMass(map, edge, side, ruinWallContext(map, side)))
  }
  return masses
}

/**
 * Стены развалин и зданий поверх слоя света: верх кладки выше пола и ловит
 * свет, как на образце, где светлая стена — самое яркое на листе. Сумрак
 * места всё же ложится на кладку — половиной тени её клетки, — и ночью стена
 * не светится.
 */
export function drawRuinWalls(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const masses = ruinMassesFor(scene, frame)
  if (!masses.length) return
  context.save()
  drawRuinWallMasses(context, scene, frame, masses)
  if (scene.lighting !== false) {
    const map = scene.map
    const grid = lightGridFor(map)
    const depth = lightShadowDepth(map)
    context.fillStyle = scene.palette.lightShadow
    for (const mass of masses) {
      const neighbor = edgeNeighbor(mass.edge)
      const alpha = Math.min(
        lightShadowAlpha(lightAt(grid, map, mass.edge.x, mass.edge.y), depth),
        lightShadowAlpha(lightAt(grid, map, neighbor.x, neighbor.y), depth),
      ) * RUIN_WALL_MASS.shade
      if (alpha < 0.01) continue
      context.globalAlpha = alpha
      polygon(context, ruinMassPolygon(mass, frame, RUIN_WALL_MASS.outline))
    }
    context.globalAlpha = 1
  }
  context.restore()
}

/**
 * Стены развалин тайла: сначала контур всех рёбер, затем кладка поверх —
 * соседние рёбра и углы сливаются в один массив без швов. Затем осыпь.
 */
function drawRuinWallMasses(context: BoardContext2D, scene: BoardScene, frame: TileFrame, masses: RuinMass[]) {
  if (!masses.length) return
  const stone = mixColors(scene.palette.wall, RUIN_WALL_STONE, .86)
  const outline = shade(scene.palette.wall, -0.66)
  const available = texturesAvailableIn(scene)
  context.globalAlpha = 1
  context.fillStyle = outline
  for (const mass of masses) polygon(context, ruinMassPolygon(mass, frame, RUIN_WALL_MASS.outline))
  // Стена здания: цвет и фактура кладки или сруба своей стороны, как у
  // тонкой стены под ней, — по прямоугольнику массива.
  for (const mass of masses) {
    if (mass.ruined) continue
    const first = mass.points[0], last = mass.points[mass.points.length - 1]
    const [cellX, cellY, cellWidth, cellHeight] = mass.vertical
      ? [first.low, first.at, first.high - first.low, last.at - first.at]
      : [first.at, first.low, last.at - first.at, first.high - first.low]
    const [left, top, width, height] = [(cellX - frame.minX) * frame.size, (cellY - frame.minY) * frame.size, cellWidth * frame.size, cellHeight * frame.size]
    context.fillStyle = boardFillColor({ kind: 'wall', cell: mass.side }, scene.palette, available)
    context.fillRect(left, top, width, height)
    const material = mass.side?.material ?? 'stone'
    const masonry = scene.terrain?.walls.get(wallTextureKeyForSide(scene.map, mass.side))
      ?? scene.terrain?.walls.get(wallTextureKeyFor(material))
    if (masonry && scene.terrain) {
      drawTerrainRect(context, masonry, terrainCellsPerTileFor(material, scene.terrain.cellsPerTile), cellX, cellY, cellWidth, cellHeight, left, top, width, height)
    }
  }
  for (const mass of masses) {
    if (!mass.ruined) continue
    // Тон по отрезкам: осевший участок темнее — его верх ниже и в тени.
    for (let index = 0; index < mass.points.length - 1; index += 1) {
      const part: RuinMass = { ...mass, points: [mass.points[index], mass.points[index + 1]] }
      const share = (mass.points[index].share + mass.points[index + 1].share) / 2
      context.fillStyle = shade(stone, -0.22 * (1 - share) / (1 - RUINED_WALL.min))
      polygon(context, ruinMassPolygon(part, frame, 0))
    }
  }
  // Швы кладки поперёк массива и светлая кромка с северо-запада.
  context.fillStyle = outline
  for (const mass of masses) {
    const { along, line } = ruinedWallLine(mass.edge)
    for (let index = 0; index < (mass.ruined ? 3 : 0); index += 1) {
      const t = (index + .5 + (ruinNoise(along * 3 + index, line, 41) - .5) * .5) / 3
      const at = (mass.vertical ? mass.edge.y : mass.edge.x) + t
      const point = mass.points[Math.min(mass.points.length - 1, Math.round(t * RUIN_WALL_MASS.samples))]
      const width = Math.max(1, frame.size * .018)
      context.globalAlpha = .55
      const [x0, y0] = mass.vertical ? [(point.low - frame.minX) * frame.size, (at - frame.minY) * frame.size] : [(at - frame.minX) * frame.size, (point.low - frame.minY) * frame.size]
      const span = (point.high - point.low) * frame.size
      if (mass.vertical) context.fillRect(x0, y0 - width / 2, span, width)
      else context.fillRect(x0 - width / 2, y0, width, span)
    }
    context.globalAlpha = WALL_TOP_LIGHT_ALPHA
    context.fillStyle = WALL_TOP_LIGHT
    const lip = Math.max(1, frame.size * .03)
    for (let index = 0; index < mass.points.length - 1; index += 1) {
      const [a, b] = [mass.points[index], mass.points[index + 1]]
      const quad: Array<readonly [number, number]> = mass.vertical
        ? [[(a.low - frame.minX) * frame.size, (a.at - frame.minY) * frame.size], [(b.low - frame.minX) * frame.size, (b.at - frame.minY) * frame.size],
          [(b.low - frame.minX) * frame.size + lip, (b.at - frame.minY) * frame.size], [(a.low - frame.minX) * frame.size + lip, (a.at - frame.minY) * frame.size]]
        : [[(a.at - frame.minX) * frame.size, (a.low - frame.minY) * frame.size], [(b.at - frame.minX) * frame.size, (b.low - frame.minY) * frame.size],
          [(b.at - frame.minX) * frame.size, (b.low - frame.minY) * frame.size + lip], [(a.at - frame.minX) * frame.size, (a.low - frame.minY) * frame.size + lip]]
      polygon(context, quad)
    }
    context.fillStyle = outline
    context.globalAlpha = 1
  }
  for (const mass of masses) if (mass.ruined) drawRuinRubble(context, scene, mass.edge, edgeGeometry(mass.edge, frame))
}

/**
 * Осыпь у обломанной стены (`ruined-walls`): чем ниже обломок в этом месте
 * стены, тем больше камней лежит у её основания — больше со стороны тени,
 * на юго-восток. Камни — неровные многоугольники цвета кладки с тёмным
 * контуром и тенью; поперёк массива они не лежат, чтобы стена читалась.
 */
function drawRuinRubble(context: BoardContext2D, scene: BoardScene, edge: TacticalEdge, geometry: EdgeGeometry) {
  const { along, line } = ruinedWallLine(edge)
  const size = geometry.length
  // Камень осыпи — светлая кладка: тёмный цвет стены темы на полу читался
  // как плющ, а не как обломки.
  const stone = mixColors(scene.palette.wall, RUBBLE_STONE, .72)
  const stoneLight = shade(stone, 0.12)
  const outline = shade(scene.palette.wall, -0.62)
  const centerX = geometry.left + geometry.width / 2
  const centerY = geometry.top + geometry.height / 2
  // Камень не ложится в проём двери или окна: проход читается свободным.
  const openings = edgeList(scene.map).filter((other) => (other.kind === 'door' || other.kind === 'window')
    && Math.abs(other.x - edge.x) <= 2 && Math.abs(other.y - edge.y) <= 2)
  const originX = geometry.vertical ? centerX - (edge.x + 1) * size : geometry.left - edge.x * size
  const originY = geometry.vertical ? geometry.top - edge.y * size : centerY - (edge.y + 1) * size
  const nearOpening = (x: number, y: number) => openings.some((other) => {
    const middleX = originX + (other.dir === 'e' ? other.x + 1 : other.x + .5) * size
    const middleY = originY + (other.dir === 'e' ? other.y + .5 : other.y + 1) * size
    return Math.abs(x - middleX) < size * .62 && Math.abs(y - middleY) < size * .62
  })
  context.lineWidth = Math.max(1, size / 44)
  for (let part = 0; part < RUINED_WALL.parts; part += 1) {
    const share = ruinedWallShare(along + (part + .5) / RUINED_WALL.parts, line, part)
    const broken = (1 - share) / (1 - RUINED_WALL.min)
    // Целый участок осыпи почти не даёт, осевший — кучку крупных камней.
    const count = Math.round(broken * 2.6 + (ruinNoise(along * 5 + part, line, 9) < .25 ? 1 : 0))
    for (let index = 0; index < count; index += 1) {
      const n = (salt: number) => ruinNoise(along * 7 + part * 3 + index, line, salt)
      const offsetAlong = ((part + n(1)) / RUINED_WALL.parts) * size
      // Сторона: две трети камней — в тень (юг или восток), остальные — к свету.
      const away = n(2) < .66 ? 1 : -1
      const offsetAcross = away * size * (RUIN_WALL_MASS.full / 2 + .04 + .38 * n(7) * (.4 + .6 * broken))
      const radius = size * (.07 + .11 * n(3))
      const x = geometry.vertical ? centerX + offsetAcross : geometry.left + offsetAlong
      const y = geometry.vertical ? geometry.top + offsetAlong : centerY + offsetAcross
      if (nearOpening(x, y)) continue
      const corners = 5 + Math.floor(n(4) * 2)
      const turn = n(5) * Math.PI
      const points: Array<readonly [number, number]> = []
      for (let corner = 0; corner < corners; corner += 1) {
        const angle = turn + (corner / corners) * Math.PI * 2
        const reach = radius * (.72 + .4 * ruinNoise(corner, index + part * 11, along + line))
        points.push([x + Math.cos(angle) * reach, y + Math.sin(angle) * reach * .82])
      }
      // Тень к юго-востоку, как у предметов доски.
      context.globalAlpha = .28
      context.fillStyle = outline
      polygon(context, points.map(([px, py]) => [px + radius * .22, py + radius * .26] as const))
      context.globalAlpha = 1
      context.fillStyle = n(6) > .45 ? stoneLight : stone
      context.strokeStyle = outline
      polygon(context, points)
      context.stroke()
    }
  }
  context.globalAlpha = 1
}

function fillAlongEdge(context: BoardContext2D, geometry: EdgeGeometry, from: number, to: number, thickness: number) {
  const start = Math.min(from, to)
  const span = Math.abs(to - from)
  if (geometry.vertical) {
    const centerX = geometry.left + geometry.width / 2
    context.fillRect(centerX - thickness / 2, geometry.top + start, thickness, span)
  } else {
    const centerY = geometry.top + geometry.height / 2
    context.fillRect(geometry.left + start, centerY - thickness / 2, span, thickness)
  }
}

function drawDoorLeaf(context: BoardContext2D, scene: BoardScene, geometry: EdgeGeometry, state: TacticalDoorState) {
  const available = texturesAvailableIn(scene)
  context.fillStyle = boardFillColor({ kind: 'door', state }, scene.palette, available)
  const openingFrom = geometry.length * 0.22
  const openingTo = geometry.length * 0.78
  const leafThickness = Math.max(1, geometry.thickness * 0.62)
  if (state === 'open') {
    // Открыто в сторону: полотно уходит вдоль стены и проём остаётся свободным.
    const centerX = geometry.left + geometry.width / 2
    const centerY = geometry.top + geometry.height / 2
    if (geometry.vertical) context.fillRect(centerX, geometry.top + openingFrom, geometry.length * 0.5, leafThickness)
    else context.fillRect(geometry.left + openingFrom, centerY, leafThickness, geometry.length * 0.5)
    return
  }
  if (state === 'broken') {
    // Обломки: полотна нет, в проёме остаются два огрызка.
    fillAlongEdge(context, geometry, openingFrom, openingFrom + geometry.length * 0.14, leafThickness)
    fillAlongEdge(context, geometry, openingTo - geometry.length * 0.12, openingTo, leafThickness)
    return
  }
  fillAlongEdge(context, geometry, openingFrom, openingTo, leafThickness)
  if (state !== 'locked') return
  // Метка замка: без неё запертая дверь неотличима от закрытой.
  context.fillStyle = scene.palette.lock
  const middle = geometry.length / 2
  const mark = Math.max(2, geometry.thickness * 0.7)
  if (geometry.vertical) context.fillRect(geometry.left + geometry.width / 2 - mark / 2, geometry.top + middle - mark / 2, mark, mark)
  else context.fillRect(geometry.left + middle - mark / 2, geometry.top + geometry.height / 2 - mark / 2, mark, mark)
}

/**
 * Слой 4: сегменты стен по рёбрам, поверх — косяки, двери и окна.
 *
 * Стена — это граница, а не клетка (Р2): непроходимая клетка без рёбер вокруг
 * (скала, вода) заливается текстурой на слое пола, но стену по своему периметру
 * не получает.
 */
/**
 * Штамп двери по состоянию. Запертая дверь показывается окованной: состояние
 * обязано читаться с карты, а не только из подсказки, и «дверь покрепче» —
 * привычный для боевых карт способ это показать.
 */
const DOOR_STAMPS: Record<string, string> = {
  closed: 'door_closed', open: 'door_open', locked: 'door_iron', broken: 'door_broken',
}

/**
 * Штамп на ребре: рисунок кладётся вдоль ребра во всю его длину, толщину
 * задаёт пропорция рисунка. Толщина при этом выходит больше полосы стены — так
 * и надо: косяк и наличник на боевой карте выступают из стены.
 *
 * Возвращает `false`, если кадра нет: тогда рисуется прежняя сборка из
 * заливок, и карта остаётся читаемой без атласа (решение Р6).
 */
function drawEdgeStamp(context: BoardContext2D, scene: BoardScene, geometry: EdgeGeometry, assetId: string) {
  const atlas = scene.propAtlas
  const stamp = atlas?.frames[assetId]
  if (!atlas || !stamp) return false
  const across = geometry.length * (stamp.h / stamp.w)
  context.save()
  context.translate(geometry.left + geometry.width / 2, geometry.top + geometry.height / 2)
  if (geometry.vertical) context.rotate(Math.PI / 2)
  context.drawImage(atlas.texture.image, stamp.x, stamp.y, stamp.w, stamp.h, -geometry.length / 2, -across / 2, geometry.length, across)
  context.restore()
  return true
}

export function drawEdgeSegments(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const states = doorStates(scene.map)
  const available = texturesAvailableIn(scene)
  const painted = scene.artMode === 'map' && Boolean(scene.art)
  const cave = CAVE_THEME.test(scene.map.theme)
  // Ребро лежит на границе клеток, поэтому половина его толщины заходит в
  // соседний тайл: рёбра соседей слева и сверху рисуются тоже.
  const edges = edgeList(scene.map).filter((edge) => (
    edge.x >= frame.minX - 1 && edge.x <= frame.maxX && edge.y >= frame.minY - 1 && edge.y <= frame.maxY
  ))
  // Стены развалин рисует `drawRuinWalls` поверх света; у стены здания тонкая
  // полоса остаётся под массивом.
  const ruinEdges = new Set(ruinMassesFor(scene, frame).filter((mass) => mass.ruined).map((mass) => mass.edge))
  for (const edge of edges) {
    if (edge.kind === 'none' || ruinEdges.has(edge)) continue
    const owner = cellAt(scene.map, edge.x, edge.y)
    const neighborPosition = edgeNeighbor(edge)
    const neighbor = cellAt(scene.map, neighborPosition.x, neighborPosition.y)
    if (!owner?.revealed && !neighbor?.revealed) continue
    if (scene.artMode === 'map' && scene.art && edge.kind === 'door') {
      // Проём и створка принадлежат состоянию игры. Закрытая дверь на исходном
      // рисунке не остаётся фантомной стеной после открытия.
      for (const cell of [owner, neighbor]) if (cell?.passable) drawRestoredFloor(context, scene, cell, frame)
    }
    // Материал стены берётся с той стороны, где действительно есть кладка.
    const side = wallSideCell(scene.map, owner, neighbor)
    const geometry = edgeGeometry(edge, frame)
    if (edge.kind === 'wall') {
      if (!painted && (isNaturalRockContact(scene.map, owner, neighbor, cave)
        || isNaturalRockContact(scene.map, neighbor, owner, cave))) continue
      context.fillStyle = boardFillColor({ kind: 'wall', cell: side }, scene.palette, available)
      context.fillRect(geometry.left, geometry.top, geometry.width, geometry.height)
      const masonry = scene.terrain?.walls.get(wallTextureKeyForSide(scene.map, side))
        ?? scene.terrain?.walls.get(wallTextureKeyFor(side?.material ?? 'stone'))
      if (masonry && scene.terrain) {
        drawTerrainRect(
          context, masonry, terrainCellsPerTileFor(side?.material ?? 'stone', scene.terrain.cellsPerTile),
          edge.x, edge.y, geometry.width / frame.size, geometry.height / frame.size,
          geometry.left, geometry.top, geometry.width, geometry.height,
        )
      }
      // Тёмная обводка: без неё сегмент в одну пятую клетки теряется на
      // светлом полу и стена перестаёт читаться как граница. На нарисованной
      // боевой карте контур стены — самая тёмная линия листа (этап Д4).
      const outline = Math.max(1, geometry.thickness * WALL_OUTLINE_SHARE)
      context.fillStyle = shade(scene.palette.wall, -0.62)
      if (geometry.vertical) {
        context.fillRect(geometry.left, geometry.top, outline, geometry.height)
        context.fillRect(geometry.left + geometry.width - outline, geometry.top, outline, geometry.height)
      } else {
        context.fillRect(geometry.left, geometry.top, geometry.width, outline)
        context.fillRect(geometry.left, geometry.top + geometry.height - outline, geometry.width, outline)
      }
      // Верхняя грань стены ловит свет с северо-запада: светлая кромка у
      // северного или западного контура даёт стене толщину, а не плоскую полосу.
      if (geometry.thickness >= 4) {
        const lip = Math.max(1, outline * 0.7)
        context.globalAlpha = WALL_TOP_LIGHT_ALPHA
        context.fillStyle = WALL_TOP_LIGHT
        if (geometry.vertical) context.fillRect(geometry.left + outline, geometry.top, lip, geometry.height)
        else context.fillRect(geometry.left, geometry.top + outline, geometry.width, lip)
        context.globalAlpha = 1
      }
      continue
    }
    if (edge.kind === 'rail') {
      if (drawEdgeStamp(context, scene, geometry, 'rail_fence')) continue
      context.fillStyle = boardFillColor({ kind: 'rail' }, scene.palette, available)
      fillAlongEdge(context, geometry, 0, geometry.length, Math.max(1, geometry.thickness * 0.28))
      continue
    }
    if (edge.kind === 'ledge') {
      if (drawEdgeStamp(context, scene, geometry, 'ledge_step')) continue
      context.fillStyle = boardFillColor({ kind: 'ledge' }, scene.palette, available)
      fillAlongEdge(context, geometry, 0, geometry.length, Math.max(1, geometry.thickness * 0.4))
      // Отбивка смотрит в сторону понижения высоты.
      const drop = (neighbor?.elevation ?? 0) < (owner?.elevation ?? 0) ? 1 : -1
      const tick = Math.max(2, geometry.thickness * 0.9)
      for (let step = 0.2; step < 1; step += 0.3) {
        if (geometry.vertical) {
          const centerX = geometry.left + geometry.width / 2
          context.fillRect(drop > 0 ? centerX : centerX - tick, geometry.top + geometry.length * step, tick, Math.max(1, geometry.thickness * 0.3))
        } else {
          const centerY = geometry.top + geometry.height / 2
          context.fillRect(geometry.left + geometry.length * step, drop > 0 ? centerY : centerY - tick, Math.max(1, geometry.thickness * 0.3), tick)
        }
      }
      continue
    }
    // Проём — это разрыв в стене с косяками по краям. У штампа косяки
    // нарисованы внутри самого рисунка, поэтому он заменяет всю сборку целиком.
    const doorState = (edge.doorId ? states.get(edge.doorId) : undefined) ?? 'closed'
    const openingStamp = edge.kind === 'window'
      ? 'window_glazed'
      : edge.kind === 'loophole'
        ? 'arrow_slit'
        : edge.kind === 'grate'
          ? 'portcullis_gate'
          : DOOR_STAMPS[doorState]
    if (drawEdgeStamp(context, scene, geometry, openingStamp)) continue
    if (edge.kind === 'loophole') {
      // Бойница — узкая щель в цельной стене: движение перекрыто, но через
      // центр читается линия обзора и укрытие в три четверти.
      context.fillStyle = boardFillColor({ kind: 'wall', cell: side }, scene.palette, available)
      fillAlongEdge(context, geometry, 0, geometry.length, geometry.thickness)
      context.fillStyle = boardFillColor({ kind: 'window' }, scene.palette, available)
      fillAlongEdge(context, geometry, geometry.length * 0.39, geometry.length * 0.61, Math.max(1, geometry.thickness * 0.3))
      continue
    }
    context.fillStyle = boardFillColor({ kind: 'wall', cell: side }, scene.palette, available)
    fillAlongEdge(context, geometry, 0, geometry.length * 0.22, geometry.thickness)
    fillAlongEdge(context, geometry, geometry.length * 0.78, geometry.length, geometry.thickness)
    context.fillStyle = scene.palette.doorFrame
    fillAlongEdge(context, geometry, geometry.length * 0.2, geometry.length * 0.24, geometry.thickness)
    fillAlongEdge(context, geometry, geometry.length * 0.76, geometry.length * 0.8, geometry.thickness)
    if (edge.kind === 'window') {
      context.fillStyle = boardFillColor({ kind: 'window' }, scene.palette, available)
      fillAlongEdge(context, geometry, geometry.length * 0.24, geometry.length * 0.76, Math.max(1, geometry.thickness * 0.45))
      continue
    }
    if (edge.kind === 'grate') {
      context.fillStyle = scene.palette.rail
      fillAlongEdge(context, geometry, geometry.length * 0.24, geometry.length * 0.76, Math.max(1, geometry.thickness * 0.24))
      const centerX = geometry.left + geometry.width / 2
      const centerY = geometry.top + geometry.height / 2
      const bar = Math.max(1, geometry.thickness * 0.18)
      for (const step of [0.32, 0.44, 0.56, 0.68]) {
        if (geometry.vertical) {
          context.fillRect(centerX - geometry.thickness * 0.62, geometry.top + geometry.length * step - bar / 2, geometry.thickness * 1.24, bar)
        } else {
          context.fillRect(geometry.left + geometry.length * step - bar / 2, centerY - geometry.thickness * 0.62, bar, geometry.thickness * 1.24)
        }
      }
      continue
    }
    drawDoorLeaf(context, scene, geometry, doorState)
  }
}

/**
 * Библиотека рисунков предметов (`docs/tactical-map-plan.md`, раздел 6 и
 * решение Р3). Карта хранит только `assetId`; здесь по нему находится рисунок.
 *
 * Устроена семействами с параметром, а не одной функцией на запись: на
 * референсе около 25 деревьев нарисованы 4–5 спрайтами разного масштаба и
 * поворота (раздел 2 плана). Поэтому породы дерева — один рисовальщик с
 * параметром плотности кроны, столы — один с параметром формы, бочка, бочонок
 * и штабель — один с параметром числа барабанов.
 *
 * Всё считается от габарита и палитры: ни зашитых пикселей, ни внешних
 * ресурсов, поэтому рисунок одинаково годится и для клетки в 24 px, и для
 * клетки в 96 px, и остаётся играбельным путём Р6.
 */

/**
 * Габарит рисунка в пикселях: половина ширины и половина высоты в локальной
 * системе предмета — до поворота. Габарит берётся из футпринта, поэтому стол
 * 2×2 рисуется на четыре клетки, а не кружком в одной.
 */
export type PropBox = { hw: number; hh: number }

type PropPainter = (context: BoardContext2D, box: PropBox, palette: BoardPalette) => void

/** Форма упрощённого силуэта: средний уровень детализации — одна заливка. */
type PropSilhouette = 'round' | 'block' | 'flat'

type PropDrawing = {
  paint: PropPainter
  simple: PropSilhouette
  /**
   * Визуальный размер в клетках для записей с пустым футпринтом: кружка мельче
   * клетки, ковёр рисуется на три клетки и не занимает ни одной (раздел 5).
   */
  visual?: { w: number; h: number }
  /** Декаль: плоский рисунок без объёма и тени. */
  flat?: boolean
  /**
   * Тон силуэта и метки. По умолчанию — цвет предмета из палитры. Зелень,
   * камень и вода названы отдельно: иначе при отдалении лес во дворе
   * превращается в бурую сыпь, неотличимую от бочек, — ровно та же беда,
   * которой болел и полный рисунок, только на два уровня детализации ниже.
   * Подземное озеро 2×2 без своего тона тонуло там же.
   */
  tint?: 'prop' | 'foliage' | 'stone' | 'water'
}

/** Цвет силуэта и метки по тону записи библиотеки. */
function silhouetteColor(palette: BoardPalette, drawing: PropDrawing) {
  if (drawing.tint === 'foliage') return palette.foliage
  if (drawing.tint === 'stone') return tones(palette).stone
  if (drawing.tint === 'water') return tones(palette).water
  return palette.prop
}

// --- примитивы -----------------------------------------------------------

function circle(context: BoardContext2D, x: number, y: number, radius: number) {
  context.beginPath()
  context.arc(x, y, Math.max(0.5, radius), 0, Math.PI * 2)
  context.fill()
}

/**
 * Эллипс многоугольником. `ellipse` есть не у каждой реализации контекста, а
 * весь модуль обязан рисоваться и в поддельном контексте тестов, поэтому
 * овальные силуэты собираются из отрезков.
 */
function ellipseShape(context: BoardContext2D, cx: number, cy: number, rx: number, ry: number) {
  const steps = 18
  context.beginPath()
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2
    const x = cx + Math.cos(angle) * Math.max(0.5, rx)
    const y = cy + Math.sin(angle) * Math.max(0.5, ry)
    if (step === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  }
  context.closePath()
  context.fill()
}

function polygon(context: BoardContext2D, points: ReadonlyArray<readonly [number, number]>) {
  if (!points.length) return
  context.beginPath()
  context.moveTo(points[0][0], points[0][1])
  for (let index = 1; index < points.length; index += 1) context.lineTo(points[index][0], points[index][1])
  context.closePath()
  context.fill()
}

function lines(context: BoardContext2D, color: string, width: number, segments: ReadonlyArray<readonly [number, number, number, number]>) {
  context.strokeStyle = color
  context.lineWidth = Math.max(0.6, width)
  context.beginPath()
  for (const [x1, y1, x2, y2] of segments) {
    context.moveTo(x1, y1)
    context.lineTo(x2, y2)
  }
  context.stroke()
}

/**
 * Оттенки предмета из палитры доски. Все рисунки берут цвет отсюда: тема
 * меняет один `--map-prop`, и вся библиотека следует за ней.
 */
type PropTones = {
  base: string; light: string; dark: string; deep: string
  accent: string; glow: string; cool: string; stone: string; stoneLight: string
  water: string; waterDeep: string
  leaf: string; leafDeep: string; leafLight: string; bark: string; shadow: string
}

function tones(palette: BoardPalette): PropTones {
  // Камень: одного цвета стены мало — кладка в палитре бурая, и валун на газоне
  // читался деревяшкой. Подмешивается холодный серый, иначе камень не камень.
  const stone = mixColors(mixColors(palette.prop, palette.wall, 0.62), '#8f8d88', 0.54)
  return {
    base: palette.prop,
    light: shade(palette.prop, 0.24),
    dark: shade(palette.prop, -0.3),
    deep: shade(palette.prop, -0.55),
    accent: palette.propAccent,
    glow: shade(palette.propAccent, 0.4),
    // Стекло, вода и металл — холодная часть палитры.
    cool: mixColors(palette.prop, palette.window, 0.62),
    stone,
    stoneLight: shade(stone, 0.26),
    // Открытая вода — тон окна, а не холодная смесь `cool`: подземное озеро
    // занимает четыре клетки, и подмес древесины уводил его в серо-зелёный, в
    // котором вода уже не читается водой.
    water: shade(palette.window, -0.18),
    waterDeep: shade(palette.window, -0.46),
    leaf: palette.foliage,
    leafDeep: shade(palette.foliage, -0.34),
    leafLight: palette.foliageLight,
    // Кора и сучья: дерево палитры, уведённое почти в чёрный, — ствол обязан
    // быть темнее любой кроны, иначе он теряется в её же тени.
    bark: shade(palette.prop, -0.58),
    // Тень у основания. Цвет от стены, а не от зоны: один и тот же предмет
    // стоит и на газоне, и на дощатом полу, и тень обязана читаться на обоих.
    shadow: shade(palette.wall, -0.45),
  }
}

/**
 * Кромка долями: радиус гуляет между `1` и `1 - depth`, поэтому силуэт выходит
 * не кругом, а лиственным пятном. Ровный круг на газоне читается как окатыш —
 * именно этим кроны и терялись среди камней.
 */
function lobedShape(
  context: BoardContext2D, cx: number, cy: number,
  rx: number, ry: number, lobes: number, depth: number, phase = 0,
) {
  const steps = Math.max(24, lobes * 7)
  context.beginPath()
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2
    const wave = 1 - depth * (0.5 + 0.5 * Math.cos(angle * lobes + phase))
    const x = cx + Math.cos(angle) * Math.max(0.5, rx * wave)
    const y = cy + Math.sin(angle) * Math.max(0.5, ry * wave)
    if (step === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  }
  context.closePath()
  context.fill()
}

/**
 * Звезда-розетка: `reach` задаёт длинный и короткий лучи. Так рисуется хвойная
 * лапа сверху и так же — трещины на пне.
 */
function starShape(
  context: BoardContext2D, cx: number, cy: number,
  rx: number, ry: number, rays: number, inner: number, phase = 0,
) {
  const points: Array<[number, number]> = []
  for (let index = 0; index < rays * 2; index += 1) {
    const angle = (index / (rays * 2)) * Math.PI * 2 + phase
    const reach = index % 2 === 0 ? 1 : inner
    points.push([cx + Math.cos(angle) * rx * reach, cy + Math.sin(angle) * ry * reach])
  }
  polygon(context, points)
}

/**
 * Тёмный контур под силуэтом — подложка, а не отброшенная тень.
 *
 * Смещённая тень была бы физичнее, но предмет рисуется с произвольным
 * поворотом, и смещение поворачивается вместе с ним: тень оказывалась то снизу,
 * то сверху, и свет по двору шёл вразнобой. Ровный контур поворота не боится и
 * делает главное — отрывает крону от газона, на котором она иначе тонет.
 */
function propContour(context: BoardContext2D, palette: BoardPalette, cx: number, cy: number, rx: number, ry: number) {
  context.fillStyle = tones(palette).shadow
  ellipseShape(context, cx, cy, rx, ry)
}

/** Доли с контуром: контур повторяет ту же форму, поэтому обводка ровная. */
function outlinedLobes(
  context: BoardContext2D, palette: BoardPalette, fill: string,
  cx: number, cy: number, rx: number, ry: number,
  lobes: number, depth: number, phase = 0, edge = 0.12,
) {
  context.fillStyle = tones(palette).shadow
  lobedShape(context, cx, cy, rx * (1 + edge), ry * (1 + edge), lobes, depth, phase)
  context.fillStyle = fill
  lobedShape(context, cx, cy, rx, ry, lobes, depth, phase)
}

function flame(context: BoardContext2D, radius: number, palette: BoardPalette) {
  context.fillStyle = palette.propAccent
  context.beginPath()
  context.moveTo(0, -radius)
  context.lineTo(radius * 0.62, radius * 0.35)
  context.lineTo(0, radius * 0.72)
  context.lineTo(-radius * 0.62, radius * 0.35)
  context.closePath()
  context.fill()
  context.fillStyle = shade(palette.propAccent, 0.4)
  circle(context, 0, radius * 0.1, radius * 0.24)
}

// --- семейства рисунков --------------------------------------------------

/** Столы: круглый, длинный и маленький — одна форма с параметром. */
function tablePainter(kind: 'round' | 'long' | 'small'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'round') {
      // Тёмный кант, а не смещённая тень: при смещении круглая столешница даёт
      // серп сбоку, который читается как отдельный предмет.
      context.fillStyle = t.deep
      ellipseShape(context, 0, hh * 0.05, hw, hh)
      context.fillStyle = t.base
      ellipseShape(context, 0, 0, hw * 0.94, hh * 0.94)
      context.fillStyle = t.light
      ellipseShape(context, 0, -hh * 0.03, hw * 0.58, hh * 0.58)
      return
    }
    const width = kind === 'small' ? 0.76 : 0.96
    const height = kind === 'small' ? 0.76 : 0.9
    context.fillStyle = t.deep
    context.fillRect(-hw * width, -hh * height + hh * 0.14, hw * 2 * width, hh * 2 * height)
    context.fillStyle = t.base
    context.fillRect(-hw * width, -hh * height, hw * 2 * width, hh * 2 * height)
    const planks = kind === 'small' ? 2 : 5
    const segments: Array<[number, number, number, number]> = []
    for (let index = 1; index < planks; index += 1) {
      const x = -hw * width + (hw * 2 * width * index) / planks
      segments.push([x, -hh * height, x, hh * height])
    }
    lines(context, t.dark, thin * 0.08, segments)
  }
}

/**
 * Сиденья. Спинка смотрит вверх, поэтому поворот показывает, к какому столу
 * придвинут стул — ровно то, ради чего у предмета вообще есть поворот.
 */
function seatPainter(kind: 'chair' | 'stool' | 'bench' | 'prayer'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'prayer') {
      // Молитвенная скамья — та же скамья, но с приступкой для колен: две доски
      // разной ширины с просветом между ними. Одна доска повторяла бы обычную
      // скамью, а именно по паре досок ряд в храме и опознаётся.
      context.fillStyle = t.deep
      for (const end of [-0.84, 0.84]) {
        context.fillRect(hw * end - thin * 0.13, -hh * 0.92, thin * 0.26, hh * 1.84)
      }
      context.fillStyle = t.dark
      context.fillRect(-hw * 0.92, hh * 0.34, hw * 1.84, hh * 0.5)
      context.fillStyle = t.deep
      context.fillRect(-hw * 0.94, -hh * 0.78, hw * 1.88, hh * 0.86)
      context.fillStyle = t.base
      context.fillRect(-hw * 0.94, -hh * 0.78, hw * 1.88, hh * 0.7)
      context.fillStyle = t.light
      context.fillRect(-hw * 0.94, -hh * 0.78, hw * 1.88, hh * 0.24)
      return
    }
    if (kind === 'stool') {
      // Три ножки торчат из-под круглого сиденья. Без них табурет — это круг, а
      // круг на полу трактира читается бочкой или тарелкой.
      for (let index = 0; index < 3; index += 1) {
        const angle = (index / 3) * Math.PI * 2 - Math.PI / 2
        context.fillStyle = t.deep
        circle(context, Math.cos(angle) * thin * 0.82, Math.sin(angle) * thin * 0.82, thin * 0.2)
      }
      context.fillStyle = t.deep
      circle(context, 0, 0, thin * 0.78)
      context.fillStyle = t.base
      circle(context, 0, 0, thin * 0.68)
      context.fillStyle = t.light
      circle(context, -thin * 0.08, -thin * 0.08, thin * 0.36)
      return
    }
    if (kind === 'bench') {
      // Скамья — длинная доска без спинки, с ножками по торцам. Спинка была
      // ошибкой: с ней скамья повторяла стул, только шире.
      context.fillStyle = t.deep
      for (const end of [-0.78, 0.78]) {
        context.fillRect(hw * end - thin * 0.14, -hh * 0.92, thin * 0.28, hh * 1.84)
      }
      context.fillStyle = t.dark
      context.fillRect(-hw * 0.96, -hh * 0.54, hw * 1.92, hh * 1.1)
      context.fillStyle = t.base
      context.fillRect(-hw * 0.96, -hh * 0.54, hw * 1.92, hh * 0.94)
      lines(context, t.deep, thin * 0.09, [
        [-hw * 0.96, hh * 0.06, hw * 0.96, hh * 0.06],
      ])
      return
    }
    // Стул: спинка шире сиденья и отделена просветом, поэтому силуэт читается
    // буквой «⊓» с бруском под ней, а не сплошным квадратом-ящиком.
    context.fillStyle = t.deep
    context.fillRect(-hw * 0.98, -hh * 0.96, hw * 1.96, hh * 0.4)
    context.fillStyle = t.dark
    context.fillRect(-hw * 0.92, -hh * 0.9, hw * 1.84, hh * 0.28)
    context.fillStyle = t.deep
    context.fillRect(-hw * 0.8, -hh * 0.4, hw * 1.6, hh * 1.3)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.74, -hh * 0.34, hw * 1.48, hh * 1.16)
    context.fillStyle = t.light
    context.fillRect(-hw * 0.5, -hh * 0.16, hw * 1.0, hh * 0.78)
  }
}

/** Стойка трактирщика, полка с бутылками и настенная полка. */
function counterPainter(kind: 'counter' | 'bottles' | 'shelf'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    const height = kind === 'shelf' ? 0.5 : 0.86
    context.fillStyle = t.dark
    context.fillRect(-hw * 0.98, -hh * height, hw * 1.96, hh * height * 2)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.98, -hh * height, hw * 1.96, hh * height * 1.1)
    if (kind === 'counter') {
      context.fillStyle = t.light
      context.fillRect(-hw * 0.98, -hh * height, hw * 1.96, hh * height * 0.34)
      lines(context, t.deep, thin * 0.09, [
        [-hw * 0.4, -hh * height, -hw * 0.4, hh * height],
        [hw * 0.4, -hh * height, hw * 0.4, hh * height],
      ])
      return
    }
    // Ряд бутылок и кружек: по нему полка и отличается от глухого шкафа.
    const tall = kind === 'bottles' ? 0.9 : 0.62
    context.fillStyle = t.accent
    for (let index = 0; index < 5; index += 1) {
      const x = -hw * 0.72 + (hw * 1.44 * index) / 4
      context.fillRect(x - thin * 0.11, -hh * height * tall, thin * 0.22, hh * height * tall * 0.9)
    }
  }
}

/** Шкафы: буфет, платяной, книжный и прикроватная тумба. */
function cabinetPainter(kind: 'cupboard' | 'wardrobe' | 'books' | 'night'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    const depth = kind === 'night' ? 0.72 : 0.92
    context.fillStyle = t.deep
    context.fillRect(-hw * 0.96, -hh * depth, hw * 1.92, hh * depth * 2)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.9, -hh * depth * 0.9, hw * 1.8, hh * depth * 1.8)
    if (kind === 'books') {
      // Корешки книг двумя рядами — по ним книжный шкаф и опознаётся сверху.
      for (let row = 0; row < 2; row += 1) {
        const top = -hh * depth * 0.72 + row * hh * depth * 0.8
        for (let index = 0; index < 6; index += 1) {
          context.fillStyle = index % 2 ? t.accent : t.light
          context.fillRect(-hw * 0.78 + (hw * 1.56 * index) / 6, top, hw * 0.2, hh * depth * 0.58)
        }
      }
      return
    }
    if (kind === 'night') {
      context.fillStyle = t.light
      context.fillRect(-hw * 0.48, -hh * depth * 0.2, hw * 0.96, hh * depth * 0.5)
      return
    }
    context.fillStyle = t.light
    context.fillRect(-hw * 0.9, -hh * depth * 0.9, hw * 1.8, hh * depth * 0.4)
    lines(context, t.deep, thin * 0.09, [[0, -hh * depth * 0.9, 0, hh * depth * 0.9]])
    context.fillStyle = t.accent
    circle(context, -hw * 0.16, hh * depth * 0.2, thin * 0.1)
    circle(context, hw * 0.16, hh * depth * 0.2, thin * 0.1)
  }
}

/** Бочки: одиночная, бочонок и штабель из двух барабанов. */
function caskPainter(kind: 'barrel' | 'keg' | 'stack'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const drum = (cx: number, radius: number) => {
      context.fillStyle = t.base
      circle(context, cx, 0, radius)
      context.fillStyle = t.dark
      context.fillRect(cx - radius, -radius * 0.46, radius * 2, radius * 0.16)
      context.fillRect(cx - radius, radius * 0.3, radius * 2, radius * 0.16)
      context.fillStyle = t.light
      circle(context, cx, 0, radius * 0.28)
    }
    if (kind === 'stack') {
      const radius = Math.min(hw * 0.48, hh * 0.94)
      drum(-hw * 0.48, radius)
      drum(hw * 0.48, radius)
      return
    }
    drum(0, Math.min(hw, hh) * (kind === 'keg' ? 0.72 : 0.94))
  }
}

/** Ящики: одиночный, штабель и сундук с замком. */
function cratePainter(kind: 'single' | 'stack' | 'chest'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    context.fillStyle = t.deep
    context.fillRect(-hw * 0.94, -hh * 0.94, hw * 1.88, hh * 1.88)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.86, -hh * 0.86, hw * 1.72, hh * 1.72)
    if (kind === 'chest') {
      context.fillStyle = t.dark
      context.fillRect(-hw * 0.86, -hh * 0.18, hw * 1.72, hh * 0.36)
      context.fillStyle = palette.lock
      context.fillRect(-thin * 0.16, -thin * 0.24, thin * 0.32, thin * 0.48)
      return
    }
    lines(context, t.deep, thin * 0.09, kind === 'stack'
      ? [[-hw * 0.86, 0, hw * 0.86, 0], [0, -hh * 0.86, 0, hh * 0.86]]
      : [[-hw * 0.86, -hh * 0.86, hw * 0.86, hh * 0.86], [hw * 0.86, -hh * 0.86, -hw * 0.86, hh * 0.86]])
  }
}

/** Открытые ёмкости: ведро, корзина, котёл, таз, горшок, урна и чаша. */
function basinPainter(kind: 'bucket' | 'basket' | 'cauldron' | 'washbasin' | 'pot' | 'urn' | 'offering'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'urn') {
      // Погребальная урна — та же ёмкость, только каменная и закрытая: тулово
      // шире плечиков, поверх лежит крышка с шишечкой. Без сужения кверху урна
      // повторяла бы горшок, а он в склепе не стоит.
      propContour(context, palette, 0, hh * 0.06, hw * 0.78, hh * 0.96)
      context.fillStyle = shade(t.stone, -0.32)
      ellipseShape(context, 0, hh * 0.08, hw * 0.72, hh * 0.88)
      // Ушки по бокам: без них закрытая ёмкость повторяет горшок под крышкой.
      context.fillStyle = shade(t.stone, -0.46)
      ellipseShape(context, -hw * 0.7, -hh * 0.04, hw * 0.18, hh * 0.24)
      ellipseShape(context, hw * 0.7, -hh * 0.04, hw * 0.18, hh * 0.24)
      context.fillStyle = t.stone
      ellipseShape(context, 0, hh * 0.1, hw * 0.6, hh * 0.74)
      context.fillStyle = shade(t.stone, -0.44)
      ellipseShape(context, 0, -hh * 0.2, hw * 0.46, hh * 0.42)
      context.fillStyle = t.stoneLight
      ellipseShape(context, 0, -hh * 0.22, hw * 0.34, hh * 0.3)
      context.fillStyle = shade(t.stone, -0.5)
      circle(context, 0, -hh * 0.24, thin * 0.13)
      return
    }
    if (kind === 'offering') {
      // Чаша подношений — та же форма, но мелкая и с приношением внутри: по
      // светлому ободу и тёплой сердцевине она и отличается от миски похлёбки.
      context.fillStyle = shade(t.stone, -0.26)
      circle(context, 0, 0, thin * 0.96)
      context.fillStyle = t.stoneLight
      circle(context, 0, 0, thin * 0.78)
      context.fillStyle = t.accent
      circle(context, 0, 0, thin * 0.5)
      context.fillStyle = t.glow
      circle(context, -thin * 0.14, -thin * 0.16, thin * 0.18)
      return
    }
    const radius = thin * (kind === 'pot' ? 0.8 : 0.92)
    context.fillStyle = kind === 'cauldron' ? t.deep : t.base
    circle(context, 0, 0, radius)
    context.fillStyle = kind === 'basket' ? t.light : kind === 'washbasin' ? t.cool : t.dark
    circle(context, 0, 0, radius * 0.66)
    if (kind === 'basket') {
      lines(context, t.dark, radius * 0.12, [
        [-radius * 0.62, -radius * 0.2, radius * 0.62, -radius * 0.2],
        [-radius * 0.62, radius * 0.24, radius * 0.62, radius * 0.24],
      ])
      return
    }
    if (kind === 'washbasin') return
    // Дужка: по ней ведро и котёл сверху отличаются от бочки.
    lines(context, t.deep, radius * 0.14, [[-radius, -radius * 0.1, radius, -radius * 0.1]])
  }
}

/**
 * Мягкая куча: мешок и стог. Стог сверху — это купол соломы, поэтому солома
 * расходится лучами от вершины: пара косых штрихов, как было, читалась
 * перечёркнутым пятном, а не укладкой.
 */
function heapPainter(kind: 'sack' | 'hay'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind !== 'hay') {
      propContour(context, palette, 0, hh * 0.14, hw * 1.0, hh * 0.9)
      context.fillStyle = t.base
      ellipseShape(context, 0, hh * 0.14, hw * 0.92, hh * 0.8)
      context.fillStyle = t.light
      ellipseShape(context, -hw * 0.2, -hh * 0.18, hw * 0.58, hh * 0.5)
      // Перехват горловины: по нему мешок и отличается от валуна.
      context.fillStyle = t.dark
      ellipseShape(context, 0, -hh * 0.6, hw * 0.34, hh * 0.28)
      context.fillStyle = t.deep
      ellipseShape(context, 0, -hh * 0.44, hw * 0.44, hh * 0.12)
      return
    }
    outlinedLobes(context, palette, shade(palette.propAccent, -0.3), 0, 0, hw * 0.96, hh * 0.94, 7, 0.12, 0, 0.06)
    context.fillStyle = t.accent
    lobedShape(context, -hw * 0.05, -hh * 0.06, hw * 0.84, hh * 0.82, 6, 0.14, 0.6)
    // Солома идёт от вершины к краю. Длина и начало у каждой пряди свои, иначе
    // ровные лучи от центра превращают стог в колесо со спицами.
    const straw: Array<[number, number, number, number]> = []
    for (let index = 0; index < 8; index += 1) {
      const angle = (index / 8) * Math.PI * 2 + 0.35
      const from = 0.16 + (index % 3) * 0.12
      const to = 0.72 + (index % 4) * 0.07
      straw.push([
        -hw * 0.06 + Math.cos(angle) * hw * from, -hh * 0.08 + Math.sin(angle) * hh * from,
        -hw * 0.06 + Math.cos(angle) * hw * to, -hh * 0.08 + Math.sin(angle) * hh * to,
      ])
    }
    lines(context, shade(palette.propAccent, -0.34), thin * 0.07, straw)
    context.fillStyle = shade(palette.propAccent, 0.3)
    lobedShape(context, -hw * 0.06, -hh * 0.08, hw * 0.22, hh * 0.22, 4, 0.3)
  }
}

/**
 * Деревья. Порода задаёт форму и плотность кроны: один рисовальщик закрывает
 * пять записей реестра — тот самый приём, которым референс рисует два десятка
 * деревьев пятью спрайтами разного масштаба и поворота (раздел 2 плана).
 */
function treePainter(kind: 'oak' | 'pine' | 'birch' | 'dead' | 'spruce' | 'stump'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'stump') {
      // Пень — это спил: тёмное кольцо коры, светлая древесина, годичное кольцо
      // и трещина от сердцевины. Без колец он неотличим от окатыша.
      propContour(context, palette, 0, 0, thin * 1.02, thin * 1.02)
      context.fillStyle = t.bark
      circle(context, 0, 0, thin * 0.94)
      context.fillStyle = shade(palette.prop, 0.3)
      circle(context, 0, 0, thin * 0.72)
      context.fillStyle = shade(palette.prop, -0.06)
      starShape(context, 0, 0, thin * 0.5, thin * 0.5, 3, 0.86, 0.4)
      context.fillStyle = shade(palette.prop, 0.34)
      circle(context, 0, 0, thin * 0.26)
      lines(context, t.bark, thin * 0.12, [[0, 0, hw * 0.68, -hh * 0.5]])
      return
    }
    if (kind === 'dead') {
      // Сухое дерево: голые сучья с развилками и тёмный ствол в центре. Сучья
      // длинные и тонкие, ствол мелкий: толстая ступица с короткими отростками
      // читалась насекомым, а не деревом.
      propContour(context, palette, 0, 0, hw * 0.34, hh * 0.34)
      lines(context, t.bark, thin * 0.2, [
        [0, 0, -hw * 0.94, -hh * 0.68], [0, 0, hw * 0.88, -hh * 0.54],
        [0, 0, -hw * 0.6, hh * 0.94], [0, 0, hw * 0.72, hh * 0.86],
        [0, 0, hw * 0.1, -hh * 0.98],
      ])
      lines(context, t.bark, thin * 0.1, [
        [-hw * 0.52, -hh * 0.38, -hw * 0.78, hh * 0.16],
        [hw * 0.48, -hh * 0.3, hw * 0.98, hh * 0.1],
        [hw * 0.05, -hh * 0.5, -hw * 0.4, -hh * 0.96],
        [-hw * 0.32, hh * 0.5, hw * 0.2, hh * 0.94],
        [hw * 0.4, hh * 0.48, hw * 0.02, hh * 0.9],
      ])
      context.fillStyle = t.bark
      circle(context, 0, 0, thin * 0.17)
      return
    }
    if (kind === 'spruce') {
      // Ель — та же хвойная розетка, что и сосна, но лап вдвое больше и они
      // короче: крона получается плотной и почти сплошной. На своих 2×2 это
      // единственное, чем ель отличима от сосны, — порода читается густотой.
      context.fillStyle = t.shadow
      starShape(context, 0, 0, hw * 1.06, hh * 1.06, 13, 0.56)
      context.fillStyle = t.leafDeep
      starShape(context, 0, 0, hw * 0.98, hh * 0.98, 13, 0.56)
      context.fillStyle = t.leaf
      starShape(context, 0, 0, hw * 0.74, hh * 0.74, 13, 0.54, Math.PI / 13)
      context.fillStyle = mixColors(t.leaf, t.leafLight, 0.45)
      starShape(context, -hw * 0.12, -hh * 0.14, hw * 0.36, hh * 0.36, 11, 0.52)
      context.fillStyle = t.leafDeep
      circle(context, 0, 0, thin * 0.13)
      return
    }
    if (kind === 'pine') {
      // Сверху хвойное дерево читается розеткой из лап. Треугольник — вид
      // сбоку, а на плане вида сбоку нет, и при повороте он ложится набок.
      context.fillStyle = t.shadow
      starShape(context, 0, 0, hw * 1.08, hh * 1.08, 8, 0.66)
      context.fillStyle = t.leafDeep
      starShape(context, 0, 0, hw * 0.99, hh * 0.99, 8, 0.66)
      context.fillStyle = t.leaf
      starShape(context, 0, 0, hw * 0.84, hh * 0.84, 8, 0.6, Math.PI / 8)
      // Просвет смещён от центра: ровное светлое ядро посреди розетки читалось
      // огоньком, а не верхушкой хвои.
      context.fillStyle = mixColors(t.leaf, t.leafLight, 0.4)
      starShape(context, -hw * 0.16, -hh * 0.18, hw * 0.44, hh * 0.44, 7, 0.56)
      context.fillStyle = t.leafDeep
      circle(context, 0, 0, thin * 0.17)
      return
    }
    // Лиственные: доли по краю кроны, тёмный испод, светлая освещённая сторона
    // и намёк на ствол в просвете. Дуб плотнее и темнее, берёза реже и светлее,
    // а ствол у берёзы белый — по нему породы и различаются на общем плане.
    const oak = kind === 'oak'
    outlinedLobes(context, palette, t.leafDeep, 0, 0, hw * 0.96, hh * 0.96, oak ? 6 : 5, oak ? 0.24 : 0.34)
    context.fillStyle = t.leaf
    lobedShape(context, -hw * 0.05, -hh * 0.06, hw * 0.82, hh * 0.82, oak ? 5 : 4, oak ? 0.26 : 0.36, 0.8)
    // Просветы в кроне — несколько мелких пятен, а не одна светлая доля: единая
    // заливка поверх кроны превращала дерево в цветок с ровными лепестками.
    context.fillStyle = oak ? mixColors(t.leaf, t.leafLight, 0.72) : t.leafLight
    const gaps: Array<[number, number, number]> = [[-0.34, -0.3, 0.34], [0.22, -0.36, 0.26], [-0.12, 0.3, 0.24], [0.4, 0.16, 0.2]]
    for (const [cx, cy, size] of gaps) {
      lobedShape(context, hw * cx, hh * cy, hw * size, hh * size, 3, 0.3, cx * 7 + cy)
    }
    // Ствол в просвете кроны. У берёзы он белый, у дуба тёмный — на общем плане
    // это единственное, чем породы одного силуэта и различаются.
    context.fillStyle = oak ? t.bark : shade(palette.prop, 0.66)
    circle(context, hw * 0.04, hh * 0.06, thin * (oak ? 0.15 : 0.14))
  }
}

/**
 * Кустарник: куст гуще подлеска, но крона у них одна. От дерева отличается тем,
 * что ствола нет вовсе, а силуэт — низкая приплюснутая куртина из нескольких
 * долей, а не одна крона: именно по этому куст и не путается с берёзой.
 */
function shrubPainter(kind: 'bush' | 'shrub'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    if (kind === 'shrub') {
      // Подлесок — не одна куртина, а несколько отдельных кустиков с просветами
      // травы между ними: сплошное пятно повторяло куст, только светлее.
      const leaf = mixColors(t.leaf, t.leafLight, 0.45)
      const clumps: Array<[number, number, number]> = [[-0.46, 0.3, 0.5], [0.44, 0.4, 0.44], [0.1, -0.44, 0.52]]
      for (const [cx, cy, size] of clumps) {
        outlinedLobes(context, palette, shade(leaf, -0.3), hw * cx, hh * cy, hw * size, hh * size * 0.88, 4, 0.34, cx * 6, 0.16)
        context.fillStyle = leaf
        lobedShape(context, hw * (cx - 0.1), hh * (cy - 0.12), hw * size * 0.6, hh * size * 0.54, 3, 0.32, cy * 5)
      }
      context.fillStyle = t.leafLight
      lobedShape(context, hw * 0.02, hh * -0.52, hw * 0.24, hh * 0.2, 3, 0.3)
      return
    }
    // Куст — плотная низкая куртина без ствола: этим он и не путается с берёзой.
    outlinedLobes(context, palette, shade(t.leaf, -0.3), 0, hh * 0.04, hw * 0.96, hh * 0.86, 5, 0.24)
    context.fillStyle = t.leaf
    lobedShape(context, -hw * 0.34, -hh * 0.12, hw * 0.58, hh * 0.52, 4, 0.3, 1.1)
    lobedShape(context, hw * 0.36, hh * 0.16, hw * 0.52, hh * 0.46, 4, 0.32, 2.3)
    context.fillStyle = t.leafLight
    lobedShape(context, -hw * 0.24, -hh * 0.3, hw * 0.36, hh * 0.32, 3, 0.3)
  }
}

/**
 * Камни: валун с гранями и пара окатышей. Камень узнаётся не формой — сверху он
 * почти круглый, — а серым тоном и резкой границей света и тени по одной грани.
 * Поэтому валун собран из тёмного низа, серого тела и светлой верхней грани.
 */
function rockPainter(kind: 'small' | 'boulder' | 'stalagmite' | 'rubble'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'stalagmite') {
      // Сталагмит — тот же камень, только конус. Сверху конус читается кольцами,
      // сходящимися к светлому острию: гранёный силуэт валуна тут не годится —
      // натёк округлый, а сужение к вершине бывает только у него.
      propContour(context, palette, 0, 0, hw * 0.98, hh * 0.98)
      context.fillStyle = shade(t.stone, -0.36)
      starShape(context, 0, 0, hw * 0.92, hh * 0.92, 7, 0.74, 0.3)
      context.fillStyle = t.stone
      starShape(context, 0, 0, hw * 0.64, hh * 0.64, 7, 0.74, 0.5)
      context.fillStyle = t.stoneLight
      starShape(context, 0, 0, hw * 0.38, hh * 0.38, 7, 0.72, 0.7)
      const cracks: Array<[number, number, number, number]> = []
      for (let index = 0; index < 4; index += 1) {
        const angle = (index / 4) * Math.PI * 2 + 0.6
        cracks.push([
          Math.cos(angle) * hw * 0.22, Math.sin(angle) * hh * 0.22,
          Math.cos(angle) * hw * 0.86, Math.sin(angle) * hh * 0.86,
        ])
      }
      lines(context, shade(t.stone, -0.5), thin * 0.08, cracks)
      context.fillStyle = shade(t.stone, 0.5)
      circle(context, 0, 0, thin * 0.14)
      return
    }
    if (kind === 'rubble') {
      // Осыпь — тот же камень, но битый: россыпь угловатых обломков. Каждый
      // обводится отдельно, иначе куча слипается в одно пятно и перестаёт
      // отличаться от валуна, у которого грань всего одна.
      const chip = (cx: number, cy: number, radius: number, seed: number) => {
        const points: Array<[number, number]> = []
        for (let index = 0; index < 5; index += 1) {
          const angle = (index / 5) * Math.PI * 2 + seed
          const reach = 0.68 + 0.32 * Math.abs(Math.sin(seed * 3 + index * 1.7))
          points.push([cx + Math.cos(angle) * radius * reach, cy + Math.sin(angle) * radius * reach * 0.92])
        }
        polygon(context, points)
      }
      const chips: Array<[number, number, number, number]> = [
        [-0.44, 0.36, 0.5, 0.3], [0.46, 0.44, 0.42, 1.2], [0.5, -0.32, 0.48, 2.1],
        [-0.5, -0.38, 0.42, 0.9], [0.0, 0.0, 0.54, 1.7],
      ]
      for (const [cx, cy, size, seed] of chips) {
        context.fillStyle = t.shadow
        chip(hw * cx, hh * cy, thin * size * 1.2, seed)
      }
      for (const [cx, cy, size, seed] of chips) {
        context.fillStyle = seed > 1.5 ? t.stoneLight : shade(t.stone, seed > 0.8 ? -0.24 : 0)
        chip(hw * cx, hh * cy, thin * size, seed)
      }
      return
    }
    if (kind === 'small') {
      // Контур обводит каждый окатыш отдельно, иначе пара камней слипается в
      // одно пятно и перестаёт читаться как россыпь.
      propContour(context, palette, -hw * 0.34, hh * 0.1, hw * 0.62, hh * 0.62)
      propContour(context, palette, hw * 0.54, hh * 0.14, hw * 0.5, hh * 0.6)
      context.fillStyle = shade(t.stone, -0.2)
      polygon(context, [[-hw * 0.86, hh * 0.5], [-hw * 0.6, -hh * 0.28], [-hw * 0.02, -hh * 0.44], [hw * 0.16, hh * 0.24], [-hw * 0.32, hh * 0.64]])
      context.fillStyle = t.stoneLight
      polygon(context, [[-hw * 0.7, hh * 0.1], [-hw * 0.48, -hh * 0.24], [-hw * 0.08, -hh * 0.34], [-hw * 0.16, hh * 0.14]])
      context.fillStyle = t.stone
      polygon(context, [[hw * 0.12, hh * 0.6], [hw * 0.2, -hh * 0.2], [hw * 0.72, -hh * 0.42], [hw * 0.94, hh * 0.26], [hw * 0.56, hh * 0.72]])
      context.fillStyle = t.stoneLight
      polygon(context, [[hw * 0.28, hh * 0.06], [hw * 0.36, -hh * 0.22], [hw * 0.72, -hh * 0.32], [hw * 0.62, hh * 0.04]])
      return
    }
    context.fillStyle = t.shadow
    polygon(context, [[-hw * 1.0, hh * 0.5], [-hw * 0.8, -hh * 0.52], [-hw * 0.1, -hh * 1.0], [hw * 0.74, -hh * 0.78], [hw * 1.0, hh * 0.2], [hw * 0.52, hh * 1.0], [-hw * 0.5, hh * 0.98]])
    context.fillStyle = shade(t.stone, -0.34)
    polygon(context, [[-hw * 0.9, hh * 0.4], [-hw * 0.7, -hh * 0.44], [-hw * 0.1, -hh * 0.9], [hw * 0.64, -hh * 0.68], [hw * 0.9, hh * 0.14], [hw * 0.44, hh * 0.88], [-hw * 0.42, hh * 0.86]])
    context.fillStyle = t.stone
    polygon(context, [[-hw * 0.8, hh * 0.24], [-hw * 0.56, -hh * 0.42], [-hw * 0.04, -hh * 0.82], [hw * 0.58, -hh * 0.56], [hw * 0.8, hh * 0.1], [hw * 0.34, hh * 0.72], [-hw * 0.34, hh * 0.68]])
    // Освещённая грань: одна на камень, всегда сверху слева — тот же свет, что
    // и у тени. Без неё валун остаётся плоским пятном.
    context.fillStyle = t.stoneLight
    polygon(context, [[-hw * 0.62, -hh * 0.06], [-hw * 0.4, -hh * 0.56], [hw * 0.06, -hh * 0.76], [hw * 0.3, -hh * 0.3], [-hw * 0.16, hh * 0.06]])
    lines(context, shade(t.stone, -0.42), thin * 0.1, [
      [-hw * 0.18, -hh * 0.72, hw * 0.06, -hh * 0.1],
      [hw * 0.06, -hh * 0.1, hw * 0.66, hh * 0.16],
      [hw * 0.06, -hh * 0.1, -hw * 0.2, hh * 0.62],
    ])
  }
}

/** Огонь: очаг у стены, открытый очаг, костёр и жаровня. */
function firePainter(kind: 'fireplace' | 'hearth' | 'camp' | 'brazier'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'brazier') {
      // Жаровня — тот же открытый огонь, но на треноге. Ноги, торчащие из-под
      // чаши, и есть то, чем она отличается от очага: у очага опор нет, и без
      // них жаровня повторяла бы его кружок в кружке.
      const legs: Array<[number, number, number, number]> = []
      for (let index = 0; index < 3; index += 1) {
        const angle = (index / 3) * Math.PI * 2 - Math.PI / 2
        legs.push([
          Math.cos(angle) * hw * 0.3, Math.sin(angle) * hh * 0.3,
          Math.cos(angle) * hw * 1.0, Math.sin(angle) * hh * 1.0,
        ])
      }
      lines(context, t.shadow, thin * 0.26, legs)
      lines(context, t.deep, thin * 0.17, legs)
      context.fillStyle = shade(t.stone, -0.34)
      starShape(context, 0, 0, hw * 0.84, hh * 0.84, 8, 0.9)
      context.fillStyle = t.stone
      starShape(context, 0, 0, hw * 0.72, hh * 0.72, 8, 0.9, Math.PI / 8)
      context.fillStyle = shade(palette.wall, -0.42)
      circle(context, 0, 0, thin * 0.5)
      flame(context, thin * 0.56, palette)
      return
    }
    if (kind === 'fireplace') {
      context.fillStyle = t.stone
      context.fillRect(-hw * 0.96, -hh * 0.86, hw * 1.92, hh * 1.72)
      context.fillStyle = t.deep
      context.fillRect(-hw * 0.46, -hh * 0.1, hw * 0.92, hh * 0.94)
      flame(context, thin * 0.52, palette)
      return
    }
    if (kind === 'camp') {
      // Кольцо камней вокруг кострища. Костёр узнаётся именно по обкладке:
      // одно светлое пятнышко пламени на газоне читается цветком.
      for (let index = 0; index < 7; index += 1) {
        const angle = (index / 7) * Math.PI * 2 + 0.4
        context.fillStyle = index % 2 ? t.stone : shade(t.stone, -0.24)
        circle(context, Math.cos(angle) * hw * 0.84, Math.sin(angle) * hh * 0.84, thin * 0.24)
      }
      context.fillStyle = shade(palette.wall, -0.4)
      circle(context, 0, 0, thin * 0.66)
      lines(context, t.dark, thin * 0.16, [
        [-hw * 0.56, -hh * 0.34, hw * 0.56, hh * 0.34],
        [-hw * 0.56, hh * 0.34, hw * 0.56, -hh * 0.34],
      ])
      flame(context, thin * 0.62, palette)
      return
    }
    context.fillStyle = t.stone
    circle(context, 0, 0, thin * 0.94)
    context.fillStyle = t.deep
    circle(context, 0, 0, thin * 0.66)
    flame(context, thin * 0.6, palette)
  }
}

/**
 * Поленница: торцы брёвен рядами. Дрова у очага и штабель во дворе.
 *
 * Под торцами лежит тёмный короб во весь габарит: без него редкие кружки на
 * траве читались рассыпанной крупой, а не сложенной кучей — масса штабеля и
 * есть то, по чему поленница узнаётся с общего плана.
 */
function logsPainter(kind: 'indoor' | 'outdoor' | 'fallen'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    if (kind === 'fallen') {
      // Валежник — то же бревно, но одно и лежащее: длинное тулово в коре и
      // светлый спил на торце. Спил и есть примета, по которой ствол не путается
      // с бортиком или скамьёй — у тех торцов нет.
      const thin = Math.min(hw, hh)
      context.fillStyle = t.shadow
      context.fillRect(-hw * 0.98, -hh * 0.7, hw * 1.96, hh * 1.4)
      context.fillStyle = t.bark
      context.fillRect(-hw * 0.96, -hh * 0.64, hw * 1.92, hh * 1.28)
      context.fillStyle = shade(palette.prop, -0.34)
      context.fillRect(-hw * 0.96, -hh * 0.64, hw * 1.92, hh * 0.5)
      lines(context, shade(palette.prop, -0.66), thin * 0.09, [
        [-hw * 0.9, -hh * 0.16, hw * 0.82, -hh * 0.1],
        [-hw * 0.84, hh * 0.3, hw * 0.9, hh * 0.24],
        // Обломанный сук: без него ствол — просто брус.
        [-hw * 0.2, -hh * 0.6, -hw * 0.42, -hh * 1.0],
      ])
      context.fillStyle = shade(palette.prop, 0.12)
      ellipseShape(context, hw * 0.88, 0, hw * 0.11, hh * 0.62)
      context.fillStyle = shade(palette.prop, 0.4)
      ellipseShape(context, hw * 0.88, 0, hw * 0.07, hh * 0.4)
      context.fillStyle = t.bark
      ellipseShape(context, hw * 0.88, 0, hw * 0.025, hh * 0.14)
      return
    }
    // Полено у очага крупнее и их меньше: на клетке 1×1 шесть торцов дают
    // кружки в три-четыре точки, которые сливаются в крапину.
    const columns = kind === 'outdoor' ? 4 : 2
    context.fillStyle = t.shadow
    context.fillRect(-hw * 0.94, -hh * 0.9, hw * 1.88, hh * 1.86)
    context.fillStyle = t.deep
    context.fillRect(-hw * 0.88, -hh * 0.84, hw * 1.76, hh * 1.68)
    const radius = Math.min((hw * 1.76) / (columns * 2), (hh * 1.68) / 4)
    const left = -radius * columns
    const top = -radius * 2
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const x = left + radius + column * radius * 2
        const y = top + radius + row * radius * 2
        context.fillStyle = (row + column) % 2 ? t.base : t.dark
        circle(context, x, y, radius * 0.94)
        context.fillStyle = shade(palette.prop, (row + column) % 2 ? 0.34 : 0.12)
        circle(context, x, y, radius * 0.5)
        context.fillStyle = t.deep
        circle(context, x, y, radius * 0.16)
      }
    }
  }
}

/** Кровати: одиночная и двухъярусная. Подушка показывает изголовье. */
function bedPainter(kind: 'single' | 'bunk'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    context.fillStyle = t.dark
    context.fillRect(-hw * 0.96, -hh * 0.94, hw * 1.92, hh * 1.88)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.88, -hh * 0.86, hw * 1.76, hh * 1.72)
    context.fillStyle = t.light
    context.fillRect(-hw * 0.82, -hh * 0.7, hw * 0.5, hh * 1.4)
    context.fillStyle = shade(palette.propAccent, 0.18)
    context.fillRect(-hw * 0.24, -hh * 0.7, hw * 1.0, hh * 1.4)
    if (kind === 'bunk') lines(context, t.deep, Math.min(hw, hh) * 0.1, [[-hw * 0.88, 0, hw * 0.88, 0]])
  }
}

/** Лестницы: вверх ступени сужаются, вниз — расширяются. */
function stairsPainter(kind: 'up' | 'down'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const steps = 4
    const step = (hh * 1.84) / steps
    for (let index = 0; index < steps; index += 1) {
      const share = kind === 'up' ? index / steps : (steps - 1 - index) / steps
      const width = hw * 2 * (1 - share * 0.44)
      context.fillStyle = index % 2 ? t.base : t.dark
      context.fillRect(-width / 2, -hh * 0.92 + index * step, width, Math.max(0.5, step * 0.82))
    }
  }
}

/**
 * Настенные декали: факел, фонарь, знамя, вывеска, храмовая хоругвь, паутина и
 * рудная жила. Плоско, без тени и объёма: всё это лежит на стене, а не стоит.
 */
function wallDecalPainter(kind: 'torch' | 'lantern' | 'banner' | 'sign' | 'temple' | 'cobweb' | 'ore'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'temple') {
      // Хоругвь — то же полотнище, что и знамя, но со светлой полосой и звездой
      // вместо круглой нашивки: по знаку храмовое полотно и отличается от
      // трактирного, силуэт у них один.
      context.fillStyle = shade(palette.propAccent, -0.24)
      polygon(context, [[-hw * 0.78, -hh], [hw * 0.78, -hh], [hw * 0.78, hh * 0.56], [0, hh], [-hw * 0.78, hh * 0.56]])
      context.fillStyle = t.glow
      context.fillRect(-hw * 0.24, -hh, hw * 0.48, hh * 1.62)
      context.fillStyle = shade(palette.propAccent, -0.5)
      starShape(context, 0, -hh * 0.24, thin * 0.62, thin * 0.62, 6, 0.42)
      return
    }
    if (kind === 'cobweb') {
      // Паутина затягивает угол, поэтому нити идут от одного угла габарита, а не
      // из центра: круглая сеть посреди клетки читалась бы мишенью.
      const pale = shade(palette.propAccent, 0.52)
      const originX = -hw * 0.92
      const originY = -hh * 0.92
      const rays = 5
      const radials: Array<[number, number, number, number]> = []
      for (let index = 0; index < rays; index += 1) {
        const angle = (index / (rays - 1)) * (Math.PI / 2)
        radials.push([originX, originY, originX + Math.cos(angle) * hw * 1.86, originY + Math.sin(angle) * hh * 1.86])
      }
      lines(context, pale, thin * 0.1, radials)
      const webs: Array<[number, number, number, number]> = []
      for (const reach of [0.42, 0.72, 1.0]) {
        for (let index = 0; index < rays - 1; index += 1) {
          const from = (index / (rays - 1)) * (Math.PI / 2)
          const to = ((index + 1) / (rays - 1)) * (Math.PI / 2)
          webs.push([
            originX + Math.cos(from) * hw * 1.86 * reach, originY + Math.sin(from) * hh * 1.86 * reach,
            originX + Math.cos(to) * hw * 1.86 * reach, originY + Math.sin(to) * hh * 1.86 * reach,
          ])
        }
      }
      lines(context, pale, thin * 0.08, webs)
      return
    }
    if (kind === 'ore') {
      // Жила: тёмный вывал породы и светлая прожилка металла поперёк него.
      // Металл берётся тоном замка — единственным «блестящим» в палитре.
      context.fillStyle = shade(t.stone, -0.44)
      lobedShape(context, 0, 0, hw * 0.9, hh * 0.94, 5, 0.28)
      context.fillStyle = shade(t.stone, -0.2)
      lobedShape(context, -hw * 0.08, -hh * 0.06, hw * 0.6, hh * 0.62, 4, 0.3, 1.2)
      lines(context, palette.lock, thin * 0.15, [
        [-hw * 0.72, hh * 0.5, -hw * 0.16, -hh * 0.06],
        [-hw * 0.16, -hh * 0.06, hw * 0.3, hh * 0.2],
        [hw * 0.3, hh * 0.2, hw * 0.74, -hh * 0.52],
      ])
      context.fillStyle = shade(palette.lock, 0.32)
      circle(context, -hw * 0.16, -hh * 0.06, thin * 0.15)
      circle(context, hw * 0.34, hh * 0.22, thin * 0.12)
      return
    }
    if (kind === 'banner') {
      context.fillStyle = t.accent
      polygon(context, [[-hw * 0.8, -hh], [hw * 0.8, -hh], [hw * 0.8, hh * 0.6], [0, hh], [-hw * 0.8, hh * 0.6]])
      context.fillStyle = shade(palette.propAccent, -0.32)
      circle(context, 0, -hh * 0.12, thin * 0.34)
      return
    }
    if (kind === 'sign') {
      context.fillStyle = t.base
      context.fillRect(-hw * 0.9, -hh * 0.7, hw * 1.8, hh * 1.4)
      lines(context, t.deep, thin * 0.13, [
        [-hw * 0.6, -hh * 0.2, hw * 0.6, -hh * 0.2],
        [-hw * 0.6, hh * 0.24, hw * 0.3, hh * 0.24],
      ])
      return
    }
    context.fillStyle = t.dark
    context.fillRect(-hw * 0.22, -hh * 0.1, hw * 0.44, hh * 1.04)
    if (kind === 'lantern') {
      context.fillStyle = t.accent
      polygon(context, [[-hw * 0.66, -hh * 0.16], [hw * 0.66, -hh * 0.16], [hw * 0.46, -hh], [-hw * 0.46, -hh]])
      context.fillStyle = t.glow
      circle(context, 0, -hh * 0.56, thin * 0.3)
      return
    }
    flame(context, thin * 0.86, palette)
  }
}

/** Наземные декали: ковёр, пятно, камень тропы, трава, цветы, мозаика, папоротник и люк. */
function groundDecalPainter(kind: 'rug' | 'stain' | 'path' | 'grass' | 'flowers' | 'mosaic' | 'fern' | 'trapdoor'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'mosaic') {
      // Мозаика — тот же настил, что и ковёр, но круглый и каменный: розетка из
      // колец. Прямоугольник повторял бы ковёр, а храмовый пол набирают кругом.
      context.fillStyle = shade(t.stone, 0.16)
      ellipseShape(context, 0, 0, hw * 0.96, hh * 0.96)
      context.fillStyle = shade(t.stone, -0.24)
      ellipseShape(context, 0, 0, hw * 0.88, hh * 0.88)
      context.fillStyle = t.cool
      starShape(context, 0, 0, hw * 0.82, hh * 0.82, 8, 0.62)
      context.fillStyle = shade(t.stone, 0.3)
      ellipseShape(context, 0, 0, hw * 0.46, hh * 0.46)
      context.fillStyle = t.accent
      starShape(context, 0, 0, hw * 0.42, hh * 0.42, 6, 0.52, Math.PI / 6)
      context.fillStyle = shade(palette.propAccent, -0.4)
      ellipseShape(context, 0, 0, hw * 0.16, hh * 0.16)
      // Расшивка: без швов заливка читается лужей, а не набором.
      const seams: Array<[number, number, number, number]> = []
      for (let index = 0; index < 8; index += 1) {
        const angle = (index / 8) * Math.PI * 2
        seams.push([Math.cos(angle) * hw * 0.2, Math.sin(angle) * hh * 0.2, Math.cos(angle) * hw * 0.92, Math.sin(angle) * hh * 0.92])
      }
      lines(context, shade(t.stone, -0.4), thin * 0.05, seams)
      return
    }
    if (kind === 'fern') {
      // Папоротник — веер вай из одного основания, а не розетка по кругу:
      // симметричная розетка уже занята хвойной кроной, и на опушке папоротник
      // от неё было не отличить. Вайя рисуется залитым пером с зубчатым краем —
      // волоски при клетке в 22 px не видны вовсе.
      const frond = (angle: number, length: number, width: number, color: string) => {
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        const at = (along: number, out: number): [number, number] => [
          hw * (cos * length * along - sin * out),
          hh * (0.78 + sin * length * along + cos * out),
        ]
        const steps = 6
        const points: Array<[number, number]> = []
        for (let index = 0; index <= steps; index += 1) {
          points.push(at(index / steps, width * (1 - index / steps) * (index % 2 ? 1 : 0.44)))
        }
        for (let index = steps; index >= 0; index -= 1) {
          points.push(at(index / steps, -width * (1 - index / steps) * (index % 2 ? 1 : 0.44)))
        }
        context.fillStyle = color
        polygon(context, points)
      }
      const deep = shade(palette.foliage, -0.3)
      const fan: Array<[number, number]> = [[-0.95, 1.1], [-0.72, 1.45], [-0.5, 1.66], [-0.28, 1.45], [-0.05, 1.1]]
      fan.forEach(([share, length], index) => {
        frond(Math.PI * share, length, 0.22, index % 2 ? deep : palette.foliage)
      })
      frond(-Math.PI * 0.62, 0.95, 0.15, palette.foliageLight)
      frond(-Math.PI * 0.38, 0.95, 0.15, palette.foliageLight)
      return
    }
    if (kind === 'rug') {
      context.fillStyle = t.accent
      context.fillRect(-hw, -hh, hw * 2, hh * 2)
      context.fillStyle = shade(palette.propAccent, -0.34)
      context.fillRect(-hw * 0.86, -hh * 0.78, hw * 1.72, hh * 1.56)
      context.fillStyle = shade(palette.propAccent, 0.22)
      context.fillRect(-hw * 0.56, -hh * 0.46, hw * 1.12, hh * 0.92)
      return
    }
    if (kind === 'trapdoor') {
      context.fillStyle = t.dark
      context.fillRect(-hw * 0.86, -hh * 0.86, hw * 1.72, hh * 1.72)
      lines(context, t.deep, thin * 0.1, [
        [-hw * 0.86, -hh * 0.2, hw * 0.86, -hh * 0.2],
        [-hw * 0.86, hh * 0.3, hw * 0.86, hh * 0.3],
      ])
      context.fillStyle = palette.lock
      circle(context, hw * 0.5, 0, thin * 0.14)
      return
    }
    if (kind === 'path') {
      context.fillStyle = shade(t.stone, -0.1)
      ellipseShape(context, -hw * 0.3, -hh * 0.2, hw * 0.56, hh * 0.5)
      context.fillStyle = shade(t.stone, 0.14)
      ellipseShape(context, hw * 0.34, hh * 0.26, hw * 0.5, hh * 0.44)
      return
    }
    if (kind === 'stain') {
      context.fillStyle = t.deep
      ellipseShape(context, 0, 0, hw * 0.88, hh * 0.74)
      ellipseShape(context, hw * 0.52, hh * 0.4, hw * 0.34, hh * 0.3)
      return
    }
    // Былинки берут тот же тон листвы: выведенный из зоны цвет ложился в тон
    // газона, и пучок травы на газоне было не разглядеть.
    lines(context, shade(palette.foliage, -0.12), thin * 0.15, [
      [-hw * 0.6, hh * 0.8, -hw * 0.3, -hh * 0.7],
      [0, hh * 0.8, hw * 0.1, -hh * 0.85],
      [hw * 0.6, hh * 0.8, hw * 0.4, -hh * 0.5],
    ])
    lines(context, palette.foliageLight, thin * 0.1, [
      [-hw * 0.3, hh * 0.8, -hw * 0.62, -hh * 0.4],
      [hw * 0.3, hh * 0.8, hw * 0.66, -hh * 0.3],
    ])
    if (kind !== 'flowers') return
    context.fillStyle = palette.propAccent
    circle(context, -hw * 0.3, -hh * 0.7, thin * 0.19)
    circle(context, hw * 0.1, -hh * 0.8, thin * 0.17)
    circle(context, hw * 0.4, -hh * 0.5, thin * 0.16)
  }
}

/** Посуда на столе: кружка, кувшин, бутылка, стакан для костей. */
function tablewarePainter(kind: 'mug' | 'jug' | 'bottle' | 'cup'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'bottle') {
      context.fillStyle = t.cool
      context.fillRect(-hw * 0.62, -hh * 0.12, hw * 1.24, hh * 1.1)
      context.fillRect(-hw * 0.24, -hh * 0.98, hw * 0.48, hh * 0.92)
      context.fillStyle = t.dark
      context.fillRect(-hw * 0.26, -hh * 0.98, hw * 0.52, hh * 0.22)
      return
    }
    context.fillStyle = kind === 'jug' ? t.light : t.base
    circle(context, 0, 0, thin * 0.84)
    context.fillStyle = kind === 'cup' ? t.deep : t.dark
    circle(context, 0, 0, thin * 0.52)
    if (kind === 'cup') return
    lines(context, t.dark, thin * 0.17, [[thin * 0.76, -thin * 0.2, thin * 1.08, thin * 0.2]])
  }
}

/** Плоская снедь: тарелка, миска, сыр, доска, хлеб и горстка монет. */
function platterPainter(kind: 'plate' | 'bowl' | 'cheese' | 'board' | 'bread' | 'coins'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'board') {
      context.fillStyle = t.base
      context.fillRect(-hw * 0.9, -hh * 0.8, hw * 1.8, hh * 1.6)
      context.fillStyle = t.light
      circle(context, hw * 0.22, 0, thin * 0.42)
      return
    }
    if (kind === 'bread') {
      context.fillStyle = shade(palette.propAccent, -0.18)
      ellipseShape(context, 0, 0, hw * 0.92, hh * 0.86)
      lines(context, shade(palette.propAccent, -0.46), thin * 0.16, [
        [-hw * 0.4, -hh * 0.3, -hw * 0.18, hh * 0.3],
        [hw * 0.12, -hh * 0.34, hw * 0.32, hh * 0.26],
      ])
      return
    }
    if (kind === 'coins') {
      context.fillStyle = palette.lock
      circle(context, -hw * 0.3, hh * 0.2, thin * 0.52)
      circle(context, hw * 0.28, hh * 0.12, thin * 0.46)
      context.fillStyle = shade(palette.lock, 0.3)
      circle(context, 0, -hh * 0.26, thin * 0.44)
      return
    }
    context.fillStyle = kind === 'cheese' ? shade(palette.propAccent, 0.16) : t.light
    circle(context, 0, 0, thin * 0.94)
    context.fillStyle = kind === 'bowl' ? shade(palette.propAccent, -0.3) : kind === 'cheese' ? shade(palette.propAccent, -0.24) : t.base
    if (kind === 'cheese') polygon(context, [[0, 0], [thin * 0.94, -thin * 0.34], [thin * 0.86, thin * 0.4]])
    else circle(context, 0, 0, thin * 0.6)
  }
}

/** Свеча, канделябр и подвешенное кольцо люстры, вид сверху. */
function candlePainter(kind: 'candle' | 'stand' | 'chandelier'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'chandelier') {
      context.strokeStyle = t.accent
      context.lineWidth = thin * 0.15
      context.beginPath()
      context.arc(0, 0, thin * 0.73, 0, Math.PI * 2)
      context.stroke()
      for (let index = 0; index < 6; index += 1) {
        const angle = index * Math.PI / 3
        const x = Math.cos(angle) * thin * 0.73
        const y = Math.sin(angle) * thin * 0.73
        context.beginPath()
        context.moveTo(0, 0)
        context.lineTo(x, y)
        context.stroke()
        context.fillStyle = t.light
        circle(context, x, y, thin * 0.2)
        context.fillStyle = t.glow
        circle(context, x, y, thin * 0.11)
      }
      context.fillStyle = t.dark
      circle(context, 0, 0, thin * 0.2)
      return
    }
    if (kind === 'stand') {
      context.fillStyle = t.dark
      circle(context, 0, hh * 0.42, thin * 0.6)
      context.fillStyle = t.light
      for (const share of [-0.5, 0, 0.5]) context.fillRect(hw * share - thin * 0.12, -hh * 0.8, thin * 0.24, hh * 0.9)
      context.fillStyle = t.glow
      for (const share of [-0.5, 0, 0.5]) circle(context, hw * share, -hh * 0.86, thin * 0.17)
      return
    }
    context.fillStyle = t.light
    context.fillRect(-hw * 0.38, -hh * 0.36, hw * 0.76, hh * 1.3)
    context.fillStyle = t.glow
    circle(context, 0, -hh * 0.6, thin * 0.5)
  }
}

/** Столбы: коновязь, фонарный столб, указатель и метла в углу. */
function postPainter(kind: 'hitching' | 'lamp' | 'sign' | 'broom'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'hitching') {
      // Коновязь — это перекладина на двух столбах. Один столб с поперечиной
      // давал знак «Т», который на газоне читался обломком доски.
      context.fillStyle = t.shadow
      context.fillRect(-hw * 0.94, -hh * 0.68, hw * 1.88, thin * 0.4)
      context.fillStyle = t.deep
      for (const side of [-0.74, 0.74]) {
        context.fillRect(hw * side - thin * 0.2, -hh * 0.9, thin * 0.4, hh * 1.84)
      }
      context.fillStyle = t.base
      context.fillRect(-hw * 0.94, -hh * 0.8, hw * 1.88, thin * 0.34)
      context.fillStyle = t.light
      for (const side of [-0.74, 0.74]) {
        context.fillRect(hw * side - thin * 0.13, -hh * 0.84, thin * 0.26, hh * 0.6)
      }
      return
    }
    context.fillStyle = t.dark
    context.fillRect(-thin * 0.15, -hh * 0.8, thin * 0.3, hh * 1.7)
    if (kind === 'lamp') {
      context.fillStyle = t.accent
      circle(context, 0, -hh * 0.76, thin * 0.44)
      context.fillStyle = t.glow
      circle(context, 0, -hh * 0.76, thin * 0.22)
      return
    }
    if (kind === 'sign') {
      context.fillStyle = t.base
      context.fillRect(-hw * 0.8, -hh * 0.88, hw * 1.6, hh * 0.62)
      lines(context, t.deep, thin * 0.11, [[-hw * 0.54, -hh * 0.58, hw * 0.5, -hh * 0.58]])
      return
    }
    context.fillStyle = t.accent
    polygon(context, [[-thin * 0.42, hh * 0.28], [thin * 0.42, hh * 0.28], [thin * 0.62, hh * 0.9], [-thin * 0.62, hh * 0.9]])
  }
}

/**
 * Телега: кузов с досками, четыре колеса по углам и дышло. Двух колёс мало —
 * сверху они читаются как случайные пятна под ящиком; четыре по углам и оглобля
 * впереди дают ту самую пару осей, по которой повозка узнаётся сразу.
 */
function cartPainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    const wheel = thin * 0.34
    // Контур обводит кузов, а не весь габарит: колёса торчат из-под него сами.
    context.fillStyle = t.shadow
    context.fillRect(-hw * 0.86, -hh * 0.78, hw * 1.72, hh * 1.56)
    // Дышло: только оно показывает, каким концом телега стоит.
    context.fillStyle = t.dark
    context.fillRect(-hw * 1.0, -thin * 0.09, hw * 0.34, thin * 0.18)
    for (const side of [-1, 1]) {
      for (const end of [-0.52, 0.52]) {
        context.fillStyle = t.deep
        circle(context, hw * end, hh * side * 0.82, wheel)
        context.fillStyle = shade(palette.prop, -0.12)
        circle(context, hw * end, hh * side * 0.82, wheel * 0.52)
      }
    }
    context.fillStyle = t.deep
    context.fillRect(-hw * 0.78, -hh * 0.68, hw * 1.6, hh * 1.36)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.72, -hh * 0.6, hw * 1.48, hh * 1.2)
    lines(context, t.deep, thin * 0.1, [
      [-hw * 0.28, -hh * 0.6, -hw * 0.28, hh * 0.6],
      [hw * 0.26, -hh * 0.6, hw * 0.26, hh * 0.6],
    ])
  }
}

/**
 * Колесо от телеги: обод, ступица и шесть спиц. Спиц именно шесть, а не крест:
 * крестом рисуется ворот колодца, и с четырьмя спицами колесо и колодец на
 * общем плане сливались в один значок.
 */
function wheelPainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const radius = Math.min(hw, hh) * 0.96
    propContour(context, palette, 0, 0, radius * 1.1, radius * 1.1)
    context.fillStyle = t.deep
    circle(context, 0, 0, radius)
    context.fillStyle = t.base
    circle(context, 0, 0, radius * 0.84)
    context.fillStyle = t.dark
    circle(context, 0, 0, radius * 0.66)
    const spokes: Array<[number, number, number, number]> = []
    for (let index = 0; index < 3; index += 1) {
      const angle = (index / 3) * Math.PI
      spokes.push([
        -Math.cos(angle) * radius * 0.8, -Math.sin(angle) * radius * 0.8,
        Math.cos(angle) * radius * 0.8, Math.sin(angle) * radius * 0.8,
      ])
    }
    lines(context, t.light, radius * 0.11, spokes)
    context.fillStyle = t.deep
    circle(context, 0, 0, radius * 0.22)
  }
}

/**
 * Стоячая вода: поилка во дворе и подземное озеро. Одна и та же вода в разной
 * оправе — у поилки короб из досок, у озера каменный окаём. Дно и блик берут
 * тон окна: он и есть вода в палитре доски.
 */
function waterPainter(kind: 'trough' | 'pool'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    if (kind === 'pool') {
      // Берег неровный: ровный овал посреди пещеры читается плитой, а не водой.
      context.fillStyle = t.shadow
      lobedShape(context, 0, 0, hw * 0.99, hh * 0.99, 5, 0.14)
      context.fillStyle = shade(t.stone, -0.3)
      lobedShape(context, 0, 0, hw * 0.94, hh * 0.94, 5, 0.14, 0.3)
      context.fillStyle = t.stone
      lobedShape(context, -hw * 0.02, hh * 0.02, hw * 0.86, hh * 0.86, 6, 0.16, 1.1)
      context.fillStyle = t.waterDeep
      lobedShape(context, 0, 0, hw * 0.74, hh * 0.74, 6, 0.18, 2.0)
      context.fillStyle = t.water
      lobedShape(context, -hw * 0.05, -hh * 0.04, hw * 0.6, hh * 0.6, 5, 0.2, 0.7)
      // Блики: без них вода — просто тёмное пятно, а тёмное пятно в пещере
      // читается провалом, и по нему пойдут пешком.
      context.fillStyle = shade(palette.window, 0.3)
      ellipseShape(context, -hw * 0.3, -hh * 0.3, hw * 0.2, hh * 0.09)
      ellipseShape(context, hw * 0.18, hh * 0.22, hw * 0.15, hh * 0.07)
      ellipseShape(context, hw * 0.02, -hh * 0.06, hw * 0.1, hh * 0.05)
      return
    }
    context.fillStyle = t.dark
    context.fillRect(-hw * 0.96, -hh * 0.8, hw * 1.92, hh * 1.6)
    context.fillStyle = t.cool
    context.fillRect(-hw * 0.82, -hh * 0.58, hw * 1.64, hh * 1.16)
    context.fillStyle = shade(palette.window, 0.25)
    ellipseShape(context, -hw * 0.3, 0, hw * 0.24, hh * 0.3)
  }
}

/**
 * Колодец: кладка, вода, два столба и ворот с ведром. Столбы и ведро добавлены
 * ради того же различения, что и спицы у колеса: круг с перекладиной сам по
 * себе — это и колесо, и жёрнов, а два столба поперёк сруба бывают только тут.
 */
function wellPainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    propContour(context, palette, 0, 0, thin * 1.06, thin * 1.06)
    context.fillStyle = shade(t.stone, -0.3)
    circle(context, 0, 0, thin * 0.96)
    context.fillStyle = t.stone
    circle(context, 0, 0, thin * 0.84)
    context.fillStyle = t.stoneLight
    starShape(context, 0, 0, thin * 0.84, thin * 0.84, 7, 0.86, 0.3)
    context.fillStyle = shade(t.stone, -0.42)
    circle(context, 0, 0, thin * 0.62)
    context.fillStyle = mixColors(palette.window, '#000000', 0.5)
    circle(context, 0, 0, thin * 0.54)
    context.fillStyle = shade(palette.window, 0.2)
    ellipseShape(context, -thin * 0.2, -thin * 0.18, thin * 0.16, thin * 0.12)
    // Столбы по краю сруба и перекладина ворота между ними.
    context.fillStyle = t.dark
    context.fillRect(-thin * 0.98, -thin * 0.2, thin * 0.3, thin * 0.4)
    context.fillRect(thin * 0.68, -thin * 0.2, thin * 0.3, thin * 0.4)
    context.fillStyle = t.base
    context.fillRect(-thin * 0.9, -thin * 0.1, thin * 1.8, thin * 0.2)
    context.fillStyle = t.deep
    context.fillRect(-thin * 0.18, -thin * 0.18, thin * 0.36, thin * 0.36)
  }
}

/** Лютня: грушевидный корпус и гриф. */
function lutePainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    context.fillStyle = t.base
    ellipseShape(context, 0, hh * 0.42, hw * 0.94, hh * 0.54)
    context.fillStyle = t.dark
    context.fillRect(-hw * 0.18, -hh * 0.96, hw * 0.36, hh * 1.36)
    context.fillStyle = t.deep
    circle(context, 0, hh * 0.36, thin * 0.28)
  }
}

// --- храм, склеп, пещера, дорога и поселение ------------------------------

/**
 * Колонна: барабан с каннелюрами. Цвет каменный, а не мебельный: колонна из
 * дерева трактира сливалась с бочками и на плане храма читалась пнём.
 */
function pillarPainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    propContour(context, palette, 0, 0, hw * 0.99, hh * 0.99)
    context.fillStyle = shade(t.stone, -0.4)
    ellipseShape(context, 0, 0, hw * 0.96, hh * 0.96)
    context.fillStyle = t.stone
    ellipseShape(context, 0, 0, hw * 0.86, hh * 0.86)
    // Каннелюры — светлые рёбра от края к сердцевине. Тёмными по тёмному ободу
    // их не видно вовсе, а без них барабан колонны — просто окатыш.
    const flutes: Array<[number, number, number, number]> = []
    for (let index = 0; index < 8; index += 1) {
      const angle = (index / 8) * Math.PI * 2 + 0.2
      flutes.push([
        Math.cos(angle) * hw * 0.3, Math.sin(angle) * hh * 0.3,
        Math.cos(angle) * hw * 0.84, Math.sin(angle) * hh * 0.84,
      ])
    }
    lines(context, t.stoneLight, thin * 0.12, flutes)
    context.fillStyle = t.stoneLight
    ellipseShape(context, 0, 0, hw * 0.4, hh * 0.4)
    context.fillStyle = shade(t.stone, -0.18)
    ellipseShape(context, 0, 0, hw * 0.22, hh * 0.22)
  }
}

/** Статуя: постамент, фигура, разведённые руки и голова. */
function statuePainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    // Постамент светлый: тёмным он превращался в глухой ящик, и на плане храма
    // изваяние было не отличить от сундука у стены.
    context.fillStyle = t.shadow
    context.fillRect(-hw * 0.9, -hh * 0.94, hw * 1.8, hh * 1.88)
    context.fillStyle = shade(t.stone, -0.24)
    context.fillRect(-hw * 0.84, -hh * 0.88, hw * 1.68, hh * 1.76)
    context.fillStyle = t.stone
    context.fillRect(-hw * 0.72, -hh * 0.76, hw * 1.44, hh * 1.52)
    // Изваяние: плечи шире бёдер, руки разведены — этим фигура и отличается от
    // глухого столба, который иначе получается из любого камня в клетке.
    context.fillStyle = shade(t.stone, -0.34)
    polygon(context, [[-hw * 0.46, hh * 0.62], [-hw * 0.3, -hh * 0.22], [hw * 0.3, -hh * 0.22], [hw * 0.46, hh * 0.62]])
    context.fillRect(-hw * 0.62, -hh * 0.3, hw * 1.24, thin * 0.26)
    context.fillStyle = shade(t.stone, -0.44)
    circle(context, 0, -hh * 0.5, thin * 0.28)
    context.fillStyle = t.stoneLight
    circle(context, -thin * 0.06, -hh * 0.52, thin * 0.17)
    lines(context, shade(t.stone, -0.5), thin * 0.08, [[0, -hh * 0.22, 0, hh * 0.6]])
  }
}

/** Алтарь: каменный стол с покровом, знаком и свечами по краям. */
function altarPainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    context.fillStyle = t.shadow
    context.fillRect(-hw * 0.96, -hh * 0.9, hw * 1.92, hh * 1.8)
    context.fillStyle = shade(t.stone, -0.3)
    polygon(context, [[-hw * 0.8, -hh * 0.84], [hw * 0.8, -hh * 0.84], [hw * 0.92, hh * 0.84], [-hw * 0.92, hh * 0.84]])
    context.fillStyle = t.stone
    polygon(context, [[-hw * 0.74, -hh * 0.76], [hw * 0.74, -hh * 0.76], [hw * 0.84, hh * 0.66], [-hw * 0.84, hh * 0.66]])
    // Покров и знак поверх него: голый камень 2×1 неотличим от саркофага.
    context.fillStyle = t.accent
    context.fillRect(-hw * 0.5, -hh * 0.66, hw * 1.0, hh * 1.4)
    context.fillStyle = shade(palette.propAccent, -0.38)
    starShape(context, 0, -hh * 0.02, thin * 0.5, thin * 0.5, 6, 0.44)
    context.fillStyle = t.glow
    for (const side of [-0.8, 0.8]) circle(context, hw * side, -hh * 0.1, thin * 0.16)
  }
}

/**
 * Пристенные святыни и ниши: ковчег, придорожная часовня и погребальная ниша.
 * Всё это ящик у стены со святыней внутри — меняется только оправа.
 */
function shrinePainter(kind: 'reliquary' | 'roadside' | 'niche'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'niche') {
      // Ниша — это провал в кладке: тёмный арочный проём в каменной рамке, с
      // костями в глубине. Светлого верха у неё нет, и по темноте она читается.
      context.fillStyle = t.shadow
      context.fillRect(-hw * 0.96, -hh * 0.96, hw * 1.92, hh * 1.92)
      context.fillStyle = shade(t.stone, -0.24)
      context.fillRect(-hw * 0.9, -hh * 0.9, hw * 1.8, hh * 1.8)
      context.fillStyle = t.stoneLight
      context.fillRect(-hw * 0.9, -hh * 0.9, hw * 1.8, hh * 0.22)
      context.fillStyle = shade(palette.wall, -0.55)
      ellipseShape(context, 0, -hh * 0.12, hw * 0.6, hh * 0.6)
      context.fillRect(-hw * 0.6, -hh * 0.12, hw * 1.2, hh * 0.86)
      const pale = shade(palette.propAccent, 0.5)
      context.fillStyle = pale
      ellipseShape(context, 0, hh * 0.24, hw * 0.26, hh * 0.22)
      context.fillStyle = shade(palette.wall, -0.62)
      circle(context, -hw * 0.1, hh * 0.2, thin * 0.07)
      circle(context, hw * 0.1, hh * 0.2, thin * 0.07)
      return
    }
    if (kind === 'roadside') {
      // Часовенка: каменное основание, деревянный киот и двускатная кровелька.
      // Кровелька — единственное, что отличает её от верстового камня.
      context.fillStyle = t.shadow
      context.fillRect(-hw * 0.72, hh * 0.36, hw * 1.44, hh * 0.6)
      context.fillStyle = t.stone
      context.fillRect(-hw * 0.66, hh * 0.32, hw * 1.32, hh * 0.5)
      context.fillStyle = t.deep
      context.fillRect(-hw * 0.46, -hh * 0.32, hw * 0.92, hh * 0.76)
      context.fillStyle = t.base
      context.fillRect(-hw * 0.38, -hh * 0.26, hw * 0.76, hh * 0.64)
      context.fillStyle = t.deep
      polygon(context, [[-hw * 0.68, -hh * 0.26], [0, -hh * 0.9], [hw * 0.68, -hh * 0.26]])
      context.fillStyle = t.dark
      polygon(context, [[-hw * 0.54, -hh * 0.3], [0, -hh * 0.76], [hw * 0.54, -hh * 0.3]])
      context.fillStyle = t.accent
      circle(context, 0, hh * 0.06, thin * 0.2)
      context.fillStyle = t.glow
      circle(context, 0, hh * 0.06, thin * 0.1)
      return
    }
    // Ковчег: каменный ларец с двускатной крышкой. Скаты — два трапециевидных
    // ската от конька к краям: плоские полосы поперёк давали не ларец, а полку.
    // Замка, как у сундука, нет — вместо него самоцвет на коньке.
    context.fillStyle = t.shadow
    context.fillRect(-hw * 0.88, -hh * 0.76, hw * 1.76, hh * 1.52)
    context.fillStyle = shade(t.stone, -0.44)
    context.fillRect(-hw * 0.82, -hh * 0.7, hw * 1.64, hh * 1.4)
    context.fillStyle = shade(t.stone, -0.14)
    polygon(context, [[-hw * 0.82, -hh * 0.7], [hw * 0.82, -hh * 0.7], [hw * 0.58, 0], [-hw * 0.58, 0]])
    context.fillStyle = t.stoneLight
    polygon(context, [[-hw * 0.58, 0], [hw * 0.58, 0], [hw * 0.82, hh * 0.7], [-hw * 0.82, hh * 0.7]])
    context.fillStyle = palette.lock
    context.fillRect(-hw * 0.6, -thin * 0.1, hw * 1.2, thin * 0.2)
    context.fillStyle = shade(t.stone, -0.5)
    for (const x of [-0.78, 0.78]) for (const y of [-0.66, 0.5]) {
      context.fillRect(hw * x - thin * 0.09, hh * y, thin * 0.18, thin * 0.18)
    }
    context.fillStyle = t.accent
    circle(context, 0, 0, thin * 0.23)
    context.fillStyle = t.glow
    circle(context, -thin * 0.05, -thin * 0.06, thin * 0.11)
  }
}

/**
 * Каменные плиты: надгробие, верстовой камень и саркофаг. Одна порода, три
 * огранки — этим семейство и держится вместе.
 */
function slabPainter(kind: 'grave' | 'milestone' | 'sarcophagus'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'milestone') {
      // Верстовой камень: приземистый столбик с побелённой верхушкой и парой
      // насечек. Креста нет — крест бывает только на могиле.
      propContour(context, palette, 0, hh * 0.08, hw * 0.56, hh * 0.86)
      context.fillStyle = shade(t.stone, -0.3)
      ellipseShape(context, 0, -hh * 0.26, hw * 0.5, hh * 0.44)
      context.fillRect(-hw * 0.5, -hh * 0.26, hw * 1.0, hh * 1.12)
      context.fillStyle = t.stone
      ellipseShape(context, 0, -hh * 0.3, hw * 0.42, hh * 0.36)
      context.fillRect(-hw * 0.42, -hh * 0.3, hw * 0.84, hh * 1.06)
      context.fillStyle = t.stoneLight
      ellipseShape(context, 0, -hh * 0.32, hw * 0.34, hh * 0.28)
      context.fillRect(-hw * 0.34, -hh * 0.32, hw * 0.68, hh * 0.4)
      lines(context, shade(t.stone, -0.5), thin * 0.09, [
        [-hw * 0.24, hh * 0.24, hw * 0.24, hh * 0.24],
        [-hw * 0.24, hh * 0.52, hw * 0.1, hh * 0.52],
      ])
      return
    }
    if (kind === 'sarcophagus') {
      // Саркофаг: короб с уступом и крышка поменьше поверх него. Уступ по краю
      // и есть то, чем каменный гроб отличается от алтаря того же габарита.
      context.fillStyle = t.shadow
      context.fillRect(-hw * 0.98, -hh * 0.94, hw * 1.96, hh * 1.88)
      context.fillStyle = shade(t.stone, -0.34)
      context.fillRect(-hw * 0.94, -hh * 0.9, hw * 1.88, hh * 1.8)
      context.fillStyle = shade(t.stone, -0.12)
      context.fillRect(-hw * 0.84, -hh * 0.74, hw * 1.68, hh * 1.48)
      context.fillStyle = t.stone
      context.fillRect(-hw * 0.8, -hh * 0.7, hw * 1.6, hh * 1.4)
      context.fillStyle = t.stoneLight
      context.fillRect(-hw * 0.8, -hh * 0.7, hw * 1.6, hh * 0.4)
      // Изваяние на крышке: голова у изголовья и меч вдоль тела.
      context.fillStyle = shade(t.stone, -0.42)
      circle(context, -hw * 0.58, 0, thin * 0.3)
      lines(context, shade(t.stone, -0.46), thin * 0.11, [
        [-hw * 0.36, 0, hw * 0.66, 0],
        [hw * 0.2, -hh * 0.36, hw * 0.2, hh * 0.36],
      ])
      return
    }
    // Надгробие: плита с закруглённым верхом и крестом.
    context.fillStyle = shade(t.stone, -0.2)
    ellipseShape(context, 0, -hh * 0.1, hw * 0.72, hh * 0.72)
    context.fillStyle = t.stone
    context.fillRect(-hw * 0.7, -hh * 0.1, hw * 1.4, hh * 1.0)
    lines(context, t.deep, thin * 0.1, [
      [0, -hh * 0.5, 0, hh * 0.6], [-hw * 0.36, -hh * 0.1, hw * 0.36, -hh * 0.1],
    ])
  }
}

/**
 * Поселение: торговый навес и плетень. Оба — каркас из жердей, только у навеса
 * поверх него полотнище, а у плетня оно ни к чему.
 */
function settlementPainter(kind: 'stall' | 'fence'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'fence') {
      // Изгородь: столбики поперёк и две жерди вдоль. Сплошная доска читалась бы
      // бортиком, а редкие столбы — тем, что через плетень видно.
      context.fillStyle = t.dark
      context.fillRect(-hw * 0.98, -hh * 0.36, hw * 1.96, thin * 0.24)
      context.fillRect(-hw * 0.98, hh * 0.14, hw * 1.96, thin * 0.24)
      context.fillStyle = t.deep
      for (const share of [-0.88, -0.3, 0.28, 0.86]) {
        context.fillRect(hw * share - thin * 0.14, -hh * 0.78, thin * 0.28, hh * 1.56)
      }
      context.fillStyle = t.base
      for (const share of [-0.88, -0.3, 0.28, 0.86]) {
        context.fillRect(hw * share - thin * 0.09, -hh * 0.74, thin * 0.18, hh * 1.2)
      }
      context.fillStyle = t.light
      context.fillRect(-hw * 0.98, -hh * 0.36, hw * 1.96, thin * 0.12)
      return
    }
    // Прилавок: полосатый навес во всю клетку и стойка с товаром под передним
    // краем. Полосы — самая заметная примета торга на общем плане.
    context.fillStyle = t.shadow
    context.fillRect(-hw * 0.96, -hh * 0.94, hw * 1.92, hh * 1.86)
    const stripes = 6
    for (let index = 0; index < stripes; index += 1) {
      const width = (hw * 1.84) / stripes
      context.fillStyle = index % 2 ? t.accent : shade(palette.propAccent, -0.54)
      context.fillRect(-hw * 0.92 + width * index, -hh * 0.9, width, hh * 1.32)
    }
    context.fillStyle = t.deep
    for (const share of [-0.9, 0.9]) {
      context.fillRect(hw * share - thin * 0.12, -hh * 0.9, thin * 0.24, hh * 1.8)
    }
    context.fillStyle = t.deep
    context.fillRect(-hw * 0.96, hh * 0.34, hw * 1.92, hh * 0.6)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.96, hh * 0.34, hw * 1.92, hh * 0.44)
    context.fillStyle = t.light
    for (const share of [-0.58, -0.16, 0.28, 0.68]) circle(context, hw * share, hh * 0.54, thin * 0.16)
  }
}

// --- рисунки старых значений feature без записи в реестре -----------------

/** Руна: восьмиконечный знак. */
function runePainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    context.fillStyle = shade(palette.propAccent, 0.3)
    polygon(context, [
      [0, -hh], [hw * 0.32, -hh * 0.28], [hw, 0], [hw * 0.32, hh * 0.28],
      [0, hh], [-hw * 0.32, hh * 0.28], [-hw, 0], [-hw * 0.32, -hh * 0.28],
    ])
    context.fillStyle = t.deep
    circle(context, 0, 0, Math.min(hw, hh) * 0.22)
  }
}

/** Кости: перекрестье двух и груда с черепом. */
function bonesPainter(kind: 'crossed' | 'pile'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    const pale = shade(palette.propAccent, 0.5)
    if (kind === 'pile') {
      // Груда: подсыпка, кости вразнобой и череп поверх. Ровное перекрестье уже
      // занято, а по черепу куча узнаётся даже когда от неё осталось три пятна.
      context.fillStyle = shade(palette.propAccent, -0.24)
      ellipseShape(context, 0, hh * 0.2, hw * 0.94, hh * 0.7)
      lines(context, pale, thin * 0.15, [
        [-hw * 0.82, hh * 0.56, hw * 0.76, -hh * 0.12],
        [-hw * 0.64, -hh * 0.16, hw * 0.86, hh * 0.44],
        [-hw * 0.5, hh * 0.7, hw * 0.5, hh * 0.72],
      ])
      context.fillStyle = pale
      for (const [x, y] of [[-0.82, 0.56], [0.76, -0.12], [-0.64, -0.16], [0.86, 0.44]]) {
        circle(context, hw * x, hh * y, thin * 0.15)
      }
      context.fillStyle = shade(palette.propAccent, 0.64)
      ellipseShape(context, -hw * 0.16, -hh * 0.42, hw * 0.4, hh * 0.36)
      context.fillStyle = t.deep
      circle(context, -hw * 0.3, -hh * 0.44, thin * 0.1)
      circle(context, -hw * 0.02, -hh * 0.44, thin * 0.1)
      return
    }
    lines(context, pale, thin * 0.14, [
      [-hw * 0.8, -hh * 0.7, hw * 0.8, hh * 0.7],
      [hw * 0.8, -hh * 0.7, -hw * 0.8, hh * 0.7],
    ])
    context.fillStyle = pale
    for (const [x, y] of [[-0.8, -0.7], [0.8, 0.7], [0.8, -0.7], [-0.8, 0.7]]) {
      circle(context, hw * x, hh * y, thin * 0.18)
    }
  }
}

/** Механизм: панель со светящимся экраном. */
function consolePainter(): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    context.fillStyle = t.base
    context.fillRect(-hw * 0.96, -hh * 0.62, hw * 1.92, hh * 1.24)
    context.fillStyle = t.cool
    context.fillRect(-hw * 0.74, -hh * 0.42, hw * 1.48, hh * 0.7)
    context.fillStyle = t.glow
    for (const share of [-0.5, 0, 0.5]) circle(context, hw * share, hh * 0.44, Math.min(hw, hh) * 0.1)
  }
}

/** Грибы: одиночный в крапинах и подземная семейка. */
function mushroomPainter(kind: 'single' | 'cluster'): PropPainter {
  return (context, { hw, hh }, palette) => {
    const t = tones(palette)
    const thin = Math.min(hw, hh)
    if (kind === 'cluster') {
      // Семейка: три шляпки разного роста. Цвет холодный — подземный гриб светит
      // сам, и по этому свету он и отличается от боровика на опушке.
      for (const [cx, cy, size] of [[-0.42, 0.24, 0.52], [0.4, 0.36, 0.44], [0.06, -0.3, 0.6]]) {
        context.fillStyle = shade(palette.window, -0.5)
        context.fillRect(hw * cx - thin * 0.09, hh * cy, thin * 0.18, hh * 0.5)
        context.fillStyle = t.waterDeep
        ellipseShape(context, hw * cx, hh * cy, hw * size * 0.62, hh * size * 0.5)
        context.fillStyle = t.water
        ellipseShape(context, hw * cx, hh * cy - hh * size * 0.08, hw * size * 0.5, hh * size * 0.38)
        context.fillStyle = shade(palette.window, 0.34)
        circle(context, hw * cx - hw * size * 0.14, hh * cy - hh * size * 0.14, thin * size * 0.2)
      }
      return
    }
    context.fillStyle = t.light
    context.fillRect(-hw * 0.22, -hh * 0.1, hw * 0.44, hh * 0.94)
    context.fillStyle = t.accent
    ellipseShape(context, 0, -hh * 0.24, hw * 0.86, hh * 0.6)
    context.fillStyle = shade(palette.propAccent, 0.45)
    circle(context, -hw * 0.32, -hh * 0.32, thin * 0.12)
    circle(context, hw * 0.2, -hh * 0.44, thin * 0.11)
    circle(context, hw * 0.48, -hh * 0.16, thin * 0.1)
  }
}

// --- реестр рисунков -----------------------------------------------------

/**
 * Идентификатор реестра → рисунок. Ключи повторяют `server/asset-registry.mjs`
 * (реестр — источник истины, здесь он только читается) плюс старые значения
 * `feature`, которым записи в реестре нет.
 */
const PROP_LIBRARY: Record<string, PropDrawing> = {
  // --- мебель общего зала -------------------------------------------------
  table_round: { paint: tablePainter('round'), simple: 'round' },
  table_long: { paint: tablePainter('long'), simple: 'block' },
  table_royal: { paint: tablePainter('long'), simple: 'block' },
  royal_throne: { paint: seatPainter('chair'), simple: 'block' },
  table_small: { paint: tablePainter('small'), simple: 'block' },
  bench: { paint: seatPainter('bench'), simple: 'block' },
  chair: { paint: seatPainter('chair'), simple: 'block' },
  stool: { paint: seatPainter('stool'), simple: 'round' },
  bar_counter: { paint: counterPainter('counter'), simple: 'block' },
  bar_shelf: { paint: counterPainter('bottles'), simple: 'block' },
  fireplace: { paint: firePainter('fireplace'), simple: 'block' },
  hearth_fire: { paint: firePainter('hearth'), simple: 'round' },
  cauldron: { paint: basinPainter('cauldron'), simple: 'round' },
  firewood_stack: { paint: logsPainter('indoor'), simple: 'block' },

  // --- хранение и утварь --------------------------------------------------
  barrel: { paint: caskPainter('barrel'), simple: 'round' },
  barrel_stack: { paint: caskPainter('stack'), simple: 'round' },
  keg: { paint: caskPainter('keg'), simple: 'round' },
  crate: { paint: cratePainter('single'), simple: 'block' },
  crate_stack: { paint: cratePainter('stack'), simple: 'block' },
  sack: { paint: heapPainter('sack'), simple: 'round' },
  basket: { paint: basinPainter('basket'), simple: 'round' },
  bucket: { paint: basinPainter('bucket'), simple: 'round' },
  chest: { paint: cratePainter('chest'), simple: 'block' },
  cupboard: { paint: cabinetPainter('cupboard'), simple: 'block' },
  wardrobe: { paint: cabinetPainter('wardrobe'), simple: 'block' },
  bookshelf: { paint: cabinetPainter('books'), simple: 'block' },
  shelf_wall: { paint: counterPainter('shelf'), simple: 'block' },
  broom: { paint: postPainter('broom'), simple: 'block' },

  // --- мелочь на столах: футпринт пуст, размер задаётся здесь --------------
  mug: { paint: tablewarePainter('mug'), simple: 'round', visual: { w: 0.44, h: 0.44 } },
  plate: { paint: platterPainter('plate'), simple: 'round', visual: { w: 0.52, h: 0.52 } },
  bowl_stew: { paint: platterPainter('bowl'), simple: 'round', visual: { w: 0.48, h: 0.48 } },
  bottle: { paint: tablewarePainter('bottle'), simple: 'round', visual: { w: 0.3, h: 0.56 } },
  jug: { paint: tablewarePainter('jug'), simple: 'round', visual: { w: 0.42, h: 0.5 } },
  bread_loaf: { paint: platterPainter('bread'), simple: 'round', visual: { w: 0.52, h: 0.36 } },
  cheese_wheel: { paint: platterPainter('cheese'), simple: 'round', visual: { w: 0.46, h: 0.46 } },
  candle: { paint: candlePainter('candle'), simple: 'round', visual: { w: 0.24, h: 0.52 } },
  dice_cup: { paint: tablewarePainter('cup'), simple: 'round', visual: { w: 0.36, h: 0.42 } },
  coin_pile: { paint: platterPainter('coins'), simple: 'round', visual: { w: 0.46, h: 0.38 } },
  lute: { paint: lutePainter(), simple: 'round', visual: { w: 0.42, h: 0.92 } },
  cutting_board: { paint: platterPainter('board'), simple: 'block', visual: { w: 0.7, h: 0.46 } },
  pot: { paint: basinPainter('pot'), simple: 'round', visual: { w: 0.46, h: 0.46 } },

  // --- спальные помещения -------------------------------------------------
  bed: { paint: bedPainter('single'), simple: 'block' },
  bunk_bed: { paint: bedPainter('bunk'), simple: 'block' },
  night_table: { paint: cabinetPainter('night'), simple: 'block' },
  washbasin: { paint: basinPainter('washbasin'), simple: 'round' },

  // --- освещение и убранство ----------------------------------------------
  torch_wall: { paint: wallDecalPainter('torch'), simple: 'round', visual: { w: 0.5, h: 0.72 }, flat: true },
  lantern_wall: { paint: wallDecalPainter('lantern'), simple: 'round', visual: { w: 0.5, h: 0.72 }, flat: true },
  candelabra: { paint: candlePainter('stand'), simple: 'round' },
  chandelier: { paint: candlePainter('chandelier'), simple: 'round', visual: { w: 1.4, h: 1.4 } },
  banner: { paint: wallDecalPainter('banner'), simple: 'block', visual: { w: 0.7, h: 1.3 }, flat: true },
  sign_board: { paint: wallDecalPainter('sign'), simple: 'block', visual: { w: 1.1, h: 0.8 }, flat: true },
  rug: { paint: groundDecalPainter('rug'), simple: 'block', visual: { w: 3, h: 2 }, flat: true },
  floor_stain: { paint: groundDecalPainter('stain'), simple: 'round', visual: { w: 1.15, h: 1.15 }, flat: true },

  // --- переходы -----------------------------------------------------------
  stairs_up: { paint: stairsPainter('up'), simple: 'block' },
  stairs_down: { paint: stairsPainter('down'), simple: 'block' },
  trapdoor: { paint: groundDecalPainter('trapdoor'), simple: 'block', visual: { w: 1, h: 1 }, flat: true },

  // --- внешняя территория -------------------------------------------------
  tree_oak: { paint: treePainter('oak'), simple: 'round', tint: 'foliage' },
  tree_pine: { paint: treePainter('pine'), simple: 'round', tint: 'foliage' },
  tree_birch: { paint: treePainter('birch'), simple: 'round', tint: 'foliage' },
  tree_dead: { paint: treePainter('dead'), simple: 'round' },
  tree_stump: { paint: treePainter('stump'), simple: 'round' },
  bush: { paint: shrubPainter('bush'), simple: 'round', tint: 'foliage' },
  shrub: { paint: shrubPainter('shrub'), simple: 'round', tint: 'foliage' },
  grass_tuft: { paint: groundDecalPainter('grass'), simple: 'round', visual: { w: 0.8, h: 0.7 }, flat: true, tint: 'foliage' },
  flowers: { paint: groundDecalPainter('flowers'), simple: 'round', visual: { w: 0.8, h: 0.7 }, flat: true, tint: 'foliage' },
  rock_small: { paint: rockPainter('small'), simple: 'round', tint: 'stone' },
  boulder: { paint: rockPainter('boulder'), simple: 'round', tint: 'stone' },
  woodpile: { paint: logsPainter('outdoor'), simple: 'block' },
  cart: { paint: cartPainter(), simple: 'block' },
  wagon_wheel: { paint: wheelPainter(), simple: 'round' },
  hitching_post: { paint: postPainter('hitching'), simple: 'block' },
  water_trough: { paint: waterPainter('trough'), simple: 'block' },
  well: { paint: wellPainter(), simple: 'round', tint: 'stone' },
  lamp_post: { paint: postPainter('lamp'), simple: 'round' },
  signpost: { paint: postPainter('sign'), simple: 'block' },
  haystack: { paint: heapPainter('hay'), simple: 'round' },
  path_stone: { paint: groundDecalPainter('path'), simple: 'round', visual: { w: 0.9, h: 0.9 }, flat: true, tint: 'stone' },
  campfire: { paint: firePainter('camp'), simple: 'round' },

  // --- храм ----------------------------------------------------------------
  pillar: { paint: pillarPainter(), simple: 'round', tint: 'stone' },
  altar: { paint: altarPainter(), simple: 'block', tint: 'stone' },
  statue: { paint: statuePainter(), simple: 'block', tint: 'stone' },
  brazier: { paint: firePainter('brazier'), simple: 'round' },
  offering_bowl: { paint: basinPainter('offering'), simple: 'round', visual: { w: 0.68, h: 0.68 }, tint: 'stone' },
  prayer_bench: { paint: seatPainter('prayer'), simple: 'block' },
  temple_banner: { paint: wallDecalPainter('temple'), simple: 'block', visual: { w: 0.7, h: 1.3 }, flat: true },
  reliquary: { paint: shrinePainter('reliquary'), simple: 'block', tint: 'stone' },
  mosaic: { paint: groundDecalPainter('mosaic'), simple: 'round', visual: { w: 2, h: 2 }, flat: true, tint: 'stone' },

  // --- склеп ---------------------------------------------------------------
  sarcophagus: { paint: slabPainter('sarcophagus'), simple: 'block', tint: 'stone' },
  grave: { paint: slabPainter('grave'), simple: 'block', tint: 'stone' },
  bone_pile: { paint: bonesPainter('pile'), simple: 'round', visual: { w: 0.9, h: 0.76 } },
  urn: { paint: basinPainter('urn'), simple: 'round', tint: 'stone' },
  crypt_niche: { paint: shrinePainter('niche'), simple: 'block', tint: 'stone' },
  cobweb: { paint: wallDecalPainter('cobweb'), simple: 'round', visual: { w: 0.95, h: 0.95 }, flat: true },

  // --- пещера --------------------------------------------------------------
  stalagmite: { paint: rockPainter('stalagmite'), simple: 'round', tint: 'stone' },
  cave_pool: { paint: waterPainter('pool'), simple: 'round', tint: 'water' },
  mushroom_cluster: { paint: mushroomPainter('cluster'), simple: 'round', visual: { w: 0.9, h: 0.76 } },
  ore_vein: { paint: wallDecalPainter('ore'), simple: 'round', visual: { w: 0.85, h: 0.9 }, flat: true, tint: 'stone' },
  rubble_heap: { paint: rockPainter('rubble'), simple: 'round', tint: 'stone' },

  // --- лес, дорога, поселение ----------------------------------------------
  tree_spruce: { paint: treePainter('spruce'), simple: 'round', tint: 'foliage' },
  fallen_log: { paint: logsPainter('fallen'), simple: 'block' },
  fern: { paint: groundDecalPainter('fern'), simple: 'round', visual: { w: 0.9, h: 0.85 }, flat: true, tint: 'foliage' },
  milestone: { paint: slabPainter('milestone'), simple: 'round', tint: 'stone' },
  roadside_shrine: { paint: shrinePainter('roadside'), simple: 'block' },
  market_stall: { paint: settlementPainter('stall'), simple: 'block' },
  village_fence: { paint: settlementPainter('fence'), simple: 'block' },

  // --- старые значения feature, которым записи в реестре нет ---------------
  rune: { paint: runePainter(), simple: 'round', flat: true },
  bones: { paint: bonesPainter('crossed'), simple: 'round' },
  console: { paint: consolePainter(), simple: 'block' },
  mushroom: { paint: mushroomPainter('single'), simple: 'round' },
}

/**
 * Старое значение `cell.feature` → идентификатор реестра. Сохранённые кампании
 * несут именно эти значения (`server/tactical-map.mjs` переносит `feature` в
 * `assetId` как есть), поэтому таблица обязана оставаться полной: потерянная
 * строка означает, что предмет на уже сыгранной карте превратится в кружок.
 */
export const LEGACY_PROP_ASSETS: Record<string, string> = {
  table: 'table_round',
  chair: 'chair',
  bed: 'bed',
  bookshelf: 'bookshelf',
  fireplace: 'fireplace',
  barrel: 'barrel',
  crate: 'crate',
  chest: 'chest',
  tree: 'tree_oak',
  bush: 'bush',
  rock: 'boulder',
  mushroom: 'mushroom',
  bones: 'bones',
  grave: 'grave',
  pillar: 'pillar',
  statue: 'statue',
  campfire: 'campfire',
  wagon: 'cart',
  well: 'well',
  console: 'console',
  altar: 'altar',
  torch: 'torch_wall',
  rune: 'rune',
  stairs: 'stairs_up',
}

/**
 * Запасной рисунок. Неизвестный предмет обязан быть виден: молча потерять
 * объект карты хуже, чем нарисовать его кружком. Ни один идентификатор реестра
 * сюда попадать не должен — сторож в `test/prop-library.test.mjs`.
 */
export const DEFAULT_PROP_DRAWING: PropDrawing = {
  simple: 'round',
  paint: (context, { hw, hh }, palette) => {
    const t = tones(palette)
    context.fillStyle = t.base
    ellipseShape(context, 0, 0, hw * 0.7, hh * 0.7)
    context.fillStyle = t.light
    circle(context, -hw * 0.2, -hh * 0.2, Math.min(hw, hh) * 0.22)
  },
}

/** Визуальный размер по умолчанию для записи с пустым футпринтом. */
const DEFAULT_PROP_VISUAL = { w: 0.62, h: 0.62 }

/** Старый идентификатор приводится к нынешнему; нынешний остаётся собой. */
export function resolvePropAssetId(assetId: string): string {
  const id = String(assetId ?? '')
  return LEGACY_PROP_ASSETS[id] ?? id
}

/**
 * Общий каталог выбора для 2D и 3D. Style-варианты помечены источником,
 * чтобы 2D мог выбрать их собственный atlas, а базовые модели оставить на
 * старом PNG каталога окружения. 3D передаёт только виды своей сцены (грузит
 * лишь их GLB), 2D — весь пакет: атлас один, а каталог не зависит от того,
 * какие предметы уже раскрыты.
 */
export function withStyleProps(catalog: PropModelCatalog, pack: GraphicsStylePack | null | undefined, props: readonly TacticalProp[]): PropModelCatalog {
  return withStyleAssets(catalog, pack, props.map((prop) => resolvePropAssetId(prop.assetId)))
}

export function withStyleAssets(catalog: PropModelCatalog, pack: GraphicsStylePack | null | undefined, assetIds: Iterable<string>): PropModelCatalog {
  if (!pack) return catalog
  const styled: PropModelCatalog['models'] = []
  const requested = new Set(assetIds)
  // Оба вида высоких дверных шкафов могут использовать один и тот же корпус.
  // Пакет нужен и тогда, когда на раскрытой части карты есть только cupboard.
  if (requested.has('cupboard') && !pack.props.cupboard) requested.add('wardrobe')
  for (const assetId of requested) {
    for (const entry of pack.props[assetId] ?? []) {
      styled.push({
        key: entry.key, label: entry.key, category: `style-${pack.style}`, url: entry.url, assetIds: [assetId], yaw: entry.yaw,
        source: 'style',
        ...(entry.preview ? { preview: entry.preview } : {}),
        ...(entry.maxHeight !== undefined ? { maxHeight: entry.maxHeight } : {}),
        ...(entry.size ? { size: entry.size } : {}),
      })
    }
  }
  if (!styled.length) return catalog
  const replaced = new Set(styled.flatMap((entry) => entry.assetIds))
  const kept = catalog.models.map((entry) => entry.assetIds.some((id) => replaced.has(id))
    ? { ...entry, assetIds: entry.assetIds.filter((id) => !replaced.has(id)) }
    : entry)
  return { ...catalog, models: [...kept, ...styled] }
}

export function propDrawingFor(assetId: string): PropDrawing {
  const id = resolvePropAssetId(assetId)
  // Предмет набора детализации без своего вектора рисуется прежним двойником.
  const alias = detailPropAlias(id)
  return PROP_LIBRARY[id] ?? (alias ? PROP_LIBRARY[alias] : undefined) ?? DEFAULT_PROP_DRAWING
}

/** Есть ли у идентификатора собственный рисунок, а не запасной кружок. */
export function hasPropDrawing(assetId: string): boolean {
  return propDrawingFor(assetId) !== DEFAULT_PROP_DRAWING
}

// --- размещение и уровни детализации -------------------------------------

/**
 * Габарит предмета в клетках, в системе координат карты. Занимаемые клетки
 * задают размер рисунка: стол 2×2 обязан занять свои четыре клетки, а не
 * кружок в одной. У записи с пустым футпринтом размер берётся из библиотеки.
 */
function propSpanInCells(prop: TacticalProp, drawing: PropDrawing) {
  if (!prop.footprint.length) {
    const visual = drawing.visual ?? DEFAULT_PROP_VISUAL
    return { centerX: prop.x, centerY: prop.y, w: visual.w, h: visual.h, fromFootprint: false }
  }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const cell of prop.footprint) {
    if (cell.x < minX) minX = cell.x
    if (cell.x > maxX) maxX = cell.x
    if (cell.y < minY) minY = cell.y
    if (cell.y > maxY) maxY = cell.y
  }
  // Стул и табурет придвинуты к столу внутри своей клетки: сервер пишет точку
  // рисунка в x/y (`arrangeSeats`). Модель стола не доходит до границы клеток,
  // и стул по центру клетки стоял в половине клетки от него. Сохранённые
  // карты держат x/y в центре клетки — для них ничего не меняется.
  const single = minX === maxX && minY === maxY
  const nudged = single && SEAT_NUDGE_ASSETS.has(prop.assetId)
    && prop.x > minX && prop.x < minX + 1 && prop.y > minY && prop.y < minY + 1
  return {
    centerX: nudged ? prop.x : (minX + maxX + 1) / 2,
    centerY: nudged ? prop.y : (minY + maxY + 1) / 2,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
    fromFootprint: true,
  }
}

/** Сиденья, чья точка рисунка может сдвигаться внутри клетки к столу. */
const SEAT_NUDGE_ASSETS: ReadonlySet<string> = new Set(['chair', 'stool'])
const LANDMARK_ASSETS: ReadonlySet<string> = new Set(['altar', 'sarcophagus', 'reliquary', 'broken_obelisk'])

/** Крупный предмет лучше читается, пока его рисунок остаётся в занятых клетках. */
function propPaintFill(prop: TacticalProp, layout: ReturnType<typeof propVisualLayout>) {
  if (!prop.mount && prop.rotation % 90 === 0 && prop.footprint.length === layout.width * layout.depth
    && LANDMARK_ASSETS.has(resolvePropAssetId(prop.assetId))) return .96 / Math.max(1, layout.scale)
  return PROP_FOOTPRINT_FILL
}

/** Центр и радиус охвата рисунка в клетках — для отбора предметов по тайлам. */
function propReach(prop: TacticalProp) {
  // Охват считается от той же точки, где рисунок окажется: настенный факел
  // и знамя сдвинуты к стене на 0.4 клетки. Без сдвига предмет у границы
  // тайла не попадал в соседний тайл, и половина рисунка обрезалась швом.
  const layout = propVisualLayout(prop)
  return {
    x: layout.x,
    y: layout.y,
    // Половина диагонали: она накрывает габарит при любом угле поворота.
    radius: (Math.hypot(layout.width, layout.depth) / 2) * propPaintFill(prop, layout) * layout.scale,
  }
}

/**
 * Общая раскладка предмета для 2D и 3D, в клетках. Размер локальный:
 * поворот применяется рендером ровно один раз. Механический футпринт не меняется.
 */
export function propVisualLayout(prop: TacticalProp, drawing = propDrawingFor(prop.assetId)) {
  const span = propSpanInCells(prop, drawing)
  const scale = prop.scale > 0 ? prop.scale : 1
  // Занимаемые клетки уже развёрнуты поворотом (стойка 4×1 на 90° занимает
  // 1×4), а рисунок разворачивает сам контекст. Габарит возвращается в
  // локальную систему предмета, иначе стойка окажется поперёк себя.
  const quarter = Math.round((((prop.rotation % 360) + 360) % 360) / 90) % 4
  const swap = span.fromFootprint && quarter % 2 === 1
  const side = prop.mount?.kind === 'wall' ? prop.mount.side : null
  return {
    x: span.centerX + (side === 'w' ? -.4 : side === 'e' ? .4 : 0),
    y: span.centerY + (side === 'n' ? -.4 : side === 's' ? .4 : 0),
    width: swap ? span.h : span.w,
    depth: swap ? span.w : span.h,
    scale,
    rotation: prop.rotation,
    fromFootprint: span.fromFootprint,
  }
}

/** Пиксельный габарит 2D-рисунка из общей раскладки. */
function propPlacement(prop: TacticalProp, drawing: PropDrawing, cellSize: number) {
  const layout = propVisualLayout(prop, drawing)
  const fill = propPaintFill(prop, layout)
  const half = (cells: number) => Math.max(1, (cells * cellSize * fill * layout.scale) / 2)
  return { x: layout.x, y: layout.y, box: { hw: half(layout.width), hh: half(layout.depth) } }
}

/**
 * Доля вида модели сверху на 2D-доске для предметов, чей кадр атласа шире
 * самого предмета (`docs/story-map-survey.md`, четвёртый круг). Вид снят
 * наискось, и шляпки гигантских грибов ложились овалами длиннее дверного
 * проёма, а плоская крыша прилавка — розовым покрывалом на две клетки, хотя
 * в 3D и гриб, и навес меньше своего следа. След, клик и проходимость не
 * меняются — это только рисунок.
 */
export const TOP_DOWN_FRAME_SHARE: Readonly<Record<string, number>> = Object.freeze({
  giant_fungus: .66,
  market_stall: .74,
})

/** Габарит top-down frame после того же height/footprint fit, что и 3D GLB. */
function propModelPlacementBox(prop: TacticalProp, drawing: PropDrawing, entry: PropModelCatalog['models'][number] | null, cellSize: number) {
  const fallback = propPlacement(prop, drawing, cellSize).box
  if (!entry?.size) return fallback
  const layout = propVisualLayout(prop, drawing)
  const assetId = resolvePropAssetId(prop.assetId)
  const footprintFit = propModelFit(assetId, entry, layout.width, layout.depth, propPaintFill(prop, layout))
  if (footprintFit === null) return fallback
  const fit = propModelFloorFit(assetId, footprintFit, entry.size, layout.scale, layout.width, layout.depth)
  const share = TOP_DOWN_FRAME_SHARE[prop.assetId] ?? TOP_DOWN_FRAME_SHARE[assetId] ?? 1
  return {
    hw: Math.max(1, entry.size[0] * fit * layout.scale * share * cellSize / 2),
    hh: Math.max(1, entry.size[2] * fit * layout.scale * share * cellSize / 2),
  }
}

export type PropDetailLevel = 'full' | 'simple' | 'mark'

/**
 * Уровень детализации по размеру клетки. Пороги — выше, с обоснованием.
 * Уровня «не рисовать» нет: при любом отдалении предмет остаётся хотя бы
 * меткой, иначе с общего плана пропадает половина обстановки.
 */
export function propDetailLevel(cellSize: number): PropDetailLevel {
  if (cellSize < PROP_MIN_CELL_PIXELS) return 'mark'
  return cellSize < PROP_FULL_DETAIL_CELL_PIXELS ? 'simple' : 'full'
}

/**
 * Нижний уровень: пятно по габариту предмета. Минимум два пикселя — одна точка
 * теряется на фоне текстуры пола.
 */
function drawMark(context: BoardContext2D, box: PropBox, palette: BoardPalette, drawing: PropDrawing) {
  const tint = silhouetteColor(palette, drawing)
  context.fillStyle = drawing.flat ? shade(tint, 0.24) : tint
  const hw = Math.max(1, box.hw * 0.8)
  const hh = Math.max(1, box.hh * 0.8)
  if (drawing.simple === 'block') context.fillRect(-hw, -hh, hw * 2, hh * 2)
  else ellipseShape(context, 0, 0, hw, hh)
}

/** Средний уровень: одна заливка характерной формы, без единой детали. */
function drawSilhouette(context: BoardContext2D, box: PropBox, palette: BoardPalette, drawing: PropDrawing) {
  const tint = silhouetteColor(palette, drawing)
  context.fillStyle = drawing.flat ? shade(tint, 0.18) : tint
  if (drawing.simple === 'block') {
    context.fillRect(-box.hw * 0.86, -box.hh * 0.86, box.hw * 1.72, box.hh * 1.72)
    return
  }
  ellipseShape(context, 0, 0, box.hw * 0.86, box.hh * 0.86)
}

/**
 * Как штамп ложится в габарит: размер рисунка в единицах габарита и нужен ли
 * поворот на четверть. Рисунок, вытянутый поперёк габарита (ковёр нарисован
 * стоя, а лежит поперёк комнаты), разворачивается: иначе он вписывался узкой
 * полосой и занимал треть своего места. Общая для 2D-штампа и плоской
 * наклейки 3D-доски, чтобы ковёр лежал одинаково в обоих видах.
 */
export function stampFit(box: PropBox, frame: { w: number; h: number }) {
  const boxLandscape = box.hw > box.hh * 1.15
  const boxPortrait = box.hh > box.hw * 1.15
  const turn = (boxLandscape && frame.h > frame.w * 1.15) || (boxPortrait && frame.w > frame.h * 1.15)
  const frameW = turn ? frame.h : frame.w
  const frameH = turn ? frame.w : frame.h
  const fit = Math.min((box.hw * 2) / frameW, (box.hh * 2) / frameH)
  return { width: frame.w * fit, height: frame.h * fit, turn }
}

/**
 * Растровый штамп в габарит предмета. Пропорция рисунка сохраняется: спрайт
 * вписывается в габарит, а не растягивается по нему. Растянуть — значит
 * сплющить круглый стол в овал на клетке 2×1, а габарит приходит из футпринта
 * и совпадает с пропорцией рисунка не всегда.
 */
function drawStamp(context: BoardContext2D, box: PropBox, texture: BoardTexture, frame: PropFrame) {
  const { width, height, turn } = stampFit(box, frame)
  if (!turn) {
    context.drawImage(texture.image, frame.x, frame.y, frame.w, frame.h, -width / 2, -height / 2, width, height)
    return
  }
  context.save()
  context.rotate(Math.PI / 2)
  context.drawImage(texture.image, frame.x, frame.y, frame.w, frame.h, -width / 2, -height / 2, width, height)
  context.restore()
}

/**
 * Для переходов и настенного света схематичный fallback особенно похож на
 * служебный значок. Их готовые художественные кадры достаточно контрастны и
 * остаются читаемыми даже на общем плане.
 */
const ART_ONLY_PROP_ASSETS = new Set(['torch_wall', 'stairs_up', 'stairs_down'])
/** Предметы, у которых вид модели сверху хуже нарисованного штампа на 2D-доске. */
const PREFER_STAMP_ASSETS: ReadonlySet<string> = new Set(['market_stall'])
const OPEN_CONTAINER_STATES = new Set(['open', 'taken', 'looted'])

function drawOpenContainerMark(context: BoardContext2D, box: PropBox, palette: BoardPalette) {
  const size = Math.min(box.hw, box.hh)
  context.save()
  context.strokeStyle = palette.propAccent
  context.lineWidth = Math.max(1, size * 0.08)
  context.beginPath()
  context.moveTo(-box.hw * 0.56, box.hh * 0.34)
  context.lineTo(0, -box.hh * 0.52)
  context.lineTo(box.hw * 0.56, box.hh * 0.34)
  context.stroke()
  context.restore()
}

/** Слой 5: предметы по `zOrder`, с поворотом, масштабом и футпринтом. */
export function drawProps(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const level = propDetailLevel(scene.cellSize)
  const frame = tileFrame(scene, tile)
  // Штамп в 192 точки уменьшается до двадцати: без высокого качества холст
  // берёт редкие выборки, и рисунок рябит. Тайл запекается один раз.
  if ('imageSmoothingQuality' in context) context.imageSmoothingQuality = 'high'
  for (const prop of propsInTile(scene.map, tile, scene.cellSize)) {
    const painted = scene.artMode === 'map' && scene.art && prop.id.startsWith('painted:')
    if (painted) {
      if (!['toppled', 'burned', 'broken'].includes(prop.state)) continue
      // Изменённый предмет не остаётся целым на запечённом рисунке.
      for (const position of prop.footprint) {
        const cell = cellAt(scene.map, position.x, position.y)
        if (!cell) continue
        drawRestoredFloor(context, scene, cell, frame)
      }
      if (prop.state !== 'toppled') continue
    }
    const drawing = propDrawingFor(prop.assetId)
    const placement = propPlacement(prop, drawing, frame.size)
    const canonical = resolvePropAssetId(prop.assetId)
    const styleCandidate = scene.styleModelPropAtlas
      ? propModelFor(scene.styleModelPropAtlas.catalog, canonical, prop.id)
      : null
    const styleEntry = styleCandidate?.source === 'style' ? styleCandidate : null
    const modelAtlas = styleEntry ? scene.styleModelPropAtlas : scene.modelPropAtlas
    const modelEntry = styleEntry ?? (modelAtlas ? propModelFor(modelAtlas.catalog, canonical, prop.id) : null)
    // Растровый рисунок — штамп или вид модели сверху — берётся и на общем
    // плане: уменьшенный, он остаётся бочкой и кустом, а силуэт заливкой
    // превращал деревню в россыпь оранжевых квадратов и зелёных кругов.
    // Силуэт остаётся запасным видом, пока атлас не загружен. Ниже
    // `PROP_MIN_CELL_PIXELS` — только метка.
    const detailed = level !== 'mark' || ART_ONLY_PROP_ASSETS.has(prop.assetId)
    // Вид сверху без примет (плоская крыша прилавка) уступает нарисованному
    // штампу, если он есть: полосатый навес читается торгом, а не покрывалом.
    const preferStamp = PREFER_STAMP_ASSETS.has(prop.assetId) && Boolean(scene.propAtlas?.frames[prop.assetId])
    const modelPreview = detailed && !preferStamp ? modelEntry?.preview : undefined
    const modelBox = modelPreview ? propModelPlacementBox(prop, drawing, modelEntry, frame.size) : placement.box
    const stamped = detailed
    // Кадр ищется в основном атласе, затем в наборе детализации.
    const stampAtlas = !stamped ? null
      : scene.propAtlas?.frames[prop.assetId] ? scene.propAtlas
        : scene.detailAtlas?.frames[prop.assetId] ? scene.detailAtlas : null
    const stamp = stampAtlas?.frames[prop.assetId]
    context.save()
    context.translate((placement.x - frame.minX) * frame.size, (placement.y - frame.minY) * frame.size)
    // Тень кладётся до поворота: свет у доски один, с северо-запада, и тень
    // всегда падает к юго-востоку, как бы ни стоял предмет.
    const standing = !drawing.flat && prop.blocksMove && !prop.mount && !painted
    // Живое дерево — нарисованная крона (`tree-canopy`), а не вид модели сверху:
    // у хвойных он ложился плоской яркой звёздочкой.
    const canopy = !painted && level !== 'mark' && !['toppled', 'burned', 'broken'].includes(prop.state)
      ? TREE_CANOPY_PROPS[canonical] ?? null
      : null
    const raster = !canopy && Boolean((modelPreview && modelAtlas) || (stamp && stampAtlas))
    // Тень холста повторяет силуэт рисунка, а не овал под ним. Её смещение не
    // зависит от поворота контекста — тень и так падает к юго-востоку.
    const silhouette = raster && !drawing.flat && !painted && typeof context.shadowBlur === 'number'
    const outdoor = zoneOfCell(scene.map, cellAt(scene.map, Math.floor(prop.x), Math.floor(prop.y)))?.kind === 'exterior'
    if (standing && raster && !silhouette) {
      const box = modelPreview ? modelBox : placement.box
      const quarter = Math.round((((prop.rotation % 360) + 360) % 360) / 90) % 2 === 1
      drawContactShadow(context, quarter ? { hw: box.hh, hh: box.hw } : box, frame.size)
    }
    if (prop.rotation || painted) context.rotate(((prop.rotation + (painted ? 90 : 0)) * Math.PI) / 180)
    // Декаль лежит на полу: прозрачность возвращается руками, а не `restore`, —
    // поддельный контекст тестов не обязан хранить стек состояний.
    if (drawing.flat) context.globalAlpha = PROP_DECAL_ALPHA
    const previewTexture = modelPreview && modelAtlas
      ? modelEntry?.preview?.image
        ? modelAtlas.previewTextures?.get(modelEntry.preview.image)
        : modelAtlas.texture
      : null
    if (prop.assetId === SCORCH_PROP_ASSET && level !== 'mark') {
      // Гарь — мягкое пятно сажи, а не штамп: соседние клетки сливаются.
      paintScorchBlot(context, frame.size, scorchPropSeed(prop.x, prop.y), scorchPropReach(prop.scale))
    } else if (STONE_SCATTER_PROPS[prop.assetId] && level !== 'mark') {
      // Осыпь и галька — россыпь камешков без плашки: штамп ложился светлым квадратом.
      paintStoneScatter(context, frame.size, scorchPropSeed(prop.x, prop.y), scorchPropReach(prop.scale), prop.assetId)
    } else if (canopy) {
      // Свет у доски один: крона не поворачивается вместе с предметом, а
      // разнообразие даёт зерно по месту.
      if (prop.rotation) context.rotate(-(prop.rotation * Math.PI) / 180)
      paintTreeCanopy(context, treeCanopyRadius(canopy, placement.box), scorchPropSeed(prop.x, prop.y), canopy, level === 'full')
    } else if (modelPreview && previewTexture) {
      // Вид сверху снят при yaw манифеста; поправка лица модели
      // (`PROP_MODEL_FRONT_TURNS`) доворачивает его так же, как 3D.
      const turn = modelEntry ? propModelFrontTurn(modelEntry.key) : 0
      if (turn) context.rotate(-turn * Math.PI / 180)
      const paint = () => drawStamp(context, modelBox, previewTexture, modelPreview)
      if (silhouette) drawWithPropShade(context, modelBox, frame.size, castsPropShadow(prop), paint, outdoor)
      else paint()
    } else if (stamp && stampAtlas) {
      const paint = () => drawStamp(context, placement.box, stampAtlas.texture, stamp)
      if (silhouette) drawWithPropShade(context, placement.box, frame.size, castsPropShadow(prop), paint, outdoor)
      else paint()
    } else if (level === 'full') drawing.paint(context, placement.box, scene.palette)
    else if (level === 'simple') drawSilhouette(context, placement.box, scene.palette, drawing)
    else drawMark(context, placement.box, scene.palette, drawing)
    if (['chest', 'sarcophagus'].includes(resolvePropAssetId(prop.assetId)) && OPEN_CONTAINER_STATES.has(prop.state)) {
      drawOpenContainerMark(context, placement.box, scene.palette)
    }
    if (drawing.flat) context.globalAlpha = 1
    context.restore()
  }
}

/**
 * Как далеко за охват рисунка уходит его тень с размытием, в клетках. Входит
 * в отбор предметов тайла (`propsInTile`).
 */
export const PROP_SHADOW_REACH_CELLS = 0.7
export const PROP_SHADOW_COLOR = 'rgba(16,11,6,0.5)'
export const PROP_OUTLINE_COLOR = 'rgba(18,12,7,0.92)'

/** Отбрасывает ли предмет тень на пол: настенный свет и знамя — нет. */
function castsPropShadow(prop: TacticalProp) {
  return prop.mount?.kind !== 'wall'
}

/**
 * Тень и контур растрового предмета — приём нарисованной боевой карты (этап
 * Д4): у мебели, деревьев и бочек тёмная обводка и мягкая тень по силуэту.
 * Рисунок кладётся дважды: сначала с тенью, сдвинутой к юго-востоку тем
 * дальше, чем крупнее предмет (крона дерева нависает, кружка — нет), затем с
 * узкой тёмной тенью без сдвига — она и есть контур. Тайл запекается один раз,
 * поэтому двойная отрисовка на кадр не влияет. Под открытым небом тень длиннее и
 * плотнее (пятый круг): крона и телега во дворе кладут на траву пятно, как на
 * нарисованной карте, а в комнате свет рассеянный.
 */
export const PROP_OUTDOOR_SHADOW = { cap: 0.5, base: 0.06, perExtent: 0.42 } as const

function drawWithPropShade(context: BoardContext2D, box: PropBox, size: number, casts: boolean, paint: () => void, outdoor = false) {
  if (casts) {
    const extent = Math.min(box.hw, box.hh)
    const reach = outdoor
      ? Math.min(size * PROP_OUTDOOR_SHADOW.cap, size * PROP_OUTDOOR_SHADOW.base + extent * PROP_OUTDOOR_SHADOW.perExtent)
      : Math.min(size * 0.3, size * 0.05 + extent * 0.24)
    context.shadowColor = PROP_SHADOW_COLOR
    context.shadowBlur = Math.max(2, size * 0.12)
    context.shadowOffsetX = reach * 0.8
    context.shadowOffsetY = reach
    paint()
  }
  context.shadowColor = PROP_OUTLINE_COLOR
  context.shadowBlur = Math.max(1.5, size * 0.045)
  context.shadowOffsetX = 0
  context.shadowOffsetY = 0
  paint()
  context.shadowColor = 'rgba(0,0,0,0)'
  context.shadowBlur = 0
}

/**
 * Тень стоящего предмета на 2D-доске: мягкое пятно, сдвинутое к юго-востоку, —
 * свет с северо-запада, тот же, что у светотени рельефа. Без неё растровый
 * штамп лежал на полу плоской наклейкой, и колонна читалась плиткой пола.
 * Два пятна разной плотности дают мягкий край без градиента холста: его нет у
 * поддельного контекста тестов. С тенью холста (`drawWithPropShade`) это —
 * запасной путь.
 */
function drawContactShadow(context: BoardContext2D, box: PropBox, size: number) {
  const dx = size * 0.12
  const dy = size * 0.15
  context.fillStyle = 'rgba(12,9,6,.18)'
  ellipseShape(context, dx, dy, box.hw * 0.98, box.hh * 0.98)
  context.fillStyle = 'rgba(12,9,6,.2)'
  ellipseShape(context, dx * 0.75, dy * 0.75, box.hw * 0.8, box.hh * 0.8)
}

/** Слой 6: сетка 5 футов. */
function gridOpacity(scene: BoardScene) {
  const size = scene.screenCellSize ?? scene.cellSize
  if (size < 16) return 0.18
  if (size < 28) return 0.3
  if (size < 44) return 0.44
  return 0.6
}

function gridLineWidth(scene: BoardScene) {
  return Math.min(2, Math.max(1, Math.round(scene.cellSize / (scene.screenCellSize || scene.cellSize))))
}

export function drawGrid(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const { map } = scene
  const { size } = frame
  const isFloor = (x: number, y: number) => revealedAt(map, x, y) && passableAt(map, x, y)
  context.save()
  const textured = texturesAvailableIn(scene)
  context.strokeStyle = textured ? shade(scene.palette.wall, -0.45) : scene.palette.gridLine
  context.globalAlpha = gridOpacity(scene) * (textured ? 0.72 : 1)
  context.lineWidth = gridLineWidth(scene)
  const half = context.lineWidth / 2
  context.beginPath()
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      if (!isFloor(x, y)) continue
      const left = (x - frame.minX) * size
      const top = (y - frame.minY) * size
      const right = left + size
      const bottom = top + size
      // Общая сторона рисуется один раз, с отступом в половину линии внутрь
      // своего тайла. Толщина на шве такая же, как внутри тайла.
      context.moveTo(right - half, top)
      context.lineTo(right - half, bottom)
      context.moveTo(left, bottom - half)
      context.lineTo(right, bottom - half)
      if (!isFloor(x - 1, y)) {
        context.moveTo(left + half, top)
        context.lineTo(left + half, bottom)
      }
      if (!isFloor(x, y - 1)) {
        context.moveTo(left, top + half)
        context.lineTo(right, top + half)
      }
    }
  }
  context.stroke()
  // Прозрачность возвращается руками: поддельный контекст тестов не обязан
  // хранить стек состояний.
  context.globalAlpha = 1
  context.restore()
}

// --- запечённый свет ------------------------------------------------------

/**
 * Предельная непрозрачность затемнения. При минимуме читаемости сетки
 * (`LIGHT_MIN_READABLE`) она даёт около 0.35 — пол в темноте заметно глуше
 * освещённого, но фактура, укрытия и сетка футов сквозь него читаются.
 */
export const LIGHT_SHADOW_MAX_ALPHA = 0.54

/** Ширина мягкой тени вдоль стены: четверть клетки внутрь. */
export const WALL_SHADOW_CELLS = 0.25
export const WALL_SHADOW_ALPHA = 0.2

/**
 * Глубина тьмы подземелья (образец владельца — «убежище в горе»): в пещере и
 * склепе пол вдали от огня уходит в густую тень, а у костра остаётся тёплое
 * пятно. Глубина выводится из амбиента темы и этажа (`themeLighting`), а не из
 * названия сцены: тёмная тема с амбиентом `dark` даёт полную глубину, а светлое
 * помещение — ноль, и затемнение у него прежнее. Предел непрозрачности в
 * глубокой тьме — `LIGHT_SHADOW_MAX_ALPHA + deepAlpha`; у минимума читаемости
 * сетки (`LIGHT_MIN_READABLE`) это около 0,47: пол и сетка ещё различимы.
 */
export const LIGHT_DEPTH = { bright: 150, dark: 100, deepAlpha: .2, warmBoost: .55 } as const

/** Глубина тьмы карты от 0 (светлое помещение) до 1 (пещера, склеп). */
export function lightShadowDepth(map: Pick<TacticalMap, 'theme' | 'levelIndex'>): number {
  const ambient = themeLighting(map.theme).interior * (map.levelIndex < 0 ? BASEMENT_AMBIENT_FACTOR : 1)
  return Math.max(0, Math.min(1, (LIGHT_DEPTH.bright - ambient) / (LIGHT_DEPTH.bright - LIGHT_DEPTH.dark)))
}

/** Непрозрачность затемнения по освещённости клетки и глубине тьмы карты. */
export function lightShadowAlpha(light: number, depth = 0) {
  const level = Math.max(0, Math.min(LIGHT_FULL, light))
  const maxAlpha = LIGHT_SHADOW_MAX_ALPHA + LIGHT_DEPTH.deepAlpha * Math.max(0, Math.min(1, depth))
  return ((LIGHT_FULL - level) / LIGHT_FULL) * maxAlpha
}

/**
 * Кольца тёплого ореола: доля радиуса источника и непрозрачность. Градиента
 * канвы здесь намеренно нет — `createRadialGradient` есть не у каждой
 * реализации контекста, а весь модуль обязан рисоваться и в поддельном
 * контексте тестов (тот же довод, что у `ellipseShape`).
 */
const WARM_HALO_RINGS: ReadonlyArray<readonly [number, number]> = [[1, 0.05], [0.62, 0.05], [0.32, 0.06]]
/**
 * Остановки радиального свечения у огня: доля радиуса и непрозрачность. Пятно
 * собрано у самого огня и гаснет к трём четвертям радиуса: дальний свет и так
 * несёт сетка освещённости, а широкое пятно, обрезанное видимостью по
 * клеткам, вылезало за дверь ступенчатым конусом.
 */
export const WARM_GLOW_STOPS: ReadonlyArray<readonly [number, number]> = [[0, 0.48], [0.15, 0.28], [0.45, 0.08], [0.82, 0]]

/** Мягкая тень вдоль стен: полоса внутрь каждой раскрытой соседней клетки. */
function drawWallShadows(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  if (typeof context.createLinearGradient === 'function') {
    drawSoftWallShadows(context, scene, frame)
    return
  }
  const size = frame.size
  const band = size * WALL_SHADOW_CELLS
  context.fillStyle = scene.palette.lightShadow
  context.globalAlpha = WALL_SHADOW_ALPHA
  for (const edge of edgeList(scene.map)) {
    if (edge.kind !== 'wall') continue
    if (edge.x < frame.minX - 1 || edge.x > frame.maxX || edge.y < frame.minY - 1 || edge.y > frame.maxY) continue
    const neighbor = edgeNeighbor(edge)
    const left = (edge.x - frame.minX) * size
    const top = (edge.y - frame.minY) * size
    if (edge.dir === 'e') {
      if (revealedAt(scene.map, edge.x, edge.y)) context.fillRect(left + size - band, top, band, size)
      if (revealedAt(scene.map, neighbor.x, neighbor.y)) context.fillRect(left + size, top, band, size)
    } else {
      if (revealedAt(scene.map, edge.x, edge.y)) context.fillRect(left, top + size - band, size, band)
      if (revealedAt(scene.map, neighbor.x, neighbor.y)) context.fillRect(left, top + size, size, band)
    }
  }
  context.globalAlpha = 1
}

/** Цвет с заданной прозрачностью для остановок градиента. */
function colorWithAlpha(color: string, alpha: number) {
  const rgba = parseRgba(String(color ?? ''))
  const [r, g, b] = rgba ?? [12, 9, 6]
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Number(Math.max(0, Math.min(1, alpha)).toFixed(3))})`
}

/**
 * Мягкая тень у стен (этап Д4): у основания стены пол темнеет и плавно
 * светлеет к середине комнаты, а с юго-восточной стороны — куда падает тень
 * при свете с северо-запада — полоса шире и плотнее. Так стена на плоской
 * доске получает высоту, как на нарисованной боевой карте. Те же полосы
 * ложатся и у массива кладки или скалы, если ребра-стены там нет. Падающая
 * тень — почти в клетку и плотнее, с долгим спадом (образец «разрушенная
 * крепость»): узкая полоса не давала стене высоты на общем плане.
 */
export const WALL_AO_CELLS = 0.27
export const WALL_AO_ALPHA = 0.34
export const WALL_CAST_SHADOW_CELLS = 0.95
export const WALL_CAST_SHADOW_ALPHA = 0.56

function drawShadowBand(
  context: BoardContext2D, color: string, cellLeft: number, cellTop: number, size: number,
  side: 'n' | 's' | 'w' | 'e', share: number, alpha: number, inset = 0,
) {
  const band = size * share
  // Полоса прижата к стороне клетки `side` — там, где стоит стена; у толстой
  // кладки развалин тень начинается от её грани (`inset`), а не от оси.
  const [x0, y0, x1, y1] = side === 'w' ? [cellLeft + inset, 0, cellLeft + inset + band, 0]
    : side === 'e' ? [cellLeft + size - inset, 0, cellLeft + size - inset - band, 0]
      : side === 'n' ? [0, cellTop + inset, 0, cellTop + inset + band]
        : [0, cellTop + size - inset, 0, cellTop + size - inset - band]
  const gradient = context.createLinearGradient!(x0, y0, x1, y1)
  // Падающая тень держит плотность почти до края и спадает мягко — пятно,
  // а не узкое затемнение основания.
  const cast = side === 'w' || side === 'n'
  gradient.addColorStop(0, colorWithAlpha(color, alpha))
  gradient.addColorStop(cast ? 0.55 : 0.45, colorWithAlpha(color, alpha * (cast ? 0.72 : 0.42)))
  gradient.addColorStop(1, colorWithAlpha(color, 0))
  context.fillStyle = gradient
  if (side === 'w') context.fillRect(cellLeft, cellTop, band, size)
  else if (side === 'e') context.fillRect(cellLeft + size - band, cellTop, band, size)
  else if (side === 'n') context.fillRect(cellLeft, cellTop, size, band)
  else context.fillRect(cellLeft, cellTop + size - band, size, band)
}

function drawSoftWallShadows(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const size = frame.size
  const color = scene.palette.lightShadow
  const map = scene.map
  const cave = CAVE_THEME.test(map.theme)
  context.globalAlpha = 1
  const outside = (x: number, y: number) => zoneOfCell(map, cellAt(map, x, y))?.kind === 'exterior'
  // Снаружи падающую тень стен и кладки рисует `drawExteriorCastShadows`
  // (слой пола) целым силуэтом постройки; полоса здесь её бы удвоила.
  const castOutside = exteriorShadowsActive(map)
  // Клетка `(x, y)` получает полосу у стороны `side`; западная и северная
  // стороны клетки смотрят на стену, что стоит к северо-западу, — это и есть
  // падающая тень.
  const band = (x: number, y: number, side: 'n' | 's' | 'w' | 'e', inset = 0, masonry = true) => {
    if (x < frame.minX || x > frame.maxX || y < frame.minY || y > frame.maxY) return
    if (!revealedAt(map, x, y) || !passableAt(map, x, y)) return
    const cast = side === 'w' || side === 'n'
    if (cast && masonry && castOutside && outside(x, y)) return
    drawShadowBand(
      context, color, (x - frame.minX) * size, (y - frame.minY) * size, size, side,
      cast ? WALL_CAST_SHADOW_CELLS : WALL_AO_CELLS, cast ? WALL_CAST_SHADOW_ALPHA : WALL_AO_ALPHA, inset,
    )
  }
  for (const edge of edgeList(map)) {
    if (edge.kind !== 'wall') continue
    if (edge.x < frame.minX - 1 || edge.x > frame.maxX || edge.y < frame.minY - 1 || edge.y > frame.maxY) continue
    const neighbor = edgeNeighbor(edge)
    const first = cellAt(map, edge.x, edge.y)
    const second = cellAt(map, neighbor.x, neighbor.y)
    if (isNaturalRockContact(map, first, second, cave) || isNaturalRockContact(map, second, first, cave)) continue
    // Тень начинается от кромки массива стены, а не от линии ребра.
    const inset = size * (ruinWallContext(map, wallSideCell(map, first, second)) ? RUIN_WALL_MASS.full : BUILT_WALL_MASS.full) / 2
    if (edge.dir === 'e') {
      band(edge.x, edge.y, 'e', inset)
      band(neighbor.x, neighbor.y, 'w', inset)
    } else {
      band(edge.x, edge.y, 's', inset)
      band(neighbor.x, neighbor.y, 'n', inset)
    }
  }
  // Массив кладки или скалы без ребра-стены: тень от непроходимой клетки.
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      if (!passableAt(map, x, y) || !revealedAt(map, x, y)) continue
      for (const [dx, dy, side] of [[-1, 0, 'w'], [1, 0, 'e'], [0, -1, 'n'], [0, 1, 's']] as const) {
        const other = cellAt(map, x + dx, y + dy)
        if (!other?.revealed || other.passable || other.surface !== 'none') continue
        // Край чащи кладёт свою мягкую тень по неровной кромке (`drawThicketEdges`).
        if (thicketActive(map) && thicketAt(map, x + dx, y + dy)) continue
        const edge = edgeBetween(map, x, y, x + dx, y + dy)
        if (edge?.kind === 'wall') continue
        if ((!edge || edge.kind === 'none') && isNaturalRockContact(map, other, cellAt(map, x, y), cave)) continue
        band(x, y, side, 0, exteriorCaster(map, other) !== null)
      }
    }
  }
}

/**
 * Падающая тень построек на землю под открытым небом (пятый круг, образцы
 * «разрушенная крепость» и деревни): дом, кладка развалин и садовая стена
 * кладут на траву плотную тень к юго-востоку — туда же, куда падают тени
 * предметов. Силуэт — клетки постройки, сдвинутые по направлению света
 * несколькими слоями: у стены тень плотная и к концу мягко гаснет. Ложится
 * только на клетки двора, слоем пола — под предметами, у которых своя тень;
 * внутри помещений — прежние полосы у стен.
 */
export const EXTERIOR_CAST_SHADOW = {
  direction: [0.62, 0.78] as const,
  /** Длина тени в клетках: дом с крышей, кладка, стена развалин и ограда по ребру. */
  building: 1.5,
  masonry: 1.8,
  ruin: 1.6,
  wall: 0.7,
  layers: 8,
  /** Плотность одного слоя: у стены их сходится до восьми. */
  layerAlpha: 0.11,
} as const

/** Длина тени клетки-постройки или `null`, если клетка тени не отбрасывает. */
function exteriorCaster(map: TacticalMap, cell: TacticalCell | null): number | null {
  if (!cell?.revealed) return null
  const zone = zoneOfCell(map, cell)
  if (zone?.kind === 'interior' && cell.surface !== 'water') return EXTERIOR_CAST_SHADOW.building
  if (isRockMass(cell) && (!isNaturalRockMass(map, cell) || ruinWallContext(map, cell))) return EXTERIOR_CAST_SHADOW.masonry
  return null
}

/**
 * Край леса и поля (пятый круг). Непроходимая клетка травы или земли под
 * открытым небом — чаща: на нарисованной карте это массив крон или живая
 * изгородь с неровным краем, а не тёмный квадрат. Граница — линия уровня
 * поля, как у скалы пещеры: индикатор чащи по центрам клеток плюс плавный шум.
 * Под кромкой на поляну ложится мягкая тень, сам массив — кроны с объёмом.
 * Клетки вне карты внутри её прямоугольника — продолжение чащи, без чёрной рамки.
 */
export const THICKET = {
  noise: 0.24,
  /** Уровни мягкой тени на поляне под кромкой и их плотность. */
  halo: [[-0.3, 0.16], [-0.14, 0.2]] as ReadonlyArray<readonly [number, number]>,
  forest: { base: '#1c2a15', light: '#4f7236', dark: '#16210f', crown: [0.42, 0.66] as const, crowns: 3, rim: 0.03 },
  field: { base: '#22311a', light: '#557a3a', dark: '#1a2813', crown: [0.3, 0.46] as const, crowns: 3, rim: 0.025 },
} as const

const THICKET_MATERIALS: ReadonlySet<TacticalMaterial> = new Set(['grass', 'earth', 'sand'])

function thicketActive(map: TacticalMap) {
  return !CAVE_THEME.test(map.theme) && map.zones.some((zone) => zone.kind === 'exterior')
}

/** Чаща ли в клетке `(x, y)`: непроходимая трава или земля снаружи, или пустое место карты. */
function thicketAt(map: TacticalMap, x: number, y: number) {
  // За краем карты — то же, что у края: поле у рамки не обрастает чащей.
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
    if (map.width <= 0 || map.height <= 0) return false
    return thicketAt(map, Math.max(0, Math.min(map.width - 1, x)), Math.max(0, Math.min(map.height - 1, y)))
  }
  const cell = cellAt(map, x, y)
  if (!cell) return true
  if (cell.passable || cell.surface !== 'none' || !THICKET_MATERIALS.has(cell.material)) return false
  return zoneOfCell(map, cell)?.kind !== 'interior'
}

function drawThicketEdges(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const { map } = scene
  if (!thicketActive(map)) return
  const size = frame.size
  const steps = softSteps(size)
  const seed = softSeed(`${map.locationId ?? ''}:${map.seed ?? ''}:thicket`)
  const forest = /forest|wood|grove|jungle|лес|чащ|роща/iu.test(`${map.theme} ${map.locationId ?? ''}`)
  const look = forest ? THICKET.forest : THICKET.field
  const field = (px: number, py: number) => {
    const gx = px - 0.5
    const gy = py - 0.5
    const x0 = Math.floor(gx)
    const y0 = Math.floor(gy)
    const u = gx - x0
    const v = gy - y0
    const at = (x: number, y: number) => (thicketAt(map, x, y) ? 1 : 0)
    const coverage = (at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u) * (1 - v) + (at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u) * v
    return coverage - 0.5 + THICKET.noise * softNoise(seed, px, py)
  }
  // Клетки, где кромка может пройти: сама чаща или её сосед.
  const touched: Array<readonly [number, number]> = []
  const cells: Array<readonly [number, number]> = []
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      if (x >= map.width || y >= map.height) continue
      let near = false
      for (let dy = -1; dy <= 1 && !near; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (thicketAt(map, x + dx, y + dy)) { near = true; break }
      if (!near) continue
      touched.push([x, y])
      if (thicketAt(map, x, y)) cells.push([x, y])
    }
  }
  if (!touched.length) return
  const left = (x: number) => (x - frame.minX) * size
  const top = (y: number) => (y - frame.minY) * size
  context.save()
  // Под чащей — пол поляны: кромка отступает внутрь клетки, и там не должно
  // остаться тёмного квадрата прежней клетки.
  const patterns = new Map<BoardTexture, CanvasPattern | null>()
  for (const [x, y] of cells) {
    const donor = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => cellAt(map, x + dx, y + dy)).find((cell) => cell?.passable) ?? cellAt(map, x, y)
    const paint = donor ? softPaintFor(context, scene, frame, { ...donor, passable: true, surface: 'none' }, patterns, false) : null
    context.globalAlpha = 1
    context.fillStyle = paint?.color ?? look.base
    context.fillRect(left(x), top(y), size, size)
    if (paint?.pattern) {
      context.fillStyle = paint.pattern
      context.fillRect(left(x), top(y), size, size)
    }
  }
  const region = (level: number) => {
    context.beginPath()
    let any = false
    for (const [x, y] of touched) {
      if (traceSoftRegion(context, (u, v) => field(x + u, y + v) - level, left(x), top(y), size, steps)) any = true
    }
    return any
  }
  // Мягкая тень массива на поляну.
  context.fillStyle = scene.palette.lightShadow
  for (const [level, alpha] of THICKET.halo) {
    if (!region(level)) continue
    context.globalAlpha = alpha
    context.fill()
  }
  if (region(0)) {
    context.save()
    context.clip()
    context.globalAlpha = 1
    context.fillStyle = look.base
    context.fillRect(0, 0, (frame.maxX - frame.minX + 1) * size, (frame.maxY - frame.minY + 1) * size)
    // Кроны: несколько шапок на клетку, с объёмом от света с северо-запада.
    // Берутся и с соседних тайлов: шапка у шва рисуется в обоих.
    const [small, large] = look.crown
    for (let y = frame.minY - 1; y <= frame.maxY + 1; y += 1) {
      for (let x = frame.minX - 1; x <= frame.maxX + 1; x += 1) {
        if (!thicketAt(map, x, y)) continue
        for (let index = 0; index < look.crowns; index += 1) {
          const jitter = (salt: number) => (decalNoiseAt(`${map.seed ?? ''}:crown:${index}:${salt}`, x, y) % 1000) / 999
          const radius = (small + (large - small) * jitter(1)) * size
          const cx = (x + 0.15 + 0.7 * jitter(2) - frame.minX) * size
          const cy = (y + 0.15 + 0.7 * jitter(3) - frame.minY) * size
          // Тот же клуб листвы, что у отдельного дерева (`tree-canopy`): тёмная
          // кромка отделяет шапку от соседней, и массив не сливается в пятно.
          paintCanopyClump(context, cx, cy, radius, 'oak', 0.25 + 0.6 * jitter(4), Math.max(1, size * look.rim))
        }
      }
    }
    context.restore()
    // Срез кромки — тёмная неровная линия.
    context.beginPath()
    let drawn = false
    for (const [x, y] of touched) {
      traceSoftContour((u, v) => field(x + u, y + v), left(x), top(y), size, steps, (x0, y0, x1, y1) => {
        context.moveTo(x0, y0)
        context.lineTo(x1, y1)
        drawn = true
      })
    }
    if (drawn) {
      context.globalAlpha = 1
      context.lineCap = 'round'
      context.strokeStyle = colorWithAlpha(look.dark, 0.85)
      context.lineWidth = Math.max(1, size * 0.05)
      context.stroke()
    }
  }
  context.globalAlpha = 1
  context.restore()
}

function exteriorShadowsActive(map: TacticalMap) {
  return map.zones.some((zone) => zone.kind === 'exterior')
}

function drawExteriorCastShadows(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const { map } = scene
  const size = frame.size
  if (!exteriorShadowsActive(map)) return
  const receives = (x: number, y: number) => {
    const cell = cellAt(map, x, y)
    return Boolean(cell?.revealed && cell.passable && zoneOfCell(map, cell)?.kind === 'exterior')
  }
  const { building, masonry, ruin, wall } = EXTERIOR_CAST_SHADOW
  const pad = Math.ceil(Math.max(building, masonry, ruin, wall)) + 1
  const casters: Array<readonly [x: number, y: number, w: number, h: number, length: number]> = []
  for (let y = frame.minY - pad; y <= frame.maxY; y += 1) {
    for (let x = frame.minX - pad; x <= frame.maxX; x += 1) {
      const length = exteriorCaster(map, cellAt(map, x, y))
      if (length !== null) casters.push([x, y, 1, 1, length])
    }
  }
  for (const edge of edgeList(map)) {
    if (edge.kind !== 'wall') continue
    if (edge.x < frame.minX - pad || edge.x > frame.maxX || edge.y < frame.minY - pad || edge.y > frame.maxY) continue
    const neighbor = edgeNeighbor(edge)
    if (!receives(edge.x, edge.y) && !receives(neighbor.x, neighbor.y)) continue
    const first = cellAt(map, edge.x, edge.y)
    const second = cellAt(map, neighbor.x, neighbor.y)
    if (exteriorCaster(map, first) !== null || exteriorCaster(map, second) !== null) continue
    // Толщина — как у нарисованного массива стены; развалины выше садовой ограды.
    const ruin = ruinWallContext(map, wallSideCell(map, first, second))
    const thickness = ruin ? RUIN_WALL_MASS.full : BUILT_WALL_MASS.full
    const length = ruin ? EXTERIOR_CAST_SHADOW.ruin : EXTERIOR_CAST_SHADOW.wall
    casters.push(edge.dir === 'e'
      ? [edge.x + 1 - thickness / 2, edge.y, thickness, 1, length]
      : [edge.x, edge.y + 1 - thickness / 2, 1, thickness, length])
  }
  if (!casters.length) return
  context.save()
  context.beginPath()
  let receivers = 0
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      if (!receives(x, y)) continue
      context.rect((x - frame.minX) * size, (y - frame.minY) * size, size, size)
      receivers += 1
    }
  }
  if (!receivers) {
    context.restore()
    return
  }
  context.clip()
  context.fillStyle = scene.palette.lightShadow
  const [dx, dy] = EXTERIOR_CAST_SHADOW.direction
  const { layers, layerAlpha } = EXTERIOR_CAST_SHADOW
  // Слои сдвинуты на долю длины: ближе к стене их перекрывается больше, и
  // тень гаснет к концу без ступеньки.
  context.globalAlpha = layerAlpha
  for (let layer = 1; layer <= layers; layer += 1) {
    const share = layer / layers
    context.beginPath()
    for (const [cx, cy, w, h, length] of casters) {
      context.rect((cx + dx * length * share - frame.minX) * size, (cy + dy * length * share - frame.minY) * size, w * size, h * size)
    }
    context.fill()
  }
  context.globalAlpha = 1
  context.restore()
  return
}

/**
 * Тёплый ореол у огня. Статичная часть света: мерцание — этап L7 и живёт на
 * холсте эффектов, тайлового кэша оно не касается.
 */
function drawWarmHalos(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  const size = frame.size
  // В тёмной теме огонь — главный свет: пятно ярче, чем в светлом зале.
  const boost = 1 + LIGHT_DEPTH.warmBoost * lightShadowDepth(scene.map)
  context.fillStyle = scene.palette.lightWarm
  for (const source of lightSourcesOf(scene.map).filter((entry) => entry.warm)) {
    const cellX = source.x
    const cellY = source.y
    if (!revealedAt(scene.map, cellX, cellY)) continue
    const radius = source.radius
    // Отбор по тайлу с запасом на радиус: источник из соседнего тайла обязан
    // досветить сюда, иначе ореол обрывался бы ровно по шву кэша.
    if (cellX + 1 + radius <= frame.minX || cellX - radius >= frame.maxX + 1) continue
    if (cellY + 1 + radius <= frame.minY || cellY - radius >= frame.maxY + 1) continue
    context.save()
    if (!clipLightSource(context, scene.map, source, {
      minX: frame.minX,
      minY: frame.minY,
      maxX: frame.maxX,
      maxY: frame.maxY,
      cellSize: size,
      offsetX: frame.minX,
      offsetY: frame.minY,
    }, true, indoorLightCells(scene.map, source), rockReliefActive(scene))) {
      context.restore()
      continue
    }
    const centerX = (cellX + 0.5 - frame.minX) * size
    const centerY = (cellY + 0.5 - frame.minY) * size
    if (typeof context.createRadialGradient === 'function') {
      // Световое пятно без колец: плавный спад от огня к краю радиуса,
      // наложенный «экраном» — пол под огнём светлеет и теплеет, а не
      // закрашивается оранжевым (этап Д4, образец — жаровни Darkest Maps).
      const reach = radius * size
      const glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, reach)
      for (const [stop, alpha] of WARM_GLOW_STOPS) glow.addColorStop(stop, colorWithAlpha(scene.palette.lightWarm, Math.min(1, alpha * boost)))
      context.globalAlpha = 1
      context.globalCompositeOperation = 'screen'
      context.fillStyle = glow
      context.fillRect(centerX - reach, centerY - reach, reach * 2, reach * 2)
      context.globalCompositeOperation = 'source-over'
      context.fillStyle = scene.palette.lightWarm
    } else {
      for (const [share, alpha] of WARM_HALO_RINGS) {
        context.globalAlpha = alpha
        circle(context, centerX, centerY, radius * share * size)
      }
    }
    context.restore()
  }
  context.globalAlpha = 1
}

/**
 * Дневной свет окна на полу (образец владельца — «школа магии»): мягкое
 * вытянутое пятно от проёма внутрь и узкий луч самого проёма. Пятно собрано из
 * трёх радиальных градиентов вдоль луча и наложено «экраном»: пол светлеет и
 * чуть теплеет, фактура остаётся видна, а края нет — ни клетки, ни полосы.
 * `pools` — центр (клеток от стены), радиус и непрозрачность каждого пятна;
 * пятна не выходят за радиус окна, иначе маска видимости по клеткам резала бы
 * их хвост ступенькой.
 */
export const WINDOW_LIGHT_POOL = {
  color: '255,236,200',
  pools: [[.5, 1, .2], [1.25, 1.2, .12], [2, 1, .06]] as ReadonlyArray<readonly [number, number, number]>,
  shaft: [.26, .09] as const,
} as const

function drawWindowLight(context: BoardContext2D, scene: BoardScene, frame: TileFrame) {
  if (!context.createLinearGradient) return
  const { size, minX, minY, maxX, maxY } = frame
  const { color, pools, shaft } = WINDOW_LIGHT_POOL
  for (const source of lightSourcesOf(scene.map)) {
    if (!source.inward) continue
    const { x, y, radius } = source
    if (x + radius < minX || x - radius > maxX || y + radius < minY || y - radius > maxY) continue
    const [dx, dy] = source.inward
    const startX = (x - minX + .5 - dx * .5) * size
    const startY = (y - minY + .5 - dy * .5) * size
    const endX = startX + dx * radius * size
    const endY = startY + dy * radius * size
    context.save()
    if (clipLightSource(context, scene.map, source, { minX, minY, maxX, maxY, offsetX: minX, offsetY: minY, cellSize: size }, true, indoorLightCells(scene.map, source))) {
      context.globalCompositeOperation = 'screen'
      if (context.createRadialGradient) {
        for (const [along, reach, alpha] of pools) {
          const centerX = startX + dx * along * size
          const centerY = startY + dy * along * size
          const glow = context.createRadialGradient(centerX, centerY, 0, centerX, centerY, reach * size)
          glow.addColorStop(0, `rgba(${color},${alpha})`)
          glow.addColorStop(.45, `rgba(${color},${alpha * .55})`)
          glow.addColorStop(1, `rgba(${color},0)`)
          context.fillStyle = glow
          context.fillRect(centerX - reach * size, centerY - reach * size, reach * size * 2, reach * size * 2)
        }
      }
      const gradient = context.createLinearGradient(startX, startY, endX, endY)
      gradient.addColorStop(0, `rgba(${color},${shaft[0]})`)
      gradient.addColorStop(.52, `rgba(${color},${shaft[1]})`)
      gradient.addColorStop(1, `rgba(${color},0)`)
      context.fillStyle = gradient
      polygon(context, [
        [startX + dy * size * .24, startY - dx * size * .24],
        [startX - dy * size * .24, startY + dx * size * .24],
        [endX - dy * size * .55, endY + dx * size * .55],
        [endX + dy * size * .55, endY - dx * size * .55],
      ])
      context.globalCompositeOperation = 'source-over'
    }
    context.restore()
  }
}

/**
 * Свет, запечённый в тайл: затемнение по сетке освещённости, мягкая тень вдоль
 * стен и тёплые ореолы у огня.
 *
 * Слой ложится поверх пола, стен и предметов, но **только в раскрытых
 * клетках**: нераскрытая часть остаётся единым туманом и не выдаёт ни
 * планировки, ни того, где горит огонь. Порядок внутри слоя — тьма, тень,
 * ореол: свеча обязана пробиваться сквозь тень собственной стены.
 *
 * Сетка берётся из кэша по объекту карты (`lightGridFor`), поэтому панорама и
 * зум её не пересчитывают, а перерисовка тайла стоит одних заливок.
 */
/** Ядро источника без спада на 2D-доске, клеток (см. `lightSourceContribution`). */
const LIGHT_SOURCE_CORE = 0.5

type LightField = {
  ambient: Float64Array
  sourcesAt: (x: number, y: number) => LightSource[]
  rimSources: (x: number, y: number) => LightSource[]
}
const lightFields = new WeakMap<TacticalMap, { signature: string; field: LightField }>()

/** Амбиент и источники по клеткам для точного света 2D; кэш по карте. */
function lightFieldFor(map: TacticalMap): LightField {
  const signature = `${map.terrainHash}:${map.width}:${map.height}:${map.theme}:${map.levelIndex}`
  const cached = lightFields.get(map)
  if (cached?.signature === signature) return cached.field
  const lists: LightSource[][] = Array.from({ length: Math.max(0, map.width * map.height) }, () => [])
  for (const source of lightSourcesOf(map)) {
    const reach = lightReachCells(map, source)
    for (let index = 0; index < reach.length; index += 1) if (reach[index]) lists[index].push(source)
  }
  const sourcesAt = (x: number, y: number) => lists[cellIndex(map, x, y)] ?? []
  const field: LightField = {
    ambient: lightAmbientOf(map),
    sourcesAt,
    rimSources: (x, y) => {
      const found = new Set<LightSource>()
      for (const [dx, dy] of DITHER_NEIGHBORS) {
        if (isRockFloor(cellAt(map, x + dx, y + dy))) for (const source of sourcesAt(x + dx, y + dy)) found.add(source)
      }
      return [...found]
    },
  }
  lightFields.set(map, { signature, field })
  return field
}

export function drawLightShading(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const grid = lightGridFor(scene.map)
  const links = lightLinksFor(scene.map)
  const map = scene.map
  const size = frame.size
  const depth = lightShadowDepth(map)
  // Клетка делится на полосы по шесть пикселей: мельче глаз не различает
  // ступеньку тьмы, а заливок на тайл и так до шестнадцати тысяч.
  const steps = size < 12 ? 1 : Math.min(8, Math.max(2, Math.round(size / 6)))
  const relief = rockReliefActive(scene)
  // Угол скальной кромки берёт свет соседнего пола: сглаженная кромка режет
  // клетку скалы, и срезанный угол темнел бы квадратом.
  const field = lightFieldFor(map)
  const ambientAt = (ax: number, ay: number) => {
    const index = cellIndex(map, ax, ay)
    return index < 0 ? LIGHT_FULL : field.ambient[index]
  }
  // Угол скальной кромки берёт свет соседнего пола: сглаженная кромка режет
  // клетку скалы, и срезанный угол темнел бы квадратом.
  const rimFloor = (x: number, y: number, cornerX: number, cornerY: number): readonly [number, number] => {
    for (const [fx, fy] of [[cornerX - 1, cornerY - 1], [cornerX, cornerY - 1], [cornerX - 1, cornerY], [cornerX, cornerY]] as const) {
      if (isRockFloor(cellAt(map, fx, fy))) return [fx, fy]
    }
    return [x, y]
  }
  context.save()
  context.fillStyle = scene.palette.lightShadow
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      if (!revealedAt(map, x, y)) continue
      const left = (x - frame.minX) * size
      const top = (y - frame.minY) * size
      const own = lightShadowAlpha(lightAt(grid, map, x, y), depth)
      const rim = relief && isNaturalRockMass(map, cellAt(map, x, y))
      // Свет в точке пола — амбиент зоны, сглаженный по углам клетки, плюс
      // спад каждого источника, который сюда достаёт, от его центра: край
      // пятна круглый и мягкий, а не по клеткам сетки. У скальной кромки —
      // источники соседнего пола.
      let alphaAt: (u: number, v: number) => number = () => own
      if (steps > 1) {
        const ambientCorners = ([[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] as const).map(([cornerX, cornerY]) => {
          const [fx, fy] = rim ? rimFloor(x, y, cornerX, cornerY) : [x, y]
          return cornerAverage(map, links, fx, fy, cornerX, cornerY, ambientAt)
        })
        const sources = rim ? field.rimSources(x, y) : field.sourcesAt(x, y)
        alphaAt = (u, v) => {
          let value = (ambientCorners[0] * (1 - u) + ambientCorners[1] * u) * (1 - v) + (ambientCorners[2] * (1 - u) + ambientCorners[3] * u) * v
          for (const source of sources) value += Math.max(0, lightSourceContribution(source, x + u - source.x - 0.5, y + v - source.y - 0.5, LIGHT_SOURCE_CORE))
          return lightShadowAlpha(Math.max(LIGHT_MIN_READABLE, Math.min(LIGHT_FULL, value)), depth)
        }
      }
      // Углы и середина: ровная клетка заливается одним прямоугольником.
      const probes = steps === 1 ? [own] : [alphaAt(0, 0), alphaAt(1, 0), alphaAt(0, 1), alphaAt(1, 1), alphaAt(0.5, 0.5)]
      const low = Math.min(...probes)
      const high = Math.max(...probes)
      if (high < 0.01) continue
      if (high - low < 0.012) {
        context.globalAlpha = (low + high) / 2
        context.fillRect(left, top, size, size)
        continue
      }
      // Полосы по шагу; границы округлены до пикселя, чтобы соседние полосы
      // не перекрывались и не оставляли щели.
      for (let row = 0; row < steps; row += 1) {
        const y0 = Math.round(top + (row * size) / steps)
        const y1 = Math.round(top + ((row + 1) * size) / steps)
        const v = (row + 0.5) / steps
        for (let column = 0; column < steps; column += 1) {
          const x0 = Math.round(left + (column * size) / steps)
          const x1 = Math.round(left + ((column + 1) * size) / steps)
          const u = (column + 0.5) / steps
          const alpha = alphaAt(u, v)
          if (alpha < 0.01 || x1 <= x0 || y1 <= y0) continue
          context.globalAlpha = alpha
          context.fillRect(x0, y0, x1 - x0, y1 - y0)
        }
      }
    }
  }
  context.globalAlpha = 1
  drawWallShadows(context, scene, frame)
  drawWindowLight(context, scene, frame)
  drawWarmHalos(context, scene, frame)
  // Прозрачность возвращается руками: поддельный контекст тестов не обязан
  // хранить стек состояний.
  context.globalAlpha = 1
  context.restore()
}

/**
 * Значение в углу `(cornerX, cornerY)` клетки `(x, y)`: среднее `value` по
 * клеткам квадрата 2×2 вокруг угла, связанным с этой клеткой светом внутри
 * квадрата — без стены и закрытой двери между ними. У двух связанных соседей
 * общий угол поэтому одинаков, и тон переходит из клетки в клетку без шва;
 * через стену связи нет, и граница остаётся резкой. Нераскрытая клетка в
 * среднее не входит: тьма не выдаёт, что за туманом.
 */
function cornerAverage(
  map: TacticalMap, links: Uint8Array, x: number, y: number, cornerX: number, cornerY: number,
  value: (x: number, y: number) => number,
) {
  // Квадрат: 0 — верхний левый, 1 — верхний правый, 2 — нижний левый, 3 — нижний правый.
  const cells: Array<[number, number]> = [[cornerX - 1, cornerY - 1], [cornerX, cornerY - 1], [cornerX - 1, cornerY], [cornerX, cornerY]]
  const present = cells.map(([cx, cy]) => revealedAt(map, cx, cy))
  const link = (cx: number, cy: number, bit: number) => {
    const index = cellIndex(map, cx, cy)
    return index >= 0 && (links[index] & bit) !== 0
  }
  const edges: Array<[number, number, boolean]> = [
    [0, 1, link(cornerX - 1, cornerY - 1, LIGHT_LINK_EAST)],
    [2, 3, link(cornerX - 1, cornerY, LIGHT_LINK_EAST)],
    [0, 2, link(cornerX - 1, cornerY - 1, LIGHT_LINK_SOUTH)],
    [1, 3, link(cornerX, cornerY - 1, LIGHT_LINK_SOUTH)],
  ]
  const start = cells.findIndex(([cx, cy]) => cx === x && cy === y)
  const reached = [false, false, false, false]
  reached[start] = true
  for (let pass = 0; pass < 3; pass += 1) {
    for (const [a, b, open] of edges) {
      if (!open || !present[a] || !present[b]) continue
      if (reached[a] || reached[b]) { reached[a] = true; reached[b] = true }
    }
  }
  let sum = 0
  let count = 0
  for (let index = 0; index < 4; index += 1) {
    if (!reached[index]) continue
    sum += value(cells[index][0], cells[index][1])
    count += 1
  }
  return sum / count
}

/** Цвет заливки как вектор с умноженной прозрачностью: так тона смешиваются без ореола. */
function premultiplied(color: string | null | undefined): [number, number, number, number] {
  const rgba = color ? parseRgba(color) : null
  if (!rgba) return [0, 0, 0, 0]
  const alpha = rgba[3]
  return [rgba[0] * alpha, rgba[1] * alpha, rgba[2] * alpha, alpha]
}

/** Световая заливка зоны; `null` означает нейтральный яркий свет. */
export function zoneLightTreatment(lightLevel: string): string | null {
  const level = String(lightLevel ?? '').trim().toLowerCase()
  if (level === 'dark' || level === 'darkness') return 'rgba(7,9,14,.44)'
  if (level === 'dim' || level === 'low') return 'rgba(24,22,29,.2)'
  if (level === 'bright' || level === 'sunlit') return 'rgba(255,235,177,.08)'
  return null
}

/**
 * Свет ложится поверх пола, стен и предметов, но только в раскрытых клетках.
 * Нераскрытая часть остаётся единым туманом и не выдаёт границы тёмной зоны.
 */
export function drawZoneLighting(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const lights = new Map(scene.map.zones.map((zone) => [zone.id, zoneLightTreatment(zone.lightLevel)]))
  const relief = rockReliefActive(scene)
  // Кромка скалы тонируется как пол рядом: сглаженная кромка срезает угол
  // клетки скалы, и тон тёмной зоны скалы лёг бы на пол квадратом.
  const zoneFor = (cell: TacticalCell) => {
    if (!relief || !isNaturalRockMass(scene.map, cell)) return cell.zone
    for (const [dx, dy] of DITHER_NEIGHBORS) {
      const floor = cellAt(scene.map, cell.x + dx, cell.y + dy)
      if (isRockFloor(floor)) return floor.zone
    }
    return cell.zone
  }
  const map = scene.map
  const size = frame.size
  const links = lightLinksFor(map)
  const treatmentAt = (x: number, y: number) => {
    const cell = cellAt(map, x, y)
    return cell?.revealed ? lights.get(zoneFor(cell)) ?? null : null
  }
  const kinds = new Map(map.zones.map((zone) => [zone.id, zone.kind]))
  const kindAt = (x: number, y: number) => kinds.get(cellAt(map, x, y)?.zone ?? '') ?? ''
  // Смешиваются только зоны одного рода: край навеса над открытым небом резкий.
  const blendsWith = (x: number, y: number, cx: number, cy: number) => (
    passableAt(map, cx, cy) && revealedAt(map, cx, cy) && kindAt(cx, cy) === kindAt(x, y)
  )
  // Зоны, сходящиеся без стены (пещера: штрек и тупик, тропа и зал), меняют
  // тон плавно: углы клетки берут среднее по соседям, связанным светом, и
  // клетка раскладывается полосами, как тьма в `drawLightShading`. Массив
  // кладки и скалы в смесь не входит — у стены тон меняется по стене.
  const steps = size < 12 ? 1 : Math.min(8, Math.max(2, Math.round(size / 6)))
  context.save()
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(map, x, y)
      if (!cell?.revealed) continue
      const treatment = lights.get(zoneFor(cell)) ?? null
      const left = (x - frame.minX) * size
      const top = (y - frame.minY) * size
      let blend = steps > 1 && cell.passable
      if (blend) {
        blend = false
        for (let dy = -1; dy <= 1 && !blend; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if ((dx || dy) && blendsWith(x, y, x + dx, y + dy) && softNeighborOpen(map, x, y, dx, dy) && treatmentAt(x + dx, y + dy) !== treatment) { blend = true; break }
          }
        }
      }
      if (!blend) {
        if (!treatment) continue
        context.fillStyle = treatment
        context.fillRect(left, top, size, size)
        continue
      }
      const own = premultiplied(treatment)
      const vectorAt = (cx: number, cy: number) => (blendsWith(x, y, cx, cy) ? premultiplied(treatmentAt(cx, cy)) : own)
      const corners = ([[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] as const).map(([cornerX, cornerY]) => (
        [0, 1, 2, 3].map((component) => cornerAverage(map, links, x, y, cornerX, cornerY, (cx, cy) => vectorAt(cx, cy)[component]))
      ))
      for (let row = 0; row < steps; row += 1) {
        const y0 = Math.round(top + (row * size) / steps)
        const y1 = Math.round(top + ((row + 1) * size) / steps)
        const v = (row + 0.5) / steps
        for (let column = 0; column < steps; column += 1) {
          const x0 = Math.round(left + (column * size) / steps)
          const x1 = Math.round(left + ((column + 1) * size) / steps)
          const u = (column + 0.5) / steps
          const mix = [0, 1, 2, 3].map((component) => (
            (corners[0][component] * (1 - u) + corners[1][component] * u) * (1 - v)
            + (corners[2][component] * (1 - u) + corners[3][component] * u) * v
          ))
          if (mix[3] < 0.004 || x1 <= x0 || y1 <= y0) continue
          context.fillStyle = `rgba(${Math.round(mix[0] / mix[3])},${Math.round(mix[1] / mix[3])},${Math.round(mix[2] / mix[3])},${Number(mix[3].toFixed(3))})`
          context.fillRect(x0, y0, x1 - x0, y1 - y0)
        }
      }
    }
  }
  context.restore()
}

export type HazardPresentation = {
  kind: 'fire' | 'cold' | 'poison' | 'acid' | 'lightning' | 'arcane' | 'physical'
  label: string
  fill: string
  stroke: string
}

const HAZARD_VISUALS: Record<HazardPresentation['kind'], Omit<HazardPresentation, 'kind' | 'label'>> = {
  fire: { fill: 'rgba(173,57,31,.30)', stroke: 'rgba(244,139,72,.82)' },
  cold: { fill: 'rgba(61,125,153,.28)', stroke: 'rgba(143,207,225,.82)' },
  poison: { fill: 'rgba(87,119,52,.30)', stroke: 'rgba(159,197,91,.82)' },
  acid: { fill: 'rgba(120,137,39,.32)', stroke: 'rgba(204,220,81,.84)' },
  lightning: { fill: 'rgba(119,91,161,.28)', stroke: 'rgba(192,165,235,.84)' },
  arcane: { fill: 'rgba(103,70,143,.28)', stroke: 'rgba(190,145,224,.82)' },
  physical: { fill: 'rgba(126,65,48,.26)', stroke: 'rgba(208,127,94,.78)' },
}

const HAZARD_LABELS: Record<HazardPresentation['kind'], string> = {
  fire: 'Огонь',
  cold: 'Холод',
  poison: 'Яд',
  acid: 'Кислота',
  lightning: 'Молния',
  arcane: 'Магия',
  physical: 'Опасность',
}

/** Тип и приглушённая палитра опасности выводятся из стабильного hazardId. */
export function hazardPresentation(id: string): HazardPresentation {
  const normalized = String(id).toLocaleLowerCase('ru')
  const kind: HazardPresentation['kind'] = /fire|flame|burn|огн|плам/u.test(normalized) ? 'fire'
    : /cold|frost|ice|лед|холод/u.test(normalized) ? 'cold'
      : /poison|toxic|яд/u.test(normalized) ? 'poison'
        : /acid|кисл/u.test(normalized) ? 'acid'
          : /lightning|shock|electric|молн|элект/u.test(normalized) ? 'lightning'
            : /magic|arcane|rune|маг|рун/u.test(normalized) ? 'arcane'
              : 'physical'
  return { kind, label: HAZARD_LABELS[kind], ...HAZARD_VISUALS[kind] }
}

const firstHazardCellCache = new WeakMap<TacticalMap, Map<string, string>>()

function firstHazardCells(map: TacticalMap) {
  const cached = firstHazardCellCache.get(map)
  if (cached) return cached
  const first = new Map<string, string>()
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const id = cellAt(map, x, y)?.hazardId
      if (id && !first.has(id)) first.set(id, `${x},${y}`)
    }
  }
  firstHazardCellCache.set(map, first)
  return first
}

/**
 * Статические признаки клетки поверх фактуры: штрих труднопроходимой
 * местности и цвет/контур/подпись опасности. Они входят в тайловый кэш, потому
 * что меняются только вместе с картой.
 */
// --- рельеф ------------------------------------------------------------------

/**
 * Шаг горизонталей. Правило высоты (преимущество сверху,
 * `highGroundBetween` в `server/rules/tactical-geometry.mjs`) считает от пяти
 * футов, и генератор ставит уступы по пять и десять: каждая линия на доске —
 * граница, за которой высота уже меняет бой.
 */
export const CONTOUR_STEP_FEET = 5
/** Перепад между соседними клетками, который рисуется обрывом. */
export const CLIFF_FEET = 10


/** Стороны клетки: сдвиг к соседу и отрезок стороны в долях клетки. */
const RELIEF_SIDES = [
  { dx: 0, dy: -1, side: 'n', from: [0, 0], to: [1, 0], inward: [0, 1] },
  { dx: 1, dy: 0, side: 'e', from: [1, 0], to: [1, 1], inward: [-1, 0] },
  { dx: 0, dy: 1, side: 's', from: [0, 1], to: [1, 1], inward: [0, -1] },
  { dx: -1, dy: 0, side: 'w', from: [0, 0], to: [0, 1], inward: [1, 0] },
] as const

/**
 * Высота на 2D-доске — языком карты местности, а не подписью в каждой
 * клетке: светотень склона (свет с северо-запада, как на бумажной карте),
 * лёгкая окраска по высоте, линия у подошвы уступа и тень от обрыва
 * там, где соседи расходятся на десять футов и больше. Точное
 * число остаётся в подсказке клетки под курсором. Каждая клетка рисует
 * только внутри себя, поэтому шов тайла линию не режет.
 */
export function drawElevationRelief(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  if (scene.showElevationRelief === false) return
  const frame = tileFrame(scene, tile)
  const size = frame.size
  const map = scene.map
  const contour = Math.max(1, size * 0.036)
  // Светотень и тон высоты — поле, а не клетка (пятый круг отрисовки карт):
  // высота в углу клетки — среднее по соседям угла без обрыва между ними,
  // клетка раскладывается полосами билинейно, а сила тона чуть гуляет по
  // плавному шуму. Квадраты склона на общем плане так не видны; обрыв
  // остаётся резким — через него среднее не берётся.
  const steps = size < 12 ? 1 : Math.min(6, Math.max(2, Math.round(size / 8)))
  const seed = softSeed(`${map.locationId ?? ''}:${map.seed ?? ''}:relief`)
  const shadeStrip = (left: number, top: number, width: number, height: number, elevation: number, slope: number, worldX: number, worldY: number) => {
    const grain = 0.85 + 0.15 * softNoise(seed, worldX / 2.3, worldY / 2.3)
    // Склон к свету светлее, от света темнее: подъём на восток и на юг
    // смотрит на северо-западный свет.
    if (Math.abs(slope) > 1e-3) {
      const strength = Math.min(.13, Math.abs(slope) * .024) * grain
      context.fillStyle = slope > 0 ? `rgba(255,238,204,${strength.toFixed(4)})` : `rgba(22,15,30,${(strength * 1.15).toFixed(4)})`
      context.fillRect(left, top, width, height)
    }
    // Плато без склона узнаётся по тону: выше — теплее и светлее, ниже — темнее.
    if (Math.abs(elevation) > 1e-3) {
      const tint = Math.min(.12, Math.abs(elevation) * .012) * grain
      context.fillStyle = elevation > 0 ? `rgba(255,226,170,${tint.toFixed(4)})` : `rgba(18,24,40,${(tint * 1.3).toFixed(4)})`
      context.fillRect(left, top, width, height)
    }
  }
  context.save()
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(map, x, y)
      if (!cell?.revealed || cell.surface === 'water') continue
      const height = cell.elevation
      // Высота угла: раскрытые соседи угла без воды и без обрыва к этой клетке.
      const corner = (cornerX: number, cornerY: number) => {
        let sum = 0
        let count = 0
        for (const [cx, cy] of [[cornerX - 1, cornerY - 1], [cornerX, cornerY - 1], [cornerX - 1, cornerY], [cornerX, cornerY]]) {
          const other = cellAt(map, cx, cy)
          if (!other?.revealed || other.surface === 'water' || Math.abs(other.elevation - height) >= CLIFF_FEET) continue
          sum += other.elevation
          count += 1
        }
        return count ? sum / count : height
      }
      const corners = [corner(x, y), corner(x + 1, y), corner(x, y + 1), corner(x + 1, y + 1)]
      const left = (x - frame.minX) * size
      const top = (y - frame.minY) * size
      if (corners.every((value) => value === height)) {
        if (height !== 0) shadeStrip(left, top, size, size, height, 0, x + 0.5, y + 0.5)
      } else {
        for (let row = 0; row < steps; row += 1) {
          const y0 = Math.round(top + (row * size) / steps)
          const y1 = Math.round(top + ((row + 1) * size) / steps)
          const v = (row + 0.5) / steps
          for (let column = 0; column < steps; column += 1) {
            const x0 = Math.round(left + (column * size) / steps)
            const x1 = Math.round(left + ((column + 1) * size) / steps)
            if (x1 <= x0 || y1 <= y0) continue
            const u = (column + 0.5) / steps
            const elevation = (corners[0] * (1 - u) + corners[1] * u) * (1 - v) + (corners[2] * (1 - u) + corners[3] * u) * v
            const slope = (corners[1] - corners[0]) * (1 - v) + (corners[3] - corners[2]) * v
              + (corners[2] - corners[0]) * (1 - u) + (corners[3] - corners[1]) * u
            shadeStrip(x0, y0, x1 - x0, y1 - y0, elevation, slope, x + u, y + v)
          }
        }
      }
      for (const side of RELIEF_SIDES) {
        const other = cellAt(map, x + side.dx, y + side.dy)
        // Берега уже получили свой переход. Из тумана высоту не выводим.
        if (!other?.revealed || other.surface === 'water') continue
        const drop = height - other.elevation
        const steep = Math.abs(drop) >= CLIFF_FEET
        if (!steep && Math.floor(height / CONTOUR_STEP_FEET) === Math.floor(other.elevation / CONTOUR_STEP_FEET)) continue
        const higher = drop > 0
        if (higher && !steep) continue
        if (steep && !higher && context.createLinearGradient) {
          drawShadowBand(context, '#221a16', left, top, size, side.side, 0.33, 0.52)
        }
        const width = steep && !higher ? contour * 1.65 : contour
        // Линия лежит внутри своей клетки на полширины от стороны.
        const offsetX = side.inward[0] * width / 2, offsetY = side.inward[1] * width / 2
        const x0 = left + side.from[0] * size + offsetX, y0 = top + side.from[1] * size + offsetY
        const x1 = left + side.to[0] * size + offsetX, y1 = top + side.to[1] * size + offsetY
        context.lineWidth = width
        context.strokeStyle = higher ? 'rgba(215,187,131,.27)' : steep ? 'rgba(34,22,13,.72)' : 'rgba(46,31,19,.46)'
        context.beginPath()
        context.moveTo(x0, y0)
        context.lineTo(x1, y1)
        context.stroke()
      }
    }
  }
  context.restore()
}

export function drawCellFeatures(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  const size = frame.size
  const firstHazards = firstHazardCells(scene.map)
  const map = scene.map
  // Тон трудной местности — пятно, а не квадрат (пятый круг отрисовки карт):
  // доля трудных клеток раскладывается билинейно по центрам соседей, поэтому
  // в середине трудной клетки тон полный, к лёгкой соседке гаснет к нулю, а
  // заросль из нескольких клеток читается одним пятном. Точную клетку
  // по-прежнему называет штрих в углу.
  const difficult = (other: TacticalCell | null) => (other?.revealed && other.passable && other.moveCost > 1 ? 1 : 0)
  const steps = size < 12 ? 1 : Math.min(6, Math.max(2, Math.round(size / 8)))
  context.save()
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(map, x, y)
      if (!cell?.revealed) continue
      const left = (x - frame.minX) * size
      const top = (y - frame.minY) * size
      if (cell.passable) {
        const near = softNeighborhood(map, x, y, difficult, 0)
        if (near.some(Boolean)) {
          context.fillStyle = 'rgba(47,37,29,.10)'
          if (near.every(Boolean) || steps === 1) {
            if (near[4]) context.fillRect(left, top, size, size)
          } else {
            for (let row = 0; row < steps; row += 1) {
              const y0 = Math.round(top + (row * size) / steps)
              const y1 = Math.round(top + ((row + 1) * size) / steps)
              for (let column = 0; column < steps; column += 1) {
                const x0 = Math.round(left + (column * size) / steps)
                const x1 = Math.round(left + ((column + 1) * size) / steps)
                const share = softCoverage((index) => near[index], (column + 0.5) / steps, (row + 0.5) / steps)
                if (share < 0.02 || x1 <= x0 || y1 <= y0) continue
                context.globalAlpha = share
                context.fillRect(x0, y0, x1 - x0, y1 - y0)
              }
            }
            context.globalAlpha = 1
          }
        }
      }
      if (cell.passable && cell.moveCost > 1) {
        // Штрихи отмечают цену шага в углу, оставляя видимой фактуру клетки.
        context.strokeStyle = 'rgba(227,204,157,.48)'
        context.lineWidth = Math.max(1, size / 37)
        context.beginPath()
        context.moveTo(left + size * .10, top + size * .84)
        context.lineTo(left + size * .22, top + size * .72)
        context.moveTo(left + size * .22, top + size * .88)
        context.lineTo(left + size * .34, top + size * .76)
        context.stroke()
      }
      if (!cell.hazardId) continue
      const visual = hazardPresentation(cell.hazardId)
      context.fillStyle = visual.fill
      context.fillRect(left, top, size, size)
      context.strokeStyle = visual.stroke
      context.lineWidth = Math.max(1, size / 18)
      context.setLineDash([Math.max(2, size / 6), Math.max(2, size / 10)])
      context.strokeRect(left + size / 20, top + size / 20, size - size / 10, size - size / 10)
      context.setLineDash([])
      if (size >= 24 && firstHazards.get(cell.hazardId) === `${x},${y}`) {
        context.fillStyle = visual.stroke
        context.font = `700 ${Math.max(7, Math.min(11, size / 4))}px 'Alegreya Sans', sans-serif`
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        context.fillText(visual.label.toLocaleUpperCase('ru'), left + size / 2, top + size / 2, size * 0.88)
      }
    }
  }
  context.restore()
}

/** Слой 7: туман войны по `revealed`. */
export function drawFog(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const frame = tileFrame(scene, tile)
  context.fillStyle = scene.palette.fog
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    for (let x = frame.minX; x <= frame.maxX; x += 1) {
      const cell = cellAt(scene.map, x, y)
      if (!cell || cell.revealed) continue
      context.fillRect((x - frame.minX) * frame.size, (y - frame.minY) * frame.size, frame.size, frame.size)
    }
  }
}

/**
 * Местность одного тайла целиком. Начало координат контекста — левый верхний
 * угол тайла, поэтому функция одинаково годится и для offscreen-тайла, и для
 * прямой отрисовки.
 */
export function drawTerrainTile(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  const painted = scene.artMode === 'map' && Boolean(scene.art)
  drawZoneBackground(context, scene, tile)
  drawFloorTiles(context, scene, tile)
  if (!painted) drawDecals(context, scene, tile)
  drawElevationRelief(context, scene, tile)
  drawEdgeSegments(context, scene, tile)
  drawProps(context, scene, tile)
  // Слой света — единственное, что снимает настройка зрителя. Туман войны
  // ниже по списку и рисуется всегда: он не украшение, а правило видимости.
  if (scene.lighting !== false && !painted) drawLightShading(context, scene, tile)
  else drawZoneLighting(context, scene, tile)
  drawRuinWalls(context, scene, tile)
  drawCellFeatures(context, scene, tile)
  if (scene.lighting !== false && !painted) drawMapVignette(context, scene, tile)
  drawGrid(context, scene, tile)
  drawFog(context, scene, tile)
}

/** Затемнение к краям карты: в центре ноль, в углах — эта непрозрачность. */
export const MAP_VIGNETTE_ALPHA = 0.32

/**
 * Виньетка листа (этап Д4): карта темнеет к краям, как печатная боевая карта,
 * и взгляд сам уходит к середине. Градиент задан в координатах всей карты,
 * поэтому тайлы сходятся без шва. Ложится под сетку и туман: сетка остаётся
 * ровной, а туман — единым правилом видимости.
 */
function drawMapVignette(context: BoardContext2D, scene: BoardScene, tile: BoardTile) {
  if (typeof context.createRadialGradient !== 'function') return
  const frame = tileFrame(scene, tile)
  const size = frame.size
  const centerX = (scene.map.width / 2 - frame.minX) * size
  const centerY = (scene.map.height / 2 - frame.minY) * size
  const outer = (Math.hypot(scene.map.width, scene.map.height) / 2) * size
  const inner = Math.min(scene.map.width, scene.map.height) * 0.34 * size
  const gradient = context.createRadialGradient(centerX, centerY, inner, centerX, centerY, outer)
  gradient.addColorStop(0, colorWithAlpha(scene.palette.lightShadow, 0))
  gradient.addColorStop(1, colorWithAlpha(scene.palette.lightShadow, MAP_VIGNETTE_ALPHA))
  context.globalAlpha = 1
  context.fillStyle = gradient
  // Только по клеткам карты: у неровной карты за её краем тайл прозрачен.
  for (let y = frame.minY; y <= frame.maxY; y += 1) {
    let runStart = -1
    for (let x = frame.minX; x <= frame.maxX + 1; x += 1) {
      const inside = x <= frame.maxX && Boolean(cellAt(scene.map, x, y))
      if (inside && runStart < 0) runStart = x
      if (!inside && runStart >= 0) {
        context.fillRect((runStart - frame.minX) * size, (y - frame.minY) * size, (x - runStart) * size, size)
        runStart = -1
      }
    }
  }
}

// --- динамический слой поверх местности ----------------------------------

/** Единая точка подключения анимированных и длящихся эффектов к доске. */
export type BoardEffectRenderer = (context: BoardContext2D, scene: BoardScene) => void

export type BoardAreaEffect = {
  id?: string
  cells?: readonly { x: number; y: number }[]
  center?: { x: number; y: number }
  radiusFeet?: number
  areaSideFeet?: number
  areaShape?: AreaShape
  geometryVersion?: AreaGeometryVersion
  gridOrigin?: AreaPoint
  spellId?: string
  label?: string
  sourceActor?: string
  ownerLabel?: string
  concentration?: boolean
  difficultTerrain?: boolean
}

export function boardAreaEffectCells(effect: BoardAreaEffect, map?: TacticalMap) {
  if (effect.cells?.length) return effect.cells
  if (!effect.center) return []
  const sizeFeet = Math.max(0, Number(effect.radiusFeet) || 0)
  if (sizeFeet === 0) return [effect.center]
  return areaCells({
    shape: effect.areaShape ?? 'sphere',
    origin: effect.center,
    target: effect.center,
    ...(effect.geometryVersion ? { geometryVersion: effect.geometryVersion } : {}),
    ...(effect.gridOrigin ? { gridOrigin: effect.gridOrigin } : {}),
    sizeFeet,
    ...(effect.areaSideFeet ? { sideFeet: effect.areaSideFeet } : {}),
    ...(map ? {
      bounds: { minX: 0, minY: 0, maxX: map.width - 1, maxY: map.height - 1 },
      isWalkable: (point) => Boolean(cellAt(map, point.x, point.y)),
    } : {}),
  })
}

/**
 * Динамическая штриховка для активных областей заклинаний. В отличие от
 * `moveCost` в тайловом кэше эти клетки меняются событиями боя, поэтому
 * рисуются через общий effect pipeline на каждом обновлении состояния.
 */
export function drawDifficultTerrainEffects(
  context: BoardContext2D,
  scene: BoardScene,
  effects: readonly BoardAreaEffect[],
) {
  const size = scene.cellSize
  const unique = new Map<string, { x: number; y: number }>()
  for (const effect of effects) {
    for (const point of boardAreaEffectCells(effect, scene.map)) unique.set(`${point.x},${point.y}`, point)
  }
  context.fillStyle = 'rgba(103,73,44,.22)'
  context.strokeStyle = 'rgba(244,205,132,.62)'
  context.lineWidth = Math.max(1, size / 24)
  for (const point of unique.values()) {
    if (!cellAt(scene.map, point.x, point.y)?.revealed) continue
    const left = point.x * size
    const top = point.y * size
    context.fillRect(left, top, size, size)
    context.beginPath()
    for (let offset = -size; offset < size * 2; offset += Math.max(5, size / 4)) {
      const from = Math.max(0, offset)
      const to = Math.min(size, offset + size)
      context.moveTo(left + from, top + (size - (from - offset)))
      context.lineTo(left + to, top + (size - (to - offset)))
    }
    context.stroke()
    context.setLineDash([Math.max(2, size / 5), Math.max(2, size / 9)])
    context.strokeRect(left + size / 18, top + size / 18, size - size / 9, size - size / 9)
    context.setLineDash([])
  }
}

type LingeringSpellVisual = {
  fill: string
  stroke: string
  label: string
}

function lingeringSpellVisual(effect: BoardAreaEffect): LingeringSpellVisual {
  const signature = `${effect.spellId ?? ''} ${effect.label ?? ''}`.toLocaleLowerCase('ru')
  if (/web|паутин/u.test(signature)) {
    return { fill: 'rgba(122,106,142,.16)', stroke: 'rgba(203,184,221,.78)', label: effect.label || 'Паутина' }
  }
  if (/ice|лед|cold|холод/u.test(signature)) {
    return { fill: 'rgba(82,126,145,.18)', stroke: 'rgba(159,207,221,.8)', label: effect.label || 'Ледяная область' }
  }
  if (/hypnotic|гипно|charm|очар/u.test(signature)) {
    return { fill: 'rgba(143,94,139,.16)', stroke: 'rgba(221,166,211,.8)', label: effect.label || 'Гипнотический узор' }
  }
  if (/fire|огн|flame|плам/u.test(signature)) {
    return { fill: 'rgba(153,83,50,.17)', stroke: 'rgba(231,157,102,.82)', label: effect.label || 'Огненная область' }
  }
  return { fill: 'rgba(97,113,128,.15)', stroke: 'rgba(190,202,207,.72)', label: effect.label || 'Длящийся эффект' }
}

/**
 * Контуры событийных областей заклинаний. Каждая область сохраняет собственный
 * цвет, подпись владельца и знак концентрации, поэтому две наложенные зоны не
 * превращаются в одну безымянную штриховку. Геометрию даёт общий `areaCells`.
 */
export function drawLingeringSpellEffects(
  context: BoardContext2D,
  scene: BoardScene,
  effects: readonly BoardAreaEffect[],
) {
  drawDifficultTerrainEffects(context, scene, effects.filter((effect) => effect.difficultTerrain))
  const size = scene.cellSize
  for (const effect of effects) {
    const visual = lingeringSpellVisual(effect)
    const cells = boardAreaEffectCells(effect, scene.map)
      .filter((point) => cellAt(scene.map, point.x, point.y)?.revealed)
    if (!cells.length) continue
    const occupied = new Set(cells.map((point) => `${point.x},${point.y}`))
    context.fillStyle = visual.fill
    for (const point of cells) context.fillRect(point.x * size, point.y * size, size, size)

    context.beginPath()
    for (const point of cells) {
      const left = point.x * size
      const top = point.y * size
      if (!occupied.has(`${point.x},${point.y - 1}`)) {
        context.moveTo(left, top)
        context.lineTo(left + size, top)
      }
      if (!occupied.has(`${point.x + 1},${point.y}`)) {
        context.moveTo(left + size, top)
        context.lineTo(left + size, top + size)
      }
      if (!occupied.has(`${point.x},${point.y + 1}`)) {
        context.moveTo(left + size, top + size)
        context.lineTo(left, top + size)
      }
      if (!occupied.has(`${point.x - 1},${point.y}`)) {
        context.moveTo(left, top + size)
        context.lineTo(left, top)
      }
    }
    context.strokeStyle = visual.stroke
    context.lineWidth = Math.max(2, size / 15)
    context.setLineDash([Math.max(4, size / 3), Math.max(3, size / 7)])
    context.stroke()
    context.setLineDash([])

    if (size < 20) continue
    const anchor = cells.find((point) => point.x === effect.center?.x && point.y === effect.center?.y) ?? cells[0]
    const owner = String(effect.ownerLabel ?? effect.sourceActor ?? '').trim()
    const heading = `${visual.label}${effect.concentration ? ' · К' : ''}`.toLocaleUpperCase('ru')
    const x = (anchor.x + .5) * size
    const y = (anchor.y + .5) * size
    context.fillStyle = visual.stroke
    context.font = `800 ${Math.max(7, Math.min(11, size / 4.2))}px 'Alegreya Sans', sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(heading, x, y - (owner ? size * .1 : 0), size * 1.8)
    if (owner) {
      context.font = `600 ${Math.max(6, Math.min(9, size / 5))}px 'Alegreya Sans', sans-serif`
      context.fillText(`Источник: ${owner}`, x, y + size * .15, size * 1.8)
    }
  }
}

export function drawBoardEffects(
  context: BoardContext2D,
  scene: BoardScene,
  renderers: readonly BoardEffectRenderer[],
) {
  for (const render of renderers) {
    context.save()
    render(context, scene)
    context.restore()
  }
}

/**
 * Массовые подсветки. В DOM они дали бы узел на каждую клетку карты — ровно то,
 * от чего уходит этап M1, — поэтому рисуются на холсте. Точечные состояния
 * (маршрут, цель, область команды) остаются DOM-узлами вместе с доступностью.
 */
/*
 * Ковровый слой «сюда не дойти» отсюда убран намеренно. Он рисовал красноватый
 * × на каждой недостижимой клетке карты разом — то есть почти на всей карте, —
 * и владелец справедливо назвал это «крестики загораживают обзор». Это тот же
 * разбор, что и у решения UI-001 (`docs/manual-review-findings.md`): постоянная
 * подсветка снята, объяснение приходит по наведению. Отказ рисуется теперь
 * одной клеткой под курсором в разметке доски (`.board-cell.move-unavailable`
 * в `src/TacticalBoard.tsx`) — там же, где уже посчитаны маршрут и причина.
 */
export type BoardOverlayKind = 'command-range' | 'command-out-of-range'
export type BoardOverlayCell = { x: number; y: number; kind: BoardOverlayKind }

export function drawBoardOverlay(context: BoardContext2D, scene: BoardScene, cells: readonly BoardOverlayCell[]) {
  const size = scene.cellSize
  context.save()
  for (const item of cells) {
    const left = item.x * size
    const top = item.y * size
    if (item.kind === 'command-out-of-range') {
      context.fillStyle = 'rgba(9,8,7,.34)'
      context.fillRect(left, top, size, size)
      continue
    }
    context.strokeStyle = 'rgba(225,166,84,.34)'
    context.lineWidth = Math.max(1, size / 26)
    context.strokeRect(left + size / 24, top + size / 24, size - size / 12, size - size / 12)
  }
  context.restore()
}

// --- печатные оверлеи карты ---------------------------------------------

export type RoomLabelPlacement = { zoneId: string; label: string; x: number; y: number; revealedCells: number }

type ZoneBounds = { minX: number; minY: number; maxX: number; maxY: number; revealedCells: number }

/**
 * Декодированная карта на клиенте неизменяема: раскрытие приходит дельтой и
 * даёт новый объект (`sceneTacticalMap` в `src/tactical-map-client.ts`).
 * Поэтому границы зон считаются один раз на карту, а не на каждый кадр: слой
 * подписей рисуется вне тайлового кэша и переживает каждый пан и зум.
 */
const roomLabelCache = new WeakMap<TacticalMap, RoomLabelPlacement[]>()

/**
 * Центры подписей только по уже раскрытым клеткам. Само наличие подписи в
 * `map.overlays` не даёт права показать название комнаты сквозь туман.
 */
export function revealedRoomLabelPlacements(map: TacticalMap): RoomLabelPlacement[] {
  const cached = roomLabelCache.get(map)
  if (cached) return cached
  // Один проход по карте на все подписи сразу: по проходу на подпись — это
  // ширина × высота × число комнат на каждый вызов.
  const wanted = new Map(map.overlays.roomLabels.map((entry) => [entry.zoneId, entry.label]))
  const bounds = new Map<string, ZoneBounds>()
  const zoneCells = new Map<string, Array<{ x: number; y: number }>>()
  if (wanted.size) {
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const cell = cellAt(map, x, y)
        if (!cell?.revealed || !wanted.has(cell.zone)) continue
        const list = zoneCells.get(cell.zone)
        if (list) list.push({ x, y })
        else zoneCells.set(cell.zone, [{ x, y }])
        const own = bounds.get(cell.zone)
        if (!own) bounds.set(cell.zone, { minX: x, minY: y, maxX: x, maxY: y, revealedCells: 1 })
        else {
          own.minX = Math.min(own.minX, x)
          own.minY = Math.min(own.minY, y)
          own.maxX = Math.max(own.maxX, x)
          own.maxY = Math.max(own.maxY, y)
          own.revealedCells += 1
        }
      }
    }
  }
  const placements: RoomLabelPlacement[] = []
  for (const entry of map.overlays.roomLabels) {
    const own = bounds.get(entry.zoneId)
    if (!own || !entry.label.trim()) continue
    const anchor = labelAnchor(map, entry.zoneId, own, zoneCells.get(entry.zoneId) ?? [])
    placements.push({
      zoneId: entry.zoneId,
      label: entry.label,
      x: anchor.x,
      y: anchor.y,
      revealedCells: own.revealedCells,
    })
  }
  roomLabelCache.set(map, placements)
  return placements
}

/**
 * Точка подписи зоны. Центр рамки годится для прямоугольной комнаты, но у
 * двора-кольца вокруг дома он падает на сам дом: «Участок» печатался поверх
 * кладовой. Если центр не принадлежит зоне, подпись встаёт на ближайшую к
 * нему клетку зоны — сначала среди клеток, со всех сторон окружённых своей
 * зоной, чтобы надпись не липла к стене.
 */
function labelAnchor(map: TacticalMap, zoneId: string, own: ZoneBounds, cells: Array<{ x: number; y: number }>) {
  const centerX = (own.minX + own.maxX + 1) / 2
  const centerY = (own.minY + own.maxY + 1) / 2
  if (cellAt(map, Math.floor(centerX), Math.floor(centerY))?.zone === zoneId || !cells.length) return { x: centerX, y: centerY }
  const inZone = (x: number, y: number) => cellAt(map, x, y)?.zone === zoneId
  const open = cells.filter((cell) => inZone(cell.x + 1, cell.y) && inZone(cell.x - 1, cell.y) && inZone(cell.x, cell.y + 1) && inZone(cell.x, cell.y - 1))
  let best = (open.length ? open : cells)[0]
  let bestDistance = Number.POSITIVE_INFINITY
  for (const cell of open.length ? open : cells) {
    const distance = Math.hypot(cell.x + 0.5 - centerX, cell.y + 0.5 - centerY)
    if (distance < bestDistance) {
      best = cell
      bestDistance = distance
    }
  }
  return { x: best.x + 0.5, y: best.y + 0.5 }
}

function drawCompass(context: BoardContext2D, scene: BoardScene) {
  const size = scene.cellSize
  const width = scene.map.width * size
  const radius = Math.max(7, Math.min(size * 0.62, width * 0.07))
  const centerX = Math.max(radius + 3, width - radius - size * 0.55)
  const centerY = radius + size * 0.68
  context.save()
  context.fillStyle = 'rgba(232,214,174,.82)'
  context.beginPath()
  context.arc(centerX, centerY, radius * 1.12, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = 'rgba(48,39,29,.84)'
  context.lineWidth = Math.max(1, size / 20)
  context.beginPath()
  context.moveTo(centerX, centerY - radius)
  context.lineTo(centerX + radius * 0.23, centerY)
  context.lineTo(centerX, centerY + radius)
  context.lineTo(centerX - radius * 0.23, centerY)
  context.closePath()
  context.stroke()
  context.fillStyle = '#30271d'
  context.font = `700 ${Math.max(8, radius * 0.72)}px Alegreya, Georgia, serif`
  context.textAlign = 'center'
  context.textBaseline = 'bottom'
  context.fillText('С', centerX, centerY - radius * 1.02)
  context.restore()
}

function drawScaleBar(context: BoardContext2D, scene: BoardScene) {
  const size = scene.cellSize
  const mapWidth = scene.map.width * size
  const mapHeight = scene.map.height * size
  const cells = Math.max(1, Math.min(4, scene.map.width - 2))
  const segment = Math.max(5, Math.min(size, mapWidth / (cells + 2)))
  const barWidth = cells * segment
  const left = Math.max(3, size * 0.7)
  const top = Math.max(size, mapHeight - size * 1.35)
  const barHeight = Math.max(3, size * 0.13)
  context.save()
  for (let index = 0; index < cells; index += 1) {
    context.fillStyle = index % 2 === 0 ? '#30271d' : 'rgba(232,214,174,.92)'
    context.fillRect(left + index * segment, top, segment, barHeight)
  }
  context.strokeStyle = 'rgba(48,39,29,.9)'
  context.lineWidth = Math.max(1, size / 28)
  context.strokeRect(left, top, barWidth, barHeight)
  context.fillStyle = '#30271d'
  context.font = `700 ${Math.max(7, Math.min(12, size * 0.25))}px 'Alegreya Sans', sans-serif`
  context.textAlign = 'left'
  context.textBaseline = 'bottom'
  context.fillText(`${cells * 5} футов`, left, top - Math.max(2, size * 0.08))
  context.restore()
}

function drawRoomLabels(context: BoardContext2D, scene: BoardScene) {
  const size = scene.cellSize
  const fontSize = Math.max(8, Math.min(18, size * 0.36))
  context.save()
  context.font = `600 ${fontSize}px Alegreya, Georgia, serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  for (const entry of revealedRoomLabelPlacements(scene.map)) {
    const x = entry.x * size
    const y = entry.y * size
    const width = Math.min(scene.map.width * size * 0.45, Math.max(size * 1.7, entry.label.length * fontSize * 0.58))
    context.fillStyle = 'rgba(238,221,184,.72)'
    context.fillRect(x - width / 2, y - fontSize * 0.75, width, fontSize * 1.5)
    context.fillStyle = '#34291e'
    context.fillText(entry.label, x, y, Math.max(size, width - size * 0.22))
  }
  context.restore()
}

/**
 * Порог зума для подписей зон (`docs/multilevel-map-plan.md`, 7.4). Совпадает
 * с порогом полной прорисовки предметов, и это не совпадение: там, где предмет
 * уже читается рисунком, помещение читается своей обстановкой, и подпись
 * поверх пола становится помехой. Считается, как и все пороги доски, в
 * пикселях холста.
 */
export const ZONE_LABEL_MAX_CELL_PIXELS = PROP_FULL_DETAIL_CELL_PIXELS

/**
 * Доля клеток зоны, которую надо раскрыть, чтобы подпись появилась. Половина —
 * самое простое правило из двух, предложенных планом: один проход по карте,
 * никакой отдельной геометрии центроида, и оно честно молчит, пока комната
 * разведана только с порога.
 */
export const ZONE_LABEL_REVEALED_SHARE = 0.5

export type ZoneLabelPlacement = { zoneId: string; label: string; x: number; y: number }

const zoneLabelCache = new WeakMap<TacticalMap, ZoneLabelPlacement[]>()

/**
 * Подписи зон в центре масс раскрытых клеток. Считаются один раз на карту:
 * декодированная карта на клиенте неизменяема, а слой подписей переживает
 * каждый пан и зум (тот же довод, что у `revealedRoomLabelPlacements`).
 *
 * Зоны, у которых уже есть печатная подпись комнаты, пропускаются: два
 * названия одного помещения друг на друге — это не читаемость, а каша.
 */
export function revealedZoneLabelPlacements(map: TacticalMap): ZoneLabelPlacement[] {
  const cached = zoneLabelCache.get(map)
  if (cached) return cached
  const printed = new Set(map.overlays.roomLabels.map((entry) => entry.zoneId))
  const wanted = new Map(map.zones
    .filter((zone) => zone.label.trim() && !printed.has(zone.id))
    .map((zone) => [zone.id, zone.label]))
  const totals = new Map<string, { cells: number; revealed: number; sumX: number; sumY: number }>()
  if (wanted.size) {
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const cell = cellAt(map, x, y)
        if (!cell || !wanted.has(cell.zone)) continue
        const own = totals.get(cell.zone) ?? { cells: 0, revealed: 0, sumX: 0, sumY: 0 }
        own.cells += 1
        if (cell.revealed) {
          own.revealed += 1
          own.sumX += x + 0.5
          own.sumY += y + 0.5
        }
        totals.set(cell.zone, own)
      }
    }
  }
  const placements: ZoneLabelPlacement[] = []
  for (const [zoneId, label] of wanted) {
    const own = totals.get(zoneId)
    if (!own || !own.revealed || own.revealed < own.cells * ZONE_LABEL_REVEALED_SHARE) continue
    placements.push({ zoneId, label, x: own.sumX / own.revealed, y: own.sumY / own.revealed })
  }
  zoneLabelCache.set(map, placements)
  return placements
}

/** Подписи зон полупрозрачной плашкой: только на среднем и дальнем плане. */
function drawZoneLabels(context: BoardContext2D, scene: BoardScene) {
  const size = scene.cellSize
  const fontSize = Math.max(7, Math.min(13, size * 0.62))
  context.save()
  context.font = `600 ${fontSize}px Alegreya, Georgia, serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  for (const entry of revealedZoneLabelPlacements(scene.map)) {
    const x = entry.x * size
    const y = entry.y * size
    const width = Math.max(size * 2, entry.label.length * fontSize * 0.56)
    context.globalAlpha = 0.62
    context.fillStyle = '#1d1811'
    context.fillRect(x - width / 2, y - fontSize * 0.8, width, fontSize * 1.6)
    context.globalAlpha = 0.92
    context.fillStyle = '#efe0c2'
    context.fillText(entry.label, x, y, width - fontSize * 0.4)
  }
  context.globalAlpha = 1
  context.restore()
}

/**
 * Слой печатной карты: координатная рамка обязательна, остальные элементы
 * следуют флагам серверного контракта. Подписи зон живут здесь же, а не в
 * кадре: слой рисуется поверх тайлов одним проходом и кэшируется вместе с
 * ними — на каждый кадр приходится только сама отрисовка текста.
 */
export function drawMapDecorations(context: BoardContext2D, scene: BoardScene) {
  if (scene.map.overlays.roomLabels.length) drawRoomLabels(context, scene)
  if (scene.cellSize < ZONE_LABEL_MAX_CELL_PIXELS) drawZoneLabels(context, scene)
  if (scene.map.overlays.compass) drawCompass(context, scene)
  if (scene.map.overlays.scaleBar) drawScaleBar(context, scene)
}

// --- кэш тайлов ----------------------------------------------------------

export type TileSurface = { canvas: unknown; context: BoardContext2D }
export type TileCacheEntry = { key: string; tileX: number; tileY: number; surface: TileSurface; usedAt: number }
export type TileCache = { limit: number; clock: number; entries: Map<string, TileCacheEntry> }

export function createTileCache(limit = DEFAULT_TILE_CACHE_LIMIT): TileCache {
  return { limit: Math.max(1, limit), clock: 0, entries: new Map() }
}

/**
 * Приводит кэш в соответствие видимым тайлам: недостающие рисует, лишние
 * вытесняет по давности. Возвращает, что именно пришлось перерисовать — на этом
 * держится проверка «кадр без изменений не перерисовывает ни одного тайла».
 */
export function syncTileCache(
  cache: TileCache,
  scene: BoardScene,
  tiles: readonly BoardTile[],
  createSurface: (size: number) => TileSurface,
): { entries: TileCacheEntry[]; drawn: string[]; reused: string[] } {
  const size = TILE_CELLS * scene.cellSize
  const drawn: string[] = []
  const reused: string[] = []
  const entries: TileCacheEntry[] = []
  const wanted = new Set<string>()
  for (const tile of tiles) {
    const key = tileKey(scene, tile)
    wanted.add(key)
    let entry = cache.entries.get(key)
    if (entry) {
      reused.push(key)
    } else {
      // Прежний ключ того же тайла уже неактуален: держать его — значит
      // занимать место в кэше мусором.
      for (const [otherKey, other] of cache.entries) {
        if (other.tileX === tile.tileX && other.tileY === tile.tileY) cache.entries.delete(otherKey)
      }
      const surface = createSurface(size)
      surface.context.clearRect(0, 0, size, size)
      drawTerrainTile(surface.context, scene, tile)
      entry = { key, tileX: tile.tileX, tileY: tile.tileY, surface, usedAt: 0 }
      cache.entries.set(key, entry)
      drawn.push(key)
    }
    cache.clock += 1
    entry.usedAt = cache.clock
    entries.push(entry)
  }
  while (cache.entries.size > cache.limit) {
    let oldestKey: string | null = null
    let oldestUse = Number.POSITIVE_INFINITY
    for (const [key, entry] of cache.entries) {
      if (wanted.has(key) || entry.usedAt >= oldestUse) continue
      oldestKey = key
      oldestUse = entry.usedAt
    }
    if (!oldestKey) break
    cache.entries.delete(oldestKey)
  }
  return { entries, drawn, reused }
}
