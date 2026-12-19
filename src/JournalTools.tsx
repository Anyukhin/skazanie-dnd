import { useState } from 'react'
import { ChevronRight, Feather, Search } from 'lucide-react'
import type { BattleEvent, GameState } from './types'
import { battleEventText } from './app-shared'
import { BattleRollPlateView } from './CombatBeats'
import { battleRollPlate } from './combat-readability'
import { campaignClockLabel } from './desktop-ui.mjs'
import './adventure-journal.css'

import { journalMatches, readNotebook, type Notebook } from './journal-workspace'

export function JournalSearch({ value, change, label }: { value: string; change: (text: string) => void; label: string }) {
  return <label className="aj-search"><Search size={17} />
    <input type="search" aria-label={label} placeholder={label} value={value} onChange={event => change(event.target.value)} />
  </label>
}

// Родитель перемонтирует журнал при смене читателя, кампании или героя.
export function useNotebook(key: string) {
  const [book, setBook] = useState(() => readNotebook(key))
  const [error, setError] = useState('')
  const [draft, write] = useState('')
  function update(next: Notebook) {
    try {
      sessionStorage.setItem(key, JSON.stringify(next))
      setBook(next)
      setError('')
      return true
    } catch {
      setError('Не удалось сохранить изменение в этой вкладке. Проверьте доступ к хранилищу браузера.')
      return false
    }
  }
  return {
    ...book, draft, write, error,
    track: (id: string) => update({ ...book, pin: book.pin === id ? '' : id }),
    remove: (id: string) => update({ ...book, notes: book.notes.filter(n => n.id !== id) }),
    add: (scene: GameState['scene']) => {
      if (!draft.trim()) return false
      const note = { id: globalThis.crypto?.randomUUID?.() ?? String(Date.now()), text: draft.trim(), place: scene.location, turn: scene.turn }
      if (!update({ ...book, notes: [note, ...book.notes] })) return false
      write('')
      return true
    },
  }
}

export function JournalNotes({ book, scene, hero, query, clear, readOnly = false }: {
  book: ReturnType<typeof useNotebook>; scene: GameState['scene']; hero: string; query: string; clear: () => void; readOnly?: boolean
}) {
  const notes = book.notes.filter(note => journalMatches(query, note.place, note.text))
  return <section className="aj-notes">
    <h2>Дневник · {hero}</h2>
    <p>Записи остаются только в этой вкладке до её закрытия. Отряд их не получает.</p>
    {!readOnly && <>
      <textarea aria-label="Личная запись" placeholder="Что стоит запомнить?" rows={4} maxLength={2000}
        value={book.draft} onChange={event => book.write(event.target.value)} />
      <button className="game-action is-primary" disabled={!book.draft.trim()} onClick={() => { if (book.add(scene)) clear() }}>
        <Feather size={17} /> Записать</button>
    </>}
    {notes.map(note => <article key={note.id} className="aj-paper">
      <small>{note.place} · Ход {note.turn}</small><p>{note.text}</p>
      {!readOnly && <details><summary>Удалить запись</summary><button className="game-action is-danger is-compact" onClick={() => book.remove(note.id)}>Подтвердить удаление</button></details>}
    </article>)}
    {!notes.length && query && <p>Подходящих записей нет.</p>}
  </section>
}

const eventLabels = ['Все события', 'Рассказчик', 'Что было раньше', 'Завершённые истории', 'Боевая хроника']

