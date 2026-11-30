/**
 * Чистые помощники «бой читается» (задача И1): чем бьёт щелчок по врагу по
 * умолчанию, плашка броска под строкой боя и строки хроники по существам.
 * Компоненты зовут их, а тесты (`test/combat-readability.test.mjs`)
 * проверяют без браузера.
 */
import type { BattleEvent } from './types'

/** Боевая вещь героя в том виде, в каком её видит панель действий. */
export type WeaponCandidate = {
  id: string
  type: string
  equipped?: boolean
  equipped_slot?: string | null
  combat?: { kind?: string } | null
}

/**
 * Чем бьёт щелчок по врагу, пока игрок сам ничего не выбрал на панели.
 * `base` — идентификатор плитки «Базовая атака» (`BASE_ATTACK_ID`).
 *
 * Первым идёт оружие главной руки: воин с длинным мечом и щитом бьёт мечом, а
 * не кулаком. Вторая рука (`equipped_slot: 'off_hand'`) — только если главной
 * нет. Без надетого оружия — первое оружие из сумки, как и раньше; без оружия
 * вовсе — базовая атака (безоружный герой, монах). Метательная область
 * (граната) щелчком по врагу не бросается, поэтому выбором по умолчанию не
 * бывает никогда.
 */
export function defaultWeaponSelectionId(items: readonly WeaponCandidate[], base: string): string {
  const weapons = items.filter((item) => item.type === 'weapon' && item.combat?.kind !== 'thrown-area')
  const mainHand = weapons.find((item) => item.equipped && item.equipped_slot !== 'off_hand')
  const offHand = weapons.find((item) => item.equipped)
  return (mainHand ?? offHand ?? weapons[0])?.id ?? base
}

/** Что панель помнит о выборе оружия: чей ход, был ли выбор явным и что было по умолчанию. */
export type WeaponChoiceMemory = { actorId: string; explicit: boolean; defaultId: string }

/**
 * Следующий выбор оружия после того, как у героя поменялись вещи или ход.
 *
 * - Сменился герой — выбор по умолчанию, явный выбор забыт.
 * - Вещи появились позже места героя (готовый лист, мастер героя, открытая
 *   вкладка) или в «Вещах» сменили оружие главной руки — панель идёт за
 *   главной рукой, если игрок сам ничего не выбирал или выбрал как раз прежнее
 *   оружие по умолчанию.
 * - Выбранной вещи больше нет (продана, выброшена) — выбор по умолчанию.
 * - Иначе явный выбор игрока остаётся как есть.
 */
export function nextWeaponSelection(
  memory: WeaponChoiceMemory | null,
  input: { actorId: string; selectedId: string; defaultId: string; availableIds: readonly string[]; base: string },
): { selectedId: string; memory: WeaponChoiceMemory } {
  const fresh = { selectedId: input.defaultId, memory: { actorId: input.actorId, explicit: false, defaultId: input.defaultId } }
  if (!memory || memory.actorId !== input.actorId) return fresh
  const selectionGone = input.selectedId !== input.base && !input.availableIds.includes(input.selectedId)
  if (selectionGone) return fresh
  if (memory.defaultId !== input.defaultId) {
    const followDefault = !memory.explicit || input.selectedId === memory.defaultId
    return followDefault ? fresh : { selectedId: input.selectedId, memory: { ...memory, defaultId: input.defaultId } }
  }
  return { selectedId: input.selectedId, memory }
}

/* ── Плашка броска под строкой боя ─────────────────────────────────────── */

/**
 * Что показать под строкой боя. Собирается только из полей, которые сервер
 * прислал этому зрителю (`battleLog`, проекция зрителя): нет `roll.die` — нет
 * кости и модификатора, только итог; нет `roll.difficulty` — нет КД или СЛ.
 * Ничего не досчитывается из соседних полей, текст сервера не разбирается.
 */
export type BattleRollPlate = {
  /** Кости d20 по порядку; `kept` — та, что пошла в итог (при преимуществе и помехе их две). */
  dice: Array<{ value: number; kept: boolean }>
  modifier: number | null
  total: number | null
  against: { label: 'КД' | 'СЛ'; value: number } | null
  outcome: { label: string; tone: 'hit' | 'miss' | 'crit' | 'success' | 'failure' } | null
  mode: 'advantage' | 'disadvantage' | null
  reasons: string[]
  /** Нанесённый урон: только сумма и вид — костей урона проекция не отдаёт. */
  damage: { amount: number; type: string | null } | null
  healing: number | null
}

