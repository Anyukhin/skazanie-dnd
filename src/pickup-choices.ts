import type { LootContainerCard } from './types'

export function pickupChoices(containers: readonly LootContainerCard[], inCombat: boolean) {
  return containers.flatMap(container => {
    if (container.kind !== 'dropped' || container.status !== 'available' ||
      !container.can_inspect || container.cell_revealed === false) return []
    return (container.items ?? []).filter(item => item.quantity > 0).map(item => ({
      containerId: container.id, instanceId: item.item_instance_id, name: item.name,
      feet: container.distance_feet,
      cost: inCombat ? container.action_cost ?? 'action' : null,
    }))
  }).sort((a,b) => (a.feet ?? Infinity) - (b.feet ?? Infinity))
}

export type PickupChoice = ReturnType<typeof pickupChoices>[number]
