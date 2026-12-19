import type { BoardAnimationActor } from './TacticalBoard'
import type { TacticalMap } from './types'
import { movementStepBlocked, passableAt, revealedAt, edgeBetween, cellIndex } from './tactical-map-client'
import { sampleWalk, walkTimeline, type MeetingPose } from './npc-meeting-motion'

type Cell = { x: number; y: number }
type Input = { map: TacticalMap; from: Cell & { yaw?: number }; to: Cell; path: readonly Cell[]; urgent?: boolean }
const same = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y

function openPath(map: TacticalMap, path: readonly Cell[]) {
  return path.every((p, i) => {
    if (!p || !revealedAt(map, p.x, p.y) || !passableAt(map, p.x, p.y)) return false
    if (!i) return true
    const a = path[i - 1]
    if (Math.abs(p.x - a.x) + Math.abs(p.y - a.y) !== 1) return false
    const edge = edgeBetween(map, a.x, a.y, p.x, p.y)
    return edge?.kind !== 'wall' && !movementStepBlocked(map, a.x, a.y, p.x, p.y)
      && map.layers.elevation?.[cellIndex(map, p.x, p.y)] === map.layers.elevation?.[cellIndex(map, a.x, a.y)]
  })
}

// У обычной открытой двери петля на четверть клетки левее центра
// проёма, а конец полотна достигает середины следующей клетки (+x или +y).
// При поперечном подходе со стороны петли ставим ногу дальше от полотна.
// Меняется только ломаная для рига. Начало и конец каждого снимка точные.
function aroundOpenLeaves(map: TacticalMap, path: readonly Cell[]) {
  const visual: Cell[] = []
  for (let i = 0; i < path.length; i++) {
    const p = path[i], before = path[i - 1], after = path[i + 1]
    const open = (x: number, y: number) => {
      const edge = edgeBetween(map, x, y, p.x, p.y)
      return edge?.kind === 'door' && revealedAt(map, x, y) &&
        map.doors.some(d => d.id === edge.doorId && d.state === 'open' && !d.barricade)
    }
    const west = before?.x === p.x - 1 || after?.x === p.x - 1
    const north = before?.y === p.y - 1 || after?.y === p.y - 1
    const offsetY = west && open(p.x, p.y - 1)
    const offsetX = north && open(p.x - 1, p.y)
    if (offsetY || offsetX) {
      if (!before) visual.push(p)
      visual.push({ x: p.x + (offsetX ? .36 : 0), y: p.y + (offsetY ? .36 : 0) })
      if (!after) visual.push(p)
    } else {
      // Прямые участки проходим без остановок на каждой границе клетки.
      if (!before || !after || before.x + after.x !== p.x * 2 || before.y + after.y !== p.y * 2) visual.push(p)
    }
  }
  return visual
}

// Только показ состоявшегося движения. По двум концам неизвестного пути
// маршрут не достраиваем, в том числе при загрузке партии посреди перехода.
export function planResidentRoute({ map, from, to, path, urgent }: Input) {
  if (!Array.isArray(path) || path.length < 2 || path.length > 13 || same(from, to)
    || !openPath(map, path) || !same(path[0], from) || !same(path[path.length - 1], to)) return null
  const timeline = walkTimeline(from.yaw ?? 0, 0, urgent ? 1.94 : 1.43)
  timeline.walk(aroundOpenLeaves(map, path))
  return { path, legs: timeline.legs, duration: timeline.end() }
}

type Route = NonNullable<ReturnType<typeof planResidentRoute>>
function still(cell: Cell, yaw: number): MeetingPose {
  return { x: cell.x, y: cell.y, yaw, distance: 0, walking: false, gait: 0, gaze: 0, nod: 0, lean: 0, hand: 0 }
}

export function sampleResidentRoute(plan: Route, elapsedSeconds: number) {
  if (elapsedSeconds >= plan.duration) return
  const pose = still(plan.path[0], plan.legs[0].yaw)
  sampleWalk(plan.legs, pose, Math.max(0, elapsedSeconds))
  return pose
}

