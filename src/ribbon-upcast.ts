import { hudMeasurements } from './world-combat-measures'
import { spellSlotAvailabilityFor, type CombatSpell } from './types'

// Дополнительные поля серверной проекции, используемые в sk-rules/resolve/spell.
export type RibbonProfile = Partial<CombatSpell> & {
  recurringDamage?: string
  selfDamage?: string
  delayedDamage?: string
  delayedDamageUpcastDicePerLevel?: number
  saveDamage?: string
  saveDamageUpcastDicePerLevel?: number
  bonusDamage?: string
  bonusDamageUpcastDicePerLevel?: number
  hitPointMaximumBonus?: number
  hitPointMaximumBonusPerSlotLevel?: number
  createsAreaEffect?: { healing?: string; upcastHealingDicePerLevel?: number }
  summon?: { upcastDiceEveryLevels?: number }
  summonCount?: number
  upcastSummonsPerLevel?: number
  summonCountMultiplierBySlotLevel?: Record<string, number>
}

const { distance } = hudMeasurements(true)
const dice = /^(\d+)d(\d+)([+-]\d+)?$/i

export function spellDice(value: string | null | undefined, extraDice = 0, modifier = 0, cap = 100) {
  const match = typeof value === 'string' && value.match(dice)
  if (!match) return null
  const count = Math.min(cap, Number(match[1]) + extraDice)
  const sides = Number(match[2])
  const bonus = Number(match[3] ?? 0) + modifier
  const expression = `${count}к${sides}${bonus > 0 ? '+' : ''}${bonus || ''}`
  return { expression, min: count + bonus, max: count * sides + bonus }
}

/** Показываем только меняющиеся части эффекта. Бонусы героя и исход броска определит сервер. */
export function ribbonEffect(spell: RibbonProfile, level: number) {
  const extra = Math.max(0, level - (spell.level ?? 0))
  const parts: string[] = []
  function roll(label: string, value?: string | null, perLevel = 0, cap = 100, steps = extra) {
    if (perLevel <= 0) return
    const scaled = spellDice(value, steps * perLevel, 0, cap)
    if (scaled) parts.push(label + ' ' + scaled.expression)
  }
  function amount(label: string, start = 0, perLevel = 0) {
    if (perLevel > 0) parts.push(`${label} ${start + extra * perLevel}`)
  }
  roll('Урон', spell.damage, spell.upcastDicePerLevel)
  roll('Повторно', spell.recurringDamage, spell.upcastDicePerLevel)
  roll('Урон себе', spell.selfDamage, spell.upcastDicePerLevel)
  roll('Позже', spell.delayedDamage, spell.delayedDamageUpcastDicePerLevel)
  roll('При спасении', spell.saveDamage, spell.saveDamageUpcastDicePerLevel)
  roll('Доп. урон', spell.bonusDamage, spell.bonusDamageUpcastDicePerLevel)
  roll('Лечение', spell.healing, spell.upcastHealingDicePerLevel)
  const area = spell.createsAreaEffect
  roll('Лечение', area?.healing, area?.upcastHealingDicePerLevel)
  const hit = spell.nextWeaponHit
  roll('При ударе', hit?.damage, hit?.upcastDicePerLevel)
  const burst = hit?.burst ?? spell.secondaryBurst
  roll('Взрыв', burst?.damage, burst?.upcastDicePerLevel, hit?.burst?.maximumDice)
  const pool = spell.hitPointPoolUpcastDice?.match(dice)
  if (pool && spell.hitPointPoolDice?.match(dice)?.[2] === pool[2]) roll('Запас ОЗ', spell.hitPointPoolDice, Number(pool[1]))
  amount('Снарядов', spell.projectileCount, spell.upcastProjectilesPerLevel)
  amount('Лучей', spell.beams, spell.upcastBeamsPerLevel)
  if (!spell.upcastProjectilesPerLevel) amount('Целей до', spell.maxTargets ?? 1, spell.upcastTargetsPerLevel)
  if (spell.radius && spell.upcastRadiusPerLevel) parts.push('Радиус ' + distance(spell.radius + extra * Math.min(20, spell.upcastRadiusPerLevel)))
  amount('Врем. ОЗ', spell.temporaryHp, spell.temporaryHpPerSlotLevel)
  amount('Ответный урон', spell.meleeRetaliationDamage, spell.meleeRetaliationDamagePerSlotLevel)
  amount('Макс. ОЗ +', spell.hitPointMaximumBonus, spell.hitPointMaximumBonusPerSlotLevel)
  const temp = spell.temporaryHpDice?.match(dice)
  if (temp && spell.temporaryHpPerUpcastLevel) {
    const bonus = Number(temp[3] ?? 0) + extra * spell.temporaryHpPerUpcastLevel
    parts.push(`Врем. ОЗ ${temp[1]}к${temp[2]}+${bonus}`)
  }
  const every = spell.summon?.upcastDiceEveryLevels
  if (every) roll('Урон', spell.summon?.damage, 1, 100, Math.floor(extra / every))
  if (spell.upcastSummonsPerLevel) parts.push(`Призыв до ${Math.min(16, (spell.summonCount ?? 1) + extra * spell.upcastSummonsPerLevel)}`)
  const multipliers = spell.summonCountMultiplierBySlotLevel
  if (multipliers) {
    const threshold = Math.max(...Object.keys(multipliers).map(Number).filter(n => n <= level))
    parts.push(`Призыв ×${multipliers[threshold] ?? 1}`)
  }
  return parts.join(' · ')
}

export function ribbonUpgrade(spell: CombatSpell, resources: Readonly<Record<string, { current?: number }>>) {
  if (!spell.level || spell.prepared === false || spell.componentAvailability?.available === false) return false
  if (spell.mechanicsSupport === 'heuristic' || spell.mechanicsSupport === 'ruling-only') return false
  const { levels } = spellSlotAvailabilityFor(spell, resources)
  const highest = levels.at(-1)
  return !!highest && highest > spell.level && ribbonEffect(spell, highest) !== ribbonEffect(spell, spell.level)
}
