import { cellIndex, edgeBetween, movementStepBlocked, passableAt, revealedAt, sightEdgeBlocked } from './tactical-map-client'
import type { TacticalMap } from './types'

export type MeetingKind = 'support' | 'respect' | 'dispute' | 'greeting'
type Cell = { x: number; y: number }
type Person = Cell & { id: string; yaw?: number; size?: number; footprint?: { size: number }
  seatId?: string; defeated?: boolean; visible?: boolean }
type Input = { map: TacticalMap; actors: readonly Person[]; first: Person; second: Person
  kind: MeetingKind; lines: readonly string[]; combat?: boolean }
export type MeetingPose = Cell & {
  yaw: number; walking: boolean; distance: number; gait: number
  nod: number; gaze: number; lean: number; hand: number; call?: number; pivot?: { delta: number; progress: number }
}
export type Leg = { from: Cell; to: Cell; start: number; end: number; yaw: number; facing: number; distance: number }
export type MeetingPlan = {
  first: Person; second: Person; kind: MeetingKind; mover: 0 | 1; path: Cell[]
  legs: Leg[]; approachEnd: number; replyStart: number; replyEnd: number; duration: number
}
const { PI, sin, cos, atan2, hypot, min, max } = Math
const facing = (a: Cell, b: Cell) => atan2(b.x - a.x, b.y - a.y)
const angle = (a: number) => atan2(sin(a), cos(a))
const distance = (a: Cell, b: Cell) => hypot(a.x - b.x, a.y - b.y)
const size = (a: Person) => a.footprint?.size ?? a.size ?? 1
const maxSteps = 5

// Клетки — координаты доски, без сдвига центра на половину клетки.
// Не выдаём ни команды перемещения, ни поправки к исходным позициям.
function floor(map: TacticalMap, actors: readonly Person[], first: Person, second: Person) {
  const occupied = new Set<number>(), furniture = new Set<number>(), opaque = new Set<number>()
  for (const actor of actors) {
    if (actor.id === first.id || actor.id === second.id) continue
    const n = Math.min(4, size(actor))
    for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) {
      occupied.add(cellIndex(map, actor.x + dx, actor.y + dy))
    }
  }
  for (const prop of map.props) {
    if (prop.state === 'destroyed' || prop.mount) continue
    if (!prop.blocksMove && !prop.blocksSight && !prop.transition &&
      !/^(?:table|bench|chair|stool|bar_counter|royal_throne|bed|chest|barrel|crate)(?:_|$)/.test(prop.assetId)) continue
    const mark = (x: number, y: number) => {
      const i = cellIndex(map, x, y)
      furniture.add(i)
      if (prop.blocksSight) opaque.add(i)
    }
    if (prop.footprint?.length) for (const c of prop.footprint) mark(c.x, c.y)
    else mark(Math.floor(prop.x), Math.floor(prop.y))
  }
  const level = map.layers.elevation?.[cellIndex(map, first.x, first.y)]
  function clear({ x, y }: Cell) {
    const i = cellIndex(map, x, y)
    return revealedAt(map, x, y) && passableAt(map, x, y) && !map.hazards?.[i]
      && map.layers.elevation?.[i] === level && !occupied.has(i) && !furniture.has(i)
  }
  function step(a: Cell, b: Cell) {
    const edge = edgeBetween(map, a.x, a.y, b.x, b.y)
    return !edge || (edge.kind !== 'wall' && !movementStepBlocked(map, a.x, a.y, b.x, b.y) && !sightEdgeBlocked(map, a, b))
  }
  function across(a: Cell, b: Cell) {
    if (distance(a, b) === 1) return step(a, b)
    // У невысокой стойки можно остановиться с другой стороны, но нельзя
    // наступать на неё или разговаривать сквозь человека либо закрытую стену.
    if (distance(a, b) !== 2) return false
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const i = cellIndex(map, mid.x, mid.y)
    return furniture.has(i) && !opaque.has(i) && !occupied.has(i) && revealedAt(map, mid.x, mid.y)
      && step(a, mid) && step(mid, b)
  }
  return { clear, step, across }
}

