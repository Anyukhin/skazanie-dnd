import * as THREE from 'three'

import { cellAt } from './tactical-map-client'
import { terrainHeightAt } from './board3d-terrain'
import { createMasonryDressing, masonryStyleFor, MASONRY_COLORS, type MasonryRun } from './board3d-masonry'
import { landscapeModelsOf, pickLandscapeVariant, type LandscapeKit, type LandscapeModel } from './landscape-model-assets'
import { structuralInstance, structuralTemplate, type StructuralModelAssets, type StructuralRole } from './board3d-structural'
import type { TacticalCell, TacticalMap, TacticalProp } from './types'

/**
 * Объёмная местность доски в духе настольных диорам (TaleSpire): пол
 * плитками с фаской, вода над опущенным дном, скалы на непроходимых клетках и
 * трава. Только представление: клетки, проходимость и высоты берутся из той же
 * TacticalMap, что и у правил, ничего нового модуль не решает.
 */

export type LandscapeDetail = 'full' | 'reduced' | 'minimal'

/** Ширина фаски плитки и глубина шва между соседями, в клетках. */
export const TILE_BEVEL = .045
export const TILE_SEAM_DEPTH = .035
/** Наибольший подъём плитки над уровнем клетки: меньше лифта оверлеев (.022). */
export const TILE_JITTER = .012
/** Дно водоёма и уровень воды относительно клетки. */
export const WATER_BED_DEPTH = .24
export const WATER_SURFACE_DEPTH = .07
/** Ширина берегового откоса внутри клетки воды. */
export const WATER_BANK_INSET = .2

// Размытый переход нужен только между открытыми покрытиями земли. Камень,
// дерево и туман не получают лишних проверок и цветовых примесей.
const SOIL_TRANSITION_MATERIALS = new Set(['grass', 'earth', 'sand'])

/** Детерминированный шум клетки: тот же рисунок при каждой пересборке. */
/** Плавный шум: билинейная смесь значений решётки — пятна размером в несколько клеток. */
export function smoothNoise(x: number, y: number, salt = 0): number {
  const x0 = Math.floor(x), y0 = Math.floor(y)
  const fx = x - x0, fy = y - y0
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy)
  const a = cellNoise(x0, y0, salt), b = cellNoise(x0 + 1, y0, salt)
  const c = cellNoise(x0, y0 + 1, salt), d = cellNoise(x0 + 1, y0 + 1, salt)
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy
}

export function cellNoise(x: number, y: number, salt = 0): number {
  const value = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453
  return value - Math.floor(value)
}

function isWaterCell(map: TacticalMap, x: number, y: number) {
  const cell = cellAt(map, x, y)
  return Boolean(cell?.revealed && cell.surface === 'water')
}

function waterShallowsZones(map: TacticalMap) {
  return new Set(map.zones.filter((zone) => zone.floor === 'shallows').map((zone) => zone.id))
}

function zoneKindAt(map: TacticalMap, zoneId: string) {
  return zoneId ? map.zones.find((zone) => zone.id === zoneId)?.kind ?? 'exterior' : 'exterior'
}

function isSolidCell(map: TacticalMap, x: number, y: number) {
  const cell = cellAt(map, x, y)
  return Boolean(cell?.revealed && !cell.passable && cell.surface !== 'water')
}

/**
 * Клетка лавы: раскрытая, с опасностью `*lava*` (у рисованных карт — `lava-fire`).
 * Для правил это огонь и непроходимость; в 3D вместо валунов — светящийся разлом.
 */
export function isLavaCell(map: TacticalMap, x: number, y: number): boolean {
  const cell = cellAt(map, x, y)
  return Boolean(cell?.revealed && /lava/iu.test(cell.hazardId ?? ''))
}

/**
 * Стена дома тонкая: с одной стороны помещение, с другой — улица. Порода
 * пещеры тоже граничит с «помещением» (зоны пещеры interior), но снаружи у неё
 * только камень. Поэтому кладка — касание и помещения, и проходимой клетки
 * снаружи (по диагонали тоже: угол дома касается их только вершиной).
 */
function touchesInterior(map: TacticalMap, x: number, y: number) {
  let interior = false, exterior = false
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    const cell = cellAt(map, x + dx, y + dy)
    if (!cell?.revealed || !cell.passable) continue
    if (zoneKindAt(map, cell.zone) === 'interior') interior = true
    else exterior = true
  }
  return interior && exterior
}

/**
 * Непроходимая клетка помещения или стены дома — кладка высотой со стену.
 * Стена здания в генераторе поселений — такая же непроходимая клетка, как
 * порода пещеры; различает их только соседство с помещением.
 */
export function isMasonryCell(map: TacticalMap, x: number, y: number): boolean {
  if (!isSolidCell(map, x, y)) return false
  const kind = themeSolidKind(map)
  return kind === 'masonry' || kind === 'mixed' && touchesInterior(map, x, y)
}

/** Клетка-скала: непроходимая, не вода и не кладка. */
export function isRockCell(map: TacticalMap, x: number, y: number): boolean {
  if (!isSolidCell(map, x, y)) return false
  const kind = themeSolidKind(map)
  return kind === 'rock' || kind === 'mixed' && !touchesInterior(map, x, y)
}

/** Рукотворные темы: природной породы в них нет, непроходимое — кладка. */
const BUILT_THEMES = new Set(['building', 'temple', 'crypt', 'palace', 'castle', 'fortress', 'dungeon', 'tower', 'authored-palace', 'interior'])
/** Природные темы: непроходимое — порода и валуны. */
const NATURAL_THEMES = new Set(['cave', 'forest', 'road', 'mine', 'wilderness', 'swamp', 'mountain'])

/**
 * Чем считать непроходимую клетку по теме карты. Поселение и карты без темы
 * (в том числе импортированные) решают по соседству: стена дома — кладка,
 * остальное — камень.
 */
export function themeSolidKind(map: TacticalMap): 'masonry' | 'rock' | 'mixed' {
  const theme = String(map.theme ?? '').toLowerCase()
  if (BUILT_THEMES.has(theme)) return 'masonry'
  if (NATURAL_THEMES.has(theme)) return 'rock'
  return 'mixed'
}

/** Все восемь соседей непроходимы или за краем карты. */
function isSolidMass(map: TacticalMap, x: number, y: number) {
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    if (!dx && !dy) continue
    const cell = cellAt(map, x + dx, y + dy)
    if (cell?.revealed && cell.passable) return false
  }
  return true
}

/**
 * Толща скалы: все восемь соседей — тоже камень или край карты. Такие клетки
 * рисуются сплошным блоком, валуны — только по кромке, где порода видна.
 */
export function isRockCore(map: TacticalMap, x: number, y: number): boolean {
  if (!isRockCell(map, x, y)) return false
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
    if (!dx && !dy) continue
    const cell = cellAt(map, x + dx, y + dy)
    // У лавы порода видна срезом: глыбы по кромке, а не сплошной блок.
    if (cell?.revealed && (!isSolidCell(map, x + dx, y + dy) || isLavaCell(map, x + dx, y + dy))) return false
  }
  return true
}

/** Подъём верха плитки: детерминированный и меньше лифта оверлеев. */
export function tileLift(x: number, y: number): number {
  return cellNoise(x, y, 3) * TILE_JITTER
}

type Side = 'n' | 'e' | 's' | 'w'

/**
 * Пол плитками. Каждая клетка — плоский верх и кольцо фаски вниз к шву;
 * у воды верх — опущенное дно, а сторона к суше — пологий берег до кромки
 * соседней плитки. UV — по мировым координатам, поэтому рисунок пола с
 * canvas ложится непрерывно, как и раньше. Цвет вершин затемняет дно и
 * чуть разнит плитки между собой.
 *
 * `include` оставляет только часть клеток — так пол стиля графики режется
 * по видам покрытия. `uvCells` переводит UV в повторы текстуры: один повтор
 * на столько клеток, по мировым X и Z.
 *
 * `seamless` — естественное покрытие (газон, земля, песок): соседние такие
 * клетки стыкуются вплотную, без фаски, шва и случайного подъёма, и рисунок
 * идёт сплошным ковром; кромка со швом остаётся только к мощёной плитке.
 * `neutralShade` убирает зелёный сдвиг газона: у пола стиля цвет даёт фактура.
 *
 * `relief` — объёмный пол (`board3d-floor-relief`): верх клетки делится на
 * `subdivisions` × `subdivisions` и опускается до `depth` там, где карта
 * высот темнее. У жёсткой кромки — фаски плитки, края покрытия, перепада
 * высот — смещение плавно гаснет до нуля, поэтому верх стыкуется с фаской и с
 * соседним покрытием без щелей; ровный ковёр одного покрытия смещается
 * непрерывно через клетки. Нормали верха считаются по той же функции высоты,
 * а не по треугольникам клетки, — у соседних клеток они совпадают на стыке.
 */
export type TileGroundRelief = {
  subdivisions: number
  depth: number
  /** Высота 0..1 по UV в повторах фактуры (те же UV, что у пола). */
  height: (u: number, v: number) => number
  /** Покрытие клетки: стык разных покрытий — жёсткая кромка. */
  surfaceKey: (cell: TacticalCell) => string | null
}

/** Ширина спада смещения от жёсткой кромки, в клетках. */
export const TILE_RELIEF_FALLOFF = .16

export type FloorStrip = { start: number; end: number; bounds: THREE.Box3 }

