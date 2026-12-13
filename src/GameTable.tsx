import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BookOpen, Check, Clock3, Crown, Dices, Link2, LockKeyhole, MessageSquare, Send, Users, X } from 'lucide-react'
import type { Account, GameState, PartyTable } from './types'
import { playerRoleLabel } from './player-experience'
import { HeroPreview } from './character-creation/HeroPreview'
import { GuestRecovery } from './GuestRecovery'
import './game-table.css'

type Item = { name: string; description?: string; quantity?: number; equipped?: boolean }
type Action = { action: 'chat'; text: string; id: string } | { action: 'ready'; ready: boolean }
  | { action: 'start' | 'arrive' } | { action: 'inspect' | 'request' | 'grant' | 'deny' | 'revoke'; peer: number }

function useTable(code: string) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function send(action: Action) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/campaigns/' + encodeURIComponent(code) + '/table', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
      })
      const data = await response.json() as { inventory?: Item[]; error?: string }
      if (!response.ok) throw new Error(data.error || 'Не удалось обновить стол.')
      return data
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Нет связи с сервером.')
    } finally { setBusy(false) }
  }
  return { send, busy, error: error && <p className="gt-error" role="alert">{error}</p> }
}

type TableProps = { state: GameState; account: Account }
type LobbyProps = TableProps & { table: PartyTable; onCampaigns(): void; onInvite(): void; onLogout(): void; onCreate(): void }

export function TableLobby({ state, account, table, onCampaigns, onInvite, onLogout, onCreate }: LobbyProps) {
  const { send, busy, error } = useTable(state.sessionCode)
  const [draft, setDraft] = useState('')
  const log = useRef<HTMLDivElement>(null)
  const me = table.members[table.me ?? -1]
  const hero = state.players[0]
  const count = table.members.filter(member => table.started ? member.arrived : member.ready).length
  const audience = (state.campaignConcept as { world_template_id?: string })?.world_template_id === 'astohan-plains'
  const start = audience ? 'Начать пролог' : 'Начать игру'
  const title = audience ? 'Асстоханские равнины' : state.campaign
  const last = table.messages.at(-1)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [last?.id, last?.seat])
  return <section className="gt gt-lobby" aria-label="Лобби">
    <header className="gt-bar">
      <strong><Dices size={28} /> Сказание</strong>
      <button type="button" className="game-action" onClick={onCampaigns}>Кампании</button>
      {me?.owner && !table.started && table.members.length < table.capacity && <button className="game-action" onClick={onInvite}><Link2 size={17} />Пригласить</button>}
      <GuestRecovery account={account} code={state.sessionCode} />
      <button type="button" className="game-action" onClick={onLogout}>Выйти</button>
    </header>
    <main className="gt-body">
      <h1>{title}</h1>
      <p className="gt-caption">{table.started ? (audience ? 'Зал совета Штормберга' : state.scene.location) : 'Собираемся за столом'}</p>
      <div className="gt-rule" />
      <div className="gt-panel gt-wait">
        <section>
          <h2><Users size={20} />За столом <small>{count} из {table.capacity} {table.started ? 'вошли' : 'готовы'}</small></h2>
          {table.members.map((member, seat) => {
            const ready = table.started ? member.arrived : member.ready
            return <div key={seat} className="gt-person">
              <span className="gt-coin" aria-hidden="true">{Array.from(member.name)[0]?.toUpperCase()}</span>
              <span>{member.name} {seat === table.me && <small>(вы)</small>}
                {member.owner && <small className="gt-host"><Crown size={15} />Хозяин</small>}
              </span>
              <span className={'gt-status' + (ready ? ' gt-ready' : '')}>{ready ? <Check size={18} /> : <Clock3 size={18} />}
                {ready ? table.started ? 'В сцене' : 'Готово' : seat === table.me ? 'Ждём вас' : 'Ждём'}
              </span>
            </div>
          })}
          {table.capacity > table.members.length && <p className="gt-free">Свободных мест — {table.capacity - table.members.length}</p>}
        </section>
        <section className="gt-chat">
          <h2><MessageSquare size={20} />Чат лобби</h2>
          <div className="gt-log" role="log" ref={log} aria-label="Сообщения игроков">
            {!last && <p>Поздоровайтесь с теми, кто уже за столом.</p>}
            {table.messages.map(message => <p key={message.seat + ':' + message.id}>
              <b data-tone={message.seat % 3}>{message.author}</b>{message.text}
            </p>)}
          </div>
          <form onSubmit={async event => {
            event.preventDefault()
            const id = globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36)
            if (draft.trim() && await send({ action: 'chat', id, text: draft.trim() })) setDraft(value => value === draft ? '' : value)
          }}>
            <input maxLength={500} value={draft} aria-label="Сообщение для всех" placeholder="Сообщение для всех…" onChange={event => setDraft(event.target.value)} />
            <button type="submit" className="game-action is-compact" disabled={busy || !draft.trim()} aria-label="Отправить"><Send size={18} /></button>
          </form>
        </section>
        <footer>
          <p><LockKeyhole size={18} />{table.started
            ? 'Отряд появится, когда все войдут в общую сцену.'
            : 'Герои скрыты до встречи. Когда все будут готовы, хозяин начнёт ' + (audience ? 'пролог.' : 'игру.')}</p>
          <div className="gt-actions">
            {table.started
              ? <button className="game-action is-primary" disabled={busy || !me || me.arrived} onClick={() => void send({ action: 'arrive' })}>
                {me?.arrived ? 'Ждём остальных' : audience ? 'Войти в зал совета' : 'Войти в сцену'}</button>
              : <>
                {hero?.characterSetupRequired
                  ? <button className="game-action is-primary" onClick={onCreate}>{hero.characterSetupStage === 'leveling' ? 'Продолжить подготовку' : 'Создать героя'}</button>
                  : <button className="game-action is-primary" disabled={busy || !me} onClick={() => void send({ action: 'ready', ready: !me.ready })}>
                    <Check size={18} />{me?.ready ? 'Снять готовность' : 'Я готов'}</button>}
                {me?.owner && <button className="game-action" disabled={busy || count < table.capacity} onClick={() => void send({ action: 'start' })}><BookOpen size={18} />{start}</button>}
              </>}
          </div>
        </footer>
      </div>
      {error}
    </main>
  </section>
}

