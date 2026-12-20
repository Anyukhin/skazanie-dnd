import { readFileSync } from 'node:fs'

import { parseDiceExpression } from './dice-service.mjs'

const catalog = JSON.parse(readFileSync(new URL('../data/dndsu-spells-0-6.json', import.meta.url), 'utf8'))
const overrideSource = readFileSync(new URL('../data/dndsu-spell-mechanics-overrides.json', import.meta.url), 'utf8')
const overrides = JSON.parse(overrideSource)

/**
 * `JSON.parse` keeps the last of two identical keys and says nothing, so a
 * second definition of the same spell silently replaces the first.  The raw
 * text is the only place that mistake is still visible.
 */
function duplicateOverrideIds() {
  const ids = [...overrideSource.matchAll(/^\s{4}"([a-z0-9-]+)"\s*:\s*\{/gmu)].map((match) => match[1])
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))]
}

const BASE_SPELLS = new Map((catalog.spells ?? []).map((spell) => [spell.id, spell]))

/**
 * Shapes the Rules Engine actually dispatches on.  A card of any other kind
 * would be accepted by the loader and then silently do nothing, which is the
 * failure mode this audit exists to prevent.
 */
const EXECUTABLE_KINDS = new Set([
  'attack', 'save', 'area-save', 'damage', 'area-damage', 'debuff', 'buff', 'utility', 'healing', 'teleport', 'summon',
])
const TARGETS = new Set(['self', 'ally', 'enemy', 'point', 'creature'])
const ABILITIES = new Set(['str', 'dex', 'con', 'int', 'wis', 'cha'])
const AREA_SHAPES = new Set(['sphere', 'cone', 'cube', 'line', 'cylinder'])
const CREATURE_TYPES = new Set(['humanoid', 'undead', 'construct', 'beast', 'fiend', 'celestial', 'giant', 'dragon', 'elemental', 'fey', 'monstrosity', 'ooze', 'plant', 'aberration'])

/**
 * Conditions whose mechanical consequences the engine enforces.  A card may
 * still name a narrative condition, but the audit reports it so nobody mistakes
 * a label for a rule.
 */
const ENFORCED_CONDITIONS = new Set([
  'blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated', 'invisible',
  'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'speed-zero', 'stunned', 'unconscious',
  // «Тьма» меняет режим атаки, «Свет» помогает замечать предметы ночью.
  'magical-darkness', 'light',
  // D&D 2014. Чувства читают проверка обзора и личная проекция заклинателя.
  'darkvision', 'see-invisibility', 'detect-magic', 'detect-poison-and-disease', 'detect-evil-and-good',
  'comprehend-languages', 'tongues',
])

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/**
 * Поля карточки, которые Rules Engine действительно читает.  Список собирается
 * из исходника движка, а не поддерживается руками: объявить в данных поле,
 * которого никто не читает, — то же самое, что соврать в карточке. Так уже
 * случилось с `beamScaling` у Мистического заряда: поле было в данных, было в
 * типах клиента и не читалось нигде, поэтому колдун бил одним лучом вместо трёх.
 */
