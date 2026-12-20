import type { CombatSpell } from './types'
import type { CombatPoint } from './world-combat-measures'

export const SCENE_UNIT_METERS = 1.524

export type CombatPreview = {
  throwArc?: boolean
  spellId?: string
  danger?: boolean
  point: CombatPoint
  path: CombatPoint[]
  shape?: 'cone' | 'line' | 'sphere' | 'cylinder' | 'cube' | 'square' | 'circle'
  radiusMeters?: number
  widthMeters?: number
  directed?: boolean
  valid: boolean
  label: string
  note?: string
  color?: string
}
// В 3D передаём только признак риска, без списка целей и их координат.
// При явном выборе существ попадание в область само по себе не наносит урон.
export function spellAimFlags(
  spell: Pick<CombatSpell, 'id' | 'kind' | 'damage' | 'selectTargetsInArea'>,
  allies: readonly {id:string}[],
  selected: ReadonlySet<string>,
) {
  const harmful = Boolean(spell.damage || ['attack','save','damage','area-save','area-damage','debuff'].includes(spell.kind))
  return { spellId: spell.id, danger: harmful && allies.some(actor => !spell.selectTargetsInArea || selected.has(actor.id)) }
}

export type FreeCombat = {
  positions?: Record<string, CombatPoint | undefined>
  onPointHover?: (point: CombatPoint | null, actorId?: string) => void
  onActorClick?: (id: string) => void
  onPointClick?: (point: CombatPoint) => void
  preview?: CombatPreview | null
  pointTarget?: boolean
  movingActorId?: string
}

// При коротком шаге собственная модель заслоняет точку назначения.
export function canPickFigure(mode: FreeCombat | undefined, id: string) {
  return !mode?.pointTarget && mode?.movingActorId !== id
}

export function toCombatPoint(x: number, z: number): CombatPoint {
  return { x: (x - .5) * SCENE_UNIT_METERS, z: (z - .5) * SCENE_UNIT_METERS }
}

export function onBoard(point: CombatPoint) {
  return { x: point.x / SCENE_UNIT_METERS + .5, y: point.z / SCENE_UNIT_METERS + .5 }
}

/** Не переносим положение из старого снимка на новую опору и не открываем скрытую часть фигуры. */
export function exactAnchor(point: CombatPoint | undefined, anchor: { x: number; y: number }) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) return
  const p = onBoard(point)
  if (Math.floor(p.x) === anchor.x && Math.floor(p.y) === anchor.y) return p
}

/** Параметр длины, а не число поворотов, определяет скорость модели. */
export function metricStep(path: CombatPoint[], progress: number) {
  const lengths = path.slice(1).map((p, i) => Math.hypot(p.x - path[i].x, p.z - path[i].z))
  const total = lengths.reduce((a, b) => a + b, 0)
  const distance = Math.min(1, Math.max(0, progress)) * total
  let remain = distance, index = 0
  while (index < lengths.length - 1 && remain >= lengths[index]) remain -= lengths[index++]
  const a = path[index], b = path[index + 1] ?? a
  const t = lengths[index] ? remain / lengths[index] : 0
  const center = onBoard({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })
  const travel = distance / SCENE_UNIT_METERS
  return { ...center, travel, heading: lengths[index] ? Math.atan2(b.x - a.x, b.z - a.z) : null,
    lift: Math.abs(Math.sin(travel * Math.PI)) * Math.min(1, (total - distance) * 4) }
}

/** Поверхность доски спроецирует этот слой на рельеф. Ширина линии не зависит от числа узлов. */
export function paintCombatPath(ctx: CanvasRenderingContext2D, size: number, preview: CombatPreview) {
  const end = onBoard(preview.point)
  const path = preview.path.map(onBoard)
  const color = preview.valid ? preview.color || '#ffdfa0' : '#ff8468'
  const radius = (preview.radiusMeters ?? 0) / SCENE_UNIT_METERS
  ctx.save()
  ctx.scale(size, size)
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (radius > 0) {
    ctx.beginPath()
    const origin = path[0]
    if (origin && (preview.shape === 'cone' || preview.shape === 'line' || preview.shape === 'cube')) {
      const angle = Math.atan2(end.y - origin.y, end.x - origin.x)
      const dx = Math.cos(angle), dy = Math.sin(angle)
      if (preview.shape === 'cone') {
        // Дальность ограничивает радиус, в том числе у краёв конуса.
        const arc = Math.atan(.5)
        ctx.moveTo(origin.x, origin.y)
        ctx.arc(origin.x, origin.y, radius, angle - arc, angle + arc)
      } else {
        const half = preview.shape === 'line' ? (preview.widthMeters ?? SCENE_UNIT_METERS) / SCENE_UNIT_METERS / 2 : radius / 2
        const across = preview.shape === 'line' && preview.directed === false
        const base = across ? end : origin
        const near = across ? -half : 0, far = across ? half : radius
        const side = across ? radius / 2 : half
        ctx.moveTo(base.x + dx * near - dy * side, base.y + dy * near + dx * side)
        ctx.lineTo(base.x + dx * far - dy * side, base.y + dy * far + dx * side)
        ctx.lineTo(base.x + dx * far + dy * side, base.y + dy * far - dx * side)
        ctx.lineTo(base.x + dx * near + dy * side, base.y + dy * near - dx * side)
      }
      ctx.closePath()
    } else if (preview.shape === 'square') {
      ctx.rect(end.x - radius / 2, end.y - radius / 2, radius, radius)
    } else ctx.arc(end.x, end.y, radius, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.globalAlpha = .18
    ctx.fill()
    ctx.globalAlpha = .95
    ctx.lineWidth = .075
    ctx.stroke()
  }
  ctx.beginPath()
  path.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
  ctx.strokeStyle = '#21140d'
  ctx.lineWidth = .135
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = .073
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(end.x, end.y, .19, 0, Math.PI * 2)
  ctx.fillStyle = '#261a12'
  ctx.fill()
  ctx.lineWidth = .055
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(end.x, end.y, .065, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()
}
