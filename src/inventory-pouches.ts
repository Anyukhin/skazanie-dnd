import type { InventoryItem } from './types'

export type Pouch = { id: string; name: string; items: string[] }
export const pouchKey = (user: string, campaign: string, hero: string) =>
  user && campaign && hero ? 'skazanie:pouches:v1:' + JSON.stringify([user, campaign, hero]) : ''

export function reconcilePouches(data: unknown, inventory: InventoryItem[]): Pouch[] {
  const available = new Set(inventory.filter(item => item.quantity > 0).map(item => item.id))
  const result: Pouch[] = []
  if (Array.isArray(data)) for (const bag of data) {
    if (!bag || typeof bag.id !== 'string' || !bag.id || typeof bag.name !== 'string' ||
      !bag.name.trim() || !Array.isArray(bag.items) || result.some(entry => entry.id === bag.id)) continue
    result.push({ id: bag.id, name: bag.name.trim().slice(0, 40), items: bag.items.filter((id: string) => available.delete(id)) })
  }
  return result
}

export function moveStack(bags: Pouch[], item: string, target: string) {
  if (target && !bags.some(bag => bag.id === target)) return bags
  return bags.map(bag => {
    const items = bag.items.filter(id => id !== item)
    if (bag.id === target) items.push(item)
    return { ...bag, items }
  })
}
