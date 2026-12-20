/**
 * Семейный вид заклинания на плоской доске (этап Г3).
 *
 * Тот же ответ, что у 3D (`spell-showcase-families.ts`): форма доставки
 * задаёт рисунок и движение, стихия — цвет и поведение частиц. Свет
 * складывается режимом `lighter`: светящиеся пятна, кольца и штрихи поверх
 * пола, без заливки клеток и без значков. След на полу — россыпь мягких
 * пятен по клеткам области, а не плитка.
 */

import type { BoardContext2D, BoardScene } from './board-render'
import type { BoardPoint, SpellAnimationCue } from './combat-animation'
import type { SpellMotif } from './spell-motifs'
import { clamp01, clipLight, glint, glowSpot, noise, paintPath, ribbon, smoothstep } from './spell-light-2d'
import { drawFlightWings } from './spell-wings-2d'
import { drawComet, drawShatteredIce } from './spell-flights-2d'
import { drawLightningArc } from './lightning-line-2d'
import { familyBeat, spellFamilyOf, type ElementMotion, type SpellFamily } from './spell-families'
import {
  hasAuthoredSpellLook, pointCenter, projectileEndpoints, projectileVolley, spellBurstCells, spellChannelTargetIds, systemPrefersReducedMotion,
  targetOutcomeIsConfirmed, targetOutcomeIsMiss, trajectoryVisible, spellIdFromEffect, visiblePoint, visibleSpellBeamSegments,
  type SpellEffectActor, type SpellEffectDetail, type SpellEffectRenderInput,
} from './spell-effects'

const TAU = Math.PI * 2
const easeOut = (value: number) => 1 - (1 - clamp01(value)) ** 3
const signed = (seed: number) => noise(seed) * 2 - 1
const bell = (value: number, at: number, width: number) => Math.exp(-(((value - at) / width) ** 2))

type Paint = {
  context: BoardContext2D
  scene: BoardScene
  family: SpellFamily
  cell: number
  t: number
  detail: SpellEffectDetail
  /** Общий хвост: всё семейство гаснет к концу такта. */
  fade: number
}

type Kind<K extends SpellAnimationCue['kind']> = Extract<SpellAnimationCue, { kind: K }>

const byDetail = <T>(detail: SpellEffectDetail, full: T, reduced: T, minimal: T) => (detail === 'minimal' ? minimal : detail === 'reduced' ? reduced : full)

// ---------------------------------------------------------------------------
// Свет: пятна, кольца, штрихи
// ---------------------------------------------------------------------------

function glow(paint: Paint, at: BoardPoint, radius: number, color: string, alpha: number) {
  if (alpha < .02 || radius < .5) return
  // Широкая вспышка светом ядра выбеливает клетку: снаружи — цвет тела,
  // светлое ядро остаётся маленьким.
  if (color === paint.family.palette.core && radius > paint.cell * .18) {
    glow(paint, at, radius, paint.family.palette.body, alpha * .75)
    glow(paint, at, paint.cell * .16, color, alpha)
    return
  }
  glowSpot(paint.context, at, radius, color, alpha)
}

function ring(paint: Paint, at: BoardPoint, radius: number, width: number, color: string, alpha: number, from = 0, to = TAU) {
  if (alpha < .02 || radius < .5) return
  const { context } = paint
  context.strokeStyle = color
  context.beginPath()
  context.arc(at.x, at.y, radius, from, to)
  context.globalAlpha = clamp01(alpha * .3)
  context.lineWidth = Math.max(1, width * 2.4)
  context.stroke()
  context.globalAlpha = clamp01(alpha)
  context.lineWidth = Math.max(1, width)
  context.stroke()
}

function polyline(paint: Paint, points: readonly BoardPoint[], width: number, color: string, alpha: number, closed = false) {
  if (alpha < .02 || points.length < 2) return
  const { context } = paint
  context.strokeStyle = color
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  for (let index = 1; index < points.length; index += 1) context.lineTo(points[index].x, points[index].y)
  if (closed) context.closePath()
  context.globalAlpha = clamp01(alpha * .3)
  context.lineWidth = Math.max(1, width * 2.6)
  context.stroke()
  context.globalAlpha = clamp01(alpha)
  context.lineWidth = Math.max(1, width)
  context.stroke()
}

const lerp = (from: BoardPoint, to: BoardPoint, t: number): BoardPoint => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })

// Нормализованные контуры задают силуэт на масштабе клетки. Для всех
// повторов собираем один путь Canvas, включая тонкие прожилки и росчерки.
const strokes: Record<SpellMotif['shape'], number[][]> = {
  petal: [[0, .6, -.22, .21, -.31, -.09, -.21, -.38, 0, -.54, .23, -.33, .28, -.08, .17, .26, 0, .6], [0, .5, 0, -.1]],
  feather: [[-.28, .68, -.04, .2, .14, -.25, .26, -.78, -.12, -.46, -.26, -.11, -.09, -.21, -.31, .29, -.14, .3, .18, -.07, .07, -.12, .23, -.4]],
  vine: [[0, .8, -.2, .47, -.16, .15, .12, -.14, .2, -.48, .07, -.72, -.08, -.71, -.09, -.56], [-.17, .28, -.49, .14, -.53, -.12, -.17, .28], [.2, -.4, .45, -.68, .47, -.46, .2, -.4]],
  wave: [[-.86, .14, -.58, -.13, -.34, -.21, -.06, -.1, .24, .12, .45, .16, .67, .1, .86, -.1], [-.48, .08, -.3, -.01, -.08, .09]],
  shard: [[-.12, .68, -.24, .17, .2, -.8, .13, .15, -.12, .68], [-.12, .68, -.02, .1, .2, -.8]],
  ember: [[0, .54, -.28, .27, -.33, -.05, -.13, .01, -.15, -.37, .1, -.76, .07, -.25, .31, .06, .25, .37, 0, .54], [0, .43, -.03, .17, .06, .02]],
  rune: [[-.36, .51, -.3, -.18, .04, -.61, .34, -.18, -.12, .09, .45, .52]],
  eye: [[-.72, 0, -.38, -.25, 0, -.34, .38, -.25, .72, 0, .38, .25, 0, .34, -.38, .25, -.72, 0], [0, -.28, .13, 0, 0, .28, -.13, 0, 0, -.28]],
  prism: [[0, -.69, .34, -.27, .33, .18, 0, .66, -.33, .18, -.34, -.27, 0, -.69], [-.34, -.27, 0, -.07, .34, -.27], [0, -.07, 0, .66]],
  veil: [[.31, -.82, -.11, -.5, -.28, -.25, -.27, .05, -.05, .4, -.16, .75, .22, .43, .29, .14, .08, -.28, .31, -.82]],
  fang: [[-.29, -.55, .08, -.34, .24, .12, .12, .66, .05, .18, -.13, -.11, -.29, -.55]],
  star: [[0, -.76, .1, -.14, .51, 0, .1, .14, 0, .76, -.1, .14, -.51, 0, -.1, -.14, 0, -.76]],
  wing: [[-.67, .42, -.45, -.07, -.13, -.24, .69, -.77, .46, -.26, .07, -.03, .53, -.18, .31, .13, -.09, .19, .23, .23, -.07, .43, -.67, .42]],
  gate: [[-.49, .78, -.49, -.21, -.36, -.55, 0, -.82, .36, -.55, .49, -.21, .49, .78], [-.31, -.27, 0, -.56, .31, -.27]],
  chain: [[-.21, -.17, -.21, -.54, 0, -.73, .21, -.54, .21, -.17, 0, .12, -.21, -.17], [-.21, .17, -.21, .54, 0, .73, .21, .54, .21, .17, 0, -.12, -.21, .17]],
  spiral: [[-.55, .3, -.39, -.24, -.1, -.46, .22, -.44, .48, -.21, .48, .16, .26, .43, -.05, .46, -.25, .27, -.24, .03, -.09, -.11, .13, -.05, .14, .13]],
}

