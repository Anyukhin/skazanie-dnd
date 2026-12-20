import { useEffect, useState } from 'react'
import { Coins, LockKeyhole } from 'lucide-react'
import type { Currency, GameState, PartyTable, Player } from './types'
import './party-purse.css'

type Purse = Pick<Currency, 'gold' | 'silver' | 'copper'> & Partial<Pick<Currency, 'platinum'>>
type Permission = NonNullable<PartyTable['purses']>[number]
type Action = 'requestPurse' | 'grantPurse' | 'closePurse' | 'inspectPurse'

function Balance({ money }: { money: Purse }) {
  return <span className="party-purse-coins"><Coins size={16} aria-hidden />
    <span>{money.gold} зм</span><span>{money.silver} см</span><span>{money.copper} мм</span>
    {money.platinum !== undefined && money.platinum > 0 && <span>{money.platinum} пм</span>}
  </span>
}

function SharedPurse({ code, from, to, peer, outgoing, incoming }: {
  code: string; from: string; to: string; peer: number; outgoing?: Permission; incoming?: Permission
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [money, setMoney] = useState<Purse>()
  const [retry, setRetry] = useState(false)
  useEffect(() => {
    if (!money) return
    const hide = () => setMoney(undefined)
    const timeout = window.setTimeout(hide, 15000)
    window.addEventListener('offline', hide)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearTimeout(timeout)
      window.removeEventListener('offline', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [money])

  async function send(action: Action) {
    if (busy) return
    setBusy(true)
    setError('')
    const link = action === 'requestPurse' || action === 'inspectPurse' ? outgoing : incoming
    try {
      const response = await fetch('/api/campaigns/' + encodeURIComponent(code) + '/table', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ action, peer, from, to, revision: link?.revision ?? 0 }),
        signal: AbortSignal.timeout(8000),
      })
      if (response.status === 403 && action === 'inspectPurse') {
        setRetry(true)
        setError('Нужно новое согласие.')
        return
      }
      if (!response.ok) throw new Error()
      if (action === 'inspectPurse' && !document.hidden && navigator.onLine) {
        const { purse } = await response.json() as { purse: Purse }
        setMoney(purse)
      }
    } catch {
      setError('Не удалось обновить кошелёк.')
    } finally { setBusy(false) }
  }
  const button = (action: Action, label: string) =>
    <button type="button" disabled={busy} onClick={() => void send(action)}>{label}</button>
  return <>
    {money ? <Balance money={money} /> : outgoing?.status === 'granted' && !retry
      ? button('inspectPurse', 'Посмотреть монеты')
      : <span><LockKeyhole size={14} aria-hidden />{outgoing?.status === 'pending'
        ? <>Ждём ответа {button('requestPurse', 'Повторить')}</>
        : button('requestPurse', 'Запросить показ монет')}</span>}
    {incoming?.status === 'pending' && <span>{button('grantPurse', 'Показать мои монеты')}{button('closePurse', 'Отказать')}</span>}
    {incoming?.status === 'granted' && button('closePurse', 'Скрыть мои монеты')}
    {error && <span role="alert">{error}</span>}
  </>
}

export function PartyPurse({ player, state, owned }: { player: Player; state: GameState; owned: boolean }) {
  const table = state.partyTable
  const me = table?.me
  const from = table?.members[me ?? -1]?.hero
  const peer = table?.members.findIndex(m => m.hero === player.id) ?? -1
  const links = table?.purses
  const outgoing = links?.find(l => l.viewer === me && l.holder === peer)
  const incoming = links?.find(l => l.viewer === peer && l.holder === me)
  const mine = owned && (!table || !table.met || from === player.id)
  return <div className="party-purse">
    {mine && player.currency ? <Balance money={player.currency} />
      : table?.met && from && peer >= 0 && peer !== me && state.partyMemberIds?.includes(player.id)
        ? <SharedPurse key={JSON.stringify([state.sessionCode, from, player.id, me, peer, outgoing?.revision, incoming?.revision, state.state_version])}
          code={state.sessionCode} from={from} to={player.id} peer={peer} outgoing={outgoing} incoming={incoming} />
        : <span><LockKeyhole size={14} aria-hidden />Кошелёк закрыт</span>}
  </div>
}
