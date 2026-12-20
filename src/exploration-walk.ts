import { councilSeats } from './astohan-council'
import type { StepPoint } from './move-steps'
import { movementStepBlocked, passableAt, revealedAt } from './tactical-map-client'
import type { TacticalMap } from './types'

/** Расстояние на сцене считаем в ширинах плитки. Начало координат в углу карты. */
export type WalkRoute = StepPoint & { from: StepPoint; via?: StepPoint[]; location_id: string; level_index: number }
export type WalkPositions = Record<string, StepPoint & {
  altitude_ft?: number
  walk?: StepPoint
  world?: { x: number; z: number; location_id: string; floor?: 1 }
  combat_point?: { x: number; z: number }
}>
export type ExplorationWalk = {
  surfaceView?: boolean
  enabled: boolean
  setEnabled: (enabled: boolean) => void
  combat: boolean
  hero?: StepPoint & { id: string }
  positions?: WalkPositions
  area?: TacticalMap | null
  locationId: string
  levelIndex: number
  paused: boolean
  ready: boolean
  council?: boolean
  paths: ReadonlyMap<string, unknown>
  move: (id: string, x: number, y: number, walk?: WalkRoute) => Promise<{ ok: boolean }>
  hint?: string
  interact: () => void
}

const letters: Record<string, string> = {
  w: 'KeyW', ц: 'KeyW', a: 'KeyA', ф: 'KeyA', s: 'KeyS', ы: 'KeyS',
  d: 'KeyD', в: 'KeyD', e: 'KeyE', у: 'KeyE',
}
export function walkKey(event: Pick<KeyboardEvent, 'code' | 'key'>) {
  if (/^(Key[WASDE]|ArrowLeft|ArrowRight)$/.test(event.code)) return event.code
  return letters[event.key.toLowerCase()] ?? ''
}

export function walkDirection(keys: ReadonlySet<string>, yaw: number) {
  const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'))
  const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
  const length = Math.hypot(forward, right)
  if (!length) return null
  const x = (forward * Math.sin(yaw) + right * Math.cos(yaw)) / length
  const y = (-forward * Math.cos(yaw) + right * Math.sin(yaw)) / length
  return { x, y }
}

/** После клика, смены карты или начала боя старое смещение применять нельзя. */
export function walkPosition(walk: ExplorationWalk | undefined, actor: StepPoint & { id: string }) {
  const point = !walk?.combat && walk?.positions?.[actor.id]?.walk
  return point && Math.floor(point.x) === actor.x && Math.floor(point.y) === actor.y ? point : undefined
}

const HALF_WIDTH = .20001
export const WALK_SPEED = 1.65
const PACKET_MS = 350
const distance = (a: StepPoint, b: StepPoint) => Math.hypot(a.x - b.x, a.y - b.y)
const same = (a: StepPoint, b: StepPoint) => distance(a, b) < 1e-6

/** Проходимость каждой занятой части тела и всех рёбер между ними.
 * paths исключает мебель и занятые клетки. Достижимость в обход не даёт
 * пройти через стену напрямую. Последнее слово всегда за движком. */
export function walkFits(walk: Pick<ExplorationWalk, 'area' | 'hero' | 'paths'>, x: number, y: number) {
  const { area: map, hero } = walk
  if (!map || !hero) return false
  const x0 = Math.floor(x - HALF_WIDTH), x1 = Math.floor(x + HALF_WIDTH)
  const y0 = Math.floor(y - HALF_WIDTH), y1 = Math.floor(y + HALF_WIDTH)
  for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) {
    if (!revealedAt(map, i, j) || !passableAt(map, i, j)
      || (i !== hero.x || j !== hero.y) && !walk.paths.has(`${i},${j}`)
      || i > x0 && movementStepBlocked(map, i - 1, j, i, j)
      || j > y0 && movementStepBlocked(map, i, j - 1, i, j)) return false
  }
  return true
}

// За подшаг длиной до .04 с каждой оси может пересечь границу только
// один край фигуры. Если пересекли оба, сервер проверит и короткий
// промежуток между ними. У угла мебели он может задевать препятствие,
// даже когда обе конечные точки свободны.
function edgeCrossing(a: number, b: number) {
  for (const offset of [-HALF_WIDTH, HALF_WIDTH]) {
    const start = a + offset, end = b + offset
    if (Math.floor(start) !== Math.floor(end)) return (Math.floor(Math.max(start, end)) - start) / (b - a)
  }
  return null
}

// Проверяем те же прямоугольники, что и geometry/walk.rs. Даже короткая
// диагональ не должна срезать угол спинки или столешницы между кадрами.
const councilObstacles = [
  { x: 12, y: 8.5, w: .45, h: 1.35 },
  ...councilSeats.map(seat => ({ x: seat.seatX, y: seat.seatZ, w: .19, h: .19 })),
]

function crossesCouncil(from: StepPoint, x: number, y: number) {
  return councilObstacles.some(box => {
    let enter = 0, leave = 1
    for (const [start, delta, center, half] of [[from.x, x - from.x, box.x, box.w], [from.y, y - from.y, box.y, box.h]]) {
      const min = center - half - HALF_WIDTH, max = center + half + HALF_WIDTH
      if (!delta) {
        if (start <= min || start >= max) return false
      } else {
        const a = (min - start) / delta, b = (max - start) / delta
        enter = Math.max(enter, Math.min(a, b))
        leave = Math.min(leave, Math.max(a, b))
      }
    }
    return enter < leave
  })
}

