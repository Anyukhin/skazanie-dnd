import { merchantForSceneNpc } from './player-experience'
import { cellAt, movementStepBlocked, sceneTacticalMap, sightEdgeBlocked } from './tactical-map-client'
import { actorFootprintCells, actorFootprintSize, boardPositionKey, type MovementPath } from './tactical-ui'
import type { GameState, Player, SceneNpcProjection, TacticalMap } from './types'

type Point = { x: number; y: number }

/** Для разговора и торговли нужна соседняя клетка. На диагонали не тянемся сквозь угол стены. */
export function withinTradeReach(map: TacticalMap | null, hero: Player, npc: SceneNpcProjection, position: Point = hero) {
  if (!map) return false
  const open = (point: Point) => {
    const cell = cellAt(map, point.x, point.y)
    return cell?.revealed && cell.passable
  }
  const freeEdge = (a: Point, b: Point) => !sightEdgeBlocked(map, a, b) && !movementStepBlocked(map, a.x, a.y, b.x, b.y)
  return actorFootprintCells(hero, position).some((from) => actorFootprintCells(npc).some((to) => {
    const dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y)
    if (Math.max(dx, dy) !== 1 || !open(from) || !open(to)) return false
    if (!dx || !dy) return freeEdge(from, to)
    return [{ x: from.x, y: to.y }, { x: to.x, y: from.y }].every((corner) =>
      open(corner) && freeEdge(from, corner) && freeEdge(corner, to))
  }))
}

/** Для E берём ближайшего из видимых собеседников. При равной дальности сохраняем порядок сцены. */
export function nearbyInterlocutor(map: TacticalMap | null, hero: Player, visible: readonly SceneNpcProjection[], social?: GameState['social']) {
  let nearest: SceneNpcProjection | null = null
  let distance = Infinity
  for (const npc of visible) {
    if (!npc.alive || !withinTradeReach(map, hero, npc) || social?.npcs?.some((entry) => entry.id === npc.id && entry.available === false)) continue
    const squared = (npc.x - hero.x) ** 2 + (npc.y - hero.y) ** 2
    if (squared < distance) {
      nearest = npc
      distance = squared
    }
  }
  return nearest
}

/** Видимые реплики отряда остаются в истории. Текущий ответ адресован именно этому герою. */
export function npcConversationHistory(social: GameState['social'], npcId: string | undefined, speakingHeroId?: string) {
  const history = npcId ? (social?.conversations ?? []).filter((entry) => entry.npc_id === npcId).reverse() : []
  const lastReply = speakingHeroId ? history.find((entry) => entry.hero_id === speakingHeroId) : undefined
  const previousConversations = history.filter((entry) => entry !== lastReply)
  return { lastReply, previousConversations }
}

/** История общая. При раннем ответе SSE не показываем результат до показа кости. */
export function npcTranscript(history: ReturnType<typeof npcConversationHistory>['previousConversations'],
  heroId: string, pending?: { after?: string }) {
  const transcript = history.slice().reverse()
  const visibleTranscript = pending
    ? transcript.slice(0, transcript.findIndex(entry => entry.id === pending.after) + 1)
    : transcript
  const lastLine = visibleTranscript.filter(entry => entry.hero_id === heroId).at(-1)
  return { transcript, visibleTranscript, lastLine }
}

/** Берём только доступные цели из обычного предпросмотра хода. Маршрут проверит сервер. */
export function merchantApproach(map: TacticalMap | null, hero: Player, npc: SceneNpcProjection,
  paths: ReadonlyMap<string, MovementPath>, reachable: ReadonlySet<string>) {
  let best: (Point & { costFeet: number }) | null = null
  // На большой карте рассматриваем только окрестность собеседника.
  const from = actorFootprintSize(hero), to = actorFootprintSize(npc)
  for (let y = npc.y - from; y <= npc.y + to; y++) {
    for (let x = npc.x - from; x <= npc.x + to; x++) {
      const key = boardPositionKey(x, y)
      const route = paths.get(key)
      if (!route || !reachable.has(key) || (best && best.costFeet <= route.costFeet)) continue
      if (withinTradeReach(map, hero, npc, { x, y })) best = { x, y, costFeet: route.costFeet }
    }
  }
  return best
}

/** Даже шаг между двумя соседними клетками завершает прежний разговор и сделку. */
export function merchantVisitKey(state: GameState, hero: Player, npc: SceneNpcProjection, position: Point = hero) {
  return JSON.stringify([state.sessionCode, npc.location_id, state.scene.location, state.scene.level?.index ?? state.scene.map?.levelIndex,
    hero.id, position.x, position.y, npc.id, npc.x, npc.y])
}

export function merchantVisit(state: GameState, hero: Player, npcId: string) {
  if (hero.characterSetupRequired || hero.hp <= 0 || state.pendingCheck || state.pendingAction) return null
  const merchant = merchantForSceneNpc(state, npcId)
  const npc = merchant && state.scene_npcs?.find((candidate) => candidate.id === npcId)
  if (!npc || !withinTradeReach(sceneTacticalMap(state.scene), hero, npc)) return null
  return { merchant, context: merchantVisitKey(state, hero, npc) }
}
