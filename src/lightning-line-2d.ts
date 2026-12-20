/**
 * Линия-разряд на плоской доске: «Молния» и дыхание молнией (синий и бронзовый
 * дракон, драконорождённый).
 *
 * Приём «Огненного шара», а не наклейки: светящаяся ломаная вдоль оси линии —
 * ослепительно-белое ядро, голубое тело и широкий ореол, сложенные режимом
 * `lighter` поверх доски. Ось идёт от клетки заклинателя к концу полосы под
 * любым углом (линия «от себя» в любом направлении), а не по клеткам.
 * За показ разряд мерцает несколькими вспышками, и каждая вспышка — новая
 * форма из сида такта: те же такт и вспышка всегда дают ту же ломаную.
 * Пол вдоль полосы коротко светится, на задетых целях — искры, затем быстрое
 * затухание. Плиток на клетку и значков нет.
 *
 * Без движения (reduced motion) — один неподвижный кадр без мерцания и искр;
 * на `minimal` — одна мягкая вспышка одной формы.
 */

import type { BoardContext2D, BoardScene } from './board-render'
import type { BoardPoint, SpellAnimationCue } from './combat-animation'
import { glint, glowSpot, paintPath, type LightBrush } from './spell-light-2d'
import { revealedAt } from './tactical-map-client'
import { actorFootprintCells } from './tactical-ui'
import {
  pointCenter, spellBurstCells, systemPrefersReducedMotion,
  type SpellEffectActor, type SpellEffectDetail, type SpellEffectRenderInput,
} from './spell-effects'

type Burst = Extract<SpellAnimationCue, { kind: 'burst' }>
type Point = { x: number; y: number }

const TAU = Math.PI * 2
const CORE = '#ffffff'
const BODY = '#a8dcff'
const HALO = '#4a86ff'
const FLOOR = '#3d78ff'

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

/** Линия молнии: заклинание «Молния» или любая линия урона электричеством. */
export function isLightningLineCue(cue: SpellAnimationCue, family?: string): boolean {
  return cue.kind === 'burst' && cue.shape === 'line'
    && (cue.spellId === 'lightning-bolt' || String(cue.damageType ?? '').toLowerCase() === 'lightning' || family === 'lightning')
}

function hashSeed(text: string) {
  let value = 2166136261
  for (const character of text) value = Math.imul(value ^ character.charCodeAt(0), 16777619) >>> 0
  return value
}

/** Детерминированный поток чисел [0, 1) от сида (mulberry32). */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type LightningAxis = {
  /** Точка у рук заклинателя, откуда бьёт разряд. */
  start: Point
  /** Конец полосы на оси. */
  end: Point
  /** Единичное направление оси и нормаль к ней. */
  direction: Point
  normal: Point
  length: number
}

/**
 * Ось линии в пикселях доски: от центра клетки заклинателя через центр
 * клетки прицела (как серверный `self_line_cells`) до дальней клетки полосы.
 * Линия, оборванная преградой, кончается на последней задетой клетке.
 */
export function lightningLineAxis(
  scene: BoardScene,
  cue: Burst,
  actors: readonly SpellEffectActor[],
  cells: readonly BoardPoint[],
): LightningAxis | null {
  const cell = scene.cellSize
  const caster = cue.actorId ? actors.find(({ id }) => id === cue.actorId) ?? null : null
  const anchor = cue.origin ?? (caster ? { x: caster.x, y: caster.y } : cells[0])
  if (!anchor) return null
  const origin = { x: (anchor.x + .5) * cell, y: (anchor.y + .5) * cell }
  const toward = cue.center && (cue.center.x !== anchor.x || cue.center.y !== anchor.y)
    ? cue.center
    : cells.reduce<BoardPoint | null>((farthest, spot) => (
      !farthest || Math.hypot(spot.x - anchor.x, spot.y - anchor.y) > Math.hypot(farthest.x - anchor.x, farthest.y - anchor.y) ? spot : farthest
    ), null)
  if (!toward || (toward.x === anchor.x && toward.y === anchor.y)) return null
  const dx = toward.x - anchor.x, dy = toward.y - anchor.y
  const norm = Math.hypot(dx, dy)
  const direction = { x: dx / norm, y: dy / norm }
  const normal = { x: -direction.y, y: direction.x }
  let reach = 0
  for (const spot of cells) {
    reach = Math.max(reach, ((spot.x + .5) * cell - origin.x) * direction.x + ((spot.y + .5) * cell - origin.y) * direction.y)
  }
  if (!cells.length) reach = Math.max(1, Math.floor((Number(cue.sizeFeet) || 5) / 5)) * cell
  // Дальний край последней клетки, а не её центр: разряд добегает до конца полосы.
  reach += cell * .45
  const hand = cell * .36
  if (reach <= hand + cell * .2) return null
  return {
    start: { x: origin.x + direction.x * hand, y: origin.y + direction.y * hand },
    end: { x: origin.x + direction.x * reach, y: origin.y + direction.y * reach },
    direction,
    normal,
    length: reach - hand,
  }
}

