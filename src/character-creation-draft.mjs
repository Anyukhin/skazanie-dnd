/**
 * Чистые правила мастера создания героя: черновик между открытиями мастера,
 * бюджет стартовых покупок, покупка характеристик за очки с предпросмотром
 * чисел 1 уровня и список «перед созданием».
 *
 * Отдельный `.mjs` рядом с `CharacterCreationWizard.tsx` — по той же причине,
 * по какой рядом с `LootPanel.tsx` лежит `loot-panel-rules.mjs`: корпус
 * запускает тесты обычным `node --test`, а то, что живёт внутри `.tsx`, до
 * теста доезжает только регулярочным обходом исходника, который не отличает
 * сохранённый черновик от потерянного.
 *
 * Своих правил игры здесь нет. Хранилище — удобство одной вкладки браузера,
 * а не источник истины: восстановленный черновик проходит те же `validateStep`
 * и серверный импорт героя, что и набранный заново, и серверный отказ
 * `PURCHASES_OVER_BUDGET` остаётся последней защитой бюджета.
 */

/**
 * Версия записи черновика. Поменялась форма `CreationDraft` несовместимо —
 * поднимается версия, и старая запись молча не читается: лучше начать мастер
 * заново, чем подставить игроку полуразобранный выбор.
 */
export const CREATION_DRAFT_VERSION = 1

// У записей v1 в ключе было только отображаемое имя. Доказать, что их
// оставил именно этот игрок, нельзя. Не читаем и не удаляем старые записи.
const DRAFT_KEY_PREFIX = 'skazanie-hero-draft-v2'

/**
 * Ключ черновика учитывает кампанию, аккаунт, место героя, редакцию и набор книг.
 *
 * Плейтест 2026-10-04, OB-01: черновик не должен переходить ни к другому
 * герою, ни в другую кампанию — `hero-slot-1` есть в каждой кампании, поэтому
 * одного идентификатора места мало. Нужен также уникальный id игрока, ведь
 * отображаемые имена разных учётных записей могут совпадать.
 *
 * @param {{ campaignCode?: string | null, accountId?: string | null, playerId?: string | null, rulesetId?: string | null, catalogPolicyId?: string | null }} parts
 * @returns {string | null}
 */
export function creationDraftKey({ campaignCode, accountId, playerId, rulesetId, catalogPolicyId } = {}) {
  const campaign = String(campaignCode ?? '').trim()
  const account = String(accountId ?? '').trim()
  const player = String(playerId ?? '').trim()
  if (!campaign || !account || !player) return null
  const parts = [campaign, account, player, String(rulesetId ?? '').trim() || 'default', catalogPolicyId ?? '']
  return `${DRAFT_KEY_PREFIX}:${parts.map((part) => encodeURIComponent(part)).join(':')}`
}

/**
 * Хранилище вкладки. Выбран `sessionStorage`, а не `localStorage`: черновик
 * переживает закрытие мастера и перезагрузку страницы, но не копится годами в
 * браузере и не встречает следующего человека за общим компьютером. Доступ к
 * хранилищу может бросить исключение (приватный режим, запрет сайта) — тогда
 * мастер работает как прежде, без черновика.
 *
 * @returns {Storage | null}
 */
export function sessionDraftStorage() {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

/**
 * Прочитать черновик. Любая порча — чужая версия, не объект, битый JSON,
 * исключение хранилища — даёт `null`, а не ошибку: мастер тогда просто
 * открывается с первого шага.
 *
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @param {string | null | undefined} key
 * @returns {{ draft: Record<string, unknown>, step: string | null, furthestStep: string | null } | null}
 */
export function readCreationDraft(storage, key) {
  if (!storage || !key) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || parsed.version !== CREATION_DRAFT_VERSION) return null
    const draft = parsed.draft
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return null
    return {
      draft,
      step: typeof parsed.step === 'string' ? parsed.step : null,
      furthestStep: typeof parsed.furthestStep === 'string' ? parsed.furthestStep : null,
    }
  } catch {
    return null
  }
}