export function createTileGroundGeometry(map: TacticalMap, options: {
  include?: (x: number, y: number, cell: TacticalCell) => boolean
  uvCells?: number
  seamless?: (cell: TacticalCell) => boolean
  /** Покрытие клетки для мягкой кромки между разными поверхностями. */
  surfaceKey?: (cell: TacticalCell) => string | null
  indexForGrass?: boolean
  neutralShade?: boolean
  relief?: TileGroundRelief | null
  strips?: FloorStrip[]
} = {}): THREE.BufferGeometry {
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = []
  const width = Math.max(1, map.width), height = Math.max(1, map.height)
  let vertex = 0
  const relief = options.relief && options.uvCells && options.relief.depth > 0 ? options.relief : null
  const surfaceKey = options.surfaceKey ?? relief?.surfaceKey
  const reliefFirst = relief && options.indexForGrass ? new Int32Array(width * height).fill(-1) : null
  const reliefNormals: number[] = []
  /**
   * Клетка смыкается с соседями без фаски и шва: естественный ковёр, а с
   * рельефом — любое покрытие пакета. Объёмная плитка не должна гаснуть к краю
   * каждой клетки: иначе каждая клетка — поднос с бортиком, и по полу идёт
   * тёмная сетка. Швы рисует сама карта высот, сетку клеток — слой сетки.
   */
  const joins = (cell: TacticalCell | null | undefined): cell is TacticalCell => Boolean(
    cell?.revealed && cell.surface !== 'water' && (options.seamless?.(cell) || (relief && relief.surfaceKey(cell))),
  )
  const smoothCell = (x: number, y: number) => {
    const cell = cellAt(map, x, y)
    return joins(cell) ? cell : null
  }
  /** Жёсткая кромка между клеткой и её соседом: везде, кроме стыка одного ровного покрытия. */
  const isHardEdge = (x: number, y: number, dx: number, dy: number) => {
    const a = smoothCell(x, y), b = smoothCell(x + dx, y + dy)
    if (!a || !b || !relief) return true
    if (terrainHeightAt(map, x, y) !== terrainHeightAt(map, x + dx, y + dy)) return true
    const key = surfaceKey?.(a)
    return !key || key !== surfaceKey?.(b)
  }
  // Кромки считаются один раз: северная и западная сторона каждой клетки и
  // полосы за краем карты. Смещение вершины спрашивает их десятки раз.
  const stride = map.width + 4
  const hardNorth = new Uint8Array(relief ? stride * (map.height + 4) : 0)
  const hardWest = new Uint8Array(hardNorth.length)
  if (relief) for (let y = -2; y < map.height + 2; y += 1) for (let x = -2; x < map.width + 2; x += 1) {
    hardNorth[(y + 2) * stride + x + 2] = isHardEdge(x, y, 0, -1) ? 1 : 0
    hardWest[(y + 2) * stride + x + 2] = isHardEdge(x, y, -1, 0) ? 1 : 0
  }
  const hardEdge = (x: number, y: number, dx: number, _dy: number) => {
    if (x < -2 || y < -2 || x >= map.width + 2 || y >= map.height + 2) return true
    return (dx ? hardWest : hardNorth)[(y + 2) * stride + x + 2] === 1
  }
  /**
   * Смещение верха в мировой точке: одно на всю карту, поэтому стыки клеток
   * совпадают. Рельеф только опускает швы и впадины вниз от верха — у всех
   * покрытий: плоские наклейки пола (грядки, ковры, лужи) и ноги фигур стоят
   * на прежней высоте и не тонут в буграх.
   */
  const reliefOffset = (px: number, pz: number) => -reliefDrop(px, pz)
  // Узлы общей решётки с шагом 1/steps: соседние клетки делят узлы стыка, и
  // смещение каждого узла считается один раз — нормаль берёт соседние узлы.
  // Без решётки (отступ у фаски) — прямой расчёт.
  const latticeSteps = relief ? Math.max(1, Math.round(relief.subdivisions)) : 1
  const latticeWidth = map.width * latticeSteps + 1
  const lattice = relief ? new Float32Array(latticeWidth * (map.height * latticeSteps + 1)).fill(Number.NaN) : null
  const latticeOffset = (i: number, j: number) => {
    if (!lattice || i < 0 || j < 0 || i >= latticeWidth || j > map.height * latticeSteps) return reliefOffset(i / latticeSteps, j / latticeSteps)
    const at = j * latticeWidth + i
    if (Number.isNaN(lattice[at])) lattice[at] = reliefOffset(i / latticeSteps, j / latticeSteps)
    return lattice[at]
  }
  /** Вес смещения: ноль у жёсткой кромки и до неё на ширину фаски, единица — дальше спада. */
  // Клетка, у которой в окрестности 3×3 нет ни одной жёсткой кромки: вес в ней — 1.
  const quiet = new Uint8Array(relief ? (map.width + 4) * (map.height + 4) : 0)
  if (relief) for (let cz = -1; cz < map.height + 1; cz += 1) for (let cx = -1; cx < map.width + 1; cx += 1) {
    let calm = true
    for (let y = cz - 1; y <= cz + 2 && calm; y += 1) for (let x = cx - 1; x <= cx + 2 && calm; x += 1) {
      if (hardEdge(x, y, 0, -1) || hardEdge(x, y, -1, 0)) calm = false
    }
    quiet[(cz + 2) * stride + cx + 2] = calm ? 1 : 0
  }
  const reliefWeight = (px: number, pz: number) => {
    const cx = Math.floor(px), cz = Math.floor(pz)
    if (cx >= -1 && cz >= -1 && cx <= map.width && cz <= map.height && quiet[(cz + 2) * stride + cx + 2]) return 1
    let nearest = Infinity
    for (let y = cz - 1; y <= cz + 1; y += 1) for (let x = cx - 1; x <= cx + 1; x += 1) {
      // Каждая сторона клетки — отрезок; расстояние до ближайшей жёсткой.
      if (hardEdge(x, y, 0, -1)) nearest = Math.min(nearest, Math.hypot(Math.max(x - px, 0, px - x - 1), pz - y))
      if (hardEdge(x, y, -1, 0)) nearest = Math.min(nearest, Math.hypot(px - x, Math.max(y - pz, 0, pz - y - 1)))
    }
    return THREE.MathUtils.smoothstep(nearest, TILE_BEVEL, TILE_BEVEL + TILE_RELIEF_FALLOFF)
  }
  const reliefDrop = (px: number, pz: number) => {
    if (!relief) return 0
    const weight = reliefWeight(px, pz)
    if (weight <= 0) return 0
    return (1 - relief.height(px / options.uvCells!, pz / options.uvCells!)) * relief.depth * weight
  }
  const push = (x: number, y: number, z: number, shade: [number, number, number]) => {
    positions.push(x, y, z)
    if (options.uvCells) uvs.push(x / options.uvCells, z / options.uvCells)
    else uvs.push(x / width, 1 - z / height)
    colors.push(...shade)
    return vertex++
  }
  const quad = (a: number, b: number, c: number, d: number) => { indices.push(a, b, c, a, c, d) }
  let strip: FloorStrip | undefined
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    const cell = cellAt(map, x, y)
    if (!cell?.revealed) continue
    if (options.include && !options.include(x, y, cell)) continue
    // Индексы идут построчно. Границы коротких отрезков нужны крупному плану
    // и кубическим картам теней огня, порядок вершин при этом не меняется.
    if (options.strips) {
      if (!strip || strip.bounds.min.z !== y || x - strip.bounds.min.x >= LANDSCAPE_CHUNK) {
        const bounds = new THREE.Box3(new THREE.Vector3(x, 0, y), new THREE.Vector3(x + 1, 0, y + 1))
        strip = { start: indices.length, end: 0, bounds }
        options.strips.push(strip)
      }
      strip.bounds.max.x = x + 1
    }
    const level = terrainHeightAt(map, x, y)
    const water = cell.surface === 'water'
    const smooth = !water && joins(cell)
    // Естественный ковёр не разнится по клеткам: он лежит сплошным рисунком.
    const natural = !water && Boolean(options.seamless?.(cell))
    // Единый ковёр получает медленные цветовые переливы, а не повторяющуюся
    // шахматку клеток. Это сохраняет PBR-фактуру, но убирает пластиковую
    // равномерность больших полян в диораме.
    const tint = natural ? .94 + smoothNoise((x + .5) / 3.4, (y + .5) / 3.4, 17) * .12 : 1 - cellNoise(x, y, 7) * .08
    // Ровный ковёр лежит над самым высоким случайным подъёмом подложки: иначе
    // приподнятые плитки старого пола проступали сквозь него квадратами.
    const top = water ? level - WATER_BED_DEPTH : smooth ? level + TILE_JITTER + .002 : level + tileLift(x, y)
    const border = level - TILE_SEAM_DEPTH
    // Трава диорамы сочнее рисунка 2D: зелёный сдвиг верха плитки.
    const grass = !water && !options.neutralShade && cell.material === 'grass'
    const baseTopShade: [number, number, number] = water ? [.42, .5, .48] : grass ? [tint * .96, tint * 1.12, tint * .78] : [tint, tint, tint]
    const baseEdgeShade: [number, number, number] = water ? [.6, .62, .55] : grass ? [tint * .72, tint * .84, tint * .58] : [tint * .82, tint * .8, tint * .76]
    // Отступ верха и высота внешнего края по каждой стороне.
    const neighborWater: Record<Side, boolean> = {
      n: isWaterCell(map, x, y - 1), e: isWaterCell(map, x + 1, y), s: isWaterCell(map, x, y + 1), w: isWaterCell(map, x - 1, y),
    }
    const offsets: Record<Side, [number, number]> = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }
    const currentSurfaceKey = surfaceKey?.(cell) ?? null
    const soilBoundary = SOIL_TRANSITION_MATERIALS.has(cell.material) && SOIL_TRANSITION_MATERIALS.has(currentSurfaceKey ?? '')
    let boundaryMask = 0
    if (soilBoundary && surfaceKey) {
      const elevation = Number.isFinite(cell.elevation) ? cell.elevation : 0
      const sides: Array<[Side, number]> = [['n', 1], ['e', 2], ['s', 4], ['w', 8]]
      for (const [side, bit] of sides) {
        const next = cellAt(map, x + offsets[side][0], y + offsets[side][1])
        if (!next?.revealed || !SOIL_TRANSITION_MATERIALS.has(next.material)) continue
        const nextKey = surfaceKey(next)
        const nextElevation = Number.isFinite(next.elevation) ? next.elevation : 0
        if (!nextKey || !SOIL_TRANSITION_MATERIALS.has(nextKey) || nextKey === currentSurfaceKey || nextElevation !== elevation) continue
        boundaryMask |= bit
      }
    }
    const boundaryVariation = boundaryMask ? .84 + .22 * smoothNoise((x + .5) * .72, (y + .5) * .72, 41) : 0
    const smoothNeighbor = (side: Side) => {
      const next = cellAt(map, x + offsets[side][0], y + offsets[side][1])
      const sameSurface = !surfaceKey || !next || surfaceKey(cell) === surfaceKey(next)
      return Boolean(joins(next) && terrainHeightAt(map, next.x, next.y) === level && sameSurface)
    }
    const sameTopNeighbor = (side: Side) => {
      const next = cellAt(map, x + offsets[side][0], y + offsets[side][1])
      return !next || terrainHeightAt(map, next.x, next.y) === level
        && (!surfaceKey || surfaceKey(cell) === surfaceKey(next))
    }
    // Сплошной ковёр остаётся без швов внутри одного покрытия. На границе
    // разных природных покрытий появляется маленькая фаска, как у модульной
    // плитки TaleSpire, поэтому дорожка читается поверх травы.
    const inset = (side: Side) => water ? (neighborWater[side] ? 0 : WATER_BANK_INSET) : smooth && sameTopNeighbor(side) ? 0 : TILE_BEVEL
    const edgeHeight = (side: Side) => water && neighborWater[side] ? top : smooth && smoothNeighbor(side) ? top : border
    const inN = inset('n'), inE = inset('e'), inS = inset('s'), inW = inset('w')
    const boundaryBlend = (px: number, pz: number) => {
      if (!boundaryMask || water) return 0
      let blend = 0
      if (boundaryMask & 1) blend = Math.max(blend, 1 - THREE.MathUtils.smoothstep(pz - y, .02, .24))
      if (boundaryMask & 2) blend = Math.max(blend, 1 - THREE.MathUtils.smoothstep(x + 1 - px, .02, .24))
      if (boundaryMask & 4) blend = Math.max(blend, 1 - THREE.MathUtils.smoothstep(y + 1 - pz, .02, .24))
      if (boundaryMask & 8) blend = Math.max(blend, 1 - THREE.MathUtils.smoothstep(px - x, .02, .24))
      return blend * boundaryVariation
    }
    const shadeAt = (base: [number, number, number], px: number, pz: number): [number, number, number] => {
      const blend = boundaryBlend(px, pz) * .17
      if (blend <= 0) return base
      // Пыльный переход хорошо читается на траве и песке, но остаётся
      // достаточно слабым, чтобы исходная карта цвета и нормалей преобладала.
      const dust: [number, number, number] = cell.material === 'grass' ? [.78, .69, .49] : [.72, .61, .45]
      return [base[0] * (1 - blend) + dust[0] * blend, base[1] * (1 - blend) + dust[1] * blend, base[2] * (1 - blend) + dust[2] * blend]
    }
    if (relief && !water) {
      // Верх сеткой: вершины опущены по карте высот, нормаль — по той же функции.
      const steps = Math.max(1, Math.round(relief.subdivisions))
      const x0 = x + inW, x1 = x + 1 - inE, z0 = y + inN, z1 = y + 1 - inS
      const first = vertex
      if (reliefFirst) reliefFirst[y * width + x] = first
      const epsilon = 1 / steps
      const onLattice = !inW && !inE && !inN && !inS
      for (let i = 0; i <= steps; i += 1) for (let j = 0; j <= steps; j += 1) {
        const px = x0 + (x1 - x0) * i / steps, pz = z0 + (z1 - z0) * j / steps
        let offset: number, slopeX: number, slopeZ: number
        if (onLattice) {
          const li = x * steps + i, lj = y * steps + j
          offset = latticeOffset(li, lj)
          slopeX = (latticeOffset(li + 1, lj) - latticeOffset(li - 1, lj)) * steps / 2
          slopeZ = (latticeOffset(li, lj + 1) - latticeOffset(li, lj - 1)) * steps / 2
        } else {
          offset = reliefOffset(px, pz)
          slopeX = (reliefOffset(px + epsilon, pz) - reliefOffset(px - epsilon, pz)) / (2 * epsilon)
          slopeZ = (reliefOffset(px, pz + epsilon) - reliefOffset(px, pz - epsilon)) / (2 * epsilon)
        }
        const index = push(px, top + offset, pz, shadeAt(baseTopShade, px, pz))
        const length = Math.hypot(slopeX, 1, slopeZ)
        reliefNormals.push(index, -slopeX / length, 1 / length, -slopeZ / length)
      }
      const at = (i: number, j: number) => first + i * (steps + 1) + j
      for (let i = 0; i < steps; i += 1) for (let j = 0; j < steps; j += 1) quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j))
    } else {
      // Верх: свои четыре вершины, нормаль строго вверх.
      const t0 = push(x + inW, top, y + inN, shadeAt(baseTopShade, x + inW, y + inN))
      const t1 = push(x + inW, top, y + 1 - inS, shadeAt(baseTopShade, x + inW, y + 1 - inS))
      const t2 = push(x + 1 - inE, top, y + 1 - inS, shadeAt(baseTopShade, x + 1 - inE, y + 1 - inS))
      const t3 = push(x + 1 - inE, top, y + inN, shadeAt(baseTopShade, x + 1 - inE, y + inN))
      quad(t0, t1, t2, t3)
    }
    // Кольцо фаски: внутренняя кромка совпадает с верхом, внешняя — с краем клетки.
    const cornerHeight = (a: Side, b: Side) => Math.max(edgeHeight(a), edgeHeight(b))
    const i0 = push(x + inW, top, y + inN, shadeAt(baseEdgeShade, x + inW, y + inN))
    const i1 = push(x + inW, top, y + 1 - inS, shadeAt(baseEdgeShade, x + inW, y + 1 - inS))
    const i2 = push(x + 1 - inE, top, y + 1 - inS, shadeAt(baseEdgeShade, x + 1 - inE, y + 1 - inS))
    const i3 = push(x + 1 - inE, top, y + inN, shadeAt(baseEdgeShade, x + 1 - inE, y + inN))
    const o0 = push(x, cornerHeight('n', 'w'), y, shadeAt(baseEdgeShade, x, y))
    const o1 = push(x, cornerHeight('s', 'w'), y + 1, shadeAt(baseEdgeShade, x, y + 1))
    const o2 = push(x + 1, cornerHeight('s', 'e'), y + 1, shadeAt(baseEdgeShade, x + 1, y + 1))
    const o3 = push(x + 1, cornerHeight('n', 'e'), y, shadeAt(baseEdgeShade, x + 1, y))
    // Порядок обхода — против часовой при взгляде сверху, как у верха.
    if (inW || edgeHeight('w') !== top) quad(o0, o1, i1, i0)
    if (inS || edgeHeight('s') !== top) quad(i1, o1, o2, i2)
    if (inE || edgeHeight('e') !== top) quad(i3, i2, o2, o3)
    if (inN || edgeHeight('n') !== top) quad(o0, i0, i3, o3)
    if (strip) strip.end = indices.length
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(vertex > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  if (reliefNormals.length) {
    const normal = geometry.getAttribute('normal') as THREE.BufferAttribute
    for (let at = 0; at < reliefNormals.length; at += 4) normal.setXYZ(reliefNormals[at], reliefNormals[at + 1], reliefNormals[at + 2], reliefNormals[at + 3])
    normal.needsUpdate = true
  }
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  if (options.strips && geometry.boundingBox) for (const { bounds } of options.strips) {
    bounds.min.y = geometry.boundingBox.min.y
    bounds.max.y = geometry.boundingBox.max.y
    bounds.expandByScalar(.001)
  }
  if (reliefFirst) geometry.userData.grassSurfaceGrid = { firstByCell: reliefFirst, width, height, subdivisions: latticeSteps }
  return geometry
}

