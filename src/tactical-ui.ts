import { terrainMarkCells } from './terrain-marks'
import { cellAt, movementStepBlocked, revealedAt, spellBarrierMap } from './tactical-map-client'
import {
  footprintCellsFor as serverFootprintCellsFor,
  footprintDistanceFeet as serverFootprintDistanceFeet,
  footprintSizeFor as serverFootprintSizeFor,
} from '../server/actor-footprint.mjs'
import { areaCells, type AreaGeometry, type AreaPoint } from './area-geometry'
import type { ActorFootprint, BattleEvent, GameEvent, GameState, MapCell, MechanicsSupport, TacticalMap } from './types'

export const boardPositionKey = (x: number, y: number) => `${x},${y}`

type BoardActor = { id?: string; x: number; y: number; footprint?: ActorFootprint }

export type ActorFootprintCell = { x: number; y: number }

export type ActorFootprintLayout = {
  cells: ActorFootprintCell[]
  minX: number
  minY: number
  maxX: number
  maxY: number
  width: number
  height: number
  center: { x: number; y: number }
  size: number
}

/**
 * Разворачивает серверную площадь для отображения и предпросмотра. Серверный
 * лист владеет проверкой версии и расширением квадрата, а этот адаптер только
 * даёт клиенту типизированную поверхность представления.
 */
export function actorFootprintCells(actor: BoardActor, anchor?: { x: number; y: number }): ActorFootprintCell[] {
  return serverFootprintCellsFor(actor, anchor ?? actor)
}

export function actorFootprintSize(actor: BoardActor): number {
  return serverFootprintSizeFor(actor)
}

/**
 * Возвращает общий центр и габарит для 2D- и 3D-рендереров. Контракт использует
 * верхний левый anchor, поэтому центр актора 2×2 находится в x+1/y+1.
 */
export function actorFootprintLayout(actor: BoardActor, anchor?: { x: number; y: number }): ActorFootprintLayout | null {
  const cells = actorFootprintCells(actor, anchor)
  if (!cells.length) return null
  const minX = Math.min(...cells.map((cell) => cell.x))
  const minY = Math.min(...cells.map((cell) => cell.y))
  const maxX = Math.max(...cells.map((cell) => cell.x))
  const maxY = Math.max(...cells.map((cell) => cell.y))
  return {
    cells,
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    center: { x: (minX + maxX + 1) / 2, y: (minY + maxY + 1) / 2 },
    size: actorFootprintSize(actor),
  }
}

/** Полную площадь безопасно рисовать только после раскрытия всех её клеток. */
export function actorFootprintFullyRevealed(map: TacticalMap | null | undefined, actor: BoardActor): boolean {
  if (!map) return false
  return actorFootprintCells(actor).every((cell) => revealedAt(map, cell.x, cell.y))
}

/**
 * Размер представления во время движения выбирается консервативно: дробный
 * anchor анимации проверяется по текущей клетке пола, а крупная модель
 * используется только пока раскрыты все занятые клетки.
 */
export function actorPresentationSize(map: TacticalMap | null | undefined, actor: BoardActor, anchor: { x: number; y: number } = actor): number {
  const size = actorFootprintSize(actor)
  if (size <= 1 || !map) return 1
  const x = Math.floor(Number(anchor.x)), y = Math.floor(Number(anchor.y))
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return 1
  return actorFootprintFullyRevealed(map, { ...actor, x, y }) ? size : 1
}

/** Общий центр модели для DOM-фишек, 3D-моделей, подписей и колец на полу. */
export function actorPresentationCenter(map: TacticalMap | null | undefined, actor: BoardActor, anchor: { x: number; y: number } = actor) {
  const size = actorPresentationSize(map, actor, anchor)
  return { x: Number(anchor.x) + size / 2, y: Number(anchor.y) + size / 2 }
}

/** Минимальная чебышёвская дистанция между площадями двух акторов. */
export function actorDistanceFeet(left: BoardActor, right: BoardActor | ActorFootprintCell): number {
  return serverFootprintDistanceFeet(left, right) ?? Number.POSITIVE_INFINITY
}

/**
 * Предпросмотр области от заклинателя по серверной модели. Конус и
 * направленный куб сервер проверяет от каждой клетки площади крупного
 * заклинателя (`actorInArea`), поэтому их клетки объединяются. Линию сервер
 * (`self_line_cells`) ведёт только от anchor — от верхней левой клетки, в
 * любом направлении по той же формуле, — и предпросмотр делает так же.
 *
 * Anchor площади берётся из `geometry.origin`: это клетка каста (серверный
 * `from` в SpellCast), а не текущая позиция актора, к началу анимации уже
 * успевшая измениться. Если туман не позволяет показать площадь целиком,
 * она сворачивается до одной клетки.
 */
export function areaCellsForActor(geometry: AreaGeometry, actor: BoardActor, map?: TacticalMap | null): AreaPoint[] {
  const anchor = { x: Number(geometry.origin.x), y: Number(geometry.origin.y) }
  if (geometry.shape === 'line') return areaCells({ ...geometry, origin: anchor })
  const side = actorPresentationSize(map, actor, anchor)
  const previewActor = side === actorFootprintSize(actor) ? actor : { ...actor, footprint: undefined }
  const unique = new Map<string, AreaPoint>()
  for (const origin of actorFootprintCells(previewActor, anchor)) {
    for (const point of areaCells({ ...geometry, origin })) unique.set(`${point.x},${point.y}`, point)
  }
  return [...unique.values()].sort((left, right) => left.y - right.y || left.x - right.x)
}

/**
 * Клетки представления никогда не включают скрытые координаты. Если площадь
 * раскрыта частично, вызывающий код может оставить видимый anchor старой
 * одноклеточной меткой и не показывать большую площадь.
 */
export function actorFootprintVisibleCells(map: TacticalMap | null | undefined, actor: BoardActor): ActorFootprintCell[] {
  if (!map) return []
  return actorFootprintCells(actor).filter((cell) => revealedAt(map, cell.x, cell.y))
}

export type MovementPath = {
  path: Array<{ x: number; y: number }>
  /** Стоимость обычных шагов без труднопроходимой местности. */
  baseCostFeet: number
  /** Доплата за труднопроходимые клетки; нужна подписи предпросмотра. */
  difficultTerrainFeet: number
  /** Доплата за ползание в состоянии prone. */
  crawlingFeet: number
  costFeet: number
}

/**
 * Правило повторяет серверное `isWalkableCell`: туман не делает клетку
 * непроходимой. Раньше здесь стояло `cell.revealed &&`, и клиент не строил
 * маршрут в темноту — подсветки не было, нажатие по клетке ничего не делало,
 * а сервер к тому моменту шаг уже разрешал. Разведка снимает туман по мере
 * движения; стены и вода остаются непроходимыми независимо от него.
 */
const isWalkable = (cell?: MapCell) => Boolean(cell && !cell.movementBlocked && (cell.type === 'floor' || cell.type === 'door'))

type AreaEffectWithCells = NonNullable<NonNullable<GameState['mechanics']>['active_effects']>[number] & {
  cells?: Array<{ x: number; y: number }>
  area_side_feet?: number
}

export function pointInAreaEffect(effect: AreaEffectWithCells, point: { x: number; y: number }) {
  if (Array.isArray(effect.cells)) {
    return effect.cells.some((cell) => Number(cell.x) === point.x && Number(cell.y) === point.y)
  }
  if (!effect.center) return false
  if (effect.geometry_version === 'circle-grid-v2'
    && (effect.area_shape === 'sphere' || effect.area_shape === 'cylinder')) {
    return areaCells({
      shape: effect.area_shape,
      origin: effect.center,
      target: effect.center,
      geometryVersion: effect.geometry_version,
      gridOrigin: effect.grid_origin,
      sizeFeet: Number(effect.radius_feet) || 0,
    }).some((cell) => cell.x === point.x && cell.y === point.y)
  }
  if (String(effect.area_shape ?? '').toLowerCase() === 'cube') {
    const radiusFeet = Math.max(0, Number(effect.radius_feet) || 0)
    if (radiusFeet <= 0) return false
    const sideFeet = Number(effect.area_side_feet) > 0 ? Number(effect.area_side_feet) : radiusFeet * 2
    const cells = Math.max(1, Math.floor(sideFeet / 5))
    const minOffset = -Math.floor((cells - 1) / 2)
    const minX = Number(effect.center.x) + minOffset
    const minY = Number(effect.center.y) + minOffset
    return point.x >= minX && point.x < minX + cells && point.y >= minY && point.y < minY + cells
  }
  const radiusCells = Math.max(0, Math.floor((Number(effect.radius_feet) || 0) / 5))
  return Math.max(Math.abs(point.x - effect.center.x), Math.abs(point.y - effect.center.y)) <= radiusCells
}