/**
 * Ломаная одной вспышки: смещение середин отрезков поперёк оси с убывающим
 * размахом. Ствол держится в полосе (±половина клетки), у рук — почти прямо.
 */
export function lightningBoltPath(axis: LightningAxis, cell: number, seed: number): Point[] {
  const next = random(seed)
  const pieces = Math.max(4, Math.min(64, 2 ** Math.ceil(Math.log2(Math.max(4, axis.length / (cell * .3))))))
  const offsets = new Array<number>(pieces + 1).fill(0)
  offsets[pieces] = (next() * 2 - 1) * cell * .22
  let span = pieces
  let amplitude = Math.min(cell * .6, axis.length * .15)
  while (span > 1) {
    const half = span / 2
    for (let index = half; index < pieces; index += span) {
      const middle = (offsets[index - half] + offsets[index + half]) / 2 + (next() * 2 - 1) * amplitude
      offsets[index] = Math.max(-cell * .48, Math.min(cell * .48, middle))
    }
    span = half
    amplitude *= .62
  }
  return offsets.map((offset, index) => {
    const along = index / pieces
    const taper = Math.min(1, along * axis.length / (cell * .7))
    const distance = along * axis.length
    return {
      x: axis.start.x + axis.direction.x * distance + axis.normal.x * offset * taper,
      y: axis.start.y + axis.direction.y * distance + axis.normal.y * offset * taper,
    }
  })
}

/** Отростки: короткие ломаные вперёд и вбок от точек ствола. */
export function lightningBranches(axis: LightningAxis, trunk: readonly Point[], cell: number, seed: number, count: number): Point[][] {
  const next = random(seed ^ 0x9e3779b9)
  const branches: Point[][] = []
  for (let index = 0; index < count; index += 1) {
    const at = Math.floor((.18 + (index + next() * .8) / Math.max(1, count) * .66) * (trunk.length - 1))
    const root = trunk[Math.max(1, Math.min(trunk.length - 2, at))]
    const side = (index + (seed & 1)) % 2 ? 1 : -1
    const turn = side * (.4 + next() * .5)
    const heading = Math.atan2(axis.direction.y, axis.direction.x) + turn
    const length = cell * (.8 + next() * 1.3)
    const steps = 5
    const branch: Point[] = [root]
    let offset = 0
    for (let step = 1; step <= steps; step += 1) {
      offset += (next() * 2 - 1) * cell * .16
      const distance = length * step / steps
      branch.push({
        x: root.x + Math.cos(heading) * distance - Math.sin(heading) * offset,
        y: root.y + Math.sin(heading) * distance + Math.cos(heading) * offset,
      })
    }
    branches.push(branch)
  }
  return branches
}

function strokePath(context: BoardContext2D, points: readonly Point[], upTo = points.length) {
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  for (let index = 1; index < Math.min(upTo, points.length); index += 1) context.lineTo(points[index].x, points[index].y)
}

type Glowing = BoardContext2D & { shadowBlur: number; shadowColor: string }

/** Тень холста — настоящее размытое свечение; поддельный контекст тестов её не имеет. */
const canBlur = (context: BoardContext2D): context is Glowing => typeof context.shadowBlur === 'number'