/**
 * Записать черновик. Возвращает, удалось ли: переполненное или закрытое
 * хранилище не должно ронять мастер посреди выбора.
 *
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {string | null | undefined} key
 * @param {{ draft: unknown, step?: string | null, furthestStep?: string | null }} payload
 * @returns {boolean}
 */
export function writeCreationDraft(storage, key, { draft, step = null, furthestStep = null }) {
  if (!storage || !key) return false
  try {
    storage.setItem(key, JSON.stringify({ version: CREATION_DRAFT_VERSION, draft, step, furthestStep }))
    return true
  } catch {
    return false
  }
}

/**
 * Стереть черновик — после успешного создания героя или когда черновик снова
 * совпал с нетронутым мастером.
 *
 * @param {Pick<Storage, 'removeItem'> | null | undefined} storage
 * @param {string | null | undefined} key
 */
export function clearCreationDraft(storage, key) {
  if (!storage || !key) return
  try {
    storage.removeItem(key)
  } catch {
    /* Закрытое хранилище ничего и не держит. */
  }
}

/**
 * Наложить сохранённый черновик на свежий. Берутся только поля, которые
 * свежий черновик знает, и только той же формы: массив — массивом, объект —
 * объектом, строка — строкой. Необязательные поля без значения по умолчанию
 * перечисляются отдельно вместе с ожидаемым типом. Всё остальное остаётся
 * значением по умолчанию: подменённая или устаревшая запись не должна уронить
 * мастер на `undefined.str`.
 *
 * @template {Record<string, unknown>} T
 * @param {T} base
 * @param {Record<string, unknown> | null | undefined} stored
 * @param {Record<string, 'boolean' | 'string' | 'number'>} [optional]
 * @returns {T}
 */
export function mergeCreationDraft(base, stored, optional = {}) {
  /** @type {Record<string, unknown>} */
  const merged = { ...base }
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return /** @type {T} */ (merged)
  for (const [key, value] of Object.entries(stored)) {
    if (value === null || value === undefined) continue
    if (!Object.hasOwn(base, key)) {
      if (optional[key] && typeof value === optional[key]) merged[key] = value
      continue
    }
    const fallback = base[key]
    if (fallback === null || fallback === undefined) continue
    if (Array.isArray(fallback) !== Array.isArray(value) || typeof fallback !== typeof value) continue
    merged[key] = value
  }
  return /** @type {T} */ (merged)
}

/**
 * Медь в подпись золотом: 8500 → «85 зм», 150 → «1.5 зм». Округление до сотых
 * убирает хвосты двоичной дроби вроде «0.30000000000000004 зм».
 *
 * @param {number} copper
 * @returns {string}
 */
export function goldLabel(copper) {
  const value = Number(copper) || 0
  return `${Number((value / 100).toFixed(2))} зм`
}

/**
 * Бюджет стартовых покупок в медных монетах.
 *
 * Плейтест 2026-10-04, стартовое богатство: при остатке 85 зм кираса за 400 зм
 * ложилась в корзину, и мастер писал «осталось -315 зм», будто покупка
 * состоялась. Здесь считается всё, что нужно, чтобы этого не случалось:
 * потрачено, остаток и точное превышение. Цена берётся из каталога мастера по
 * идентификатору, неизвестный предмет стоит ноль — его и так отвергнет сервер.
 * Пока бюджета нет (богатство ещё не брошено), остаток и превышение неизвестны.
 *
 * @param {{ budgetGp?: number | null, purchases?: ReadonlyArray<{ id: string, quantity: number }>, items?: ReadonlyArray<{ id: string, price_cp: number }> }} input
 * @returns {{ spentCp: number, budgetCp: number | null, remainingCp: number | null, overBudgetCp: number }}
 */