function frozenCells(state: GameState, map?: TacticalMap | null) {
  return terrainMarkCells(state.mechanics?.terrain_marks, {
    combatActive: state.mechanics?.combat?.active === true,
    round: Number(state.mechanics?.combat?.round ?? 0),
    minute: Number(state.mechanics?.world_time?.elapsed_minutes ?? 0),
  }, map?.locationId).filter(cell => cell.kind === 'ice')
}

/**
 * Активные области и `moveCost` карты зеркалят единую доплату Rules Engine
 * перед MoveActor. Совпавшие источники не складываются.
 */
export function isDifficultTerrain(state: GameState, point: { x: number; y: number }, map?: TacticalMap | null) {
  const mapCost = map ? Number(cellAt(map, point.x, point.y)?.moveCost) || 1 : 1
  if (mapCost > 1 || frozenCells(state, map).some(cell => cell.x === point.x && cell.y === point.y)) return true
  return (state.mechanics?.active_effects ?? []).some((effect) => (
    effect.difficult_terrain === true && pointInAreaEffect(effect as AreaEffectWithCells, point)
  ))
}

/** Пересекающиеся области берут наибольшую цену. Проекция уже отсекла
 * скрытые клетки. Индекс нужен, чтобы не обходить все заросли на каждом шаге. */
export function terrainMultiplierAt(state: GameState, map: TacticalMap | null | undefined, waterWalk: boolean) {
  const cells = new Map<string, number>()
  for (const cell of frozenCells(state, map)) cells.set(boardPositionKey(cell.x, cell.y), 2)
  const templates: Array<[AreaEffectWithCells, number]> = []
  for (const effect of state.mechanics?.active_effects ?? []) {
    if (!effect.difficult_terrain) continue
    const raw = Number(effect.movement_cost_multiplier)
    const multiplier = Number.isSafeInteger(raw) ? Math.min(4, Math.max(2, raw)) : 2
    if (!Array.isArray(effect.cells)) {
      templates.push([effect, multiplier])
      continue
    }
    for (const cell of effect.cells) {
      const key = boardPositionKey(cell.x, cell.y)
      cells.set(key, Math.max(cells.get(key) ?? 1, multiplier))
    }
  }
  return (point: ActorFootprintCell) => {
    let multiplier = cells.get(boardPositionKey(point.x, point.y)) ?? 1
    const tile = map && cellAt(map, point.x, point.y)
    if (tile && Number(tile.moveCost) > 1 && !(waterWalk && tile.surface === 'water')) multiplier = Math.max(multiplier, 2)
    for (const [effect, cost] of templates) {
      if (cost > multiplier && pointInAreaEffect(effect, point)) multiplier = cost
    }
    return multiplier
  }
}

export function movementCostLabel(route: MovementPath) {
  const surcharges = [
    ...(route.difficultTerrainFeet > 0 ? [`${route.difficultTerrainFeet} фт за трудную местность`] : []),
    ...(route.crawlingFeet > 0 ? [`${route.crawlingFeet} фт ползком`] : []),
  ]
  return surcharges.length
    ? `${route.costFeet} фт (${route.baseCostFeet} фт пути + ${surcharges.join(' + ')})`
    : `${route.costFeet} фт`
}

export function turnClockPresentation(clock: GameState['turn_clock'], now = Date.now()) {
  if (!clock) return null
  const deadline = Date.parse(String(clock.deadline_at))
  const durationMs = Number(clock.duration_ms)
  if (!Number.isFinite(deadline) || !Number.isFinite(durationMs) || durationMs <= 0) return null
  const remainingMs = Math.max(0, deadline - Number(now))
  const remainingSeconds = Math.ceil(remainingMs / 1_000)
  const minutes = Math.floor(remainingSeconds / 60)
  const seconds = remainingSeconds % 60
  return {
    remainingMs,
    remainingSeconds,
    label: `${minutes}:${String(seconds).padStart(2, '0')}`,
    remainingRatio: Math.max(0, Math.min(1, remainingMs / durationMs)),
    urgent: remainingSeconds <= 15,
    expired: remainingMs === 0,
  }
}

export function occupiedBoardPositions(state: GameState, exceptId?: string) {
  const occupied = new Set<string>()
  const addActor = (actor: BoardActor, living: boolean) => {
    if (actor.id === exceptId || !living) return
    for (const cell of actorFootprintCells(actor)) occupied.add(boardPositionKey(cell.x, cell.y))
  }
  // Умирающий герой занимает клетку, пока не погиб: встать на неё нельзя.
  state.players.forEach((actor) => {
    addActor(actor, actor.hp > 0 || state.mechanics?.death?.heroes?.[actor.id]?.status !== 'dead')
  })
  ;(state.enemies ?? []).forEach((actor) => {
    addActor(actor, actor.alive)
  })
  ;(state.actors ?? []).forEach((actor) => {
    addActor(actor, actor.alive)
  })
  ;(state.scene_npcs ?? []).forEach((npc) => {
    if (npc.alive !== false) occupied.add(boardPositionKey(npc.x, npc.y))
  })
  for (const effect of state.mechanics?.active_effects ?? []) {
    for (const cell of effect.guardian_cells ?? []) occupied.add(boardPositionKey(cell.x, cell.y))
  }
  return occupied
}

/**
 * Builds shortest orthogonal paths using the same visible floor/door and
 * occupancy rules as the authoritative combat path. The server remains the
 * source of truth; this result is only used to preview a command before it is
 * sent.
 */