type MotifPaint = Pick<Paint, 'context' | 'detail' | 'fade' | 'cell'> & {
  family: { motif?: SpellMotif; palette: { body: string; halo: string } }
}

export function drawMotif(paint: MotifPaint, at: BoardPoint, t: number, span = paint.cell, direction = -Math.PI / 2) {
  const { context, cell, family: { motif, palette } } = paint
  if (!motif || t <= 0 || t >= 1) return
  const { movement, shape, count, power } = motif
  const open = smoothstep(0, .28, t)
  const close = smoothstep(.62, 1, t)
  const alpha = open * (1 - close) * paint.fade
  if (alpha < .02) return
  const lift = smoothstep(.03, .86, t)
  const beat = Math.sin(t * TAU) ** 2
  const length = (.46 + .036 * power) * (count >= 6 ? .78 : count === 1 ? 1.38 : 1)
  const size = span * length * (.54 + .46 * open - .32 * close)
  // В плотных венцах ореолы соседних элементов уже перекрываются.
  const full = paint.detail === 'full'
  if (full && count < 7) glowSpot(context, at, span * 1.42, palette.halo, .31 * alpha)
  const lights: BoardPoint[] = []
  context.beginPath()
  for (let i = 0; i < count; i++) {
    const side = i % 2 ? 1 : -1
    let angle = TAU * i / count - Math.PI / 2
    let radius = .64, offset = 0, turn = 0, stretch = 1
    switch (movement) {
      case 'bloom':
        radius = .08 + .51 * open + .23 * lift
        turn = angle + Math.PI / 2 + .6 * (1 - open)
        stretch = open + .22
        break
      case 'gather':
        radius = 1.26 - .89 * smoothstep(0, .8, t)
        angle += t * 2.4
        turn = angle - Math.PI / 2
        break
      case 'orbit':
        angle += t * TAU * .86
        radius += .11 * Math.sin(2 * angle)
        turn = angle + Math.PI
        break
      case 'rise': case 'fall':
        angle += Math.PI / count + .28 * Math.sin(t * TAU)
        offset = movement === 'rise' ? .45 - lift * 1.42 : -1.11 + 1.67 * lift
        turn = .28 * Math.sin(t * TAU + i)
        stretch += .24 * Math.sin(t * Math.PI)
        break
      case 'surge':
        angle += direction + Math.PI / 2
        radius = .12 + .89 * easeOut(t)
        turn = angle + Math.PI / 2
        stretch = .65 + .66 * Math.sin(t * Math.PI)
        break
      case 'pulse':
        radius = .5 + .21 * beat
        stretch = .76 + .47 * beat
        break
      case 'split':
        angle += side * Math.min(.38, 1.15 / count) * open + Math.PI / count
        radius = .15 + .54 * open + .32 * close
        turn = side * .65 * Math.sin(Math.PI * t)
        break
    }
    const wing = shape === 'wing' && count === 2
    if (wing) {
      angle = i * Math.PI
      radius = .54
      turn = -side * .42 * Math.sin(t * TAU)
      offset *= .5
    }
    if (shape === 'eye') turn = 0
    const x = at.x + Math.cos(angle) * span * radius
    const y = at.y + (Math.sin(angle) * radius * (movement === 'rise' || movement === 'fall' ? .57 : 1) + offset) * span
    const sx = size * (wing ? -side * 1.34 : 1), sy = size * stretch
    const c = Math.cos(turn), s = Math.sin(turn)
    if (full) lights.push({ x, y })
    for (const path of strokes[shape]) {
      for (let j = 0; j < path.length; j += 2) {
        const px = x + path[j] * sx * c - path[j + 1] * sy * s
        const py = y + path[j] * sx * s + path[j + 1] * sy * c
        if (!j) context.moveTo(px, py)
        else context.lineTo(px, py)
      }
    }
  }
  if (shape !== 'wave' && shape !== 'spiral' && shape !== 'rune') paintPath(context, palette.halo, alpha * .24)
  if (full) paintPath(context, palette.halo, .17 * alpha, cell * .094)
  paintPath(context, palette.body, .8 * alpha, cell * (.023 + .0015 * power))
  if (!full) return
  for (const light of lights) glowSpot(context, light, .61 * size, palette.halo, .44 * alpha)
  context.beginPath()
  for (const [index, light] of lights.entries()) {
    const angle = t * TAU + index * 2.4
    const point = { x: light.x + Math.cos(angle) * size * .41, y: light.y + Math.sin(angle) * size * .36 }
    glint(context, point, size * (.06 + .12 * Math.sin(angle) ** 4), angle * .4)
  }
  paintPath(context, '#fff3d4', .87 * alpha)
}

