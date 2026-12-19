import { footprintMetadataForSize } from '../server/actor-footprint.mjs'
import { decodeTacticalMap, movementStepBlocked } from './tactical-map-client'
import type { SerializedTacticalMap } from './types'

import { combatCell, combatCenter, meters, type CombatPoint } from './world-combat-measures'

type Position = { x: number; y: number; combat_point?: CombatPoint; monsterId?: string }
type MapData = {
  height: number
  spawnPoints?: Array<Position & { role: string }>
  cells: Array<Position & { passable?: boolean; type: string }>
  map?: SerializedTacticalMap
}

/** Учитываем всю площадь до отправки заявки на стенд. Сервер повторно
 * проверяет её по своему каталогу, в запрос уходят только id и координаты. */
export function arenaPlacement(map: MapData | undefined, monsters: readonly { id: string; size?: string; statBlock?: { size?: string } | null }[] = []) {
  const field = map?.map ? decodeTacticalMap(map.map) : null
  const sizes = new Map(monsters.map(monster => [monster.id, footprintMetadataForSize(monster.size ?? monster.statBlock?.size)]))
  const passable = new Set(map?.cells.filter(cell => cell.passable ?? !['wall', 'water', 'void'].includes(cell.type)).map(cell => `${cell.x},${cell.y}`))
  const footprint = (id?: string) => id ? sizes.get(id) : undefined
  const bounds = (actor: Position) => {
    const point = actor.combat_point ?? combatCenter(actor)
    const side = footprint(actor.monsterId)?.size ?? 1
    const x = point.x / meters(5) + .5, y = point.z / meters(5) + .5
    return { x, y, side, left: x - .2, top: y - .2, right: x + (side - 1) + .2, bottom: y + (side - 1) + .2 }
  }
  const fits = (actor: Position, taken: readonly Position[]) => {
    const point = actor.combat_point ?? combatCenter(actor)
    if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return false
    const anchor = combatCell(point)
    if (actor.x !== anchor.x || actor.y !== anchor.y || !passable.has(actor.x + ',' + actor.y)) return false
    const area = bounds(actor)
    if (taken.some(other => {
      const occupied = bounds(other)
      return area.x > occupied.x - (area.side - 1) - .4 && area.x < occupied.x + (occupied.side - 1) + .4
        && area.y > occupied.y - (area.side - 1) - .4 && area.y < occupied.y + (occupied.side - 1) + .4
    })) return false
    const left = Math.floor(area.left), top = Math.floor(area.top)
    for (let x = left; x < Math.ceil(area.right); x++) for (let y = top; y < Math.ceil(area.bottom); y++) {
      if (!passable.has(x + ',' + y) || field && (
        x > left && movementStepBlocked(field, x - 1, y, x, y)
        || y > top && movementStepBlocked(field, x, y - 1, x, y)
      )) return false
    }
    return true
  }
  function free(side: 'party' | 'enemy', taken: readonly Position[], monsterId?: string) {
    if (!map) return null
    const spawn = (map.spawnPoints ?? field?.spawnPoints)?.find(point =>
      point.role === side && fits({ x: point.x, y: point.y, monsterId }, taken))
    if (spawn) return { x: spawn.x, y: spawn.y }
    const cell = [...map.cells].sort((a, b) => (side === 'party' ? a.x - b.x : b.x - a.x)
      || Math.abs(a.y - map.height / 2) - Math.abs(b.y - map.height / 2))
      .find(({ x, y }) => fits({ x, y, monsterId }, taken))
    return cell ? { x: cell.x, y: cell.y } : null
  }
  return { fits, free, footprint }
}
