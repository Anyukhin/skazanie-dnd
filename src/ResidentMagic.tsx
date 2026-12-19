import { useLayoutEffect, useRef, useState } from 'react'
import { memoryAge, type ResidentMagic, type ResidentCast } from './resident-magic'
import type { MemoryEdit } from './types'
import './resident-magic.css'

type Props = {
  magic: ResidentMagic
  targetId: string
  name: string
  disabled: boolean
  cast: (choice: ResidentCast) => Promise<string>
}

export function ResidentSpells(props: Props & { world?: boolean }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState('')
  if (!props.magic.spells.length) return null
  return <>
    <button type="button" className={props.world ? 'world-choice' : 'game-action is-compact'}
      disabled={props.disabled} onClick={() => { setOpen(true); setResult('') }}>
      {props.world && <span>◆</span>}Сотворить заклинание
    </button>
    {result && <p role="status">{result}</p>}
    {open && <ResidentSpellDialog {...props} close={message => { setOpen(false); setResult(message ?? '') }} />}
  </>
}

export function ResidentSpellDialog({ magic, name, targetId, disabled, cast, close }: Props & { close: (result?: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  const [spellId, setSpell] = useState(magic.spells.find(s => s.id === 'modify-memory')?.id ?? magic.spells[0]?.id)
  const [eventId, setEvent] = useState(() => magic.events.find(e => e.target_id === targetId)?.event_id ?? '')
  const [level, setLevel] = useState(0)
  const [mode, setMode] = useState<MemoryEdit['memory_mode']>('alter')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const spell = magic.spells.find(s => s.id === spellId)
  const editing = spellId === 'modify-memory'
  const events = magic.events.filter(e => e.target_id === targetId)
  const event = eventId ? events.find(e => e.event_id === eventId) : events[0]
  const levels = spell?.levels.filter(n => !editing || n >= (event?.min_slot_level ?? 5)) ?? []
  const slotLevel = levels.includes(level) ? level : levels[0]
  const needsText = editing && (mode === 'alter' || mode === 'replace')
  const reason = !spell ? 'Заклинание больше недоступно.' : spell.reason
    || (editing && !event && events.length ? 'Событие больше недоступно. Выберите другое.'
      : editing && !event ? 'Нет доступных воспоминаний. Поговорите с собеседником и попробуйте снова.'
      : !slotLevel ? 'Для этого события нужна ячейка более высокого круга.' : '')
  const blocked = busy || disabled || !!reason || (needsText && !text.trim())
  async function submit() {
    if (blocked) return
    setBusy(true)
    setError('')
    try {
      const memory = editing && event ? { memory_event_id: event.event_id, memory_mode: mode,
        ...(needsText ? { memory_text: text.replace(/\s+/gu, ' ').trim() } : {}) } : undefined
      close(await cast({ spellId, slotLevel, memory }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сотворить заклинание.')
      setBusy(false)
    }
  }
  return <dialog className="resident-magic" ref={dialog} aria-label={'Заклинание · ' + name}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!busy) close() }}>
    <form onSubmit={e => { e.preventDefault(); e.stopPropagation(); void submit() }}>
      <header><span>Магия в разговоре</span><strong>{name}</strong></header>
      <label>Заклинание<select value={spellId} disabled={busy} onChange={e => { setSpell(e.target.value); setLevel(0); setError('') }}>
        {magic.spells.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      {spell?.supportNote && <details><summary>Ограничения заклинания</summary><p>{spell.supportNote}</p></details>}
      {editing && events.length > 0 && <>
        <label>Событие<select value={event?.event_id ?? ''} disabled={busy} onChange={e => { setEvent(e.target.value); setText(''); setError('') }}>
          {!event && <option value="">Выберите событие</option>}
          {events.map(e => <option key={e.event_id} value={e.event_id}>{memoryAge(magic.minutes, e.source_minutes)} · {e.summary}</option>)}
        </select></label>
        {event && <div className="resident-memory-pair">
          <section><span>Исходное событие · {memoryAge(magic.minutes, event.source_minutes)}</span>
            <p>{event.summary}</p></section>
          <div>
            <label>Что сделать с воспоминанием<select value={mode} disabled={busy} onChange={e => { setMode(e.target.value as MemoryEdit['memory_mode']); setError('') }}>
              <option value="alter">Изменить подробности</option>
              <option value="replace">Заменить другим событием</option>
              <option value="erase">Стереть событие из памяти</option>
              <option value="recall">Помочь вспомнить всё в деталях</option>
            </select></label>
            {needsText && <label>Новое воспоминание<textarea rows={3} maxLength={500} required disabled={busy}
              value={text} onChange={e => { if (!eventId) setEvent(event.event_id); setText(e.target.value); setError('') }} placeholder="Опишите событие своими словами" /></label>}
            {!needsText && <p>{mode === 'erase' ? 'Попытаться стереть это событие из памяти.' : 'Помочь собеседнику вспомнить подробности события.'}</p>}
          </div>
        </div>}
      </>}
      {!editing && <p>Попытаться вернуть собеседнику подлинные воспоминания.</p>}
      {levels.length > 0 && <label>Круг ячейки<select disabled={busy} value={slotLevel} onChange={e => { setLevel(Number(e.target.value)); setError('') }}>
        {levels.map(n => <option key={n}>{n}</option>)}
      </select></label>}
      {(reason || error) && <p role="alert">{error || reason}</p>}
      <div className="resident-magic-buttons">
        <button className="game-action" type="button" disabled={busy} onClick={() => close()}>Отмена</button>
        <button className="game-action is-primary" type="submit" disabled={blocked}>{busy ? 'Ждём результата…' : 'Сотворить'}</button>
      </div>
    </form>
  </dialog>
}
