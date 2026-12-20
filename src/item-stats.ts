import type { InventoryItem, Player } from './types'
import { russianDice } from './inventory-selection'
import { meters } from './world-combat-measures'
import { damageTypeLabel } from './app-shared'
import catalog from './item-stats-catalog.json'

type Combat = NonNullable<InventoryItem['combat']> & { properties?: string[]; attackBonus?: number; damageBonus?: number }
type Use = Partial<NonNullable<NonNullable<InventoryItem['capabilities']>['use']>> & {
  duration?: string; duration_minutes?: number; consumes?: number; save_condition?: string
  expression?: string; damage?: string; damage_type?: string; rider_damage?: string; rider_damage_type?: string
}
type Rule = {
  type: string; category: string; mechanics_status: string; combat?: Combat; group?: string; base?: string
  versatile?: string; thrown?: { normalRange: number; longRange?: number }
  armor?: { category: string; armor_class_base?: number; armor_class_bonus?: number; dexterity_cap?: number; strength?: number; stealth_disadvantage?: boolean }
  use?: Use; attunement?: boolean; activation?: string
  passives?: Array<{
    requires_equipped: boolean; requires_activated?: boolean; armor_class_bonus?: number; saving_throw_bonus?: number
    damage_resistances?: string[]; spell_immunities?: string[]; prevents_critical_hits?: boolean; initiative_advantage?: boolean
    rider?: { expression: string; damage_type: string; critical_doubles: boolean }
  }>
}
type Stats = {
  subtype?: string
  action?: string
  duration?: string
  primary?: { kind: 'damage' | 'armor' | 'healing'; value: string; label: string; formula?: string; detail?: string }
  effects: Array<{ label: string; value: string }>
  spells: Array<{ id: string; name: string; rank?: string; detail?: string }>
  traits: string[]
  status: string[]
  weight?: string
  price?: string
}

const signed = (n: number) => n >= 0 ? '+' + n : String(n)
const distance = (n: number) => meters(n).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' м'
const range = (n: number, far?: number) => far && far > n ? distance(n) + ' / ' + distance(far) : distance(n)
const spellNames = new Map([['magic-missile', 'Волшебная стрела'], ['misty-step', 'Туманный шаг']])
const subtypes = new Map([
  ['light', 'Лёгкий доспех'], ['medium', 'Средний доспех'], ['heavy', 'Тяжёлый доспех'], ['shield', 'Щит'],
  ['simple-melee', 'Простое рукопашное оружие'], ['martial-melee', 'Воинское рукопашное оружие'],
  ['simple-ranged', 'Простое дальнобойное оружие'], ['martial-ranged', 'Воинское дальнобойное оружие'],
  ['ammunition', 'Боеприпасы'], ['focus', 'Фокусировка'], ['material-component', 'Материальный компонент'],
  ['ring', 'Кольцо'], ['wand', 'Жезл'], ['cloak', 'Плащ'], ['brooch', 'Брошь'],
])

// Только разворачиваем присланное выражение. Модификаторы героя считает сервер.
function dice(kind: 'damage' | 'healing', expression: string, label: string, detail?: string) {
  const formula = russianDice(expression)
  const match = /^(\d+)к(\d+)([+-]\d+)?$/u.exec(formula.replaceAll(' ', ''))
  if (!match) return { kind, value: formula, label, detail }
  const [, count, sides, bonus = '0'] = match
  const min = Math.max(0, +count + +bonus)
  const max = Math.max(0, +count * +sides + +bonus)
  return { kind, value: min === max ? String(min) : min + '–' + max, label, formula, detail }
}

