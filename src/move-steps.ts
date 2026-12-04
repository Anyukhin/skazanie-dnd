/**
 * Шаг по клеткам: одна шкала времени для 2D, 3D и звука шагов.
 *
 * Маршрут берётся из подтверждённого сервером события (`ActorMoved.payload.path`,
 * реплика `move` в `combat-animation.ts`) — здесь он не ищется заново. Модуль
 * только решает, как пройти уже известные клетки: сколько длится клетка, где
 * фигурка внутри клетки в данный момент, куда она смотрит и насколько
 * приподнята в шаге. Доски рисуют по этому кадру, а план звука шагов
 * (`moveStepAudioPlan`, `src/action-audio.ts`) ставит шаг ровно в тот момент,
 * когда фигурка переходит середину пути к следующей клетке.
 */

export type StepPoint = { x: number; y: number }

/** Шаг короткого пути: ориентир 120–180 мс на клетку. */
export const MOVE_CELL_SLOW_MS = 180
export const MOVE_CELL_FAST_MS = 120
/** Длинный путь ускоряется: начиная с этой клетки каждая следующая — быстрее. */
const MOVE_CADENCE_FROM_CELLS = 4
const MOVE_CADENCE_STEP_MS = 6
/** Самый длинный путь всё равно укладывается в это время. */
export const MOVE_TOTAL_MAX_MS = 2_000
/** Один шаг короче этого не показывается: глаз не успевает увидеть движение. */
export const MOVE_TOTAL_MIN_MS = 320

/**
 * Толчок внутри шага. Фигурка ускоряется от одной клетки и замедляется к
 * следующей, но не останавливается: скорость меняется от 45 до 155 % средней.
 * Кривая симметрична, середина клетки приходится ровно на середину времени
 * клетки — это момент шага в звуке.
 */
const STEP_SURGE = .55

/** Сколько миллисекунд занимает одна клетка пути из `segments` клеток. */
export function moveCellMs(segments: number): number {
  const count = Math.max(1, Math.floor(Number(segments) || 0))
  const cadence = Math.max(MOVE_CELL_FAST_MS, MOVE_CELL_SLOW_MS - Math.max(0, count - MOVE_CADENCE_FROM_CELLS) * MOVE_CADENCE_STEP_MS)
  return Math.min(cadence, MOVE_TOTAL_MAX_MS / count)
}

/** Длительность всей реплики перемещения по числу клеток. */
export function moveDurationMs(segments: number): number {
  const count = Math.max(1, Math.floor(Number(segments) || 0))
  return Math.max(MOVE_TOTAL_MIN_MS, Math.round(count * moveCellMs(count)))
}

/**
 * Маршрут как его проходит фигурка: старт, путь, финиш без повторов подряд.
 * Сервер кладёт конечную клетку последней в `path`, а стартовую не кладёт;
 * повтор `to` дал бы пустой последний отрезок.
 */
export function moveRoutePoints(cue: { from: StepPoint; to: StepPoint; path: readonly StepPoint[] }): StepPoint[] {
  const route: StepPoint[] = [cue.from]
  for (const step of [...cue.path, cue.to]) {
    const last = route[route.length - 1]
    if (last.x !== step.x || last.y !== step.y) route.push(step)
  }
  return route
}

/** Положение внутри клетки по доле её времени: толчок и постановка ноги. */
export function stepEase(local: number): number {
  const t = Math.max(0, Math.min(1, Number(local) || 0))
  return t - Math.sin(2 * Math.PI * t) * STEP_SURGE / (2 * Math.PI)
}

export type MoveStepFrame = {
  /** Положение фигурки в клетках (дробное). */
  x: number
  y: number
  /** Номер отрезка маршрута, который сейчас проходится (0…). */
  segment: number
  /** Доля времени текущей клетки, 0…1. */
  local: number
  /** Подъём шага: 0 на клетке, 1 в середине перехода. */
  lift: number
  /**
   * Направление движения, радианы `atan2(dx, dy)` — тот же отсчёт, что у
   * поворота 3D-фигурки вокруг оси Y. `null` — стоит на месте.
   */
  heading: number | null
  /** Пройденная доля пути в клетках (0…segments). */
  travel: number
}

