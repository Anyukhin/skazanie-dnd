import type { GameState, TacticalMap } from './types'
import { revealedAt } from './tactical-map-client'

export const councilSeats = [
  { id: 'council-west-north', x: 10, y: 7, seatX: 11.20, seatZ: 7.55, yaw: Math.PI / 2 },
  { id: 'council-west-south', x: 10, y: 9, seatX: 11.20, seatZ: 9.45, yaw: Math.PI / 2 },
  { id: 'council-east-north', x: 13, y: 7, seatX: 12.80, seatZ: 7.55, yaw: -Math.PI / 2 },
  { id: 'council-east-south', x: 13, y: 9, seatX: 12.80, seatZ: 9.45, yaw: -Math.PI / 2 },
] as const

export function councilTable(map: TacticalMap | null | undefined) {
  if (!map || map.locationId !== 'astohan-stormberg' || map.levelIndex !== 0
    || map.seed !== 'authored-tactical:astohan-stormberg:v1' || map.width !== 24 || map.height !== 18) return
  return map.props.find(p => p.id === 'war-table' && p.assetId === 'table_royal'
    && !p.state && !p.mount && p.blocksMove && (p.x === 12 || p.x === 12.5) && p.y === 8.5 && p.rotation === 90 && p.scale === 1
    && p.footprint.length === 10 && [11, 12].every(x => [6, 7, 8, 9, 10].every(y => p.footprint.some(c => c.x === x && c.y === y))))
}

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
