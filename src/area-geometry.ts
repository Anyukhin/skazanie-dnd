/**
 * Общая клеточная геометрия областей. Сервер остаётся источником истины для
 * применения заклинания; эти функции дают доске тот же детерминированный
 * предпросмотр до отправки команды и служат общей основой для эффектов.
 */

import {
  CIRCULAR_AREA_GEOMETRY_VERSION,
  circularAreaCells,
  gridOriginForTargetCell,
} from '../server/circular-area-geometry.mjs'

export { CIRCULAR_AREA_GEOMETRY_VERSION, gridOriginForTargetCell }

export type AreaPoint = { x: number; y: number }
export type AreaShape = 'sphere' | 'cylinder' | 'cone' | 'cube' | 'line'
export type AreaBounds = { minX: number; minY: number; maxX: number; maxY: number }
export type AreaGeometryVersion = 'legacy-grid-v1' | 'circle-grid-v2'

export type AreaGeometry = {
  shape: AreaShape
  /** Для конуса, линии и направленного куба — клетка заклинателя. */
  origin: AreaPoint
  /** Точка прицеливания; для сферы, цилиндра и point-cube это якорь области. */
  target?: AreaPoint
  /**
   * `self` делает куб направленным от заклинателя и трактует размер как ребро.
   * `point` делает куб центрированным вокруг target и трактует sizeFeet как
   * половину стороны — так же, как `radius` в серверном профиле. У чётной
   * стороны target является северо-западной из двух центральных клеток, а
   * лишняя строка и колонка уходят на восток и юг.
   */
  originMode?: 'self' | 'point'
  /** Радиус либо длина/ребро области — в футах, как в серверном профиле. */
  sizeFeet: number
  /** Версия сеточной семантики; отсутствие поля сохраняет legacy. */
  geometryVersion?: AreaGeometryVersion
  /** Явное пересечение сетки для circle-grid-v2. */
  gridOrigin?: AreaPoint
  /** Явная сторона point-cube; старые профили используют `sizeFeet * 2`. */
  sideFeet?: number
  cellFeet?: number
  bounds?: AreaBounds
  /** Та же проверка проходимости, которую сервер применяет к клеткам луча/стены. */
  isWalkable?: (point: AreaPoint) => boolean
  /** Закрытая кромка между соседними клетками (серверный `sight_edge_blocked`) — обрывает линию «от себя». */
  isBlockedStep?: (from: AreaPoint, to: AreaPoint) => boolean
}

export type AreaActor<TTeam extends string = 'ally' | 'enemy'> = AreaPoint & {
  id: string
  team: TTeam
  alive?: boolean
}

const key = (point: AreaPoint) => `${point.x},${point.y}`

function inBounds(point: AreaPoint, bounds?: AreaBounds) {
  return !bounds || (
    point.x >= bounds.minX && point.x <= bounds.maxX
    && point.y >= bounds.minY && point.y <= bounds.maxY
  )
}

function directionFrom(origin: AreaPoint, target?: AreaPoint) {
  if (!target) return null
  const x = Number(target.x) - Number(origin.x)
  const y = Number(target.y) - Number(origin.y)
  return x || y ? { x, y } : null
}

function coneContains(point: AreaPoint, origin: AreaPoint, target: AreaPoint | undefined, lengthCells: number) {
  const direction = directionFrom(origin, target)
  if (!direction) return false
  const x = point.x - origin.x
  const y = point.y - origin.y
  if ((!x && !y) || Math.max(Math.abs(x), Math.abs(y)) > lengthCells) return false
  const dot = direction.x * x + direction.y * y
  const cross = Math.abs(direction.x * y - direction.y * x)
  return dot > 0 && cross * 2 <= dot
}