/** Свечение ломаной: широкий ореол, голубое тело и белое ядро одним путём. */
function glowStroke(context: BoardContext2D, points: readonly Point[], cell: number, intensity: number, scale: number, detail: SpellEffectDetail, upTo?: number) {
  if (intensity < .02 || points.length < 2) return
  strokePath(context, points, upTo)
  if (canBlur(context)) {
    // Ореол размывается тенью холста: мягкий край без полос и ступеней.
    const passes: Array<[string, number, number, number]> = detail === 'minimal'
      ? [[HALO, .2, .5, .7], [CORE, .05, 1, .2]]
      : [[HALO, .3, .55, 1.1], [BODY, .13, .85, .4], [CORE, .055, 1, .14]]
    for (const [color, width, alpha, blur] of passes) {
      context.shadowColor = color === CORE ? BODY : color
      context.shadowBlur = cell * blur * scale
      context.strokeStyle = color
      context.globalAlpha = clamp01(alpha * intensity)
      context.lineWidth = Math.max(color === CORE ? 1.4 : 1, cell * width * scale)
      context.stroke()
    }
    context.shadowBlur = 0
    return
  }
  const layers: Array<[string, number, number]> = detail === 'minimal'
    ? [[HALO, .34, .2], [BODY, .1, .62], [CORE, .04, 1]]
    : [[HALO, .9, .07], [HALO, .42, .17], [BODY, .15, .6], [CORE, .055, 1]]
  for (const [color, width, alpha] of layers) {
    context.strokeStyle = color
    context.globalAlpha = clamp01(alpha * intensity)
    context.lineWidth = Math.max(color === CORE ? 1.4 : 1, cell * width * scale)
    context.stroke()
  }
}

/** В отличие от области, дуга между двумя целями закреплена с обеих сторон. */
export function drawLightningArc(
  brush: LightBrush, start: Point, end: Point, t: number, hold: number, index: number, connected: boolean, chain: boolean,
) {
  const { context, cell, detail } = brush
  const length = Math.hypot(end.x - start.x, end.y - start.y)
  const direction = { x: (end.x - start.x) / (length || 1), y: (end.y - start.y) / (length || 1) }
  const axis = { start, end, length, direction, normal: { x: -direction.y, y: direction.x } }
  const seed = index * 7109 + (chain ? 731 : 515)
  const phase = t * 11
  const pulse = .76 + .24 * Math.sin(phase * Math.PI) ** 2
  const shape = (frame: number) => lightningBoltPath(axis, cell, seed + frame * 1753)
  const a = shape(Math.floor(phase)), b = shape(Math.floor(phase) + 1)
  const blend = smoothstep(.5, 1, phase % 1)
  const trunk = a.map((p, i) => i === a.length - 1 ? end : ({
    x: p.x + (b[i].x - p.x) * blend,
    y: p.y + (b[i].y - p.y) * blend,
  }))
  const intensity = pulse * hold
  if (length > cell * .08 && intensity > .01) {
    if (detail === 'full') {
      floorGlow(context, axis, cell, .62 * intensity, detail)
      b[b.length - 1] = end
      strokePath(context, b)
      paintPath(context, '#923dff', intensity * .6, cell * .059)
      paintPath(context, '#bca2ff', intensity * .82, cell * .017)
    }
    const count = detail === 'minimal' ? 1 : Math.min(chain ? 6 : 3, Math.ceil(length / cell))
    for (const branch of lightningBranches(axis, trunk, cell, seed, count)) {
      // Ветви гаснут к кончикам. Они не указывают на дополнительные цели.
      strokePath(context, branch)
      paintPath(context, '#604cff', intensity * .43, cell * .07)
      paintPath(context, BODY, intensity * .64, cell * .018)
      strokePath(context, branch, 3)
      paintPath(context, '#7edcff', intensity * .65, cell * .028)
    }
    strokePath(context, trunk)
    paintPath(context, '#303aff', intensity * .33, cell * .25)
    paintPath(context, '#0f8bff', intensity * .66, cell * .113)
    paintPath(context, BODY, intensity * .9, cell * .061)
    paintPath(context, CORE, intensity, cell * .026)
    glowSpot(context, start, cell * .68, HALO, intensity * .46)
  }
  if (!connected) return
  const fade = 1 - smoothstep(.73, 1, t)
  glowSpot(context, end, cell * (1.1 + .21 * pulse), HALO, .64 * fade)
  glowSpot(context, end, cell * .32, BODY, .46 * pulse * fade)
  const next = random(seed)
  context.beginPath()
  for (let i = 0; i < (detail === 'full' ? 18 : 8); i++) {
    const age = (t * 2.4 + next()) % 1
    const angle = next() * TAU
    const radius = cell * (.25 + age * (.31 + next() * .69))
    const p = { x: end.x + radius * Math.cos(angle), y: end.y + radius * Math.sin(angle) }
    glint(context, p, cell * .18 * Math.sin(age * Math.PI), angle, .19)
  }
  paintPath(context, '#b4eaff', fade * .93)
}

