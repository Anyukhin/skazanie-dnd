import { astohanSpellLook, astohanSpellLookFrame, type SpellLook, type SpellLookStroke } from './astohan-spell-design'
import type { BoardContext2D, BoardScene } from './board-render'
import type { BoardPoint, SpellAnimationCue } from './combat-animation'
import { spellProjectileTiming } from './astohan-combat-motion'
import { drawMissile } from './spell-flights-2d'
import { drawMistyStep2D } from './spell-mist-2d'
import { glint, glowSpot, noise, paintPath, smoothstep } from './spell-light-2d'
import {
  pointCenter, projectileEndpoints, projectileVolley, spellBurstCells, spellEffectPalette,
  systemPrefersReducedMotion, targetOutcomeIsConfirmed, targetOutcomeIsMiss, trajectoryVisible,
  visiblePoint, visibleSpellBeamSegments,
  type SpellEffectActor, type SpellEffectDetail, type SpellEffectFamily, type SpellEffectRenderInput,
} from './spell-effects'
import { revealedAt } from './tactical-map-client'
import { areaCellsForActor } from './tactical-ui'

const TAU = Math.PI * 2
const INK = '#241927'
const unit = (value: number) => Math.max(0, Math.min(1, value))
const positive = (value: number) => Math.max(0, value)
const mix = (from: BoardPoint, to: BoardPoint, t: number): BoardPoint => ({
  x: from.x + (to.x - from.x) * t,
  y: from.y + (to.y - from.y) * t,
})

type SpellPaint = {
  context: BoardContext2D
  scene: BoardScene
  look: SpellLook
  primary: string
  accent: string
  cell: number
  phase: number
  detail: SpellEffectDetail
  still: boolean
}

function path(context: BoardContext2D, points: readonly BoardPoint[], closed = false) {
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  for (let index = 1; index < points.length; index += 1) context.lineTo(points[index].x, points[index].y)
  if (closed) context.closePath()
}

function outline(context: BoardContext2D, color: string, width: number, alpha: number) {
  context.globalAlpha = alpha
  context.lineWidth = Math.max(1, width)
  context.strokeStyle = color
  context.stroke()
}

function fill(context: BoardContext2D, color: string, alpha: number) {
  context.globalAlpha = alpha
  context.fillStyle = color
  context.fill()
}

function arc(
  paint: SpellPaint, center: BoardPoint, radius: number, from: number, to: number,
  width: number, color = paint.accent, alpha = .86,
) {
  const { context } = paint
  context.beginPath()
  context.arc(center.x, center.y, Math.max(1, radius), from, to)
  outline(context, INK, width + paint.cell * .045, alpha * .72)
  outline(context, color, width, alpha)
}

function silhouette(
  paint: SpellPaint, strokes: readonly SpellLookStroke[], center: BoardPoint, radius: number,
  options: { angle?: number; alpha?: number; squish?: number } = {},
) {
  const { context, detail, cell, primary, accent } = paint
  const { angle = 0, alpha = .92, squish = 1 } = options
  if (alpha < .045) return
  const limit = detail === 'minimal' ? 2 : detail === 'reduced' ? 4 : strokes.length
  context.save()
  context.translate(center.x, center.y)
  if (angle) context.rotate(angle)
  for (let index = 0; index < Math.min(limit, strokes.length); index += 1) {
    const stroke = strokes[index]
    if (!stroke.points.length) continue
    context.beginPath()
    for (const [point, [x, y]] of stroke.points.entries()) {
      if (point === 0) context.moveTo(x * radius * squish, y * radius)
      else context.lineTo(x * radius * squish, y * radius)
    }
    if (stroke.closed) context.closePath()
    const color = stroke.accent ? accent : primary
    if (stroke.fill) fill(context, color, alpha * (stroke.accent ? .86 : .52))
    const width = radius * (stroke.width ?? .095)
    outline(context, INK, width + Math.min(cell * .11, radius * .16), alpha * .77)
    outline(context, color, width, alpha)
  }
  context.restore()
}

/** Любая широкая форма обрезается видимыми клетками, включая её обводку. */
function withRevealedCells(paint: SpellPaint, bounds: readonly BoardPoint[], padding: number, draw: () => void) {
  const { context, scene, cell } = paint
  const rawLeft = Math.floor((Math.min(...bounds.map(({ x }) => x)) - padding) / cell)
  const rawTop = Math.floor((Math.min(...bounds.map(({ y }) => y)) - padding) / cell)
  const rawRight = Math.floor((Math.max(...bounds.map(({ x }) => x)) + padding) / cell)
  const rawBottom = Math.floor((Math.max(...bounds.map(({ y }) => y)) + padding) / cell)
  const left = Math.max(0, rawLeft), top = Math.max(0, rawTop)
  const right = Math.min(scene.map.width - 1, rawRight), bottom = Math.min(scene.map.height - 1, rawBottom)
  context.save()
  context.beginPath()
  for (let y = top; y <= bottom; y += 1) {
    let start = left
    for (let x = left; x <= right + 1; x += 1) {
      if (x <= right && revealedAt(scene.map, x, y)) continue
      if (x > start) context.rect(start * cell, y * cell, (x - start) * cell, cell)
      start = x + 1
    }
  }
  context.clip()
  draw()
  context.restore()
}