const finiteNumber = (value: unknown): number | null => {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const DEATH_SAVE_OUTCOMES: Record<string, { label: string; tone: 'success' | 'failure' }> = {
  revived: { label: 'натуральная 20 — 1 ОЗ', tone: 'success' },
  stabilized: { label: 'стабилизация', tone: 'success' },
  died: { label: 'смерть', tone: 'failure' },
  success: { label: 'успех', tone: 'success' },
}

/** Плашка броска одной записи боя или `null`, если показывать нечего. */
export function battleRollPlate(event: BattleEvent): BattleRollPlate | null {
  const roll = event.roll
  const die = finiteNumber(roll?.die)
  const knownDie = die != null && die > 0
  const rolled = Array.isArray(event.rollDice) ? event.rollDice.map(finiteNumber).filter((value): value is number => value != null && value > 0) : []
  // Кость, которая пошла в итог, отмечается один раз: при двух равных костях
  // вторая не становится «тоже взятой».
  let keptMarked = false
  const dice = knownDie
    ? (rolled.length && rolled.includes(die) ? rolled : [die]).map((value) => {
      const kept = !keptMarked && value === die
      if (kept) keptMarked = true
      return { value, kept }
    })
    : []
  const mode = event.rollMode === 'advantage' || event.rollMode === 'disadvantage' ? event.rollMode : null
  const reasons = mode
    ? [...new Set(((mode === 'advantage' ? event.advantageReasons : event.disadvantageReasons) ?? []).map((reason) => String(reason).trim()).filter(Boolean))]
    : []
  const difficulty = finiteNumber(roll?.difficulty)
  const damageAmount = finiteNumber(event.damage)
  const damage = damageAmount != null && damageAmount > 0 ? { amount: damageAmount, type: event.damageType ? String(event.damageType) : null } : null
  const base = {
    dice,
    modifier: knownDie ? finiteNumber(roll?.modifier) : null,
    total: finiteNumber(roll?.total),
    mode,
    reasons,
    damage: null as BattleRollPlate['damage'],
    healing: null as number | null,
  }
  if (event.type === 'attack') {
    if (!roll) return damage ? { ...base, total: null, against: null, outcome: null, damage } : null
    const outcome = event.critical && roll.hit
      ? { label: 'критическое попадание', tone: 'crit' as const }
      : roll.hit ? { label: 'попадание', tone: 'hit' as const } : { label: 'промах', tone: 'miss' as const }
    return { ...base, against: difficulty != null ? { label: 'КД', value: difficulty } : null, outcome, damage: roll.hit ? damage : null }
  }
  if (event.type === 'spell-save' || event.type === 'concentration-save') {
    if (!roll && !event.automaticSuccess) return damage ? { ...base, against: null, outcome: null, damage } : null
    const success = event.result === 'success'
    const label = event.automaticSuccess
      ? 'автоматический успех'
      : event.type === 'concentration-save' ? (success ? 'концентрация сохранена' : 'концентрация прервана') : (success ? 'успех' : 'провал')
    return { ...base, against: difficulty != null ? { label: 'СЛ', value: difficulty } : null, outcome: { label, tone: success || event.automaticSuccess ? 'success' : 'failure' }, damage }
  }
  if (event.type === 'death-save') {
    if (!roll) return null
    const outcome = DEATH_SAVE_OUTCOMES[String(event.result)] ?? { label: 'провал', tone: 'failure' as const }
    return { ...base, against: null, outcome }
  }
  if (event.type === 'spell-damage' || event.type === 'area-attack') {
    return damage ? { ...base, dice: [], modifier: null, total: null, mode: null, reasons: [], against: null, outcome: null, damage } : null
  }
  if (event.type === 'healing') {
    const healing = finiteNumber(event.healing)
    return healing != null && healing > 0 ? { ...base, dice: [], modifier: null, total: null, mode: null, reasons: [], against: null, outcome: null, healing } : null
  }
  return null
}

/* ── Строки хроники по существам ───────────────────────────────────────── */

/** Записи боя, которые читаются как поступок существа; служебные (`turn-end`, начало боя) — нет. */
export const COMBAT_BEAT_TYPES: ReadonlySet<BattleEvent['type']> = new Set<BattleEvent['type']>([
  'move', 'attack', 'area-attack', 'equipment', 'spell', 'spell-save', 'spell-damage', 'healing',
  'action', 'reaction', 'summon', 'summon-end', 'death-save', 'death-save-damage', 'hero-stabilized',
  'concentration-save', 'concentration-end', 'npc-item', 'beast-tamed', 'captive-taken',
])

export type CombatBeatGroup = { actorId: string | null; events: BattleEvent[] }

/**
 * Записи одного хода, разложенные по существам: подряд идущие записи одного
 * `actorId` — одна строка. «Огр 1 бьёт…, Багбир 1 сокращает дистанцию…,
 * Багбир 1 атакует…» — две строки: Огр 1 и Багбир 1.
 */
export function combatBeatGroups(events: readonly BattleEvent[]): CombatBeatGroup[] {
  const groups: CombatBeatGroup[] = []
  for (const event of events) {
    if (!COMBAT_BEAT_TYPES.has(event.type)) continue
    const actorId = event.actorId ?? null
    const last = groups.at(-1)
    if (last && last.actorId === actorId) last.events.push(event)
    else groups.push({ actorId, events: [event] })
  }
  return groups
}

/* ── Привязка записей боя к строке летописи ───────────────────────────── */

/**
 * Что уже видел этот клиент: идентификаторы строк летописи и записей боя.
 * `pending` — новые записи боя, которые пришли без своей строки летописи и
 * ждут её не дольше одного следующего обновления.
 */
export type CombatChronicleCursor = {
  messageIds: ReadonlySet<string>
  eventIds: ReadonlySet<string>
  pending: readonly string[]
  pendingAge: number
}

/** Больше записей на одну строку не бывает даже у хода шести врагов с реакциями. */
export const COMBAT_BEATS_PER_LINE_LIMIT = 32

type ChronicleMessageLike = { id: string; speaker?: string; timestamp?: string }
type BattleEventLike = { id: string; type: BattleEvent['type'] }

/**
 * Строка летописи боевого хода (`combat-…`) и записи боя, сделанные тем же
 * коммитом, приходят одним обновлением комнаты: одним кадром потока или одним
 * ответом на команду. Ни у строки, ни у записи нет ссылки друг на друга, поэтому
 * привязку видит только клиент, который застал это обновление. Правила строгие:
 * ровно одна новая боевая строка или пара «реплика рассказчика о критическом
 * ударе + системная строка хода» с одним временем (одна минута; тогда
 * берётся системная), и хотя бы одна новая запись боя. Иначе (кадры
 * схлопнулись, после загрузки догнали несколько ходов) — привязки нет: лучше
 * строка без плашки, чем чужой бросок под ней. История, застанная при загрузке,
 * не привязывается вовсе.
 */
export function advanceCombatChronicle(
  cursor: CombatChronicleCursor | null,
  messages: readonly ChronicleMessageLike[],
  battleLog: readonly BattleEventLike[],
): { cursor: CombatChronicleCursor; links: Array<{ messageId: string; eventIds: string[] }> } {
  // Виденное копится, а не заменяется текущим снимком: устаревший снимок
  // (ответ команды позади живого кадра) иначе «забывает» записи, и следующий
  // кадр привязал бы их второй раз — к чужой строке.
  const messageIds = new Set(cursor?.messageIds ?? [])
  for (const message of messages) messageIds.add(message.id)
  const eventIds = new Set(cursor?.eventIds ?? [])
  for (const event of battleLog) eventIds.add(event.id)
  if (!cursor) return { cursor: { messageIds, eventIds, pending: [], pendingAge: 0 }, links: [] }
  const freshMessages = messages.filter((message) => !cursor.messageIds.has(message.id) && message.id.startsWith('combat-'))
  const freshEvents = battleLog.filter((event) => !cursor.eventIds.has(event.id) && COMBAT_BEAT_TYPES.has(event.type)).map((event) => event.id)
  const next = (pending: readonly string[], pendingAge: number) => ({ messageIds, eventIds, pending, pendingAge })
  if (freshMessages.length) {
    const systemMessages = freshMessages.filter((message) => message.speaker === 'system')
    // Время строки — «ЧЧ:ММ» сервера; пара одного коммита стоит в одной минуте.
    const stamps = new Set(freshMessages.map((message) => String(message.timestamp ?? '')))
    const oneCommit = stamps.size === 1 && !stamps.has('')
    const target = freshMessages.length === 1 ? freshMessages[0]
      : freshMessages.length === 2 && systemMessages.length === 1 && oneCommit ? systemMessages[0]
      : null
    const pool = [...cursor.pending, ...freshEvents]
    // Строка найдена — забирает всё ожидавшее; не найдена (неоднозначно) — ожидавшее сгорает.
    // Слишком много записей разом — это догрузка истории, а не один ход.
    const linkable = target && pool.length > 0 && pool.length <= COMBAT_BEATS_PER_LINE_LIMIT
    return { cursor: next([], 0), links: linkable ? [{ messageId: target.id, eventIds: pool }] : [] }
  }
  if (!freshEvents.length) return { cursor: next(cursor.pending, cursor.pendingAge), links: [] }
  // Записи без строки ждут одно следующее обновление; более старые сгорают.
  return cursor.pending.length && cursor.pendingAge < 1
    ? { cursor: next([...cursor.pending, ...freshEvents], cursor.pendingAge + 1), links: [] }
    : { cursor: next(freshEvents, 0), links: [] }
}

/** Сколько поле показывает ход одного существа, которым игрок не управляет. */
export const COMBAT_TURN_SHOW_LIMIT_MS = 1_200
const COMBAT_CUE_FLOOR_MS = 90

/** Реплика очереди анимаций в той мере, в какой её касается темп показа. */
export type PaceableCue = { kind: string; durationMs: number; actorId?: string }

/** Чей поступок показывает реплика: у удара, хода и заклинания — деятель, у вспышки урона — никто. */
export function cueActorId(cue: PaceableCue): string | null {
  return typeof cue.actorId === 'string' && cue.actorId ? cue.actorId : null
}

/**
 * Ход существа — подряд идущие реплики одного деятеля вместе с вспышками урона
 * и выбыванием после них. Ход существа, которое `paced` отмечает (враг, NPC),
 * сжимается пропорционально до `limitMs`; сами реплики, порядок и общий бюджет
 * очереди не меняются, свой ход героя не ускоряется.
 */
export function paceCombatCuesPerActor<T extends PaceableCue>(
  cues: readonly T[],
  paced: (actorId: string) => boolean,
  limitMs = COMBAT_TURN_SHOW_LIMIT_MS,
): T[] {
  const result = [...cues]
  let start = 0
  while (start < result.length) {
    const actorId = cueActorId(result[start])
    let end = start + 1
    while (end < result.length) {
      const nextActor = cueActorId(result[end])
      if (nextActor && nextActor !== actorId) break
      end += 1
    }
    if (actorId && paced(actorId)) {
      const total = result.slice(start, end).reduce((sum, cue) => sum + Math.max(0, cue.durationMs), 0)
      if (total > limitMs) {
        const scale = limitMs / total
        for (let index = start; index < end; index += 1) {
          const cue = result[index]
          result[index] = { ...cue, durationMs: Math.max(Math.min(cue.durationMs, COMBAT_CUE_FLOOR_MS), Math.round(cue.durationMs * scale)) }
        }
      }
    }
    start = end
  }
  return result
}

/**
 * Новая часть журнала боя: от первой ещё не виденной записи до конца. Очередь
 * анимаций строится по ней, а не по всему журналу, — иначе бюджет пакета
 * делится и на давно показанные удары, и ход врага пролетает за треть
 * секунды. `seen` пополняется всеми записями журнала.
 */
export function unseenBattleLogSuffix<T extends { id: string }>(events: readonly T[], seen: Set<string>): T[] {
  const first = events.findIndex((event) => !seen.has(event.id))
  for (const event of events) seen.add(event.id)
  return first < 0 ? [] : events.slice(first)
}

/**
 * Короткая подпись врага на 2D-поле: имя целиком, если влезает, иначе первое
 * слово (усечённое) и номер — номер различает одинаковых врагов и не режется.
 * Полное имя остаётся в `aria-label` и подписи при наведении.
 */
export function shortEnemyLabel(name: string, max = 8): string {
  if (max < 4) {
    // Тесная клетка: номер различает одинаковых врагов, без номера — три буквы.
    const clean = String(name ?? '').trim()
    return /(\d+)$/u.exec(clean)?.[1] ?? clean.slice(0, max)
  }
  const clean = String(name ?? '').trim().replace(/\s+/gu, ' ')
  if (clean.length <= max) return clean
  const numbered = /^(.*?)[\s-]*(\d+)$/u.exec(clean)
  const number = numbered ? numbered[2] : ''
  const base = (numbered ? numbered[1] : clean).split(/[\s-]/u)[0] || clean
  const room = Math.max(3, max - (number ? number.length + 1 : 0))
  const head = base.length <= room ? base : `${base.slice(0, room - 1)}.`
  return number ? `${head} ${number}` : head
}
