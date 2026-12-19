type RankEffect = {
  level: number
  mechanicsSupport?: string | null
  higherLevels?: string | null
  projectileCount?: number | null
  upcastProjectilesPerLevel?: number | null
  upcastDicePerLevel?: number | null
  upcastHealingDicePerLevel?: number | null
  upcastTargetsPerLevel?: number | null
  upcastBeamsPerLevel?: number | null
  upcastSummonsPerLevel?: number | null
  temporaryHpPerUpcastLevel?: number | null
}

// Показываем только прибавки, явно указанные в карточке этой партии.
export function spellRankSummary(spell: RankEffect, level: number) {
  if (spell.mechanicsSupport === 'heuristic' || spell.mechanicsSupport === 'ruling-only') return 'Только справка'
  const extra = Math.max(0, level - spell.level)
  if (extra && spell.higherLevels === null) return 'Без усиления'
  const effects: string[] = []
  if (spell.projectileCount) effects.push('Снарядов ' + (spell.projectileCount + extra * (spell.upcastProjectilesPerLevel ?? 0)))
  const add = (label: string, value?: number | null) => {
    if (value && value > 0 && extra) effects.push(label + ' +' + extra * value)
  }
  if (!spell.projectileCount) add('Снаряды', spell.upcastProjectilesPerLevel)
  add('Кости урона', spell.upcastDicePerLevel)
  add('Кости лечения', spell.upcastHealingDicePerLevel)
  add('Цели', spell.upcastTargetsPerLevel)
  add('Лучи', spell.upcastBeamsPerLevel)
  add('Призывы', spell.upcastSummonsPerLevel)
  add('Временные хиты', spell.temporaryHpPerUpcastLevel)
  return effects.join(' · ') || (extra ? 'См. повышение уровня' : 'Базовый эффект')
}