function withExactCells(paint: SpellPaint, cells: readonly BoardPoint[], draw: () => void) {
  const visible = cells.filter((cell) => revealedAt(paint.scene.map, Math.floor(cell.x), Math.floor(cell.y)))
  if (!visible.length) return
  const { context, cell } = paint
  context.save()
  context.beginPath()
  for (const spot of visible) context.rect(spot.x * cell, spot.y * cell, cell, cell)
  context.clip()
  draw()
  context.restore()
}

function center(paint: SpellPaint, point: BoardPoint, actor?: SpellEffectActor | null, origin?: BoardPoint) {
  if (actor?.displayCenter && !origin && actor.x === point.x && actor.y === point.y
    && visiblePoint(paint.scene, actor.displayCenter)) {
    return { x: actor.displayCenter.x * paint.cell, y: actor.displayCenter.y * paint.cell }
  }
  return pointCenter(point, paint.cell, paint.scene, actor, origin)
}

function trail(
  paint: SpellPaint, at: (t: number) => BoardPoint, from: number, to: number, width: number,
  alpha: number, swell = 1,
) {
  if (to <= from || alpha < .05) return
  const count = paint.detail === 'full' ? 10 : paint.detail === 'reduced' ? 6 : 3
  const rim: BoardPoint[] = [], underside: BoardPoint[] = []
  for (let index = 0; index <= count; index += 1) {
    const fraction = index / count
    const t = from + (to - from) * fraction
    const head = at(t), prior = at(Math.max(0, t - .012)), next = at(Math.min(1, t + .012))
    const direction = Math.atan2(next.y - prior.y, next.x - prior.x)
    const half = width * (.15 + fraction * .65 + Math.sin(Math.PI * fraction) * .32 * swell)
    const nx = -Math.sin(direction) * half, ny = Math.cos(direction) * half
    rim.push({ x: head.x + nx, y: head.y + ny })
    underside.push({ x: head.x - nx, y: head.y - ny })
  }
  path(paint.context, [...rim, ...underside.reverse()], true)
  fill(paint.context, paint.primary, alpha)
  outline(paint.context, INK, paint.cell * .045, alpha * .66)
}

function drawProjectiles(paint: SpellPaint, cue: Extract<SpellAnimationCue, { kind: 'projectile' }>, actors: readonly SpellEffectActor[]) {
  const { look, scene, cell, phase, still, detail } = paint
  const { from, fromActor, targets } = projectileEndpoints(cue, actors)
  if (!visiblePoint(scene, from)) return
  const endpoints = targets.filter(({ to, toActor, targetId }) => (!targetId || visiblePoint(scene, toActor))
    && visiblePoint(scene, to) && trajectoryVisible(scene, from, to, fromActor, toActor, cue.targetGridOrigin))
  if (!endpoints.length) return
  const start = center(paint, from, fromActor)
  const volley = projectileVolley(cue, endpoints, detail === 'full' ? 6 : detail === 'reduced' ? 4 : 3)
  const aftermath = !still && phase >= .81
  const guided = look.delivery === 'bolt'
  for (const [index, { target, lane, lanes }] of volley.entries()) {
    const { to, toActor, targetId } = endpoints[target]
    const end = center(paint, to, toActor, cue.targetGridOrigin)
    const angle = Math.atan2(end.y - start.y, end.x - start.x)
    const confirmed = !targetId || targetOutcomeIsConfirmed(cue, targetId)
    const missed = targetOutcomeIsMiss(cue, targetId)
    const radius = cell * (look.span ?? 1.35) * (lanes > 1 ? .32 : .47)
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    const clearance = radius * 1.1 + cell * (missed ? .79 : .46)
    const stop = confirmed ? 1 : Math.min(missed ? .76 : .89, unit(1 - clearance / Math.max(1, length)))
    const { launch, arrival } = spellProjectileTiming(cue.spellId, index, volley.length)
    const flight = still ? .56 : unit((phase - launch) / (arrival - launch))
    const impact = !still && confirmed && !missed ? unit((phase - arrival) / .21) : 0
    const missile = cue.spellId === 'magic-missile'
    const wave = (lane - (lanes - 1) / 2) * (missile ? 1.33 : .92)
    const curve = guided ? .09 : look.motion.turn * .5
    const at = (t: number) => {
      const point = mix(start, end, t)
      const curl = missile ? .38 * Math.sin(2 * Math.PI * t + index * 2.4) : 0
      const bend = Math.sin(t * Math.PI) * (wave + curve + curl) * cell
      return { x: point.x - Math.sin(angle) * bend, y: point.y + Math.cos(angle) * bend }
    }
    const head = at(stop * flight)
    const tailAt = stop * Math.max(0, flight - (guided ? .55 : .43))
    const frame = astohanSpellLookFrame(look, phase, detail, still)
    const turn = at(aftermath ? stop * .5 : (stop * flight + tailAt) * .5)
    withRevealedCells(paint, [start, turn, head], cell * 1.42, () => {
      if (missile) {
        drawMissile(paint, t => at(stop * t), flight, still ? arrival : phase, arrival, index, confirmed && !missed)
        return
      }
      if (aftermath) {
        const residue = look.residue.length ? look.residue : look.strokes
        const anchor = at(confirmed ? .97 : stop * .83)
        trail(paint, at, Math.max(.02, stop - .68), stop * .9, cell * (guided ? .22 : .17), .24)
        silhouette(paint, residue, anchor, radius * 1.06, { angle, alpha: .66 })
        if (detail === 'full') silhouette(paint, residue, at(stop * .45), radius * .52, { angle, alpha: .41 })
        return
      }
      trail(paint, at, tailAt, stop * flight, cell * (guided ? .39 : lanes > 1 ? .15 : .27), .67 * (1 - .7 * impact))
      if (impact > 0 && impact < 1) {
        arc(paint, head, radius * (.55 + .85 * (1 - (1 - impact) ** 3)), 0, TAU, cell * .052, paint.accent, .85 * (1 - impact))
      }
      if (guided) {
        const knotCount = detail === 'minimal' ? 1 : 3
        for (let knot = 1; knot <= knotCount; knot += 1) {
          const t = positive(stop * flight - knot * .12)
          if (t > 0) silhouette(paint, look.residue, at(t), radius * (.48 - knot * .07), { angle, alpha: .84 })
        }
      }
      silhouette(paint, look.strokes, head, radius * frame.scale, { angle: angle + frame.rotation, alpha: .93 })
    })
  }
}