/** Место частицы стихии: огонь всплывает, холод оседает, молния скачет, яд стелется. */
function moteAt(motion: ElementMotion, anchor: BoardPoint, age: number, seed: number, spread: number): BoardPoint {
  const angle = noise(seed * 3.1) * TAU
  const out = spread * (.3 + .7 * noise(seed * 5.7))
  const a = clamp01(age)
  switch (motion) {
    case 'rise': return { x: anchor.x + Math.cos(angle) * out * .6 + Math.sin(a * 9 + seed) * spread * .08, y: anchor.y - a * spread * 1.1 }
    case 'fall': return { x: anchor.x + Math.cos(angle) * out, y: anchor.y + Math.sin(angle) * out * .5 + a * spread * .6 }
    case 'jitter': {
      const step = Math.floor(a * 6)
      return { x: anchor.x + Math.cos(angle) * out * a + signed(step + seed * 9) * spread * .2, y: anchor.y + Math.sin(angle) * out * a + signed(step * 3 + seed) * spread * .2 }
    }
    case 'ripple': return { x: anchor.x + Math.cos(angle) * spread * easeOut(a), y: anchor.y + Math.sin(angle) * spread * easeOut(a) }
    case 'drip': return { x: anchor.x + Math.cos(angle) * out * .5, y: anchor.y + a * a * spread }
    case 'drift': return { x: anchor.x + Math.cos(angle + a * 1.4) * out * (.5 + a), y: anchor.y + Math.sin(angle + a * 1.4) * out * (.5 + a) * .7 }
    case 'pull': return { x: anchor.x + Math.cos(angle + a * 2) * out * (1 - a), y: anchor.y + Math.sin(angle + a * 2) * out * (1 - a) }
    case 'spiral': return { x: anchor.x + Math.cos(angle + a * 7) * out * (.3 + a), y: anchor.y + Math.sin(angle + a * 7) * out * (.3 + a) }
    case 'glint': case 'facet': case 'float': default:
      return { x: anchor.x + Math.cos(angle) * out, y: anchor.y + Math.sin(angle) * out - a * spread * .3 }
  }
}

/** Частица: искра, кристалл или клочок — по стихии. */
function mote(paint: Paint, at: BoardPoint, size: number, alpha: number, seed: number, color = paint.family.palette.body) {
  if (alpha < .03) return
  const { context, family } = paint
  if (family.motion === 'facet' || family.motion === 'fall' || family.matter === 'stone' || family.matter === 'blade') {
    // Грань: ромбик со светлой кромкой (кристалл, осколок, лезвие).
    const turn = noise(seed * 2.3) * TAU
    const points = [0, 1, 2, 3].map((index) => ({
      x: at.x + Math.cos(turn + index * TAU / 4) * size * (index % 2 ? .55 : 1.2),
      y: at.y + Math.sin(turn + index * TAU / 4) * size * (index % 2 ? .55 : 1.2),
    }))
    context.fillStyle = color
    context.globalAlpha = clamp01(alpha * .8)
    context.beginPath()
    context.moveTo(points[0].x, points[0].y)
    for (const point of points.slice(1)) context.lineTo(point.x, point.y)
    context.closePath()
    context.fill()
    glow(paint, at, size * 2.2, family.palette.halo, alpha * .5)
    return
  }
  if (family.motion === 'glint') {
    // Блик: крестик с ореолом.
    polyline(paint, [{ x: at.x - size * 1.6, y: at.y }, { x: at.x + size * 1.6, y: at.y }], size * .35, family.palette.core, alpha)
    polyline(paint, [{ x: at.x, y: at.y - size * 1.6 }, { x: at.x, y: at.y + size * 1.6 }], size * .35, family.palette.core, alpha)
  }
  glow(paint, at, size * 2.4, color, alpha)
}

function burstOfMotes(paint: Paint, anchor: BoardPoint, count: number, age: number, spread: number, strength: number, seed: number) {
  for (let index = 0; index < count; index += 1) {
    const local = (age - noise(index * 1.7 + seed) * .25) / .75
    if (local <= 0 || local >= 1) continue
    const point = moteAt(paint.family.motion, anchor, local, index * .37 + seed, spread)
    mote(paint, point, paint.cell * .045, Math.sin(Math.PI * local) * strength * paint.fade, index + seed)
  }
}

/** След на клетках: мягкие пятна вразброс, по одному на клетку. */
function residue(paint: Paint, cells: readonly BoardPoint[], level: number, limit: number) {
  if (level < .02) return
  const { cell, family } = paint
  const step = Math.max(1, Math.ceil(cells.length / limit))
  for (let index = 0; index < cells.length; index += step) {
    const spot = cells[index]
    const at = { x: (spot.x + .5 + signed(index * 2.9) * .22) * cell, y: (spot.y + .5 + signed(index * 4.1) * .22) * cell }
    glow(paint, at, cell * (.26 + .12 * noise(index * 3.3)), family.palette.residue, level * .55 * (.6 + .4 * noise(index)))
  }
}

// ---------------------------------------------------------------------------
// Формы
// ---------------------------------------------------------------------------

const actorFor = (actors: readonly SpellEffectActor[], id: string | undefined) => (id ? actors.find((actor) => actor.id === id) ?? null : null)

function centerOf(paint: Paint, point: BoardPoint, actor?: SpellEffectActor | null) {
  if (actor?.displayCenter && visiblePoint(paint.scene, actor.displayCenter)) return { x: actor.displayCenter.x * paint.cell, y: actor.displayCenter.y * paint.cell }
  return pointCenter(point, paint.cell, paint.scene, actor)
}

