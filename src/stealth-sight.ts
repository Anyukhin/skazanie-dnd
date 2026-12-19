import { cellAt, revealedAt, sightEdgeBlocked } from './tactical-map-client'
import type { TacticalMap } from './types'

type Cell = { x: number; y: number }
export type SightTile = Cell & { close: boolean; dim: boolean; border: number }
const blind = new Set(['blinded', 'cannot-see', 'hidden', 'invisible', 'dead', 'unconscious', 'stunned', 'paralyzed', 'petrified', 'incapacitated'])
export function guardYaw(map: TacticalMap, eye: Cell) {
  return Math.atan2((map.width - 1) / 2 - eye.x, (map.height - 1) / 2 - eye.y)
}

// Как line_cells и sight_edge_blocked в Rust. Не заглядываем даже за одну
// неоткрытую клетку. Свет заклинаний и особые чувства решает сервер.
function clear(map: TacticalMap, eye: Cell, end: Cell) {
  let { x, y } = eye
  const dx = Math.abs(end.x - x), dy = -Math.abs(end.y - y)
  let error = dx + dy
  while (x !== end.x || y !== end.y) {
    const before = { x, y }, twice = 2 * error
    if (twice >= dy) { error += dy; x += Math.sign(end.x - x) }
    if (twice <= dx) { error += dx; y += Math.sign(end.y - y) }
    const cell = cellAt(map, x, y)
    if (!cell?.revealed || (!cell.passable && cell.surface !== 'water') || sightEdgeBlocked(map, before, cell)) return false
  }
  return true
}

export function sightTiles(map: TacticalMap, eye: Cell, conditions?: readonly { id: string }[]): SightTile[] {
  if (!Number.isInteger(eye.x) || !Number.isInteger(eye.y) || !revealedAt(map, eye.x, eye.y)
    || conditions?.some(c => blind.has(c.id))) return []
  const fx = (map.width - 1) / 2 - eye.x, fy = (map.height - 1) / 2 - eye.y || (fx ? 0 : 1)
  const tiles = new Map<number, SightTile>()
  for (let dx = -8; dx <= 8; dx++) for (let dy = -8; dy <= 8; dy++) {
    const distance = Math.hypot(dx, dy)
    if (!distance || distance > 8 || dx * fx + dy * fy < Math.abs(dx * fy - dy * fx)) continue
    const x = eye.x + dx, y = eye.y + dy
    if (!clear(map, eye, { x, y })) continue
    const zone = cellAt(map, x, y)?.zone
    const light = zone && map.zones.find(z => z.id === zone)?.lightLevel
    tiles.set(dx * 32 + dy, { x, y, close: distance <= 1.5, dim: light === 'dark' || light === 'dim', border: 0 })
  }
  for (const [key, tile] of tiles) {
    for (const [i, offset] of [-1, 32, 1, -32].entries()) if (!tiles.has(key + offset)) tile.border |= 1 << i
  }
  return [...tiles.values()]
}

export function paintSight(ctx: CanvasRenderingContext2D, size: number, tiles: SightTile[]) {
  ctx.save()
  ctx.scale(size, size)
  ctx.lineWidth = .042
  for (const { x, y, border, dim, close } of tiles) {
    ctx.fillStyle = close ? '#dc462a80' : dim ? '#e5b26324' : '#dc692c45'
    ctx.fillRect(x, y, 1, 1)
    ctx.strokeStyle = dim ? '#f1ca8180' : '#f19657ce'
    ctx.beginPath()
    for (const [i, [a,b,c,d]] of [[0,0,1,0],[1,0,1,1],[1,1,0,1],[0,1,0,0]].entries()) {
      if (border & (1 << i)) { ctx.moveTo(x + a, y + b); ctx.lineTo(x + c, y + d) }
    }
    ctx.stroke()
  }
  ctx.restore()
}
