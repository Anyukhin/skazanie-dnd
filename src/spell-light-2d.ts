import type { BoardContext2D, BoardScene } from './board-render'
import type { BoardPoint } from './combat-animation'
import type { SpellEffectDetail } from './spell-effects'
import { revealedAt } from './tactical-map-client'

export type LightBrush = { context: BoardContext2D; cell: number; detail: SpellEffectDetail }
export type LightPath = (u: number) => BoardPoint

const TAU = Math.PI * 2
export const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
export function smoothstep(from: number, to: number, value: number) {
  const u = clamp01((value - from) / (to - from))
  return u * u * (3 - 2 * u)
}
export function noise(seed: number) {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return value - Math.floor(value)
}

/** Не выпускаем широкие шлейфы и ореолы за границу раскрытой части карты. */
export function clipLight(brush: LightBrush & { scene: BoardScene }, first: BoardPoint, last: BoardPoint, margin: number) {
  const { context, cell, scene: { map } } = brush
  const x0 = Math.max(0, Math.floor(Math.min(first.x, last.x) / cell - margin))
  const y0 = Math.max(0, Math.floor(Math.min(first.y, last.y) / cell - margin))
  const x1 = Math.min(map.width, Math.ceil(Math.max(first.x, last.x) / cell + margin))
  const y1 = Math.min(map.height, Math.ceil(Math.max(first.y, last.y) / cell + margin))
  context.beginPath()
  for (let y = y0; y < y1; y++) {
    let start = x0
    for (let x = x0; x <= x1; x++) {
      if (x < x1 && revealedAt(map, x, y)) continue
      if (x > start) {
        context.moveTo(start * cell, y * cell)
        context.lineTo(x * cell, y * cell)
        context.lineTo(x * cell, (y + 1) * cell)
        context.lineTo(start * cell, (y + 1) * cell)
        context.closePath()
      }
      start = x + 1
    }
  }
  context.clip()
}

/** Все палитры эффектов задают цвет шестью цифрами RGB. */
export function glowSpot(context: BoardContext2D, at: BoardPoint, radius: number, color: string, alpha: number) {
  if (alpha < .02 || radius < .5) return
  if (context.createRadialGradient) {
    const gradient = context.createRadialGradient(at.x, at.y, 0, at.x, at.y, radius)
    gradient.addColorStop(0, color)
    gradient.addColorStop(.35, color + '73')
    gradient.addColorStop(1, color + '00')
    context.fillStyle = gradient
    context.globalAlpha = clamp01(alpha)
    context.beginPath()
    context.arc(at.x, at.y, radius, 0, TAU)
    context.fill()
    return
  }
  context.fillStyle = color
  for (const [scale, weight] of [[1, .14], [.6, .28], [.3, .6]] as const) {
    context.globalAlpha = clamp01(alpha * weight)
    context.beginPath()
    context.arc(at.x, at.y, radius * scale, 0, TAU)
    context.fill()
  }
}

export function paintPath(context: BoardContext2D, color: string | CanvasGradient, alpha: number, width = 0) {
  if (alpha <= .005) return
  context.globalAlpha = clamp01(alpha)
  if (width > 0) {
    context.lineWidth = Math.max(.55, width)
    context.strokeStyle = color
    context.stroke()
  } else {
    context.fillStyle = color
    context.fill()
  }
}

/** Полоса переменной толщины по нормали к кривой. Концы могут сходить на нет. */
export function ribbon(brush: LightBrush, at: LightPath, width: (u: number) => number, color: string | CanvasGradient, alpha: number) {
  if (alpha < .01) return
  const { context, detail } = brush
  const count = detail === 'full' ? 24 : detail === 'reduced' ? 15 : 9
  const points = Array.from({ length: count + 1 }, (_, i) => at(i / count))
  context.beginPath()
  for (const sign of [1, -1]) {
    for (let j = 0; j <= count; j++) {
      const i = sign > 0 ? j : count - j
      const a = points[Math.max(0, i - 1)], b = points[Math.min(count, i + 1)]
      const dx = b.x - a.x, dy = b.y - a.y
      const offset = sign * width(i / count) / Math.max(.001, Math.hypot(dx, dy))
      const x = points[i].x - dy * offset, y = points[i].y + dx * offset
      if (sign === 1 && !j) context.moveTo(x, y)
      else context.lineTo(x, y)
    }
  }
  context.closePath()
  paintPath(context, color, alpha)
}

/** Блики можно группировать в один путь. */
export function glint(context: BoardContext2D, at: BoardPoint, length: number, angle: number, ratio = .62) {
  for (let i = 0; i < 8; i++) {
    const r = length * (i % 2 ? .14 : i % 4 ? ratio : 1)
    const x = at.x + Math.cos(angle + i * TAU / 8) * r
    const y = at.y + Math.sin(angle + i * TAU / 8) * r
    if (i) context.lineTo(x, y)
    else context.moveTo(x, y)
  }
  context.closePath()
}
