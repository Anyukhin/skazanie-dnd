import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, Copy, Crown, Dices, Play, Users } from 'lucide-react'
import { CombatLabSetup, type ArenaConfig } from './CombatLabSetup'
import { labLink } from './entry-route'
import { labRequest, LabRequestError } from './combat-lab-client'

type Member = { id: string; name: string; ready: boolean; auto: boolean }
export type LabRoom = {
  code: string; version: number; hostId: string; me: string; members: Member[]
  config: ArenaConfig; seed: number; playing: boolean
}

const base = '/api/combat-lab/rooms'
const roomCode = /^[0-9A-F]{10}$/
const post = (body: object) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

function Invite({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const link = new URL(labLink(code), window.location.origin).href
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
    } catch {
      field.current?.focus()
      field.current?.select()
    }
  }
  return <div className="lab-invite">
    <input ref={field} readOnly aria-label="Ссылка на комнату" value={link} onFocus={event => event.target.select()} />
    <button onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Ссылка скопирована' : 'Копировать ссылку'}</button>
  </div>
}

export function CombatLabRoom({ initialCode, onSolo, children, guest }: {
  guest?: boolean
  initialCode: string
  onSolo?: () => void
  children: (room: LabRoom, onReturn: () => void) => ReactNode
}) {
  const [room, setRoom] = useState<LabRoom | null>(null)
  const [code, setCode] = useState(initialCode)
  const [busy, setBusy] = useState(!!initialCode)
  const [error, setError] = useState('')
  const [failure, setFailure] = useState('')
  const [auto, setAuto] = useState(false)
  const [seed, setSeed] = useState('1')
  const [revision, setRevision] = useState(0)
  const pending = useRef(false)
  const host = room?.me === room?.hostId
  const member = room?.members.find(item => item.id === room.me)
  const ready = !!room && room.members.every(item => item.ready)
  const complete = !!room?.config.party.length && !!room.config.enemies.length
  const address = room ? base + '/' + room.code : ''

  function enter(next: LabRoom | null) {
    setRoom(next)
    setFailure('')
    setSeed(String(next?.seed ?? 1))
    setAuto(next?.members.find(item => item.id === next.me)?.auto ?? false)
    window.history.replaceState(window.history.state, '', labLink(next?.code ?? ''))
  }

  useEffect(() => {
    if (!initialCode || !roomCode.test(initialCode)) { setBusy(false); return }
    const abort = new AbortController()
    void labRequest<LabRoom>(base + '/' + initialCode + '/join', { ...post({}), signal: abort.signal })
      .then(next => { if (!abort.signal.aborted) enter(next) })
      .catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
      .finally(() => { if (!abort.signal.aborted) setBusy(false) })
    return () => abort.abort()
  }, [initialCode])

  useEffect(() => {
    if (!room || busy) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await labRequest<LabRoom>(address, { signal: abort.signal })
        if (abort.signal.aborted || pending.current) return
        setFailure('')
        if (next.version > room.version || next.playing !== room.playing) {
          setRoom(next)
          if (next.seed !== room.seed) setSeed(String(next.seed))
          if (!next.members.find(item => item.id === next.me)?.ready) setAuto(false)
        }
      } catch (reason) {
        if (abort.signal.aborted) return
        if (reason instanceof LabRequestError && [401, 403, 404].includes(reason.status)) {
          enter(null)
          setError(reason.message)
          return
        }
        setFailure('Нет связи с комнатой. Пробуем подключиться снова…')
      }
      if (!abort.signal.aborted) timer = setTimeout(poll, 1400)
    }
    void poll()
    return () => { abort.abort(); clearTimeout(timer) }
  }, [room, address, busy, revision])

  async function update(action: 'create' | 'join' | 'setup' | 'ready' | 'leave' | 'play', data: object = {}) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const url = action === 'join' ? base + '/' + code + '/join' : action === 'create' ? base : address + '/' + action
      const next = await labRequest<LabRoom | null>(url, post({ version: room?.version, ...data }))
      if (action === 'play') {
        setRevision(value => value + 1)
      } else {
        enter(next)
        if (!next) setCode('')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось обновить комнату')
      setSeed(String(room?.seed ?? 1))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const alert = (error || failure) && <div role="alert" className="lab-alert">{failure || error}</div>
  if (!room) return <section className="combat-lab-page lab-sandbox lab-entrance lab-studio-page">
    <header className="lab-command">
      {onSolo && <button onClick={onSolo} disabled={busy}><ChevronLeft size={16} />Одиночный бой</button>}
      <h1><Users size={24} />Бой с друзьями</h1>
    </header>
    {alert}
    <div className="lab-gather">
      <h2>{guest ? 'Присоединитесь к отряду' : 'Соберите отряд'}</h2>
      {guest ? <p>Введите код комнаты, который вам прислали.</p> : <>
        <p>Пригласите друзей по ссылке. Вместе выберите карту, героев и противников.</p>
        <div className="lab-command">
          <button className="lab-start" disabled={busy} onClick={() => void update('create', {
            config: { mapId: 'salt-wharf', party: [], enemies: [] }, seed: 1,
          })}><Users size={18} />Создать комнату</button>
        </div>
      </>}
      <form className="lab-command" onSubmit={event => {
        event.preventDefault()
        if (roomCode.test(code)) void update('join')
      }}>
        <label>Код комнаты<input value={code} autoComplete="off" maxLength={10} disabled={busy}
          onChange={event => setCode(event.target.value.trim().toUpperCase())} /></label>
        <button disabled={busy || !roomCode.test(code)}>Войти</button>
      </form>
    </div>
  </section>

  if (room.playing) return <>{children(room, () => setRevision(value => value + 1))}</>
  const locked = busy || !!failure
  function save(config: ArenaConfig, nextSeed: number) {
    void update('setup', { config, seed: nextSeed })
  }
  return <section className="combat-lab-page combat-lab lab-sandbox lab-studio-page">
    <header className="lab-command">
      <h1><Users size={22} />Комната {room.code}</h1>
      <Invite code={room.code} />
      <button disabled={busy} onClick={() => {
        if (!host || window.confirm('Закрыть комнату для всех участников?')) void update('leave')
      }}>{host ? 'Закрыть комнату' : 'Выйти'}</button>
    </header>
    <div className="lab-command lab-staging">
      <strong role="status">Готовы {room.members.filter(item => item.ready).length} из {room.members.length}</strong>
      <ul aria-label="Участники комнаты">{room.members.map(item => <li key={item.id} data-ready={item.ready}>
        {room.hostId === item.id && <Crown size={15} aria-label="Хозяин комнаты" />}
        {item.name}{item.id === room.me && ' (вы)'}
        <small>{item.ready ? item.auto ? 'Готов · авто' : 'Готов' : 'Настраивает'}</small>
      </li>)}</ul>
      <label><Dices size={16} />Броски
        <input type="number" min={0} max={4294967295} value={seed} disabled={locked}
          onChange={event => setSeed(event.target.value)}
          onBlur={() => {
            if (!seed || !Number.isSafeInteger(Number(seed)) || Number(seed) < 0 || Number(seed) > 4294967295) setSeed(String(room.seed))
            else if (Number(seed) !== room.seed) save(room.config, Number(seed))
          }} />
      </label>
      <label title="Другие участники смогут запустить автоход за ваших героев">
        <input type="checkbox" checked={auto} disabled={locked || member?.ready}
          onChange={event => setAuto(event.target.checked)} />Разрешаю автоходы за меня
      </label>
      <button disabled={locked || !complete} aria-pressed={!!member?.ready}
        onClick={() => void update('ready', { ready: !member?.ready, auto: !member?.ready && auto })}>
        <Check size={16} />{member?.ready ? 'Снять готовность' : 'Я готов'}
      </button>
      {host && <button className="lab-start" disabled={!ready || locked || !complete} onClick={() => void update('play')}>
        <Play size={16} />Начать бой
      </button>}
    </div>
    {alert}
    <p className="combat-lab-note">После изменений каждый игрок подтверждает готовность заново.</p>
    <CombatLabSetup key={room.code} sandbox disabled={locked} shared={{
      config: room.config, onChange: config => save(config, room.seed), members: room.members, me: room.me, hostId: room.hostId,
    }} />
  </section>
}
