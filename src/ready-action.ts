import { spellComponentAvailabilityFor, spellSlotAvailabilityFor, type CombatAction, type CombatMechanics, type CombatSpell, type Player } from './types'
import { mechanicsSupportPresentation } from './tactical-ui'

const readyIds = new Set(['ready', 'ready-action', 'ready-approach', 'ready-casting'])

type Readied = { trigger_label: string; item_id?: string; spell_name?: string; slot_level?: number }

export function readiedStatus(combat: (CombatMechanics & { readied?: Record<string, Readied> }) | undefined, hero: Player, owned: string[]) {
  if (!combat?.active || !owned.includes(hero.id)) return
  const entry = combat.readied?.[hero.id]
  if (!entry) return
  // В событии есть круг, но нет источника оплаты (ячейка или врождённая магия).
  const level = entry.slot_level ? ` (${entry.slot_level}-й круг)` : ''
  const action = entry.spell_name
    ? `Удерживаете «${entry.spell_name}»${level}. Повторной оплаты не будет.`
    : `Атака · ${hero.inventory.find(item => item.id === entry.item_id)?.name ?? 'оружие'}.`
  const reaction = combat.action_economy?.[hero.id]?.reaction === false ? 'Реакция потрачена.' : 'Реакция доступна.'
  return `${action} Ждёте, когда ${entry.trigger_label}. Действие потрачено. ${reaction}`
}

export function readyWeaponRange(weapon: Player['inventory'][number]) {
  // В заготовке не выбирают режим атаки. Сервер берёт первый профиль.
  const combat = weapon.combat
  const mode = combat?.modes?.[0]
  const normal = mode?.normalRange ?? combat?.normalRange ?? 5
  const limit = mode ? mode.longRange ?? normal : combat?.longRange ?? normal
  return limit > normal
    ? { label: `${normal}/${limit} фт`, detail: `до ${limit} фт, дальше ${normal} фт — с помехой` }
    : { label: `${normal} фт`, detail: `до ${normal} фт` }
}

/** В проекции 2014 две быстрые атаки. Общее окно отправляет полную команду с условием. */
export function withReadyAction(actions: CombatAction[], ruleset?: string) {
  const first = actions.find(action => readyIds.has(action.id))
  if (!first) return actions
  const supported = ruleset === 'dnd_5e_2014' && !mechanicsSupportPresentation(first.mechanicsSupport, first.supportNote).blocked
  const ready: CombatAction = {
    ...first, id: 'ready-action', name: 'Подготовка', requiresWeapon: false,
    description: 'Выберите условие и подготовьте атаку или заклинание до начала следующего хода.',
    mechanicsSupport: supported ? 'partial' : 'ruling-only',
    supportNote: supported
      ? 'Ответьте реакцией, когда видимый враг подойдёт вплотную или начнёт колдовать. Заклинания с выбором точки недоступны.'
      : 'Подготовка с выбором условия доступна в боях по правилам 2014 года.',
  }
  return actions.flatMap(action => action === first ? [ready] : readyIds.has(action.id) ? [] : [action])
}

export function readySpellOptions(spells: CombatSpell[], resources: Record<string, { current: number }>, cantripsOnly: boolean) {
  return spells.flatMap(spell => {
    // При выпуске целью будет вызвавший реакцию враг или сам заклинатель.
    if (spell.prepared === false || spell.actionType !== 'action' || spell.target === 'point' || spell.target === 'ally'
      || spell.spellOptions?.length || spell.requiresWeaponAttack || (cantripsOnly && spell.level > 0)
      || mechanicsSupportPresentation(spell.mechanicsSupport, spell.supportNote).blocked
      || spellComponentAvailabilityFor(spell).blocked) return []
    const slot = spellSlotAvailabilityFor(spell, resources)
    if (!slot.ready) return []
    return [{ spell, slot }]
  })
}