export function startingPurchaseBudget({ budgetGp = null, purchases = [], items = [] } = {}) {
  const priceById = new Map(items.map((item) => [String(item.id), Math.max(0, Number(item.price_cp) || 0)]))
  const spentCp = purchases.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0) * (priceById.get(String(item.id)) ?? 0), 0)
  const budget = budgetGp == null ? NaN : Number(budgetGp)
  const budgetCp = Number.isFinite(budget) ? Math.round(budget * 100) : null
  const remainingCp = budgetCp == null ? null : budgetCp - spentCp
  return { spentCp, budgetCp, remainingCp, overBudgetCp: remainingCp != null && remainingCp < 0 ? -remainingCp : 0 }
}

/**
 * Сколько не хватает на очередную покупку: ноль — покупка укладывается в
 * остаток. Пока бюджета нет, нехватку измерить нечем, и кнопка её не выдумывает.
 *
 * @param {{ remainingCp: number | null, priceCp?: number, quantity?: number }} input
 * @returns {number}
 */
export function purchaseShortfallCp({ remainingCp, priceCp = 0, quantity = 1 }) {
  if (remainingCp == null) return 0
  const cost = Math.max(0, Number(priceCp) || 0) * Math.max(0, Number(quantity) || 0)
  return Math.max(0, cost - remainingCp)
}

/**
 * Положить покупку в корзину. Тот же предмет прибавляется к своей строке, а не
 * заводит вторую: прежде два кинжала подряд давали две строки «Кинжал ×1».
 *
 * @param {ReadonlyArray<{ id: string, quantity: number }>} purchases
 * @param {string} id
 * @param {number} quantity
 * @returns {Array<{ id: string, quantity: number }>}
 */
export function addStartingPurchase(purchases, id, quantity) {
  const existing = purchases.findIndex((item) => item.id === id)
  if (existing < 0) return [...purchases, { id, quantity }]
  return purchases.map((item, index) => index === existing ? { ...item, quantity: item.quantity + quantity } : { ...item })
}

/**
 * Расставлены ли уже ровно значения этого броска. Мастер раскладывает броски
 * по порядку, только если расстановки ещё нет: прежде он делал это при каждом
 * открытии и сбрасывал восстановленную из черновика раскладку игрока.
 *
 * @param {Readonly<Record<string, number>>} abilities
 * @param {ReadonlyArray<number>} scores
 * @returns {boolean}
 */
export function isRolledAssignment(abilities, scores) {
  const sorted = (/** @type {number[]} */ values) => [...values].sort((left, right) => left - right).join(',')
  const assigned = Object.values(abilities).map(Number)
  return assigned.length === scores.length && sorted(assigned) === sorted([...scores])
}

/**
 * Номер первого шага с незавершённым выбором, либо -1. Создание героя
 * проверяет все шаги, а не только последний: иначе смена класса после
 * «Личности» сбрасывала навыки и заклинания незаметно для мастера.
 *
 * @param {ReadonlyArray<string>} stepIds
 * @param {(stepId: string) => string} validate сообщение об ошибке или пустая строка
 * @returns {number}
 */
export function firstIncompleteStepIndex(stepIds, validate) {
  return stepIds.findIndex((stepId) => validate(stepId) !== '')
}

/**
 * Сколько очков покупки ушло на эти значения. Значение вне таблицы цен не
 * стоит ничего: его и так не пропустит проверка шага и сервер.
 *
 * @param {Readonly<Record<string, number>>} scores
 * @param {Readonly<Record<string | number, number>>} costs
 * @returns {number}
 */
export function pointBuySpent(scores, costs) {
  return Object.values(scores).reduce((sum, score) => sum + (Number(costs[score]) || 0), 0)
}

/**
 * Один шаг кнопок −/+ при покупке за очки. Прежде значение выбиралось списком
 * 8–15, и игрок узнавал о перерасходе только у кнопки «Дальше»; теперь шаг,
 * который не по карману или выходит за 8–15, просто недоступен, а причина
 * подписана у кнопки.
 *
 * @param {{ scores: Readonly<Record<string, number>>, ability: string, delta: 1 | -1, costs: Readonly<Record<string | number, number>>, budget?: number, minimum?: number, maximum?: number }} input
 * @returns {{ ok: true, score: number, cost: number } | { ok: false, reason: string }}
 */
