/**
 * Следы стихий на карте (этап Г2 плана `docs/vision-plan.md`).
 *
 * Сервер пишет след событием `TerrainMarked` в `mechanics.terrain_marks`
 * (`rust/crates/sk-rules/src/terrain_marks.rs`) и отдаёт игроку только
 * открытые ему клетки текущей карты. Здесь — чтение следа и его рисунок на
 * земле: выжженная земля, иней, лужа кислоты. Слой один для 2D-доски и для
 * покрытия пола в 3D; объёмное пламя горящей травы — `board3d-terrain-marks.ts`.
 *
 * Вода временно замерзает или проводит ток. Горящая трава с
 * 2026-12-04 поджигает вошедших в бою — правило дома «как в BG3»
 * (`rust/crates/sk-rules/src/burning_surface.rs`); клиент только предупреждает
 * о ней в предпросмотре хода (`moveFireSteps`).
 */

import type { BoardContext2D, BoardEffectRenderer } from './board-render'

export type TerrainMarkKind = 'scorch' | 'frost' | 'acid' | 'ice' | 'charged' | 'oil'

export type TerrainMark = {
  id: string
  kind: string
  location_id?: string
  damage_type?: string
  spell_id?: string | null
  cells?: ReadonlyArray<{ x: number; y: number; surface?: string }>
  burning_cells?: ReadonlyArray<{ x: number; y: number }>
  round?: number | null
  minute?: number | null
  burn_until_round?: number | null
  burn_until_minute?: number | null
}

/** Часы состояния, по которым решается, горит ли след. */
export type TerrainClock = { combatActive: boolean; round: number; minute: number }

/** Клетка следа для рисунка: вид, горит ли сейчас, зерно разброса. */
export type TerrainMarkCell = { x: number; y: number; kind: TerrainMarkKind; burning: boolean; seed: number }

const KINDS: ReadonlySet<string> = new Set(['scorch', 'frost', 'acid'])

/** Детерминированный шум клетки: рисунок следа не дрожит между кадрами. */
export function terrainNoise(seed: number) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return value - Math.floor(value)
}

/**
 * Горит ли след сейчас — то же правило, что `terrain_marks::burning_now` на
 * сервере: в бою — пока не прошли раунды следа, вне боя — пока не вышла его
 * минута; след, оставленный вне боя, раундов не имеет и горит до минуты.
 */
export function terrainMarkBurning(mark: TerrainMark, clock: TerrainClock) {
  if (!mark.burning_cells?.length) return false
  const minuteLeft = typeof mark.burn_until_minute === 'number' && clock.minute < mark.burn_until_minute
  if (clock.combatActive && typeof mark.burn_until_round === 'number') return clock.round <= mark.burn_until_round && minuteLeft
  return minuteLeft
}

/**
 * Клетки следов текущей карты в порядке появления: поздний след перекрывает
 * ранний (сервер и сам стирает клетки под новым следом — здесь это страховка
 * для сырого состояния ведущего).
 */
export function terrainMarkCells(
  marks: ReadonlyArray<TerrainMark> | null | undefined,
  clock: TerrainClock,
  locationId?: string | null,
): TerrainMarkCell[] {
  const byCell = new Map<string, TerrainMarkCell>()
  for (const mark of marks ?? []) {
    if (!mark || !KINDS.has(mark.kind)) continue
    if (locationId != null && mark.location_id != null && mark.location_id !== locationId) continue
    const burning = terrainMarkBurning(mark, clock)
    const alight = new Set((burning ? mark.burning_cells ?? [] : []).map((cell) => `${cell.x},${cell.y}`))
    for (const cell of mark.cells ?? []) {
      if (!Number.isFinite(cell.x) || !Number.isFinite(cell.y)) continue
      const key = `${cell.x},${cell.y}`
      byCell.delete(key)
      const surface = cell.surface
      if (surface === 'thawed') continue
      const water = surface === 'ice' || surface === 'charged'
      if (water && (clock.minute >= (mark.minute ?? 0) + 1
        || (clock.combatActive && typeof mark.round === 'number'
          && (clock.round < mark.round || clock.round > mark.round + (surface === 'ice' ? 2 : 1))))) continue
      byCell.set(key, {
        x: cell.x, y: cell.y, kind: water ? surface : mark.kind as TerrainMarkKind, burning: alight.has(key),
        seed: terrainNoise(cell.x * 31.7 + cell.y * 17.3 + 5.1),
      })
    }
  }
  return [...byCell.values()]
}