/**
 * Туман войны в 3D: тёмная плита над каждой существующей, но ещё не
 * раскрытой клеткой. Прежде у нераскрытой области не было никакой
 * геометрии, и сквозь неё просвечивал фон сцены — комната, где отряд ещё
 * не был, выглядела чёрной дырой в столе. Плита не выдаёт планировку: она
 * ровная, без стен, предметов и высот, как непрозрачный туман на 2D-доске.
 */
export function createFogCapGeometry(map: TacticalMap): THREE.BufferGeometry | null {
  const positions: number[] = []
  const indices: number[] = []
  let vertex = 0
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    const cell = cellAt(map, x, y)
    if (!cell || cell.revealed) continue
    positions.push(x, 0, y, x, 0, y + 1, x + 1, 0, y + 1, x + 1, 0, y)
    indices.push(vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3)
    vertex += 4
  }
  if (!vertex) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(vertex > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Поверхность воды: квад над каждой клеткой, пена у суши и прозрачность
 * по отмелям тактической карты. Глубина меняет тон под общей гладью.
 */
export function createWaterSurfaceGeometry(map: TacticalMap): THREE.BufferGeometry | null {
  const positions: number[] = [], shore: number[] = [], shallows: number[] = [], indices: number[] = []
  const shallowZones = waterShallowsZones(map)
  let vertex = 0
  const coastAt = (cx: number, cy: number) => {
    // Угол (cx, cy) общий для четырёх клеток вокруг него.
    let land = 0, shallow = 0, water = 0
    for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]] as const) {
      const cell = cellAt(map, cx + dx, cy + dy)
      if (!cell?.revealed) continue
      if (cell.surface !== 'water') land = 1
      else {
        water += 1
        if (shallowZones.has(cell.zone)) shallow += 1
      }
    }
    return [land, water ? shallow / water : 0]
  }
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (!isWaterCell(map, x, y)) continue
    const level = terrainHeightAt(map, x, y) - WATER_SURFACE_DEPTH
    const corners: Array<[number, number]> = [[x, y], [x, y + 1], [x + 1, y + 1], [x + 1, y]]
    for (const [cx, cy] of corners) {
      positions.push(cx, level, cy)
      const [land, shallow] = coastAt(cx, cy)
      shore.push(land)
      shallows.push(shallow)
    }
    indices.push(vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3)
    vertex += 4
  }
  if (!vertex) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('shore', new THREE.Float32BufferAttribute(shore, 1))
  geometry.setAttribute('shallows', new THREE.Float32BufferAttribute(shallows, 1))
  geometry.setIndex(vertex > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Материал воды: бирюзовая полупрозрачная гладь, отражение окружения, рябь
 * и пена у берега. Анимация — одна униформа времени; без неё вода стоит.
 */
export function createWaterMaterial(color = '#3c9a9a'): THREE.MeshStandardMaterial & { userData: { time: { value: number } } } {
  const material = new THREE.MeshStandardMaterial({ color, transparent: true, opacity: .62, roughness: .12, metalness: 0, depthWrite: false })
  const time = { value: 0 }
  material.userData.time = time
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float shore;\nattribute float shallows;\nvarying float vShore;\nvarying float vShallows;\nvarying vec2 vWaterXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShore = shore;\nvShallows = shallows;\nvWaterXZ = position.xz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uWaterTime;\nvarying float vShore;\nvarying float vShallows;\nvarying vec2 vWaterXZ;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 p = vWaterXZ * 2.1;
          float t = uWaterTime;
          vec2 ripple = vec2(sin(p.x * 1.7 + t * 1.3) + sin(p.y * 2.3 - t * .9 + p.x * .6),
                             cos(p.y * 1.9 + t * 1.1) + cos(p.x * 2.6 + t * .7 - p.y * .4));
          normal = normalize(normal + vec3(ripple * .06, 0.));
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float foam = smoothstep(.55, 1., vShore);
          float wave = .5 + .5 * sin(vWaterXZ.x * 5.3 + vWaterXZ.y * 4.1 + uWaterTime * 1.6);
          foam *= .55 + .45 * wave;
          // У берега вода светлее и прозрачнее, к середине — глубже и плотнее.
          float depth = 1. - max(vShore, vShallows * .86);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.26, .54, .44), vShallows * .35);
          diffuseColor.rgb *= mix(1.18, .78, depth);
          diffuseColor.a = mix(.5, .78, depth);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.9, .97, .94), foam * .7);
          diffuseColor.a = mix(diffuseColor.a, .92, foam);
        }`)
  }
  material.customProgramCacheKey = () => 'board3d-water-v2'
  return material as THREE.MeshStandardMaterial & { userData: { time: { value: number } } }
}

/** Подъём глади лавы над клеткой: выше швов плиток, ниже оверлеев доски (.022). */
export const LAVA_SURFACE_LIFT = .016

/**
 * Гладь лавы по клеткам разлома. Атрибут `crust` в углу — 1, если угол касается
 * не-лавы: у кромки лава остывает тёмной коркой, к середине раскалена.
 */
export function createLavaSurfaceGeometry(map: TacticalMap): THREE.BufferGeometry | null {
  const positions: number[] = [], crust: number[] = [], indices: number[] = []
  let vertex = 0
  const touchesRock = (cx: number, cy: number) => {
    for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]] as const) {
      if (!isLavaCell(map, cx + dx, cy + dy)) return 1
    }
    return 0
  }
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (!isLavaCell(map, x, y)) continue
    const level = terrainHeightAt(map, x, y) + LAVA_SURFACE_LIFT
    for (const [cx, cy] of [[x, y], [x, y + 1], [x + 1, y + 1], [x + 1, y]] as const) {
      positions.push(cx, level, cy)
      crust.push(touchesRock(cx, cy))
    }
    indices.push(vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3)
    vertex += 4
  }
  if (!vertex) return null
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('crust', new THREE.Float32BufferAttribute(crust, 1))
  geometry.setIndex(vertex > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * Материал лавы: тёмные плиты остывшей корки плывут по раскалённому расплаву,
 * жилы между ними пульсируют. Свечение — emissive выше единицы, его подхватывает
 * bloom. Анимация — одна униформа времени, как у воды.
 */
export function createLavaMaterial(): THREE.MeshStandardMaterial & { userData: { time: { value: number } } } {
  const material = new THREE.MeshStandardMaterial({ color: '#2a1610', emissive: '#ff6a1a', emissiveIntensity: 1, roughness: .78, metalness: 0 })
  const time = { value: 0 }
  material.userData.time = time
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLavaTime = time
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float crust;\nvarying float vCrust;\nvarying vec2 vLavaXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrust = crust;\nvLavaXZ = position.xz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uLavaTime;
        varying float vCrust;
        varying vec2 vLavaXZ;
        float lavaHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float lavaNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3. - 2. * f);
          return mix(mix(lavaHash(i), lavaHash(i + vec2(1., 0.)), u.x), mix(lavaHash(i + vec2(0., 1.)), lavaHash(i + vec2(1., 1.)), u.x), u.y);
        }
        float lavaFbm(vec2 p) { return lavaNoise(p) * .55 + lavaNoise(p * 2.07 + 3.1) * .3 + lavaNoise(p * 4.13 + 7.7) * .15; }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float t = uLavaTime;
          // Течение: координата сносится и закручивается медленным шумом.
          vec2 p = vLavaXZ * 1.35;
          vec2 flow = vec2(lavaFbm(p * .6 + vec2(t * .05, -t * .03)), lavaFbm(p * .6 + vec2(4.2 - t * .04, 1.3 + t * .05)));
          float plates = lavaFbm(p + flow * 1.8 + vec2(t * .07, t * .04));
          // На медленных плитах отдельная мелкая рябь. У края остывают
          // прежде всего выступы, а в разломах остаются узкие светлые нити.
          vec2 drift = p + flow + vec2(t * .05, t * .03);
          float grain = lavaFbm(drift * 8.3);
          float folds = lavaFbm(drift * vec2(3.2, 5.3) + grain * .56);
          float crack = abs(plates - .5 + (folds - .5) * .19);
          float veins = 1. - smoothstep(.005, .045, crack);
          float molten = smoothstep(.34, .68, lavaFbm(p * .7 - flow + vec2(-t * .03, t * .02)));
          float chill = smoothstep(.38, 1.15, vCrust + (grain - .5) * .42);
          float heat = clamp(.15 + .63 * molten + .55 * veins + .36 * (folds - .5) - .39 * chill, 0., 1.);
          vec3 hot = mix(vec3(.09, .002, .001), vec3(1.4, .115, .009), smoothstep(.05, .6, heat));
          hot = mix(hot, vec3(2.6, 1.36, .27), smoothstep(.56, 1., heat));
          totalEmissiveRadiance = hot * heat * (1.05 + grain * .84 + .13 * sin(t * 1.7 + folds * 8.));
          diffuseColor.rgb *= (.45 + grain) * (1. - .76 * heat);
        }`)
  }
  material.customProgramCacheKey = () => 'board3d-lava-v2'
  return material as THREE.MeshStandardMaterial & { userData: { time: { value: number } } }
}

