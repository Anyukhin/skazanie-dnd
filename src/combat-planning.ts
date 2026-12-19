import type { ActorFootprint, Enemy, GameState, TacticalMap } from './types'
import { CELL_FEET } from './tactical-engine'
import { actorFootprintSize, boardPositionKey, terrainMultiplierAt } from './tactical-ui'
import { cellAt, movementStepBlocked, passableAt, revealedAt, sightEdgeBlocked } from './tactical-map-client'
import { combatAnchor, combatCenter, hudMeasurements, worldRoute, type CombatPoint } from './world-combat-measures'

type Cell = { x: number; y: number }
type Figure = Cell & { id: string; footprint?: ActorFootprint; defeated?: boolean }
export type ThreatPreview = {
  enemyId: string; cells: Cell[]; approximate: boolean; note: string; ranged: string
  movementFeet: number | null; reachFeet: number | null
}
type VisibleEnemy = Enemy & { melee_reach_ft?: number; ranged_range_ft?: number }
type ThreatInput = {
  state: GameState
  /** Карта зрителя с уже наложенными барьерами заклинаний. */
  map: TacticalMap | null | undefined
  enemy: Enemy
  fixedObstacles: ReadonlySet<string>
  combatPositions: Record<string, CombatPoint>
  actors: readonly Figure[]
  turnActorId: string | null | undefined
}

const { distance } = hudMeasurements(true)

export function buildThreatPreview(input: ThreatInput): ThreatPreview {
  const {state, map, turnActorId} = input
  // Имя, оружие и скорость берём заново из текущего снимка зрителя. После
  // потери видимости выбранная ранее карточка не является источником данных.
  const enemy: VisibleEnemy | undefined = state.enemies?.find(e => e.id === input.enemy.id && e.alive)
  const blank = (note: string): ThreatPreview => ({
    enemyId: input.enemy.id, cells: [], note, ranged: '', movementFeet: null, reachFeet: null, approximate: true,
  })
  // У слышимого существа есть координаты, но нет визуальной оценки ран.
  if (!map || !enemy || !(enemy.healthKnown || enemy.healthStatus) || !revealedAt(map, enemy.x, enemy.y)) return blank('Нет данных о позиции')
  const conditions = new Set(state.mechanics?.conditions?.[enemy.id]?.map(c => c.id))
  if (['stunned', 'unconscious', 'incapacitated', 'paralyzed', 'petrified'].some(c => conditions.has(c))) {
    return blank('Сейчас не может атаковать')
  }
  // Остаток прошлого хода нельзя выдавать за бюджет следующего.
  const current = turnActorId === enemy.id
  const economy = current ? state.mechanics?.combat?.action_economy?.[enemy.id] : undefined
  const used = economy?.attacks_used ?? 0
  if (economy?.action === false && !(used > 0 && used < (economy.attacks_allowed ?? 1)) && !(Number(economy.extra_actions) > 0)) {
    return blank('Действие на атаку уже потрачено')
  }
  const moving = state.mechanics?.movement?.[enemy.id]
  const speed = moving?.current_speed ?? enemy.speed
  const immobile = ['grappled', 'restrained'].some(c => conditions.has(c)) || moving?.blocked_reason
  const budget = speed == null ? null : immobile || economy?.movement === false ? 0
    : (current ? moving?.movement_remaining ?? economy?.movement_remaining : undefined)
      ?? (speed + (economy?.movement_bonus ?? 0) - (economy?.movement_spent ?? 0))
  const movementFeet = budget != null && Number.isFinite(budget) ? Math.max(0, budget) : null
  const profiles = [...(enemy.action_profiles ?? []), ...(enemy.attack_profile ? [enemy.attack_profile] : [])]
    .filter(p => Number.isFinite(p.range_feet) && p.range_feet > 0)
  const range = (kind: 'melee' | 'ranged') => {
    const known = kind === 'melee' ? enemy.melee_reach_ft : enemy.ranged_range_ft
    return known != null && Number.isFinite(known) && known > 0
      ? known : Math.max(0, ...profiles.filter(p => p.kind === kind).map(p => p.range_feet))
  }
  const reachFeet = range('melee') || null
  const rangedFeet = range('ranged')
  const ranged = rangedFeet ? 'Дальняя атака до ' + distance(rangedFeet) : 'Дальняя атака неизвестна'
  const strike = reachFeet == null ? 'удар ≈ ' + distance(CELL_FEET) : 'удар ' + distance(reachFeet)
  const note = movementFeet == null ? 'Удар с места · скорость неизвестна'
    : (current ? 'Осталось ' : 'Ходьба ') + distance(movementFeet) + ' · ' + strike
  const cells = threatCells(input, map, enemy, movementFeet ?? 0, reachFeet ?? CELL_FEET)
  return { enemyId: enemy.id, cells, note, ranged, movementFeet, reachFeet, approximate: true }
}

