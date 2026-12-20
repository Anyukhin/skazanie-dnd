import type { BattleEvent, CombatVisualBatch, LootContainerCard } from './types'

type Cell = { x: number; y: number }
export type GroundItem = Cell & {
  id: string
  catalog: string
  point?: { x: number; z: number }
  world?: LootContainerCard['world']
  owner?: string
}

// В окно мира не передаём содержимое сумки, историю владения или закрытые координаты.
export function visibleGroundItems(cards: readonly LootContainerCard[], log: readonly BattleEvent[],
  batch: CombatVisualBatch | null | undefined, visible: (cell: Cell) => boolean, actor: (id: string) => boolean) {
  const throws = new Map<string, string>()
  function remember(event: BattleEvent['thrownItem']) {
    if (event?.container_id && event.origin && visible(event.origin) && actor(event.owner_id)) {
      throws.set(event.container_id, event.owner_id)
    }
  }
  for (const entry of log) if (entry.type === 'loot-container') remember(entry.thrownItem)
  for (const event of batch?.events ?? []) if (event.event_type === 'LootContainerCreated') {
    remember(event.payload?.thrown_item as BattleEvent['thrownItem'])
  }
  const result: GroundItem[] = []
  for (const card of cards) {
    if (card.kind !== 'dropped' || !card.cell_revealed || card.status !== 'available' || !card.item_count
      || card.x == null || card.y == null || !visible({ x: card.x, y: card.y })) continue
    const p = card.combat_point
    const point = p && Math.round(p.x / 1.524) === card.x && Math.round(p.z / 1.524) === card.y ? { x: p.x, z: p.z } : undefined
    result.push({ id: card.id, x: card.x, y: card.y, point, owner: throws.get(card.id),
      catalog: card.catalog_id ?? card.items?.[0]?.catalog_id ?? '' })
  }
  return result
}
