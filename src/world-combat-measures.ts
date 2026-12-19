export type CombatPoint = { x: number; z: number }
export const meters = (feet: number) => feet * 0.3048

type Cell = { x: number; y: number }
const span = meters(5)
export const combatCell = (point: CombatPoint) => cellAt(local(point))
export const combatCenter = (cell: Cell): CombatPoint => ({ x: cell.x * span, z: cell.y * span })

type Participant = Cell & { id?: string; combatPoint?: CombatPoint }
export function combatAnchor(actor: Participant, positions: Record<string, CombatPoint>) {
  const saved = actor.combatPoint ?? (actor.id && positions[actor.id])
  return saved && same(combatCell(saved), actor) ? saved : combatCenter(actor)
}

// Якорь крупного участника лежит в северо-западной части его площади.
// Для дальности берём центр модели и вычитаем добавочный радиус.
export function combatDistanceFeet(a: Participant, b: Participant, positions: Record<string, CombatPoint>, size: (actor: Participant) => number) {
  const start = combatAnchor(a, positions), end = combatAnchor(b, positions)
  const left = (size(a) - 1) * span / 2, right = (size(b) - 1) * span / 2
  const dx = end.x - start.x + right - left, dz = end.z - start.z + right - left
  const feet = Math.max(0, Math.hypot(dx, dz) - left - right) / meters(1)
  return Math.abs(feet - Math.round(feet)) < 1e-9 ? Math.round(feet) : feet
}

const local = (point: CombatPoint) => ({ x: point.x / span + 0.5, y: point.z / span + 0.5 })
const center = (cell: Cell) => ({ x: cell.x + 0.5, y: cell.y + 0.5 })
const cellAt = (p: Cell) => ({ x: Math.floor(p.x), y: Math.floor(p.y) })
const same = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y

export function figureCenter(actor: Participant, positions: Record<string, CombatPoint>, size: number) {
  const point = combatAnchor(actor, positions)
  const offset = (size - 1) * span / 2
  return { x: point.x + offset, z: point.z + offset }
}

export type MetricArea = {
  source: CombatPoint; aim: CombatPoint; directed: boolean; shape: string
  radius: number; width?: number
}

/** Геометрия areas/aim.rs без проверки стен и видимости. Размеры в метрах. */
export function inCombatArea(area: MetricArea, target: CombatPoint, size = 1) {
  const center = area.directed ? area.source : area.aim
  const toward = area.directed ? area.aim : area.source
  const x = target.x - center.x, z = target.z - center.z
  const dx = toward.x - center.x, dz = toward.z - center.z
  const length = Math.hypot(dx, dz)
  const along = (dx * x + dz * z) / length, across = Math.abs(dx * z - dz * x) / length
  const extra = (size - 1) * span / 2 + 1e-9 * span
  const rectangle = (a: number, b: number) => Math.hypot(Math.max(0, a), Math.max(0, b)) <= extra
  const width = area.width ?? (area.shape === 'cube' ? area.radius * 2 : span)
  if (area.shape === 'cone') return along > 0 && across <= along * .5 + extra * Math.sqrt(1.25) && Math.hypot(x, z) <= area.radius + extra
  if (area.directed && (area.shape === 'line' || area.shape === 'cube')) {
    return along > 0 && rectangle(along - area.radius, across - (area.shape === 'cube' ? area.radius : width) / 2)
  }
  if (area.shape === 'line') return length > 0 && rectangle(Math.abs(along) - width / 2, across - area.radius / 2)
  if (area.shape === 'cube') return rectangle(Math.abs(x) - width / 2, Math.abs(z) - width / 2)
  return Math.hypot(x, z) <= area.radius + extra
}

export type CombatObstacle = { point: CombatPoint; size: number }

/** Проверяем весь отрезок, включая короткий проход между соседними фигурами.
 * Контакт границ допустим. Размеры и отступы совпадают с geometry/walk/combat.rs. */
export function crossesActor(a: Cell, b: Cell, size: number, obstacles: CombatObstacle[]) {
  return obstacles.some(other => {
    const anchor = local(other.point)
    let enter = 0, leave = 1
    for (const axis of ['x', 'y'] as const) {
      const low = anchor[axis] - (size - 1) - 0.4, high = anchor[axis] + (other.size - 1) + 0.4
      const delta = b[axis] - a[axis]
      if (!delta) {
        if (a[axis] <= low || a[axis] >= high) return false
      } else {
        const first = (low - a[axis]) / delta, last = (high - a[axis]) / delta
        enter = Math.max(enter, Math.min(first, last))
        leave = Math.min(leave, Math.max(first, last))
      }
    }
    return enter < leave
  })
}

// Точки, в которых центр или край фигуры пересекают границу местности.
// Повторяет geometry/walk.rs: между двумя точками достаточно одной проверки.
function cutsAt(start: number, end: number, cuts: number[]) {
  for (const edge of [-0.2, 0, 0.2]) {
    const min = Math.min(start, end) + edge, max = Math.max(start, end) + edge
    for (let line = Math.floor(min) + 1; line < max; line++) {
      cuts.push((line - start - edge) / (end - start))
    }
  }
}