/** Клетки, где сейчас горит: для объёмного пламени 3D-доски. */
export function burningGroundCells(cells: ReadonlyArray<TerrainMarkCell>) {
  return cells.filter((cell) => cell.burning).map(({ x, y, seed }) => ({ x, y, seed }))
}

type Blot = { dx: number; dy: number; radius: number; alpha: number }

/** Пятно клетки: несколько кругов с разбросом — край получается неровным. */
function blots(seed: number, count: number, spread: number, radius: number, alpha: number): Blot[] {
  return Array.from({ length: count }, (_, index) => ({
    dx: (terrainNoise(seed * 91 + index * 3.1) - .5) * spread,
    dy: (terrainNoise(seed * 57 + index * 7.7) - .5) * spread,
    radius: radius * (.62 + .5 * terrainNoise(seed * 13 + index * 5.3)),
    alpha: alpha * (.7 + .3 * terrainNoise(seed * 29 + index)),
  }))
}

function disc(context: BoardContext2D, x: number, y: number, radius: number) {
  context.beginPath()
  context.arc(x, y, Math.max(.5, radius), 0, Math.PI * 2)
  context.fill()
}

/** Мягкий круг без градиента канвы: вложенные полупрозрачные диски. */
function softDisc(context: BoardContext2D, x: number, y: number, radius: number, alpha: number) {
  for (const [share, weight] of [[1, .28], [.78, .34], [.52, .38]] as const) {
    context.globalAlpha = alpha * weight
    disc(context, x, y, radius * share)
  }
}

function drawScorch(context: BoardContext2D, cell: TerrainMarkCell, size: number, flicker: number) {
  const cx = (cell.x + .5) * size, cy = (cell.y + .5) * size
  context.fillStyle = '#17110c'
  for (const blot of blots(cell.seed, 5, .8, .6, .46)) softDisc(context, cx + blot.dx * size, cy + blot.dy * size, blot.radius * size, blot.alpha)
  // Пепел: светлые крупинки поверх сажи.
  context.fillStyle = '#8f8676'
  for (let index = 0; index < 4; index += 1) {
    context.globalAlpha = .34
    disc(context, cx + (terrainNoise(cell.seed * 71 + index) - .5) * size * .8, cy + (terrainNoise(cell.seed * 43 + index * 2.3) - .5) * size * .8, size * .022)
  }
  if (!cell.burning) return
  // Жар под пламенем: тлеющее пятно и угли.
  context.fillStyle = '#ff6a1c'
  softDisc(context, cx, cy, size * .44, .34 + .12 * flicker)
  context.fillStyle = '#ffc45a'
  for (let index = 0; index < 5; index += 1) {
    context.globalAlpha = .55 + .35 * terrainNoise(cell.seed * 7 + index + Math.floor(flicker * 6))
    disc(context, cx + (terrainNoise(cell.seed * 19 + index * 1.7) - .5) * size * .7, cy + (terrainNoise(cell.seed * 23 + index * 4.1) - .5) * size * .7, size * .028)
  }
}

/** Предмет карты «гарь»: пол, обугленный пожаром (`place_states` сервера). */
export const SCORCH_PROP_ASSET = 'scorch_mark'

/** Зерно пятна гари по месту предмета: рисунок не дрожит между кадрами. */
export function scorchPropSeed(x: number, y: number) {
  return terrainNoise(x * 31.7 + y * 17.3 + 5.1)
}

/** Во сколько раз пятно гари шире клетки при таком масштабе предмета. */
export function scorchPropReach(scale: number) {
  return .55 + .3 * Math.max(.5, Math.min(2, Number.isFinite(scale) ? scale : 1))
}

/**
 * Пятно гари вокруг начала координат: та же сажа и пепел, что у следа
 * заклинания, без жара. Штамп из атласа на каждой клетке читался наклейкой по
 * сетке; мягкие пятна соседних клеток сливаются в сплошную подпалину.
 */
export function paintScorchBlot(context: BoardContext2D, size: number, seed: number, reach = 1) {
  context.fillStyle = '#17110c'
  for (const blot of blots(seed, 5, .8 * reach, .6 * reach, .5)) softDisc(context, blot.dx * size, blot.dy * size, blot.radius * size, blot.alpha)
  context.fillStyle = '#8f8676'
  for (let index = 0; index < 4; index += 1) {
    context.globalAlpha = .34
    disc(context, (terrainNoise(seed * 71 + index) - .5) * size * .8 * reach, (terrainNoise(seed * 43 + index * 2.3) - .5) * size * .8 * reach, size * .022)
  }
  context.globalAlpha = 1
}