/**
 * Где повесить отсвет лавы: клетки разлома, разнесённые не ближе `spacing`,
 * сначала самые глубокие (больше соседей-лавы). Свет дорог в прямом рендере —
 * число точек ограничено `limit`.
 */
export function lavaGlowPoints(map: TacticalMap, limit: number, spacing = 7): Array<{ x: number; y: number; z: number }> {
  if (limit <= 0) return []
  const candidates: Array<{ x: number; y: number; depth: number }> = []
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (!isLavaCell(map, x, y)) continue
    let depth = 0
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (isLavaCell(map, x + dx, y + dy)) depth += 1
    candidates.push({ x, y, depth })
  }
  candidates.sort((a, b) => b.depth - a.depth || a.y - b.y || a.x - b.x)
  const picked: Array<{ x: number; y: number; z: number }> = []
  for (const cell of candidates) {
    if (picked.length >= limit) break
    if (picked.some((point) => Math.hypot(point.x - (cell.x + .5), point.z - (cell.y + .5)) < spacing)) continue
    picked.push({ x: cell.x + .5, y: terrainHeightAt(map, cell.x, cell.y) + .6, z: cell.y + .5 })
  }
  return picked
}

/** Гранёный валун: икосаэдр со сдвинутыми вершинами, детерминированно по seed. */
export function createBoulderGeometry(seed: number): THREE.BufferGeometry {
  // Икосаэдр второго уровня с сильным разбросом — округлая глыба, а не кристалл.
  const base = new THREE.IcosahedronGeometry(.5, 1)
  const position = base.getAttribute('position') as THREE.BufferAttribute
  // Совпадающие вершины соседних граней сдвигаются одинаково: валун без щелей.
  const offsets = new Map<string, number>()
  for (let index = 0; index < position.count; index += 1) {
    const key = `${position.getX(index).toFixed(3)}:${position.getY(index).toFixed(3)}:${position.getZ(index).toFixed(3)}`
    if (!offsets.has(key)) offsets.set(key, .8 + cellNoise(index * 1.7, seed, 11) * .34)
    const scale = offsets.get(key)!
    position.setXYZ(index, position.getX(index) * scale, position.getY(index) * scale * .82, position.getZ(index) * scale)
  }
  base.computeVertexNormals()
  return base
}

export type LandscapeInstances = {
  group: THREE.Group
  dispose: () => void
  /** Пересаживает траву на уже загруженный рельеф стиля. */
  setSurfaceGeometry?: (key: string, geometry: THREE.BufferGeometry) => void
}

/** Камень по материалу клетки: серый гранит пещер и песчаник открытых мест. */
const ROCK_PALETTES: Record<string, THREE.Color[]> = {
  stone: ['#7d776d', '#6f695f', '#8a8377', '#625d55'].map((value) => new THREE.Color(value)),
  sand: ['#b39b78', '#a38b69', '#bfa883', '#97815f'].map((value) => new THREE.Color(value)),
  earth: ['#7a6e60', '#6c6154', '#85796a', '#5f554a'].map((value) => new THREE.Color(value)),
  // Открытые места: тёплый кремовый песчаник, как у берегов диорамы.
  grass: ['#c4ad86', '#b49c76', '#d0bb94', '#a58c67'].map((value) => new THREE.Color(value)),
}
function rockPalette(material: string | undefined) {
  if (material === 'sand') return ROCK_PALETTES.sand
  if (material === 'earth') return ROCK_PALETTES.earth
  if (material === 'grass') return ROCK_PALETTES.grass
  return ROCK_PALETTES.stone
}

/**
 * Тон камня-модели: мшистый — родная фактура Quaternius (лес, луг), голый —
 * та же фактура, обесцвеченная в шейдере (пещера, песок, гранит). Оттенок
 * породы задаёт цвет экземпляра поверх.
 */
export type RockTone = 'moss' | 'bare'
const ROCK_TONE_SATURATION: Record<RockTone, number> = { moss: 1, bare: .14 }
/** Подъём яркости голого камня: обесцвеченный мох темнее серого камня фактуры. */
const ROCK_TONE_LIFT: Record<RockTone, number> = { moss: 1, bare: 1.45 }

/** Мшистая фактура — на открытых травяных и земляных местах, в пещере — голый камень. */
export function rockToneFor(map: TacticalMap, material: string | undefined): RockTone {
  if (String(map.theme ?? '').toLowerCase() === 'cave' || String(map.theme ?? '').toLowerCase() === 'mine') return 'bare'
  return material === 'grass' || material === 'earth' ? 'moss' : 'bare'
}

/** Оттенок модели камня: фактура уже светотеневая, поэтому оттенок светлее палитры процедурных валунов. */
const MODEL_ROCK_TINTS: Record<RockTone, Record<string, THREE.Color[]>> = {
  moss: {
    grass: ['#f2f0e6', '#e4e6d6', '#fbf6ea', '#d9dccb'].map((value) => new THREE.Color(value)),
    earth: ['#e2d6c4', '#d4c8b4', '#ece0cc', '#c8baa4'].map((value) => new THREE.Color(value)),
  },
  bare: {
    stone: ['#d2cabd', '#c4bcae', '#ddd5c7', '#b7afa2'].map((value) => new THREE.Color(value)),
    sand: ['#f0d6a8', '#e2c696', '#f8e0b4', '#d6b886'].map((value) => new THREE.Color(value)),
    earth: ['#bda88e', '#ae9a80', '#c8b498', '#a08c74'].map((value) => new THREE.Color(value)),
    grass: ['#ece0c6', '#ddd0b4', '#f6eacf', '#cfc1a4'].map((value) => new THREE.Color(value)),
  },
}
function modelRockTint(tone: RockTone, material: string | undefined) {
  const table = MODEL_ROCK_TINTS[tone]
  return table[material ?? ''] ?? table.stone ?? table.grass
}

/**
 * Материал экземпляров камня: копия материала модели (фактура общая, не
 * копируется) с обесцвечиванием до умножения на цвет экземпляра.
 */