function weapon(stats: Stats, item: InventoryItem, rule?: Rule) {
  const combat: Combat | undefined = item.combat ?? rule?.combat
  if (!combat?.damage) return
  const summary = item.attack_summary
  const bonus = combat.damageBonus ?? rule?.combat?.damageBonus
  const attack = combat.attackBonus ?? rule?.combat?.attackBonus
  const base = combat.damage + (bonus ? signed(bonus) : '')
  stats.primary = dice('damage', summary?.damage_expression || base, summary ? 'Урон' : 'Базовый урон',
    damageTypeLabel(summary?.damage_type || combat.damageType))
  if (summary) stats.effects.push({ label: 'Атака', value: signed(summary.attack_modifier) + ' · База ' + russianDice(base) })
  if (attack || bonus) stats.effects.push({ label: 'Чары', value: [
    attack && signed(attack) + ' к атаке', bonus && signed(bonus) + ' к урону',
  ].filter(Boolean).join(', ') })
  const props = combat.properties ?? rule?.combat?.properties ?? []
  const versatile = combat.modes?.find(mode => mode.id === 'two-handed')?.damage ?? rule?.versatile
  const thrown = combat.modes?.find(mode => mode.id === 'thrown') ?? rule?.thrown
  if (versatile) stats.effects.push({ label: 'Двумя руками', value: russianDice(versatile + (bonus ? signed(bonus) : '')) + ' базового урона' })
  if (thrown) stats.effects.push({ label: 'Метание', value: range(thrown.normalRange, thrown.longRange) })
  if (combat.normalRange) stats.traits.push((combat.kind === 'melee' ? 'Досягаемость ' : 'Дальность ') + range(combat.normalRange, combat.longRange))
  if (combat.twoHanded) stats.traits.push('Двуручное')
  if (versatile) stats.traits.push('Универсальное')
  if (props.includes('light')) stats.traits.push('Лёгкое')
  if (props.includes('heavy')) stats.traits.push('Тяжёлое')
  if (props.includes('finesse')) stats.traits.push('Фехтовальное · СИЛ или ЛОВ')
  if (props.includes('loading')) stats.traits.push('Перезарядка')
  if (props.includes('thrown') && !thrown) stats.traits.push('Метательное')
  if (combat.ammunition && !item.capabilities?.ammunition) stats.traits.push('Боеприпасы')
}