function drawBolt(paint: Paint, cue: Kind<'projectile'>, actors: readonly SpellEffectActor[]) {
  const { from, fromActor, targets } = projectileEndpoints(cue, actors)
  if (!from || !visiblePoint(paint.scene, from)) return
  const shots = projectileVolley(cue, targets, byDetail(paint.detail, 8, 5, 3))
  const { t, cell, family } = paint
  const start = centerOf(paint, from, fromActor)
  const arc = family.motif?.shape === 'shard' ? .045 : family.motion === 'rise' || family.motion === 'drip' || family.motion === 'scatter' ? .5 : .15
  shots.forEach(({ target, lane, lanes }, index) => {
    const shot = targets[target]
    if (!shot || (shot.targetId && !visiblePoint(paint.scene, shot.toActor))
      || !visiblePoint(paint.scene, shot.to) || !trajectoryVisible(paint.scene, from, shot.to, fromActor, shot.toActor)) return
    const miss = targetOutcomeIsMiss(cue, shot.targetId)
    const hit = !miss && targetOutcomeIsConfirmed(cue, shot.targetId)
    let end = centerOf(paint, shot.to, shot.toActor)
    if (miss) end = lerp(start, end, .82)
    const launch = .08 + index * .06, arrival = launch + .27
    const at = (k: number) => {
      const point = lerp(start, end, k)
      point.y -= Math.sin(Math.PI * k) * (arc + .29 * (lane - (lanes - 1) / 2)) * cell
      if (family.motion === 'jitter') { point.x += signed(Math.floor(k * 7) + index) * cell * .12 * Math.sin(Math.PI * k); point.y += signed(Math.floor(k * 7) * 3 + index) * cell * .12 * Math.sin(Math.PI * k) }
      if (family.motion === 'pull' || family.motion === 'spiral') point.x += Math.sin(k * TAU * 1.5 + index) * cell * .2 * Math.sin(Math.PI * k)
      return point
    }
    if (t < launch) glow(paint, start, cell * .22 * smoothstep(0, launch, t), family.palette.body, .8)
    const k = clamp01((t - launch) / (arrival - launch))
    if (cue.spellId === 'ice-knife') {
      const age = (t - arrival) / (1 - arrival)
      if (age < 0) drawComet(paint, at, k, miss ? smoothstep(.7, 1, k) : 0, index, 'frost')
      else if (!miss) drawShatteredIce(paint, end, age, hit)
      return
    }
    if (t >= launch && k < 1) {
      const fade = miss ? 1 - smoothstep(.8, 1, k) : 1
      const tail = Array.from({ length: 8 }, (_, piece) => at(Math.max(0, k - piece * .045)))
      polyline(paint, tail, cell * .07, family.palette.body, .75 * fade)
      if (family.motif?.shape === 'shard') {
        const head = at(k), base = at(Math.max(0, k - .14))
        const angle = Math.atan2(head.y - base.y, head.x - base.x)
        const width = cell * (family.motif.count === 1 ? .13 : .07)
        const wing = (side: number) => ({
          x: base.x + side * width * Math.sin(angle), y: base.y - side * width * Math.cos(angle),
        })
        polyline(paint, [wing(-1), head, wing(1)], cell * .034, family.palette.core, .86 * fade)
      }
      glow(paint, at(k), cell * .3, family.palette.body, .95 * fade)
      glow(paint, at(k), cell * .1, family.palette.core, fade)
      for (let grain = 0; grain < 4; grain += 1) {
        const born = (grain + .5) / 4 * k
        mote(paint, moteAt(family.motion, at(born), (k - born) * 2, grain + index, cell * .25), cell * .035, (1 - (k - born) * 2) * .8, grain)
      }
    }
    if (miss) return
    const struck = (t - arrival) / .22
    if (struck >= 0 && struck < 1) {
      const strength = hit ? 1 : .6
      ring(paint, end, cell * (.15 + .5 * easeOut(struck)) * strength, cell * .05, family.palette.halo, (1 - struck) * strength)
      if (hit) glow(paint, end, cell * (.3 + .25 * easeOut(struck)), family.palette.core, 1 - struck)
    }
    if (!lane && struck >= 0) drawMotif(paint, end, .17 + .83 * (t - arrival) / (1 - arrival), cell, Math.atan2(end.y - start.y, end.x - start.x))
    burstOfMotes(paint, end, byDetail(paint.detail, 10, 6, 3), (t - arrival) / .45, cell * .5, hit ? 1 : .7, index * 5)
    if (t > arrival) glow(paint, end, cell * .32, family.palette.residue, .35 * smoothstep(arrival, arrival + .1, t) * paint.fade)
  })
}

function drawRay(paint: Paint, cue: Kind<'beam'>, actors: readonly SpellEffectActor[]) {
  const segments = visibleSpellBeamSegments(paint.scene, cue, actors)
  const { t, cell, family } = paint
  segments.forEach((segment, index) => {
    if (!segment.from.point || !segment.to.point) return
    const from = centerOf(paint, segment.from.point, segment.from.actor)
    const target = centerOf(paint, segment.to.point, segment.to.actor)
    const miss = targetOutcomeIsMiss(cue, segment.to.targetId)
    const to = miss ? lerp(from, target, .82) : target
    const start = .18 + index * .05
    const grow = smoothstep(start, start + .08, t)
    const hold = 1 - smoothstep(.72, .88, t)
    if (grow <= 0) { glow(paint, from, cell * .25 * smoothstep(0, start, t), family.palette.body, .7); return }
    const reach = lerp(from, to, grow)
    if (family.element === 'lightning') {
      drawLightningArc(paint, from, reach, t, hold, index, grow === 1 && !miss, Boolean(cue.chain))
      if (!cue.chain && grow === 1 && !miss) drawMotif(paint, to, (t - start - .08) / (1 - start - .08))
      return
    }
    const path = [from, reach]
    const breathe = 1 + .2 * Math.sin(t * 60 + index)
    polyline(paint, path, cell * .12 * breathe, family.palette.body, .7 * hold)
    polyline(paint, path, cell * .04, family.palette.core, .95 * hold)
    // Витки бегут по лучу к цели.
    for (let knot = 0; knot < 4; knot += 1) {
      const along = (t * 3 + knot / 4) % 1
      if (along > grow) continue
      glow(paint, lerp(from, to, along), cell * .16, family.palette.halo, .7 * hold)
    }
    if (grow >= 1 && !miss) {
      const contact = smoothstep(start + .08, start + .14, t)
      drawMotif(paint, to, (t - start - .08) / (1 - start - .08), cell, Math.atan2(to.y - from.y, to.x - from.x))
      glow(paint, to, cell * (.3 + .1 * Math.sin(t * 40)), family.palette.core, contact * hold)
      burstOfMotes(paint, to, byDetail(paint.detail, 8, 5, 3), (t - start - .1) / .6, cell * .45, .9, index * 3)
      glow(paint, to, cell * .34, family.palette.residue, .3 * paint.fade * (1 - hold * .5))
    }
  })
}

type Area = { cells: readonly BoardPoint[]; center: BoardPoint; radius: number }

function areaOf(paint: Paint, cue: Kind<'burst'>, actors: readonly SpellEffectActor[], cells?: readonly BoardPoint[]): Area | null {
  const list = cells ?? spellBurstCells(paint.scene.map, cue, actors)
  if (!list.length) return null
  let sumX = 0, sumY = 0
  for (const spot of list) { sumX += spot.x + .5; sumY += spot.y + .5 }
  const cx = sumX / list.length, cy = sumY / list.length
  const radius = list.reduce((maximum, spot) => Math.max(maximum, Math.hypot(spot.x + .5 - cx, spot.y + .5 - cy) + .5), .5)
  return { cells: list, center: { x: cx * paint.cell, y: cy * paint.cell }, radius: radius * paint.cell }
}

