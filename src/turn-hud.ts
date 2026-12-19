import type { BattleEvent, CombatAction, CombatActionEconomy } from './types'

/** На первой странице рядом с оружием — приёмы вместо удара. Личный порядок применяется позже. */
export function turnActionCards(actions: CombatAction[], ruleset: string | undefined, combat: boolean, prone: boolean) {
  const cards = actions.filter(action => action.id === 'drop-prone'
    ? combat && ruleset === 'dnd_5e_2014' && !prone
    : action.id !== 'stand-up' || prone)
  if (!combat || ruleset !== 'dnd_5e_2014') return cards
  const rank = ({ id }: CombatAction) => id === 'drop-prone' || id === 'stand-up' ? 0 : replacesAttack(ruleset, id) ? 1 : 2
  return cards.sort((left, right) => rank(left) - rank(right))
}

/** Подъём стоит половину текущей скорости. Рывок увеличивает остаток, но не цену подъёма. */
export function postureCost(ruleset: string | undefined, prone: boolean,
  movement: { currentSpeed: number; remaining: number; blockedReason: string | null },
  distance: (feet: number) => string) {
  const half = movement.currentSpeed / 2
  const cost = ruleset === 'dnd_5e_2014' ? half : Math.ceil(half)
  const blocked = !prone ? 'Вы уже на ногах.'
    : movement.blockedReason || (cost <= 0 ? 'Скорость равна нулю.'
      : movement.remaining + 1e-9 < cost ? `Нужно ${distance(cost)} движения, осталось ${distance(movement.remaining)}.` : null)
  return { cost, blocked }
}

/** В редакции 2014 захват и толчок могут заменить один удар. */
export function replacesAttack(ruleset: string | undefined, id: string) {
  return ruleset === 'dnd_5e_2014' && (id === 'grapple' || id === 'shove')
}

/** Ускорение оставляет обычную Атаку в очереди. Сам ускоренный удар
 * нельзя заменить приёмом даже при доступной кнопке оружия. */
export function canReplaceStrike(economy?: CombatActionEconomy) {
  return economy?.attack_action_kind !== 'haste' || Boolean(economy.action !== false &&
    economy.attack_action_stack?.some(frame => frame.kind === 'normal' && frame.attacks_used < frame.limit))
}

/** Оставшаяся атака продолжает начатое действие. Если герой потратил
 * действие на что-то другое, весь лимит атак этого действия недоступен. */
export function attackBudget(economy?: CombatActionEconomy) {
  const used = Math.max(0, Number(economy?.attacks_used) || 0)
  const limit = Math.max(1, Number(economy?.attacks_allowed) || 1)
  const left = economy?.action === false && !used ? 0 : Math.max(0, limit - used)
  return { used, limit, left }
}

/** Сводка последней серии только по журналу зрителя. Новая инициатива
 * и предыдущий завершённый спасбросок ограничивают поиск. */
export function recentDeathSaves(log: BattleEvent[] | undefined, heroId: string) {
  if (!log) return null
  const saves: BattleEvent[] = []
  for (let i = log.length - 1; i >= 0; i--) {
    const event = log[i]
    if (event.type === 'combat-start') break
    if (event.actorId !== heroId || event.type !== 'death-save') continue
    if (saves.length && ['stabilized', 'revived', 'died'].includes(event.result ?? '')) break
    saves.unshift(event)
    if (saves.length === 5) break
  }
  const last = saves.at(-1)
  if (!last || !['stabilized', 'revived'].includes(last.result ?? '')) return null
  return {
    id: last.id,
    reason: last.result === 'stabilized' ? 'Состояние стабилизировалось' : 'На d20 выпало 20, восстановлен 1 ОЗ',
    rolls: saves.flatMap(save => save.roll ? [save.roll.die ?? save.roll.total] : []).join(' · '),
  }
}