export function createRockModelMaterial(source: THREE.Material, tone: RockTone): THREE.Material {
  const material = source.clone()
  const saturation = ROCK_TONE_SATURATION[tone]
  const lift = ROCK_TONE_LIFT[tone]
  if (saturation < 1 || lift !== 1) {
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(.299, .587, .114))), diffuseColor.rgb, ${saturation.toFixed(3)}) * ${lift.toFixed(3)};`)
    }
    material.customProgramCacheKey = () => `landscape-rock-${tone}`
  }
  return material
}

type ModelInstance = { model: LandscapeModel; matrix: THREE.Matrix4; color: THREE.Color | null; tone: RockTone | null }

/** Сторона участка карты, на которые делятся экземпляры моделей местности, в клетках. */
export const LANDSCAPE_CHUNK = 12

/**
 * Экземпляры моделей набора: один InstancedMesh на пару (геометрия части,
 * производный материал). Геометрии принадлежат набору и здесь не
 * освобождаются; производные материалы — свои, их освобождает `dispose`.
 */
function instanceLandscapeModels(group: THREE.Group, instances: readonly ModelInstance[], shadows: { cast: boolean; receive: boolean }) {
  const materials = new Map<string, THREE.Material>()
  const batches = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material; entries: ModelInstance[] }>()
  for (const instance of instances) for (const part of instance.model.parts) {
    const materialKey = `${part.material.uuid}:${instance.tone ?? 'plain'}`
    let material = materials.get(materialKey)
    if (!material) {
      material = instance.tone ? createRockModelMaterial(part.material, instance.tone) : part.material
      materials.set(materialKey, material)
    }
    // Участок карты: у InstancedMesh одна сфера отсечения на все экземпляры, и
    // без разбиения вся гряда попадала бы в каждую грань кубической тени огня.
    const chunk = `${Math.floor(instance.matrix.elements[12] / LANDSCAPE_CHUNK)}:${Math.floor(instance.matrix.elements[14] / LANDSCAPE_CHUNK)}`
    const key = `${part.geometry.uuid}:${materialKey}:${chunk}`
    const batch = batches.get(key) ?? { geometry: part.geometry, material, entries: [] }
    batch.entries.push(instance)
    batches.set(key, batch)
  }
  for (const batch of batches.values()) {
    const mesh = new THREE.InstancedMesh(batch.geometry, batch.material, batch.entries.length)
    mesh.name = 'landscape-model'
    batch.entries.forEach((entry, index) => {
      mesh.setMatrixAt(index, entry.matrix)
      if (entry.color) mesh.setColorAt(index, entry.color)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.castShadow = shadows.cast
    mesh.receiveShadow = shadows.receive
    mesh.computeBoundingSphere()
    group.add(mesh)
  }
  const owned = [...materials.entries()].filter(([key]) => !key.endsWith(':plain')).map(([, material]) => material)
  return () => owned.forEach((material) => material.dispose())
}

/** Есть ли на карте что рисовать моделями набора: скала или вода (берег, мост). */
export function landscapeWantsModels(map: TacticalMap): boolean {
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (isWaterCell(map, x, y) || isRockCell(map, x, y)) return true
  }
  return false
}

/** Плоская плита (высота меньше 0,4 стороны) — основание гряды, а не глыба. */
function isSlab(model: LandscapeModel) {
  return model.size.y < .4
}

/** Модели камней набора, если их хватает на скалы; иначе — `null`, процедурный вариант. */
export function landscapeRockModels(kit: LandscapeKit | null | undefined) {
  const rocks = landscapeModelsOf(kit, 'rock')
  const boulders = rocks.filter((model) => !isSlab(model))
  const slabs = rocks.filter(isSlab)
  const cliffs = landscapeModelsOf(kit, 'cliff')
  if (!boulders.length) return null
  return { boulders, slabs, cliffs: cliffs.length ? cliffs : boulders }
}

/**
 * Скалы: на каждой непроходимой клетке снаружи — груда из двух-трёх валунов,
 * в помещении — блок кладки. Груды соседних клеток срастаются в гряду.
 * С набором моделей валуны и толща — текстурированные камни Quaternius; без
 * него (загрузка, отказ, тесты) — процедурные икосаэдры.
 */
/**
 * `skipMasonry` — клетки-кладку рисуют стены стиля (`src/board3d-walls.ts`):
 * здесь остаётся только порода.
 */
/**
 * Рельеф скалы в 3D (образец — «убежище в горе»): кромка у пола выше и
 * плотнее толщи, без ровного бордюра. `rim` — высота глыбы кромки (база и
 * разброс), `spire` — доля клеток кромки с высоким зубцом, `core` — высота
 * толщи (база и размах волны), `wavelength` — длина волны гряды в клетках.
 * Открытая скала у самого края карты — не рамка: на `borderGap` её клеток
 * вместо глыбы лежит плоская плита, остальные глыбы ниже (`borderScale`).
 */
export const ROCK_RELIEF_3D = { rim: [1.05, .6], spire: .3, core: [.78, .55], wavelength: 3.2, borderGap: .45, borderScale: .62 } as const

function rockRidge(x: number, y: number) {
  const gx = x / ROCK_RELIEF_3D.wavelength, gy = y / ROCK_RELIEF_3D.wavelength
  const x0 = Math.floor(gx), y0 = Math.floor(gy)
  const smooth = (t: number) => t * t * (3 - 2 * t)
  const u = smooth(gx - x0), v = smooth(gy - y0)
  return (cellNoise(x0, y0, 401) * (1 - u) + cellNoise(x0 + 1, y0, 401) * u) * (1 - v)
    + (cellNoise(x0, y0 + 1, 401) * (1 - u) + cellNoise(x0 + 1, y0 + 1, 401) * u) * v
}

/** Открытая скала в крайнем ряду карты: на ней кольцо глыб читалось рамкой. */
function isMapBorderRock(map: TacticalMap, x: number, y: number) {
  if (x > 0 && y > 0 && x < map.width - 1 && y < map.height - 1) return false
  const theme = String(map.theme ?? '').toLowerCase()
  if (theme === 'cave' || theme === 'mine') return false
  const cell = cellAt(map, x, y)
  return map.zones.find((zone) => zone.id === cell?.zone)?.kind === 'exterior' || !cell?.zone
}

export function createRockClusters(map: TacticalMap, detail: LandscapeDetail, wallHeight = .68, kit: LandscapeKit | null = null, { skipMasonry = false }: { skipMasonry?: boolean } = {}): LandscapeInstances {
  const group = new THREE.Group()
  group.name = 'landscape-rocks'
  const kitRocks = landscapeRockModels(kit)
  group.userData.rockSource = kitRocks ? 'models' : 'procedural'
  const modelInstances: ModelInstance[] = []
  const geometries = [0, 1, 2].map((seed) => createBoulderGeometry(seed))
  const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .92, metalness: 0, flatShading: true })
  const blockGeometry = new THREE.BoxGeometry(1, 1, 1)
  const blockMaterial = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .9, metalness: 0, flatShading: true })
  const rocks: Array<{ variant: number; matrix: THREE.Matrix4; color: THREE.Color }> = []
  const blocks: Array<{ matrix: THREE.Matrix4; color: THREE.Color }> = []
  const masonryRuns: MasonryRun[] = []
  const perCell = detail === 'minimal' ? 1 : detail === 'reduced' ? 2 : 3
  const object = new THREE.Object3D()
  const block = (x: number, y: number, base: number, height: number, color: THREE.Color, inset = 0) => {
    object.position.set(x + .5, base + height / 2, y + .5)
    object.rotation.set(0, 0, 0)
    object.scale.set(1 - inset, height, 1 - inset)
    object.updateMatrix()
    blocks.push({ matrix: object.matrix.clone(), color })
  }
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    const cell = cellAt(map, x, y)
    if (!cell) continue
    const level = terrainHeightAt(map, x, y)
    if (skipMasonry && isMasonryCell(map, x, y)) continue
    // Глухая толща постройки (вокруг только непроходимое): каменная площадка
    // из плит со швами — одна плита на клетку вместо десятка камней кладки.
    if (isMasonryCell(map, x, y) && isSolidMass(map, x, y)) {
      const base = new THREE.Color(MASONRY_COLORS[cell.material] ?? MASONRY_COLORS.stone)
      block(x, y, level, wallHeight - .02, base.clone().multiplyScalar(.4))
      block(x, y, level + wallHeight - .06, .08, base.multiplyScalar(.78 + cellNoise(x, y, 33) * .2), .06)
      continue
    }
    if (isMasonryCell(map, x, y) && detail === 'minimal') {
      block(x, y, level, wallHeight, new THREE.Color(MASONRY_COLORS[cell.material] ?? MASONRY_COLORS.stone))
      continue
    }
    if (isMasonryCell(map, x, y)) {
      // Тёмное ядро и два ряда кладки крест-накрест: стена-клетка сложена
      // теми же камнями, что и стены по рёбрам.
      block(x, y, level, wallHeight - .06, new THREE.Color(masonryStyleFor(cell.material) === 'wood' ? '#2f2219' : '#2b2722'), .1)
      const color = MASONRY_COLORS[cell.material] ?? MASONRY_COLORS.stone
      const style = masonryStyleFor(cell.material)
      masonryRuns.push({ x: x + .5, z: y + .25, y: level, length: 1, thickness: .42, height: wallHeight, alongX: true, style, color, seed: x * 13 + y * 29 })
      masonryRuns.push({ x: x + .5, z: y + .75, y: level, length: 1, thickness: .42, height: wallHeight, alongX: true, style, color, seed: x * 13 + y * 29 + 5 })
      continue
    }
    if (!isRockCell(map, x, y) || isLavaCell(map, x, y)) continue
    const palette = rockPalette(cell.material)
    const pick = (salt: number) => palette[Math.floor(cellNoise(x, y, salt) * palette.length) % palette.length]
    const core = isRockCore(map, x, y) && (cell.material === 'earth' || cell.material === 'stone' || themeSolidKind(map) === 'rock' && map.theme === 'cave')
    if (kitRocks) {
      const tone = rockToneFor(map, cell.material)
      const tints = modelRockTint(tone, cell.material)
      const place = (model: LandscapeModel, salt: number, footprint: number, height: number, offset: number, base: number, tilt: number) => {
        const n = (value: number) => cellNoise(x, y, salt + value)
        // Высота задаётся отдельно от ширины, но вытягивание ограничено: камень
        // остаётся камнем, а не столбом или блином.
        const stretch = Math.min(1.5, Math.max(.75, height / Math.max(.05, model.size.y * footprint)))
        object.position.set(x + .5 + (n(1) - .5) * offset * 2, base, y + .5 + (n(2) - .5) * offset * 2)
        object.rotation.set((n(3) - .5) * tilt, n(4) * Math.PI * 2, (n(5) - .5) * tilt)
        object.scale.set(footprint, footprint * stretch, footprint * (.88 + n(6) * .24))
        object.updateMatrix()
        const tint = tints[Math.floor(n(7) * tints.length) % tints.length]
        modelInstances.push({ model, matrix: object.matrix.clone(), color: core ? tint.clone().multiplyScalar(.94) : tint, tone })
      }
      if (core) {
        // Толща: тёмное основание закрывает щели, сверху — крупная глыба шире
        // клетки; соседние глыбы срастаются в сплошной массив. Высота толщи
        // идёт волной в несколько клеток (`ROCK_RELIEF_3D.ridge`): гряды и
        // седловины вместо ровного поля глыб.
        block(x, y, level, .7, pick(42).clone().multiplyScalar(.42), .08)
        const model = pickLandscapeVariant(kitRocks.cliffs, cellNoise(x, y, 60))!
        const ridge = rockRidge(x, y)
        place(model, 61, 1.8 + cellNoise(x, y, 62) * .35, ROCK_RELIEF_3D.core[0] + ridge * ROCK_RELIEF_3D.core[1] + cellNoise(x, y, 63) * .15, .1, level - .1, .1)
        continue
      }
      // Кромка у пола выше и плотнее толщи: глыба в клетку и больше, у
      // основания — плита или камень поменьше, сверху — обломок, местами —
      // высокий зубец. Детерминированно по шуму клетки.
      const n = (salt: number) => cellNoise(x, y, salt)
      const border = isMapBorderRock(map, x, y)
      if (border && n(74) < ROCK_RELIEF_3D.borderGap) {
        // Прореженная клетка рамки: вместо глыбы — плоская плита вровень с
        // травой. Под непроходимой клеткой нет пола, и пустая клетка
        // открывала бы тёмную подложку.
        const flat = kitRocks.slabs.length ? pickLandscapeVariant(kitRocks.slabs, n(86))! : pickLandscapeVariant(kitRocks.boulders, n(86))!
        place(flat, 87, 1.15 + n(88) * .15, .16, .06, level - .08, .06)
        continue
      }
      const lift = border ? ROCK_RELIEF_3D.borderScale : 1
      place(pickLandscapeVariant(kitRocks.boulders, n(70))!, 71, (1.2 + n(72) * .3) * (border ? .8 : 1), (ROCK_RELIEF_3D.rim[0] + n(73) * ROCK_RELIEF_3D.rim[1]) * lift, .08, level - .06, .2)
      if (!border && perCell > 1 && n(75) < ROCK_RELIEF_3D.spire) {
        place(pickLandscapeVariant(kitRocks.boulders, n(76))!, 77, .62 + n(78) * .22, 1.5 + n(79) * .5, .22, level - .05, .12)
      }
      if (perCell > 1 && !border) {
        const slab = kitRocks.slabs.length && n(80) < .5
        const model = slab ? pickLandscapeVariant(kitRocks.slabs, n(81))! : pickLandscapeVariant(kitRocks.boulders, n(81))!
        place(model, 82, slab ? 1 + n(83) * .25 : .6 + n(83) * .2, slab ? .3 : .45 + n(84) * .2, .28, level - .03, .25)
      }
      if (perCell > 2 && n(90) < .6) {
        place(pickLandscapeVariant(kitRocks.boulders, n(91))!, 92, .42 + n(93) * .18, .3 + n(94) * .15, .3, level + .25 + n(95) * .2, .5)
      }
      continue
    }
    if (core) {
      // Толща: блок неровной высоты; соседние блоки разной высоты дают
      // ступенчатую гряду, как у сложенных плиток диорамы.
      // Толща темнее кромки: свет падает на верх массива, и светлый камень
      // читался бы полем кубиков, а не скалой.
      const coreHeight = 1 + cellNoise(x, y, 41) * .3
      block(x, y, level, coreHeight, pick(42).clone().multiplyScalar(.62))
      // Каждый третий блок толщи несёт валун: верх массива неровный, как у
      // сложенной скалы, а не ровное поле кубиков.
      if (detail !== 'minimal' && cellNoise(x, y, 45) < .34) {
        const n = (salt: number) => cellNoise(x, y, salt)
        object.position.set(x + .5 + (n(46) - .5) * .3, level + coreHeight + .12, y + .5 + (n(47) - .5) * .3)
        object.rotation.set((n(48) - .5) * .5, n(49) * Math.PI * 2, (n(50) - .5) * .5)
        object.scale.set(.7 + n(51) * .3, .45 + n(52) * .3, .7 + n(53) * .3)
        object.updateMatrix()
        rocks.push({ variant: Math.floor(n(54) * geometries.length) % geometries.length, matrix: object.matrix.clone(), color: pick(55).clone().multiplyScalar(.72) })
      }
      continue
    }
    // Кромка: широкая плоская глыба в основании и глыбы поменьше сверху —
    // слоистая гряда, сросшаяся с соседними клетками.
    for (let index = 0; index < perCell; index += 1) {
      const n = (salt: number) => cellNoise(x, y, salt + index * 13)
      const size = index === 0 ? 1.35 + n(1) * .3 : .7 + n(1) * .35
      const tall = index === 0 ? .7 + n(2) * .25 : .55 + n(2) * .4
      const spread = index === 0 ? .06 : .26
      const lift = index === 0 ? tall * .3 : .38 + tall * .22
      object.position.set(x + .5 + (n(3) - .5) * spread * 2, level + lift, y + .5 + (n(4) - .5) * spread * 2)
      object.rotation.set((n(5) - .5) * .4, n(6) * Math.PI * 2, (n(7) - .5) * .4)
      object.scale.set(size, tall, size * (.85 + n(8) * .3))
      object.updateMatrix()
      rocks.push({ variant: Math.floor(n(9) * geometries.length) % geometries.length, matrix: object.matrix.clone(), color: pick(10 + index) })
    }
  }
  geometries.forEach((geometry, variant) => {
    const list = rocks.filter((rock) => rock.variant === variant)
    if (!list.length) return
    const mesh = new THREE.InstancedMesh(geometry, material, list.length)
    list.forEach((rock, index) => { mesh.setMatrixAt(index, rock.matrix); mesh.setColorAt(index, rock.color) })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.computeBoundingSphere()
    group.add(mesh)
  })
  const masonry = masonryRuns.length ? createMasonryDressing(masonryRuns, 'cell-masonry') : null
  if (masonry) group.add(masonry.group)
  if (blocks.length) {
    const mesh = new THREE.InstancedMesh(blockGeometry, blockMaterial, blocks.length)
    blocks.forEach((entry, index) => { mesh.setMatrixAt(index, entry.matrix); mesh.setColorAt(index, entry.color) })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.computeBoundingSphere()
    group.add(mesh)
  }
  const disposeModels = modelInstances.length ? instanceLandscapeModels(group, modelInstances, { cast: true, receive: true }) : null
  return {
    group,
    dispose() {
      group.removeFromParent()
      group.clear()
      geometries.forEach((geometry) => geometry.dispose())
      material.dispose()
      blockGeometry.dispose()
      blockMaterial.dispose()
      masonry?.dispose()
      disposeModels?.()
    },
  }
}

/** Основание травинки и её кончик (sRGB): тёмная зелень у земли, светлая на солнце. */
const GRASS_BASE = new THREE.Color('#42512a')
const GRASS_TIP = new THREE.Color('#a9bd60')

/**
 * Низкий пучок травы: тринадцать тонких изогнутых травинок,
 * сужающихся к кончику, с переходом от тёмного основания к светлому кончику.
 * Нормали смотрят вверх: тонкая травинка освещается как газон, а не темнеет
 * изнанкой, и пучок не мерцает при повороте камеры.
 */
export function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [], normals: number[] = [], indices: number[] = []
  // Два сегмента дают изгиб. В острие уходит один треугольник.
  const blades = 13, segments = 2
  const color = new THREE.Color()
  for (let blade = 0; blade < blades; blade += 1) {
    const n = (salt: number) => cellNoise(blade, salt, 41)
    const yaw = blade / blades * Math.PI * 2 + n(1) * .9
    const lean = .038 + n(2) * .119
    const height = .086 + n(3) * .131
    const width = .019 + n(4) * .014
    // Корни занимают квадрат примерно в треть клетки после масштаба
    // экземпляра. Поэтому силуэт не собирается в одну звезду из центра.
    const rootX = (n(10) - .5) * .73, rootZ = (n(11) - .5) * .73
    const dirX = Math.cos(yaw), dirZ = Math.sin(yaw)
    // Плоскость травинки поперёк наклона: так изгиб виден сверху.
    const sideX = -dirZ, sideZ = dirX
    const first = positions.length / 3
    for (let step = 0; step <= segments; step += 1) {
      const t = step / segments
      const bend = t * t * lean
      const sharedLean = t * t * .031
      const cx = rootX + dirX * bend + Math.cos(.55) * sharedLean
      const cz = rootZ + dirZ * bend + Math.sin(.55) * sharedLean
      const cy = height * t * (1 - .16 * t * lean)
      const half = width * (1 - t) * .5 + (step === segments ? 0 : .002)
      color.copy(GRASS_BASE).lerp(GRASS_TIP, Math.pow(t, .92) * (.66 + n(13) * .33))
      for (const side of [-1, 1]) {
        positions.push(cx + sideX * half * side, cy, cz + sideZ * half * side)
        colors.push(color.r, color.g, color.b)
        normals.push(dirX * .243, .97, dirZ * .243)
      }
    }
    for (let step = 0; step < segments; step += 1) {
      const a = first + step * 2
      indices.push(a, a + 1, a + 3)
      if (step < segments - 1) indices.push(a, a + 3, a + 2)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setIndex(indices)
  return geometry
}

/** Стебель и неглубокая чашка. Сбоку виден край лепестков, сверху — пыльца. */
export function createGrassFlowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [0, .118, 0], indices: number[] = []
  const colors = [1, .61, .075]
  for (let petal = 0; petal < 5; petal += 1) {
    const angle = petal / 5 * Math.PI * 2
    const base = positions.length / 3
    for (const [radius, offset] of [[.012, -.5], [.03, 0], [.012, .5]] as const) {
      positions.push(Math.cos(angle + offset * .7) * radius, .115 + radius * .44, Math.sin(angle + offset * .7) * radius)
      colors.push(1, 1, 1)
    }
    indices.push(0, base + 2, base + 1, 0, base + 1, base)
  }
  for (const [dx, dz] of [[.0025, 0], [0, .0025]]) {
    const base = positions.length / 3
    positions.push(-dx, 0, -dz, dx, 0, dz, dx, .118, dz, -dx, .118, -dz)
    for (let i = 0; i < 4; i++) colors.push(.138, .39, .07)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions.map((_, index) => index % 3 === 1 ? 1 : 0), 3))
  geometry.setIndex(indices)
  return geometry
}

const FLOWER_COLORS = ['#f4f1e4', '#f2d24b', '#c9a6e8', '#f0a4b4'].map((value) => new THREE.Color(value))

/**
 * Трава на проходимых травяных клетках без предметов. Густота не ровная:
 * пятна гуще и реже по низкочастотному шуму, а у края газона — у дороги,
 * стены, мостовой или предмета — трава всегда гуще и прячет прямую кромку
 * клетки. Изредка в траве цветы. На «Экономном» травы нет вовсе.
 *
 * `carpet` — густой ковёр: вместо пятен — мелкие пучки ровной сеткой с
 * разбросом по всей клетке газона (4×4 на «Высоком», 3×3 на «Обычном»),
 * кромка и цветы — как прежде.
 */
export type GrassTuftStyle = 'tufts' | 'carpet'

// Мелкий природный декор закрывает только собственную модель. Если вырезать
// под него всю клетку, на газоне появляются правильные квадраты проплешин.
const NATURAL_DETAIL_GRASS_OVERLAY = new Set([
  'grass_tuft', 'rock_small', 'pebbles', 'rock_cluster', 'boulder', 'boulder_split',
  'scree', 'desert_boulders', 'dead_bramble', 'fallen_log', 'leaf_litter',
  'mushroom_cluster', 'flowers', 'scorch_mark', 'floor_crack',
])
const WOODLAND_COVER = new Set(['tree_birch', 'tree_pine', 'tree_spruce', 'tree_oak', 'bush', 'shrub', 'fern', 'forest_plant'])

type GrassSurfaceSampler = (x: number, z: number, fallback: number) => number

/**
 * Читает только верхние вершины одной регулярной сетки пола. Индексирование
 * по мировым X/Z позволяет пересадить десятки тысяч корней без обхода всех
 * треугольников на каждый экземпляр.
 */
function grassSurfaceSampler(geometry: THREE.BufferGeometry): GrassSurfaceSampler | null {
  const grid = geometry.userData.grassSurfaceGrid as {
    firstByCell: Int32Array
    width: number
    height: number
    subdivisions: number
  } | undefined
  const position = geometry.getAttribute('position')
  if (!grid || !position || !grid.firstByCell.length) return null
  const steps = Math.max(1, Math.round(grid.subdivisions)), stride = steps + 1
  return (x, z, fallback) => {
    const cellX = Math.floor(x), cellZ = Math.floor(z)
    if (cellX < 0 || cellZ < 0 || cellX >= grid.width || cellZ >= grid.height) return fallback
    const first = grid.firstByCell[cellZ * grid.width + cellX]
    if (first < 0) return fallback
    const x0 = position.getX(first), z0 = position.getZ(first)
    const x1 = position.getX(first + steps * stride), z1 = position.getZ(first + steps)
    const tx = THREE.MathUtils.clamp((x - x0) / Math.max(1e-6, x1 - x0), 0, 1)
    const tz = THREE.MathUtils.clamp((z - z0) / Math.max(1e-6, z1 - z0), 0, 1)
    const fx = Math.min(steps - 1, Math.max(0, Math.floor(tx * steps)))
    const fz = Math.min(steps - 1, Math.max(0, Math.floor(tz * steps)))
    const u = tx * steps - fx, v = tz * steps - fz
    const a = first + fx * stride + fz
    const b = a + 1, d = a + stride, c = d + 1
    const ya = position.getY(a), yb = position.getY(b), yc = position.getY(c), yd = position.getY(d)
    // Треугольники пола имеют диагональ a→c, поэтому выбираем настоящую
    // плоскость треугольника, а не среднее четырёх соседних вершин.
    if (v >= u) return ya * (1 - v) + yb * (v - u) + yc * u
    return ya * (1 - u) + yd * (u - v) + yc * v
  }
}

/** Поле границы травы (`board3d-ground-blend`): травинки растут по нему, а не по клеткам. */
export type GrassBlendField = { touched(x: number, y: number): boolean; grassAt(px: number, pz: number): number; liftAt?(px: number, pz: number): number }

export function createGrassTufts(map: TacticalMap, props: readonly TacticalProp[], detail: LandscapeDetail, style: GrassTuftStyle = 'tufts', blend: GrassBlendField | null = null): LandscapeInstances | null {
  if (detail === 'minimal') return null
  const occupied = new Set<string>()
  const shade = new Set<string>()
  const meadow = map.locationId?.startsWith('astohan-') && !['cave', 'mountain', 'swamp'].includes(map.theme)
  for (const prop of props) {
    // grass_tuft — декоративная отметка карты. Она не должна вырезать целую
    // клетку из ковра, иначе отдельные кочки остаются как вырванные острова.
    if (!prop.interactive && NATURAL_DETAIL_GRASS_OVERLAY.has(prop.assetId)) continue
    const cover = meadow && WOODLAND_COVER.has(prop.assetId) ? shade : occupied
    for (const point of prop.footprint.length ? prop.footprint : [{ x: prop.x, y: prop.y }]) cover.add(`${Math.floor(point.x)},${Math.floor(point.y)}`)
  }
  const lawn = (x: number, y: number) => {
    const cell = cellAt(map, x, y)
    return Boolean(cell?.revealed && cell.passable && cell.material === 'grass' && cell.surface === 'none')
  }
  const density = detail === 'full' ? 1 : .55
  const woodland = map.theme === 'forest' || map.locationId === 'astohan-eldrin-heart'
  const heath = map.locationId === 'astohan-ash-watch' || map.locationId === 'astohan-lomar-tower'
  // Общая партия газона тянулась на всю карту. Крупный план теперь
  // отсекает дальние участки штатной проверкой сферы каждого InstancedMesh.
  const tufts = new Map<number, Array<{ matrix: THREE.Matrix4; color: THREE.Color }>>()
  const chunksAcross = Math.ceil(map.width / LANDSCAPE_CHUNK)
  const flowers: Array<{ matrix: THREE.Matrix4; color: THREE.Color }> = []
  const object = new THREE.Object3D()
  const tint = new THREE.Color()
  const grassY = (x: number, y: number) => terrainHeightAt(map, x, y)
    + (style === 'carpet' ? TILE_JITTER + .004 : tileLift(x, y) + .004)
  const place = (x: number, y: number, px: number, pz: number, scale: number, salt: number) => {
    // Мягкая кромка: там, где на клетку травы зашла земля, травинок нет.
    if (blend) { const share = blend.grassAt(px, pz); if (share >= 0 && share < .5) return }
    const n = (value: number) => cellNoise(x, y, salt + value)
    // У подножия уступа травинка встаёт на откос, а не под него.
    object.position.set(px, grassY(x, y) + (blend?.liftAt?.(px, pz) ?? 0), pz)
    object.rotation.set(0, n(3) * Math.PI * 2, 0)
    object.scale.set(scale, scale * (.64 + n(5) * .48), scale)
    object.updateMatrix()
    // Пучки чуть разнятся: свежие, потемнее, изредка подсохшие.
    const dry = n(6) > (heath ? .58 : woodland ? .95 : .83)
    const hue = cellNoise(Math.floor(px / 3), Math.floor(pz / 3), 663)
    tint.setRGB(dry ? 1.17 : (woodland ? .42 : .64) + hue * .28,
      dry ? .82 : .68 + n(8) * .12 + hue * .21, dry ? .41 : woodland ? .96 : .63 + n(9) * .19)
    const key = Math.floor(y / LANDSCAPE_CHUNK) * chunksAcross + Math.floor(x / LANDSCAPE_CHUNK)
    let chunk = tufts.get(key)
    if (!chunk) { chunk = []; tufts.set(key, chunk) }
    chunk.push({ matrix: object.matrix.clone(), color: tint.clone() })
  }
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (!lawn(x, y) || occupied.has(`${x},${y}`)) continue
    if (style === 'carpet') {
      // Ковёр: сетка с разбросом внутри своей ячейки — клетка покрыта целиком.
      const side = detail === 'full' ? 4 : 3
      for (let row = 0; row < side; row += 1) for (let column = 0; column < side; column += 1) {
        const index = row * side + column
        const n = (salt: number) => cellNoise(x, y, 300 + salt + index * 13)
        place(x, y, x + (column + .15 + n(1) * .7) / side, y + (row + .15 + n(2) * .7) / side, .5 + n(4) * .3, 300 + index * 13)
      }
    } else {
      // Пятна: плавный шум на сетке в три клетки.
      const patch = smoothNoise(x / 3.2, y / 3.2, 23)
      // Под кронами узкая поросль оставляет место корням.
      const base = shade.has(`${x},${y}`) ? 1 + Math.round(patch * 1.5)
        : meadow ? Math.floor((4.8 + patch * 5 + cellNoise(x, y, 21)) * (detail === 'full' ? 1 : .84))
        : Math.floor((patch * 4 + cellNoise(x, y, 21)) * density)
      for (let index = 0; index < base; index += 1) {
        const n = (salt: number) => cellNoise(x, y, salt + index * 17)
        // Четыре первые куртины разнесены по четвертям клетки. Остальные
        // разбросаны свободно, поэтому луг не выдаёт сетку и не лысеет.
        const quadrant = meadow && base >= 4 && index < 4
        const px = quadrant ? (index % 2 + n(1)) * .45 : n(1) * .9
        const pz = quadrant ? (Math.floor(index / 2) + n(2)) * .45 : n(2) * .9
        place(x, y, x + .05 + px, y + .05 + pz, .54 + n(4) * .26 + patch * .35, index * 17)
      }
    }
    // Кромка газона: у каждой стороны, где кончается трава, — пучки вдоль края.
    const sides = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const
    sides.forEach(([dx, dy], side) => {
      const open = lawn(x + dx, y + dy) && !occupied.has(`${x + dx},${y + dy}`)
      if (open) return
      const count = Math.round((2 + cellNoise(x, y, 60 + side)) * density)
      for (let index = 0; index < count; index += 1) {
        const n = (salt: number) => cellNoise(x, y, 70 + side * 13 + index * 7 + salt)
        const along = .12 + n(1) * .76
        const inset = .05 + n(2) * .12
        const px = dx ? (dx > 0 ? x + 1 - inset : x + inset) : x + along
        const pz = dy ? (dy > 0 ? y + 1 - inset : y + inset) : y + along
        place(x, y, px, pz, .58 + n(3) * .27, 200 + side * 31 + index * 7)
      }
    })
    // Цветы: редкие поляны, по два-три цветка рядом.
    if ((detail === 'full' || meadow) && smoothNoise(x / 2.5, y / 2.5, 91) > (heath ? .73 : .62)
      && cellNoise(x, y, 93) > (detail === 'full' ? .45 : .61)) {
      const color = FLOWER_COLORS[Math.floor(cellNoise(Math.floor(x / 3), Math.floor(y / 3), 94) * FLOWER_COLORS.length)]
      const count = 2 + Math.floor(cellNoise(x, y, 95) * 3)
      for (let index = 0; index < count; index += 1) {
        const n = (salt: number) => cellNoise(x, y, 100 + index * 11 + salt)
        const fx = x + .15 + n(1) * .7, fz = y + .15 + n(3) * .7
        if (blend) { const share = blend.grassAt(fx, fz); if (share >= 0 && share < .5) continue }
        object.position.set(fx, grassY(x, y) - .008 + (blend?.liftAt?.(fx, fz) ?? 0), fz)
        object.rotation.set((n(4) - .5) * .4, n(5) * Math.PI * 2, (n(6) - .5) * .4)
        object.scale.setScalar(.8 + n(7) * .5)
        object.updateMatrix()
        flowers.push({ matrix: object.matrix.clone(), color })
      }
    }
  }
  // Язык травы на соседнем покрытии: ковёр продолжается до мягкой кромки.
  if (blend) for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (lawn(x, y) || occupied.has(`${x},${y}`) || !blend.touched(x, y)) continue
    const side = style === 'carpet' ? (detail === 'full' ? 4 : 3) : 2
    for (let row = 0; row < side; row += 1) for (let column = 0; column < side; column += 1) {
      const index = row * side + column
      const n = (salt: number) => cellNoise(x, y, 500 + salt + index * 13)
      const px = x + (column + .15 + n(1) * .7) / side, pz = y + (row + .15 + n(2) * .7) / side
      if (blend.grassAt(px, pz) > .58) place(x, y, px, pz, .46 + n(4) * .28, 500 + index * 13)
    }
  }
  if (!tufts.size) return null
  const group = new THREE.Group()
  group.name = 'landscape-grass'
  const geometry = createGrassTuftGeometry()
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85, metalness: 0, side: THREE.DoubleSide })
  // У травинок обе стороны освещены рассеянным светом неба. На низкой
  // камере перевёрнутая нормаль превращала половину пучка в чёрные иглы.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal *= faceDirection;')
  }
  material.customProgramCacheKey = () => 'meadow-leaves-v1'
  const blades = Array.from(tufts.values(), chunk => {
    const mesh = new THREE.InstancedMesh(geometry, material, chunk.length)
    chunk.forEach((tuft, index) => { mesh.setMatrixAt(index, tuft.matrix); mesh.setColorAt(index, tuft.color) })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.name = 'landscape-grass-blades'
    mesh.receiveShadow = true
    mesh.computeBoundingSphere()
    group.add(mesh)
    return mesh
  })
  const flowerGeometry = flowers.length ? createGrassFlowerGeometry() : null
  const flowerMaterial = flowers.length ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7, metalness: 0, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: .04 }) : null
  const blossoms = flowerGeometry && flowerMaterial ? new THREE.InstancedMesh(flowerGeometry, flowerMaterial, flowers.length) : null
  const bloomHeights = new Float32Array(flowers.length)
  if (blossoms) {
    blossoms.name = 'landscape-flowers'
    flowers.forEach((flower, index) => {
      blossoms.setMatrixAt(index, flower.matrix)
      blossoms.setColorAt(index, flower.color)
      const e = flower.matrix.elements
      bloomHeights[index] = e[13] - terrainHeightAt(map, e[12], e[14]) - tileLift(Math.floor(e[12]), Math.floor(e[14]))
    })
    blossoms.instanceMatrix.needsUpdate = true
    if (blossoms.instanceColor) blossoms.instanceColor.needsUpdate = true
    blossoms.computeBoundingSphere()
    group.add(blossoms)
  }
  let disposed = false
  const setSurfaceGeometry = (key: string, surfaceGeometry: THREE.BufferGeometry) => {
    if (disposed || key !== 'grass') return
    const sample = grassSurfaceSampler(surfaceGeometry)
    if (!sample) return
    const matrix = new THREE.Matrix4()
    for (const mesh of blades) {
      for (let index = 0; index < mesh.count; index++) {
        mesh.getMatrixAt(index, matrix)
        const slope = blend?.liftAt?.(matrix.elements[12], matrix.elements[14]) ?? 0
        matrix.elements[13] = sample(matrix.elements[12], matrix.elements[14], matrix.elements[13] - slope) + slope
        mesh.setMatrixAt(index, matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
    }
    if (blossoms) {
      for (let index = 0; index < blossoms.count; index++) {
        blossoms.getMatrixAt(index, matrix)
        const e = matrix.elements
        e[13] = sample(e[12], e[14], e[13] - bloomHeights[index]) + bloomHeights[index]
        blossoms.setMatrixAt(index, matrix)
      }
      blossoms.instanceMatrix.needsUpdate = true
      blossoms.computeBoundingSphere()
    }
  }
  return {
    group,
    setSurfaceGeometry,
    dispose() {
      disposed = true
      group.removeFromParent()
      group.clear()
      for (const mesh of blades) mesh.dispose()
      blossoms?.dispose()
      geometry.dispose()
      material.dispose()
      flowerGeometry?.dispose()
      flowerMaterial?.dispose()
    },
  }
}

/** Наибольшая ширина мостика поперёк пролёта, в клетках. */
const BRIDGE_MAX_WIDTH = 4

function isDeckCell(map: TacticalMap, x: number, y: number) {
  const cell = cellAt(map, x, y)
  return Boolean(cell?.revealed && cell.passable && cell.surface !== 'water')
}

/** Короткая полоса настила через клетку вдоль оси упирается в воду с обеих сторон. */
function spansWater(map: TacticalMap, x: number, y: number, dx: number, dy: number) {
  let length = 1
  const end = (sign: number) => {
    let cx = x + dx * sign, cy = y + dy * sign
    while (isDeckCell(map, cx, cy)) {
      length += 1
      if (length > BRIDGE_MAX_WIDTH) return false
      cx += dx * sign; cy += dy * sign
    }
    return isWaterCell(map, cx, cy)
  }
  return end(-1) && end(1)
}

/**
 * Мост: проходимая клетка, через которую короткая полоса настила упирается в
 * воду с обеих сторон. Генератор не ставит для моста отдельного предмета —
 * переправа задана материалом клеток, — поэтому перила вдоль воды и балки
 * достраивает представление. Берег под правило не попадает: его полоса
 * уходит на сушу.
 */
export function bridgeSpan(map: TacticalMap, x: number, y: number): 'x' | 'y' | null {
  if (!isDeckCell(map, x, y)) return null
  // Вода сверху и снизу полосы — настил идёт вдоль x.
  if (spansWater(map, x, y, 0, 1)) return 'x'
  if (spansWater(map, x, y, 1, 0)) return 'y'
  return null
}

/** Вертикальный масштаб пролёта Kenney: перила поднимаются примерно на треть клетки над настилом. */
const BRIDGE_MODEL_HEIGHT_SCALE = 1.6
/** Высота середины настила пролёта Kenney над его основанием, в приведённой модели. */
const BRIDGE_MODEL_DECK = .2

export type BridgeStrip = { x: number; y: number; span: 'x' | 'y'; width: number; level: number }

/**
 * Полосы настила поперёк пролёта для моделей моста: для 'x' полоса идёт вдоль
 * y, для 'y' — вдоль x. Полоса с клетками разной высоты (террасы в футах)
 * моделью не покрывается: одна секция легла бы над частью настила.
 */
export function bridgeModelStrips(map: TacticalMap): BridgeStrip[] {
  const strips: BridgeStrip[] = []
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    const span = bridgeSpan(map, x, y)
    if (!span) continue
    const [ax, ay] = span === 'x' ? [0, 1] : [1, 0]
    if (bridgeSpan(map, x - ax, y - ay) === span) continue
    const level = terrainHeightAt(map, x, y)
    let width = 1
    let flat = true
    while (width < BRIDGE_MAX_WIDTH && bridgeSpan(map, x + ax * width, y + ay * width) === span) {
      if (Math.abs(terrainHeightAt(map, x + ax * width, y + ay * width) - level) > .01) flat = false
      width += 1
    }
    if (flat) strips.push({ x, y, span, width, level })
  }
  return strips
}

/**
 * Мост из моделей набора: на каждую полосу настила — одна секция Kenney,
 * растянутая поперёк на всю ширину полосы, поэтому перила стоят только по
 * внешним краям, а не между полосами. Настил секции утоплен под плитку: по
 * мосту ходят по той же плитке-настилу, что и в 2D, а модель добавляет
 * перила, стойки и арку балок над водой.
 */
function bridgeModelInstances(strips: readonly BridgeStrip[], model: LandscapeModel): ModelInstance[] {
  const object = new THREE.Object3D()
  return strips.map((strip) => {
    const { x, y, span, width, level } = strip
    object.position.set(x + (span === 'x' ? .5 : width / 2), level - .006 - BRIDGE_MODEL_DECK * BRIDGE_MODEL_HEIGHT_SCALE, y + (span === 'x' ? width / 2 : .5))
    object.rotation.set(0, span === 'x' ? 0 : Math.PI / 2, 0)
    object.scale.set(1 / Math.max(.5, model.size.x), BRIDGE_MODEL_HEIGHT_SCALE, width / Math.max(.5, model.size.z))
    object.updateMatrix()
    return { model, matrix: object.matrix.clone(), color: null, tone: null }
  })
}

export function bridgeStructuralRole(map: TacticalMap): 'rope_bridge' | 'swamp_boardwalk' {
  const theme = `${map.theme ?? ''} ${map.locationId ?? ''} ${map.levelLabel ?? ''}`.toLowerCase()
  return /swamp|marsh|bog|болот|топь/u.test(theme) ? 'swamp_boardwalk' : 'rope_bridge'
}

/** Роль моста нужна загрузчику только если на карте есть ровный пролёт. */
export function structuralBridgeRolesForMap(map: TacticalMap): StructuralRole[] {
  return bridgeModelStrips(map).length ? [bridgeStructuralRole(map)] : []
}

function structuralBridgeInstances(
  strips: readonly BridgeStrip[],
  assets: StructuralModelAssets,
  role: 'rope_bridge' | 'swamp_boardwalk',
) {
  return strips.flatMap((strip) => {
    const { x, y, span, width, level } = strip
    const longitudinalZ = role === 'rope_bridge'
    const model = structuralInstance(assets, {
      role,
      x: x + (span === 'x' ? .5 : width / 2),
      y: level - .025,
      z: y + (span === 'x' ? width / 2 : .5),
      // span — направление движения по мосту, width — поперечная ширина.
      // У верёвочного моста продольные канаты идут по локальной Z,
      // у болотного настила продольные лаги — по локальной X.
      yaw: longitudinalZ === (span === 'x') ? Math.PI / 2 : 0,
      // Модель моста занимает только игровые клетки, перила остаются внутри
      // полосы; вода под ней не становится проходимой от одного GLB.
      width: longitudinalZ ? Math.max(1, width) : .98,
      height: .62,
      depth: longitudinalZ ? .98 : Math.max(1, width),
      // Настил обязан закрыть пролёт от края до края: здесь растяжение — суть.
      fit: 'stretch',
    })
    return model ? [model] : []
  })
}

/**
 * Кувшинки на глади и тростник у берега — только из набора моделей: у
 * процедурного варианта их нет. Выбор клетки, варианта и поворота —
 * детерминированно по шуму клетки; на «Экономном» не ставятся.
 */
export function createWaterPlants(map: TacticalMap, detail: LandscapeDetail, kit: LandscapeKit | null): LandscapeInstances | null {
  if (detail === 'minimal' || !kit) return null
  // В пещере, шахте и постройках у воды нет ни солнца, ни тростника.
  const theme = String(map.theme ?? '').toLowerCase()
  if (theme === 'cave' || theme === 'mine' || BUILT_THEMES.has(theme)) return null
  const lilies = landscapeModelsOf(kit, 'lily')
  const reeds = landscapeModelsOf(kit, 'reed')
  if (!lilies.length && !reeds.length) return null
  const instances: ModelInstance[] = []
  const object = new THREE.Object3D()
  const place = (model: LandscapeModel, px: number, base: number, pz: number, footprint: number, height: number, yaw: number) => {
    object.position.set(px, base, pz)
    object.rotation.set(0, yaw, 0)
    object.scale.set(footprint, height / Math.max(.02, model.size.y), footprint)
    object.updateMatrix()
    instances.push({ model, matrix: object.matrix.clone(), color: null, tone: null })
  }
  const lilyChance = detail === 'full' ? .32 : .2
  const shallowZones = waterShallowsZones(map)
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    const cell = cellAt(map, x, y)
    if (!cell?.revealed || cell.surface !== 'water' || cell.passable || (shallowZones.size > 0 && !shallowZones.has(cell.zone))) continue
    const n = (salt: number) => cellNoise(x, y, salt)
    const level = terrainHeightAt(map, x, y)
    // Берег — ближайшая сторона суши: тростник растёт у неё, из дна.
    const land = ([[0, -1], [1, 0], [0, 1], [-1, 0]] as const).filter(([dx, dy]) => {
      const cell = cellAt(map, x + dx, y + dy)
      return Boolean(cell?.revealed && cell.surface !== 'water' && cell.passable)
    })
    if (reeds.length && land.length && n(101) < .5) {
      const [dx, dy] = land[Math.floor(n(102) * land.length) % land.length]
      const clumps = detail === 'full' ? 2 : 1
      for (let index = 0; index < clumps; index += 1) {
        const m = (salt: number) => cellNoise(x, y, salt + index * 7)
        const along = (m(103) - .5) * .6
        place(pickLandscapeVariant(reeds, m(104))!, x + .5 + dx * .3 + (dy ? along : 0), level - WATER_BED_DEPTH, y + .5 + dy * .3 + (dx ? along : 0),
          .32 + m(105) * .16, .5 + m(106) * .2, m(107) * Math.PI * 2)
      }
    }
    if (lilies.length && n(110) < lilyChance) {
      const count = 1 + (n(111) < .4 ? 1 : 0)
      for (let index = 0; index < count; index += 1) {
        const m = (salt: number) => cellNoise(x, y, salt + index * 5)
        place(pickLandscapeVariant(lilies, m(112))!, x + .2 + m(113) * .6, level - WATER_SURFACE_DEPTH - .012, y + .2 + m(114) * .6,
          .26 + m(115) * .14, .03, m(116) * Math.PI * 2)
      }
    }
  }
  if (!instances.length) return null
  const group = new THREE.Group()
  group.name = 'landscape-water-plants'
  // Мелкие растения не бросают тень: экономия на картах теней.
  const disposeModels = instanceLandscapeModels(group, instances, { cast: false, receive: true })
  return {
    group,
    dispose() {
      group.removeFromParent()
      group.clear()
      disposeModels()
    },
  }
}

/**
 * Перила и балки моста. С набором моделей ровные полосы настила получают
 * секции Kenney, остальные клетки моста — процедурные перила из брусков.
 */
export function createBridgeRails(map: TacticalMap, kit: LandscapeKit | null = null, structuralAssets: StructuralModelAssets | null = null): LandscapeInstances | null {
  const structuralRole = bridgeStructuralRole(map)
  const styledBridge = structuralTemplate(structuralAssets, structuralRole)
  const bridgeModels = landscapeModelsOf(kit, 'bridge')
  const bridgeModel = styledBridge ? null : bridgeModels.find((entry) => entry.key === 'bridge-wood') ?? bridgeModels[0] ?? null
  const strips = styledBridge || bridgeModel ? bridgeModelStrips(map) : []
  const covered = new Set<string>()
  for (const strip of strips) for (let index = 0; index < strip.width; index += 1) {
    covered.add(strip.span === 'x' ? `${strip.x},${strip.y + index}` : `${strip.x + index},${strip.y}`)
  }
  const pieces: THREE.Matrix4[] = []
  const object = new THREE.Object3D()
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    object.position.set(x, y, z)
    object.rotation.set(0, 0, 0)
    object.scale.set(sx, sy, sz)
    object.updateMatrix()
    pieces.push(object.matrix.clone())
  }
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    const span = bridgeSpan(map, x, y)
    if (!span || covered.has(`${x},${y}`)) continue
    const level = terrainHeightAt(map, x, y)
    // Перила — только по сторонам, обращённым к воде.
    const sides: Array<[number, number]> = span === 'x' ? [[0, -1], [0, 1]] : [[-1, 0], [1, 0]]
    for (const [dx, dy] of sides) {
      if (!isWaterCell(map, x + dx, y + dy)) continue
      if (span === 'x') {
        const z = y + .5 + dy * .44
        box(x + .5, level + .36, z, 1.02, .06, .07)
        box(x + .14, level + .19, z, .08, .38, .08)
        box(x + .86, level + .19, z, .08, .38, .08)
      } else {
        const px = x + .5 + dx * .44
        box(px, level + .36, y + .5, .07, .06, 1.02)
        box(px, level + .19, y + .14, .08, .38, .08)
        box(px, level + .19, y + .86, .08, .38, .08)
      }
    }
    // Балка под настилом видна над водой и держит мост визуально.
    if (span === 'x') box(x + .5, level - .1, y + .5, 1, .1, .86)
    else box(x + .5, level - .1, y + .5, .86, .1, 1)
  }
  if (!pieces.length && !strips.length) return null
  const group = new THREE.Group()
  group.name = 'landscape-bridges'
  group.userData.bridgeSource = styledBridge ? 'style-models' : strips.length ? 'models' : 'procedural'
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshStandardMaterial({ color: '#6b4b30', roughness: .85, metalness: 0 })
  if (pieces.length) {
    const mesh = new THREE.InstancedMesh(geometry, material, pieces.length)
    pieces.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
    mesh.instanceMatrix.needsUpdate = true
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.computeBoundingSphere()
    group.add(mesh)
  }
  if (styledBridge) for (const model of structuralBridgeInstances(strips, structuralAssets!, structuralRole)) group.add(model)
  const disposeModels = bridgeModel && strips.length
    ? instanceLandscapeModels(group, bridgeModelInstances(strips, bridgeModel), { cast: true, receive: true }) : null
  return {
    group,
    dispose() {
      group.removeFromParent()
      group.clear()
      geometry.dispose()
      material.dispose()
      disposeModels?.()
    },
  }
}