function findRoute(board: ReturnType<typeof floor>, from: Cell, to: Cell, gap: 1 | 2) {
  const queue = [[from]], seen = new Set([from.x + ',' + from.y])
  for (const path of queue) {
    const at = path[path.length - 1]
    if (distance(at, to) === gap && board.across(at, to)) return path
    if (path.length > maxSteps) continue
    const neighbors = [{ x: at.x + 1, y: at.y }, { x: at.x - 1, y: at.y },
      { x: at.x, y: at.y + 1 }, { x: at.x, y: at.y - 1 }]
    for (const cell of neighbors.sort((a, b) => distance(a, to) - distance(b, to))) {
      const key = cell.x + ',' + cell.y
      if (seen.has(key) || !distance(cell, to) || !board.clear(cell) || !board.step(at, cell)) continue
      seen.add(key)
      queue.push([...path, cell])
    }
  }
}

function present(actor: Person, actors: readonly Person[]) {
  const now = actors.find(a => a.id === actor.id)
  return now && !now.defeated && !now.seatId && now.visible !== false && size(now) === 1 && !distance(now, actor)
}

export function isMeetingPathClear(plan: MeetingPlan, map: TacticalMap, actors: readonly Person[]) {
  const { first, second, path, mover } = plan
  if (!present(first, actors) || !present(second, actors)) return false
  const board = floor(map, actors, first, second)
  const partner = mover ? first : second
  return board.clear(partner) && board.across(path[path.length - 1], partner)
    && path.every((p, i) => board.clear(p) && (!i || board.step(path[i - 1], p)))
}

export function planNpcMeeting({ map, first, second, actors, kind, lines, combat }: Input): MeetingPlan | null {
  if (combat || distance(first, second) < 1 || first.id === second.id || !present(first, actors) || !present(second, actors)
    || !lines[0]?.trim() || !lines[1]?.trim() || distance(first, second) > maxSteps + 1) return null
  const board = floor(map, actors, first, second)
  if (!board.clear(first) || !board.clear(second)) return null
  let mover: 0 | 1 = 0
  let path: Cell[] | undefined
  for (const gap of [1, 2] as const) {
    path = findRoute(board, { x: first.x, y: first.y }, second, gap)
    if (path) break
    path = findRoute(board, { x: second.x, y: second.y }, first, gap)
    if (path) { mover = 1; break }
  }
  if (!path) return null
  const walker = mover ? second : first, partner = mover ? first : second
  const timeline = walkTimeline(walker.yaw ?? 0, .16)
  const { legs, turn, walk } = timeline
  walk(path)
  const stop = path[path.length - 1]
  turn(stop, facing(stop, partner))
  const approachEnd = max(1.05, timeline.end() + .38)
  const durationFor = (line: string) => min(8, max(3.6, .9 + line.length * .069))
  const replyStart = approachEnd + durationFor(lines[0]) + .65
  const replyEnd = replyStart + durationFor(lines[1])
  timeline.waitUntil(replyEnd + .85)
  walk([...path].reverse())
  turn(path[0], walker.yaw ?? 0)
  return { first: { ...first }, second: { ...second }, kind, mover, path, legs, approachEnd, replyStart, replyEnd, duration: timeline.end() + .25 }
}

export function walkTimeline(initialYaw: number, start = 0, speed = 1) {
  const legs: Leg[] = []
  let time = start, yaw = initialYaw, travelled = 0
  function leg(from: Cell, to: Cell, heading: number, duration: number) {
    legs.push({ from, to, start: time, end: time + duration / speed, yaw, facing: heading, distance: travelled })
    yaw = heading
    time += duration / speed
    travelled += distance(from, to)
  }
  function turn(at: Cell, heading: number) {
    const delta = angle(heading - yaw)
    if (Math.abs(delta) > .001) leg(at, at, yaw + delta, .28 + Math.abs(delta) * .24)
  }
  function walk(route: Cell[]) {
    for (let i = 0; i + 1 < route.length;) {
      const from = route[i], heading = facing(from, route[++i])
      while (i + 1 < route.length && facing(route[i], route[i + 1]) === heading) i++
      turn(from, heading)
      leg(from, route[i], yaw, .28 + distance(from, route[i]) * 1.32)
    }
  }
  return { legs, turn, walk, end: () => time, waitUntil: (t: number) => { time = t } }
}