// Проверки одни и те же для героя, призванного существа и видимого противника.
export function buildRouteChecks(state: GameState, map: TacticalMap, fixedObstacles: ReadonlySet<string>, actor: Figure, levelJump = false) {
  const size = actorFootprintSize(actor)
  const conditions = new Set(state.mechanics?.conditions?.[actor.id]?.map(c => c.id))
  const terrain = terrainMultiplierAt(state, map, state.ruleset_id === 'dnd_5e_2014' && conditions.has('water-walk'))
  const multiplier = conditions.has('freedom-of-movement') ? () => 1 : terrain
  const crawling = conditions.has('prone')
  const takeoff = levelJump ? cellAt(map, actor.x, actor.y)?.elevation : undefined
  const floor = (x: number, y: number) => revealedAt(map, x, y) && passableAt(map, x, y)
    && (!levelJump || cellAt(map, x, y)?.elevation === takeoff)
    && !fixedObstacles.has(boardPositionKey(x, y))
  function fits(x: number, y: number) {
    const left = Math.floor(x - .2), top = Math.floor(y - .2)
    const right = Math.ceil(x + .2) + size - 1, bottom = Math.ceil(y + .2) + size - 1
    for (let i = left; i < right; i++) for (let j = top; j < bottom; j++) {
      if (!floor(i, j) || i > left && movementStepBlocked(map, i - 1, j, i, j)
        || j > top && movementStepBlocked(map, i, j - 1, i, j)) return false
    }
    return true
  }
  return { fits, multiplier, crawling, size, floor }
}

// Бросок проверяет прямой отрезок без обхода и бюджета перемещения.
// Смотрим только на видимые фигуры. Скрытые препятствия проверит сервер.
export function throwRouteClear(state: GameState, map: TacticalMap, fixed: ReadonlySet<string>,
  origin: Figure, point: CombatPoint, positions: Record<string, CombatPoint>, actors: readonly Figure[]) {
  const { fits, size } = buildRouteChecks(state, map, fixed, origin)
  const obstacles = actors.filter(actor => actor.id !== origin.id && !actor.defeated
    && revealedAt(map, actor.x, actor.y))
    .map(actor => ({ point: combatAnchor(actor, positions), size: actorFootprintSize(actor) }))
  return !!worldRoute(origin, positions[origin.id], point, undefined, fits, () => 1, false, size, obstacles)
}

// Локальный обход только на бюджет шага. Узлы — центры, первый отрезок
// начинается в реальной позиции. Каждый переход проверяется тем же worldRoute,
// что и маршрут героя. Контур остаётся оценкой для целей между центрами.
function threatCells(input: ThreatInput, map: TacticalMap, enemy: Enemy, budget: number, reach: number) {
  const {actors, combatPositions, fixedObstacles, state} = input
  const { fits, multiplier, crawling, size, floor } = buildRouteChecks(state, map, fixedObstacles, enemy)
  // Фигуры вне бюджета шага не пересекаются ни с одним отрезком.
  // Дополнительная клетка покрывает дробные смещения обоих якорей.
  const span = Math.ceil(budget / CELL_FEET) + 1
  const obstacles = actors.filter(a => {
    if (a.id === enemy.id || a.defeated) return false
    const width = actorFootprintSize(a)
    return a.x + width >= enemy.x - span && a.y + width >= enemy.y - span
      && a.x <= enemy.x + size + span && a.y <= enemy.y + size + span
  })
    .map(a => ({ point: combatAnchor(a, combatPositions), size: actorFootprintSize(a) }))
  const index = (x: number, y: number) => x + y * map.width
  const marked = new Map<number, Cell>()
  const origin = combatAnchor(enemy, combatPositions)
  const radius = Math.min(Math.ceil(reach / CELL_FEET), Math.max(map.width, map.height))
  const altitude = state.mechanics?.positions?.[enemy.id]?.altitude_ft ?? 0
  function mark(anchor: Cell) {
    const right = anchor.x + size - 1, bottom = anchor.y + size - 1
    for (let y = anchor.y - radius; y <= bottom + radius; y++) for (let x = anchor.x - radius; x <= right + radius; x++) {
      if (marked.has(index(x,y)) || !floor(x,y)) continue
      const from = { x: Math.max(anchor.x, Math.min(right, x)), y: Math.max(anchor.y, Math.min(bottom, y)) }
      const dx = x - from.x, dy = y - from.y
      if ((!dx && !dy) || Math.hypot(dx * CELL_FEET, dy * CELL_FEET, altitude) > reach + 1e-9) continue
      if (openStrike(map, from, dx, dy, floor)) marked.set(index(x,y), {x,y})
    }
  }

  const costs = new Map<number, number>([[index(enemy.x, enemy.y), 0]])
  const pending = [{x: enemy.x, y: enemy.y, cost: 0}]
  for (let i = 0; i < pending.length; i++) {
    const here = pending[i]
    if (here.cost !== costs.get(index(here.x, here.y))) continue
    mark(here)
    if (i ? here.cost + CELL_FEET > budget + 1e-9 : here.cost >= budget) continue
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const x = here.x + dx, y = here.y + dy
      const old = costs.get(index(x,y)) ?? Infinity
      if (old <= here.cost || !floor(x,y)) continue
      const route = worldRoute(here, i ? undefined : origin, combatCenter({x,y}),
        undefined, fits, multiplier, crawling, size, obstacles)
      if (!route) continue
      const cost = here.cost + route.costFeet
      if (cost > budget + 1e-9 || cost >= old - 1e-9) continue
      costs.set(index(x,y), cost)
      pending.push({x,y,cost})
    }
  }
  return [...marked.values()]
}

function openStrike(map: TacticalMap, from: Cell, dx: number, dy: number, floor: (x: number, y: number) => boolean) {
  const steps = Math.max(Math.abs(dx), Math.abs(dy))
  let previous = from
  for (let i = 1; i <= steps; i++) {
    const point = {x: from.x + Math.round(dx * i / steps), y: from.y + Math.round(dy * i / steps)}
    if (!floor(point.x, point.y) || sightEdgeBlocked(map, previous, point) || sightEdgeBlocked(map, point, previous)
      || movementStepBlocked(map, previous.x, previous.y, point.x, point.y)) return false
    previous = point
  }
  return true
}
