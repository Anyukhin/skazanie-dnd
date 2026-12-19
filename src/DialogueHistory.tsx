import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'

type DialogueExchange = {
  id: string
  speaker?: string
  question?: string
  answer: string
  note?: string
  check?: string
  checkDetails?: ReactNode
}

const normalize = (text: string) => text.trim().toLowerCase().replaceAll('ё', 'е')

// Поиск работает только с показанными игроку репликами. В выдаче всегда
// остаётся пара вопроса и ответа вместе с результатом проверки.
export function DialogueHistory({ exchanges, npcName, playback, waiting }: {
  exchanges: DialogueExchange[]
  npcName: string
  playback?: (id: string, text: string) => ReactNode
  waiting?: string
}) {
  const [query, setQuery] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const term = normalize(query)
  const visible = term ? exchanges.filter(entry =>
    [entry.speaker, entry.question, npcName, entry.answer, entry.check, entry.note]
      .some(value => value && normalize(value).includes(term))) : exchanges
  const latest = exchanges.at(-1)
  useLayoutEffect(() => {
    const box = log.current
    const current = box?.lastElementChild
    if (!box || !current) return
    // Длинный ответ открываем с начала, короткий — вместе с предыдущей парой.
    const reveal = () => {
      if (term) { box.scrollTop = 0; return }
      const first = current.querySelector('.npc-check-summary, .npc-answer') ?? current
      const start = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
      box.scrollTop = Math.min(start - 6, box.scrollHeight - box.clientHeight)
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(box)
    observer.observe(current)
    return () => observer.disconnect()
  }, [latest?.id, waiting, term])

  return <>
    <label className="cinematic-search">
      <Search size={18} aria-hidden="true" />
      <input type="search" ref={search} value={query} onChange={event => setQuery(event.target.value)}
        autoComplete="off" aria-label="Поиск по разговору" placeholder="Имя или слова из разговора" />
      {term && <span role="status">{visible.length} из {exchanges.length}</span>}
    </label>
    <div ref={log} className="npc-transcript" role="log" tabIndex={0} aria-label="История разговора">
      {!visible.length && term && <p>Совпадений нет. <button type="button" className="cinematic-more"
        onClick={() => { setQuery(''); search.current?.focus() }}>Очистить поиск</button></p>}
      {visible.map(entry => <article key={entry.id} className={entry === latest && !waiting ? 'npc-current-reply' : undefined}>
        {entry.speaker && <p className="npc-spoken"><b>{entry.speaker}</b> {entry.question}</p>}
        {entry.checkDetails ?? (entry.check && <p className="npc-check-summary">{entry.check}</p>)}
        <p className="npc-answer"><b>{npcName}</b> {entry.answer}</p>
        {playback?.('history-' + entry.id, entry.answer)}
        {entry.note && <small>{entry.note}</small>}
      </article>)}
      {waiting && <article><p className="npc-spoken"><b>Вы</b> {waiting}</p><small>Ждём ответа…</small></article>}
    </div>
  </>
}