function drawBeams(paint: SpellPaint, cue: Extract<SpellAnimationCue, { kind: 'beam' }>, actors: readonly SpellEffectActor[]) {
  const { look, scene, cell, phase, still, detail } = paint
  const segments = visibleSpellBeamSegments(scene, cue, actors)
  const aftermath = !still && phase >= .81
  const reach = still ? 1 : unit((phase - .04) / .63)
  for (const [index, { from, to }] of segments.entries()) {
    if ((from.targetId && !visiblePoint(scene, from.actor)) || (to.targetId && !visiblePoint(scene, to.actor))) continue
    const first = center(paint, from.point, from.actor)
    const last = center(paint, to.point, to.actor)
    const confirmed = targetOutcomeIsConfirmed(cue, to.targetId)
    const stop = confirmed ? 1 : targetOutcomeIsMiss(cue, to.targetId) ? .8 : .94
    const fraction = Math.min(stop, unit(reach * segments.length - index))
    if (!fraction) continue
    const angle = Math.atan2(last.y - first.y, last.x - first.x)
    const bend = look.motion.turn * cell * .66
    const at = (t: number) => {
      const p = mix(first, last, t)
      const delta = Math.sin(t * Math.PI * 4) * Math.sin(t * Math.PI) * bend
      return { x: p.x - Math.sin(angle) * delta, y: p.y + Math.cos(angle) * delta }
    }
    const end = at(fraction)
    withRevealedCells(paint, [first, end], cell * 1.34, () => {
      trail(paint, at, 0, fraction, cell * (aftermath ? .12 : .31), aftermath ? .32 : .73, 2)
      const repeats = detail === 'minimal' ? 1 : detail === 'reduced' ? 2 : 3
      const strokes = aftermath && look.residue.length ? look.residue : look.strokes
      for (let i = 1; i <= repeats; i += 1) {
        silhouette(paint, strokes, at(fraction * i / (repeats + 1)), cell * (look.span ?? 1.4) * .31,
          { angle: angle + look.motion.turn, alpha: aftermath ? .58 : .86 })
      }
      if (confirmed && fraction === 1 && !aftermath) {
        silhouette(paint, look.strokes, end, cell * (look.span ?? 1.4) * .44, { angle, alpha: .88 })
      }
    })
  }
}

const DISTINCT_AREA_SHAPES = new Set([
  'thunderwave', 'shatter', 'sleep', 'web', 'faerie-fire', 'silence',
  'call-lightning', 'darkness', 'family-venom-cloud', 'family-wind-funnel', 'family-thunderbolt',
])