export function CampaignEvents({ state, onMap, onRoom, readOnly = false }: { state: GameState; readOnly?: boolean; onMap?: () => void; onRoom: () => void }) {
  const [query, search] = useState('')
  const [kind, filter] = useState(0)
  const [place, setPlace] = useState('')
  const [opened, open] = useState<string | null>(null)
  const history = state.campaignConcept?.story_history ?? []
  const places = [...new Set(history.map(s => s.location).filter(Boolean))]
  const narration = state.messages.filter(m => m.speaker === 'narrator')
  // У четырёх источников разные часы. Сохраняем их собственный порядок, не придумывая общей даты.
  const entries: Array<{ id: string; kind: number; title: string; when: string; text: string; location: string; event?: BattleEvent }> = [
    ...narration.reverse().map(m => ({ id: 'm'+m.id, kind: 1, title: m.author, when: m.timestamp, text: m.text, location: '' })),
    ...(state.worldMemory?.summaries ?? []).slice().reverse().map(s => ({ id: 's'+s.id, kind: 2, title: s.title, when: '', text: s.summary, location: '' })),
    ...history.slice().reverse().map(s => ({ id: 'h'+s.story_id, kind: 3, title: s.story_number+'. '+s.title,
      when: campaignClockLabel(s.elapsed_minutes), text: [s.outcome === 'success' ? 'Завершена' : s.outcome === 'failure' ? 'Завершилась неудачей' : 'Оставлена', s.summary].filter(Boolean).join(' · '), location: s.location })),
    ...(state.battleLog ?? []).map(event => ({ id: 'b'+event.id, kind: 4, title: event.type === 'attack' ? 'Атака' : event.type === 'move' ? 'Перемещение' : event.type === 'turn-end' ? 'Ход' : event.type === 'npc-item' ? 'Снаряжение' : event.type.startsWith('death-save') || event.type === 'hero-stabilized' ? 'Судьба героя' : event.type.startsWith('concentration-') ? 'Концентрация' : 'Бой',
      when: event.round != null ? 'Раунд '+event.round : event.sceneTurn != null ? 'Ход '+event.sceneTurn : '',
      text: battleEventText(state, event), location: '', event })),
  ]
  const visible = entries.filter(row => (!kind || row.kind === kind) && (!place || row.location === place)
    && journalMatches(query, row.title, row.text, row.when, row.location, eventLabels[row.kind]))
  const selected = opened ?? visible[0]?.id
  return <>
    <aside className="aj-rail">
      <JournalSearch value={query} change={search} label="Найти событие" />
      {eventLabels.map((label, i) => <button key={i} aria-pressed={i === kind} onClick={() => { filter(i); setPlace(''); open(null) }}>
        {label}<span>{i ? entries.filter(e => e.kind === i).length : entries.length}</span></button>)}
      {places.length > 0 && (kind === 0 || kind === 3) && <select aria-label="Место завершения истории" value={place} onChange={e => setPlace(e.target.value)}>
        <option value="">Все места завершения историй</option>{places.map(p => <option key={p}>{p}</option>)}</select>}
      <p>Текущий ход · {state.scene.turn}</p>
      <div className="journal-shortcuts"><button className="game-action is-compact" onClick={onRoom}>{readOnly ? 'К эпилогу' : 'К сцене'}</button>
        {onMap && state.worldMap && <button className="game-action is-compact" onClick={onMap}>К карте мира</button>}</div>
    </aside>
    <section className="aj-events" aria-label="События кампании">
      {visible.length === 0 && (entries.length ? <><p>Таких событий нет.</p><button className="game-action" onClick={() => { search(''); filter(0); setPlace(''); open(null) }}>Сбросить поиск</button></> :
        <p>Пока нет событий. Реплики и броски доступны в журнале.</p>)}
      {visible.map((row, i) => {
        const expanded = row.id === selected
        const plate = expanded && row.event ? battleRollPlate(row.event) : null
        return <article key={row.id}>
          {visible[i-1]?.kind !== row.kind && <h2>{eventLabels[row.kind]}</h2>}
          <button type="button" aria-expanded={expanded} onClick={() => open(expanded ? '' : row.id)}>
            <span>{[row.when, row.location].filter(Boolean).join(' · ')}</span>
            <b>{row.kind === 1 && !expanded ? row.text.slice(0, 85) + (row.text.length > 85 ? '…' : '') : row.title}</b><ChevronRight size={19} />
          </button>
          {expanded && <div className="aj-paper"><p>{row.text}</p>{plate && <BattleRollPlateView plate={plate} />}</div>}
        </article>
      })}
    </section>
  </>
}