/** Голубое свечение пола вдоль полосы — мягкая лента поперёк оси, а не плитки клеток. */
function floorGlow(context: BoardContext2D, axis: LightningAxis, cell: number, level: number, detail: SpellEffectDetail) {
  if (level < .02) return
  if (context.createRadialGradient) {
    // Цепочка мягких пятен вдоль оси: лента с размытыми краями и концами.
    const radius = cell * (detail === 'minimal' ? .8 : 1.05)
    const count = Math.max(2, Math.ceil(axis.length / (cell * .55)) + 1)
    for (let index = 0; index < count; index += 1) {
      const along = axis.length * index / (count - 1)
      const at = { x: axis.start.x + axis.direction.x * along, y: axis.start.y + axis.direction.y * along }
      glowSpot(context, at, radius, FLOOR, .2 * level)
    }
    return
  }
  const layers: Array<[number, number]> = detail === 'minimal' ? [[1.1, .1], [.5, .14]] : [[1.5, .06], [1, .09], [.55, .13], [.22, .12]]
  strokePath(context, [axis.start, axis.end])
  context.strokeStyle = FLOOR
  for (const [width, alpha] of layers) {
    context.globalAlpha = clamp01(alpha * level)
    context.lineWidth = cell * width
    context.stroke()
  }
}

type Struck = { center: Point; seed: number }

/** Задетые: фигуры на клетках полосы и цели такта, видимые зрителю. */
function struckActors(scene: BoardScene, cue: Burst, actors: readonly SpellEffectActor[], cells: readonly BoardPoint[]): Struck[] {
  const onLine = new Set(cells.map(({ x, y }) => `${x},${y}`))
  const result: Struck[] = []
  for (const actor of actors) {
    if (actor.id === cue.actorId) continue
    const footprint = actorFootprintCells(actor)
    const touched = cue.targetIds.includes(actor.id) || footprint.some(({ x, y }) => onLine.has(`${x},${y}`))
    if (!touched || !revealedAt(scene.map, actor.x, actor.y)) continue
    const center = actor.displayCenter && revealedAt(scene.map, Math.floor(actor.displayCenter.x), Math.floor(actor.displayCenter.y))
      ? { x: actor.displayCenter.x * scene.cellSize, y: actor.displayCenter.y * scene.cellSize }
      : pointCenter(actor, scene.cellSize, scene, actor)
    result.push({ center, seed: hashSeed(actor.id) })
  }
  return result
}

