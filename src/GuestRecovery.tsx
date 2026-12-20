import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Copy, LockKeyhole, X } from 'lucide-react'
import { HeroPreview } from './character-creation/HeroPreview'
import './character-creation/art.css'
import { ancestryOf, validAppearance } from './character-creation/appearance'
import { isLocalHost, publicOriginFrom, recoveryLink } from './invite-link'
import type { Account, GameState, Player } from './types'

type Seat = {
  userId: string
  name: string
  heroId: string
  number: number
  status: 'draft' | 'issued' | 'cancelled' | 'used' | 'expired'
  invitationId: string | null
  expiresAt: number | null
}
type Roster = { seats: Seat[]; playable: boolean }
type Props = { code: string; heroes?: Player[]; appearances?: GameState['actor_appearances'] }

export function GuestRecovery({ code, account, heroes, appearances }: Props & { account: Account }) {
  const [open, setOpen] = useState(false)
  if (account.guest || !account.campaignMemberships?.some(m => m.campaignId === code && m.role === 'owner')) return null
  return <>
    <button className="game-action is-compact" type="button" onClick={() => setOpen(true)}><LockKeyhole size={16} />Вернуть гостя</button>
    {open && createPortal(<RecoveryDialog key={code} code={code} heroes={heroes} appearances={appearances} onClose={() => setOpen(false)} />, document.body)}
  </>
}

async function request<T>(path: string, data?: object): Promise<T> {
  const response = await fetch(path, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : { cache: 'no-store' })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error)
  return body
}

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : 'Связь прервалась. Откройте список заново.'
}

