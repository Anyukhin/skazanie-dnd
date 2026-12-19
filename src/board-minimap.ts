import type { TacticalMap } from './types'
import { edgeNeighbor, MATERIALS, passableAt, revealedAt, SURFACES } from './tactical-map-client'

export const diameter = 200
export const zoomLevels = [.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 6, 8]

export function minimapView(map: TacticalMap, level: number, center: { x: number; y: number }) {
  // Оставляем место для обода и маркеров даже в угловых клетках.
  const scale = 150 * zoomLevels[level] / Math.max(1, Math.hypot(map.width, map.height))
  const offsetX = diameter / 2 - center.x * scale
  const offsetY = diameter / 2 - center.y * scale
  return {
    scale, offsetX, offsetY,
    pick(px: number, py: number) {
      if (Math.hypot(px - diameter / 2, py - diameter / 2) > 83) return
      const x = (px - offsetX) / scale, y = (py - offsetY) / scale
      if (revealedAt(map, Math.floor(x), Math.floor(y))) return { x: x - .5, y: y - .5 }
    },
  }
}

const pigments = {
  stone: '#ad9874', marble: '#cabb9d', wood: '#bf8f54', grass: '#788657',
  earth: '#9e794e', sand: '#cfad6f', metal: '#84908b', ice: '#90c8c0',
  water: '#315b58', wall: '#543c2b',
}

export function visibleTerrain(map: TacticalMap, x: number, y: number) {
  if (!revealedAt(map, x, y)) return
  const index = y * map.width + x
  if (SURFACES[map.layers.surface[index]] === 'water') return 'water'
  if (!passableAt(map, x, y)) return 'wall'
  return MATERIALS[map.layers.material[index]] ?? 'stone'
}

// Один контур на материал исключает тонкие швы между соседними клетками.
export function minimapTerrain(map: TacticalMap) {
  const regions = new Map<keyof typeof pigments, Path2D>()
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const kind = visibleTerrain(map, x, y)
      if (!kind) continue
      if (!regions.has(kind)) regions.set(kind, new Path2D())
      regions.get(kind)!.rect(x, y, 1, 1)
    }
  }
  const walls = new Path2D(), doors = new Path2D()
  for (const edge of Object.values(map.edges)) {
    const { x, y } = edge
    const next = edgeNeighbor(edge)
    if (!revealedAt(map, x, y) || !revealedAt(map, next.x, next.y)) continue
    if (!edge.blocksMove && edge.kind !== 'door') continue
    const path = edge.kind === 'door' ? doors : walls
    path.moveTo(next.x, next.y)
    path.lineTo(x + 1, y + 1)
  }
  return (ctx: CanvasRenderingContext2D, scale: number) => {
    for (const [kind, path] of regions) {
      ctx.fillStyle = pigments[kind]
      ctx.fill(path)
      if (kind !== 'wood' && kind !== 'water') continue
      ctx.save()
      ctx.clip(path)
      ctx.strokeStyle = kind === 'wood' ? '#52321899' : '#9dceb97a'
      ctx.lineWidth = .065
      ctx.beginPath()
      for (let y = .2; y < map.height; y += kind === 'wood' ? .34 : .83) {
        if (kind === 'wood') {
          ctx.moveTo(0, y)
          ctx.lineTo(map.width, y)
        } else {
          for (let x = (y * 7) % 2 - 1; x < map.width; x += 2.5) {
            ctx.moveTo(x, y)
            ctx.quadraticCurveTo(x + .55, y + .24, x + 1.1, y)
          }
        }
      }
      ctx.stroke()
      ctx.restore()
    }
    ctx.lineWidth = Math.max(.22, 1.4 / scale)
    ctx.strokeStyle = '#281d14'
    ctx.stroke(walls)
    ctx.strokeStyle = '#ffe197'
    ctx.stroke(doors)
  }
}
