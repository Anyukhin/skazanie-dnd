import { useEffect, useState } from 'react'
import type { Player, SceneNpcProjection, WitnessPanel } from './types'
import type { CommandOutcome } from './useGameSession'
import { witnessHistory } from './witness-history'

const witnessSpells = ['speak-with-animals', 'speak-with-dead', 'zone-of-truth']

export function WitnessDialogue({ panel, enabled, ask, cast, hero, npcs, watch }: {
  panel?: WitnessPanel
  hero: Player
  npcs?: SceneNpcProjection[]
  watch: boolean
  cast?: (actor: string, spell: string, target: { targetId: string } | { x: number, y: number }) => Promise<CommandOutcome>
  enabled: boolean
  ask: (actor: string, action: string) => void
}) {
  const [collapsed, setCollapsed] = useState(!panel?.questions.length)
  const [casting, setCasting] = useState('')
  const [target, setTarget] = useState('')
  const [error, setError] = useState('')
  const spells = cast ? hero.combatSpells?.filter(spell =>
    witnessSpells.includes(spell.id) && (watch || spell.id === 'zone-of-truth') &&
    spell.prepared !== false && (spell.mechanicsSupport === 'verified' || spell.mechanicsSupport === 'partial')) ?? [] : []
  const last = panel?.actor_id === hero.id ? panel.last : undefined
  const [history, setHistory] = useState(() => witnessHistory([], last))
  useEffect(() => { setHistory(previous => witnessHistory(previous, last)) }, [last])
  const questions = panel?.actor_id === hero.id ? panel.questions : undefined
  const center = casting === 'zone-of-truth' && target ? npcs?.find(npc => npc.id === target && npc.alive) : hero
  const spell = spells.find(s => s.id === casting)
  const invoke = async () => {
    if (!cast || !spell || !enabled) return
    if (!center) return
    const result = await cast(hero.id, spell.id, spell.id === 'zone-of-truth'
      ? { x: center.x, y: center.y } : { targetId: hero.id })
    if (!result.ok) setError(result.error)
    else { setCasting(''); setError('') }
  }
  if (!questions?.length && !last && !spells.length) return null
  if (collapsed) return <button className="witness-reopen" onClick={() => setCollapsed(false)}>{questions?.length || last ? 'Показания' : 'Магия свидетелей'}</button>
  return <section className="witness-dialogue" aria-label="Показания свидетелей">
    <header>
      <strong>{questions?.length || last ? 'Показания свидетелей' : 'Магия свидетелей'}</strong>
      <button onClick={() => setCollapsed(true)} aria-label="Свернуть показания">×</button>
    </header>
    {spells.length > 0 && <>
      <select aria-label="Заклинание для свидетеля" value={casting} onChange={event => { setCasting(event.target.value); setError('') }}>
        <option value="">Выбрать заклинание</option>
        {spells.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {spell && <>
        <small>{spell.supportNote}</small>
        {casting === 'zone-of-truth' && <select aria-label="Центр области" value={target} onChange={event => setTarget(event.target.value)}>
          {!center && <option value={target} disabled>Цель недоступна</option>}
          <option value="">Вокруг себя</option>
          {npcs?.filter(npc => npc.alive).map(npc => <option key={npc.id} value={npc.id}>Центр — {npc.name}</option>)}
        </select>}
        {casting === 'zone-of-truth' && !center && <small role="alert">Выберите доступный центр области.</small>}
        <button className="game-action witness-cast" disabled={!enabled || (casting === 'zone-of-truth' && !center)} onClick={() => void invoke()}>Сотворить · {spell.name}</button>
      </>}
      {error && <small role="alert">{error}</small>}
    </>}
    {last && <blockquote aria-live="polite">
      <small>{last.question.name}</small>
      <cite>{last.question.speaker.split(' · ')[0]}</cite>
      <p>{last.answer}</p>
    </blockquote>}
    {last && history.length > 1 && <details>
      <summary>Предыдущие показания · {history.length - 1}</summary>
      {history.slice(1).map(({ question, answer }, index) => <blockquote key={index}>
        <small>{question.name}</small>
        <cite>{question.speaker.split(' · ')[0]}</cite>
        <p>{answer}</p>
      </blockquote>)}
    </details>}
    {questions && [...new Set(questions.map(q => q.speaker))].map(speaker =>
      <fieldset key={speaker} disabled={!enabled}>
        <legend>{speaker}</legend>
        {questions.filter(q => q.speaker === speaker).map(q =>
          <button type="button" className="game-action witness-ask" key={q.id}
            onClick={() => ask(hero.id, q.id)}>{q.name}</button>)}
      </fieldset>)}
  </section>
}