function drawBlast(paint: Paint, area: Area) {
  const { t, cell, family, detail } = paint
  const cloudy = family.motion === 'drift' || family.matter === 'swarm'
  // Стягивание частиц к середине — замах.
  const gather = byDetail(detail, 12, 8, 4)
  for (let index = 0; index < gather; index += 1) {
    const age = (t - .04 - index * .006) / .3
    if (age <= 0 || age >= 1) continue
    const angle = index / gather * TAU + noise(index) * .6
    const radius = area.radius * (1 - easeOut(age)) * .9
    mote(paint, { x: area.center.x + Math.cos(angle) * radius, y: area.center.y + Math.sin(angle) * radius }, cell * .04, Math.sin(Math.PI * age) ** .5, index)
  }
  const bang = bell(t, .38, .07)
  glow(paint, area.center, cell * (.3 + (cloudy ? .5 : .8) * bang) + area.radius * .3 * smoothstep(.34, .5, t), family.palette.body, (cloudy ? .45 : .8) * Math.max(bang, .5 * smoothstep(.3, .4, t) * (1 - smoothstep(.55, .78, t))))
  if (!cloudy) glow(paint, area.center, cell * .35 * bang, family.palette.core, bang)
  const front = easeOut((t - .36) / .3)
  if (t > .36) ring(paint, area.center, area.radius * (.2 + .85 * front), cell * .08, family.palette.halo, .8 * (1 - front * .7) * (1 - smoothstep(.7, .85, t)))
  burstOfMotes(paint, area.center, byDetail(detail, 20, 12, 6), (t - .38) / .5, area.radius * .9, 1, 11)
  residue(paint, area.cells, smoothstep(.4, .5, t) * paint.fade, byDetail(detail, 28, 18, 10))
}

function drawCone(paint: Paint, area: Area, origin: BoardPoint | null) {
  const { t, cell, family, detail } = paint
  const from = origin ?? area.center
  const reach = Math.max(cell, ...area.cells.map((spot) => Math.hypot((spot.x + .5) * cell - from.x, (spot.y + .5) * cell - from.y)))
  const heading = Math.atan2(area.center.y - from.y, area.center.x - from.x)
  const spread = Math.min(1.2, Math.max(.4, Math.asin(Math.min(1, area.radius / Math.max(cell, reach)))))
  glow(paint, from, cell * .3 * smoothstep(0, .12, t) * (1 - smoothstep(.2, .32, t)), family.palette.core, .9)
  const run = easeOut((t - .16) / .4)
  const fade = 1 - smoothstep(.62, .82, t)
  // Фронт веером: три дуги разной дальности бегут от рук.
  for (let wave = 0; wave < 3; wave += 1) {
    const r = reach * clamp01(run - wave * .12)
    if (r <= cell * .2) continue
    ring(paint, from, r, cell * (.09 - wave * .02), wave ? family.palette.halo : family.palette.body, fade * (1 - wave * .25), heading - spread, heading + spread)
  }
  polyline(paint, [from, { x: from.x + Math.cos(heading - spread) * reach * run, y: from.y + Math.sin(heading - spread) * reach * run }], cell * .03, family.palette.halo, .5 * fade)
  polyline(paint, [from, { x: from.x + Math.cos(heading + spread) * reach * run, y: from.y + Math.sin(heading + spread) * reach * run }], cell * .03, family.palette.halo, .5 * fade)
  const grains = byDetail(detail, 18, 12, 6)
  for (let index = 0; index < grains; index += 1) {
    const angle = heading + signed(index * 3.3) * spread
    const along = clamp01(run - noise(index * 1.9) * .3) * reach
    if (along <= 0) continue
    const point = moteAt(family.motion, { x: from.x + Math.cos(angle) * along, y: from.y + Math.sin(angle) * along }, (t - .2) * 1.5, index, cell * .3)
    mote(paint, point, cell * .04, fade * .9, index)
  }
  residue(paint, area.cells, smoothstep(.34, .45, t) * paint.fade, byDetail(detail, 24, 16, 8))
}

function drawLine(paint: Paint, area: Area, origin: BoardPoint | null) {
  const { t, cell, family, detail } = paint
  const from = origin ?? area.center
  const ordered = [...area.cells].sort((a, b) => Math.hypot(a.x - from.x / cell, a.y - from.y / cell) - Math.hypot(b.x - from.x / cell, b.y - from.y / cell))
  const last = ordered[ordered.length - 1]
  const end = { x: (last.x + .5) * cell, y: (last.y + .5) * cell }
  const run = easeOut((t - .12) / .3)
  const hold = 1 - smoothstep(.66, .86, t)
  const head = lerp(from, end, run)
  polyline(paint, [from, head], cell * .16, family.palette.body, .7 * hold)
  polyline(paint, [from, head], cell * .05, family.palette.core, .95 * hold)
  if (run > 0 && run < 1) glow(paint, head, cell * .4, family.palette.core, .9)
  const grains = byDetail(detail, 16, 10, 5)
  for (let index = 0; index < grains; index += 1) {
    const along = (index + .5) / grains
    if (along > run) continue
    mote(paint, moteAt(family.motion, lerp(from, end, along), (t - .12 - along * .3) * 2, index, cell * .35), cell * .04, hold * .9, index)
  }
  residue(paint, ordered.filter((_, index) => index / ordered.length <= run), smoothstep(.3, .4, t) * paint.fade, byDetail(detail, 20, 14, 8))
}

function drawField(paint: Paint, area: Area) {
  const { t, cell, family, detail } = paint
  const draw = smoothstep(.12, .42, t)
  ring(paint, area.center, area.radius * (1.06 - .06 * draw), cell * .06, family.palette.body, .75 * paint.fade * (.8 + .2 * Math.sin(t * 18)), -Math.PI / 2, -Math.PI / 2 + TAU * draw)
  const sweep = clamp01((t - .3) / .45)
  if (sweep > 0 && sweep < 1) ring(paint, area.center, area.radius * (1 - .85 * easeOut(sweep)), cell * .05, family.palette.halo, .6 * Math.sin(Math.PI * sweep))
  const settle = byDetail(detail, 24, 14, 7)
  for (let index = 0; index < settle; index += 1) {
    const spot = area.cells[(index * 7) % area.cells.length]
    const born = .08 + noise(index * 3.9) * .3
    const age = (t - born) / .55
    if (age <= 0 || age >= 1) continue
    const anchor = { x: (spot.x + .5 + signed(index) * .3) * cell, y: (spot.y + .5 + signed(index * 2) * .3) * cell }
    const point = moteAt(family.motion, anchor, age * .4, index, cell * .3)
    point.y -= cell * .8 * (1 - easeOut(Math.min(1, age * 1.6)))
    mote(paint, point, cell * .045, Math.sin(Math.PI * age) ** .4 * paint.fade, index)
  }
  residue(paint, area.cells, smoothstep(.3, .5, t) * paint.fade, byDetail(detail, 30, 18, 10))
}