function drawBurst(paint: SpellPaint, cue: Extract<SpellAnimationCue, { kind: 'burst' }>, cells: readonly BoardPoint[]) {
  const { context, scene, look, cell, phase, still, detail } = paint
  const visible = cells.filter((candidate) => visiblePoint(scene, candidate))
  if (!visible.length) return
  const origin = cue.origin
  const midpoint = Math.floor(visible.length / 2)
  const reference = visiblePoint(scene, cue.center) ? cue.center : visible[midpoint]
  const start = (cue.shape === 'line' || cue.shape === 'cone' || cue.originMode === 'self')
    && visiblePoint(scene, origin) ? origin : reference
  const direction = Math.atan2(reference.y - start.y, reference.x - start.x)
  const aftermath = !still && phase >= .81
  const areaShape = DISTINCT_AREA_SHAPES.has(cue.spellId) ? cue.spellId : look.key
  if (DISTINCT_AREA_SHAPES.has(areaShape)) {
    const expansion = still ? 1 : .15 + .85 * unit((phase - .04) / .60)
    const count = Math.max(1, Math.ceil(visible.length * expansion))
    const active = count === visible.length ? visible : visible.sort((a, b) =>
      Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y)).slice(0, count)
    drawDistinctBurst(paint, areaShape, active, visible, aftermath)
    return
  }

  context.save()
  context.beginPath()
  for (const spot of visible) context.rect(spot.x * cell, spot.y * cell, cell, cell)
  context.clip()

  // Струи проходят сквозь клетки единой волной. Время их появления зависит
  // от расстояния до источника, поэтому частицы не перескакивают между рядами.
  context.globalCompositeOperation = 'lighter'
  const frost = cue.spellId === 'ice-storm' || cue.spellId === 'cone-of-cold'
  const fire = ['burning-hands', 'wall-of-fire', 'flame-strike'].includes(cue.spellId)
  const tint = frost ? '#1671f4' : fire ? '#ff4507' : paint.primary
  const spread = Math.min(visible.length, detail === 'full' ? 34 : detail === 'reduced' ? 20 : 10)
  const extent = Math.max(1, ...visible.map(p => Math.hypot(p.x - start.x, p.y - start.y)))
  const fade = still ? 1 : 1 - smoothstep(.77, 1, phase)
  for (let i = 0; i < spread; i++) {
    const spot = visible[Math.floor((i + .5) * visible.length / spread)]
    const distance = Math.hypot(spot.x - start.x, spot.y - start.y)
    const age = phase - distance / extent * .41
    if (age <= 0) continue
    const light = smoothstep(0, .13, age) * fade
    const x = (spot.x + .39 + .25 * noise(i) + Math.sin(i + age * 5) * .17) * cell
    const y = (spot.y + .5 + (frost ? 1 : -1) * (age - .3) * .97) * cell
    glowSpot(context, { x, y }, cell * (.92 + .62 * noise(i * 3)), tint, .58 * light)
    context.beginPath()
    for (let j = 0; j < 5; j++) {
      const seed = i * 7 + j
      const p = { x: x + (noise(seed) - .5) * cell, y: y + (noise(seed * 3) - .5) * cell }
      const angle = frost ? 1.96 : fire ? 1.19 + .51 * Math.sin(seed + phase * 7) : direction + seed
      glint(context, p, cell * (.045 + .23 * noise(seed * 9) ** 2), angle, frost ? .23 : .34)
    }
    paintPath(context, paint.accent, light * .84)
  }
  const frame = astohanSpellLookFrame(look, phase, detail, still)
  const focus = center(paint, reference)
  const size = cell * (look.span ?? 1.5) * .79 * frame.scale
  glowSpot(context, focus, size * 1.48, tint, fade * .4)
  context.globalCompositeOperation = 'source-over'
  silhouette(paint, aftermath && look.residue.length ? look.residue : look.strokes, focus, size,
    { angle: direction + frame.rotation, alpha: fade * .71 })
  context.restore()
}

