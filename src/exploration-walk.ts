import { moveDurationMs, type StepPoint } from './move-steps'

/** Наличие режима не даёт прав на команду. Все разрешения приходят с доски. */
export type ExplorationWalk = {
  enabled: boolean
  setEnabled: (enabled: boolean) => void
  combat: boolean
  hero?: StepPoint & { id: string }
  paused: boolean
  ready: boolean
  paths: ReadonlyMap<string, { path: readonly StepPoint[] }>
  move: (id: string, x: number, y: number) => Promise<{ ok: boolean }>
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

/** Сервер допускает только четыре направления. По диагонали чередуем
 * оси, сохраняя для каждого нажатия и каждого шага отдельную проверку. */
export function walkDirection(keys: ReadonlySet<string>, yaw: number, previousAxis?: 'x' | 'y') {
  const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'))
  const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
  if (!forward && !right) return null
  const x = forward * Math.sin(yaw) + right * Math.cos(yaw)
  const y = -forward * Math.cos(yaw) + right * Math.sin(yaw)
  const diagonal = Math.min(Math.abs(x), Math.abs(y)) > .415 * Math.max(Math.abs(x), Math.abs(y))
  const stepX = diagonal && previousAxis ? previousAxis === 'y' : Math.abs(x) > Math.abs(y)
  return stepX ? { x: Math.sign(x), y: 0 } : { x: 0, y: Math.sign(y) }
}

export function walkDestination(walk: ExplorationWalk, delta: StepPoint) {
  if (!walk.enabled || walk.combat || !walk.ready || walk.paused || !walk.hero) return null
  const x = walk.hero.x + delta.x, y = walk.hero.y + delta.y
  // Сосед за стеной может быть достижим в обход. Для WASD это тупик.
  return walk.paths.get(`${x},${y}`)?.path.length === 1 ? { x, y } : null
}

export type WalkRequest = { actorId: string; from: StepPoint; to: StepPoint; started: number }

/** До ответа переносим вес внутри исходной клетки. Даже на медленной
 * сети центр фигурки не пересечёт её край. Здесь нет смены позиции в игре. */
export function walkAnticipation(request: WalkRequest, now: number) {
  return .43 * (1 - Math.exp(-Math.max(0, now - request.started) / 360))
}

/** Только подтверждение того же шага продолжает начатое движение. */
export function walkContinuation(shown: (WalkRequest & { progress: number }) | null, move: Pick<WalkRequest, 'actorId' | 'from' | 'to'>) {
  if (!shown || shown.actorId !== move.actorId || shown.from.x !== move.from.x || shown.from.y !== move.from.y
    || shown.to.x !== move.to.x || shown.to.y !== move.to.y) return undefined
  const start = shown.progress
  return (progress: number) => start + (1 - start) * progress
}

/** Один запрос в полёте. Удержание не накапливает команд. Даже после
 * ответа HTTP ждём проекцию с новой позицией героя и конец анимации. */
export function createWalkSteps(onReply?: () => void) {
  const keys = new Set<string>()
  let axis: 'x' | 'y' | undefined
  let sending = false
  let expected: WalkRequest | null = null
  let awaitingProjectionSince: number | null = null
  let earliest = 0
  const stop = () => { keys.clear(); axis = undefined }
  return {
    stop,
    press(key: string) { keys.add(key) },
    release(key: string) { keys.delete(key); if (!keys.size) axis = undefined },
    get held() { return keys.size > 0 },
    get waiting() { return sending },
    get request() { return expected },
    get busy() { return sending || Boolean(expected) },
    tick(now: number, walk: ExplorationWalk | undefined, yaw: number, animating: boolean) {
      if (!walk?.enabled || walk.combat || !walk.hero || walk.paused || (expected && expected.actorId !== walk.hero.id)) {
        stop()
        expected = null
        return
      }
      if (sending) return
      if (expected) {
        if (walk.hero.x !== expected.to.x || walk.hero.y !== expected.to.y) {
          awaitingProjectionSince ??= now
          if (now - awaitingProjectionSince > 2000) { stop(); expected = null }
          return
        }
        expected = null
      }
      if (!walk.ready) { stop(); return }
      if (animating || now < earliest) return
      const direction = walkDirection(keys, yaw, axis)
      if (!direction) return
      const target = walkDestination(walk, direction)
      if (!target) { stop(); return }
      axis = direction.x ? 'x' : 'y'
      earliest = now + moveDurationMs(1)
      sending = true
      expected = { actorId: walk.hero.id, from: { x: walk.hero.x, y: walk.hero.y }, to: target, started: now }
      awaitingProjectionSince = null
      const fail = () => { stop(); expected = null }
      void walk.move(walk.hero.id, target.x, target.y)
        .then(outcome => { if (!outcome.ok) fail() }, fail)
        .finally(() => { sending = false; onReply?.() })
    },
  }
}