/** Искры на цели: короткие белые росчерки разлетаются от удара вспышки. */
function sparks(context: BoardContext2D, target: Struck, cell: number, age: number, count: number, seed: number) {
  if (age <= 0 || age >= 1) return
  const next = random(seed)
  const fade = 1 - age
  glowSpot(context, target.center, cell * (.35 + .25 * age), BODY, .9 * fade * fade)
  for (let index = 0; index < count; index += 1) {
    const angle = next() * TAU
    const speed = cell * (.6 + next() * .8)
    const delay = next() * .3
    const streak = .14 + next() * .14
    // Все числа искры взяты до пропуска: поток сида не сдвигается от кадра к кадру.
    const own = (age - delay) / (1 - delay)
    if (own <= 0) continue
    const head = .3 + own * .9
    const tail = Math.max(.15, head - streak)
    const drop = cell * .25 * age * age
    const from = { x: target.center.x + Math.cos(angle) * speed * tail, y: target.center.y + Math.sin(angle) * speed * tail + drop * .5 }
    const to = { x: target.center.x + Math.cos(angle) * speed * head, y: target.center.y + Math.sin(angle) * speed * head + drop }
    strokePath(context, [from, to])
    context.strokeStyle = BODY
    context.globalAlpha = clamp01(.55 * fade)
    context.lineWidth = Math.max(1, cell * .085)
    context.stroke()
    context.strokeStyle = CORE
    context.globalAlpha = clamp01(.95 * fade)
    context.lineWidth = Math.max(1, cell * .03)
    context.stroke()
  }
}

/** Обрезка всего рисунка раскрытыми клетками вокруг оси: туман не просвечивает. */
function withRevealedCells(context: BoardContext2D, scene: BoardScene, axis: LightningAxis, draw: () => void) {
  const cell = scene.cellSize
  const pad = cell * 2.4
  const left = Math.max(0, Math.floor((Math.min(axis.start.x, axis.end.x) - pad) / cell))
  const top = Math.max(0, Math.floor((Math.min(axis.start.y, axis.end.y) - pad) / cell))
  const right = Math.min(scene.map.width - 1, Math.floor((Math.max(axis.start.x, axis.end.x) + pad) / cell))
  const bottom = Math.min(scene.map.height - 1, Math.floor((Math.max(axis.start.y, axis.end.y) + pad) / cell))
  let any = false
  context.save()
  context.beginPath()
  for (let y = top; y <= bottom; y += 1) {
    let start = left
    for (let x = left; x <= right + 1; x += 1) {
      if (x <= right && revealedAt(scene.map, x, y)) continue
      if (x > start) { context.rect(start * cell, y * cell, (x - start) * cell, cell); any = true }
      start = x + 1
    }
  }
  if (any) {
    context.clip()
    draw()
  }
  context.restore()
}

/** Моменты вспышек в доле такта; первая — удар лидера по всей длине. */
export function lightningFlashTimes(detail: SpellEffectDetail) {
  return detail === 'full' ? [.15, .29, .43, .56] : detail === 'reduced' ? [.15, .33, .5] : [.18]
}

/**
 * Рисует линию-разряд. `floorOnly` — под объёмной молнией 3D остаются только
 * свечение пола и след, сама ломаная уже нарисована объёмом.
 */
