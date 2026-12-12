import type { GameState, TacticalMap } from './types'
import { revealedAt } from './tactical-map-client'

export const kingId = 'astohan-ares'
const court = new Set([kingId, 'astohan-mira', 'astohan-ivara', 'astohan-oren'])
type Participant = { id: string; x: number; y: number; kind: string; defeated?: boolean }

/** Взгляды сходятся на карте и на слушателях с её противоположной стороны. */
export function councilFacing(map: TacticalMap | null | undefined, actor: Participant, audience: boolean) {
  if (map?.locationId !== 'astohan-stormberg' || actor.defeated) return
  const listener = audience && actor.kind === 'hero'
  if (!listener && !court.has(actor.id)) return
  const table = map.props.find(prop => prop.id === 'war-table' && !['toppled', 'burned', 'broken', 'destroyed'].includes(prop.state))
  if (!table || !revealedAt(map, Math.floor(table.x), Math.floor(table.y))) return
  const dx = table.x - (actor.x + .5), dz = table.y - (actor.y + .5)
  if (Math.hypot(dx, dz) > 5) return
  if (listener) return Math.atan2(dx + 1, dz - 3)
  if (actor.id === kingId) return Math.atan2(dx - 2, dz)
  return Math.atan2(dx - .8, dz - .52)
}

/** Решение о поручении остаётся в диалоге сервера. Вступление доступно
 * только в непотревоженном зале, пока герой ещё может принять поручение. */
export function canShowAudience(state: GameState, map: TacticalMap | null | undefined, heroId: string, combat: boolean) {
  if (map?.locationId !== 'astohan-stormberg' || state.scene.turn !== 1 || combat) return false
  const hero = state.players.find(player => player.id === heroId)
  const king = state.scene_npcs?.find(npc => npc.id === kingId)
  return Boolean(hero && hero.hp > 0 && !hero.characterSetupRequired && !hero.characterSetupStage
    && king?.alive && (king.stance === 'neutral' || king.stance === 'friendly')
    && revealedAt(map, king.x, king.y) && revealedAt(map, hero.x, hero.y)
    && map.props.some(prop => prop.id === 'war-table' && !['toppled', 'burned', 'broken', 'destroyed'].includes(prop.state))
    && state.worldMemory?.quests?.some(quest => quest.id === 'quest:astohan-crown-report' && quest.status === 'offered')
    && state.scene_dialogues?.[kingId]?.options.some(option => option.id === 'task' && !option.asked))
}