export function buildMovementPaths(state: GameState, actor: BoardActor, cellFeet = 5, baseMap?: TacticalMap | null) {
  const map = spellBarrierMap(baseMap ?? null, state.mechanics?.active_effects)
  const cells = new Map(state.scene.cells.map((cell) => [boardPositionKey(cell.x, cell.y), cell]))
  const waterWalk = state.ruleset_id === 'dnd_5e_2014' && Boolean(actor.id && state.mechanics?.conditions?.[actor.id]?.some(({ id }) => id === 'water-walk'))
  const waterTransit = (cell?: MapCell) => waterWalk && cell?.type === 'water' && cell.revealed && !cell.movementBlocked
  const blocked = occupiedBoardPositions(state, actor.id)
  const occupiedActorsByCell = new Map<string, BoardActor[]>()
  const addOccupiedActor = (candidate: BoardActor, living: boolean) => {
    if (candidate.id === actor.id || !living) return
    for (const cell of actorFootprintCells(candidate)) {
      const key = boardPositionKey(cell.x, cell.y)
      const occupants = occupiedActorsByCell.get(key) ?? []
      occupants.push(candidate)
      occupiedActorsByCell.set(key, occupants)
    }
  }
  state.players.forEach((candidate) => addOccupiedActor(candidate, candidate.hp > 0))
  ;(state.enemies ?? []).forEach((candidate) => addOccupiedActor(candidate, candidate.alive))
  ;(state.actors ?? []).forEach((candidate) => addOccupiedActor(candidate, candidate.alive))
  const npcTransit = new Set((state.scene_npcs ?? [])
    .filter((npc) => npc.alive !== false && npc.stance !== 'hostile')
    .map((npc) => boardPositionKey(npc.x, npc.y)))
  // Умирающего героя можно пройти насквозь, но встать на его клетку нельзя —
  // так же, как мирного NPC (`occupiedPositions` на сервере).
  for (const hero of state.players) {
    if (hero.id === actor.id || hero.hp > 0 || state.mechanics?.death?.heroes?.[hero.id]?.status === 'dead') continue
    for (const cell of actorFootprintCells(hero)) npcTransit.add(boardPositionKey(cell.x, cell.y))
  }
  // Сквозь живого союзника тоже проходят, а встать на его клетку нельзя
  // (`allyPassablePositions` на сервере, PHB 2014). Союзник героя — другие
  // герои и призывы отряда, союзник противника — другие противники, кроме
  // призыва, враждебного всем.
  const moverIsEnemy = (state.enemies ?? []).some((enemy) => enemy.id === actor.id)
  const allies: BoardActor[] = moverIsEnemy
    ? (state.enemies ?? []).filter((enemy) => enemy.alive && (enemy as { faction?: string }).faction !== 'hostile')
    : [...state.players.filter((hero) => hero.hp > 0), ...(state.actors ?? []).filter((summon) => summon.alive && summon.faction === 'party')]
  for (const ally of allies) {
    if (ally.id === actor.id) continue
    for (const cell of actorFootprintCells(ally)) npcTransit.add(boardPositionKey(cell.x, cell.y))
  }
  // Чужое пространство — труднопроходимая местность: проход сквозь союзника,
  // лежащего героя или мирного NPC стоит вдвое, как и на сервере.
  const creatureCells = occupiedBoardPositions(state, actor.id)
  const throughCreature = (position: { x: number; y: number }) => actorFootprintCells(actor, position)
    .some((cell) => creatureCells.has(boardPositionKey(cell.x, cell.y)))
  const propBlocked = new Set<string>()
  for (const prop of map?.props ?? []) {
    if (!prop.blocksMove) continue
    const footprint = prop.footprint.length ? prop.footprint : [{ x: Math.floor(prop.x), y: Math.floor(prop.y) }]
    for (const cell of footprint) {
      const key = boardPositionKey(cell.x, cell.y)
      propBlocked.add(key)
      blocked.add(key)
    }
  }
  const footprintPlacementEdgesBlocked = (footprint: ActorFootprintCell[]) => {
    if (!map || footprint.length < 2) return false
    const keys = new Set(footprint.map((cell) => boardPositionKey(cell.x, cell.y)))
    for (const cell of footprint) {
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const next = { x: cell.x + dx, y: cell.y + dy }
        if (keys.has(boardPositionKey(next.x, next.y)) && movementStepBlocked(map, cell.x, cell.y, next.x, next.y)) return true
      }
    }
    return false
  }
  const footprintStepBlocked = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    if (!map) return false
    const footprint = actorFootprintCells(actor, from)
    if (footprintPlacementEdgesBlocked(footprint) || footprintPlacementEdgesBlocked(actorFootprintCells(actor, to))) return true
    const dx = to.x - from.x, dy = to.y - from.y
    return footprint.some((cell) => movementStepBlocked(map, cell.x, cell.y, cell.x + dx, cell.y + dy))
  }
  const canOccupyAnchor = (position: { x: number; y: number }) => {
    const footprint = actorFootprintCells(actor, position)
    if (!footprint.length || footprintPlacementEdgesBlocked(footprint)) return false
    return footprint.every((cell) => {
      const key = boardPositionKey(cell.x, cell.y)
      if (!isWalkable(cells.get(key)) && !waterTransit(cells.get(key))) return false
      if (propBlocked.has(key)) return false
      // A peaceful NPC may be crossed in transit, but it cannot be a final
      // destination. A species trait may also allow passing through a larger
      // creature; the candidate must still fit around every occupied cell.
      if (blocked.has(key) && !npcTransit.has(key)) {
        const mechanics = (actor as { speciesBenefits?: { mechanics?: Record<string, unknown> } | null }).speciesBenefits?.mechanics
        const canPassThroughLarger = mechanics?.move_through_larger === true
        const occupants = occupiedActorsByCell.get(key) ?? []
        if (!canPassThroughLarger || !occupants.length || !occupants.every((occupant) => actorFootprintSize(occupant) > actorFootprintSize(actor))) return false
      }
      return true
    })
  }
  const actorConditions = actor.id ? state.mechanics?.conditions?.[actor.id] ?? [] : []
  const conditionIds = new Set(actorConditions.map((condition) => String(condition.id)))
  const crawling = conditionIds.has('prone')
  const ignoresDifficultTerrain = conditionIds.has('freedom-of-movement')
  const terrainAt = terrainMultiplierAt(state, map, waterWalk)
  const stepMultiplier = (point: ActorFootprintCell) => ignoresDifficultTerrain ? 1
    : Math.max(throughCreature(point) ? 2 : 1, ...actorFootprintCells(actor, point).map(terrainAt))
  const start = boardPositionKey(actor.x, actor.y)
  if (!canOccupyAnchor(actor) || !cells.has(start)) return new Map<string, MovementPath>()
  const costs = new Map<string, number>([[start, 0]])
  type Step = { x: number; y: number; length: number; previous: Step | null }
  const steps = new Map<string, Step | null>([[start, null]])
  const frontier: Array<{ key: string; cost: number }> = [{ key: start, cost: 0 }]
  const pushFrontier = (entry: { key: string; cost: number }) => {
    frontier.push(entry)
    let child = frontier.length - 1
    while (child > 0) {
      const parent = Math.floor((child - 1) / 2)
      if (frontier[parent].cost <= frontier[child].cost) break
      ;[frontier[parent], frontier[child]] = [frontier[child], frontier[parent]]
      child = parent
    }
  }
  const popFrontier = () => {
    const first = frontier[0]
    const last = frontier.pop()
    if (frontier.length && last) {
      frontier[0] = last
      let parent = 0
      while (true) {
        const left = parent * 2 + 1
        const right = left + 1
        let smallest = parent
        if (left < frontier.length && frontier[left].cost < frontier[smallest].cost) smallest = left
        if (right < frontier.length && frontier[right].cost < frontier[smallest].cost) smallest = right
        if (smallest === parent) break
        ;[frontier[parent], frontier[smallest]] = [frontier[smallest], frontier[parent]]
        parent = smallest
      }
    }
    return first
  }

  while (frontier.length) {
    const current = popFrontier()
    if (!current || current.cost !== costs.get(current.key)) continue
    const previous = steps.get(current.key) ?? null
    const { x, y } = previous ?? actor
    for (const [nextX, nextY] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      const next = boardPositionKey(nextX, nextY)
      if ((costs.get(next) ?? Infinity) <= current.cost) continue
      if (!canOccupyAnchor({ x: nextX, y: nextY })) continue
      if (blocked.has(next) && !npcTransit.has(next)) {
        const mechanics = (actor as { speciesBenefits?: { mechanics?: Record<string, unknown> } | null }).speciesBenefits?.mechanics
        const occupants = occupiedActorsByCell.get(next) ?? []
        if (mechanics?.move_through_larger !== true || !occupants.length || !occupants.every((occupant) => actorFootprintSize(occupant) > actorFootprintSize(actor))) continue
      }
      // Закрытая и запертая дверь останавливают шаг ровно так же, как на
      // сервере: иначе предпросмотр вёл бы маршрут сквозь запертую дверь.
      if (footprintStepBlocked({ x, y }, { x: nextX, y: nextY })) continue
      const nextCost = current.cost + cellFeet * (stepMultiplier({ x: nextX, y: nextY }) + (crawling ? 1 : 0))
      if (nextCost >= (costs.get(next) ?? Number.POSITIVE_INFINITY)) continue
      costs.set(next, nextCost)
      steps.set(next, { x: nextX, y: nextY, length: (previous?.length ?? 0) + 1, previous })
      pushFrontier({ key: next, cost: nextCost })
    }
  }

  const result = new Map<string, MovementPath>()
  for (const [destination, step] of steps) {
    if (!step || blocked.has(destination)) continue
    if (waterWalk) {
      const { x, y } = step
      if (actorFootprintCells(actor, { x, y }).some((cell) => waterTransit(cells.get(boardPositionKey(cell.x, cell.y))))) continue
    }
    const baseCostFeet = step.length * cellFeet
    const crawlingFeet = crawling ? step.length * cellFeet : 0
    const costFeet = costs.get(destination) ?? baseCostFeet + crawlingFeet
    const difficultTerrainFeet = costFeet - baseCostFeet - crawlingFeet
    // Для подсветки и подсказок достаточно стоимости. При ходьбе нужен
    // путь в одну соседнюю клетку, а не массив для каждой клетки города.
    let path: MovementPath['path'] | undefined
    result.set(destination, {
      get path() {
        if (path) return path
        path = new Array(step.length)
        for (let cursor: Step | null = step; cursor; cursor = cursor.previous) {
          path[cursor.length - 1] = { x: cursor.x, y: cursor.y }
        }
        return path
      },
      baseCostFeet, difficultTerrainFeet, crawlingFeet, costFeet,
    })
  }
  return result
}

