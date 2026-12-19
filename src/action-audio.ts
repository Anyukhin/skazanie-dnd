/**
 * Звуки действий вне боевых реплик: отклик кнопок и вкладок, бросок кости,
 * начало своего хода, шаги по материалу клетки, двери, сундуки и добыча,
 * падение. Модуль чистый: он только решает, КАКОЙ ключ должен прозвучать и
 * КОГДА, и ничего не играет сам. Проигрывает `src/combat-audio.ts`
 * (`playAction`, `scheduleSteps`) из записей раздела `actions` того же
 * манифеста; пока записи нет, ключ молчит.
 *
 * Звук действия — следствие подтверждённого сервером изменения (шаг по
 * событию перемещения, дверь по смене её состояния в проекции, сундук по
 * смене состояния предмета). Исключение — щелчок своей кнопки: это отклик
 * интерфейса на жест, а не сообщение о мире.
 */
import type { BoardPoint } from './combat-animation'
import type { LootContainerCard, TacticalCell, TacticalDoorState, TacticalMaterial, TacticalSurface } from './types'

/** Семейство задаёт уровень громкости и частоту повторов (`combat-audio.ts`). */
export type ActionAudioFamily = 'ui' | 'dice' | 'turn' | 'alarm' | 'step' | 'door' | 'chest' | 'loot' | 'death'

export const ACTION_AUDIO_FAMILIES: readonly ActionAudioFamily[] = ['ui', 'dice', 'turn', 'alarm', 'step', 'door', 'chest', 'loot', 'death'] as const

/**
 * Полный словарь ключей раздела `actions`. Ключ вне словаря не звучит:
 * опечатка в вызове не должна молча подхватить чужую запись.
 */
export const ACTION_AUDIO_KEYS = [
  'ui:click', 'ui:tab', 'ui:confirm', 'ui:deny',
  'dice:roll',
  'turn:start', 'alarm:bell',
  'step', 'step:stone', 'step:wood', 'step:earth', 'step:grass', 'step:sand', 'step:metal',
  'step:ice', 'step:water', 'step:mud', 'step:rubble',
  'door:open', 'door:close', 'door:unlock', 'door:break',
  'chest:open',
  'loot:take',
  'death:fall',
] as const

export type ActionAudioKey = typeof ACTION_AUDIO_KEYS[number]

const KEY_SET: ReadonlySet<string> = new Set(ACTION_AUDIO_KEYS)

export function isActionAudioKey(value: unknown): value is ActionAudioKey {
  return typeof value === 'string' && KEY_SET.has(value)
}

export function actionAudioFamily(key: string): ActionAudioFamily | null {
  if (!isActionAudioKey(key)) return null
  return key.split(':')[0] as ActionAudioFamily
}

/**
 * Запасные ключи: пока у песка нет своей записи, он звучит землёй, а та —
 * общим шагом. Цепочка не выходит за семейство — дверь не звучит сундуком,
 * а отказ не подменяется щелчком другого смысла, кроме нейтрального `ui:click`.
 */
const ACTION_AUDIO_FALLBACKS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'ui:tab': ['ui:click'],
  'ui:confirm': ['ui:click'],
  'ui:deny': ['ui:click'],
  'step:stone': ['step'],
  'step:wood': ['step'],
  'step:earth': ['step'],
  'step:grass': ['step:earth', 'step'],
  'step:sand': ['step:earth', 'step'],
  'step:metal': ['step:stone', 'step'],
  'step:ice': ['step:stone', 'step'],
  'step:water': ['step'],
  'step:mud': ['step:water', 'step:earth', 'step'],
  'step:rubble': ['step:stone', 'step'],
  'door:break': ['door:open'],
})

/** Ключ и его запасные — в порядке поиска записи в манифесте. */
export function actionAudioKeyCandidates(key: string): string[] {
  if (!isActionAudioKey(key)) return []
  return [key, ...(ACTION_AUDIO_FALLBACKS[key] ?? [])]
}

/* --- Интерфейс --------------------------------------------------------- */

/**
 * Минимум от DOM-элемента, который нужен классификатору. Настоящий `Element`
 * ему соответствует; тест подставляет простой объект.
 */
export type ActionAudioElement = {
  tagName: string
  getAttribute(name: string): string | null
  parentElement: ActionAudioElement | null
  disabled?: boolean
}