export function pointBuyStep({ scores, ability, delta, costs, budget = 27, minimum = 8, maximum = 15 }) {
  const current = Number(scores[ability])
  const next = current + delta
  if (next < minimum) return { ok: false, reason: `Покупкой ниже ${minimum} не опустить` }
  if (next > maximum) return { ok: false, reason: `До прибавок выше ${maximum} не поднять` }
  const cost = (Number(costs[next]) || 0) - (Number(costs[current]) || 0)
  const remaining = budget - pointBuySpent(scores, costs)
  if (cost > remaining) return { ok: false, reason: `Нужно ${cost} оч., осталось ${remaining}` }
  return { ok: true, score: next, cost }
}

/**
 * Что получится на 1 уровне из итоговых характеристик: предпросмотр для шага
 * характеристик. Это подсказка, а не лист — хиты, КД и бонусы при создании
 * пересчитывает сервер.
 *
 * @param {{ abilities: Readonly<Record<string, number>>, hitDie?: number | null, savingThrows?: ReadonlyArray<string>, spellcastingAbility?: string | null, primaryAbility?: string | null, proficiency?: number, hitPointBonus?: number, initiativeBonus?: number }} input
 * @returns {{ hitPoints: number | null, initiative: number, proficiency: number, savingThrows: Array<{ ability: string, bonus: number }>, attack: { ability: string, bonus: number } | null, spell: { ability: string, saveDc: number, attack: number } | null }}
 */
export function abilityPreview({ abilities, hitDie = null, savingThrows = [], spellcastingAbility = null, primaryAbility = null, proficiency = 2, hitPointBonus = 0, initiativeBonus = 0 }) {
  const modifier = (/** @type {string} */ ability) => Math.floor((Number(abilities[ability] ?? 10) - 10) / 2)
  return {
    // Прибавки к хитам за уровень (выносливость холмового дварфа, черта
    // «Крепкий», драконья родословная) и к инициативе («Бдительный») — те же,
    // что лист героя берёт из `speciesBenefits` и `creationBenefits`.
    hitPoints: hitDie ? Math.max(1, hitDie + modifier('con') + (Number(hitPointBonus) || 0)) : null,
    initiative: modifier('dex') + (Number(initiativeBonus) || 0),
    proficiency,
    savingThrows: savingThrows.map((ability) => ({ ability, bonus: modifier(ability) + proficiency })),
    attack: primaryAbility ? { ability: primaryAbility, bonus: modifier(primaryAbility) + proficiency } : null,
    spell: spellcastingAbility
      ? { ability: spellcastingAbility, saveDc: 8 + proficiency + modifier(spellcastingAbility), attack: proficiency + modifier(spellcastingAbility) }
      : null,
  }
}

/**
 * Шаг, на котором открывается восстановленный черновик. Отдельного шага
 * подрасы больше нет — подраса выбирается на шаге расы, и черновик, закрытый
 * на «Подрасе», открывается там же, а не с первого шага.
 *
 * @param {string | null | undefined} step
 * @param {ReadonlyArray<string>} stepIds
 * @returns {string | null}
 */
export function restoredStepId(step, stepIds) {
  if (step === 'subrace') return 'race'
  return typeof step === 'string' && stepIds.includes(step) ? step : null
}

/**
 * Расстановка значений по порядку характеристик: лучшее — первой в порядке,
 * следующее — второй и так далее. Этим же раскладывается кнопка «Расставить
 * как советует класс» для стандартного массива, покупки (стандартный массив
 * стоит ровно 27 очков) и выпавших бросков 4к6.
 *
 * @param {ReadonlyArray<string>} order
 * @param {ReadonlyArray<number>} values
 * @param {number} [fallback]
 * @returns {Record<string, number>}
 */
export function assignByOrder(order, values, fallback = 10) {
  const sorted = [...values].map(Number).sort((left, right) => right - left)
  return Object.fromEntries(order.map((ability, index) => [ability, sorted[index] ?? fallback]))
}