export function movementCellReason(cell: MapCell, occupied: boolean, remainingFeet: number, route: MovementPath | undefined) {
  if (cell.type !== 'floor' && cell.type !== 'door') return 'Клетка непроходима'
  if (occupied) return 'Клетка занята'
  if (!route) return 'Нет доступного маршрута: путь перекрыт стеной, дверью или предметом'
  if (route.costFeet > remainingFeet) return `Нужно ${route.costFeet} фт, осталось ${Math.max(0, remainingFeet)} фт`
  return null
}

export type CombatTargetCheck = {
  selected: boolean
  economyReady: boolean
  unavailableReason?: string | null
  targetAlive?: boolean
  targetTeam: 'ally' | 'enemy'
  acceptedTarget: 'ally' | 'enemy' | 'creature'
  distanceFeet: number
  rangeFeet: number
  clearTrajectory?: boolean
  equipmentReady?: boolean
  resourceReady?: boolean
  specialBlockReason?: string | null
}

export function evaluateCombatTarget(check: CombatTargetCheck) {
  let reason: string | null = null
  if (!check.selected) reason = 'Сейчас этим участником нельзя командовать'
  else if (!check.economyReady) reason = check.unavailableReason || 'Нужная часть экономики хода уже потрачена'
  else if (check.resourceReady === false) reason = 'Не хватает ресурса'
  else if (check.equipmentReady === false) reason = 'Сначала смените экипированное оружие'
  else if (check.targetAlive === false) reason = 'Цель уже выбыла из боя'
  else if (check.acceptedTarget !== 'creature' && check.acceptedTarget !== check.targetTeam) reason = check.acceptedTarget === 'ally' ? 'Это действие требует союзника' : 'Это действие требует противника'
  else if (check.specialBlockReason) reason = check.specialBlockReason
  else if (check.distanceFeet > check.rangeFeet) reason = `Цель в ${check.distanceFeet} фт: дальность ${check.rangeFeet} фт`
  else if (check.clearTrajectory === false) reason = 'Линию до цели перекрывает стена'
  return { allowed: reason == null, reason }
}

export function battleRollPresentation(event: BattleEvent) {
  if (!event.roll) return null
  const natural = event.roll.die == null ? null : Number(event.roll.die)
  const modifier = natural == null ? null : Number(event.roll.modifier) || 0
  const isSave = event.type === 'spell-save' || event.type === 'concentration-save' || event.type === 'death-save'
  const success = isSave ? event.result === 'success' || event.result === 'stabilized' || event.result === 'revived' : event.roll.hit
  return {
    natural,
    modifier,
    modifierText: modifier == null ? 'скрыт' : modifier === 0 ? '±0' : `${modifier > 0 ? '+' : '−'}${Math.abs(modifier)}`,
    total: event.roll.total,
    difficulty: event.roll.difficulty,
    difficultyLabel: event.type === 'attack' ? 'КД' : 'СЛ',
    success,
    outcome: event.type === 'attack' ? (success ? 'попадание' : 'промах') : (success ? 'успех' : 'неудача'),
  }
}

const TARGET_CONDITION_REASONS: Record<string, string> = {
  blinded: 'цель ослеплена',
  paralyzed: 'цель парализована',
  petrified: 'цель окаменела',
  prone: 'цель лежит',
  restrained: 'цель опутана',
  stunned: 'цель оглушена',
  unconscious: 'цель без сознания',
}

const ATTACKER_CONDITION_REASONS: Record<string, string> = {
  blinded: 'атакующий ослеплён',
  frightened: 'атакующий испуган',
  poisoned: 'атакующий отравлен',
  prone: 'атакующий лежит',
  restrained: 'атакующий опутан',
}

function conditionRollReason(value: unknown) {
  const [side, condition] = String(value ?? '').split(':')
  if (!condition) return ''
  if (side === 'target') return TARGET_CONDITION_REASONS[condition] ?? `состояние цели: ${condition}`
  if (side === 'attacker') return ATTACKER_CONDITION_REASONS[condition] ?? `состояние атакующего: ${condition}`
  return String(value)
}

/**
 * Объясняет показанный бросок только полями подтверждённого `AttackResolved`.
 * Если сервер не прислал происхождение, клиент не достраивает преимущество
 * самостоятельно из позиций или состояний.
 */
export function battleRollContext(events: readonly GameEvent[] | null | undefined, event: BattleEvent) {
  if (event.type !== 'attack' || !event.roll) return null
  if (event.rollMode) {
    return {
      mode: event.rollMode,
      dice: Array.isArray(event.rollDice) ? event.rollDice.map(Number).filter(Number.isFinite) : [],
      advantageReasons: [...new Set((event.advantageReasons ?? []).map(String).filter(Boolean))],
      disadvantageReasons: [...new Set((event.disadvantageReasons ?? []).map(String).filter(Boolean))],
    }
  }
  const resolved = [...(events ?? [])].reverse().find((candidate) => {
    if (candidate.event_type !== 'AttackResolved') return false
    const payload = candidate.payload ?? {}
    const targetId = String(candidate.target_ids?.[0] ?? payload.target_id ?? '')
    return String(candidate.actor_id ?? '') === String(event.actorId ?? '')
      && targetId === String(event.targetId ?? '')
      && Number(payload.total) === Number(event.roll?.total)
      && Number(payload.kept) === Number(event.roll?.die)
  })
  if (!resolved) return null
  const payload = resolved.payload ?? {}
  const mode = payload.mode === 'advantage' || payload.mode === 'disadvantage' ? payload.mode : 'normal'
  const advantageReasons = (Array.isArray(payload.condition_advantage) ? payload.condition_advantage : [])
    .map(conditionRollReason).filter(Boolean)
  const disadvantageReasons = (Array.isArray(payload.condition_disadvantage) ? payload.condition_disadvantage : [])
    .map(conditionRollReason).filter(Boolean)
  if (payload.pack_tactics === true) advantageReasons.push('тактика стаи')
  if (payload.high_ground === 'higher') advantageReasons.push('позиция выше цели')
  if (payload.high_ground === 'lower') disadvantageReasons.push('позиция ниже цели')
  // Формулировка совпадает с серверной (`attackSwingShape`,
  // `server/rules-engine.mjs`) и с `LONG_RANGE_ROLL_REASON` в `app-shared.tsx`,
  // по которому хроника узнаёт эту причину и не печатает её дважды. Импортом
  // это не связано нарочно: модуль собирается тестом в одиночку, и ссылка на
  // соседа с JSX ломает его сборку.
  if (payload.long_range === true) disadvantageReasons.push('дальний диапазон')
  return {
    mode,
    dice: Array.isArray(payload.dice) ? payload.dice.map(Number).filter(Number.isFinite) : [],
    advantageReasons: [...new Set(advantageReasons)],
    disadvantageReasons: [...new Set(disadvantageReasons)],
  }
}

const MECHANICS_SUPPORT: Record<MechanicsSupport, {
  label: string
  shortLabel: string
  explanation: string
  blocked: boolean
}> = {
  verified: {
    label: 'Проверенная механика',
    shortLabel: 'ПРОВЕРЕНО',
    explanation: 'Эффект сверён с источником, исполняется сервером и покрыт проверками.',
    blocked: false,
  },
  partial: {
    label: 'Частичная механика',
    shortLabel: 'ОГОВОРКА',
    explanation: 'Сервер исполняет только безопасную часть эффекта; отдельные исключения ещё не поддерживаются.',
    blocked: false,
  },
  heuristic: {
    label: 'Непроверенная механика',
    shortLabel: 'НЕ ПРОВЕРЕНО',
    explanation: 'Карточка получена автоматически и пока не допускается к авторитетному бою.',
    blocked: true,
  },
  'ruling-only': {
    label: 'Требуется решение',
    shortLabel: 'НУЖНО РЕШЕНИЕ',
    explanation: 'Для способности ещё нет серверного механического обработчика.',
    blocked: true,
  },
}

/** Примечания, которые сервер подставляет сам, когда у карточки нет своего:
 *  они ничего не говорят о конкретной карточке. Сверяются с константами
 *  `sk-combat-content` тестом. */
export const GENERIC_SUPPORT_NOTES = [
  'Сервер исполняет формализованную часть карточки; полный набор исключений и взаимодействий ещё не подтверждён.',
  'Сервер исполняет только формализованную часть способности; остальные свойства пока представлены маркером.',
] as const

