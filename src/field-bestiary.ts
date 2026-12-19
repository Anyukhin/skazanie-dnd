import { fetchWithTimeout } from './ai-client'
import type { CombatMechanics, SceneNpcProjection } from './types'

export const FIELD_BOOK = 'field-bestiary'

export function personalDefenses(combat: CombatMechanics | undefined, actorId: string, targetId: string) {
  const personal = (hit: { actor_id: string; target_id: string }) => hit.actor_id === actorId && hit.target_id === targetId
  const hits = (combat?.observed_defenses ?? []).filter(personal)
  return [
    ['Сопротивление', hits.filter(hit => hit.response === 'resistant')],
    ['Уязвимость', hits.filter(hit => hit.response === 'vulnerable')],
    ['Невосприимчивость', (combat?.observed_immunities ?? []).filter(personal)],
  ] as const
}

export type Reader = {
  accountId: string
  campaignId: string
  actorId: string
  character: string
  version: number
}

export type BestiaryEntry = {
  id: string
  name: string
  image?: string
  habits: string
  encountered: boolean
  sources?: string[]
  canRead?: boolean
  victories: number
  observations: string[]
  note: string
}

export type Bestiary = {
  inspectedPage?: string
  version: 1
  actorId: string
  owned: boolean
  library: null | { name: string; accessible: boolean; hint: string; contact?: string; priceCp: number; canBuy: boolean }
  entries: BestiaryEntry[]
}

// Только для выбора собеседника на уже открытой карте. Условия чтения,
// доступные статьи и цену в каждом случае присылает сервер.
export function isLibrarian(location: string, npc: Pick<SceneNpcProjection, 'id' | 'name'>) {
  switch (location) {
    case 'astohan-stormberg': return npc.id === 'astohan-oren'
    case 'tides-veld-burg': return npc.name === 'Освальд Кранц'
    case 'star-nur-kesh': return npc.name === 'Саида аль-Нур'
    case 'ash-limnara': return npc.name === 'Ирия Трижды-Певшая'
    default: return false
  }
}

type Point = { x: number; y: number }

// До соседней клетки идти незачем. Из доступных маршрутов выбираем
// кратчайший к открытой линии обзора. После шага доступ снова решает сервер.
export function readingApproach(hero: Point, npc: Point, cost: (p: Point) => number | undefined, clear: (p: Point) => boolean) {
  let best: (Point & { costFeet: number }) | undefined
  const distance = (p: Point) => Math.abs(p.x - hero.x) + Math.abs(p.y - hero.y)
  for (let x = npc.x - 3; x <= npc.x + 3; x++) {
    for (let y = npc.y - 3; y <= npc.y + 3; y++) {
      const point = { x, y }
      const costFeet = cost(point)
      if (!costFeet || (best && best.costFeet < costFeet)) continue
      if (best?.costFeet === costFeet && distance(best) <= distance(point)) continue
      if (clear(point)) best = { x, y, costFeet }
    }
  }
  return best
}

export type PageFilter = 'all' | 'met' | 'sources' | 'notes'

export function visiblePages(book: Bestiary, library: boolean, search: string, filter: PageFilter = 'all') {
  const match = search.trim().toLocaleLowerCase('ru')
  const common = library && book.library?.accessible
  return book.entries.filter(entry => (common || (book.owned && (entry.encountered || entry.sources?.length)))
    && (filter === 'all' || (book.owned && (
      filter === 'met' ? entry.encountered : filter === 'sources' ? entry.sources?.length : entry.note?.trim()
    )))
    && entry.name.toLocaleLowerCase('ru').includes(match))
}

function url(reader: Reader) {
  return `/api/campaigns/${encodeURIComponent(reader.campaignId)}/bestiary`
}

export async function readBestiary(reader: Reader, signal: AbortSignal, inspect?: string): Promise<Bestiary> {
  const query = new URLSearchParams({ actorId: reader.actorId })
  if (inspect) query.set('inspect', inspect)
  const response = await fetchWithTimeout(`${url(reader)}?${query}`, { signal, cache: 'no-store' })
  if (response.status === 401 || response.status === 403) throw new BookAccessError()
  if (!response.ok) throw new Error('Не удалось получить книгу.')
  const book: Bestiary = await response.json()
  if (book.version !== 1 || book.actorId !== reader.actorId || !Array.isArray(book.entries)) {
    throw new Error('Не удалось открыть бестиарий этого героя.')
  }
  return book
}

export class BookAccessError extends Error {}

export type BookAction = { action: 'buy' } | { action: 'read'; entryId: string } | { action: 'note'; entryId: string; note: string }

// Повтор после обрыва связи отправляет тот же ключ. Черновики и ключи
// остаются только в памяти открытой книги.
export function bookWriter(reader: Reader) {
  let pending: { body: string; key: string } | undefined
  return async (action: BookAction) => {
    const body = JSON.stringify({ actorId: reader.actorId, ...action })
    if (pending?.body !== body) pending = { body, key: crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-') }
    const response = await fetchWithTimeout(url(reader), {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': pending.key }, body,
    })
    if (!response.ok || (await response.json())?.ok !== true) throw new Error('Запись не подтверждена.')
    pending = undefined
  }
}
