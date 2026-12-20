import { circularCellCovered } from '../server/circular-area-geometry.mjs'
import { maskSpellAreaCells } from './spell-targeting'
import { cellAt, edgeBetween } from './tactical-map-client'
import type { TacticalMap } from './types'

type Point = { x: number; y: number }
const sideOffsets: Record<string, [number, number]> = { north: [0,-1], east: [1,0], south: [0,1], west: [-1,0] }

/** Видимые границы редактора. Решение о размещении остаётся за сервером. */
export function terrainSpellPreview(map: TacticalMap, origin: Point, to: Point, id: string, option: string, occupied: Set<string>, bodies: Point[][] = []) {
  const result = new Set<string>()
  const key = (p: Point) => `${p.x},${p.y}`
  const open = (p: Point) => {
    const tile = cellAt(map, p.x, p.y)
    return tile?.revealed && tile.passable ? tile : null
  }
  if (id === 'move-earth') {
    for (const [dx,dy] of [[0,0],[1,0],[0,1],[1,1]]) {
      const p = { x: to.x + dx, y: to.y + dy }
      if (open(p)) result.add(key(p))
    }
    return result
  }
  if (id === 'passwall') {
    const [dx,dy] = sideOffsets[option] ?? [0,0]
    const next = { x: to.x + dx, y: to.y + dy }
    if (open(to) && open(next) && edgeBetween(map, to.x, to.y, next.x, next.y)?.kind === 'wall') {
      result.add(key(to))
      result.add(key(next))
    }
    return result
  }
  const dome = id === 'wall-of-force' && option === 'dome'
  if (dome || option === 'ring') {
    const radius = id === 'blade-barrier' ? 6 : 2
    const disk: Point[] = []
    for (let y = -radius; y < radius; y++) {
      for (let x = -radius; x < radius; x++) {
        if (!circularCellCovered({ x, y }, radius) || (!dome && circularCellCovered({ x, y }, radius - 1))) continue
        const p = { x: to.x + x, y: to.y + y }
        if (!open(p)) return new Set<string>()
        disk.push(p)
      }
    }
    if (!dome) {
      const reached = maskSpellAreaCells(map, disk, { origins: [to] })
      return reached.size === disk.length ? new Set(reached) : result
    }
    const inside = new Set(disk.map(key))
    const within = (p: Point) => inside.has(key(p))
    if (bodies.some(body => body.some(within) && !body.every(within))) return result
    for (const p of disk) {
      for (const [dx, dy] of Object.values(sideOffsets)) {
        const q = { x: p.x + dx, y: p.y + dy }
        if (within(q)) continue
        if (!open(q) || edgeBetween(map, p.x, p.y, q.x, q.y)) return new Set<string>()
        result.add(key(p))
      }
    }
    return result
  }
  const dx = Math.sign(to.x - origin.x), dy = Math.sign(to.y - origin.y)
  const stone = id === 'wall-of-stone'
  if ((!stone && id !== 'wall-of-force') || Math.abs(dx) + Math.abs(dy) !== 1) return result
  const point = (index: number) => ({ x: to.x - dy * index, y: to.y + dx * index })
  const valid = (index: number) => {
    const p = point(index)
    const next = { x: p.x - dx, y: p.y - dy }
    const tile = open(p)
    if (!tile || !open(next)) return false
    if (stone && (tile.material !== 'stone' || occupied.has(key(p)) || occupied.has(key(next)))) return false
    if (!stone && bodies.some(body => body.some(a => key(a) === key(p)) && body.some(a => key(a) === key(next)))) return false
    const previous = point(index - Math.sign(index))
    return !edgeBetween(map, p.x, p.y, next.x, next.y)
      && (!index || !edgeBetween(map, previous.x, previous.y, p.x, p.y)?.blocksSight)
  }
  if (!valid(0)) return result
  let first = 0, last = 0
  while (first > -10 && valid(first - 1)) first--
  while (last < 9 && valid(last + 1)) last++
  if ((last - first) % 2 === 0) { if (!last) first++; else last-- }
  const length = option.startsWith('panels-') ? Number(option.slice(7)) * 2 : last - first + 1
  if (length > last - first + 1) return result
  const start = Math.min(last + 1 - length, Math.max(first, -length / 2))
  for (let n = 0; n < length; n++) result.add(key(point(start + n)))
  return result
}