/** Кадр шага по маршруту при доле времени реплики `progress` (0…1). */
export function moveStepFrame(route: readonly StepPoint[], progress: number): MoveStepFrame {
  const start = route[0] ?? { x: 0, y: 0 }
  const segments = route.length - 1
  if (segments < 1) return { x: start.x, y: start.y, segment: 0, local: 1, lift: 0, heading: null, travel: 0 }
  const travel = Math.max(0, Math.min(1, Number(progress) || 0)) * segments
  const segment = Math.min(segments - 1, Math.floor(travel))
  const local = Math.min(1, travel - segment)
  const from = route[segment]
  const to = route[segment + 1]
  const eased = stepEase(local)
  const moving = from.x !== to.x || from.y !== to.y
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased,
    segment,
    local,
    lift: moving ? Math.sin(local * Math.PI) : 0,
    heading: moving ? Math.atan2(to.x - from.x, to.y - from.y) : null,
    travel,
  }
}

/**
 * Очередь показа не копится. Если за текущей репликой в очереди ещё
 * `backlogMs` показа (автоход нескольких врагов подряд), следующая реплика
 * ускоряется так, чтобы хвост очереди догнал игру за ~`targetMs`. Пока
 * очередь короткая, длительность не меняется.
 */
export const ANIMATION_BACKLOG_TARGET_MS = 2_400
const ANIMATION_CATCH_UP_FLOOR_MS = 90

export function catchUpDurationMs(durationMs: number, backlogMs: number, targetMs = ANIMATION_BACKLOG_TARGET_MS): number {
  const duration = Math.max(0, Number(durationMs) || 0)
  const total = duration + Math.max(0, Number(backlogMs) || 0)
  if (total <= targetMs || duration <= ANIMATION_CATCH_UP_FLOOR_MS) return duration
  // Не быстрее чем вдвое: шаг и удар остаются различимыми.
  const scale = Math.max(.5, targetMs / total)
  return Math.max(ANIMATION_CATCH_UP_FLOOR_MS, Math.round(duration * scale))
}

/* --- Камера за идущим ------------------------------------------------------- */

/** После ручного сдвига камеры она не трогается столько времени. */
export const CAMERA_USER_HOLD_MS = 2_500

/** Может ли показ сам двигать камеру: игрок её сейчас не ведёт и не вёл только что. */
export function cameraFollowAllowed(now: number, lastUserCameraAt: number | null | undefined, userDragging = false): boolean {
  if (userDragging) return false
  return lastUserCameraAt == null || now - lastUserCameraAt >= CAMERA_USER_HOLD_MS
}

export type ScreenBox = { left: number; top: number; width: number; height: number }

/**
 * Сдвиг поля (в экранных пикселях), чтобы идущий не ушёл за край. Пока все
 * точки внутри поля с отступом `margin` (доля стороны), сдвига нет. Иначе
 * поле сдвигается ровно настолько, чтобы путь вошёл в поле с отступом:
 * камера доводит, а не перецентрирует. Путь шире поля — по центру встаёт
 * конечная клетка.
 */
export function followShift(view: ScreenBox, points: readonly StepPoint[], margin = .1): { dx: number; dy: number } | null {
  if (!points.length || view.width <= 0 || view.height <= 0) return null
  const axis = (values: number[], start: number, size: number, last: number) => {
    const inset = size * margin
    const low = start + inset
    const high = start + size - inset
    const min = Math.min(...values)
    const max = Math.max(...values)
    if (max - min > high - low) return start + size / 2 - last
    if (min < low) return low - min
    if (max > high) return high - max
    return 0
  }
  const last = points[points.length - 1]
  const dx = Math.round(axis(points.map((point) => point.x), view.left, view.width, last.x))
  const dy = Math.round(axis(points.map((point) => point.y), view.top, view.height, last.y))
  return dx === 0 && dy === 0 ? null : { dx, dy }
}

/**
 * 3D: идущий подходит к краю кадра. `ndc` — координаты фигурки после
 * проекции камеры (−1…1). Середина кадра камеру не трогает.
 */
export function walkerNearFrameEdge(ndc: { x: number; y: number }, edge = .6): boolean {
  return Math.abs(ndc.x) > edge || Math.abs(ndc.y) > edge
}
