/**
 * Дверь и крышка сундука в движении — по смене проекции сервера, а не по
 * нажатию. Оба игрока получают одну и ту же проекцию (`map.doors`,
 * `map.props`), поэтому видят одно и то же движение; отклонённая команда
 * проекцию не меняет и ничего не двигает. Звук тех же перемен решает
 * `sceneActionAudioCues` (`src/action-audio.ts`) по тем же полям.
 *
 * Модуль только сравнивает снимки и даёт кривые поворота. Рисуют доски:
 * 2D — живой слой (`src/board-ambient.ts`), 3D — поворот узлов сцены
 * (`door-swing:*` из `src/board3d-walls.ts`, `hinge-lid` из
 * `src/board3d-props.ts`).
 */

/** Поворот створки: заметно, но не тормозит ход. */
export const DOOR_SWING_MS = 380
/** Крышка тяжелее: откидывается чуть дольше. */
export const LID_SWING_MS = 520

type DoorLike = { id: string; state: string }
type PropLike = {
  id: string
  assetId?: string
  state: string
  interaction?: { kind?: string } | null
  interactionKind?: string
}

export type SwingChange = { id: string; from: string; to: string }

const OPEN_DOOR_STATES = new Set(['open'])
const SHUT_DOOR_STATES = new Set(['closed', 'locked'])
const OPEN_CONTAINER_STATES = new Set(['open', 'taken', 'looted'])

/** Снимок состояний по id: то, с чем сравнивается следующая проекция. */
export function stateSnapshot(entries: readonly { id: string; state: string }[] | null | undefined): Map<string, string> {
  return new Map((entries ?? []).map((entry) => [entry.id, String(entry.state)]))
}

/**
 * Двери, у которых створка повернулась: закрытая (или запертая) стала открытой
 * и наоборот. Отпирание, выбитая дверь и дверь, впервые показанная туманом, —
 * без поворота створки.
 */
export function doorSwingChanges(previous: ReadonlyMap<string, string> | null, doors: readonly DoorLike[] | null | undefined): SwingChange[] {
  if (!previous) return []
  const changes: SwingChange[] = []
  for (const door of doors ?? []) {
    const from = previous.get(door.id)
    const to = String(door.state)
    if (from == null || from === to) continue
    const opening = SHUT_DOOR_STATES.has(from) && OPEN_DOOR_STATES.has(to)
    const closing = OPEN_DOOR_STATES.has(from) && SHUT_DOOR_STATES.has(to)
    if (opening || closing) changes.push({ id: door.id, from, to })
  }
  return changes
}

/** Сундук или саркофаг: предмет-контейнер или ассет с крышкой. */
export function propHasLid(prop: PropLike): boolean {
  if (prop.interaction?.kind === 'container' || prop.interactionKind === 'container') return true
  return /(^|[_-])(chest|sarcophagus)($|[_-])/u.test(String(prop.assetId ?? ''))
}

/** Крышки, которые открылись или закрылись. «Взято» после «открыто» крышку не двигает. */
export function lidSwingChanges(previous: ReadonlyMap<string, string> | null, props: readonly PropLike[] | null | undefined): SwingChange[] {
  if (!previous) return []
  const changes: SwingChange[] = []
  for (const prop of props ?? []) {
    if (!propHasLid(prop)) continue
    const from = previous.get(prop.id)
    const to = String(prop.state)
    if (from == null || from === to) continue
    if (OPEN_CONTAINER_STATES.has(from) !== OPEN_CONTAINER_STATES.has(to)) changes.push({ id: prop.id, from, to })
  }
  return changes
}

export function swingOpens(change: Pick<SwingChange, 'to'>): boolean {
  return OPEN_DOOR_STATES.has(change.to) || OPEN_CONTAINER_STATES.has(change.to)
}

/**
 * Доля поворота 0…1: створка трогается с места, разгоняется и в конце чуть
 * перехлёстывает (около 5 %) и отыгрывает. Середина хода — около середины
 * времени, чтобы поворот был виден весь, а не проскакивал в первой трети.
 */
export function swingEase(progress: number): number {
  const t = Math.max(0, Math.min(1, Number(progress) || 0))
  if (t === 0 || t === 1) return t
  const smooth = t * t * (3 - 2 * t)
  return smooth + .3 * Math.sin(Math.PI * t) * t * t
}

/**
 * Угол створки или крышки в долях полного открытия (0 — закрыто, 1 — открыто)
 * на доле времени `progress`.
 */
export function swingOpenness(change: Pick<SwingChange, 'to'>, progress: number): number {
  const eased = swingEase(progress)
  return swingOpens(change) ? eased : 1 - eased
}

export type ActiveSwing = SwingChange & { kind: 'door' | 'lid'; startedAt: number }

export function swingDuration(kind: ActiveSwing['kind']): number {
  return kind === 'door' ? DOOR_SWING_MS : LID_SWING_MS
}

/**
 * Оставить только недоигранные повороты. `startedAt: NaN` — поворот ждёт
 * первого кадра после пересборки сцены и ещё не начат.
 */
export function liveSwings<T extends ActiveSwing>(swings: readonly T[], now: number): T[] {
  return swings.filter((swing) => Number.isNaN(swing.startedAt) || now - swing.startedAt < swingDuration(swing.kind))
}