/**
 * Записи каталога dnd.su, которые повторяют рабочую ручную карточку под
 * другим названием или карточку, которую герой не выбирал. Сервер отдаёт их
 * закрытыми («нужно решение»), и рядом с рабочей плиткой игрок видел её
 * мёртвого двойника: «Свободное заклинательство» при «Источнике магии»,
 * «Ускоренное заклинание» у чародея с другой метамагией. Значение — ручная
 * карточка-хозяин (`sk-combat-content` `combat_actions`).
 */
export const CATALOG_DUPLICATE_ACTIONS: Readonly<Record<string, string>> = {
  'sorcerer-svobodnoe-zaklinatelstvo': 'font-of-magic',
  'sorcerer-uskorennoe-zaklinanie': 'quickened-spell',
  'rogue-hitroe-deystvie': 'cunning-dash',
  'rogue-tochnoe-pritselivanie': 'steady-aim',
  'monk-postup-vetra': 'step-of-the-wind',
  'druid-oblik-zverya': 'wild-shape',
  'cleric-bozhestvennyy-kanal-izgnanie-nezhiti': 'turn-undead',
}

/** Плитки героя без закрытых двойников каталога. Исполнимую карточку не скрывает никогда. */
export function withoutCatalogDuplicates<T extends { id: string; mechanicsSupport?: MechanicsSupport; supportNote?: string }>(actions: readonly T[]): T[] {
  return actions.filter((action) => !(action.id in CATALOG_DUPLICATE_ACTIONS && mechanicsSupportPresentation(action.mechanicsSupport, action.supportNote).blocked))
}

const WORKING_PARTIAL = {
  label: 'Исполняется сервером',
  explanation: 'Основной эффект исполняет сервер: попадание, спасбросок, урон, состояние и срок. Известных оговорок у карточки нет; редкие взаимодействия с другими эффектами могут отличаться от книги.',
}

/**
 * Как показать статус механики игроку.
 *
 * «Частично» у сервера значит две разные вещи: «карточка исполняется, полная
 * приёмка не проведена» (примечание общее) и «известно, что именно не
 * исполняется» (примечание своё). Первая не метится вовсе — метка на каждой
 * плитке ничего не сообщала и прятала вторую; вторая получает «ОГОВОРКА» и
 * свой текст. `badge` — надпись на плитке, `mark` — значок в шапке
 * подробностей; `null` — показывать нечего.
 */
export function mechanicsSupportPresentation(support?: MechanicsSupport, supportNote?: string) {
  const status = support && support in MECHANICS_SUPPORT ? support : 'ruling-only'
  const presentation = MECHANICS_SUPPORT[status]
  const note = supportNote?.trim() ?? ''
  const caveat = status === 'partial' && note !== '' && !(GENERIC_SUPPORT_NOTES as readonly string[]).includes(note)
  if (status === 'partial' && !caveat) {
    return { status, ...presentation, ...WORKING_PARTIAL, shortLabel: 'ИСПОЛНЯЕТСЯ', caveat: false, badge: null, mark: null }
  }
  return {
    status,
    ...presentation,
    ...(caveat ? { label: 'Есть оговорка', shortLabel: 'ОГОВОРКА' } : {}),
    explanation: supportNote || presentation.explanation,
    caveat,
    badge: status === 'verified' ? null : caveat ? 'ОГОВОРКА' : presentation.shortLabel,
    mark: status === 'verified' ? null : caveat ? 'i' : status === 'heuristic' ? '?' : '!',
  }
}

export type ConditionRuleStatus = 'implemented' | 'partial' | 'marker'

const CONDITION_LABELS: Record<string, string> = {
  dead: 'Погиб',
  unconscious: 'Без сознания',
  incapacitated: 'Недееспособен',
  stunned: 'Ошеломлён',
  compelled: 'Принуждение',
  'compulsion-direction': 'Направление задано Принуждением',
  confused: 'Смятение',
  'confusion-turn': 'Ход определён Смятением',
  'staggering-smite': 'Оглушающая кара',
  'eyebite-sickened': 'Слабость от Разящего ока',
  slowed: 'Замедлен',
  deafened: 'Оглох',
  'magical-sleep': 'Магический сон',
  banished: 'Изгнан',
  'bestow-curse:str': 'Проклятие Силы',
  'bestow-curse:dex': 'Проклятие Ловкости',
  'bestow-curse:con': 'Проклятие Телосложения',
  'bestow-curse:int': 'Проклятие Интеллекта',
  'bestow-curse:wis': 'Проклятие Мудрости',
  'bestow-curse:cha': 'Проклятие Харизмы',
  'bestow-curse:attacks-against-caster': 'Проклятие помехи атакам по заклинателю',
  'bestow-curse:waste-action': 'Проклятие потери действия',
  paralyzed: 'Парализован',
  petrified: 'Окаменел',
  restrained: 'Опутан',
  grappled: 'Схвачен',
  prone: 'Лежит',
  poisoned: 'Отравлен',
  blinded: 'Ослеплён',
  frightened: 'Испуган',
  charmed: 'Очарован',
  invisible: 'Невидим',
  hidden: 'Скрыт',
  disengaged: 'Отход',
  dodging: 'Уклонение',
  helped: 'Помощь',
  readied: 'Подготовлено',
  raging: 'Ярость',
  reckless: 'Безрассудная атака',
  'bardic-inspiration': 'Бардовское вдохновение',
  'beacon-of-hope': 'Маяк надежды',
  'death-ward': 'Оберег от смерти',
  'aura-of-life': 'Аура жизни',
  'aura-of-protection': 'Аура защиты',
  light: 'Свет',
  bless: 'Благословение',
  'bless-d4': 'Благословение',
  'resistance-d4': 'Бонус спасброска: 1к4',
  'vitriolic-acid-covered': 'Едкая кислота (Едкий шар)',
  'rime-encased': 'Скован льдом',
  'chill-touch-undead': 'Помеха атакам по заклинателю',
  longstrider: 'Скороход',
  jump: 'Прыжок',
  'water-walk': 'Хождение по воде',
  /* Малое благословение алтаря или жреца (`server/blessings.mjs`). Имя у него
     своё, отдельное от заклинания «Благословение»: у того кость на каждый
     бросок и концентрация, у этого — плоская единица до первой атаки. */
  'minor-blessing': 'Малое благословение',
  bane: 'Порча',
  'bane-d4': 'Порча',
  'compelled-duel': 'Вызов на дуэль',
  'charm-aware': 'Помнит об очаровании',
  'duel-free-movement': 'Свободный выход из дуэли',
  'metamagic-quickened': 'Ускоренное заклинание',
  'favored-foe': 'Избранный враг',
  'hunters-mark': 'Метка охотника',
  fled: 'Бежал',
  surrendered: 'Сдался',
  // Качественная форма нанесённого яда. Ровно её сервер отдаёт про клинок
  // противника: ключ вещи из чужого кармана проекция срезает
  // (`publicConditionsFor`, `server/viewer-projection.mjs`), поэтому подписи
  // тоже две — своё оружие герой знает по имени, чужое видно только на глаз.
  'weapon-coated': 'Клинок смазан чем-то тёмным',
  // Горящая трава, правило дома «как в BG3» (`rust/crates/sk-rules/src/burning_surface.rs`).
  ablaze: 'Горит',
  'surface-charge': 'Под напряжением',
}

const IMPLEMENTED_CONDITIONS = new Set([
  'hidden', 'mind-whip', 'frozen-statue',
  'dead', 'unconscious', 'disengaged', 'bless', 'bless-d4', 'bane', 'bane-d4', 'compelled-duel', 'duel-free-movement', 'minor-blessing', 'beacon-of-hope', 'death-ward',
  'aura-of-life', 'aura-of-protection', 'metamagic-quickened', 'fled', 'surrendered', 'longstrider', 'ablaze',
])

const PARTIAL_CONDITIONS = new Set([
  'incapacitated', 'stunned', 'paralyzed', 'petrified', 'restrained', 'grappled', 'prone',
  'invisible', 'dodging', 'helped', 'raging', 'reckless', 'favored-foe', 'hunters-mark',
  'vitriolic-acid-covered', 'jump', 'water-walk', 'confused', 'confusion-turn', 'staggering-smite', 'eyebite-sickened',
  'slowed', 'deafened', 'magical-sleep', 'banished', 'compelled', 'compulsion-direction',
  'bestow-curse:str', 'bestow-curse:dex', 'bestow-curse:con', 'bestow-curse:int', 'bestow-curse:wis', 'bestow-curse:cha',
  'bestow-curse:attacks-against-caster', 'bestow-curse:waste-action',
])