function drawColumn(paint: Paint, area: Area) {
  const { t, cell, family } = paint
  // Сверху вниз: кольца сходятся к середине, затем удар светом и круг на полу.
  for (let index = 0; index < 3; index += 1) {
    const k = clamp01((t - .08 - index * .06) / .26)
    if (k <= 0 || k >= 1) continue
    ring(paint, area.center, area.radius * (1.3 - k), cell * .05, family.palette.halo, Math.sin(Math.PI * k) * .8)
  }
  const strike = bell(t, .38, .06)
  glow(paint, area.center, area.radius * (.5 + .4 * strike), family.palette.body, .6 * strike + .35 * smoothstep(.36, .44, t) * (1 - smoothstep(.62, .84, t)))
  glow(paint, area.center, cell * .4, family.palette.core, strike)
  ring(paint, area.center, area.radius, cell * .07, family.palette.body, .8 * smoothstep(.34, .42, t) * paint.fade)
  burstOfMotes(paint, area.center, byDetail(paint.detail, 16, 10, 5), (t - .38) / .5, area.radius, 1, 7)
  residue(paint, area.cells, smoothstep(.38, .46, t) * paint.fade, byDetail(paint.detail, 24, 16, 8))
}

function drawAura(paint: Paint, cue: Kind<'aura'>, actors: readonly SpellEffectActor[]) {
  const owner = actorFor(actors, cue.actorId)
  if (!owner || !visiblePoint(paint.scene, owner)) return
  const { t, cell, family, detail } = paint
  const center = centerOf(paint, owner, owner)
  const radius = Math.max(1, (Number(cue.radiusFeet) || 10) / 5) * cell + cell * .5
  const spread = easeOut((t - .1) / .4)
  drawMotif(paint, center, t, Math.min(cell * 2.8, radius * .62))
  ring(paint, center, radius * spread, cell * .08, family.palette.body, .8 * (1 - spread * .4) * paint.fade)
  ring(paint, center, radius * .5 * spread, cell * .04, family.palette.halo, .5 * paint.fade)
  const orbit = byDetail(detail, 12, 8, 4)
  for (let index = 0; index < orbit; index += 1) {
    const angle = index / orbit * TAU + t * 4
    const r = radius * spread * (.7 + .25 * noise(index))
    mote(paint, { x: center.x + Math.cos(angle) * r, y: center.y + Math.sin(angle) * r }, cell * .045, .9 * paint.fade * smoothstep(.12, .3, t), index)
  }
  glow(paint, center, cell * .45, family.palette.residue, .4 * smoothstep(.2, .4, t) * paint.fade)
}

type ChannelTarget = { center: BoardPoint; actor?: SpellEffectActor }

function channelTargets(paint: Paint, cue: Kind<'channel'>, actors: readonly SpellEffectActor[], limit: number): ChannelTarget[] {
  const result: ChannelTarget[] = []
  const ids = spellChannelTargetIds(cue)
  const ground = cue.channelType === 'summon' || paint.family.form === 'summon' || (!cue.targetId && !cue.targetIds?.length)
  if (cue.position && ground) {
    if (visiblePoint(paint.scene, cue.position) && !targetOutcomeIsMiss(cue, cue.targetId)) {
      result.push({ center: pointCenter(cue.position, paint.cell, paint.scene) })
    }
    return result
  }
  for (const id of ids) {
    if (result.length >= limit) break
    if (targetOutcomeIsMiss(cue, id)) continue
    const actor = actorFor(actors, id)
    if (actor && visiblePoint(paint.scene, actor)) result.push({ center: centerOf(paint, actor, actor), actor })
  }
  return result
}

