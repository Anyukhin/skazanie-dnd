import type { GameState, SceneDialogueOption } from './types'

export const bookmarkKey = (session: string, hero: string) => 'dialogue-evidence:' + JSON.stringify([session, hero])

export function citedOptions(records: NonNullable<GameState['dialogue_evidence']>, saved: string | null, options: SceneDialogueOption[]) {
  const pinned = records.find(record => record.id === saved)
  const replies = pinned ? options.filter(option => option.evidence_ids?.includes(pinned.id)) : []
  return { pinned, replies }
}

// Обе вкладки разговора читают одну закладку. При запрете хранилища она
// живёт до перезагрузки. Ни текст, ни список доступных реплик не сохраняем.
const fallback = new Map<string, string | null>()
const listeners = new Set<() => void>()

export function subscribeBookmarks(update: () => void) {
  listeners.add(update)
  window.addEventListener('storage', update)
  return () => {
    listeners.delete(update)
    window.removeEventListener('storage', update)
  }
}

export function readBookmark(key: string) {
  if (fallback.has(key)) return fallback.get(key) ?? null
  try { return localStorage.getItem(key) } catch { return null }
}

export function saveBookmark(key: string, id: string | null) {
  try {
    if (id) localStorage.setItem(key, id)
    else localStorage.removeItem(key)
    fallback.delete(key)
  } catch { fallback.set(key, id) }
  for (const update of listeners) update()
}