const skillKey = (/** @type {unknown} */ id) => String(id).replaceAll('-', '_')

/**
 * Навыки класса без тех, что герой уже получил от расы или предыстории.
 * Навык класса, совпавший с расовым или навыком предыстории, выбор не
 * тратит: после смены расы или предыстории такой повтор снимается, и шаг
 * навыков честно становится незавершённым, вместо того чтобы молча уйти в
 * «замену повторяющихся навыков».
 *
 * @param {ReadonlyArray<string>} classSkillIds
 * @param {Iterable<string>} grantedElsewhere
 * @returns {string[]}
 */
export function dropDuplicateClassSkills(classSkillIds, grantedElsewhere) {
  const granted = new Set([...grantedElsewhere].map(skillKey))
  return classSkillIds.filter((id) => !granted.has(skillKey(id)))
}

/**
 * Откуда у героя владение навыком — по тем же полям черновика, из которых
 * мастер собирает документ импорта: класс, раса (свои навыки вида и выбор
 * группы `skill`), предыстория вместе с заменами повторов и прочее (навыки
 * домена знаний, навык домена природы, черта «Одарённый»).
 *
 * @param {{
 *   classSkillIds?: ReadonlyArray<string>,
 *   species?: { mechanics?: Record<string, unknown>, choice_groups?: ReadonlyArray<{ id: string, kind: string }> } | null,
 *   speciesChoices?: Readonly<Record<string, ReadonlyArray<string>>>,
 *   backgroundSkillIds?: ReadonlyArray<string>,
 *   replacementSkillIds?: ReadonlyArray<string>,
 *   classChoices?: Readonly<Record<string, unknown>>,
 *   feat?: { id: string, choices?: Readonly<Record<string, unknown>> } | null,
 * }} input
 * @returns {{ class: string[], species: string[], background: string[], other: string[] }}
 */
export function creationSkillSources({ classSkillIds = [], species = null, speciesChoices = {}, backgroundSkillIds = [], replacementSkillIds = [], classChoices = {}, feat = null }) {
  const strings = (/** @type {unknown} */ value) => Array.isArray(value) ? value.map(String) : []
  const fixed = strings(species?.mechanics?.skill_proficiencies)
  const chosen = chosenSpeciesSkills(species?.choice_groups, speciesChoices)
  return {
    class: classSkillIds.map(skillKey),
    species: [...fixed, ...chosen].map(skillKey),
    background: [...backgroundSkillIds, ...replacementSkillIds].map(skillKey),
    other: [
      ...strings(classChoices.knowledge_skills),
      ...(classChoices.nature_skill ? [String(classChoices.nature_skill)] : []),
      ...(feat?.id === 'skilled' ? strings(feat.choices?.skills) : []),
    ].map(skillKey),
  }
}

/**
 * Итоговые бонусы навыков 1 уровня и пассивное восприятие — та же формула,
 * что у листа героя (`deriveCharacterSheet`, `server/character-lifecycle.mjs`):
 * модификатор характеристики плюс бонус мастерства, удвоенный у навыков с
 * экспертизой, если герой владеет навыком хоть из одного источника. Сверка с
 * библиотекой — в `test/character-creation-draft.test.mjs`. Это предпросмотр:
 * лист при создании героя пересчитывает сервер.
 *
 * @param {{
 *   abilities: Readonly<Record<string, number>>,
 *   skills: ReadonlyArray<{ id: string, ability: string }>,
 *   sources: Readonly<Record<string, ReadonlyArray<string>>>,
 *   expertise?: ReadonlyArray<string>,
 *   proficiency?: number,
 *   passivePerceptionBonus?: number,
 * }} input
 * @returns {{ skills: Record<string, { ability: string, proficient: boolean, expertise: boolean, total: number, sources: string[] }>, passivePerception: number }}
 */
