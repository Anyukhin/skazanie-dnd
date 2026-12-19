import { publicLoadoutForItems } from '../server/equipment-visuals.mjs'
import { equipSlotOf, equipmentChoice } from './inventory-selection'
import type { ActorAppearance, InventoryItem, PublicLoadout } from './types'

/** Меняем только локальную копию уже разрешённого облика. Реальные слоты,
 * КД и атака всегда остаются из ответа сервера. */
export function fittingAppearance(appearance: ActorAppearance | undefined, item: InventoryItem,
  inventory: InventoryItem[], secondHand: boolean): ActorAppearance | undefined {
  if (appearance?.version !== 2 || appearance.profile === 'beast' || item.equipped || !item.capabilities?.equippable) return
  const choice = equipmentChoice(item, inventory, false, secondHand)
  if (choice.blocked) return
  const target = choice.slot ?? equipSlotOf(item)
  const visual = publicLoadoutForItems([{ ...item, equipped: true }])
  const source = equipSlotOf(item) as keyof PublicLoadout
  const model = Object.hasOwn(visual, source) ? visual[source] : null
  if (!model || !target) return
  // Модель оружия для второй руки поддерживается не всеми наборами.
  if (choice.slot && source !== 'off_hand') return
  const loadout = { ...appearance.loadout, [target]: model }
  if (target === 'main_hand' && item.combat?.twoHanded) delete loadout.off_hand
  return { ...appearance, loadout }
}
