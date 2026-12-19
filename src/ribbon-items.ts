import type { GameState, InventoryItem, ItemUseOptions, Player } from './types'

export type RibbonItemContext = {
  hero?: Player
  players: Player[]
  state: GameState
  combatActive: boolean
  enabled: boolean
  actionReady: boolean
  bonusReady: boolean
}

type Use = NonNullable<NonNullable<InventoryItem['capabilities']>['use']>
type Target = { id: string; label: string }

function itemTargets({ state, players, combatActive }: RibbonItemContext, hero: Player, use?: Use): Target[] {
  const self = { id: hero.id, label: hero.character + ' (вы)' }
  const enemies = (state.enemies ?? []).filter(enemy => enemy.alive && (enemy.hp == null || enemy.hp > 0))
  const enemyOptions = enemies.map(enemy => ({ id: enemy.id, label: enemy.name }))
  if (use?.kind === 'knight_tear') {
    // В сценарии Асстохана «Хрупкая Чешуя» действует только на Саргата.
    return combatActive ? [self, ...enemyOptions.filter(enemy => enemy.id === 'astohan-sargat')] : [self]
  }
  if (use?.target === 'enemy' || use?.target === 'creature') return enemyOptions
  if (use?.target !== 'party') return [self]
  const death = state.mechanics?.death
  return [hero, ...players.filter(player => player.id !== hero.id)]
    .filter(player => death?.heroes?.[player.id]?.status !== 'dead')
    .filter(player => use.kind !== 'stabilize' || (player.hp === 0 && !death?.saving_throws?.[player.id]?.stable))
    .map(player => player.id === hero.id ? self : { id: player.id, label: player.character })
}

export function ribbonItems(context: RibbonItemContext) {
  const { hero, combatActive, enabled, actionReady, bonusReady } = context
  const weapons = (hero?.inventory ?? []).filter(item => item.type === 'weapon' && item.quantity > 0 && item.combat)
  return (hero?.inventory ?? []).flatMap(item => {
    const cap = item.capabilities
    if (!hero || !item.id || !(item.quantity > 0) || !cap || cap.mechanics_status === 'ruling-only') return []
    const use = cap.usable ? cap.use ?? undefined : undefined
    const activation = cap.activatable ? cap.activation : undefined
    if (!use && !activation) return []
    if (use?.kind === 'spell_scroll' && !use.spell_id) return []
    const ability = Boolean(activation || use?.requires_equipped || (use?.kind === 'cast_spell' && cap.charges))
    const activated = cap.activated ?? item.activated ?? false
    const label = activation ? (activated ? 'Погасить' : 'Зажечь') + ' · ' + item.name
      : use?.spell_id === 'magic-missile' && ability ? 'Волшебная стрела · ' + item.name : item.name
    const cost: 'action' | 'bonus_action' | 'free' = combatActive ? activation?.action_type ?? use?.action_type ?? 'free' : 'free'
    const costLabel = cost === 'bonus_action' ? 'Бонусное действие' : cost === 'action' ? 'Действие' : ''
    const targets = itemTargets(context, hero, use)
    const canSpill = Boolean(use?.use_modes?.includes('spill'))
    const min = use?.min_charges_to_spend ?? use?.charges_per_use ?? 0
    const max = Math.min(use?.max_charges_to_spend ?? min, cap.charges?.current ?? 0)
    const chargeChoices = use?.min_charges_to_spend ? Array.from({ length: max - min + 1 }, (_, index) => min + index) : []
    const disabledReason = !enabled ? 'Сейчас нельзя использовать предмет.'
      : use?.combat_only && !combatActive ? 'Только в бою.'
      : use?.kind === 'ration' && combatActive ? 'Паёк можно съесть после боя.'
      : (activation?.requires_equipped || use?.requires_equipped) && !item.equipped ? 'Сначала экипируйте предмет.'
      : (activation?.requires_attunement || cap.requires_attunement) && item.attuned_to !== hero.id ? 'Сначала настройтесь на предмет.'
      : min > max ? 'Недостаточно зарядов.'
      : cost === 'action' && !actionReady ? 'Действие уже потрачено.'
      : cost === 'bonus_action' && !bonusReady ? 'Бонусное действие уже потрачено.'
      : use?.requires_weapon && !weapons.length ? 'Нет оружия для нанесения яда.'
      : !targets.length && !canSpill ? 'Нет подходящей цели.' : ''
    const supply = cap.charges ? `Заряды ${cap.charges.current}/${cap.charges.max}` : `${item.quantity} шт.`
    const details = [costLabel, supply, min ? `Расход ${max > min ? min + '–' + max : min}` : '',
      use?.range_feet ? `${use.range_feet} фт.` : ''].filter(Boolean).join(' · ')
    const description = cap.catalog_description || item.description || item.properties
    const tooltip = [label, details, disabledReason, description, cap.limitation].filter(Boolean).join('\n')
    return [{
      id: 'item:' + item.id, item, ability, use, activate: activation ? !activated : undefined,
      count: cap.charges?.current ?? (activation ? undefined : item.quantity),
      label, cost, costLabel, details, description, tooltip, disabledReason, targets, weapons, chargeChoices, canSpill,
    }]
  })
}

export type RibbonItem = ReturnType<typeof ribbonItems>[number]

export function scrollCast(entry: RibbonItem, options: ItemUseOptions) {
  const { item, use, disabledReason } = entry
  if (disabledReason || use?.kind !== 'spell_scroll' || !use.spell_id) return
  if (use.target === 'point') {
    if (options.to) return { spellId: use.spell_id, target: { itemId: item.id, ...options.to } }
  } else if (options.targetId && entry.targets.some(target => target.id === options.targetId)) {
    return { spellId: use.spell_id, target: { itemId: item.id, targetId: options.targetId } }
  }
}
