import type { InventoryItem } from './types'

/** У надетого предмета фактическая рука может отличаться от места по умолчанию. */
export function equipSlotOf(item: InventoryItem): string {
  if (item.equipped && item.equipped_slot === 'off_hand') return 'off_hand'
  return item.capabilities?.equip_slot ?? (item.type === 'weapon' && item.combat ? 'main_hand' : item.type === 'armor' ? 'body' : '')
}

export function matchesEquipmentSlot(item: InventoryItem, slot: { id: string; accepts: (slot: string) => boolean }) {
  if (!item.capabilities?.equippable) return false
  return slot.accepts(equipSlotOf(item)) || (slot.id === 'off_hand' && !item.equipped && item.capabilities.off_hand === true)
}

/** Особый аргумент команды нужен для оружия второй руки. У щита своё место уже задано. */
export function equipmentChoice(item: InventoryItem, inventory: InventoryItem[], combat: boolean, secondHand: boolean) {
  const slot = secondHand && item.capabilities?.off_hand ? 'off_hand' as const : undefined
  const target = slot ?? equipSlotOf(item)
  const worn = (place: string) => inventory.find((entry) => entry.equipped && equipSlotOf(entry) === place)
  const occupant = item.equipped ? undefined : worn(target)
  const twoHanded = !item.equipped && target === 'main_hand' && item.combat?.twoHanded
  const other = twoHanded ? worn('off_hand') : undefined
  let blocked = ''
  if (slot && !worn('main_hand')?.capabilities?.off_hand) {
    blocked = 'Сначала возьмите в главную руку оружие ближнего боя, подходящее для пары.'
  } else if (combat && other?.type === 'armor') {
    blocked = 'Для двуручного оружия нужно снять щит вне боя.'
  } else if (combat && occupant) {
    blocked = `Сначала снимите «${occupant.name}». В бою это отдельное взаимодействие.`
  }
  const replaces = [occupant, other].filter((entry) => entry != null).map((entry) => `«${entry.name}»`).join(' и ')
  return { slot, blocked, replaces }
}

/** Карточка не должна предлагать действия с вещью, скрытой фильтром или уже переданной. */
export function selectedInventoryItem(items: InventoryItem[], selectedId: string | null) {
  return items.find((item) => item.id === selectedId) ?? items[0] ?? null
}

export function russianDice(expression: string) {
  return expression.replace(/(\d)d(?=\d)/gi, '$1к')
}

/** Варианты хвата относятся к атаке. Доступность второй руки задаётся отдельно. */
export function weaponGripHint(item: InventoryItem, inventory: InventoryItem[]) {
  if (!item.combat || item.type !== 'weapon') return ''
  const modes = item.combat.modes ?? []
  const one = modes.find(mode => mode.id === 'melee')
  const both = modes.find(mode => mode.id === 'two-handed')
  const occupied = inventory.find(entry => entry.equipped && equipSlotOf(entry) === 'off_hand')
  const grip = one && both
    ? `Базовый урон одной рукой — ${russianDice(one.damage)}, двумя — ${russianDice(both.damage)}. ${occupied
      ? `Для хвата двумя руками освободите вторую руку. Сейчас там «${occupied.name}».`
      : 'При атаке откройте «Параметры действия» и выберите «Двумя руками».'}`
    : item.combat.twoHanded ? 'Занимает обе руки.' : ''
  const offHand = item.combat.kind === 'melee' && !item.combat.twoHanded && !item.capabilities?.off_hand
    ? 'Во вторую руку отдельно можно взять только лёгкое оружие ближнего боя или щит.' : ''
  return [grip, offHand].filter(Boolean).join(' ')
}