export function guardCallPose(actor: Cell, yaw: number, seconds: number) {
  if (seconds < 0 || seconds >= 3.2) return
  const pose = still(actor, yaw)
  const lift = Math.sin(Math.PI * .5 * Math.min(1, seconds / .46, (3.2 - seconds) / .86))
  pose.call = lift
  pose.lean = .11 * lift
  pose.nod = -.17 * lift
  pose.gaze = .38 * lift * Math.sin(2.35 * seconds)
  return pose
}

export function onAssignment(actor: BoardAnimationActor) {
  return !!actor.guardCall || ['walk', 'return', 'call_guard', 'guard_response'].includes(actor.activity?.kind ?? '')
}

type RecordOfMove = Cell & {
  activity?: string; call?: string; arrived?: boolean
  moves: { start: number; plan: Route }[]
  notice?: { start: number; text: string; yaw: number; type: 'call' | 'arrival' | 'activity' }
}

// Состояние отдельно от рига: в момент прибытия меняются занятие и реквизит,
// но последний отрезок всё ещё следует показать до объявления о прибытии.
export function createResidentRoutes() {
  const records = new Map<string, RecordOfMove>()
  function update(map: TacticalMap, actor: BoardAnimationActor, yaw: number, now: number) {
    const call = actor.guardCall
    const activity = actor.activity?.text
    const row = records.get(actor.id)
    if (!row) {
      records.set(actor.id, { x: actor.x, y: actor.y, activity, call: call?.key, arrived: call?.arrived, moves: [] })
      return
    }
    const moved = !same(row, actor)
    const changed = row.activity !== activity
    const called = !!call && call.key !== row.call
    const arrived = call?.role === 'guard' && call.arrived && (called || !row.arrived)
    while (row.moves.length && now >= row.moves[0].start + row.moves[0].plan.duration) row.moves.shift()
    if (moved) {
      const last = row.moves.at(-1)
      // Старый сервер отдаёт одиночный шаг без массива клеток.
      const path = actor.recentPath ?? [{ x: row.x, y: row.y }, { x: actor.x, y: actor.y }]
      const plan = planResidentRoute({ map, from: { x: row.x, y: row.y, yaw: last?.plan.legs.at(-1)?.facing ?? yaw },
        to: actor, path, urgent: call?.role === 'guard' })
      if (!plan || row.moves.reduce((n, m) => n + m.plan.path.length - 1, 0) + path.length > 13) row.moves = []
      if (plan) row.moves.push({ plan, start: row.moves.length && last ? last.start + last.plan.duration : now })
    }
    if (row.moves.some(m => !openPath(map, m.plan.path))) {
      row.moves = []
      row.notice = undefined
    }
    if (changed || moved || row.call !== call?.key || arrived) {
      const last = row.moves.at(-1)
      const start = last ? last.start + last.plan.duration : now
      if (called && call.role === 'witness') row.notice = { type: 'call', text: 'Стража! Сюда!', yaw, start }
      else if (arrived) row.notice = { type: 'arrival', text: 'Я здесь!', yaw, start: called ? Math.max(start, now + 3.2) : start }
      else if (changed && activity && !onAssignment(actor)) row.notice = { type: 'activity', text: activity, yaw, start }
      else row.notice = undefined
    }
    Object.assign(row, { x: actor.x, y: actor.y, activity, call: call?.key, arrived: call?.arrived })
    const move = row.moves[0]
    if (move) return { pose: sampleResidentRoute(move.plan, now - move.start), type: 'route' as const }
    if (row.notice && now >= row.notice.start && now < row.notice.start + 3.2) {
      const { type, text, start, yaw } = row.notice
      return { type, text, pose: type === 'call' ? guardCallPose(actor, yaw, now - start) : undefined }
    }
  }
  return { update, remove: (id: string) => records.delete(id), clear: () => records.clear() }
}