function drawDistinctBurst(
  paint: SpellPaint,
  spellId: string,
  active: readonly BoardPoint[],
  visible: readonly BoardPoint[],
  aftermath: boolean,
) {
  const { context, cell, primary, accent } = paint
  const wind = spellId === 'family-wind-funnel'
  const poison = spellId === 'family-venom-cloud'
  const windX = wind ? visible.reduce((sum, spot) => sum + spot.x, 0) / visible.length : 0
  const windY = wind ? visible.reduce((sum, spot) => sum + spot.y, 0) / visible.length : 0
  withExactCells(paint, visible, () => {
    for (const spot of active) {
      const x = spot.x * cell
      const y = spot.y * cell
      const center = { x: x + cell * .5, y: y + cell * .5 }
      const windAngle = wind ? Math.atan2(spot.y - windY, spot.x - windX)
        - .58 * Math.hypot(spot.x - windX, spot.y - windY) : 0
      const cloudBand = ((spot.y - 2 * spot.x) % 3 + 3) % 3
      if ((wind && Math.cos(2 * windAngle) < -.22) || (poison && cloudBand === 0)) {
        context.save()
        context.globalAlpha = .15
        context.strokeStyle = primary
        context.lineWidth = Math.max(1, cell * .025)
        context.strokeRect(x + 1, y + 1, cell - 2, cell - 2)
        context.restore()
        continue
      }
      context.save()
      if (spellId === 'thunderwave') {
        context.fillStyle = primary
        context.globalAlpha = aftermath ? .42 : .82
        context.fillRect(x, y + cell * .24, cell, cell * .52)
        context.fillStyle = accent
        context.globalAlpha = aftermath ? .55 : .88
        context.fillRect(x + cell * .08, y + cell * .40, cell * .84, cell * .11)
      } else if (spellId === 'shatter') {
        const shardWidth = aftermath ? .09 : .21
        context.fillStyle = INK
        context.globalAlpha = aftermath ? .62 : .94
        for (const mirror of [false, true]) {
          const corners = [[0, 0], [shardWidth, 0], [1, 1 - shardWidth], [1, 1], [1 - shardWidth, 1], [0, shardWidth]]
          context.beginPath()
          for (const [index, [column, row]] of corners.entries()) {
            const px = x + (mirror ? 1 - column : column) * cell
            const py = y + row * cell
            if (index) context.lineTo(px, py)
            else context.moveTo(px, py)
          }
          context.closePath()
          context.fill()
        }
        context.fillStyle = accent
        context.globalAlpha = aftermath ? .46 : .76
        context.beginPath()
        context.moveTo(center.x, y + cell * .04)
        context.lineTo(x + cell * .63, center.y)
        context.lineTo(center.x, y + cell * .96)
        context.lineTo(x + cell * .37, center.y)
        context.closePath()
        context.fill()
        context.strokeStyle = primary
        context.globalAlpha = aftermath ? .72 : .94
        context.lineWidth = Math.max(1.5, cell * .055)
        context.beginPath()
        context.moveTo(x + cell * .15, y + cell * .18)
        context.lineTo(x + cell * .85, y + cell * .82)
        context.moveTo(x + cell * .85, y + cell * .18)
        context.lineTo(x + cell * .15, y + cell * .82)
        context.stroke()
      } else if (spellId === 'sleep') {
        context.fillStyle = INK
        context.globalAlpha = aftermath ? .60 : .93
        const edge = aftermath ? .47 : .87
        context.beginPath()
        context.moveTo(x + cell * .12, y)
        context.lineTo(x + cell * edge, y)
        context.lineTo(x + cell * (edge - .19), y + cell * .45)
        context.lineTo(x + cell * (edge - .08), y + cell * .82)
        context.lineTo(x + cell * edge, y + cell)
        context.lineTo(x + cell * .12, y + cell)
        context.lineTo(x + cell * .03, y + cell * .58)
        context.closePath()
        context.fill()
        context.strokeStyle = primary
        context.globalAlpha = aftermath ? .48 : .84
        context.lineWidth = Math.max(2, cell * .10)
        context.beginPath()
        context.arc(center.x - cell * .02, center.y + cell * .08, cell * .31, Math.PI * .15, Math.PI * 1.25)
        context.stroke()
        context.strokeStyle = accent
        context.lineWidth = Math.max(1.5, cell * .06)
        context.beginPath()
        context.arc(center.x + cell * .14, center.y - cell * .12, cell * .18, Math.PI * 1.05, Math.PI * 1.86)
        context.stroke()
      } else if (spellId === 'web') {
        const rim = cell * (aftermath ? .105 : .205)
        context.fillStyle = INK
        context.globalAlpha = aftermath ? .6 : .92
        context.beginPath()
        context.rect(x, y, cell, cell)
        context.moveTo(x + rim, y + rim)
        context.lineTo(x + rim, y + cell - rim)
        context.lineTo(x + cell - rim, y + cell - rim)
        context.lineTo(x + cell - rim, y + rim)
        context.closePath()
        context.fill()
        context.strokeStyle = primary
        context.globalAlpha = aftermath ? .56 : .9
        context.lineWidth = Math.max(1.2, cell * .045)
        context.beginPath()
        context.moveTo(x + cell * .06, y + cell * .08)
        context.lineTo(x + cell * .94, y + cell * .92)
        context.moveTo(x + cell * .94, y + cell * .08)
        context.lineTo(x + cell * .06, y + cell * .92)
        context.moveTo(center.x, y + cell * .05)
        context.lineTo(center.x, y + cell * .95)
        context.moveTo(x + cell * .05, center.y)
        context.lineTo(x + cell * .95, center.y)
        context.stroke()
      } else if (spellId === 'darkness') {
        const edge = aftermath ? .81 : .97
        const reflected = (spot.x + spot.y) % 2
        const px = (column: number) => x + (reflected ? 1 - column : column) * cell
        context.beginPath()
        context.moveTo(px(.18), y + cell * .02)
        context.lineTo(px(edge), y + cell * .02)
        context.lineTo(px(edge - .29), y + cell * .32)
        context.lineTo(px(edge - .37), y + cell * .56)
        context.lineTo(px(edge - .18), y + cell * .78)
        context.lineTo(px(edge), y + cell * .98)
        context.lineTo(px(.18), y + cell * .98)
        context.lineTo(px(.02), y + cell * .55)
        context.closePath()
        context.fillStyle = INK
        context.globalAlpha = aftermath ? .58 : .94
        context.fill()
      } else if (spellId === 'faerie-fire') {
        context.fillStyle = accent
        context.globalAlpha = aftermath ? .46 : .78
        context.beginPath()
        context.moveTo(x + cell * .08, y + cell * .08)
        context.lineTo(x + cell * .92, y + cell * .08)
        context.lineTo(x + cell * .62, center.y)
        context.lineTo(x + cell * .92, y + cell * .92)
        context.lineTo(x + cell * .08, y + cell * .92)
        context.lineTo(x + cell * .38, center.y)
        context.closePath()
        context.fill()
        context.strokeStyle = primary
        context.globalAlpha = aftermath ? .66 : .94
        context.lineWidth = Math.max(1.5, cell * .055)
        context.stroke()
      } else if (spellId === 'call-lightning' || spellId === 'family-thunderbolt') {
        const direction = (spot.x + spot.y) % 2 ? -1 : 1
        if (spellId === 'call-lightning') {
          const lane = direction < 0 ? .03 : .39
          context.fillStyle = INK
          context.globalAlpha = aftermath ? .50 : .90
          context.fillRect(x + cell * lane, y + cell * .02, cell * .58, cell * .96)
        }
        const py = (offset: number) => center.y + direction * offset * cell
        context.beginPath()
        context.moveTo(x, py(-.22))
        context.lineTo(x + cell * .28, py(.14))
        context.lineTo(x + cell * .47, py(-.15))
        context.lineTo(x + cell * .70, py(.20))
        context.lineTo(x + cell, py(-.08))
        context.moveTo(x + cell * .47, py(-.15))
        context.lineTo(x + cell * .63, py(-.43))
        context.strokeStyle = INK
        context.globalAlpha = aftermath ? .65 : .91
        context.lineWidth = cell * (aftermath ? .12 : .20)
        context.stroke()
        context.strokeStyle = accent
        context.globalAlpha = aftermath ? .46 : .88
        context.lineWidth = Math.max(1, cell * .064)
        context.stroke()
      } else if (spellId === 'family-venom-cloud') {
        context.fillStyle = INK
        context.globalAlpha = aftermath ? .50 : .88
        context.beginPath()
        context.moveTo(x, y + cell * .46)
        context.lineTo(x + cell * .15, y + cell * .21)
        context.lineTo(x + cell * .41, y + cell * .27)
        context.lineTo(x + cell * .64, y + cell * .10)
        context.lineTo(x + cell * .90, y + cell * .29)
        context.lineTo(x + cell, y + cell * .48)
        context.lineTo(x + cell, y + cell * .92)
        context.lineTo(x, y + cell * .92)
        context.closePath()
        context.fill()
        silhouette(paint, aftermath ? paint.look.residue : paint.look.strokes, center, cell * .63, { alpha: .8 })
      } else if (spellId === 'family-wind-funnel') {
        context.fillStyle = INK
        context.globalAlpha = aftermath ? .52 : .87
        context.beginPath()
        context.moveTo(x + cell * .14, y)
        context.lineTo(x + cell * .86, y)
        context.lineTo(x + cell * .67, y + cell * .56)
        context.lineTo(x + cell * .89, y + cell)
        context.lineTo(x + cell * .11, y + cell)
        context.lineTo(x + cell * .33, y + cell * .56)
        context.closePath()
        context.fill()
        silhouette(paint, aftermath ? paint.look.residue : paint.look.strokes, center, cell * .74,
          { angle: (spot.x + spot.y) % 2 ? -.25 : .25, alpha: .88 })
      } else {
        context.fillStyle = primary
        context.globalAlpha = aftermath ? .46 : .78
        context.fillRect(x + cell * .04, y + cell * .22, cell * .92, cell * .56)
        context.fillStyle = accent
        context.globalAlpha = aftermath ? .64 : .96
        context.fillRect(x + cell * .18, y + cell * .42, cell * .64, cell * .12)
      }
      context.restore()
    }
  })
}