export function drawLightningLine2D(
  context: BoardContext2D,
  scene: BoardScene,
  input: SpellEffectRenderInput,
  detail: SpellEffectDetail,
  options: { floorOnly?: boolean; cells?: readonly BoardPoint[] } = {},
) {
  const cue = input.cue
  if (cue.kind !== 'burst' || cue.shape !== 'line') return false
  const allCells = spellBurstCells(scene.map, cue, input.actors, { includeHidden: true })
  const visibleCells = options.cells ?? allCells.filter(({ x, y }) => revealedAt(scene.map, x, y))
  if (!visibleCells.length) return true
  const axis = lightningLineAxis(scene, cue, input.actors, allCells)
  if (!axis) return true
  const cell = scene.cellSize
  const still = cue.motion === 'reduced' || (input.reducedMotion ?? systemPrefersReducedMotion())
  const t = still ? .5 : clamp01(Number(input.progress) || 0)
  const seed = hashSeed(cue.id || `${cue.actorId}:${cue.spellId}`)
  const soft = still || detail === 'minimal'
  const flashes = lightningFlashTimes(soft ? 'minimal' : detail)
  const branchCount = detail === 'full' ? 3 : detail === 'reduced' ? 2 : 1
  const targets = options.floorOnly ? [] : struckActors(scene, cue, input.actors, visibleCells)

  context.save()
  context.setLineDash([])
  const canvas = context as BoardContext2D & Partial<Pick<CanvasRenderingContext2D, 'lineJoin' | 'lineCap'>>
  canvas.lineJoin = 'round'
  canvas.lineCap = 'round'
  context.globalCompositeOperation = 'lighter'
  withRevealedCells(context, scene, axis, () => {
    if (soft) {
      // Одна мягкая вспышка без мерцания: форма одна, яркость — плавный колокол.
      const level = still ? .85 : Math.sin(Math.PI * smoothstep(.04, .9, t))
      floorGlow(context, axis, cell, level * .9, detail)
      if (options.floorOnly) return
      const trunk = lightningBoltPath(axis, cell, seed)
      glowStroke(context, trunk, cell, level, 1, detail)
      for (const branch of lightningBranches(axis, trunk, cell, seed, branchCount)) glowStroke(context, branch, cell, level * .7, .6, detail)
      if (!still) for (const target of targets) glowSpot(context, target.center, cell * .45, BODY, .7 * level)
      return
    }
    // Заряд у рук, затем лидер пробегает ось и бьют вспышки.
    const charge = smoothstep(0, .1, t) * (1 - smoothstep(.13, .2, t))
    glowSpot(context, axis.start, cell * (.2 + .25 * charge), BODY, .9 * charge)
    glowSpot(context, axis.start, cell * .12, CORE, charge)
    const fade = 1 - smoothstep(.62, .84, t)
    let flash = -1
    for (let index = 0; index < flashes.length; index += 1) if (t >= flashes[index]) flash = index
    const since = flash >= 0 ? t - flashes[flash] : 0
    const strike = flash >= 0 ? Math.exp(-since / .045) : 0
    floorGlow(context, axis, cell, smoothstep(.1, .18, t) * (1 - smoothstep(.6, .95, t)) * (.55 + .45 * strike), detail)
    if (options.floorOnly) return
    const leader = clamp01((t - .07) / (flashes[0] - .07))
    if (flash < 0 && leader > 0) {
      // Лидер: тонкий разряд бежит от рук к концу полосы.
      const trunk = lightningBoltPath(axis, cell, seed)
      glowStroke(context, trunk, cell, .75, .55, detail, Math.max(2, Math.ceil(trunk.length * leader)))
      const head = trunk[Math.max(0, Math.min(trunk.length - 1, Math.ceil((trunk.length - 1) * leader)))]
      glowSpot(context, head, cell * .3, BODY, .8)
    }
    if (flash >= 0 && fade > 0) {
      // Между вспышками разряд не гаснет до конца: остаётся тусклый след формы.
      const level = (.32 + .68 * strike) * fade
      const trunk = lightningBoltPath(axis, cell, seed + flash * 7919)
      if (flash > 0 && since < .018) glowStroke(context, lightningBoltPath(axis, cell, seed + (flash - 1) * 7919), cell, .3 * fade, .8, detail)
      glowStroke(context, trunk, cell, level, .75 + .35 * strike, detail)
      for (const branch of lightningBranches(axis, trunk, cell, seed + flash * 7919, branchCount)) {
        glowStroke(context, branch, cell, level * (.45 + .4 * strike), .55, detail)
      }
      glowSpot(context, axis.start, cell * .38, BODY, .55 * level)
      glowSpot(context, axis.end, cell * (.25 + .2 * strike), BODY, .5 * level)
    }
    // Искры на задетых целях — от каждой вспышки свой разлёт.
    for (const target of targets) {
      for (let index = 0; index <= flash; index += 1) {
        sparks(context, target, cell, (t - flashes[index]) / .16, detail === 'full' ? 9 : 5, target.seed + index * 131)
      }
      if (flash >= 0) glowSpot(context, target.center, cell * .4, HALO, .5 * fade * (.4 + .6 * strike))
    }
    // Остаток: тонкий голубой след последней вспышки, как отпечаток на сетчатке.
    const after = smoothstep(.58, .7, t) * (1 - smoothstep(.76, .96, t))
    if (flash >= 0 && after > .02) {
      glowStroke(context, lightningBoltPath(axis, cell, seed + flash * 7919), cell, .4 * after, .45, 'minimal')
    }
  })
  context.restore()
  return true
}