const CONTROL_ROLES = new Set([
  'button', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'switch', 'checkbox', 'radio', 'link',
])
const CLICKABLE_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image'])
const DATA_SOUND_UI: Readonly<Record<string, ActionAudioKey>> = Object.freeze({
  click: 'ui:click',
  tab: 'ui:tab',
  confirm: 'ui:confirm',
  deny: 'ui:deny',
})

function isControl(element: ActionAudioElement): boolean {
  const tag = element.tagName.toUpperCase()
  if (tag === 'BUTTON' || tag === 'SUMMARY') return true
  if (tag === 'A') return element.getAttribute('href') !== null
  if (tag === 'INPUT') return CLICKABLE_INPUTS.has((element.getAttribute('type') ?? 'text').toLowerCase())
  const role = element.getAttribute('role')
  return role !== null && CONTROL_ROLES.has(role)
}

function isDisabled(element: ActionAudioElement): boolean {
  return element.disabled === true || element.getAttribute('aria-disabled') === 'true' || element.getAttribute('disabled') !== null
}

/** `data-sound` → ключ: `none` глушит, короткое имя или полный `ui:*` переопределяют. */
function dataSoundKey(value: string): ActionAudioKey | 'none' | null {
  const normalized = value.trim().toLowerCase()
  if (!normalized) return null
  if (normalized === 'none' || normalized === 'off') return 'none'
  if (DATA_SOUND_UI[normalized]) return DATA_SOUND_UI[normalized]
  return isActionAudioKey(normalized) && normalized.startsWith('ui:') ? normalized : null
}

/** Предков дальше этого не смотрим: длиннее любой реальной вложенности клиента. */
const MAX_ELEMENT_DEPTH = 64

/**
 * Ключ щелчка по элементу интерфейса или `null` (тишина).
 *
 * Ищется ближайший управляющий элемент (кнопка, ссылка, вкладка, флажок) от
 * цели события вверх. Ближайший `data-sound` — на самом элементе или на
 * контейнере — переопределяет выбор: `none` глушит целую область (доска с
 * клетками-кнопками), `confirm`/`deny`/`tab`/`click` задают смысл.
 * Отключённый элемент молчит. Подпись (`label`) и поле ввода не звучат:
 * щелчок по подписи браузер повторяет щелчком по её флажку, и звук был бы
 * двойным.
 */
export function actionAudioKeyForElement(target: ActionAudioElement | null | undefined): ActionAudioKey | null {
  let control: ActionAudioElement | null = null
  let override: ActionAudioKey | 'none' | null = null
  let insideTablist = false
  let depth = 0
  for (let node = target ?? null; node && depth < MAX_ELEMENT_DEPTH; node = node.parentElement, depth += 1) {
    if (typeof node.getAttribute !== 'function' || typeof node.tagName !== 'string') break
    if (override === null) {
      const sound = node.getAttribute('data-sound')
      if (sound !== null) override = dataSoundKey(sound)
    }
    if (!control && isControl(node)) control = node
    else if (control && node.getAttribute('role') === 'tablist') insideTablist = true
  }
  if (override === 'none') return null
  if (!control) return override
  if (isDisabled(control)) return null
  if (override) return override
  if (control.getAttribute('role') === 'tab' || insideTablist) return 'ui:tab'
  const type = control.getAttribute('type')?.toLowerCase()
  if (type === 'submit') return 'ui:confirm'
  return 'ui:click'
}

/* --- Шаги -------------------------------------------------------------- */

const MATERIAL_STEP: Readonly<Record<TacticalMaterial, ActionAudioKey>> = Object.freeze({
  stone: 'step:stone',
  marble: 'step:stone',
  wood: 'step:wood',
  earth: 'step:earth',
  grass: 'step:grass',
  sand: 'step:sand',
  metal: 'step:metal',
  ice: 'step:ice',
})

/** Покрытие клетки звучит поверх пола: лужа на камне — это вода. Масло — пол. */
const SURFACE_STEP: Readonly<Partial<Record<TacticalSurface, ActionAudioKey>>> = Object.freeze({
  water: 'step:water',
  mud: 'step:mud',
  ice: 'step:ice',
  rubble: 'step:rubble',
})

/**
 * Ключ шага по клетке. Нераскрытая клетка молчит: шаги в тумане выдавали бы
 * того, кого игрок не видит.
 */