const ELEMENT_DAMAGE_LABELS: Record<string, string> = {
  acid: 'кислоты',
  cold: 'холода',
  fire: 'огня',
  lightning: 'молнии',
  thunder: 'грома',
}

// Эти подписи принадлежат presentation-слою: импортировать JSX-оболочку ради
// восемнадцати названий нельзя, а английский ключ под фишкой хуже честного
// короткого русского названия.
const SKILL_LABELS: Record<string, string> = {
  acrobatics: 'Акробатика', animal_handling: 'Уход за животными', arcana: 'Магия', athletics: 'Атлетика',
  deception: 'Обман', history: 'История', insight: 'Проницательность', intimidation: 'Запугивание',
  investigation: 'Расследование', medicine: 'Медицина', nature: 'Природа', perception: 'Восприятие',
  performance: 'Выступление', persuasion: 'Убеждение', religion: 'Религия', sleight_of_hand: 'Ловкость рук',
  stealth: 'Скрытность', survival: 'Выживание',
}

function skillLabel(value: string) {
  const key = value.toLocaleLowerCase('en').replace(/-/gu, '_')
  return SKILL_LABELS[key] ?? humanizeConditionId(value)
}

function absorbingElementLabel(id: string) {
  const rider = id.startsWith('absorbing-element-rider:')
  const prefix = rider ? 'absorbing-element-rider:' : 'absorbing-element:'
  const damageType = ELEMENT_DAMAGE_LABELS[id.slice(prefix.length).toLocaleLowerCase('ru')] ?? 'стихии'
  return rider ? `Стихийный заряд: ${damageType}` : `Стихийная защита: ${damageType}`
}

function humanizeConditionId(id: string) {
  return id.split('-').filter(Boolean).map((part) => part.charAt(0).toLocaleUpperCase('ru') + part.slice(1)).join(' ')
}

/**
 * Подписи сроков состояний. Ключи — те же строки, которыми срок объявляет
 * движок (`duration` в `ConditionAdded`), и переводятся они здесь, а не в
 * движке: это подпись для глаза, а не значение для правила.
 *
 * Незнакомый срок отдаётся как есть — молча потерять его хуже, чем показать
 * сырым.
 */
const CONDITION_DURATION_LABELS: Record<string, string> = {
  'until-long-rest': 'до продолжительного отдыха',
  'until-short-rest': 'до короткого отдыха',
  'until-next-turn': 'до начала следующего хода',
  'until-next-own-turn-end': 'до конца следующего собственного хода',
  'until-own-turn-start': 'до начала своего хода',
  'until-own-turn-end': 'до конца своего хода',
  'until-next-target-turn-end': 'до конца следующего хода цели',
  'until-thawed': 'до оттаивания',
  'until-source-next-turn': 'до начала следующего хода источника',
  'until-removed': 'до снятия состояния',
  // Срок «пока держится концентрация» движок пишет одним словом.
  concentration: 'пока держится концентрация',
}

function conditionDurationLabel(duration: string) {
  const seconds = /^seconds:(\d+(?:\.\d+)?)$/u.exec(duration)
  if (seconds) {
    const amount = Number(seconds[1])
    if (amount > 0 && amount % 3600 === 0) return `${amount / 3600} ч`
    if (amount > 0 && amount % 60 === 0) return `${amount / 60} мин`
    return `${amount} с`
  }
  const minutes = /^minutes:(\d+(?:\.\d+)?)$/u.exec(duration)
  if (minutes) {
    const amount = Number(minutes[1])
    if (amount > 0 && amount % 60 === 0) return `${amount / 60} ч`
    return `${amount} мин`
  }
  // Срок, отсчитываемый концами ходов источника: `source-turns:2` наложен в
  // его ход и держится до конца следующего, `source-turns:1` — до конца этого.
  const sourceTurns = /^source-turns:(\d+)$/u.exec(duration)
  if (sourceTurns) return Number(sourceTurns[1]) > 1 ? 'до конца следующего хода источника' : 'до конца хода источника'
  return CONDITION_DURATION_LABELS[duration] ?? duration.replace(/^rounds:/, 'раундов: ')
}

/**
 * Срок «Горит»: сервер пишет `rounds:N`, и раунд вычитается в начале хода до
 * урона, поэтому ходов с уроном впереди на один меньше, чем в записи.
 */
function burningDurationLabel(duration: string) {
  const rounds = /^rounds:(\d+)$/u.exec(duration)
  if (!rounds) return conditionDurationLabel(duration)
  const left = Number(rounds[1]) - 1
  if (left <= 0) return 'догорает'
  return `урон ещё ${left} ${left === 1 ? 'ход' : left < 5 ? 'хода' : 'ходов'}`
}

function enabledContractCondition(id: string) {
  if (id === 'contingency') return {
    label: 'Предосторожность',
    explanation: 'Подготовленная защита сработает один раз при выбранном условии. Не расставайтесь с личной статуэткой.',
  }
  if (/^mirror-image:[1-3]$/u.test(id)) return {
    label: 'Отражения · ' + id.slice(-1),
    explanation: 'При направленной атаке один из двойников может принять удар на себя.',
  }
  if (id === 'fire-shield-warm' || id === 'fire-shield-chill') return {
    label: id === 'fire-shield-warm' ? 'Тёплый щит' : 'Холодный щит',
    explanation: id === 'fire-shield-warm' ? 'Сопротивление холоду и ответный урон огнём.' : 'Сопротивление огню и ответный урон холодом.',
  }
  if (id === 'polymorphed') return {
    label: 'Превращение',
    explanation: 'У зверя свои хиты и основная атака. В этом облике нельзя колдовать и пользоваться снаряжением.',
  }
  if (id === 'suggested-course' || id === 'suggestion-turn') return {
    label: 'Внушение',
    explanation: 'Существо выполняет поручение. Урон от заклинателя или его спутников прерывает внушение.',
  }
  if (id === 'well-fed') return {
    label: 'Сытость',
    explanation: 'Одна чудо-ягода насыщает на сутки с момента поедания. Голод отдельно не рассчитывается.',
  }
  if (id.startsWith('protected-from-energy:')) {
    const damageType = ELEMENT_DAMAGE_LABELS[id.slice('protected-from-energy:'.length).toLocaleLowerCase('ru')] ?? 'стихии'
    return {
      label: `Защита от энергии: ${damageType}`,
      explanation: `Сопротивление урону ${damageType} действует, пока держится концентрация.`,
    }
  }
  if (id.startsWith('borrowed-knowledge:')) {
    const skill = skillLabel(id.slice('borrowed-knowledge:'.length))
    return {
      label: `Заимствованное знание: ${skill}`,
      explanation: `Цель временно получает владение навыком «${skill}»; полные ограничения заклинания ещё не отображаются.`,
    }
  }
  if (id.startsWith('skill-empowerment:')) {
    const skill = skillLabel(id.slice('skill-empowerment:'.length))
    return {
      label: `Усиление навыка: ${skill}`,
      explanation: `Бонус мастерства навыка «${skill}» удвоен на время концентрации.`,
    }
  }
  if (id === 'gentle-repose') return {
    label: 'Нетленные останки',
    explanation: 'Пока тело под защитой, время для «Возрождения» не расходуется. Уже прошедшие секунды учитываются.',
  }
  if (id === 'stoneskin') return {
    label: 'Каменная кожа',
    explanation: 'Сопротивление немагическому дробящему, колющему и рубящему урону.',
  }
  if (id === 'circle-of-power') return {
    label: 'Круг силы',
    explanation: 'У союзников в 30 футах преимущество на спасброски против заклинаний. При успехе вместо половины урона они не получают урон.',
  }
  if (id === 'aura-of-vitality') return {
    label: 'Аура живучести',
    explanation: 'Бонусным действием можно восстановить 2к6 хитов себе или существу в пределах 30 футов. Вне боя проходит 6 секунд.',
  }
  if (id === 'aura-of-purity-source') return {
    label: 'Аура очищения',
    explanation: 'В пределах 30 футов заклинатель и союзники получают сопротивление урону ядом и преимущество на спасброски против ряда состояний.',
  }
  if (id === 'protection-from-evil-and-good') return {
    label: 'Защита от зла и добра',
    explanation: 'Аберрации, небожители, элементали, феи, исчадия и нежить атакуют с помехой и не могут очаровать или испугать цель.',
  }
  if (id === 'protected-from-poison') return {
    label: 'Защита от яда',
    explanation: 'Пока действует заклинание, цель получает сопротивление урону ядом.',
  }
  if (id === 'hit-point-maximum-reduced') return {
    label: 'Максимум хитов снижен',
    explanation: '«Высшее восстановление» может снять одно снижение максимума хитов. Текущие хиты при этом не меняются.',
  }
  if (id.startsWith('aid-hit-point-maximum:')) return {
    label: 'Подмога',
    explanation: 'Текущие хиты и их максимум временно увеличены. При нескольких наложениях действует наибольшая прибавка.',
  }
  if (id === 'diseased') return {
    label: 'Болезнь',
    explanation: 'Эффект можно снять магией, которая излечивает болезни.',
  }
  if (id === 'mind-whip') return {
    label: 'Психическая плеть Таши',
    explanation: 'До конца следующего хода нельзя использовать реакции. На следующем ходу цель выбирает что-то одно — перемещение, действие или бонусное действие.',
  }
  if (id === 'frozen-statue') return {
    label: 'Ледяная статуя',
    explanation: 'Существо погибло от «Конуса холода» и останется замороженным, пока лёд не растает.',
  }
  if (id === 'enervated') return {
    label: 'Обессиливание',
    explanation: 'Пока сохраняется связь, заклинатель может действием повторить некротический урон и восстановить половину нанесённого урона в виде хитов.',
  }
  if (id === 'spell-effect:telekinesis') return {
    label: 'Телекинез',
    explanation: 'Действием можно снова перенести видимый свободный груз без расхода ячейки. Существа и носимые предметы недоступны.',
  }
  if (id === 'spell-effect:move-earth') return {
    label: 'Движение почвы',
    explanation: 'Можно повторить выбранное изменение на другом свободном участке земли или песка. Это займёт 10 минут.',
  }
  if (id === 'shillelagh') return {
    label: 'Дубинка',
    explanation: 'Выбранная дубинка или боевой посох становятся магическими: кость урона — к8, вместо Силы можно использовать базовую характеристику заклинаний. Отпущенное оружие теряет эффект.',
  }
  return null
}