const ENGINE_SOURCE = readFileSync(new URL('./rules-engine.mjs', import.meta.url), 'utf8')
// Опциональная цепочка (`spell?.beams`) — такое же чтение поля, как обычная
// точка, и пропускать её нельзя: иначе живое поле выглядит мёртвым.
const FIELDS_READ_BY_ENGINE = new Set([...ENGINE_SOURCE.matchAll(/\bspell\??\.([A-Za-z_][A-Za-z0-9_]*)/gu)].map((match) => match[1]))
// Синхронно с sk-combat-content. В изолированной проверке ошибочных
// карточек доступен только переданный тестом исходник.
// Только обработчики карточки. Поля оружия, актёра и интерфейса не
// доказывают, что одноимённый ключ заклинания участвует в правилах.
for (const handler of ['spells/field.rs', 'resolve/spell/save.rs', 'validate/spell.rs', 'resolve/spell/common.rs', 'areas/shape.rs']) {
  try {
    const source = readFileSync(new URL(`../rust/crates/sk-rules/src/${handler}`, import.meta.url), 'utf8')
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, ' ')
    for (const match of code.matchAll(/\b(?:spell\.get\(\s*|field\(\s*&?spell,\s*)"([A-Za-z_][A-Za-z0-9_]*)"/gu)) {
      FIELDS_READ_BY_ENGINE.add(match[1])
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

/** Метаданные карточки: их читают каталог и интерфейс, а не движок правил. */
const PRESENTATION_FIELDS = new Set([
  'mechanicsSupport', 'mechanicsAccuracy', 'supportNote', 'description', 'name', 'englishName',
  'mechanics2014',
  'school', 'classes', 'ritual', 'rangeText', 'castingTime', 'duration', 'sourceUrl', 'prepared',
  'damageTypes', 'radius', 'areaShape', 'areaOrigin', 'createsAreaEffect',
])

function diceProblem(expression, label, id) {
  if (expression == null) return null
  try {
    parseDiceExpression(String(expression))
    return null
  } catch {
    return { id, code: 'INVALID_DICE', message: `${label}: «${expression}» не разбирается как формула костей` }
  }
}

/**
 * Cross-checks every hand-written spell override against the scraped catalog.
 *
 * The overrides exist because the generated catalog infers mechanics from prose
 * and gets them wrong; the point of this audit is that the corrections stay
 * deliberate. Facts that identify the card — its level and the slot it spends —
 * may never diverge, because a mismatch there silently charges the wrong
 * resource. Everything else may diverge, and the report counts those so the
 * scale of the correction stays visible instead of implicit.
 */
const UPCAST_FIELDS = Object.freeze([
  'upcastRadiusPerLevel',
  'upcastDicePerLevel', 'upcastHealingDicePerLevel', 'upcastTargetsPerLevel', 'upcastSummonsPerLevel',
  'summonCountMultiplierBySlotLevel', 'upcastBeamsPerLevel', 'upcastProjectilesPerLevel', 'hitPointPoolUpcastDice',
  'saveDamageUpcastDicePerLevel', 'temporaryHpPerSlotLevel', 'temporaryHpPerUpcastLevel', 'hitPointMaximumBonusPerSlotLevel',
  'meleeRetaliationDamagePerSlotLevel', 'delayedDamageUpcastDicePerLevel', 'conditionDurationSecondsBySlotLevel',
  'upcastDiceEveryLevels', 'conditionsBySlotLevel',
])

/** Усиление, которое исполняет обработчик, а не поле профиля, — с причиной. */
const UPCAST_HANDLED_ELSEWHERE = Object.freeze({
  'summon-undead': 'обобщённый блок духа TCE растёт с ячейкой в обработчике призыва',
  'summon-construct': 'обобщённый блок духа TCE растёт с ячейкой в обработчике призыва',
  'summon-elemental': 'обобщённый блок духа TCE растёт с ячейкой в обработчике призыва',
  'summon-celestial': 'обобщённый блок духа TCE растёт с ячейкой в обработчике призыва',
  'summon-draconic-spirit': 'обобщённый блок духа TCE растёт с ячейкой в обработчике призыва',
  'ensnaring-strike': 'урон опутывания растёт с ячейкой в обработчике следующего удара',
  'hail-of-thorns': 'урон взрыва растёт с ячейкой в обработчике следующего удара',
  'absorb-elements': 'ячейку выбирает игрок в окне реакции (`slot_level`), кость удара растёт с ней',
  heal: 'усиление начинается с 7-го круга, а ячейки выше 6-го в игре нет',
  'mass-suggestion': 'усиление меняет только срок и начинается с 7-го круга',
})

function hasUpcastField(override, field) {
  return override[field] != null
    || override.createsAreaEffect?.[field] != null
    || override.secondaryBurst?.[field] != null
    || override.nextWeaponHit?.[field] != null
    || override.summon?.[field] != null
}

export function auditSpellOverrides() {
  const problems = []
  const corrections = []
  const entries = Object.entries(overrides.spells ?? {})

  for (const id of duplicateOverrideIds()) {
    problems.push({ id, code: 'DUPLICATE_OVERRIDE', message: 'заклинание описано дважды: второе определение молча заменяет первое' })
  }

  for (const [id, original] of entries) {
    // Проверяем исполнимые поля обеих редакций тем же аудитом.
    const override = original?.mechanics2014 ? { ...original, ...original.mechanics2014 } : original
    const base = BASE_SPELLS.get(id)
    if (!base) {
      problems.push({ id, code: 'UNKNOWN_SPELL', message: 'override описывает заклинание, которого нет в каталоге' })
      continue
    }
    if (!isPlainObject(override)) {
      problems.push({ id, code: 'INVALID_OVERRIDE', message: 'override обязан быть объектом' })
      continue
    }

    // --- инварианты, расхождение по которым списывает не тот ресурс ---
    if (override.level != null && override.level !== base.level) {
      problems.push({ id, code: 'LEVEL_MISMATCH', message: `круг ${override.level} против ${base.level} в каталоге` })
    }
    if (override.slotResource != null && override.slotResource !== base.slotResource) {
      problems.push({ id, code: 'SLOT_MISMATCH', message: `ячейка ${override.slotResource} против ${base.slotResource} в каталоге` })
    }
    if (override.concentration != null && override.concentration !== base.concentration) {
      problems.push({ id, code: 'CONCENTRATION_MISMATCH', message: 'концентрация не совпадает с каталогом' })
    }

    // --- форма карточки должна быть исполнимой ---
    const kind = override.kind ?? base.kind
    if (!EXECUTABLE_KINDS.has(String(kind))) {
      problems.push({ id, code: 'UNSUPPORTED_KIND', message: `движок не исполняет вид «${kind}»` })
    }
    const target = override.target ?? base.target
    if (!TARGETS.has(String(target))) {
      problems.push({ id, code: 'UNKNOWN_TARGET', message: `неизвестная цель «${target}»` })
    }
    if (override.saveAbility != null && !ABILITIES.has(String(override.saveAbility))) {
      problems.push({ id, code: 'UNKNOWN_SAVE', message: `неизвестная характеристика спасброска «${override.saveAbility}»` })
    }
    if (override.areaShape != null && !AREA_SHAPES.has(String(override.areaShape))) {
      problems.push({ id, code: 'UNKNOWN_AREA_SHAPE', message: `неизвестная форма области «${override.areaShape}»` })
    }
    if (String(kind).startsWith('area-') && !(Number(override.radius ?? base.radius) > 0)) {
      problems.push({ id, code: 'AREA_WITHOUT_RADIUS', message: 'площадное заклинание объявлено без радиуса' })
    }
    if (String(kind) === 'area-save' && override.saveAbility == null && base.saveAbility == null) {
      problems.push({ id, code: 'AREA_SAVE_WITHOUT_ABILITY', message: 'область со спасброском объявлена без характеристики' })
    }

    // --- формулы обязаны разбираться, иначе карточка падает в бою ---
    for (const [value, label] of [
      [override.damage, 'урон'], [override.healing, 'лечение'],
      [override.saveDamage, 'урон при успешном спасброске'], [override.bonusDamage, 'дополнительный урон'],
      [override.delayedDamage, 'отложенный урон'], [override.recurringDamage, 'повторный урон'],
      [override.hitPointPoolDice, 'пул хитов'], [override.temporaryHpDice, 'временные хиты'],
    ]) {
      const problem = diceProblem(value, label, id)
      if (problem) problems.push(problem)
    }

    // --- выбор эффекта обязан быть согласован ---
    for (const field of ['conditionsByOption', 'removesConditionsByOption']) {
      if (override[field] == null) continue
      const options = new Set((override.spellOptions ?? []).map(String))
      if (!options.size) {
        problems.push({ id, code: 'OPTIONS_MISSING', message: `${field} объявлен без spellOptions` })
      }
      for (const key of Object.keys(override[field])) {
        if (!options.has(key)) problems.push({ id, code: 'OPTION_UNLISTED', message: `${field}: вариант «${key}» отсутствует в spellOptions` })
      }
      for (const option of options) {
        if (!override[field][option]) problems.push({ id, code: 'OPTION_WITHOUT_EFFECT', message: `${field}: вариант «${option}» не даёт эффекта` })
      }
    }

    for (const [field, allowed] of [['requiredCreatureTypes', CREATURE_TYPES], ['immuneCreatureTypes', CREATURE_TYPES]]) {
      for (const value of override[field] ?? []) {
        // spells/dominate.rs принимает оба обозначения зверя. В save.rs
        // проверяется точное вхождение в список, поэтому нужны оба имени.
        const beastAlias = id === 'dominate-beast' && field === 'requiredCreatureTypes' && value === 'зверь'
          && original.mechanics2014?.requiredCreatureTypes?.includes('beast')
        if (!beastAlias && !allowed.has(String(value))) problems.push({ id, code: 'UNKNOWN_CREATURE_TYPE', message: `${field}: неизвестный тип «${value}»` })
      }
    }

    // --- состояния: помечаем те, что движок не исполняет ---
    const declared = [
      ...(override.conditions ?? []),
      ...Object.values(override.conditionsByOption ?? {}).flat(),
      ...(override.onHitConditions ?? []),
    ].map(String)
    // Состояние-носитель периодического урона не бесполезно: следствия у него
    // есть, просто описаны не таблицей состояний, а полями самой карточки.
    const carriesRecurringDamage = Boolean(override.recurringDamage)
    for (const condition of new Set(declared)) {
      const marker = condition.includes(':') || condition.startsWith('spell-effect:')
      if (!marker && !ENFORCED_CONDITIONS.has(condition) && !carriesRecurringDamage) {
        corrections.push({ id, field: 'conditions', note: `«${condition}» — состояние вне общего списка аудита. Проверьте отдельный обработчик.` })
      }
    }

    // --- объявленное поле обязано кем-то читаться ---
    for (const field of Object.keys(override)) {
      if (PRESENTATION_FIELDS.has(field) || FIELDS_READ_BY_ENGINE.has(field)) continue
      problems.push({ id, code: 'FIELD_NEVER_READ', message: `поле «${field}» объявлено в карточке, но Rules Engine его нигде не читает` })
    }

    // --- сколько именно исправлено против автогенерации ---
    for (const field of ['kind', 'target', 'saveAbility', 'range', 'damage', 'damageType']) {
      if (override[field] === undefined) continue
      const before = base[field] ?? null
      const after = override[field] ?? null
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        corrections.push({ id, field, from: before, to: after })
      }
    }
  }

  // Обещание усиления в тексте карточки без поля, которое его исполняет.
  // Это не блокирующая ошибка: усиление бывает и в обработчике (заговоры,
  // лучи), но список показывает, где карточка может обещать больше, чем даёт.
  const upcastGaps = []
  for (const [id, original] of entries) {
    const override = original?.mechanics2014 ? { ...original, ...original.mechanics2014 } : original
    const base = BASE_SPELLS.get(id)
    if (!base || !isPlainObject(override) || ['heuristic', 'ruling-only'].includes(String(override.mechanicsSupport))) continue
    const promise = String(base.higherLevels ?? '')
    if (!/\d+к\d+|целей|цель|существ|хит/iu.test(promise)) continue
    if (UPCAST_HANDLED_ELSEWHERE[id] || UPCAST_FIELDS.some((field) => hasUpcastField(override, field))) continue
    upcastGaps.push({ id, higherLevels: promise.slice(0, 160) })
  }

  return {
    ok: problems.length === 0,
    checked: entries.length,
    upcastGaps,
    catalog: BASE_SPELLS.size,
    corrections: corrections.length,
    correctionsByField: corrections.reduce((total, entry) => ({ ...total, [entry.field]: (total[entry.field] ?? 0) + 1 }), {}),
    problems,
    details: corrections,
  }
}