export function skillBonusPreview({ abilities, skills, sources, expertise = [], proficiency = 2, passivePerceptionBonus = 0 }) {
  const modifier = (/** @type {string} */ ability) => Math.floor((Number(abilities[ability] ?? 10) - 10) / 2)
  const expert = new Set(expertise.map(skillKey))
  const bySource = Object.entries(sources).map(([source, ids]) => /** @type {const} */ ([source, new Set(ids.map(skillKey))]))
  /** @type {Record<string, { ability: string, proficient: boolean, expertise: boolean, total: number, sources: string[] }>} */
  const result = {}
  for (const skill of skills) {
    const id = skillKey(skill.id)
    const owned = bySource.filter(([, ids]) => ids.has(id)).map(([source]) => source)
    const proficient = owned.length > 0
    const doubled = proficient && expert.has(id)
    result[id] = {
      ability: skill.ability,
      proficient,
      expertise: doubled,
      total: modifier(skill.ability) + (proficient ? proficiency * (doubled ? 2 : 1) : 0),
      sources: owned,
    }
  }
  const perception = result.perception?.total ?? modifier('wis')
  return { skills: result, passivePerception: 10 + perception + (Number(passivePerceptionBonus) || 0) }
}

/**
 * Есть ли у героя на 1 уровне что выбрать на шаге магии. Смотрим на
 * содержимое, а не на наличие `spell_selection`: у паладина и следопыта
 * сервер отдаёт объект с нулями и пустым списком, и шаг показывал одно поле
 * поиска над пустотой.
 *
 * @param {{ cantripLimit: number, leveledSpellCount: number }} input
 * @returns {boolean}
 */
export function magicStepAvailable({ cantripLimit, leveledSpellCount }) {
  return Number(cantripLimit) > 0 || Number(leveledSpellCount) > 0
}

const isShieldItem = (/** @type {{ catalog_id?: string }} */ item) => /(^|:)shield$/u.test(String(item.catalog_id ?? ''))

/**
 * Длинная группа «Боевой комплект» (у воина и паладина ~300 вариантов, у
 * следопыта ~60) в два шага: сначала «оружие и щит» или «два оружия», затем
 * само оружие. Разбор идёт по `items` варианта; итог — тот же `id` варианта
 * каталога, что и при выборе из списка. Если хоть один вариант не ложится в
 * одну из двух форм или два варианта дают одно и то же сочетание, разбор
 * отказывается (`null`), и мастер оставляет обычный выпадающий список.
 *
 * @param {ReadonlyArray<{ id: string, label: string, items?: ReadonlyArray<{ catalog_id?: string, name?: string, quantity?: number }>, narrative_items?: ReadonlyArray<{ name?: string, type?: string, quantity?: number }> }>} options
 * @returns {null | {
 *   shield: Array<{ optionId: string, weapon: { id: string, name: string } }>,
 *   pair: Array<{ optionId: string, weapons: [{ id: string, name: string }, { id: string, name: string }] }>,
 * }}
 */
/**
 * Название стартовой вещи. У части вещей каталога снаряжения (вещи
 * предыстории, инструменты в группах выбора) есть только `catalog_id` —
 * название тогда берётся из каталога покупок той же редакции. Без названия —
 * null: заглушку вместо названия игрок не видит, строку пропускают.
 */
export function starterItemName(item, catalogItems = []) {
  if (typeof item?.name === 'string' && item.name.trim()) return item.name
  const id = item?.catalog_id
  if (!id) return null
  const found = catalogItems.find((entry) => (entry.catalog_id ?? entry.id) === id || entry.id === id)
  return typeof found?.name === 'string' && found.name.trim() ? found.name : null
}

