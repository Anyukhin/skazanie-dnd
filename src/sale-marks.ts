import type { LootPick } from './loot-panel-rules.mjs'
import type { InventoryItem, MerchantQuote } from './types'

export type SaleMarks = Record<string, { quantity: number; stock: number }>
export const saleKey = (user: string, campaign: string, hero: string) =>
  'skazanie:sale:v1:' + JSON.stringify([user, campaign, hero])

export function canMark(item: InventoryItem) {
  return item.quantity > 0 && !item.equipped && !item.attuned_to && !item.quest_item &&
    item.type !== 'quest' && item.rarity !== 'сюжетный' && item.sellable !== false
}

// При расходе в первую очередь снимаем метку. Подбор и покупка не расширяют её молча.
export function reconcileMarks(saved: unknown, inventory: InventoryItem[]): SaleMarks {
  const next: SaleMarks = Object.create(null)
  if (!saved || typeof saved !== 'object') return next
  for (const item of inventory) {
    const mark = (saved as SaleMarks)[item.id]
    if (!mark || !canMark(item) || !Number.isSafeInteger(mark.quantity) ||
        !Number.isSafeInteger(mark.stock) || mark.stock < mark.quantity) continue
    const quantity = mark.quantity - Math.max(0, mark.stock - item.quantity)
    if (quantity > 0) next[item.id] = { quantity, stock: item.quantity }
  }
  return next
}

export function markLoot(saved: SaleMarks, before: InventoryItem[], after: InventoryItem[], selected: readonly LootPick[]) {
  const identity = (item: { catalog_id?: string; name: string }) => item.catalog_id ? 'id:' + item.catalog_id : 'name:' + item.name
  const remaining = new Map<string, number>()
  for (const { item, quantity } of selected) {
    const key = identity(item)
    remaining.set(key, (remaining.get(key) ?? 0) + quantity)
  }
  const marks = reconcileMarks(saved, after)
  const previous = new Map(before.map(item => [item.id, item.quantity]))
  for (const item of after) {
    const key = identity(item)
    const budget = remaining.get(key) ?? 0
    const added = Math.min(budget, item.quantity - (previous.get(item.id) ?? 0))
    if (added > 0) remaining.set(key, budget - added)
    if (added > 0 && canMark(item)) marks[item.id] = {
      quantity: (marks[item.id]?.quantity ?? 0) + added, stock: item.quantity,
    }
  }
  return marks
}

export function saleLines(inventory: InventoryItem[], marks: SaleMarks, quotes: Map<string | undefined, MerchantQuote>, actor: string) {
  return inventory.flatMap(item => {
    const mark = marks[item.id]
    const quote = quotes.get(item.id)
    if (!mark || !canMark(item) || !quote || quote.item_id !== item.id || quote.actor_id !== actor || quote.direction !== 'sell' ||
      !quote.can_sell || quote.appraisal_required || quote.unavailable_reason || quote.reason ||
      !Number.isSafeInteger(quote.unit_price_cp) || quote.unit_price_cp <= 0) return []
    const limit = Math.min(mark.quantity, item.quantity, quote.available_quantity ?? Infinity, quote.max_quantity ?? Infinity, 999)
    return limit > 0 ? [{ item, limit, unit: quote.unit_price_cp }] : []
  }).slice(0, 32)
}