function directedCubeContains(point: AreaPoint, origin: AreaPoint, target: AreaPoint | undefined, edgeCells: number) {
  const direction = directionFrom(origin, target)
  if (!direction) return false
  const x = point.x - origin.x
  const y = point.y - origin.y
  const halfWidth = Math.floor((edgeCells - 1) / 2)
  if (Math.abs(direction.x) >= Math.abs(direction.y)) {
    const forward = x * Math.sign(direction.x)
    return forward >= 1 && forward <= edgeCells && Math.abs(y) <= halfWidth
  }
  const forward = y * Math.sign(direction.y)
  return forward >= 1 && forward <= edgeCells && Math.abs(x) <= halfWidth
}

/**
 * Point-cube profiles keep the historical `radius` field, although the source
 * describes a side length. Convert that half-side into the exact number of
 * five-foot cells instead of using an inclusive Chebyshev radius (which adds
 * one extra row and column).
 */
function pointCubeCellCount(sizeFeet: number, cellFeet: number, sideFeet?: number) {
  const side = Number(sideFeet) > 0 ? Number(sideFeet) : Math.max(0, Number(sizeFeet) || 0) * 2
  return Math.max(1, Math.floor(side / cellFeet))
}

/**
 * Клетки линии «от себя» шириной 5 футов в любом направлении, по порядку от
 * заклинателя, — та же формула, что серверный `self_line_cells`
 * (`rust/crates/sk-rules/src/areas/shape.rs`); сверка — эталон
 * `test/fixtures/free-line-cases.json`.
 *
 * Ось идёт от центра клетки `origin` через центр клетки `toward`; щелчок задаёт
 * только направление, линия всегда полной длины. Клетка входит, если её центр
 * лежит впереди и не дальше 2,5 фута от оси, а по главной оси она не дальше
 * `lengthCells` шагов (диагональ — 5 футов, как все расстояния на сетке).
 * Прямая и ровная диагональ дают одну клетку на шаг, иной угол — одну или две.
 * Порядок — по шагу главной оси, внутри шага — по проекции на ось.
 * `passable(previous, next)` обрывает линию на первой преграде.
 */
export function selfLineCells(
  origin: AreaPoint,
  toward: AreaPoint,
  lengthCells: number,
  passable: (previous: AreaPoint, next: AreaPoint) => boolean = () => true,
): AreaPoint[] {
  const a = Number(toward.x) - Number(origin.x)
  const b = Number(toward.y) - Number(origin.y)
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || (!a && !b)) return []
  const norm = a * a + b * b
  const xMajor = Math.abs(a) >= Math.abs(b)
  const major = xMajor ? a : b
  const minor = xMajor ? b : a
  const result: AreaPoint[] = []
  let previous = { x: origin.x, y: origin.y }
  for (let step = 1; step <= lengthCells; step += 1) {
    const along = Math.sign(major) * step
    const center = Math.floor(along * minor / major)
    const row: Array<{ point: AreaPoint; dot: number }> = []
    for (let side = center - 1; side <= center + 2; side += 1) {
      const dx = xMajor ? along : side
      const dy = xMajor ? side : along
      const cross = dx * b - dy * a
      const dot = dx * a + dy * b
      if (dot > 0 && 4 * cross * cross <= norm) row.push({ point: { x: origin.x + dx, y: origin.y + dy }, dot })
    }
    row.sort((left, right) => left.dot - right.dot)
    for (const { point } of row) {
      if (!passable(previous, point)) return result
      result.push(point)
      previous = point
    }
  }
  return result
}

function lineCells(
  origin: AreaPoint,
  target: AreaPoint | undefined,
  lengthCells: number,
  originMode: 'self' | 'point',
  isWalkable: (point: AreaPoint) => boolean,
  isBlockedStep?: (from: AreaPoint, to: AreaPoint) => boolean,
) {
  const direction = directionFrom(origin, target)
  if (!direction || !target) return []
  if (originMode === 'self') {
    return selfLineCells(origin, target, lengthCells, (previous, point) => isWalkable(point) && !isBlockedStep?.(previous, point))
  }
  const stepX = Math.sign(direction.x)
  const stepY = Math.sign(direction.y)

  const acrossX = -stepY || 0
  const acrossY = stepX || 0
  const firstOffset = -Math.floor(lengthCells / 2)
  const lastOffset = firstOffset + lengthCells - 1
  const result: AreaPoint[] = []
  for (let offset = firstOffset; offset <= lastOffset; offset += 1) {
    const point = {
      x: (target?.x ?? origin.x) + acrossX * offset,
      y: (target?.y ?? origin.y) + acrossY * offset,
    }
    if (isWalkable(point)) result.push(point)
  }
  return result
}