export function TableRequests({ code, table }: { code: string; table: PartyTable }) {
  const { send, busy, error } = useTable(code)
  const pending = table.links.find(link => link.holder === table.me && link.status === 'pending')
  if (!pending) return null
  return <aside className="gt-request gt-panel" aria-live="polite">
    <p>{table.members[pending.viewer].name} просит показать ваши вещи. Доступ можно отозвать в разделе «Отряд».</p>
    <div className="gt-actions">
      <button type="button" className="game-action is-primary" disabled={busy} onClick={() => void send({ action: 'grant', peer: pending.viewer })}>Разрешить</button>
      <button type="button" className="game-action" disabled={busy} onClick={() => void send({ action: 'deny', peer: pending.viewer })}>Отказать</button>
    </div>{error}
  </aside>
}

export function TableParty({ state, account, onInventory, children }: TableProps & { onInventory(): void; children: ReactNode }) {
  const table = state.partyTable
  const { send, busy, error } = useTable(state.sessionCode)
  const [selected, setSelected] = useState<number | null>(null)
  const [items, setItems] = useState<{ peer: number; list: Item[] }>()
  const dialog = useRef<HTMLDialogElement>(null)
  const link = table?.links.find(entry => entry.viewer === table.me && entry.holder === selected)
  const allowed = link?.status === 'granted'
  useEffect(() => {
    if (!allowed) setItems(undefined)
  }, [allowed, selected])
  useEffect(() => {
    if (selected !== null) dialog.current?.showModal()
  }, [selected])
  if (!table?.met) return children
  const member = selected === null ? null : table.members[selected]
  const viewed = state.players.find(hero => hero.id === member?.hero)
  const audience = state.scene.location_id === 'astohan-stormberg' && state.scene.turn === 1
  return <div className="gt gt-party">
    <div className="gt-body">
      <h1>{audience ? 'Отряд на аудиенции' : state.partyName || 'Отряд'}</h1>
      <div className="gt-rule" />
      <section className="gt-panel gt-group">
        <h2>{audience ? 'Зал совета Штормберга' : state.scene.location || state.scene.title}</h2>
        <p>Выберите героя, чтобы увидеть его вещи с разрешения владельца.</p>
        <div className="gt-figures">
          {table.members.map((seat, peer) => {
            const hero = state.players.find(player => player.id === seat.hero)
            if (!hero) return null
            const species = hero.abilityGeneration?.speciesOptionId ?? ''
            const mine = table.me === peer
            const access = table.links.find(entry => entry.holder === peer && entry.viewer === table.me)
            return <article className="gt-figure" key={hero.id}>
              <HeroPreview classId={hero.characterClass ?? 'fighter'} speciesId={species} raceId={species} name={hero.character}
                equipmentIds={[]} customization={hero.appearanceV1} appearance={state.actor_appearances?.[hero.id]} />
              <button onClick={() => { setItems(undefined); setSelected(peer) }} aria-haspopup="dialog">
                <strong>{hero.character}</strong>
                {[hero.species, playerRoleLabel(hero)].filter(Boolean).join(' · ')}
                <small>{seat.name}{mine ? ' (вы)' : ''}</small>
                {access && <small>{{ pending: 'Ждём ответа', granted: 'Вещи доступны', denied: 'Владелец отказал', revoked: 'Доступ отозван' }[access.status]}</small>}
              </button>
            </article>
          })}
        </div>
        <p><LockKeyhole size={16} /> Доступ только для просмотра. Передавать вещи нельзя.</p>
        {table.links.filter(l => l.holder === table.me && l.status === 'granted').map(l => <div className="gt-actions" key={l.viewer}>
          <span>{table.members[l.viewer].name} может смотреть ваши вещи</span>
          <button className="game-action" disabled={busy} onClick={() => void send({ action: 'revoke', peer: l.viewer })}>Отозвать доступ</button>
        </div>)}
        <GuestRecovery account={account} code={state.sessionCode} heroes={state.players} appearances={state.actor_appearances} />
        {selected === null && error}
      </section>
      <details className="gt-more"><summary>Листы героев, отдых и задачи</summary>{children}</details>
    </div>
    {selected !== null && viewed && <dialog ref={dialog} className="gt-panel gt-detail" aria-labelledby="gt-title"
      onClose={() => { setSelected(null); setItems(undefined) }} onKeyDown={e => e.stopPropagation()}>
      <button className="game-action is-compact gt-close" aria-label="Закрыть" onClick={() => dialog.current?.close()}><X size={18} /></button>
      <h2 id="gt-title">{viewed.character}</h2>
      <p>{member?.name} · {playerRoleLabel(viewed)}</p>
      {/* Пока открыта карточка, страница под ней недоступна для нажатий. */}
      <TableRequests code={state.sessionCode} table={table} />
      {selected === table.me ? <button className="game-action is-primary" onClick={onInventory}>Мой инвентарь</button>
        : allowed ? items?.peer === selected ? <>
          <h3>Вещи героя</h3>
          {!items.list.length && <p>Инвентарь пуст.</p>}
          <ul>{items.list.map((item, index) => <li key={index}><b>{item.name}</b> {Number(item.quantity) > 1 && '× ' + item.quantity} {item.equipped && '· Надето'}
            {item.description && <small>{item.description}</small>}</li>)}</ul>
        </> : <button className="game-action is-primary" disabled={busy} onClick={async () => {
          const result = await send({ action: 'inspect', peer: selected })
          if (result?.inventory) setItems({ peer: selected, list: result.inventory })
        }}>Посмотреть вещи</button> : <>
          <p>{link?.status === 'pending' ? 'Ждём ответа владельца.' : link?.status === 'denied' ? 'Владелец отказал в просмотре.'
            : link?.status === 'revoked' ? 'Владелец отозвал доступ.' : 'Только владелец может показать вам вещи этого героя.'}</p>
          {link?.status !== 'pending' && <button className="game-action is-primary" disabled={busy} onClick={() => void send({ action: 'request', peer: selected })}>Запросить просмотр</button>}
        </>}
      {error}
    </dialog>}
  </div>
}