export function splitLoadoutOptions(options) {
  /** @type {Array<{ optionId: string, weapon: { id: string, name: string } }>} */
  const shield = []
  /** @type {Array<{ optionId: string, weapons: [{ id: string, name: string }, { id: string, name: string }] }>} */
  const pair = []
  const seen = new Set()
  for (const option of options) {
    const items = option.items ?? []
    const narrative = option.narrative_items ?? []
    if (narrative.some((item) => item.type !== 'weapon' || !item.name)) return null
    const shields = items.filter(isShieldItem)
    const copies = (/** @type {{ quantity?: number }} */ item, /** @type {{ id: string, name: string }} */ weapon) =>
      Array.from({ length: Math.max(0, Number(item.quantity ?? 1) || 0) }, () => weapon)
    const weapons = [
      ...items.filter((item) => !isShieldItem(item)).flatMap((item) =>
        copies(item, { id: String(item.catalog_id ?? ''), name: String(item.name ?? item.catalog_id ?? '') })),
      // Сеть PHB 2014 в каталоге предметов не числится и приходит описанием.
      ...narrative.flatMap((item) => copies(item, { id: `narrative:${item.name}`, name: String(item.name) })),
    ]
    if (weapons.some((weapon) => !weapon.id)) return null
    let key
    if (shields.length === 1 && Number(shields[0].quantity ?? 1) === 1 && weapons.length === 1) {
      key = `shield:${weapons[0].id}`
      shield.push({ optionId: option.id, weapon: weapons[0] })
    } else if (shields.length === 0 && weapons.length === 2) {
      const sorted = /** @type {[{ id: string, name: string }, { id: string, name: string }]} */ ([...weapons].sort((left, right) => left.id.localeCompare(right.id, 'en')))
      key = `pair:${sorted[0].id}+${sorted[1].id}`
      pair.push({ optionId: option.id, weapons: sorted })
    } else return null
    if (seen.has(key)) return null
    seen.add(key)
  }
  return { shield, pair }
}

/**
 * Список «перед созданием» для итогового шага: каждый шаг мастера с отметкой,
 * завершён ли он, и словами, чего не хватает.
 *
 * @param {ReadonlyArray<{ id: string, title: string }>} steps
 * @param {(stepId: string) => string} validate сообщение об ошибке или пустая строка
 * @returns {Array<{ id: string, title: string, done: boolean, message: string }>}
 */
export function creationChecklist(steps, validate) {
  return steps.map((step) => {
    const message = validate(step.id)
    return { id: step.id, title: step.title, done: message === '', message }
  })
}

/**
 * Вещь предыстории по умолчанию — инструмент, которым герой владеет: артист,
 * выбравший лютню, получает в набор лютню, а не первый инструмент списка.
 * Группа с одним выбором меняется, только если в ней стоит выбор по
 * умолчанию (первый вариант) или инструмент прежнего владения; другой выбор
 * игрока остаётся как есть.
 */
export function alignBackgroundEquipmentWithTools(groups = [], choices = {}, previousTools = [], nextTools = []) {
  const result = { ...choices }
  for (const group of groups ?? []) {
    if (!group || group.count !== 1 || !Array.isArray(group.options)) continue
    const ids = group.options.map((option) => option.id)
    const owned = nextTools.find((id) => ids.includes(id))
    if (!owned) continue
    const current = (choices ?? {})[group.id] ?? []
    const automatic = current.length === 0 || current[0] === ids[0] || previousTools.includes(current[0])
    if (automatic && current[0] !== owned) result[group.id] = [owned]
  }
  return result
}


/**
 * При покупке вещи лежат в рюкзаке. В бесплатном наборе учитываем только
 * надетые доспехи и присланный сервером порог Силы.
 * @param {{base: number, strength: number, bonus?: number, ignorePenalty?: boolean, items?: Array<{equipped?: boolean, strength_requirement?: number}>}} input
 */
export function creationSpeed({ base, strength, bonus = 0, ignorePenalty = false, items = [] }) {
  const slowed = !ignorePenalty && items.some(item => item.equipped && strength < (item.strength_requirement ?? 0))
  return Math.max(0, base + bonus - (slowed ? 10 : 0))
}

/** У смешанного наследия вид владения определяет выбранный вариант. */
export function chosenSpeciesSkills(groups = [], choices = {}) {
  return groups.flatMap((group) => (choices[group.id] ?? []).filter((id) =>
    (group.options?.find((option) => option.id === id)?.kind ?? group.kind) === 'skill'))
}