function drawChannelForm(paint: Paint, cue: Kind<'channel'>, actors: readonly SpellEffectActor[]) {
  const { family, cell, detail } = paint
  const t = paint.t
  const caster = actorFor(actors, cue.actorId)
  const casterCenter = caster && visiblePoint(paint.scene, caster) ? centerOf(paint, caster, caster) : null
  if (family.form === 'teleport') {
    if (targetOutcomeIsMiss(cue, cue.targetId)) return
    const to = cue.position ? visiblePoint(paint.scene, cue.position) ? pointCenter(cue.position, cell, paint.scene) : null : casterCenter
    if ((cue.from && !visiblePoint(paint.scene, cue.from)) || !to) return
    const from = cue.from ? pointCenter(cue.from, cell, paint.scene) : null
    if (from) {
      drawMotif(paint, from, to ? t / .53 : t)
      const fold = smoothstep(.22, .42, t)
      ring(paint, from, cell * (.8 - .7 * fold), cell * .06, family.palette.body, (1 - smoothstep(.45, .55, t)) * .9)
      glow(paint, from, cell * .58 * bell(t, .4, .07), family.palette.core, .88)
    }
    if (to) {
      drawMotif(paint, to, from ? (t - .47) / .53 : t)
      const open = smoothstep(from ? .46 : .08, .68, t)
      ring(paint, to, cell * (.1 + .7 * open), cell * .06, family.palette.body, open * paint.fade)
      glow(paint, to, cell * .62 * bell(t, from ? .784 : .72, .08), family.palette.core, .93)
      burstOfMotes(paint, to, byDetail(detail, 10, 6, 3), (t - .48) / .5, cell * .6, 1, 3)
      glow(paint, to, cell * .4, family.palette.residue, .35 * open * paint.fade)
    }
    return
  }
  const targets = channelTargets(paint, cue, actors, 6)
  targets.forEach((target, index) => {
    const at = target.center
    const source = caster && casterCenter && target.actor && trajectoryVisible(paint.scene, caster, target.actor, caster, target.actor) ? casterCenter : null
    const delay = index * .04
    const local = t - delay
    const fade = paint.fade
    if (cue.spellId === 'fly') {
      drawFlightWings(paint, at, local / (1 - delay))
      return
    }
    drawMotif(paint, at, local / (1 - delay), cell, source ? Math.atan2(at.y - source.y, at.x - source.x) : undefined)
    switch (family.form) {
      case 'touch': case 'strike': {
        // Касание: рука → цель короткой дугой; удар по цели: витки сходятся на голове.
        if (family.form === 'touch' && source) {
          const reach = smoothstep(.1, .3, local)
          polyline(paint, [source, lerp(source, at, reach)], cell * .07, family.palette.body, .8 * (1 - smoothstep(.45, .6, local)))
        } else {
          for (let swirl = 0; swirl < 3; swirl += 1) {
            const k = clamp01((local - .12 - swirl * .05) / .26)
            if (k <= 0 || k >= 1) continue
            ring(paint, at, cell * (.9 - .7 * k), cell * .04, family.palette.halo, Math.sin(Math.PI * k), swirl * 2 + k * 6, swirl * 2 + k * 6 + Math.PI * 1.2)
          }
        }
        const contact = bell(local, .4, .06)
        glow(paint, at, cell * (.3 + .25 * contact), family.palette.core, contact)
        if (local > .36) ring(paint, at, cell * (.2 + .5 * easeOut((local - .36) / .3)), cell * .05, family.palette.body, (1 - smoothstep(.36, .7, local)) * .9)
        burstOfMotes(paint, at, byDetail(detail, 10, 6, 3), (local - .38) / .5, cell * .5, 1, index * 7)
        glow(paint, at, cell * .34, family.palette.residue, .35 * smoothstep(.4, .5, local) * fade)
        break
      }
      case 'heal': {
        ring(paint, at, cell * (.2 + .35 * easeOut((local - .2) / .3)), cell * .05, family.palette.body, .8 * smoothstep(.15, .3, local) * fade)
        for (let grain = 0; grain < byDetail(detail, 10, 6, 3); grain += 1) {
          const age = ((local - .2) * 1.4 + noise(grain * 3.1)) % 1
          if (local < .2) continue
          const point = { x: at.x + signed(grain * 5.1) * cell * .35, y: at.y + cell * .3 - age * cell * .8 }
          mote(paint, point, cell * .04, Math.sin(Math.PI * age) * fade, grain, family.palette.core)
        }
        glow(paint, at, cell * .5, family.palette.body, .45 * bell(local, .45, .12) + .2 * fade * smoothstep(.3, .5, local))
        break
      }
      case 'ward': {
        // Оберег: шестигранник поворачивается и встаёт вокруг цели.
        const rise = easeOut((local - .15) / .3)
        const turn = local * 2
        const r = cell * (.7 - .15 * rise)
        const hex = Array.from({ length: 6 }, (_, side) => ({ x: at.x + Math.cos(turn + side * TAU / 6) * r, y: at.y + Math.sin(turn + side * TAU / 6) * r }))
        polyline(paint, hex, cell * .05, family.palette.body, .85 * rise * fade, true)
        for (let glint = 0; glint < 3; glint += 1) {
          const k = (local * 2 + glint / 3) % 1
          glow(paint, lerp(hex[glint * 2], hex[(glint * 2 + 1) % 6], k), cell * .1, family.palette.core, .8 * rise * fade)
        }
        glow(paint, at, cell * .5, family.palette.residue, .25 * rise * fade)
        break
      }
      case 'empower': {
        const open = smoothstep(.05, .34, local)
        ring(paint, at, cell * .46, cell * .029, family.palette.body, .7 * open * fade)
        for (const side of [-1, 1]) {
          ribbon(paint, u => {
            const angle = local * 6 + u * 4.3
            return {
              x: at.x + side * (.72 - .21 * u) * Math.cos(angle) * cell,
              y: at.y + cell * (.54 - u * open * 1.47 + side * Math.sin(angle) * .19),
            }
          }, u => Math.sin(Math.PI * u) * cell * .034, family.palette.body, .66 * open * fade)
        }
        const count = byDetail(detail, 14, 9, 5)
        for (let grain = 0; grain < count; grain += 1) {
          const k = ((local - .15) * 1.2 + grain / count) % 1
          if (local < .15) continue
          const angle = k * TAU * 1.5 + (grain % 2) * Math.PI
          const point = { x: at.x + Math.cos(angle) * cell * .45, y: at.y + Math.sin(angle) * cell * .2 + cell * .3 - k * cell * .7 }
          mote(paint, point, cell * .04, Math.sin(Math.PI * k) * fade, grain)
        }
        glow(paint, at, cell * .45, family.palette.residue, .3 * smoothstep(.3, .5, local) * fade)
        break
      }
      case 'hex': {
        // Сковывание: печать над целью, три кольца сжимаются оковами.
        const mark = bell(local, .18, .07)
        ring(paint, { x: at.x, y: at.y - cell * .45 }, cell * (.12 + .1 * mark), cell * .04, family.palette.core, mark)
        for (let band = 0; band < 3; band += 1) {
          const k = easeOut((local - .2 - band * .07) / .38)
          if (k <= 0) continue
          ring(paint, at, cell * (.8 - .45 * k + band * .06), cell * .045, family.palette.body, (.5 + .5 * k) * fade)
        }
        glow(paint, at, cell * .4, family.palette.residue, .25 * smoothstep(.35, .55, local) * fade)
        break
      }
      case 'charm': {
        // Чары: нить от заклинателя к цели и тающие витки вокруг головы.
        if (source) {
          const reach = smoothstep(.12, .4, local)
          const mid = lerp(source, at, .5)
          mid.y -= cell * .6
          const curve = Array.from({ length: 10 }, (_, piece) => {
            const k = piece / 9 * reach
            const a = lerp(source, mid, k), b = lerp(mid, at, k)
            return lerp(a, b, k)
          })
          polyline(paint, curve, cell * .04, family.palette.body, .8 * (1 - smoothstep(.6, .8, local)))
        }
        for (let swirl = 0; swirl < 2; swirl += 1) {
          const k = smoothstep(.35, .55, local)
          ring(paint, { x: at.x, y: at.y - cell * .35 }, cell * (.18 + swirl * .1), cell * .035, family.palette.halo, k * fade, local * 6 + swirl * 2, local * 6 + swirl * 2 + Math.PI * 1.4)
        }
        burstOfMotes(paint, { x: at.x, y: at.y - cell * .3 }, byDetail(detail, 8, 5, 3), (local - .4) / .55, cell * .4, .9, index)
        break
      }
      case 'fear': {
        // Страх: шипы наружу из цели, два удара сердца кольцом.
        const thrust = easeOut((local - .2) / .14)
        const reach = thrust * (1 - .5 * smoothstep(.6, .82, local)) * fade
        const spikes = byDetail(detail, 9, 7, 5)
        for (let spike = 0; spike < spikes; spike += 1) {
          if (reach <= .02) break
          const angle = spike / spikes * TAU + index
          const length = cell * (.45 + .25 * noise(spike * 3.7)) * reach * (1 + .1 * Math.sin(local * 70 + spike))
          polyline(paint, [at, { x: at.x + Math.cos(angle) * length, y: at.y + Math.sin(angle) * length }], cell * .04, family.palette.halo, .9 * fade)
        }
        // До удара кольцо тревоги сжимается к цели.
        const creep = clamp01((local - .04) / .22)
        if (creep > 0 && creep < 1) ring(paint, at, cell * (1 - .45 * creep), cell * .04, family.palette.halo, Math.sin(Math.PI * creep) * .7)
        const beat = Math.max(bell(local, .32, .04), bell(local, .5, .04))
        ring(paint, at, cell * (.6 - .2 * beat), cell * .05, family.palette.body, beat)
        break
      }
      case 'summon': {
        // Призыв: круг чертится по дуге, засечки-руны, частицы поднимаются.
        const draw = smoothstep(.1, .4, local)
        ring(paint, at, cell * .7, cell * .05, family.palette.body, .9 * fade, -Math.PI / 2, -Math.PI / 2 + TAU * draw)
        for (let tick = 0; tick < 8; tick += 1) {
          if (tick / 8 > draw) continue
          const angle = -Math.PI / 2 + tick / 8 * TAU
          polyline(paint, [{ x: at.x + Math.cos(angle) * cell * .55, y: at.y + Math.sin(angle) * cell * .55 }, { x: at.x + Math.cos(angle) * cell * .8, y: at.y + Math.sin(angle) * cell * .8 }], cell * .03, family.palette.halo, .8 * fade)
        }
        glow(paint, at, cell * .6, family.palette.core, .8 * bell(local, .45, .07))
        burstOfMotes(paint, at, byDetail(detail, 10, 6, 3), (local - .4) / .55, cell * .6, 1, 9)
        break
      }
      default: {
        // Знак: вращающийся круг с засечками вокруг цели.
        const open = easeOut((local - .1) / .3)
        const turn = local * 3
        ring(paint, at, cell * .65 * open, cell * .04, family.palette.body, .85 * fade)
        ring(paint, at, cell * .45 * open, cell * .03, family.palette.halo, .7 * fade, turn, turn + Math.PI * 1.5)
        for (let tick = 0; tick < 6; tick += 1) {
          const angle = turn * -1 + tick / 6 * TAU
          glow(paint, { x: at.x + Math.cos(angle) * cell * .65 * open, y: at.y + Math.sin(angle) * cell * .65 * open }, cell * .08, family.palette.core, .8 * open * fade)
        }
      }
    }
  })
}