function smooth(t: number) {
  const u = min(1, max(0, t))
  return u * u * (3 - 2 * u)
}

// Ровный шаг между короткими разгоном и торможением. Фаза стоп зависит
// от пройденного пути, поэтому пропуск кадра не рассинхронизирует ноги.
function stride(t: number, duration: number) {
  const ramp = .23 / duration
  if (t < ramp) return t * t / (2 * ramp * (1 - ramp))
  if (t > 1 - ramp) return 1 - (1 - t) ** 2 / (2 * ramp * (1 - ramp))
  return (t - ramp / 2) / (1 - ramp)
}

export function sampleWalk(legs: readonly Leg[], walker: MeetingPose, t: number) {
  for (const leg of legs) {
    if (t < leg.start) break
    const length = distance(leg.from, leg.to), duration = leg.end - leg.start
    const u = min(1, (t - leg.start) / duration), progress = length ? stride(u, duration) : smooth(u)
    walker.x = leg.from.x + (leg.to.x - leg.from.x) * progress
    walker.y = leg.from.y + (leg.to.y - leg.from.y) * progress
    walker.yaw = leg.yaw + (leg.facing - leg.yaw) * progress
    walker.distance = leg.distance + length * progress
    walker.gait = length ? smooth(min(progress, 1 - progress) * length / .12) : 0
    walker.walking = walker.gait > 0
    if (!length && progress < 1) walker.pivot = { delta: leg.facing - leg.yaw, progress }
  }
}

export function sampleNpcMeeting(plan: MeetingPlan, elapsedSeconds: number) {
  const { first, second, kind, mover, legs, approachEnd, replyStart, replyEnd, duration } = plan
  const t = max(0, elapsedSeconds)
  const phase: 'approach' | 'talk' | 'return' | 'done' = t < approachEnd ? 'approach' : t < replyEnd + .85 ? 'talk' : t < duration ? 'return' : 'done'
  const speaker: 0 | 1 | null = t >= approachEnd && t < replyStart - .65 ? 0 : t >= replyStart && t < replyEnd ? 1 : null
  function pose(a: Person): MeetingPose {
    return { x: a.x, y: a.y, yaw: a.yaw ?? 0, gait: 0, walking: false, distance: 0, nod: 0, gaze: 0, lean: 0, hand: 0 }
  }
  const a = pose(first), b = pose(second), walker = mover ? b : a, other = mover ? a : b
  sampleWalk(legs, walker, t)
  const attention = smooth((t - .12) / .86) * (1 - smooth((t - replyEnd - .43) / .66))
  const target = plan.path[plan.path.length - 1]
  const turn = angle(facing(other, target) - other.yaw)
  other.yaw += turn * attention
  if (attention > 0 && attention < 1) {
    other.pivot = t < replyEnd ? { delta: turn, progress: attention } : { delta: -turn, progress: 1 - attention }
  }
  other.gaze = sin(facing(other, walker) - other.yaw) * .62 * attention
  const pulse = (start: number, span: number) => sin(PI * smooth((t - start) / span))
  for (const [i, p] of [a, b].entries()) {
    const start = i ? replyStart : approachEnd
    const listen = i ? approachEnd : replyStart
    const emphasis = pulse(start + .12, 1.65)
    const reaction = pulse(listen + .82, 1.16)
    const dispute = kind === 'dispute', support = kind === 'support'
    p.hand = emphasis * (dispute ? 1 : support ? .83 : .55)
    p.lean = emphasis * (dispute ? .135 : .065) + reaction * (support ? .12 : dispute ? -.07 : .025)
    p.nod = (kind === 'respect' ? .26 : .13) * pulse(approachEnd - .24 + i * .38, .86)
      + .055 * sin((t - start) * 5.3) * emphasis + (dispute ? -.09 : .16) * reaction
      + (i ? .07 : .13) * pulse(replyEnd - .09, .84)
    if (dispute) p.gaze += reaction * .31 * sin((t - listen) * 8)
  }
  return { first: a, second: b, phase, speaker, done: phase === 'done' }
}