/**
 * Возвращает уникальные клетки в стабильном порядке: сверху вниз, слева
 * направо. Клетка источника не входит в конус, линию и направленный куб —
 * это совпадает с серверными `positionInCone`, `wallCells` и
 * `positionInDirectedCube`.
 */
export function areaCells(geometry: AreaGeometry): AreaPoint[] {
  const cellFeet = Math.max(1, Number(geometry.cellFeet) || 5)
  const sizeFeet = Math.max(0, Number(geometry.sizeFeet) || 0)
  if (sizeFeet <= 0) return []
  if (geometry.geometryVersion === CIRCULAR_AREA_GEOMETRY_VERSION
    && (geometry.shape === 'sphere' || geometry.shape === 'cylinder')) {
    const gridOrigin = geometry.gridOrigin
      ?? gridOriginForTargetCell(geometry.target ?? geometry.origin)
    return circularAreaCells({
      origin: gridOrigin,
      radiusFeet: sizeFeet,
      cellFeet,
      bounds: geometry.bounds,
    })
  }
  const selfCube = geometry.shape === 'cube' && geometry.originMode === 'self'
  const pointCube = geometry.shape === 'cube' && !selfCube
  const cells = pointCube
    ? pointCubeCellCount(sizeFeet, cellFeet, geometry.sideFeet)
    : Math.max(0, Math.floor(sizeFeet / cellFeet))

  let result: AreaPoint[] = []
  if (geometry.shape === 'line') {
    result = lineCells(
      geometry.origin,
      geometry.target,
      cells,
      geometry.originMode ?? 'point',
      geometry.isWalkable ?? ((point) => inBounds(point, geometry.bounds)),
      geometry.isBlockedStep,
    )
  } else {
    const directedCube = selfCube
      && Boolean(geometry.target && key(geometry.target) !== key(geometry.origin))
    if (selfCube && !directedCube) return []
    const center = geometry.shape === 'sphere' || geometry.shape === 'cylinder'
      || geometry.shape === 'cube' && !selfCube
      ? geometry.target ?? geometry.origin
      : geometry.origin
    const minOffset = pointCube ? -Math.floor((cells - 1) / 2) : -cells
    const maxOffset = pointCube ? minOffset + cells - 1 : cells
    for (let y = center.y + minOffset; y <= center.y + maxOffset; y += 1) {
      for (let x = center.x + minOffset; x <= center.x + maxOffset; x += 1) {
        const point = { x, y }
        if (geometry.shape === 'cone' && !coneContains(point, geometry.origin, geometry.target, cells)) continue
        if (directedCube) {
          if (!directedCubeContains(point, geometry.origin, geometry.target, Math.max(1, cells))) continue
        } else if (Math.max(Math.abs(x - center.x), Math.abs(y - center.y)) > cells) {
          continue
        }
        result.push(point)
      }
    }
  }

  const unique = new Map(result.filter((point) => inBounds(point, geometry.bounds)).map((point) => [key(point), point]))
  return [...unique.values()].sort((left, right) => left.y - right.y || left.x - right.x)
}

/** Все живые существа в области, без фильтра по стороне — дружественный огонь виден заранее. */
export function affectedAreaActors<TTeam extends string>(
  cells: readonly AreaPoint[],
  actors: readonly AreaActor<TTeam>[],
): Array<AreaActor<TTeam>> {
  const occupied = new Set(cells.map(key))
  return actors.filter((actor) => actor.alive !== false && occupied.has(key(actor)))
}
