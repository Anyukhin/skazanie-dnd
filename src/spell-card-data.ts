import { damageTypeLabel } from './app-shared'
import { ribbonEffect, spellDice, type RibbonProfile } from './ribbon-upcast'
import { conditionPresentation } from './tactical-ui'
import { combatSpellTargetLimit, type CombatSpell } from './types'
import { hudMeasurements } from './world-combat-measures'
import type { SpellbookSpell } from './SpellDetail'
import { readableSpellText } from './spell-explanations'

const { distance, describeDistances } = hudMeasurements(true)
const ranks = ['', 'I', 'II', 'III', 'IV', 'V', 'VI']
const saves: Record<string, string> = { str: 'Силы', dex: 'Ловкости', con: 'Телосложения', int: 'Интеллекта', wis: 'Мудрости', cha: 'Харизмы' }
const shapes = { sphere: 'Радиус', cylinder: 'Цилиндр, радиус', cube: 'Куб, сторона', cone: 'Конус', line: 'Линия' }
type Options = { heroLevel?: number; slotLevel?: number; modifier?: number; ruleset?: string }
type Roll = { label: string; range: string; dice: string; type: string }
type Profile = RibbonProfile & {
  cantripDamageScaling?: boolean
  damageAddsSpellcastingModifier?: boolean
  bonusDamageType?: string
  bonusDamageTypeByOption?: Record<string, string>
  delayedDamageType?: string
  recurringDamageType?: string
  selfDamageType?: string
  healingAmount?: number
  conditionDuration?: string
  conditionDurationSecondsBySlotLevel?: Record<number, number>
  conditionsBySlotLevel?: Record<number, string[]>
  noInitialSave?: boolean
  spreadsAroundCorners?: boolean
  nextWeaponHit?: { replacesWeaponDamage?: boolean; endConcentrationOnHit?: boolean }
}

function spellRolls(s: Profile, slot: number, heroLevel: number, modifier?: number) {
  const extra = Math.max(0, slot - (s.level ?? 0))
  const steps = s.level === 0 && !s.beamScaling && s.cantripDamageScaling !== false
    ? Number(heroLevel >= 5) + Number(heroLevel >= 11) : 0
  const hits = s.projectileCount ? s.projectileCount + extra * (s.upcastProjectilesPerLevel ?? 1)
    : s.beams || s.beamScaling ? combatSpellTargetLimit(s, slot, heroLevel) : 1
  const rows: Roll[] = []
  const choices = s.spellOptions?.filter(option => damageTypeLabel(option)).map(damageTypeLabel) ?? []
  const mainChoice = !s.bonusDamageTypeByOption && choices.length > 1
  function roll(label: string, value: string | null | undefined, type?: string, more = 0, addsModifier = false, cap?: number) {
    const result = spellDice(value, more, addsModifier ? modifier : 0, cap)
    if (!result) return
    const unknown = addsModifier && modifier == null
    const range = Math.max(0, result.min) + '–' + Math.max(0, result.max)
    const selectedType = (type === s.damageType && mainChoice) || (!type && label === 'доп. урона' && s.bonusDamageTypeByOption)
      ? choices.join(' / ') : damageTypeLabel(type)
    rows.push({ label: label + (unknown ? ' без модификатора' : ''), range,
      dice: result.expression + (unknown ? ' + мод.' : ''), type: selectedType })
  }
  const mainDice = steps + extra * (s.upcastDicePerLevel ?? 0)
  const hit = s.nextWeaponHit
  const burst = hit?.burst ?? s.secondaryBurst
  const perHit = s.projectileCount ? 'за снаряд' : 'за луч'
  if (s.weaponCantrip && steps) roll('доп. урона оружием', steps + 'd8', s.damageType)
  if (s.weaponCantrip === 'booming-blade') roll('урона при движении', (steps + 1) + 'd8', 'thunder')
  if (s.weaponCantrip === 'green-flame-blade' && steps) roll('урона второй цели', steps + 'd8', 'fire', 0, true)
  const mainLabel = hits > 1 ? 'урона ' + perHit + ' × ' + hits : s.kind === 'buff' ? 'урона при попадании' : 'урона'
  roll(mainLabel, s.damage, s.damageType, mainDice, s.damageAddsSpellcastingModifier)
  roll('урона раненой цели', s.damageIfTargetWounded, s.damageType, mainDice)
  roll('доп. урона', s.bonusDamage, s.bonusDamageType, extra * (s.bonusDamageUpcastDicePerLevel ?? 0))
  roll('урона позже', s.delayedDamage, s.delayedDamageType ?? s.damageType, extra * (s.delayedDamageUpcastDicePerLevel ?? 0))
  roll('повторного урона', s.recurringDamage, s.recurringDamageType ?? s.damageType, mainDice)
  roll('урона при спасении', s.saveDamage, s.damageType, extra * (s.saveDamageUpcastDicePerLevel ?? 0))
  roll('урона себе', s.selfDamage, s.selfDamageType, mainDice)
  roll(hit?.replacesWeaponDamage ? 'урона вместо оружия' : 'доп. урона при попадании', hit?.damage, hit?.damageType, extra * (hit?.upcastDicePerLevel ?? 0))
  roll('урона взрывом', burst?.damage, burst?.damageType, extra * (burst?.upcastDicePerLevel ?? 0), false, hit?.burst?.maximumDice)
  if (s.healingAmount) rows.push({ label: 'лечения', range: String(s.healingAmount), dice: '', type: '' })
  else roll('лечения', s.healing, undefined, extra * (s.upcastHealingDicePerLevel ?? 0), s.addAbilityModifier)
  const area = s.createsAreaEffect
  roll('лечения в области', area?.healing, undefined, extra * (area?.upcastHealingDicePerLevel ?? 0))
  return rows
}

