import { useEffect, useRef, useState } from 'react'
import { BookOpen, X } from 'lucide-react'
import type { Enemy, GameState } from './types'
import { conditionPresentation } from './tactical-ui'
import { damageTypeLabel } from './app-shared'
import { personalDefenses, readBestiary, type BestiaryEntry, type Reader } from './field-bestiary'
import './field-bestiary.css'

// Сюда попадают только внешне различимые состояния. Служебные метки,
// источники и нераспознанные эффекты даже не передаём в представление.
const visible = new Set([
  'blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated',
  'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned',
  'unconscious', 'burning', 'ablaze', 'dodging', 'bleeding',
])
const health = { unharmed: 'Без видимых ран', wounded: 'Ранен', bloodied: 'Тяжело ранен', critical: 'На грани гибели', defeated: 'Повержен' }

function Journal({ reader, target }: { reader: Reader; target: string }) {
  const [page, setPage] = useState<BestiaryEntry | null>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const request = new AbortController()
    readBestiary(reader, request.signal, target).then(book => {
      if (!request.signal.aborted) setPage(book.owned && book.entries.find(entry => entry.id === book.inspectedPage) || null)
    }).catch(() => { if (!request.signal.aborted) setFailed(true) })
    return () => request.abort()
  }, [reader.actorId, reader.campaignId, reader.accountId, reader.version, target])
  if (!page) return <p className="bestiary-aside">{failed ? 'Не удалось прочитать бестиарий.' : page === undefined ? 'Сверяем записи…' : 'Подходящей записи в личном бестиарии нет.'}</p>
  return <section><h4>Полевой бестиарий · {page.name}</h4>
    {!!page.sources?.length && <small>{page.sources.join(' · ')}</small>}
    {page.habits && <p>{page.habits}</p>}
    {page.encountered && <p>Побед — {page.victories}</p>}
    {page.observations.map(text => <p key={text}>{text}</p>)}
    {page.note && <p>Моя заметка — {page.note}</p>}
  </section>
}

export function EnemyInspection({ enemy, actorId, state, reader, close }: {
  enemy: Enemy; actorId: string; state: GameState; reader?: Reader; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const combat = state.mechanics?.combat
  const effects = (state.mechanics?.conditions?.[enemy.id] ?? []).filter(c => visible.has(c.id)).map(c => conditionPresentation(c.id).label)
  const facts = personalDefenses(combat, actorId, enemy.id)
  return <dialog ref={dialog} className="bestiary enemy-inspection" aria-label="Осмотр противника"
    onCancel={close} onKeyDown={e => e.stopPropagation()} onClick={e => { if (e.target === e.currentTarget) close() }}>
    <header className="bestiary-title"><BookOpen size={20}/><h2>{enemy.name}</h2>
      <button type="button" className="game-action is-compact" onClick={close} aria-label="Закрыть осмотр"><X size={18}/></button>
    </header>
    <div className="bestiary-facts">
      <section><h4>Состояние</h4><p>{[enemy.healthStatus && health[enemy.healthStatus], ...new Set(effects)].filter(Boolean).join(' · ') || 'Нет видимых признаков'}</p></section>
      <section><h4>По моим попаданиям в этом бою</h4>
        {facts.map(([name, list]) => <p key={name}>{name} — {list.map(hit => damageTypeLabel(hit.damage_type)).filter(Boolean).join(', ') || 'нет сведений'}</p>)}
        <small>Защита и слабости могли измениться.</small>
      </section>
      {reader && reader.actorId === actorId && <Journal key={JSON.stringify([reader.accountId,reader.campaignId,reader.actorId,reader.version,enemy.id])} reader={reader} target={enemy.id} />}
    </div>
  </dialog>
}
