import { useRef } from 'react'
import type { CombatReactionWindow, GameState } from './types'
import { combatCenter } from './world-combat-measures'

export function ThrowConsent({ window, state, owners, busy, send }: {
  window: CombatReactionWindow
  state: GameState
  owners: string[]
  busy: boolean
  send: (actor: string, action: string) => Promise<unknown>
}) {
  const sending = useRef(false)
  const answer = owners.includes(window.actor_id)
  const withdraw = owners.includes(window.source_actor_id)
  if (!answer && !withdraw) return null
  const name = (id: string) => state.players.find(player => player.id === id)?.character ?? 'Союзник'
  const position = state.mechanics?.positions?.[window.actor_id]
  const start = position && (position.combat_point ?? combatCenter(position))
  const end = window.combat_point ?? (window.to && combatCenter(window.to))
  const delta = (value: number, positive: string, negative: string) =>
    Math.abs(value) < .05 ? '' : Math.abs(value).toFixed(1).replace('.', ',') + ' м ' + (value > 0 ? positive : negative)
  const where = start && end && [delta(end.x - start.x, 'на восток', 'на запад'),
    delta(end.z - start.z, 'на юг', 'на север')].filter(Boolean).join(', ')
  async function reply(action: string) {
    if (busy || sending.current) return
    sending.current = true
    try { await send(action === 'withdraw-throw' ? window.source_actor_id : window.actor_id, action) }
    finally { sending.current = false }
  }
  return <div className="reaction-backdrop hud-react-layer">
    <section className="reaction-prompt" role="alertdialog" aria-label="Согласие на бросок">
      <header><strong>{name(window.source_actor_id)} предлагает бросить героя «{name(window.actor_id)}»</strong></header>
      <p>Приземление на ноги{where ? ' · ' + where : ''}. В опасной зоне можно получить урон. Отказ ничего не расходует.</p>
      <footer>
        {answer && <>
          <button disabled={busy || !end} onClick={() => reply('accept-throw')}>Согласиться</button>
          <button disabled={busy} onClick={() => reply('decline-reaction')}>Отказаться</button>
        </>}
        {withdraw && <button disabled={busy} onClick={() => reply('withdraw-throw')}>Отозвать бросок</button>}
      </footer>
    </section>
  </div>
}