function durationText(s: Profile, slot: number) {
  const seconds = s.conditionDurationSecondsBySlotLevel?.[slot]
  if (seconds) return conditionPresentation({ id: '', duration: 'seconds:' + seconds }).duration ?? ''
  const rounds = s.durationRounds
  if (rounds && rounds <= 10) return rounds === 1 ? '1 ход' : rounds + (rounds <= 4 ? ' хода' : ' ходов')
  return (s.duration ?? '').replace(/^концентрация,?\s*(вплоть до\s*)?/iu, '')
}

function checkText(s: Profile) {
  const hit = s.nextWeaponHit
  const attack = hit || s.requiresWeaponAttack ? (hit?.meleeOnly ? 'Рукопашная атака оружием' : 'Атака оружием')
    : s.automaticHit ? 'Автоматическое попадание' : s.kind === 'attack'
    ? (s.attackKind === 'melee' ? 'Рукопашная атака заклинанием' : 'Атака заклинанием') : ''
  const save = hit?.saveAbility ?? s.onHitSaveAbility ?? s.secondaryBurst?.saveAbility ?? hit?.burst?.saveAbility ?? s.saveAbility
  const check = save && saves[save] ? 'Спасбросок ' + saves[save] : ''
  const success = !check || s.noInitialSave ? '' : s.halfOnSave || s.secondaryBurst?.halfOnSave || hit?.burst?.halfOnSave
    ? 'При успехе — половина урона' : s.saveDamage ? 'При успехе — сниженный урон'
    : !attack && (s.kind === 'save' || s.kind === 'area-save') && s.damage ? 'При успехе — без урона' : ''
  return { check: [attack, check].filter(Boolean).join(' · '), success }
}

function resourceCost(s: Profile, slot: number) {
  if (!s.level) return ''
  if (s.slotResource?.startsWith('species_spell_')) return 'Врождённая магия'
  if (s.slotResource === 'mystic_arcanum_6') return 'Таинственный арканум'
  return (s.slotResource === 'pact_slots' ? 'Ячейка договора ' : 'Ячейка ') + (ranks[slot] ?? slot)
}

