import type { CombatAlarm } from './types'
import { combatCell, meters, type CombatPoint } from './world-combat-measures'

type Cell = { x: number; y: number }
export type CombatGuides = {
  threat?: Cell[]
  alarm?: CombatPoint[]
  alarmStatus?: CombatAlarm['status']
  alarmPassive?: boolean
}

export function visibleGuides(
  input: CombatGuides | undefined,
  visible: (p: Cell) => boolean,
  aiming = false,
  floor: (p: Cell) => boolean = () => true,
): CombatGuides | undefined {
  if (!input) return
  const result: CombatGuides = {}
  const threat = !aiming && input.threat?.filter(p => visible(p) && floor(p))
  if (threat && threat.length) result.threat = threat.map(({ x, y }) => ({ x, y }))
  const bell = input.alarm?.[0]
  if (bell && Number.isFinite(bell.x) && Number.isFinite(bell.z) && visible(combatCell(bell))) {
    result.alarm = [{ x: bell.x, z: bell.z }]
    if (input.alarmStatus) result.alarmStatus = input.alarmStatus
    if (input.alarmPassive) result.alarmPassive = true
  }
  return Object.keys(result).length ? result : undefined
}

export function markGuides(canvas: HTMLCanvasElement, guides?: CombatGuides) {
  if (guides) canvas.dataset.combatGuides = Object.keys(guides).filter(k => k === 'alarm' || k === 'threat').join(' ')
  else delete canvas.dataset.combatGuides
}

// От середины одной внешней грани до середины следующей. Скругление
// направлено внутрь, чтобы не отмечать пространство за стеной и в тумане.
function paintThreat(ctx: CanvasRenderingContext2D, cells: Cell[]) {
  const zone = new Set(cells.map(p => p.x + ',' + p.y))
  ctx.save()
  ctx.beginPath()
  for (const { x, y } of cells) ctx.rect(x, y, 1, 1)
  ctx.clip()
  ctx.beginPath()
  for (const { x, y } of cells) {
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
      const side = !zone.has((x + dx) + ',' + y)
      const end = !zone.has(x + ',' + (y + dy))
      if (!side && !end) continue
      const cx = x + .5, cy = y + .5
      const u = cx + dx / 2, v = cy + dy / 2
      ctx.moveTo(side ? u : cx, side ? cy : v)
      if (side && end) ctx.quadraticCurveTo(u, v, cx, v)
      else ctx.lineTo(u, v)
    }
  }
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(205, 48, 34, .15)'
  ctx.lineWidth = .52
  ctx.stroke()
  ctx.strokeStyle = 'rgba(237, 75, 58, .28)'
  ctx.lineWidth = .28
  ctx.stroke()
  ctx.strokeStyle = 'rgba(255, 123, 96, .78)'
  ctx.lineWidth = .125
  ctx.stroke()
  ctx.restore()
}

// Доска и прогулка используют один рисунок поверх открытой части рельефа.
export function paintGuides(ctx: CanvasRenderingContext2D, size: number, guides: CombatGuides) {
  ctx.save()
  ctx.scale(size, size)
  if (guides.threat) paintThreat(ctx, guides.threat)
  const bell = guides.alarm?.[0]
  if (bell) {
    const status = guides.alarmStatus
    ctx.beginPath()
    ctx.arc(.5 + bell.x / meters(5), .5 + bell.z / meters(5), .39, 0, Math.PI * 2)
    ctx.strokeStyle = '#210f0dc9'
    ctx.lineWidth = .118
    ctx.stroke()
    ctx.strokeStyle = status === 'cut' || status === 'stopped' ? '#9ed3cc' : status === 'rung' ? '#ff7250' : '#ffae56'
    ctx.lineWidth = .058
    ctx.stroke()
  }
  ctx.restore()
}