export function conditionPresentation(condition: { rider_damage_type?: string | null; id: string; duration?: string | null; effect_id?: string | null } | string) {
  const id = String(typeof condition === 'string' ? condition : condition.id)
  const duration = typeof condition === 'string' ? null : condition.duration
  const isAbsorbingElement = id.startsWith('absorbing-element:') || id.startsWith('absorbing-element-rider:')
  const contract = enabledContractCondition(id)
  const status: ConditionRuleStatus = id.startsWith('resistance-') || isAbsorbingElement || id.startsWith('weapon-coated') || IMPLEMENTED_CONDITIONS.has(id) || /^(mirror-image:[1-3]|fire-shield-(warm|chill))$/u.test(id)
    ? 'implemented'
    : contract || PARTIAL_CONDITIONS.has(id) ? 'partial' : 'marker'
  const statusLabel = status === 'implemented' ? 'эффект работает' : status === 'partial' ? 'эффект частичный' : 'только маркер'
  const fireCoating = typeof condition !== 'string' && condition.rider_damage_type === 'fire'
  const explanation = contract?.explanation ?? (id.startsWith('weapon-coated:')
    ? `Следующее попадание этим оружием нанесёт дополнительно 1к4 урона ${fireCoating ? 'огнём' : 'ядом'}. Промах сохраняет покрытие.`
    : id === 'hidden'
    ? 'Герой спрятался. Атака оружием выдаст его местоположение.'
    : id === 'resistance-d4'
    ? 'Добавляет 1к4 к одному спасброску — до или после броска.'
    : id === 'surface-charge'
      ? 'Разряд от воды наносит 1к4 урона электричеством в начале хода. Повторный вход до разряда не усиливает урон.'
    : id === 'ablaze'
      ? 'Горящая поверхность подожгла существо: 1к4 урона огнём в начале каждого его хода, три хода. Тушат союзник рядом действием, вода и зелье лечения.'
    : id.startsWith('absorbing-element-rider:')
      ? `Следующая собственная ближняя атака может израсходовать ${absorbingElementLabel(id).replace('Стихийный заряд: ', 'заряд ')}; заряд действует до конца следующего собственного хода.`
      : id.startsWith('absorbing-element:')
        ? `Сопротивление урону ${absorbingElementLabel(id).replace('Стихийная защита: ', '')} действует до начала следующего собственного хода.`
        : status === 'implemented'
          ? 'Эффект применяется движком в текущем боевом срезе.'
          : status === 'partial'
            ? 'Часть эффекта применяется, но полные правила состояния ещё не реализованы.'
            : 'Состояние хранится и отображается, но его отдельные правила пока не применяются.')
  return {
    id,
    instanceKey: typeof condition === 'string' || !condition.effect_id ? id : `${id}:${condition.effect_id}`,
    label: CONDITION_LABELS[id] ?? contract?.label
      ?? (id.startsWith('weapon-coated:') ? (fireCoating ? 'Оружие в огне · +1к4' : 'Оружие смазано ядом')
        : isAbsorbingElement ? absorbingElementLabel(id)
          : id.startsWith('resistance-') ? `Бонус спасброска: ${humanizeConditionId(id.slice('resistance-'.length))}`
          : humanizeConditionId(id)),
    status,
    statusLabel,
    explanation,
    duration: id === 'well-fed' ? '24 часа после еды' : id === 'contingency' && duration === 'seconds:864000' ? '10 дней' : duration ? (id === 'ablaze' ? burningDurationLabel(String(duration)) : conditionDurationLabel(String(duration))) : null,
  }
}

/**
 * Знаки под фишкой. Живут рядом с `conditionPresentation`, а не в доске: подпись
 * состояния собирается здесь же, и знак — вторая половина одного решения. Пока
 * они стояли внутри `DungeonMap.tsx`, вызвать их из теста было нечем — модуль
 * тянет react, lucide-react и два десятка соседей, — и единственным сторожем
 * оставалась регулярка по тексту исходника: она держала форму записи, а не
 * поведение.
 */
export const TOKEN_CONDITION_GLYPHS: Record<string, string> = {
  paralyzed: '✦',
  restrained: '⌁',
  prone: '▰',
  frightened: '!',
  // Смазанный ядом клинок противника. Без своего знака под фишку уезжала
  // первая буква подписи, а «К» о яде не говорит ничего.
  'weapon-coated': '☠',
  ablaze: '♨',
}

export const TOKEN_CONDITION_PRIORITY = ['paralyzed', 'restrained', 'prone', 'frightened']

/**
 * Состояния с отдельным рисунком. Имена проходят через allowlist, поэтому
 * ключ из серверной проекции никогда не становится частью произвольного URL.
 * Состояние `weapon-coated:<item>` намеренно сводится к общей картинке клинка.
 */
const CONDITION_ICON_IDS: ReadonlySet<string> = new Set([
  'dead', 'unconscious', 'incapacitated', 'stunned', 'paralyzed', 'petrified', 'restrained', 'grappled', 'prone',
  'poisoned', 'blinded', 'deafened', 'frightened', 'charmed', 'invisible', 'exhaustion', 'concentration',
  'fled', 'surrendered', 'weapon-coated', 'rime-encased', 'vitriolic-acid-covered', 'minor-blessing',
])

/** Состояния без нового PNG: рисунок переиспользуется из каталога действий. */
export const CONDITION_ICON_ACTION_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  disengaged: 'disengage',
  dodging: 'dodge',
  helped: 'help',
  readied: 'ready',
  raging: 'rage',
  reckless: 'reckless-attack',
  'bardic-inspiration': 'bardic-inspiration',
  'beacon-of-hope': 'beacon-of-hope',
  'death-ward': 'death-ward',
  'aura-of-life': 'aura-of-life',
  'aura-of-protection': 'paladin-aura-of-protection',
  light: 'light',
  bless: 'bless',
  'bless-d4': 'bless',
  'resistance-d4': 'resistance',
  'chill-touch-undead': 'chill-touch',
  longstrider: 'longstrider',
  bane: 'bane',
  'bane-d4': 'bane',
  'metamagic-quickened': 'quickened-spell',
  'favored-foe': 'favored-foe',
  'hunters-mark': 'hunters-mark',
  // «Горит»: пламя на рукаве — та же картинка, что у «Потушить пламя».
  ablaze: 'extinguish-self',
})

