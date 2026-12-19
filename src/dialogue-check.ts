/** Сервер считает модификаторы для конкретного героя и варианта ответа. */
export type DialoguePreview = {
  schema_version: 1
  ability: string
  skill: string
  modifier: number
  ability_modifier: number
  proficiency_bonus: number
  expertise: boolean
  borrowed_knowledge?: boolean
  skill_empowerment?: boolean
  tavern_bonus: number
  advantage: boolean
  disadvantage: boolean
  guidance: boolean
  bardic_die?: string
  dc?: number
  required_roll?: number
}

export type DialogueBreakdown = DialoguePreview & {
  dice: number[]
  kept: number
  total: number
  success: boolean
  guidance_roll?: number
  bardic_inspiration?: number
  halfling_luck_original_natural?: number
  halfling_luck_reroll_natural?: number
}

export const signedBonus = (value: number) => value < 0 ? '−' + Math.abs(value) : '+' + value

export const difficultyText = (dc?: number) => Number.isSafeInteger(dc) ? 'СЛ ' + dc : 'Сложность скрыта'

export function hasModifiers(data?: DialoguePreview): data is DialoguePreview {
  return data?.schema_version === 1 && typeof data.ability === 'string' &&
    [data.modifier, data.ability_modifier, data.proficiency_bonus, data.tavern_bonus].every(Number.isSafeInteger) &&
    data.modifier === data.ability_modifier + data.proficiency_bonus + data.tavern_bonus &&
    [data.advantage, data.disadvantage, data.guidance, data.expertise].every(value => typeof value === 'boolean') &&
    (data.bardic_die == null || typeof data.bardic_die === 'string')
}

export function rollMode({ advantage, disadvantage }: DialoguePreview) {
  if (advantage && disadvantage) return 'Преимущество и помеха погашают друг друга'
  if (advantage) return 'Преимущество · берём большую из двух к20'
  if (disadvantage) return 'Помеха · берём меньшую из двух к20'
  return 'Одна к20'
}

// Порог показываем только для явно открытой СЛ варианта. Скрытую СЛ
// не восстанавливаем из полей прогноза, даже если пришёл required_roll.
export function checkTarget(preview: DialoguePreview, dc?: number) {
  const { required_roll: target, guidance, bardic_die: bard } = preview
  if (dc == null || !Number.isSafeInteger(dc) || dc !== preview.dc) return 'Сложность скрыта'
  if (target == null || !Number.isSafeInteger(target) || target !== dc - preview.modifier) return 'Сложность ' + dc
  if (guidance || bard) {
    const sides = bard ? Number(/^1d(6|8|10|12)$/i.exec(bard)?.[1]) : 0
    const best = (guidance ? 4 : 0) + sides
    const worst = Number(guidance) + Number(!!bard)
    if (target > 20 + best) return 'Даже с максимальными бонусами не хватит'
    if (target <= 1 + worst) return 'С бонусами достаточно любой грани к20'
    return 'На к20 и бонусных костях нужно в сумме ' + target + ' или больше'
  }
  if (target <= 1) return 'Достаточно любой грани к20'
  if (target > 20) return 'Даже 20 на кости недостаточно'
  return 'На к20 нужно ' + target + ' или больше'
}

export function previewFormula(p: DialoguePreview) {
  const formula = ['к20', signedBonus(p.modifier)]
  if (p.guidance) formula.push('+1к4')
  if (p.bardic_die) formula.push('+' + p.bardic_die.replace(/d/i, 'к') + ' при неудаче')
  return formula.join(' ')
}

const face = (n: number) => Number.isInteger(n) && n >= 1 && n <= 20

/** Не дополняем неполную запись текущим листом или вычисленной гранью. */
export function recordedFormula(saved?: DialogueBreakdown) {
  if (!saved || !hasModifiers(saved) || !Array.isArray(saved.dice) || !saved.dice.includes(saved.kept) ||
    !saved.dice.every(face) || !Number.isSafeInteger(saved.total)) return
  const parts = [saved.modifier, saved.guidance_roll ?? 0, saved.bardic_inspiration ?? 0]
  if (!parts.every(Number.isSafeInteger) || parts.reduce((sum, n) => sum + n, saved.kept) !== saved.total) return
  return [saved.kept, ...parts.filter(Boolean).map(signedBonus), '=', saved.total].join(' ')
}
