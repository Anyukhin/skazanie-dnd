type Point = [number, number]
type Member = {
  id: string
  x: number
  z: number
  floor?: number
  locationId: string
  online?: boolean
}

export type FollowFrame = {
  self: string | undefined
  heroes: readonly Member[]
  x: number
  z: number
  floor: number
  blocked: boolean
  paused: boolean
}

export const followMessages = {
  distance: 'Спутник дальше 12 м. Для следования подойдите на 8 м.',
  far: 'Для следования подойдите на 8 м.',
  path: 'К спутнику нет короткого прохода. Обойдите препятствие.',
  floor: 'Смена этажа прервала следование.',
  hidden: 'Спутника больше не видно.',
  offline: 'Игрок не в сети.',
  blocked: 'Сейчас нельзя идти следом.',
  arrived: 'Вы догнали спутника. Следование выключено.',
} as const
export type FollowReason = keyof typeof followMessages
export type FollowBreak = { id: string, reason: FollowReason }

type Navigation = {
  delta: (x: number, z: number, u: number, v: number) => Point
  offset: (x: number, z: number, dx: number, dz: number) => Point
  route: (from: Point, to: Point) => Point[] | null
}

const startRadius = 8, loseRadius = 12, spacing = 1.5
const replanMs = 350

// Контроллер отдаёт только путь обычному обработчику ходьбы своего героя.
// Снимок партии проверяем каждый кадр, даже пока открыто меню.
export function createGroupFollow({ delta, offset, route }: Navigation) {
  let active: { self: string, id: string, floor: number, locationId: string, catching: boolean } | undefined
  let nextPlan = 0
  let destination: Point | undefined

  let interrupted: FollowBreak | undefined
  function cancel(reason?: FollowReason) {
    interrupted = active && reason ? {id: active.id, reason} : undefined
    active = undefined
    nextPlan = 0
    destination = undefined
  }

  function locate(id: string, frame: FollowFrame) {
    const { self, heroes, x, z, floor } = frame
    if (frame.blocked || !self || !id || self === id) return
    const me = heroes.find(h => h.id === self)
    const other = heroes.find(h => h.id === id)
    if (!me?.locationId || !other || me.locationId !== other.locationId ||
        me.online === false || other.online === false ||
        (me.floor ?? 0) !== floor || (other.floor ?? 0) !== floor ||
        ![x, z, me.x, me.z, other.x, other.z].every(Number.isFinite)) return
    const [dx, dz] = delta(x, z, other.x, other.z)
    const distance = Math.hypot(dx, dz)
    if (!Number.isFinite(distance)) return
    return { self, locationId: me.locationId, dx, dz, distance }
  }

  function failure(id: string, frame: FollowFrame): FollowReason {
    if (frame.blocked || active && frame.self !== active.self) return 'blocked'
    const other = frame.heroes.find(h => h.id === id)
    if (!other) return 'hidden'
    if ((other.floor ?? 0) !== frame.floor || active && active.floor !== frame.floor) return 'floor'
    if (other.online === false) return 'offline'
    return 'hidden'
  }

  function start(id: string, frame: FollowFrame, catching = false) {
    cancel()
    const member = locate(id, frame)
    if (!member || frame.paused || (catching ? member.distance <= startRadius : member.distance > startRadius)) {
      interrupted = {id, reason: !member ? failure(id, frame) : frame.paused ? 'blocked' : catching ? 'arrived' : 'far'}
      return false
    }
    active = { catching, self: member.self, id, floor: frame.floor, locationId: member.locationId }
    return true
  }

  // undefined оставляет текущий путь, [] останавливает движение.
  function tick(frame: FollowFrame, now: number): Point[] | undefined {
    if (!active) return
    const member = locate(active.id, frame)
    if (!member || active.self !== member.self || active.locationId !== member.locationId ||
        active.floor !== frame.floor) {
      cancel(failure(active.id, frame))
      return []
    }
    if (active.catching ? member.distance <= startRadius : member.distance > loseRadius) {
      cancel(active.catching ? 'arrived' : 'distance')
      return []
    }
    const { distance, dx, dz } = member
    // Разные пороги остановки и старта гасят мелкие поправки координат.
    if (frame.paused || distance <= (destination ? spacing + .25 : spacing + .5)) {
      destination = undefined
      return []
    }
    if (now < nextPlan) return
    const { x, z } = frame
    const k = 1 - spacing / distance
    const to = offset(x, z, dx * k, dz * k)
    if (destination && Math.hypot(...delta(...destination, ...to)) < .25) return
    const path = route([x, z], to)
    // Длинный обход через другой квартал не подходит для ходьбы рядом.
    let length = 0, previous: Point = [x, z]
    for (const point of path ?? []) {
      length += Math.hypot(...delta(...previous, ...point))
      previous = point
    }
    if (!path?.length || !Number.isFinite(length) || length > (active.catching ? distance * 1.5 + 6 : loseRadius * 1.5)) {
      cancel('path')
      return []
    }
    destination = to
    nextPlan = now + replanMs
    return path
  }

  return { interruption: () => interrupted, target: () => active?.id, start, cancel, tick }
}