function drawAura(paint: SpellPaint, cue: Extract<SpellAnimationCue, { kind: 'aura' }>, actors: readonly SpellEffectActor[]) {
  const { context, primary, scene, detail, look, cell, phase, still } = paint
  const actor = actors.find(({ id }) => id === cue.actorId)
  const position = cue.center ?? actor
  if (!visiblePoint(scene, position)) return
  const middle = center(paint, position, cue.center ? null : actor)
  const radius = Math.max(cell * .62, cue.radiusFeet / 5 * cell)
  const spread = radius * (still ? .86 : .67 + .28 * Math.sin(phase * Math.PI / 2))
  const marks = detail === 'full' ? 7 : detail === 'reduced' ? 5 : 3
  const fade = cue.active ? .86 : .78 * (1 - phase)
  const aftermath = !still && phase >= .81
  const strokes = aftermath && look.residue.length ? look.residue : look.strokes
  if (cue.spellId === 'spirit-guardians' && actor) {
    const cells = areaCellsForActor({
      shape: 'sphere',
      origin: cue.center ?? actor,
      target: cue.center ?? actor,
      originMode: 'self',
      sizeFeet: cue.radiusFeet,
      bounds: { minX: 0, minY: 0, maxX: scene.map.width - 1, maxY: scene.map.height - 1 },
    }, actor, scene.map)
    withExactCells(paint, cells, () => {
      for (const spot of cells) {
        const x = spot.x * cell
        const y = spot.y * cell
        context.save()
        context.fillStyle = primary
        context.globalAlpha = aftermath ? .44 : .74
        context.fillRect(x, y + cell * .18, cell, cell * .64)
        context.fillStyle = paint.accent
        context.globalAlpha = aftermath ? .58 : .88
        context.fillRect(x + cell * .12, y + cell * .45, cell * .76, cell * .10)
        silhouette(paint, strokes, { x: x + cell * .5, y: y + cell * .5 }, cell * .33,
          { angle: still ? 0 : phase * .4, alpha: aftermath ? .52 : .76 })
        context.restore()
      }
    })
    return
  }
  withRevealedCells(paint, [middle], spread + cell, () => {
    for (let index = 0; index < marks; index += 1) {
      const angle = index * TAU / marks + (still ? 0 : phase * look.motion.turn)
      const spot = { x: middle.x + Math.cos(angle) * spread, y: middle.y + Math.sin(angle) * spread }
      const slice = TAU / marks * (aftermath ? .42 : .83)
      arc(paint, middle, spread, angle - slice / 2, angle + slice / 2, cell * .11, paint.primary, fade)
      silhouette(paint, strokes, spot, cell * (look.span ?? 1.4) * .47, { angle: angle + Math.PI / 2, alpha: fade })
    }
  })
}