export function jumpLimitFeet(strength: number, enchanted: boolean, start: CombatPoint,
  destination?: CombatPoint, run?: CombatPoint & { feet: number; end: CombatPoint }) {
  const dx = (destination?.x ?? start.x) - start.x
  const dz = (destination?.z ?? start.z) - start.z
  const length = Math.hypot(dx, dz)
  const running = run && run.feet >= 10 && length > 0
    && Math.hypot(run.end.x - start.x, run.end.z - start.z) < span * 1e-8
    && Math.hypot(run.x - dx / length, run.z - dz / length) < 1e-7
  return Math.floor(strength * (enchanted ? 3 : 1) * (running ? 1 : 0.5))
}

/** Как в geometry/walk/combat.rs, сначала идём по прямой. При препятствии
 * проверяем обход по центрам. Дробная часть цены сохраняется до конца хода. */
export function worldRoute(
  hero: Cell, saved: CombatPoint | undefined, point: CombatPoint, detour: Cell[] | undefined,
  fits: (x: number, y: number) => boolean, multiplier: (cell: Cell) => number, crawling = false,
  size = 1, obstacles: CombatObstacle[] = [],
) {
  const start = saved && same(cellAt(local(saved)), hero) ? local(saved) : center(hero)
  const end = local(point)
  if (!fits(start.x, start.y)) return null
  function trace(via: Cell[], from = start, destination = end) {
    let a = from, cost = 0, length = 0, difficult = 0
    const path: Cell[] = []
    for (const b of [...via, destination]) {
      if (crossesActor(a, b, size, obstacles)) return null
      const dx = b.x - a.x, dy = b.y - a.y
      const cuts = [0, 1]
      cutsAt(a.x, b.x, cuts)
      cutsAt(a.y, b.y, cuts)
      cuts.sort((l, r) => l - r)
      for (let i = 1; i < cuts.length; ++i) {
        const dt = cuts[i] - cuts[i - 1]
        if (dt < 1e-12) continue
        const t = cuts[i - 1] + dt / 2
        const mid = { x: a.x + dx * t, y: a.y + dy * t }
        if (!fits(mid.x, mid.y)) return null
        const cell = cellAt(mid)
        if (!same(path.at(-1) ?? hero, cell)) path.push(cell)
        const distance = Math.hypot(dx, dy) * dt * 5
        const factor = multiplier(cell)
        length += distance
        difficult += distance * (factor - 1)
        cost += distance * (factor + Number(crawling))
      }
      if (!fits(b.x, b.y)) return null
      a = b
    }
    if (length <= 5e-8) return null
    // В сцене последняя вершина заменяется точным местом клика. При обходе
    // сохраняем перед ней и заход в центр назначения, если он нужен.
    const drawing = via.map(cellAt)
    if (!same(via.at(-1) ?? start, end)) drawing.push(cellAt(end))
    return {
      points: [saved && same(combatCell(saved), hero) ? saved : combatCenter(hero), ...drawing.slice(0, -1).map(combatCenter), point],
      path, baseCostFeet: length, costFeet: Math.abs(cost - Math.round(cost)) < 1e-9 ? Math.round(cost) : cost,
      difficultTerrainFeet: difficult, drawing,
    }
  }
  const direct = trace([])
  if (direct || !detour?.length || detour.length > 256 || same(cellAt(end), hero)) return direct
  // Как на сервере, пропускаем все повороты до первого препятствия.
  const nodes = [...[hero, ...detour].map(center), end]
  const via: Cell[] = []
  let from = start
  for (let next = 0; next < nodes.length;) {
    let last = next
    while (last + 1 < nodes.length && (same(from, nodes[last + 1]) || trace([], from, nodes[last + 1]))) last++
    if (last + 1 === nodes.length) break
    from = nodes[last]
    via.push(from)
    next = last + 1
  }
  return trace(via)
}

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

/** Механика и справочник остаются в футах. На всех боевых картах подписи совпадают
 * с масштабом сцены, включая обе дальности оружия и текст подсказок. */
export function hudMeasurements(metric: boolean) {
  const measure = (feet: number) => metric ? format.format(meters(feet)) : String(feet)
  const distance = (feet: number) => `${measure(feet)} ${metric ? 'м' : 'фт'}`
  const describeDistances = (text: string) => !metric ? text : text
    .replace(/(\d+(?:[.,]\d+)?)[‑-]футов(?=[а-яё])/giu,
      (_, value: string) => measure(Number(value.replace(',', '.'))) + '-метров')
    .replace(/(\d+(?:[.,]\d+)?(?:\/\d+(?:[.,]\d+)?)?)\s*(?:фт|фут(?:ов|а|ах|ам)?)(?![а-яё])/giu,
      (_, values: string) => values.split('/').map(value => measure(Number(value.replace(',', '.')))).join('/') + ' м')
  const describe = (text: string) => !metric ? text : describeDistances(text)
    .replace(/Клетк(?=[ауеиой])/gu, 'Точк').replace(/клетк(?=[ауеиой])/gu, 'точк')
  return { measure, distance, describe, describeDistances }
}
