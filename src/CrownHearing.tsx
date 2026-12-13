import { useEffect, useRef, useState } from 'react'
import { Scale } from 'lucide-react'
import { AgentInteractionCard } from './AppViews'
import type { AgentInteraction, CrownChoice, CrownTrial, GameState, Player } from './types'
import './crown-hearing.css'

const titles: Record<CrownTrial['status'], string> = {
  held: 'Выжили и попали в плен', caught: 'Побег сорвался', offered: 'После боя с Аресом',
  escaped: 'Удалось бежать', released: 'Суд отпустил отряд', sentenced: 'Срок отбыт', served: 'Срок отбыт',
}

export function CrownHearing({ trial, players, actorId, ownedHeroIds, interaction, busy, error, onPropose, onVote, onAbstain, onCampaigns, onRetry }: {
  trial: CrownTrial
  players: Player[]
  actorId: string
  ownedHeroIds: string[]
  interaction?: AgentInteraction | null
  busy: boolean
  error?: string | null
  onPropose: (actorId: string, choice: CrownChoice, statement: string) => Promise<unknown>
  onVote: (actorId: string, option: string) => Promise<void>
  onAbstain: (actorId: string) => Promise<void>
  onCampaigns: () => void
  onRetry?: () => Promise<unknown>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const storageKey = 'skazanie:court:' + trial.encounter_id
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem(storageKey) ?? '' } catch { return '' }
  })
  const [statement, setStatement] = useState('')
  const held = trial.status === 'held' || trial.status === 'caught'
  const offered = trial.status === 'offered'
  const voting = Boolean(interaction?.crownTrial)
  const open = held || voting || dismissed !== trial.status
  const allowed = ownedHeroIds.filter(id => trial.survivors.includes(id))
  const speaker = allowed.includes(actorId) ? actorId : allowed[0]
  const voter = ownedHeroIds.includes(actorId) ? actorId : ownedHeroIds[0] ?? ''
  const name = (id?: string) => players.find(hero => hero.id === id)?.character
  const survivors = players.filter(hero => trial.survivors.includes(hero.id))
  const fallen = players.filter(hero => !trial.survivors.includes(hero.id) && hero.hp === 0)
  const roll = trial.roll
  const dismiss = () => {
    if (held || voting) return
    setDismissed(trial.status)
    try { sessionStorage.setItem(storageKey, trial.status) } catch { /* Хранилище отключено. */ }
  }
  useEffect(() => {
    const element = dialog.current
    if (!element || !open) return
    element.showModal()
    return () => element.close()
  }, [open])
  if (!open) return offered ? <button className="game-action crown-reopen" onClick={() => setDismissed('')}>К суду Штормберга</button> : null
  return <dialog ref={dialog} className="crown-hearing" aria-labelledby="crown-title"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); dismiss() }}>
    <header><Scale size={23} />Штормберг · {held || offered ? 'Караульная' : 'Галерея'}</header>
    <h1 id="crown-title">{titles[trial.status]}</h1>
    <p className="crown-survivors">В живых — {survivors.map(hero => hero.character + (hero.hp === 0 ? ' (без сознания, стабилизирован)' : ' (' + hero.hp + ' ОЗ)')).join(', ')}.
      {fallen.length > 0 && ' Погибли — ' + fallen.map(hero => hero.character).join(', ') + '.'}</p>
    {trial.statement && <blockquote>{name(trial.actor_id)} — «{trial.statement}»</blockquote>}
    {roll && <p className="crown-check">{trial.skill === 'stealth' ? 'Скрытность' : 'Убеждение'} · {roll.dice[0]} {roll.modifier >= 0 ? '+' : '−'} {Math.abs(roll.modifier)} = {roll.total} · СЛ {roll.difficulty} · {roll.success ? 'Успех' : 'Неудача'}</p>}
    {!voting && <p className="crown-story">{offered ? 'Стража требует ответа за нападение на короля. Можно продолжить историю в караульной и решить судьбу отряда вместе.' : trial.summary}</p>}
    {trial.next && <p>{trial.next}</p>}
    {onRetry && <button className="game-action" disabled={busy} onClick={() => void onRetry()}>Проверить результат предыдущего действия</button>}
    {(held || offered) && (interaction ? <>
      {voting && <p>От лица отряда выступает {name(interaction.crownTrial?.actorId)}.</p>}
      <AgentInteractionCard interaction={interaction} players={players} playerId={voter} canContinue={false}
        onVote={option => { void onVote(voter, option) }} onAbstain={() => { void onAbstain(voter) }}
        onRoll={() => {}} onContinue={() => {}} />
    </> : speaker ? <fieldset disabled={busy || Boolean(onRetry)}>
      <label htmlFor="crown-plea">Слова защиты · {name(speaker)}</label>
      <textarea id="crown-plea" value={statement} maxLength={240} onChange={event => setStatement(event.target.value)}
        placeholder="Скажите судье, что произошло, своими словами" />
      <div className="crown-replies">
        <button onClick={() => setStatement('В тот миг я не владел собой. Прошу проверить, не было ли на мне чар.')}>Попросить проверить чары</button>
        <button onClick={() => setStatement('Признаю свою вину. Дайте нам искупить её, защитив людей на равнинах.')}>Признать вину</button>
      </div>
      <button className="game-action is-primary" disabled={!statement.trim()} onClick={() => void onPropose(speaker, 'defend', statement.trim())}>Предложить защиту · Убеждение, СЛ 13</button>
      {trial.status !== 'caught' && <button className="game-action" onClick={() => void onPropose(speaker, 'escape', '')}>Предложить побег · Скрытность, СЛ 15</button>}
      <button className="game-action" onClick={() => void onPropose(speaker, 'serve', '')}>Предложить отбыть сутки без проверки</button>
      <small>Решение вступит в силу после согласия всех игроков.</small>
    </fieldset> : <p>Предложение может внести игрок, чей герой выжил. Участвовать в голосовании сможет весь отряд.</p>)}
    {error && <p role="alert">{error}</p>}
    <footer>{!held && !voting && <button className="game-action" onClick={dismiss}>{offered ? 'Отложить' : 'Вернуться в галерею'}</button>}
      {(held || voting) && <button className="game-action is-compact" onClick={onCampaigns}>К списку кампаний</button>}</footer>
  </dialog>
}

/** Общее поражение без суда. Сервер уже мог провести отдых между кадрами. */
export function DefeatNotice({ state, players }: { state: GameState; players: Player[] }) {
  const [closed, setClosed] = useState('')
  const log = state.battleLog ?? []
  let index = log.length - 1
  while (index >= 0 && ['healing', 'encounter-ended'].includes(log[index].type)) index--
  const end = log[index]
  if (end?.type !== 'combat-end' || end.reason !== 'party_incapacitated' || end.id === closed) return null
  const fate = state.mechanics?.death
  const status = (hero: Player) => {
    if (fate?.heroes[hero.id]?.status === 'dead') return 'погиб'
    if (hero.hp > 0) return 'в сознании, ' + hero.hp + ' ОЗ'
    return fate?.saving_throws[hero.id]?.stable ? 'без сознания, стабилизирован' : 'без сознания'
  }
  return <section className="command-recovery-notice" role="status" aria-label="Итог боя">
    <p>Поражение в бою. {players.map(hero => hero.character + ' — ' + status(hero)).join('. ')}.</p>
    <button className="game-action is-compact" onClick={() => setClosed(end.id)}>Понятно</button>
  </section>
}
