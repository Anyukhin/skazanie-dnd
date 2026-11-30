import { useEffect, useRef, useState } from 'react'
import { advanceCombatChronicle, type CombatChronicleCursor } from './combat-readability'
import type { BattleEvent, Message } from './types'

/** Сколько строк летописи помнят свои записи боя (≈ летопись комнаты). */
const LINK_LIMIT = 400
const storageKey = (campaignId: string) => `skazanie-combat-beats:${campaignId}`

function readLinks(campaignId: string): Map<string, string[]> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(storageKey(campaignId)) ?? '[]')
    return new Map(Array.isArray(raw) ? raw.filter((entry): entry is [string, string[]] => Array.isArray(entry) && typeof entry[0] === 'string' && Array.isArray(entry[1])) : [])
  } catch {
    return new Map()
  }
}

function writeLinks(campaignId: string, links: Map<string, string[]>) {
  try {
    window.localStorage.setItem(storageKey(campaignId), JSON.stringify([...links.entries()].slice(-LINK_LIMIT)))
  } catch { /* хранилище недоступно — привязка живёт до перезагрузки */ }
}

/**
 * Какие записи боя (`battleLog`) относятся к какой строке летописи.
 *
 * Привязку видит только клиент, заставший обновление комнаты, в котором
 * пришли и строка, и записи (`advanceCombatChronicle`). Она запоминается в
 * браузере по кампании, чтобы перезагрузка не стирала плашки бросков; в другом
 * браузере старые строки остаются текстом, новые получают плашки.
 */
export function useCombatChronicleLinks(campaignId: string, messages: readonly Message[], battleLog: readonly BattleEvent[]): ReadonlyMap<string, string[]> {
  const cursor = useRef<{ campaignId: string; value: CombatChronicleCursor | null }>({ campaignId, value: null })
  const [links, setLinks] = useState(() => ({ campaignId, map: readLinks(campaignId) }))
  useEffect(() => {
    if (cursor.current.campaignId !== campaignId) {
      cursor.current = { campaignId, value: null }
      setLinks({ campaignId, map: readLinks(campaignId) })
    }
    // Пока комната грузится, снимок пуст: отметка «история» ставится по первому
    // настоящему снимку, иначе вся летопись пришла бы «новой» одним кадром.
    if (cursor.current.value === null && messages.length === 0) return
    const step = advanceCombatChronicle(cursor.current.value, messages, battleLog)
    cursor.current.value = step.cursor
    if (!step.links.length) return
    setLinks((current) => {
      const map = new Map(current.campaignId === campaignId ? current.map : readLinks(campaignId))
      for (const link of step.links) map.set(link.messageId, link.eventIds)
      writeLinks(campaignId, map)
      return { campaignId, map }
    })
  }, [campaignId, messages, battleLog])
  return links.campaignId === campaignId ? links.map : EMPTY
}

const EMPTY: ReadonlyMap<string, string[]> = new Map()
