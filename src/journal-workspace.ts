export type JournalNote = { id: string; place: string; turn: number; text: string }
export type Notebook = { pin: string; notes: JournalNote[] }

export function notebookKey(accountId: string, campaign: string, heroId: string) {
  return 'skazanie.journal.v1.' + JSON.stringify([accountId, campaign, heroId])
}

export function readNotebook(key: string): Notebook {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (typeof saved?.pin === 'string' && Array.isArray(saved.notes) && saved.notes.every((n: JournalNote) =>
      typeof n?.id === 'string' && typeof n.text === 'string' && typeof n.place === 'string' && Number.isFinite(n.turn))) return saved
  } catch { /* Хранилище вкладки может быть недоступно. */ }
  return { pin: '', notes: [] }
}

export function journalMatches(query: string, ...parts: unknown[]) {
  const clean = (text: string) => text.normalize('NFKC').toLocaleLowerCase('ru').replaceAll('ё', 'е').trim()
  return !query.trim() || clean(parts.join(' ')).includes(clean(query))
}

export function letterDraftKey(campaign: string, actor: string, kind: string, id: string) {
  return JSON.stringify([campaign, actor, kind, id])
}

export function changeLetterDraft(drafts: Record<string, string>, key: string, previous: string, text: string) {
  // Когда приходит подтверждение, игрок уже мог переключиться или продолжить писать.
  if (!text && drafts[key] !== previous) return drafts
  const next = { ...drafts }
  if (text) next[key] = text
  else delete next[key]
  return next
}