function stampChannel(paint: SpellPaint, home: BoardPoint, source: BoardPoint | undefined) {
  const { context, look, cell, phase, detail, still } = paint
  const aftermath = !still && phase >= .81
  const body = aftermath && look.residue.length ? look.residue : look.strokes
  const frame = astohanSpellLookFrame(look, phase, detail, still)
  const radius = cell * (look.span ?? 1.48) * .55 * Math.max(aftermath ? .84 : .76, frame.scale)
  const alpha = aftermath ? .72 : .91
  const direction = source ? Math.atan2(home.y - source.y, home.x - source.x) : 0
  const options = { angle: frame.rotation, alpha }
  if (detail !== 'minimal') {
    context.save()
    context.globalCompositeOperation = 'lighter'
    glowSpot(context, home, radius * 1.53, paint.primary, alpha * .52)
    context.restore()
  }

  switch (look.delivery) {
    case 'ripple': {
      const from = source ?? home
      const local = aftermath ? .88 : still ? .7 : unit(phase * 1.52)
      const size = detail === 'minimal' ? 2 : 4
      for (let index = 0; index < size; index += 1) {
        const t = Math.max(.05, local - index * .19)
        const wave = mix(from, home, t)
        arc(paint, wave, radius * (.64 + index * .22), direction - 1.05, direction + 1.05,
          cell * (.135 - index * .018), index % 2 ? paint.primary : paint.accent, alpha - index * .09)
      }
      if (!aftermath && phase > .38) silhouette(paint, body, home, radius * .64, options)
      break
    }
    case 'touch': {
      if (source && !aftermath && Math.hypot(source.x - home.x, source.y - home.y) <= cell * 2) {
        trail(paint, (t) => mix(source, home, t), .15, .88, cell * .19, .52)
      }
      silhouette(paint, body, home, radius * (aftermath ? .88 : 1.04), { ...options, angle: direction * .18 })
      break
    }
    case 'collapse': {
      const gap = cell * (aftermath ? .72 : .29 + .56 * (1 - unit(phase * 1.4)))
      for (const side of [-1, 1]) {
        const point = { x: home.x + side * gap, y: home.y }
        silhouette(paint, body, point, radius * (aftermath ? .62 : .84),
          { angle: side * (.37 + frame.rotation), squish: .72, alpha })
      }
      break
    }
    case 'trail': {
      const count = detail === 'minimal' ? 2 : 3
      for (let index = count - 1; index >= 0; index -= 1) {
        const align = direction + frame.rotation
        const distance = (index - (aftermath ? 0 : .4)) * cell * .55
        const echo = { x: home.x - Math.cos(align) * distance, y: home.y - Math.sin(align) * distance }
        silhouette(paint, body, echo, radius * (1 - index * .15), { alpha: alpha - index * .14, angle: align })
      }
      break
    }
    case 'rift': {
      const slit = aftermath ? .15 : .24 + .48 * Math.sin(phase * Math.PI)
      silhouette(paint, body, home, radius * 1.16, { ...options, squish: slit })
      if (!aftermath) arc(paint, home, radius * .9, .08 * TAU, .40 * TAU, cell * .08, paint.primary, .6)
      break
    }
    case 'veil': {
      const offset = radius * (aftermath ? .56 : .28 + phase * .28)
      silhouette(paint, body, { x: home.x - offset, y: home.y }, radius * .84,
        { ...options, squish: 1.1, angle: -.19 })
      silhouette(paint, body, { x: home.x + offset, y: home.y }, radius * .84,
        { alpha: alpha * .6, squish: 1.1, angle: .17 })
      break
    }
    case 'descend': {
      const height = cell * (still ? .64 : aftermath ? .23 : 1.28 - unit(phase * 1.38) * .93)
      const candle = { x: home.x, y: home.y - height }
      if (!aftermath) trail(paint, (t) => ({ x: home.x, y: candle.y - cell * (.82 - t * .82) }),
        0, 1, cell * .24, .69)
      silhouette(paint, body, candle, radius, options)
      break
    }
    default:
      silhouette(paint, body, home, radius, options)
  }
  context.globalAlpha = 1
}

