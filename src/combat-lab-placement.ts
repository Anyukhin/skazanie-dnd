import { footprintCellsFor, footprintMetadataForSize } from '../server/actor-footprint.mjs'
import { decodeTacticalMap, movementStepBlocked } from './tactical-map-client'
import type { SerializedTacticalMap } from './types'

type Position = { x: number; y: number; monsterId?: string }
type MapData = {
  height: number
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
  const cells = (actor: Position) => footprintCellsFor({ ...actor, footprint: footprint(actor.monsterId) })
  const fits = (actor: Position, taken: readonly Position[]) => {
    const side = footprint(actor.monsterId)?.size ?? 1
    const area = cells(actor)
    if (!area.length || taken.some(other => cells(other).some(({ x, y }) => x >= actor.x && x < actor.x + side && y >= actor.y && y < actor.y + side))) return false
    return area.every(({ x, y }) => passable.has(`${x},${y}`) && (!field || (
      (x === actor.x + side - 1 || !movementStepBlocked(field, x, y, x + 1, y))
      && (y === actor.y + side - 1 || !movementStepBlocked(field, x, y, x, y + 1))
    )))
  }
  function free(side: 'party' | 'enemy', taken: readonly Position[], monsterId?: string) {
    if (!map) return null
    const cell = [...map.cells].sort((a, b) => (side === 'party' ? a.x - b.x : b.x - a.x)
      || Math.abs(a.y - map.height / 2) - Math.abs(b.y - map.height / 2))
      .find(({ x, y }) => fits({ x, y, monsterId }, taken))
    return cell ? { x: cell.x, y: cell.y } : null
  }
  return { fits, free, footprint }
}
