import { astohanSpellLook, astohanSpellLookFrame } from './astohan-spell-design'
import type { BoardContext2D, BoardScene } from './board-render'
import type { BoardPoint } from './combat-animation'
import {
  pointCenter, projectileCurve, projectileEndpoints, projectileVolley,
  spellBurstCells, spellChannelTargetIds, spellEffectPalette, systemPrefersReducedMotion,
  targetOutcomeIsMiss, trajectoryVisible, visiblePoint, visibleSpellBeamSegments,
  type SpellEffectDetail, type SpellEffectFamily, type SpellEffectRenderInput,
} from './spell-effects'
import { revealedAt } from './tactical-map-client'

type SpellLook = ReturnType<typeof astohanSpellLook>
type StrokeSet = SpellLook['strokes']
type StampPlacement = {
  phase?: number
  direction?: number
  inCell?: boolean
  strength?: number
  residueAt?: BoardPoint | false
}

function visibleEnvelope(scene: BoardScene, center: BoardPoint, radius: number) {
  const size = scene.cellSize
  for (let y = Math.floor((center.y - radius) / size); y <= Math.floor((center.y + radius) / size); y += 1) {
    for (let x = Math.floor((center.x - radius) / size); x <= Math.floor((center.x + radius) / size); x += 1) {
      if (!revealedAt(scene.map, x, y)) return false
    }
  }
  return true
}

// Запас на поворот рисунка и толщину его скруглённой обводки.
const INK_RADIUS = 1.74

function drawStrokes(
  context: BoardContext2D,
  strokes: StrokeSet,
  center: BoardPoint,
  size: number,
  angle: number,
  opacity: number,
  primary: string,
  accent: string,
  detail: SpellEffectDetail,
) {
  if (!strokes.length || opacity <= .04) return
  const canvas: BoardContext2D & Partial<Pick<CanvasRenderingContext2D, 'lineJoin' | 'lineCap'>> = context
  canvas.save()
  canvas.translate(center.x, center.y)
  if (angle) canvas.rotate(angle)
  canvas.lineJoin = 'round'
  canvas.lineCap = 'round'
  const count = detail === 'minimal' ? Math.min(2, strokes.length) : strokes.length
  for (let index = 0; index < count; index += 1) {
    const stroke = strokes[index]
    if (!stroke.points.length) continue
    canvas.beginPath()
    for (const [pointIndex, [x, y]] of stroke.points.entries()) {
      if (pointIndex === 0) canvas.moveTo(x * size, y * size)
      else canvas.lineTo(x * size, y * size)
    }
    if (stroke.closed) canvas.closePath()
    const width = Math.min(size * .16, Math.max(1, size * (stroke.width ?? .055) * 1.5))
    if (detail === 'full') {
      canvas.globalAlpha = opacity * .88
      canvas.strokeStyle = '#251d1b'
      canvas.lineWidth = width + Math.min(1.6, size * .16)
      canvas.stroke()
    }
    canvas.globalAlpha = opacity
    canvas.strokeStyle = stroke.accent ? accent : primary
    canvas.lineWidth = width
    canvas.stroke()
  }
  canvas.restore()
}