function drawChannel(paint: SpellPaint, cue: Extract<SpellAnimationCue, { kind: 'channel' }>, actors: readonly SpellEffectActor[]) {
  if (cue.spellId === 'misty-step' && cue.channelType === 'teleport') return drawMistyStep2D(paint, cue, actors)
  const { context, scene, look, cell, phase, still, detail } = paint
  const caster = actors.find(({ id }) => id === cue.actorId)
  const fullTargets = cue.targetIds?.length ? [...new Set(cue.targetIds)] : [cue.targetId ?? cue.actorId]
  const targets = fullTargets.slice(0, detail === 'full' ? 8 : detail === 'reduced' ? 5 : 3)
  const start = visiblePoint(scene, caster) ? center(paint, caster, caster) : undefined
  const teleports = cue.channelType === 'teleport'
  for (const targetId of targets) {
    const recipient = actors.find(({ id }) => id === targetId)
    const usePosition = cue.position && targets.length === 1 && cue.spellId !== 'longstrider'
    const ground = usePosition && (cue.channelType === 'summon' || targetId === cue.actorId)
    const position = usePosition ? cue.position : recipient
    if ((!ground && !visiblePoint(scene, recipient)) || !visiblePoint(scene, position) || targetOutcomeIsMiss(cue, targetId)) continue
    if (teleports && cue.from && !visiblePoint(scene, cue.from)) continue
    const here = center(paint, position, usePosition ? null : recipient)
    const departure = teleports && cue.from && !still && phase < .45 ? center(paint, cue.from, caster) : undefined
    if (teleports && cue.from && !still && phase >= .45 && phase < .52) continue
    const place = departure ?? here
    const visibleSource = (look.delivery === 'ripple' || look.delivery === 'touch')
      && start && caster && trajectoryVisible(scene, caster, position, caster, recipient) ? start : undefined
    withRevealedCells(paint, visibleSource ? [place, visibleSource] : [place], cell * 2.25, () => {
      stampChannel(paint, place, visibleSource)
      if (cue.channelType !== 'healing' || detail === 'minimal' || phase > .82) return
      context.globalAlpha = .96
      context.fillStyle = paint.accent
      context.font = `800 ${Math.max(11, Math.round(cell * .32))}px 'Alegreya Sans', sans-serif`
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(cue.amount == null ? 'ЛЕЧЕНИЕ' : '+' + cue.amount, place.x, place.y - cell * 1.1)
    })
  }
}

/** Рисует основной эффект поверх доски. Возвращает false для нативных исключений. */
export function drawAstohanSpellLook2D(
  context: BoardContext2D, scene: BoardScene, input: SpellEffectRenderInput,
  detail: SpellEffectDetail, family: SpellEffectFamily, burstCells?: readonly BoardPoint[],
): boolean {
  const { cue, actors } = input
  const look = astohanSpellLook(cue.spellId, family, cue.kind === 'channel' ? cue.channelType : undefined)
  if (look.native || cue.spellId === 'fireball' || (cue.kind === 'aura' && cue.auraType === 'concentration')) return false
  const still = cue.motion === 'reduced' || (input.reducedMotion ?? systemPrefersReducedMotion())
  const palette = spellEffectPalette(cue.spellId, { school: cue.school, visualFamily: family })
  const paint = {
    context, scene, look, primary: look.primary ?? palette.primary, accent: look.accent ?? palette.secondary,
    cell: scene.cellSize, phase: still ? .66 : unit(Number(input.progress) || 0), detail, still,
  }
  context.save()
  const canvas = context as BoardContext2D & Pick<CanvasRenderingContext2D, 'lineJoin' | 'lineCap'>
  canvas.lineJoin = 'round'
  canvas.lineCap = 'round'
  context.setLineDash([])
  if (cue.kind === 'projectile') drawProjectiles(paint, cue, actors)
  else if (cue.kind === 'beam') drawBeams(paint, cue, actors)
  else if (cue.kind === 'burst') drawBurst(paint, cue, burstCells ?? spellBurstCells(scene.map, cue, actors))
  else if (cue.kind === 'aura') drawAura(paint, cue, actors)
  else drawChannel(paint, cue, actors)
  context.restore()
  return true
}