export function itemCardStats(item: InventoryItem, player?: Player): Stats {
  const stats: Stats = { effects: [], spells: [], traits: [], status: [] }
  const { status, traits, spells } = stats
  const effect = (label: string, value: string) => stats.effects.push({ label, value })
  const id = item.catalog_id
  const entry = id && Object.hasOwn(catalog, id) ? (catalog as Record<string, Rule>)[id] : undefined
  const rule = entry?.type === item.type ? entry : undefined
  const caps = item.capabilities
  const price = item.base_price_cp
  if (rule) stats.subtype = subtypes.get(rule.armor?.category ?? rule.group ?? rule.category)
  if (Number.isFinite(item.weight) && item.weight > 0) {
    const kg = item.weight * 0.45359237
    stats.weight = kg < 0.001 ? 'менее 1 г' : kg < 0.1 ? Math.round(kg * 1000) + ' г'
      : kg.toLocaleString('ru', { maximumFractionDigits: 2 }) + ' кг'
  }
  if (price != null && Number.isSafeInteger(price) && price >= 0) {
    stats.price = [Math.floor(price / 100), Math.floor(price / 10) % 10, price % 10]
      .map((n, i) => n ? n.toLocaleString('ru') + [' зм', ' см', ' мм'][i] : '').filter(Boolean).join(' ') || '0 мм'
  }
  const support = caps?.mechanics_status ?? (item as { mechanics_status?: string }).mechanics_status ?? rule?.mechanics_status
  if (support === 'ruling-only' || support === 'heuristic') {
    status.push('Применение недоступно')
    return stats
  }
  if (support === 'partial') status.push('Часть свойств не автоматизирована')
  weapon(stats, item, rule)
  const armor = rule?.armor
  const skills = armor ? player?.creationBenefits?.armor_proficiencies : player?.creationBenefits?.weapon_proficiencies
  const group = armor?.category ?? rule?.group?.split('-')[0]
  const baseId = (rule?.base ?? id)?.split(':')[1]
  if (group && Array.isArray(skills) && skills.some(key => typeof key === 'string'
    && (key === group || (group === 'shield' && key === 'shields') || key.replaceAll('_', '-') === baseId))) {
    status.push('Есть владение')
  }
  for (const passive of rule?.passives ?? []) {
    if (passive.requires_equipped && !item.equipped) traits.push('Нужно экипировать')
    if (passive.armor_class_bonus) effect('Защита', signed(passive.armor_class_bonus) + ' к КБ')
    if (passive.saving_throw_bonus) effect('Спасброски', signed(passive.saving_throw_bonus))
    if (passive.damage_resistances) effect('Сопротивление', passive.damage_resistances.map(damageTypeLabel).join(', '))
    if (passive.spell_immunities) effect('Иммунитет', passive.spell_immunities.map(key => spellNames.get(key)).join(', '))
    if (passive.initiative_advantage) effect('Инициатива', 'Преимущество, пока предмет в инвентаре')
    if (passive.prevents_critical_hits) effect('Адамантин', 'Критическое попадание становится обычным')
    const rider = passive.rider
    if (rider) effect(passive.requires_activated ? 'При попадании после активации' : 'При попадании',
      '+' + russianDice(rider.expression) + ' · ' + damageTypeLabel(rider.damage_type) + (rider.critical_doubles ? ' · Кости удваиваются при критическом попадании' : ''))
  }
  if ((caps ? caps.activation?.action_type : rule?.activation) === 'bonus_action') effect('Активация', 'Бонусное действие')
  if (caps?.activated ?? item.activated) status.push('Активировано')
  if (armor) {
    const cap = armor.dexterity_cap
    stats.primary = { kind: 'armor', label: 'Класс брони', value: armor.armor_class_bonus != null
      ? signed(armor.armor_class_bonus) : String(armor.armor_class_base) + (cap === 0 ? '' : ' + ЛОВ'),
      detail: cap ? 'Бонус ЛОВ до +' + cap : undefined }
    if (armor.strength) traits.push('СИЛ ' + armor.strength + '+')
    if (armor.stealth_disadvantage) traits.push('Помеха Скрытности')
  }
  const ammo = caps?.ammunition
  if (ammo?.role === 'ammunition') effect('Выстрелов', String(ammo.shots))
  if (ammo?.role === 'weapon') effect('Боеприпас', ammo.unit)
  const use: Use | undefined = caps ? caps.use ?? undefined : rule?.use
  if (use) {
    const profile = use.kind === rule?.use?.kind ? rule?.use : undefined
    if (profile?.expression) stats.primary = dice('healing', profile.expression, 'Лечение')
    if (profile?.damage) stats.primary = dice('damage', profile.damage, 'Урон', damageTypeLabel(profile.damage_type))
    if (profile?.rider_damage) effect('Покрытие оружия', '+' + russianDice(profile.rider_damage) + ' · ' + damageTypeLabel(profile.rider_damage_type))
    if (use.kind === 'stabilize') effect('Стабилизация', 'Союзник с 0 хитов')
    if (use.kind === 'goodberry') effect('Лечение', '1 хит')
    if (use.action_type) stats.action = use.action_type === 'bonus_action' ? 'Бонусное действие' : 'Действие'
    if (profile?.consumes === 1) traits.push('Одноразовый')
    if (profile?.duration_minutes) stats.duration = profile.duration_minutes === 60 ? '1 час' : profile.duration_minutes + ' мин'
    if (profile?.duration?.startsWith('rounds:')) stats.duration = profile.duration.slice(7) + ' раундов'
    if (profile?.kind === 'antitoxin' && profile.save_condition === 'poisoned') {
      effect('Преимущество', 'На спасброски против состояния «Отравленный», если источник указывает это состояние')
    }
    if (use.range_feet) traits.push('Дальность ' + distance(use.range_feet))
    if (use.requires_equipped) traits.push('Нужно экипировать')
    if (use.combat_only) traits.push('Только в бою')
    if (use.charges_per_use) traits.push('Расход зарядов · ' + use.charges_per_use)
    if (use.spell_id && spellNames.has(use.spell_id)) spells.push({ id: use.spell_id, name: spellNames.get(use.spell_id)!,
      detail: use.min_charges_to_spend && use.max_charges_to_spend ? use.min_charges_to_spend + '–' + use.max_charges_to_spend + ' заряда' : undefined })
  }
  const charges = caps?.charges ?? item.charges
  if (charges) status.push('Заряды ' + charges.current + '/' + charges.max)
  if (charges && charges.current < (use?.min_charges_to_spend ?? use?.charges_per_use ?? 1)) status.push('Недостаточно зарядов')
  const recharge = caps?.recharge ?? item.recharge
  if (recharge?.trigger === 'dawn') effect('На рассвете', '+' + russianDice(recharge.formula) + ' зарядов')
  if (caps?.requires_attunement ?? item.requires_attunement ?? rule?.attunement) {
    status.push(item.attuned_to && item.attuned_to === player?.id ? 'Настроено' : 'Требуется настройка')
  }
  return stats
}