export function stepAudioKeyForCell(cell: Pick<TacticalCell, 'material' | 'surface' | 'revealed'> | null | undefined): ActionAudioKey | null {
  if (!cell || cell.revealed !== true) return null
  return SURFACE_STEP[cell.surface] ?? MATERIAL_STEP[cell.material] ?? 'step'
}

export type MoveStepCue = {
  kind: string
  id?: string
  from: BoardPoint
  to: BoardPoint
  path: readonly BoardPoint[]
  durationMs: number
  motion?: 'full' | 'reduced'
}

export type MoveStepAudioEntry = {
  /** Номер клетки маршрута, на которую ступает фигурка (1…). */
  index: number
  point: BoardPoint
  key: string
  /** Момент от начала реплики перемещения, мс. */
  atMs: number
}

/** Маршрут как его рисуют доски: старт, путь, финиш без повторов подряд. */
export function moveStepRoute(cue: Pick<MoveStepCue, 'from' | 'to' | 'path'>): BoardPoint[] {
  const route: BoardPoint[] = [cue.from]
  for (const step of [...cue.path, cue.to]) {
    const last = route[route.length - 1]
    if (last.x !== step.x || last.y !== step.y) route.push(step)
  }
  return route
}

/** Обратная к монотонной кривой хода: в какой доле времени пройдена доля пути. */
function invertEasing(easing: (progress: number) => number, travel: number): number {
  let low = 0
  let high = 1
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const middle = (low + high) / 2
    if (easing(middle) < travel) low = middle
    else high = middle
  }
  return (low + high) / 2
}

/**
 * План шагов одной реплики перемещения. Шаг звучит, когда фигурка пересекает
 * середину пути к следующей клетке, — в тот кадр, когда доска рисует её уже
 * на новой клетке. Материал — той клетки, на которую ступают.
 *
 * `easing` — кривая хода доски (2D замедляется к концу, 3D идёт ровно);
 * без неё время делится поровну. Телепорт — не `move`, и шагов не даёт;
 * прыжок через несколько клеток внутри маршрута тоже не звучит шагом.
 * При сокращённом движении фигурка встаёт сразу — один шаг на финише.
 */
export function moveStepAudioPlan(
  cue: MoveStepCue,
  keyAt: (point: BoardPoint) => string | null | undefined,
  options: { easing?: (progress: number) => number } = {},
): MoveStepAudioEntry[] {
  if (cue.kind !== 'move' || !cue.from || !cue.to) return []
  const route = moveStepRoute(cue)
  const segments = route.length - 1
  if (segments < 1) return []
  const durationMs = Math.max(0, Number(cue.durationMs) || 0)
  const adjacent = (index: number) => {
    const from = route[index - 1]
    const to = route[index]
    return Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) === 1
  }
  if (cue.motion === 'reduced') {
    const last = route[segments]
    const key = adjacent(segments) ? keyAt(last) : null
    return key ? [{ index: segments, point: last, key, atMs: 0 }] : []
  }
  const easing = options.easing
  const entries: MoveStepAudioEntry[] = []
  for (let index = 1; index <= segments; index += 1) {
    if (!adjacent(index)) continue
    const point = route[index]
    const key = keyAt(point)
    if (!key) continue
    const travel = (index - .5) / segments
    const time = easing ? invertEasing(easing, travel) : travel
    entries.push({ index, point, key, atMs: Math.round(time * durationMs) })
  }
  return entries
}

/* --- Двери, сундуки, добыча ---------------------------------------------- */

export type SceneAudioSnapshot = {
  /** Кампания, место и этаж: при их смене прежние состояния не сравниваются. */
  sceneKey: string
  doors: ReadonlyMap<string, { state: TacticalDoorState; point: BoardPoint }>
  containers: ReadonlyMap<string, { state: string; point: BoardPoint }>
  loot: ReadonlyMap<string, { itemCount: number; emptied: boolean; point: BoardPoint | null }>
}

type SnapshotDoor = { id: string; x: number; y: number; state: TacticalDoorState }
type SnapshotProp = {
  id: string
  x: number
  y: number
  state: string
  interaction?: { kind: string } | null
  interactionKind?: string
}

function propIsContainer(prop: SnapshotProp): boolean {
  return prop.interaction?.kind === 'container' || prop.interactionKind === 'container'
}