// ---------------------------------------------------------------------------
// Вход
// ---------------------------------------------------------------------------

/**
 * Рисует семейный вид заклинания. Возвращает `false`, если у заклинания нет
 * семейства (авторский эффект, особая прежняя форма, аура концентрации).
 */
export function drawFamilySpellLook2D(
  context: BoardContext2D, scene: BoardScene, input: SpellEffectRenderInput,
  detail: SpellEffectDetail, burstCells?: readonly BoardPoint[],
): boolean {
  const { cue, actors } = input
  // Авторский плоский вид (сорок заклинаний стенда) выше семейства;
  // такт без заклинания (зелье, способность) рисуется прежним путём.
  const spellId = spellIdFromEffect(cue.spellId)
  if (!spellId || hasAuthoredSpellLook(spellId)) return false
  const family = spellFamilyOf(cue)
  if (!family) return false
  const still = cue.motion === 'reduced' || (input.reducedMotion ?? systemPrefersReducedMotion())
  // Без движения показываем кадр удара: форма читается без анимации.
  const progress = clamp01(Number(input.progress) || 0)
  const t = family.form === 'teleport' ? (still ? .74 : progress) : (still ? .5 : familyBeat(progress))
  if (!still && (t <= 0 || t >= 1)) return true
  const paint: Paint = { context, scene, family, cell: scene.cellSize, t, detail, fade: still ? 1 : 1 - smoothstep(.84, 1, t) }
  context.save()
  context.setLineDash([])
  context.lineCap = 'round'
  context.globalCompositeOperation = 'lighter'
  if (cue.kind !== 'burst') {
    // Учитываем только получателей этой реплики. Поле с тысячами клеток
    // не нужно обходить целиком ради короткого росчерка.
    const ids = new Set(cue.kind === 'aura' ? [] : cue.targetIds)
    if (cue.actorId) ids.add(cue.actorId)
    if (cue.kind === 'channel' && cue.targetId) ids.add(cue.targetId)
    if (cue.kind === 'projectile') for (const id of cue.projectileTargetIds ?? []) ids.add(id)
    const points = actors.filter(actor => ids.has(actor.id)).map(actor => centerOf(paint, actor, actor))
    if (cue.kind !== 'aura') {
      const ends = cue.kind === 'beam' ? cue.points ?? [] : [cue.kind === 'channel' ? cue.position : cue.to]
      for (const point of [cue.from, ...ends]) if (point) points.push(pointCenter(point, paint.cell))
    }
    if (points.length) {
      const xs = points.map(p => p.x), ys = points.map(p => p.y)
      const pad = cue.kind === 'aura' ? Math.max(5, (Number(cue.radiusFeet) || 10) / 5 + 1) : 2.6
      clipLight(paint, { x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }, pad)
    }
  }
  if (cue.kind === 'projectile') drawBolt(paint, cue, actors)
  else if (cue.kind === 'beam') drawRay(paint, cue, actors)
  else if (cue.kind === 'aura') drawAura(paint, cue, actors)
  else if (cue.kind === 'channel') drawChannelForm(paint, cue, actors)
  else {
    const area = areaOf(paint, cue, actors, burstCells)
    if (area) {
      const caster = actorFor(actors, cue.actorId)
      const start = cue.origin ?? caster
      const origin = start && visiblePoint(scene, start) ? centerOf(paint, start, cue.origin ? null : caster) : null
      // Контур один для всех слоёв. Вырезы в области, в том числе из-за
      // тумана войны, остаются пустыми даже во время расширения волны.
      context.beginPath()
      for (const { x, y } of area.cells) {
        const left = x * paint.cell, top = y * paint.cell
        context.moveTo(left, top)
        context.lineTo(left + paint.cell, top)
        context.lineTo(left + paint.cell, top + paint.cell)
        context.lineTo(left, top + paint.cell)
        context.closePath()
      }
      context.clip()
      if (family.form === 'cone') drawCone(paint, area, origin)
      else if (family.form === 'line') drawLine(paint, area, origin)
      else if (family.form === 'column') drawColumn(paint, area)
      else if (family.form === 'field') drawField(paint, area)
      else drawBlast(paint, area)
      const span = Math.max(.74 * paint.cell, Math.min(2.6 * paint.cell, area.radius * .76))
      const heading = origin ? Math.atan2(area.center.y - origin.y, area.center.x - origin.x) : undefined
      drawMotif(paint, area.center, t, span, heading)
    }
  }
  context.restore()
  // Отсутствие видимой цели уже учтено. Повторный рендер запасным путём
  // мог бы вернуть эффект на заклинателя или на скрытую цель.
  return true
}