function RecoveryDialog({ code, heroes, appearances, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [roster, setRoster] = useState<Roster | null>(null)
  const [guestId, setGuestId] = useState('')
  const [heroId, setHeroId] = useState('')
  const [secret, setSecret] = useState<{ id: string; token: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const path = `/api/campaigns/${encodeURIComponent(code)}/guest-recovery`
  const guest = roster?.seats.find(s => s.userId === guestId)
  const selected = roster?.seats.find(s => s.heroId === heroId)
  const match = guest && selected?.heroId === guest.heroId
  const hero = heroes?.find(h => h.id === selected?.heroId && (!h.characterSetupRequired || h.characterSetupStage === 'leveling'))
  const issued = guest?.status === 'issued'

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    if (busy) return
    let mounted = true
    let timer: number
    const refresh = async () => {
      try {
        const updated = await request<Roster>(path)
        if (!mounted) return
        setRoster(updated)
        setGuestId(current => current || updated.seats[0]?.userId || '')
        setHeroId(current => current || updated.seats[0]?.heroId || '')
        setSecret(current => current && updated.seats.some(s => s.invitationId === current.id && s.status === 'issued') ? current : null)
        if (updated.seats.some(s => s.status === 'issued')) timer = window.setTimeout(refresh, 5000)
      } catch (reason) {
        if (mounted) { setRoster(null); setSecret(null); setError(message(reason)) }
      }
    }
    void refresh()
    return () => { mounted = false; clearTimeout(timer) }
  }, [path, busy])

  const change = async (action: 'issue' | 'cancel') => {
    if (!guest || !match || busy) return
    setBusy(true)
    setError('')
    try {
      const { token, ...row } = await request<Seat & { token?: string }>(path, {
        action, userId: guest.userId, heroId: guest.heroId, invitationId: guest.invitationId,
      })
      setSecret(token && row.invitationId ? { id: row.invitationId, token } : null)
      setRoster(current => current && { ...current, seats: current.seats.map(s => s.userId === row.userId ? row : s) })
    } catch (reason) {
      setError(message(reason))
    } finally { setBusy(false) }
  }

  return <dialog ref={dialog} className="guest-return-dialog" aria-labelledby="guest-return-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    onKeyDown={event => event.stopPropagation()}>
    <section className="guest-return-panel">
      <aside>
        {hero ? <HeroPreview key={hero.id} name={hero.character} classId={hero.characterClass ?? ''}
          speciesId={hero.abilityGeneration?.speciesOptionId || ancestryOf(hero.species)} raceId={ancestryOf(hero.species)}
          equipmentIds={[]} appearance={appearances?.[hero.id]} customization={validAppearance(hero.appearanceV1) ? hero.appearanceV1 : undefined} /> : <LockKeyhole size={62} aria-hidden="true" />}
        <strong>{hero?.character || (selected ? `Место №${selected.number}` : 'Возвращение за стол')}</strong>
        <span>{hero ? [hero.species, hero.role].filter(Boolean).join(' · ') : code}</span>
      </aside>
      <article>
        <button type="button" className="guest-return-close" aria-label="Закрыть возврат гостя" disabled={busy} onClick={onClose}><X size={20} /></button>
        <h2 id="guest-return-title"><LockKeyhole size={20} /> Место за столом</h2>
        {!roster && !error && <p role="status">Проверяем места…</p>}
        {roster && !guest && <p>{guestId ? 'Место изменилось. Откройте список заново.' : 'Нет гостей, которым можно вернуть место. Для возврата у гостя должно быть одно место в одной кампании.'}</p>}
        {roster && guest && <>
          <p>Друг потерял гостевую сессию? Уточните у него лично, кто возвращается. Одного ника недостаточно.</p>
          <div className="guest-return-fields">
            <label>Игрок<select disabled={busy} value={guest.userId} onChange={event => {
              setGuestId(event.target.value)
              setError('')
            }}>{roster.seats.map(s => <option key={s.userId} value={s.userId}>{s.name}</option>)}</select></label>
            <label>{heroes ? 'Герой' : 'Место'}<select disabled={busy} value={selected?.heroId ?? ''} onChange={event => {
              setHeroId(event.target.value)
              setError('')
            }}>{!selected && <option value="" disabled>Выберите место</option>}{roster.seats.map(s => <option key={s.heroId} value={s.heroId}>
              {heroes?.find(h => h.id === s.heroId && !h.characterSetupRequired)?.character || `Место №${s.number}`}
            </option>)}</select></label>
          </div>
          <p role="status" className={match ? 'guest-return-ok' : 'guest-return-warning'}>
            {!match ? 'Это место другого игрока. Сверьте выбор.' :
              issued ? `Приглашение для ${guest.name} действует один раз до ${new Date(guest.expiresAt!).toLocaleTimeString('ru', { timeStyle: 'short' })}.` :
              guest.status === 'used' ? 'Приглашение использовано. Игрок снова за столом.' :
              guest.status === 'cancelled' ? 'Приглашение отменено.' :
              guest.status === 'expired' ? 'Срок приглашения истёк.' :
              `Место подтверждено · ${guest.name} и ${hero?.character || 'место №' + guest.number}`}
          </p>
          {!roster.playable && <p>Вернуть гостя можно только в действующую кампанию.</p>}
          {match && issued && roster.playable && secret && secret.id === guest.invitationId &&
            <PersonalLink key={secret.id} code={code} token={secret.token} />}
          <div className="guest-return-actions">
            {roster.playable && (!issued || secret?.id !== guest.invitationId) &&
              <button type="button" className="game-action is-primary" disabled={busy || !match} onClick={() => change('issue')}>
                {issued ? 'Заменить приглашение' : guest.status === 'draft' ? 'Создать одноразовое приглашение' : 'Создать другое'}
              </button>}
            {issued && <button type="button" className="game-action" disabled={busy || !match} onClick={() => change('cancel')}>Отменить приглашение</button>}
          </div>
          {roster.playable && <small>{issued ? 'Отправьте ссылку лично гостю. При замене прежняя ссылка перестанет действовать.' : 'Ссылка действует 15 минут. После входа гостя прежняя сессия завершится.'}</small>}
        </>}
        {error && <p role="alert">{error}</p>}
      </article>
    </section>
  </dialog>
}

function PersonalLink({ code, token }: { code: string; token: string }) {
  const [address, setAddress] = useState('')
  const [feedback, setFeedback] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const local = isLocalHost(location.hostname)
  const origin = address.trim() ? publicOriginFrom(address) : location.origin
  const link = origin ? recoveryLink(origin, code, token) : ''
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setFeedback('Скопировано')
    } catch {
      input.current?.select()
      setFeedback('Скопируйте выделенную ссылку вручную.')
    }
  }
  return <div className="guest-return-link">
    {local && <label>Для друга в другой сети укажите внешний адрес игры
      <input placeholder={location.origin} value={address} onChange={event => { setAddress(event.target.value); setFeedback('') }} />
    </label>}
    {link ? <div className="guest-return-actions">
      <input aria-label="Ссылка на возврат гостя" ref={input} value={link} readOnly autoComplete="off" spellCheck={false} onFocus={event => event.currentTarget.select()} />
      <button className="game-action is-primary" type="button" onClick={copy}><Copy size={16} />Копировать</button>
    </div> : <p role="alert">Проверьте внешний адрес игры.</p>}
    {feedback && <span role="status">{feedback}</span>}
  </div>
}
