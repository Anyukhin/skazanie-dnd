import { cellIndex, edgeNeighbor } from './tactical-map-client'
import type { TacticalMap } from './types'

/**
 * На арене сам предмет уже изображает препятствие. Рисуем под ним пол
 * вместо процедурной скалы и убираем дублирующие ограждения. Расстановка,
 * проверка шага, прицел и мини-карта продолжают читать исходную карту.
 */
export function arenaScenery(map: TacticalMap): TacticalMap {
  if (map.generator?.id !== 'combat-lab-library' || !map.props.length) return map
  const occupied = new Set<number>()
  const passable = map.layers.passable.slice()
  for (const prop of map.props) {
    if (!prop.blocksMove) continue
    const index = cellIndex(map, Math.floor(prop.x), Math.floor(prop.y))
    if (index < 0) continue
    occupied.add(index)
    passable[index >> 3] |= 1 << (index & 7)
  }
  if (!occupied.size) return map
  const edges = Object.fromEntries(Object.entries(map.edges).filter(([, edge]) => {
    if (edge.kind !== 'wall' && edge.kind !== 'rail') return true
    const other = edgeNeighbor(edge)
    return !occupied.has(cellIndex(map, edge.x, edge.y)) && !occupied.has(cellIndex(map, other.x, other.y))
  }))
  const props = map.props.map(prop => {
    if (!prop.blocksMove) return prop
    const scale = prop.assetId.startsWith('tree_') ? 1.85 : prop.assetId === 'crate_stack' || prop.assetId === 'barrel_stack' ? 1.42 : 1.07
    return { ...prop, scale: (prop.scale || 1) * scale, footprint: [{ x: Math.floor(prop.x), y: Math.floor(prop.y) }] }
  })
  return { ...map, props, edges, layers: { ...map.layers, passable } }
}
