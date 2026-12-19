import { useRef, useState } from 'react'
import { itemImageFor } from './item-images'
import type { SpellbookSpell } from './SpellDetail'
import type { Player } from './types'
import './scribe-scroll.css'

export type ScribeAction = (actorId: string, itemId: string, gold: number, hours: number) => Promise<string>

export function ScribeScroll({ hero, spells, submit }: { hero: Player; spells: readonly SpellbookSpell[]; submit: ScribeAction }) {
  const panel = useRef<HTMLDialogElement>(null)
  const [selected, select] = useState('')
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const wallet = hero.currency
  const copper = wallet ? wallet.platinum * 1000 + wallet.gold * 100 + wallet.silver * 10 + wallet.copper : 0
  const scrolls = (hero.inventory ?? []).flatMap(item => {
    const use = item.capabilities?.use
    const id = use?.spell_id
    if (item.quantity <= 0 || use?.kind !== 'spell_scroll' || !id) return []
    const spell = spells.find(card => card.id === id)
    if (!spell || spell.level < 1) return []
    const specialist = hero.level >= 2 && ((spell.school === 'Воплощение' && hero.subclass === 'Школа Воплощения')
      || (spell.school === 'Вызов' && hero.subclass === 'Школа Вызова'))
    const hours = spell.level * (specialist ? 1 : 2)
    const gold = hours * 25
    const reason = !hero.knownSpellIds || !hero.preparedSpellIds ? 'Завершите выбор заклинаний'
      : hero.knownSpellIds.includes(id) ? 'Уже в книге'
      : hero.level < spell.level * 2 - 1 ? 'Недоступный круг'
      : copper < gold * 100 ? 'Не хватает монет' : ''
    return [{ ...spell, item, hours, gold, specialist, reason }]
  })
  const chosen = scrolls.find(s => s.item.id === selected)
  if (!scrolls.length && !busy && !reply) return null
  const close = () => { panel.current?.close(); select(''); setReply('') }
  const confirm = async () => {
    if (!chosen || chosen.reason || busy) return
    setBusy(true)
    try { setReply(chosen.name + ' · ' + await submit(hero.id, chosen.item.id, chosen.gold, chosen.hours)) }
    catch (error) { setReply(error instanceof Error ? error.message : 'Не удалось переписать свиток.') }
    finally { setBusy(false); select('') }
  }
  return <>
    <button type="button" onClick={() => panel.current?.showModal()}>Свитки · {scrolls.reduce((sum, s) => sum + s.item.quantity, 0)}</button>
    <dialog className="scribe-scroll" aria-label="Свитки в сумке" ref={panel}
      onCancel={event => { event.preventDefault(); if (!busy) close() }} onKeyDown={event => event.stopPropagation()}>
      <h2>Свитки в сумке</h2>
      {reply ? <p role="status">{reply}</p> : busy ? <p role="status">Проверка Магии…</p> : <>
        {scrolls.map(({ item, name, level, hours, gold, reason }) => {
          const image = itemImageFor(item)
          return <button type="button" className="scribe-item" key={item.id} disabled={!!reason}
            aria-pressed={selected === item.id} onClick={() => select(item.id)}>
            {image && <img width="48" height="48" alt="" src={image} />}
            <span>{name} · {level} круг{item.quantity > 1 && ' × ' + item.quantity}
              <small>{reason || gold + ' зм · ' + hours + ' ч'}</small></span>
          </button>
        })}
        {chosen && !chosen.reason && <p>{chosen.specialist && hero.subclass + ' вдвое снижает расходы. '}
          Интеллект (Магия), Сл {10 + chosen.level}. Даже при провале свиток исчезнет, вы потратите {chosen.gold} зм,
          а для всего отряда пройдёт {chosen.hours} ч. При успехе заклинание останется в книге без подготовки.</p>}
      </>}
      <footer>
        <button type="button" disabled={busy} onClick={close}>{reply ? 'Вернуться к книге' : 'Отмена'}</button>
        {chosen && !chosen.reason && !reply && <button type="button" disabled={busy} onClick={confirm}>Переписать в книгу</button>}
      </footer>
    </dialog>
  </>
}
