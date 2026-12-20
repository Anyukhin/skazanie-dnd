/**
 * Надетые вещи без 3D-модели. Живёт отдельно от сцены куклы
 * (`EquipmentPreview.tsx`): вкладке «Вещи» список нужен сразу, а сцена с
 * three подгружается отдельным чанком.
 */
import { itemVisualForCatalogId, publicLoadoutForItems } from '../server/equipment-visuals.mjs'
import type { PublicLoadout } from '../server/equipment-visuals.mjs'
import type { ActorAppearance, InventoryItem, Player } from './types'

function equippedSlot(item: InventoryItem) {
  const visual = itemVisualForCatalogId(item.catalog_id ?? '')
  if (visual?.slot) return visual.slot
  if (item.type === 'armor') return 'body'
  if (item.type === 'weapon' && item.combat) return 'main_hand'
  return undefined
}

function unknownLoadoutItem(item: InventoryItem, loadout: PublicLoadout) {
  const slot = equippedSlot(item)
  // Сюжетная вещь может занимать отдельное место вне слотов публичной куклы.
  if (!slot && item.capabilities?.equip_slot) return true
  return Boolean(slot && Object.hasOwn(loadout, slot) && loadout[slot] === null)
}

/**
 * Надетые вещи, для которых у фигурки нет модели: слот куклы помечает их
 * сам, чтобы не казалось, будто вещь не надета.
 */
export function itemsWithoutModel(player: Player, appearance?: ActorAppearance): Set<string> {
  const loadout = appearance?.version === 2 ? appearance.loadout : publicLoadoutForItems(player.inventory)
  return new Set(player.inventory.filter((item) => item.equipped && unknownLoadoutItem(item, loadout)).map((item) => item.id))
}