function conditionIconKey(id: string) {
  const raw = String(id ?? '').trim().toLocaleLowerCase('en-US')
  const separator = raw.indexOf(':')
  return separator === -1 ? raw : raw.slice(0, separator)
}

/** Возвращает только разрешённое имя PNG, без пользовательского суффикса. */
export function conditionIconAssetId(id: string) {
  const key = conditionIconKey(id)
  return CONDITION_ICON_IDS.has(key)
    ? key
    : Object.hasOwn(CONDITION_ICON_ACTION_ALIASES, key) ? CONDITION_ICON_ACTION_ALIASES[key] : null
}

/** Путь к рисунку состояния или переиспользованной иконке действия. */
export function conditionIconUrl(id: string) {
  const key = conditionIconKey(id)
  const assetId = conditionIconAssetId(id)
  if (!assetId) return null
  const directory = CONDITION_ICON_IDS.has(key) ? 'conditions' : 'action-icons'
  return `/assets/ui/${directory}/${assetId}.png`
}

/**
 * Знак состояния под фишкой. Смазанный клинок приезжает в двух формах: чужой —
 * непрозрачной (`weapon-coated`), свой — точной (`weapon-coated:<item_id>`),
 * потому что проекция обезличивает только карман противника
 * (`publicConditionsFor`, `server/viewer-projection.mjs`). Знак у обеих форм
 * один: иначе под своей фишкой вместо черепа стояла бы первая буква подписи.
 */
export function tokenConditionGlyph(id: string, label: string) {
  if (id.startsWith('weapon-coated:')) return TOKEN_CONDITION_GLYPHS['weapon-coated']
  return TOKEN_CONDITION_GLYPHS[id] ?? label.slice(0, 1)
}

/**
 * Этажи локации (`docs/multilevel-map-plan.md`, раздел 6). Всё, что клиент
 * считает о переходе между этажами, живёт здесь чистыми функциями: доска и
 * экран только показывают результат, а тесты `test/tactical-ui.test.mjs`
 * проверяют его без DOM.
 */
export type SceneLevel = { index: number; label?: string }

/**
 * Ключ запомненной камеры доски. У каждого этажа своя камера: партия бегает по
 * лестнице туда-сюда, и общий ключ возвращал бы её на угол чужого этажа. Этаж
 * входа ключ не меняет — записи, сделанные до этажей, остаются валидными (то же
 * правило, что у серверного `levelKey`).
 */
export function boardCameraKey(locationId?: string | null, levelIndex = 0, campaignId = '') {
  const base = (campaignId ? `${campaignId}:` : '') + (String(locationId || '') || 'нет карты')
  const level = Number.isSafeInteger(Number(levelIndex)) ? Number(levelIndex) : 0
  return level === 0 ? base : `${base}@L${level}`
}

/**
 * Подпись этажа для игрока. Порядок источников: подпись самого перехода, затем
 * известные партии этажи, затем номер — кнопка и индикатор не должны остаться
 * без текста, даже если сервер прислал пустую строку.
 */
export function levelLabelFor(toLevel: number, transitionLabel?: string, levels: readonly SceneLevel[] = []) {
  const declared = String(transitionLabel ?? '').trim()
  if (declared) return declared
  const known = levels.find((level) => Number(level?.index) === Number(toLevel))
  const remembered = String(known?.label ?? '').trim()
  if (remembered) return remembered
  return `этаж ${Number(toLevel)}`
}

/**
 * Подсказка у предмета-перехода: «Ведёт: Винный погреб». Нужна отдельно от
 * надписи кнопки — кнопка появляется только у подошедшего вплотную персонажа,
 * а «куда ведёт эта лестница» игрок спрашивает раньше, наведением с другого
 * конца зала. `null` означает, что предмет переходом не является.
 */
export function levelTransitionHint(
  transition: { toLevel: number; label?: string } | null | undefined,
  levels: readonly SceneLevel[] = [],
) {
  if (!transition || !Number.isFinite(Number(transition.toLevel))) return null
  return `Ведёт: ${levelLabelFor(Number(transition.toLevel), transition.label, levels)}`
}

export type LevelTransitionPresentation = {
  /** Надпись кнопки: направление и подпись целевого этажа. */
  label: string
  direction: 'up' | 'down'
  disabled: boolean
  /** Подсказка: при отказе объясняет причину, иначе повторяет надпись. */
  title: string
}

/**
 * Кнопка у лестницы. Далеко и бой — разные отказы: кнопка в обоих случаях
 * видна, но подсказка называет, что именно мешает. Проверка расстояния здесь
 * клиентская и недоверенная — авторитет остаётся за `TRANSITION_TOO_FAR`
 * в Rules Engine.
 */
export function levelTransitionPresentation(input: {
  passage?: boolean
  transition: { toLevel: number; label?: string }
  currentLevel?: number
  levels?: readonly SceneLevel[]
  atHand: boolean
  combatActive: boolean
}): LevelTransitionPresentation {
  const current = Number.isSafeInteger(Number(input.currentLevel)) ? Number(input.currentLevel) : 0
  const toLevel = Number(input.transition?.toLevel) || 0
  const direction: 'up' | 'down' = toLevel > current ? 'up' : 'down'
  const destination = levelLabelFor(toLevel, input.transition?.label, input.levels ?? [])
  const label = input.passage ? `Перейти · ${destination}` : `${direction === 'up' ? 'Подняться' : 'Спуститься'}: ${destination}`
  const refusal = input.combatActive
    ? 'Сначала завершите бой'
    : input.atHand ? '' : 'Подойдите вплотную'
  return { label, direction, disabled: Boolean(refusal), title: refusal || label }
}

/**
 * Расстояние от героя до ближайшей клетки объекта сцены — той же мерой
 * `actorDistanceFeet`, которой карточка решает «под рукой ли объект».
 * Нового расчёта здесь нет, и авторитетом он не становится: дальность
 * взаимодействия по-прежнему проверяет сервер. `null` — измерить нечем.
 */
export function sceneObjectDistanceFeet(actor: BoardActor | null | undefined, cells: readonly ActorFootprintCell[]): number | null {
  if (!actor || !cells.length) return null
  const feet = Math.min(...cells.map((cell) => actorDistanceFeet(actor, cell)))
  return Number.isFinite(feet) ? feet : null
}

/**
 * Пояснение у закрытых действий объекта. Плейтест 2026-10-04, SE-13:
 * подсказка звала «осмотреть длинный стол», а карточка отвечала только
 * «подойдите на соседнюю клетку» — без расстояния непонятно, к которому из
 * трёх столов и насколько идти. Теперь число футов стоит рядом с просьбой.
 * Автодвижения нет намеренно: идти герой решает сам.
 */
export function sceneObjectApproachHint(distanceFeet: number | null | undefined): string {
  const request = 'Подойдите к объекту на соседнюю клетку'
  const feet = Number(distanceFeet)
  // Соседняя клетка — 5 футов; ближе подходить некуда, и число там не нужно.
  return distanceFeet != null && Number.isFinite(feet) && feet > 5 ? `До объекта ${feet} фт. ${request}` : request
}

/**
 * Строки индикатора этажей: верхний этаж сверху, активный помечен. Один этаж —
 * не выбор, а шум, поэтому индикатор одноэтажной локации пустой.
 */
export function levelIndicatorRows(levels: readonly SceneLevel[] | undefined, currentIndex = 0) {
  const byIndex = new Map<number, { index: number; label: string; active: boolean }>()
  const current = Number.isSafeInteger(Number(currentIndex)) ? Number(currentIndex) : 0
  for (const level of levels ?? []) {
    const index = Number(level?.index)
    if (!Number.isSafeInteger(index) || byIndex.has(index)) continue
    byIndex.set(index, { index, label: levelLabelFor(index, level?.label), active: index === current })
  }
  const rows = [...byIndex.values()].sort((left, right) => right.index - left.index)
  return rows.length > 1 ? rows : []
}

/**
 * Круги ячеек, которыми можно усилить реакцию-заклинание: не ниже предложенной
 * окном и только те, где у героя осталась ячейка. Ячейки договора сюда не
 * входят — их круг один.
 */
export function reactionSlotChoices(option: { id: string; slot_level?: number }, slotLevels: readonly number[]) {
  if (!option.id.startsWith('cast:') || !option.slot_level) return []
  const offered = Number(option.slot_level)
  return [offered, ...slotLevels.filter((level) => level > offered)].filter((level, index, list) => list.indexOf(level) === index)
}