/**
 * Россыпь камней на полу: осыпь, галька, речные камни. Штамп набора лёг бы
 * светлой плашкой в клетку; здесь, как у гари, — мягкое пятно пыли и камешки
 * с тенью к юго-востоку, гуще к середине, реже к краю. Края у пятна нет.
 */
export const STONE_SCATTER_PROPS: Readonly<Record<string, { count: number; size: number; angular: boolean; dust: number }>> = {
  scree: { count: 15, size: .085, angular: true, dust: .26 },
  pebbles: { count: 20, size: .05, angular: false, dust: .16 },
  river_rocks: { count: 9, size: .095, angular: false, dust: .12 },
}

export function paintStoneScatter(context: BoardContext2D, size: number, seed: number, reach: number, assetId: string) {
  const kind = STONE_SCATTER_PROPS[assetId] ?? STONE_SCATTER_PROPS.pebbles
  context.fillStyle = '#2a241c'
  for (const blot of blots(seed, 4, .7 * reach, .5 * reach, kind.dust)) softDisc(context, blot.dx * size, blot.dy * size, blot.radius * size, blot.alpha)
  const stones = Array.from({ length: kind.count }, (_, index) => {
    // Радиус по корню из шума — ровная плотность; степень выше — гуще к середине.
    const along = Math.pow(terrainNoise(seed * 83 + index * 2.7), .8) * .46 * reach
    const angle = terrainNoise(seed * 61 + index * 4.3) * Math.PI * 2
    return {
      x: Math.cos(angle) * along * size, y: Math.sin(angle) * along * size,
      radius: size * kind.size * (.55 + .8 * terrainNoise(seed * 17 + index * 1.9)),
      tone: terrainNoise(seed * 29 + index * 3.7), turn: terrainNoise(seed * 41 + index) * Math.PI,
    }
  })
  const stone = (x: number, y: number, radius: number, turn: number) => {
    // Осыпь — сколы в пять углов, галька — обкатанный овал.
    const corners = kind.angular ? 5 : 9
    const jitter = kind.angular ? .38 : .1
    context.beginPath()
    for (let corner = 0; corner < corners; corner += 1) {
      const angle = turn + (corner / corners) * Math.PI * 2
      const r = radius * (1 - jitter * .6 + jitter * terrainNoise(x * 3.1 + y * 5.7 + corner))
      if (corner) context.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r * .78)
      else context.moveTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r * .78)
    }
    context.closePath()
    context.fill()
  }
  // Тень камешка — к юго-востоку, как у всех предметов доски.
  context.fillStyle = '#120e0a'
  context.globalAlpha = .58
  for (const item of stones) stone(item.x + item.radius * .3, item.y + item.radius * .35, item.radius, item.turn)
  for (const item of stones) {
    context.globalAlpha = .92
    const grey = Math.round(68 + item.tone * 52)
    context.fillStyle = `rgb(${grey},${Math.round(grey * .95)},${Math.round(grey * .86)})`
    stone(item.x, item.y, item.radius, item.turn)
    // Блик с северо-запада.
    context.globalAlpha = .3
    context.fillStyle = '#e8e0cf'
    stone(item.x - item.radius * .22, item.y - item.radius * .24, item.radius * .42, item.turn)
  }
  context.globalAlpha = 1
}

function drawFrost(context: BoardContext2D, cell: TerrainMarkCell, size: number) {
  const cx = (cell.x + .5) * size, cy = (cell.y + .5) * size
  context.fillStyle = '#dff4ff'
  for (const blot of blots(cell.seed, 5, .9, .66, .2)) softDisc(context, cx + blot.dx * size, cy + blot.dy * size, blot.radius * size, blot.alpha)
  // Кристаллы инея: короткие лучи из двух-трёх точек клетки.
  context.strokeStyle = '#f4fbff'
  context.lineWidth = Math.max(1, size * .018)
  for (let star = 0; star < 3; star += 1) {
    const sx = cx + (terrainNoise(cell.seed * 37 + star * 2.9) - .5) * size * .64
    const sy = cy + (terrainNoise(cell.seed * 53 + star * 6.1) - .5) * size * .64
    const reach = size * (.07 + .06 * terrainNoise(cell.seed * 11 + star))
    const turn = terrainNoise(cell.seed * 17 + star) * Math.PI
    context.globalAlpha = .55
    context.beginPath()
    for (let ray = 0; ray < 3; ray += 1) {
      const angle = turn + ray * Math.PI / 3
      context.moveTo(sx - Math.cos(angle) * reach, sy - Math.sin(angle) * reach)
      context.lineTo(sx + Math.cos(angle) * reach, sy + Math.sin(angle) * reach)
    }
    context.stroke()
  }
}

