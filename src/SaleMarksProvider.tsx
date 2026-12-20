import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { LootPick } from './loot-panel-rules.mjs'
import type { InventoryItem, Player } from './types'
import { markLoot, reconcileMarks, saleKey, type SaleMarks } from './sale-marks'

const SaleContext = createContext<{
  marks: SaleMarks
  toggle: (item: InventoryItem) => void
  picked: (after: InventoryItem[] | undefined, selected: readonly LootPick[]) => void
} | null>(null)

export const useSaleMarks = () => useContext(SaleContext)

function read(key: string) {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') as unknown }
  catch { return {} }
}

export function SaleMarksProvider({ user, campaign, hero, children }: {
  user: string; campaign: string; hero?: Player; children: ReactNode
}) {
  const key = hero ? saleKey(user, campaign, hero.id) : ''
  const [stored, setStored] = useState(() => ({ key, data: key ? read(key) : {} }))
  if (stored.key !== key) setStored({ key, data: key ? read(key) : {} })
  useEffect(() => {
    if (!key) return
    const refresh = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setStored({ key, data: read(key) })
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [key])

  const inventory = hero?.inventory
  const marks = useMemo(() => reconcileMarks(stored.data, inventory ?? []), [stored, inventory])
  useEffect(() => {
    if (!key || !inventory || stored.key !== key) return
    const json = JSON.stringify(marks)
    if (json !== JSON.stringify(stored.data)) setStored({ key, data: marks })
    try {
      if (json === (localStorage.getItem(key) ?? '{}')) return
      if (json === '{}') localStorage.removeItem(key)
      else localStorage.setItem(key, json)
    } catch { /* В приватном режиме метки живут до закрытия страницы. */ }
  }, [key, inventory, stored, marks])

  const value = useMemo(() => !inventory ? null : ({
    marks,
    toggle(item: InventoryItem) {
      const next = { ...marks }
      if (marks[item.id]) delete next[item.id]
      else next[item.id] = { quantity: item.quantity, stock: item.quantity }
      setStored({ key, data: next })
    },
    picked(after: InventoryItem[] | undefined, selected: readonly LootPick[]) {
      if (after) setStored(current => current.key === key
        ? { key, data: markLoot(marks, inventory, after, selected) } : current)
    },
  }), [key, marks, inventory])
  return <SaleContext.Provider value={value}>{children}</SaleContext.Provider>
}