/**
 * Снимок того, что игрок видит о дверях, сундуках и контейнерах добычи.
 * Источник — проекция сервера: карта сцены (`map.doors`, `map.props`) и
 * `loot_containers`. Проекция уже вырезает нераскрытое, поэтому снимок не
 * знает больше, чем показывает доска.
 */
export function sceneAudioSnapshot(input: {
  sceneKey: string
  map?: { doors?: readonly SnapshotDoor[]; props?: readonly SnapshotProp[] } | null
  lootContainers?: readonly Pick<LootContainerCard, 'id' | 'item_count' | 'status' | 'x' | 'y'>[] | null
}): SceneAudioSnapshot {
  const doors = new Map<string, { state: TacticalDoorState; point: BoardPoint }>()
  for (const door of input.map?.doors ?? []) doors.set(door.id, { state: door.state, point: { x: door.x, y: door.y } })
  const containers = new Map<string, { state: string; point: BoardPoint }>()
  for (const prop of input.map?.props ?? []) {
    if (propIsContainer(prop)) containers.set(prop.id, { state: String(prop.state ?? ''), point: { x: prop.x, y: prop.y } })
  }
  const loot = new Map<string, { itemCount: number; emptied: boolean; point: BoardPoint | null }>()
  for (const container of input.lootContainers ?? []) {
    loot.set(container.id, {
      itemCount: Math.max(0, Number(container.item_count) || 0),
      emptied: container.status === 'emptied',
      point: container.x == null || container.y == null ? null : { x: container.x, y: container.y },
    })
  }
  return { sceneKey: input.sceneKey, doors, containers, loot }
}

export type SceneActionAudioCue = {
  key: ActionAudioKey
  /** Устойчивый идентификатор перемены: дверь, предмет или контейнер. */
  id: string
  point: BoardPoint | null
}

function doorTransitionKey(previous: TacticalDoorState, next: TacticalDoorState): ActionAudioKey | null {
  if (previous === next) return null
  if (next === 'broken') return 'door:break'
  if (next === 'open') return 'door:open'
  if (previous === 'open' && (next === 'closed' || next === 'locked')) return 'door:close'
  if (previous === 'locked' && next === 'closed') return 'door:unlock'
  return null
}

/**
 * Что прозвучало между двумя снимками проекции. Звучит только перемена у
 * того, что было видно и раньше: дверь, впервые показанная туманом, или
 * труп, ставший контейнером, молчат. Смена места или этажа — не перемена.
 */
export function sceneActionAudioCues(previous: SceneAudioSnapshot | null, next: SceneAudioSnapshot): SceneActionAudioCue[] {
  if (!previous || previous.sceneKey !== next.sceneKey) return []
  const cues: SceneActionAudioCue[] = []
  for (const [id, door] of next.doors) {
    const before = previous.doors.get(id)
    const key = before ? doorTransitionKey(before.state, door.state) : null
    if (key) cues.push({ key, id: `door:${id}`, point: door.point })
  }
  for (const [id, container] of next.containers) {
    const before = previous.containers.get(id)
    if (!before || before.state === container.state) continue
    if (container.state === 'open' && before.state !== 'taken') cues.push({ key: 'chest:open', id: `prop:${id}`, point: container.point })
    else if (container.state === 'taken') cues.push({ key: 'loot:take', id: `prop:${id}`, point: container.point })
  }
  for (const [id, before] of previous.loot) {
    if (before.emptied || before.itemCount <= 0) continue
    const after = next.loot.get(id)
    if (!after || after.emptied || after.itemCount < before.itemCount) {
      cues.push({ key: 'loot:take', id: `loot:${id}`, point: after?.point ?? before.point })
    }
  }
  return cues
}

/* --- Начало своего хода ---------------------------------------------------- */

/**
 * Звучит ли «твой ход»: очередь перешла к герою, которым управляет зритель.
 * Первый снимок кампании (нет прежнего хода) и повтор того же хода молчат.
 */
export function turnStartAudioKey(input: {
  previousActorId: string | null | undefined
  actorId: string | null | undefined
  combatActive: boolean
  controlledActorIds: readonly string[]
}): ActionAudioKey | null {
  const { previousActorId, actorId } = input
  if (!input.combatActive || !actorId || previousActorId == null || previousActorId === actorId) return null
  return input.controlledActorIds.includes(actorId) ? 'turn:start' : null
}