function drawAcid(context: BoardContext2D, cell: TerrainMarkCell, size: number) {
  const cx = (cell.x + .5) * size, cy = (cell.y + .5) * size
  context.fillStyle = '#3c5a12'
  for (const blot of blots(cell.seed, 4, .7, .58, .36)) softDisc(context, cx + blot.dx * size, cy + blot.dy * size, blot.radius * size, blot.alpha)
  context.fillStyle = '#b6e23a'
  for (const blot of blots(cell.seed + 3, 3, .5, .36, .4)) softDisc(context, cx + blot.dx * size, cy + blot.dy * size, blot.radius * size, blot.alpha)
  // Пузыри.
  context.strokeStyle = '#e9ff9a'
  context.lineWidth = Math.max(1, size * .014)
  for (let index = 0; index < 3; index += 1) {
    context.globalAlpha = .75
    context.beginPath()
    context.arc(cx + (terrainNoise(cell.seed * 61 + index) - .5) * size * .5, cy + (terrainNoise(cell.seed * 67 + index * 3.3) - .5) * size * .5, size * (.03 + .025 * terrainNoise(cell.seed + index)), 0, Math.PI * 2)
    context.stroke()
  }
}

/**
 * Рисунок следов на земле. `now` — время в миллисекундах для мерцания жара;
 * при уменьшенном движении жар стоит неподвижно.
 */
export function createTerrainMarksRenderer(
  cells: ReadonlyArray<TerrainMarkCell>,
  options: { now?: () => number; reducedMotion?: boolean } = {},
): BoardEffectRenderer {
  return (context, scene) => {
    if (!cells.length) return
    const size = scene.cellSize
    const time = options.reducedMotion ? 0 : (options.now?.() ?? 0) / 1000
    for (const cell of cells) {
      const flicker = options.reducedMotion ? .5 : .5 + .5 * Math.sin(time * 7 + cell.seed * 40)
      if (cell.kind === 'oil') {
        const cx = (cell.x + .5) * size, cy = (cell.y + .5) * size
        context.fillStyle = '#171122'
        for (const blot of blots(cell.seed, 6, .62, .5, .76)) {
          softDisc(context, cx + blot.dx * size, cy + blot.dy * size, blot.radius * size, blot.alpha)
        }
        context.globalAlpha = .68
        context.lineWidth = Math.max(1, size * .023)
        context.strokeStyle = '#a998cd'
        context.beginPath()
        context.arc(cx, cy, size * .25, 3.2, 4.7)
        context.stroke()
      }
      else if (cell.kind === 'charged' || cell.kind === 'ice') {
        const frozen = cell.kind === 'ice'
        const cx = (cell.x + .5) * size, cy = (cell.y + .5) * size
        context.fillStyle = frozen ? '#9cdbf3' : '#3857dc'
        softDisc(context, cx, cy, size * .72, frozen ? .88 : .46)
        if (frozen) drawFrost(context, cell, size)
        context.beginPath()
        context.moveTo(cx - size * .43, cy + size * .23)
        context.lineTo(cx + size * .04, cy - size * .09)
        context.lineTo(cx - size * .06, cy + size * .09)
        context.lineTo(cx + size * .43, cy - size * .27)
        context.globalAlpha = frozen ? .45 : .76 + .24 * flicker
        context.strokeStyle = frozen ? '#225071' : '#d7fcff'
        context.lineWidth = Math.max(1, size * (frozen ? .015 : .045))
        context.stroke()
      }
      else if (cell.kind === 'frost') drawFrost(context, cell, size)
      else if (cell.kind === 'acid') drawAcid(context, cell, size)
      else drawScorch(context, cell, size, flicker)
    }
    context.globalAlpha = 1
  }
}