function stepFits(walk: ExplorationWalk, from: StepPoint, x: number, y: number) {
  if (!walkFits(walk, x, y) || walk.council && crossesCouncil(from, x, y)) return false
  const tx = edgeCrossing(from.x, x)
  if (tx === null) return true
  const ty = edgeCrossing(from.y, y)
  if (ty === null || tx === ty) return true
  const t = (tx + ty) / 2
  return walkFits(walk, from.x + t * (x - from.x), from.y + t * (y - from.y))
}

/** Плавно скользим по открытой грани, сохраняя излом пути для проверки.
 * Подшаг короче ширины героя, даже если на экране был долгий кадр. */
function advance(walk: ExplorationWalk, path: StepPoint[], direction: StepPoint, length: number) {
  const count = Math.ceil(length / .04)
  let travel = 0
  for (let i = 0; i < count && path.length < 26; i++) {
    const point = path[path.length - 1]
    let x = point.x + direction.x * length / count
    let y = point.y + direction.y * length / count
    if (!stepFits(walk, point, x, y)) {
      if (stepFits(walk, point, x, point.y) && Math.abs(x - point.x) > 1e-6) y = point.y
      else if (stepFits(walk, point, point.x, y) && Math.abs(y - point.y) > 1e-6) x = point.x
      else break
    }
    const previous = path[path.length - 2]
    if (previous) {
      const dx = point.x - previous.x, dy = point.y - previous.y
      if (Math.abs(dx * (y - point.y) - dy * (x - point.x)) < 1e-9
        && dx * (x - point.x) + dy * (y - point.y) > 0) path.pop()
    }
    travel += Math.hypot(x - point.x, y - point.y)
    path.push({ x, y })
  }
  return travel
}

/** Позиция меняется в кадре. Сервер получает ломаную от последней подтверждённой
 * точки, а не событие на каждое нажатие или кадр. При задержке сети ограничиваем
 * опережение, не создавая очереди команд. После отпускания досылаем только
 * уже пройденный отрезок. */
export function createWalkMotion(invalidate: () => void) {
  const keys = new Set<string>()
  let path: StepPoint[] = []
  let origin: StepPoint | undefined
  let scene = ''
  let sent: { to: StepPoint; replied: boolean; at: number } | null = null
  let previousTime = 0, lastFlush = 0, accumulated = 0, travel = 0
  let heading = 0
  function reset() {
    keys.clear()
    sent = null
    path = []
    origin = undefined
    travel = previousTime = lastFlush = accumulated = 0
  }
  function stop() {
    keys.clear()
    previousTime = 0
    invalidate()
  }
  function flush(now: number, walk: ExplorationWalk) {
    const from = path[0], to = path[path.length - 1]
    if (sent || !walk.ready || !walk.area || !walk.hero || path.length < 2) return
    if (path.length === 2 && same(from, to)) { path = [from]; accumulated = 0; return }
    const via = path.slice(1, -1)
    const request = { to, at: now, replied: false }
    sent = request
    lastFlush = now
    path = [to]
    accumulated = 0
    void walk.move(walk.hero.id, Math.floor(to.x), Math.floor(to.y), {
      ...to, from, location_id: walk.locationId, level_index: walk.levelIndex, ...(via.length ? { via } : {}),
    }).then(outcome => {
      if (sent !== request) return
      if (outcome.ok) request.replied = true
      else reset()
    }, () => { if (sent === request) reset() }).finally(invalidate)
  }
  function tick(now: number, walk: ExplorationWalk | undefined, yaw: number) {
    if (!walk?.enabled || walk.combat || !walk.hero || !walk.area || walk.paused) { reset(); return }
    const { hero, area } = walk
    const key = JSON.stringify([hero.id, area.locationId, area.levelIndex, area.seed])
    const server = walkPosition(walk, hero) ?? { x: hero.x + .5, y: hero.y + .5 }
    if (scene !== key) { if (scene) reset(); scene = key }
    if (sent && same(server, sent.to)) {
      origin = server
      if (sent.replied) sent = null
    } else if (origin && !same(server, origin) || sent?.replied && now - sent.at > 2500) {
      // Внешнее перемещение или исправление сервера. Не отправляем старый хвост.
      reset()
    }
    if (!origin) { origin = server; path = [server] }
    if (!walk.ready && !sent) { reset(); return }
    const elapsed = previousTime ? Math.max(0, Math.min(.09, (now - previousTime) / 1000)) : 0
    previousTime = now
    const before = path[path.length - 1]
    const direction = walkDirection(keys, yaw)
    if (direction && elapsed && accumulated < 1.4) {
      const moved = advance(walk, path, direction, WALK_SPEED * elapsed)
      accumulated += moved
      travel += moved
    }
    const point = path[path.length - 1]
    const moving = !same(before, point)
    if (moving) heading = Math.atan2(point.x - before.x, point.y - before.y)
    if (!direction || !moving || now - lastFlush >= PACKET_MS || path.length >= 24) flush(now, walk)
    if (keys.size || sent?.replied) invalidate()
    return { point, moving, heading, travel }
  }
  return {
    stop, reset, tick,
    press(key: string, now: number) {
      if (!keys.size) { previousTime = now; lastFlush = now }
      keys.add(key)
      invalidate()
    },
    release(key: string, now: number, walk: ExplorationWalk | undefined, yaw: number) {
      if (!keys.has(key)) return
      tick(now, walk, yaw)
      keys.delete(key)
      if (!keys.size && walk?.enabled && !walk.combat && !walk.paused) flush(now, walk)
      invalidate()
    },
    get held() { return keys.size > 0 },
    get busy() { return Boolean(sent || path.length > 1) },
    get waiting() { return Boolean(sent) },
  }
}
