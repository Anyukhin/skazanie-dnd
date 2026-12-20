import type { CombatSpell, WorldSpellPoint } from './types'

// Доступны только те формы области, которые сервер умеет проверить на атласе.
// Версия кампании и доступность нужных материалов проверяются отдельно.
const groundAreas = new Set(['fireball', 'shatter', 'circle-of-death'])
export function supportsFieldPoint(spell: CombatSpell | undefined, ruleset: string | undefined) {
  return ruleset === 'dnd_5e_2014' && spell?.target === 'point' && groundAreas.has(spell.id)
}

export type FieldAim = {
  key: string
  id: string
  radiusFeet: number
  rangeFeet: number
}

export function fieldPoint(value: unknown): WorldSpellPoint | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Partial<WorldSpellPoint>
  if (typeof p.x !== 'number' || typeof p.z !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.z)
    || (p.floor !== 0 && p.floor !== 1)) return null
  return {x:p.x, z:p.z, floor:p.floor}
}