// Исполняемый профиль уже содержит правки редакции и проекцию героя.
// Правила отдельных заклинаний 2014 года см. resolve/spell/common.rs и resolve/attack.rs.
export function spellCardData(spell: Partial<CombatSpell> | SpellbookSpell, options: Options = {}) {
  const s = spell as Profile
  const level = s.level ?? 0
  const fixed = !!s.slotResource && !s.slotResource.startsWith('spell_slots_')
  const slot = level ? Math.max(level, fixed ? s.innateCastLevel ?? s.slotLevel ?? level : options.slotLevel ?? level) : 0
  const rules2014 = options.ruleset === 'dnd_5e_2014'
  const stagger = rules2014 && s.id === 'staggering-smite'
  const curse = rules2014 && s.id === 'bestow-curse'
  const confusion = rules2014 && s.id === 'confusion'
  const reference = s.mechanicsSupport === 'heuristic' || s.mechanicsSupport === 'ruling-only'
  const rolls = reference ? [] : spellRolls(s, slot, options.heroLevel ?? 1, options.modifier)
  const concentration = !!s.concentration && !(curse && slot >= 5)
  const time = durationText(s, slot)
  const duration = time && s.nextWeaponHit?.endConcentrationOnHit ? 'До попадания, не дольше ' + time : time
  const radius = (circle: number) => confusion ? 10 + Math.min(2, Math.max(0, circle - 4)) * 5
    : (s.radius ?? 0) + Math.max(0, circle - level) * Math.min(20, s.upcastRadiusPerLevel ?? 0)
  const shape = s.areaShape ?? 'sphere'
  const size = shape === 'cube' && s.areaSideFeet ? s.areaSideFeet : radius(slot)
  const area = size && shapes[shape] ? shapes[shape] + ' ' + distance(size) + (shape === 'line' && s.areaWidthFeet ? ' × ' + distance(s.areaWidthFeet) : '') : ''
  const range = /касание/i.test(s.rangeText ?? '') ? 'Касание'
    : s.areaOrigin === 'self' || /^на себя/iu.test(s.rangeText ?? '') ? 'На себя'
    : s.range != null && s.range > 0 ? distance(s.range)
    : s.range === 0 && s.target === 'self' ? 'На себя' : describeDistances(s.rangeText ?? '')
  const conditions: string[] = []
  const conditionStep = (circle: number) => Math.max(...Object.keys(s.conditionsBySlotLevel ?? {}).map(Number).filter(n => n <= circle))
  const ids = s.conditionsBySlotLevel?.[conditionStep(slot)] ?? s.conditions ?? []
  if (!reference) {
    for (const id of [...ids, ...(s.onHitConditions ?? [])]) {
      const row = conditionPresentation({ id, duration: s.onHitConditions?.includes(id) ? s.onHitConditionDuration : s.conditionDuration })
      if (row.status !== 'implemented' || /[a-z]/i.test(row.label)) continue
      conditions.push([row.label, row.duration].filter(Boolean).join(' · '))
    }
    if (stagger) conditions.push('При провале до конца следующего хода цели — помеха атакам и проверкам характеристик, без реакций')
    if (s.nextWeaponHit?.endConcentrationOnHit) conditions.push('Концентрация заканчивается при попадании')
  }
  const scaling: string[] = []
  let upgrade = ''
  if (!level && !reference) {
    const values = [1, 5, 11].map(hero => spellRolls(s, slot, hero, options.modifier).map(row => row.dice + (s.beamScaling ? ' × ' + combatSpellTargetLimit(s, slot, hero) : '')).join(' · '))
    if (new Set(values).size > 1) scaling.push(...values.map((text, i) => [1, 5, 11][i] + ' ур. · ' + (text || 'Без дополнительных костей')))
  } else if (fixed) upgrade = 'Фиксированный круг ' + ranks[slot]
  else if (!reference && level < 6) {
    const values = Array.from({ length: 7 - level }, (_, index) => {
      const circle = level + index
      if (confusion) return 'Радиус ' + distance(radius(circle))
      if (curse) return durationText(s, circle) + (circle >= 5 ? ' без концентрации' : ' с концентрацией')
      if (s.conditionsBySlotLevel) {
        const [id] = s.conditionsBySlotLevel[conditionStep(circle)] ?? s.conditions ?? []
        const tier = Number(id?.match(/-(\d+)$/)?.[1] ?? 1)
        if (id?.startsWith('ashardalon-s-stride-')) return 'Скорость +' + distance(tier)
        if (id?.startsWith('elemental-weapon')) return 'Атака +' + tier + ' · Урон +' + tier + 'к4'
        if (id?.startsWith('spirit-shroud')) return 'Урон +' + tier + 'к8'
      }
      return ribbonEffect(s, circle)
    })
    if (new Set(values).size > 1) scaling.push(...values.map((text, i) => ranks[level + i] + ' · ' + text))
    else upgrade = s.mechanicsSupport === 'partial' ? 'Усиление не указано в профиле' : 'Старшая ячейка не усиливает эффект'
  }
  if (scaling.length) {
    const next = level ? scaling.find((text, index) => level + index > slot && text.split(' · ').slice(1).join(' · ') !== scaling[slot - level]?.split(' · ').slice(1).join(' · '))
      : scaling.find((_, index) => [1, 5, 11][index] > (options.heroLevel ?? 1))
    upgrade = next ? 'Усиление · ' + next : scaling.at(-1) ?? ''
  }
  const casting = ({ action: 'Действие', bonus_action: 'Бонусное действие', reaction: 'Реакция', long_cast: s.castingTime ?? 'Долгое накладывание' })[s.actionType ?? 'action']
  // В полной записи остаётся текст каталога с базовыми костями и шагами усиления.
  // В краткой карточке числа уже приведены к выбранному кругу.
  const text = describeDistances(readableSpellText(s.description?.trim() ?? ''))
  const brief = text.split(/(?<=[.!?])\s+/u)
    .filter(sentence => !(rolls.length && /\d+к\d+/iu.test(sentence)) && !(scaling.length && /^ячейк/iu.test(sentence))
      && !(stagger && /спасброск/iu.test(sentence))).join(' ')
  // Не теряем особые условия из описания, если расчёт и действие оказались в одной фразе.
  const description = reference ? text : stagger ? 'Следующий удар рукопашным оружием может ошеломить цель.'
    : s.spreadsAroundCorners && s.areaShape === 'sphere' && s.damageType === 'fire' && s.kind === 'area-save'
      ? 'Пламя вспыхивает в выбранной точке, огибает углы и задевает всех в области.'
    : s.areaOrigin === 'self' && s.areaShape === 'cube' && s.pushFeet && s.halfOnSave
      ? 'Волна исходит от вас. При провале спасброска она отталкивает существо на ' + distance(s.pushFeet) + '.'
    : s.kind === 'healing' && s.healing && range === 'Касание' && !s.revivesDead && !s.selfDamage
      ? 'Коснитесь существа, чтобы восстановить его здоровье.'
    : brief || (scaling.length && text ? 'Базовый эффект. ' + text : text)
  return { rolls, range, area, ...checkText(s), duration, conditions, concentration, casting, cost: resourceCost(s, slot), upgrade, scaling, description }
}
