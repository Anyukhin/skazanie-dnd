import { useState } from 'react'
import type { CampChoice, GameState } from './types'
import type { CommandOutcome } from './useGameSession'
import './camp-fire.css'

export type CampHandler = (choice: CampChoice) => Promise<CommandOutcome>

export function CampFire({ state, actor, onCamp, disabled }: {
  state: GameState
  actor: string
  onCamp: CampHandler
  disabled: boolean
}) {
  const camp = state.mechanics?.party_camp
  return <Fire key={camp?.id ?? 'new'} {...{ state, actor, onCamp, disabled }} />
}

function Fire({ state, actor, onCamp, disabled }: Parameters<typeof CampFire>[0]) {
  const camp = state.mechanics?.party_camp
  const [speech, setSpeech] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const name = (id: string) => state.players.find(hero => hero.id === id)?.character ?? 'Спутник'
  const ready = camp?.ready.includes(actor)
  const waiting = camp?.members.filter(id => !camp.ready.includes(id)) ?? []
  const supported = camp?.bonds.some(b => b.from === actor && b.day === Math.floor(camp.minutes / 1440))
  const send = async (choice: CampChoice) => {
    setSending(true)
    setError('')
    try {
      const result = await onCamp(camp?.active ? { ...choice, camp_id: camp.id } : choice)
      if (!result.ok) setError(result.error)
      else if (choice.camp_action === 'say') setSpeech('')
    } catch {
      setError('Не удалось подтвердить действие. Проверьте соединение.')
    } finally { setSending(false) }
  }
  const action = (label: string, choice: CampChoice, blocked = false) =>
    <button className="game-action is-compact" type="button" disabled={disabled || sending || blocked}
      onClick={() => void send(choice)}>{label}</button>
  const record = camp && <>
    {camp.discovery && <p><strong>{name(camp.discovery.actor)}</strong> {camp.discovery.action === 'listen' ? 'прислушивается' : 'осматривается'}. {camp.discovery.text}</p>}
    <ol aria-label="Разговор у костра" aria-live="polite">
      {camp.lines.map((line, i) => <li key={i}><strong>{name(line.actor)}</strong> {line.support
        ? <>протягивает кружку горячего чая товарищу · {name(line.support)}</>
        : <q>{line.speech}</q>}</li>)}
    </ol>
    {camp.bonds.map(b => <small key={JSON.stringify([b.from, b.to])}>{name(b.from)} → {name(b.to)} · {['', 'Забота', 'Доверие', 'Верная опора'][b.score]}</small>)}
  </>
  if (!camp?.active && state.mechanics?.resting?.[actor]) return null
  return <section className="camp-fire" aria-label="Лагерь отряда">
    {!camp?.active ? <>
      <strong>Лагерь отряда</strong>
      <p>Поговорите у костра. Время пройдёт, когда все согласятся и кто-то начнёт отдых.</p>
      <div>{action('Собраться на час', { camp_action: 'short' })}{action('На ночлег · 8 ч', { camp_action: 'long' })}</div>
      {camp && <details><summary>Прошлый привал · {camp.rested ? 'отдохнули' : 'без отдыха'}</summary>{record}</details>}
    </> : <>
      <strong>{camp.place || state.scene.location} · {camp.kind === 'long' ? 'Ночлег на 8 часов' : 'Привал на час'}</strong>
      <p>{camp.story}</p>
      {!camp.discovery && <div>{action('Прислушаться', { camp_action: 'listen' })}{action('Осмотреться', { camp_action: 'inspect' })}</div>}
      {record}
      <div><input value={speech} disabled={disabled || sending} maxLength={320} placeholder="Реплика для всего отряда"
        aria-label="Реплика для всего отряда" onKeyDown={e => e.stopPropagation()} onChange={e => setSpeech(e.target.value)} />
        {action('Сказать', { camp_action: 'say', speech: speech.trim() }, !speech.trim())}</div>
      {!supported && camp.members.length > 1 && <details><summary>Поддержать спутника · раз в сутки</summary>
        <div>{camp.members.filter(id => id !== actor).map(id => <span key={id}>{action('Предложить чай · ' + name(id), { camp_action: 'support', companion: id })}</span>)}</div>
      </details>}
      <p role="status">{waiting.length ? 'Ждём согласия · ' + waiting.map(name).join(', ') : 'Все готовы к отдыху'}</p>
      <div>
        {action(ready ? 'Отозвать согласие' : 'Согласиться на отдых', { camp_action: ready ? 'wait' : 'ready' })}
        {!waiting.length && action('Начать общий отдых', { camp_action: 'depart' })}
        {action('Свернуть без отдыха', { camp_action: 'cancel' })}
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}