/** Добавляет характерный рисунок к уже показанной траектории или площади. */
export function drawAstohanSpellLook2D(
  context: BoardContext2D,
  scene: BoardScene,
  input: SpellEffectRenderInput,
  detail: SpellEffectDetail,
  family: SpellEffectFamily,
  burstCells?: readonly BoardPoint[],
): void {
  const { cue, actors } = input
  const reduced = cue.motion === 'reduced' || (input.reducedMotion ?? systemPrefersReducedMotion())
  const progress = Math.max(0, Math.min(1, Number(input.progress) || 0))
  const channelType = cue.kind === 'channel' ? cue.channelType : undefined
  const look = astohanSpellLook(cue.spellId, family, channelType)
  const palette = spellEffectPalette(cue.spellId, { school: cue.school, visualFamily: family })
  const primary = look.primary ?? palette.primary
  const accent = look.accent ?? palette.secondary
  const size = scene.cellSize
  const limit = detail === 'full' ? 4 : detail === 'reduced' ? 2 : 1
  const actor = actors.find(({ id }) => id === cue.actorId)
  const target = (id: string | undefined) => actors.find((entry) => entry.id === id)
  const stamp = (center: BoardPoint, radius: number, placement: StampPlacement = {}) => {
    const { phase = progress, direction = 0, inCell = false, strength = 1, residueAt } = placement
    const frame = astohanSpellLookFrame(look, reduced ? .62 : phase, detail, reduced)
    // Поворот, подъём и ширина обводки остаются внутри одной клетки области.
    const extent = inCell ? Math.min(.235, radius * frame.scale) : radius * frame.scale
    const lift = (inCell ? .12 : .27) * frame.rise * size
    const inkCenter = { x: center.x, y: center.y - lift }
    const bounded = extent * size
    if (inCell || visibleEnvelope(scene, inkCenter, bounded * INK_RADIUS)) {
      drawStrokes(context, look.strokes, inkCenter, bounded, direction + frame.rotation,
        frame.opacity * strength, primary, accent, detail)
    } else if (visibleEnvelope(scene, center, Math.min(bounded, size * .24) * INK_RADIUS)) {
      drawStrokes(context, look.strokes, center, Math.min(bounded, size * .24), direction + frame.rotation,
        frame.opacity * strength, primary, accent, detail)
    }
    if (residueAt === false || detail === 'minimal' || !look.residue.length || frame.residueOpacity <= .04) return
    const residueSize = Math.min(.19, radius * .55) * size
    const residueCenter = residueAt ?? { x: center.x, y: center.y + size * .10 }
    if (inCell || visibleEnvelope(scene, residueCenter, residueSize * INK_RADIUS)) {
      drawStrokes(context, look.residue, residueCenter, residueSize, direction,
        frame.residueOpacity * strength, primary, accent, 'reduced')
    }
  }

  if (cue.kind === 'burst') {
    const flight = cue.spellId === 'fireball' && !reduced && detail !== 'minimal'
    if (flight && progress < .56) return
    const phase = flight ? (progress - .56) / .44 : progress
    const cells = burstCells ?? spellBurstCells(scene.map, cue, actors)
    if (!cells.length) return
    const proposed = cue.center ?? cue.origin ?? target(cue.targetIds[0])
    const reference = visiblePoint(scene, proposed) ? proposed : cells[Math.floor(cells.length / 2)]
    let center: BoardPoint | undefined
    let distance = Infinity
    for (const cell of cells) {
      if (!visiblePoint(scene, cell)) continue
      const next = Math.hypot(cell.x - reference.x, cell.y - reference.y)
      if (next >= distance) continue
      center = cell
      distance = next
    }
    if (!center) return
    stamp(pointCenter(center, size), .32, { phase, inCell: true })
    for (let index = 0; index < Math.min(limit - 1, cells.length - 1); index += 1) {
      const cell = cells[Math.floor((index + .5) * cells.length / (limit - 1))]
      if (cell === center || !visiblePoint(scene, cell)) continue
      stamp(pointCenter(cell, size), .22, { phase, inCell: true, strength: .67 })
    }
    return
  }

  if (cue.kind === 'projectile') {
    const { from, fromActor, targets } = projectileEndpoints(cue, actors)
    if (!visiblePoint(scene, from)) return
    const endpoints = targets.filter(({ to, toActor, targetId }) => (!targetId || visiblePoint(scene, toActor))
      && visiblePoint(scene, to)
      && trajectoryVisible(scene, from, to, fromActor, toActor, cue.targetGridOrigin))
    if (!endpoints.length) return
    const start = pointCenter(from, size, scene, fromActor)
    const volley = projectileVolley(cue.projectileCount, endpoints.length, detail === 'full' ? 5 : 2)
    for (const [index, { target: targetIndex, lane, lanes }] of volley.slice(0, limit).entries()) {
      const endpoint = endpoints[targetIndex]
      if (!endpoint) continue
      const { to, toActor, targetId } = endpoint
      const flight = reduced || detail === 'minimal' ? .55 : Math.max(0, progress - index * .035)
      const end = pointCenter(to, size, scene, toActor, cue.targetGridOrigin)
      const curve = projectileCurve(start, end, size, lane, lanes)
      const head = curve(flight)
      if (targetOutcomeIsMiss(cue, targetId) && Math.hypot(head.x - end.x, head.y - end.y) < size * .6) continue
      const tail = curve(Math.max(0, flight - .05))
      const angle = Math.atan2(head.y - tail.y, head.x - tail.x)
      // След остаётся на пройденном участке, вдали от самой цели.
      stamp(head, .27, { direction: angle, residueAt: curve(Math.max(0, flight - .14)) })
    }
    return
  }

  if (cue.kind === 'beam') {
    const segments = visibleSpellBeamSegments(scene, cue, actors)
    const travel = reduced ? .55 : progress
    const index = Math.min(segments.length - 1, Math.floor(travel * segments.length))
    const segment = segments[index]
    if (!segment) return
    const start = pointCenter(segment.from.point, size, scene, segment.from.actor)
    const end = pointCenter(segment.to.point, size, scene, segment.to.actor)
    // Акцент находится на уже пройденной части луча: это форма луча, не вспышка попадания.
    const local = Math.min(1, travel * segments.length - index) * .68
    const along = (fraction: number) => ({
      x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction,
    })
    const direction = Math.atan2(end.y - start.y, end.x - start.x)
    stamp(along(local), .31, { direction, residueAt: along(Math.max(0, local - .16)) })
    return
  }

  if (cue.kind === 'aura') {
    const carrier = cue.center ?? actor
    if (cue.auraType !== 'spell' || !visiblePoint(scene, carrier)) return
    stamp(pointCenter(carrier, size, scene, cue.center ? null : actor), .32, {
      strength: cue.active ? 1 : 1 - (reduced ? .68 : progress),
    })
    return
  }

  if (cue.channelType === 'teleport') {
    const targetId = cue.targetId ?? cue.targetIds?.[0]
    const recipient = targetId ? target(targetId) : actor
    if (targetId && (targetOutcomeIsMiss(cue, targetId)
      || ((!cue.position || targetId !== cue.actorId) && !visiblePoint(scene, recipient)))) return
    const position = cue.position ?? recipient
    if (!visiblePoint(scene, position) || (cue.from && !visiblePoint(scene, cue.from))) return
    if (cue.from && !reduced && progress < .4) {
      stamp(pointCenter(cue.from, size, scene, actor), .46, {
        phase: progress / .4, strength: 1 - progress / .4, residueAt: false,
      })
    } else if (!cue.from || reduced || progress >= .6) {
      const phase = cue.from && !reduced ? (progress - .6) / .4 : progress
      stamp(pointCenter(position, size, scene, cue.position ? null : recipient), .46, { phase })
    }
    return
  }

  const targetIds = cue.targetIds?.length ? [...new Set(cue.targetIds)] : spellChannelTargetIds(cue)
  if (cue.position && cue.spellId !== 'longstrider' && (targetIds.length === 1 || cue.channelType === 'summon')) {
    const targetId = cue.targetId ?? cue.targetIds?.[0]
    if (visiblePoint(scene, cue.position) && !targetOutcomeIsMiss(cue, targetId)
      && (!targetId || cue.channelType === 'summon' || visiblePoint(scene, target(targetId)))) {
      stamp(pointCenter(cue.position, size), .46)
    }
    return
  }
  let count = 0
  for (const id of targetIds) {
    const recipient = target(id)
    if (!visiblePoint(scene, recipient) || targetOutcomeIsMiss(cue, id)) continue
    stamp(pointCenter(recipient, size, scene, recipient), .46)
    if (++count >= limit) break
  }
}
