import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link2, Unlink2, Users } from 'lucide-react'
import { toWorld } from '../tools/open-world/world-space'
import { followMessages, type FollowBreak } from '../tools/open-world/group-follow'
import { visibleCompanions } from './party-meeting'
import { WorldMeeting } from './WorldMeeting'
import { GameHeroPortrait } from './GameHeroPortrait'
import { heroResourceLabel, heroStatusFor, heroStatusSummary } from './dungeon-map-parts'
import type { GameState, Player } from './types'
import './world-party-rail.css'

type Props = {
  state: GameState
  player: Player
  party: Player[]
  following?: string
  catching: boolean
  interruption?: FollowBreak
  onInterrupt: (failure?: FollowBreak) => void
  onFollow: (target?: string, catching?: boolean) => void
  onMeeting: (id: string, walk: boolean) => void
  onOpenParty: () => void
  disabled: boolean
}

export function WorldPartyRail({ state, player, party, following, catching, interruption, onInterrupt, onMeeting, onFollow, onOpenParty, disabled }: Props) {
  const [choosing, setChoosing] = useState(false)
  const [notice, setNotice] = useState('')
  const dragging = useRef(false)
  const positions = state.mechanics?.positions
  const here = positions?.[player.id]?.world
  const others = visibleCompanions(state,player.id,party)
  // Та же метрика, что у контроллера ходьбы. Вне города масштаб атласа меняется.
  function distance(p: Player) {
    const at = positions?.[p.id]?.world
    if (!here || !at) return Infinity
    const [x, z] = toWorld(here.x, here.z)
    const [u, v] = toWorld(at.x, at.z)
    return Math.hypot(u - x, v - z)
  }
  function reason(p: Player) {
    if (p.online === false || player.online === false) return 'Игрок не в сети'
    return distance(p) <= 8 ? '' : 'Подойдите ближе к спутнику (до 8 м)'
  }
  function follow(p?: Player) {
    if (disabled) return
    const problem = p && reason(p)
    if (p && problem && p.online !== false && player.online !== false) {
      setChoosing(false)
      setNotice('')
      onInterrupt({id:p.id, reason:'far'})
      return
    }
    setNotice(problem || '')
    if (problem) return
    setChoosing(false)
    onFollow(p?.id)
  }
  function toggle() {
    if (disabled) return
    setNotice('')
    if (following) return follow()
    if (choosing) return setChoosing(false)
    const near = others.filter(p => !reason(p))
    if (near.length === 1) return follow(near[0])
    if (near.length > 1) return setChoosing(true)
    const candidate = others.find(p => p.online !== false) ?? others[0]
    if (candidate) follow(candidate)
    else setNotice('Рядом нет спутников')
  }
  const link = useEffectEvent(toggle)
  useEffect(() => {
    const handle = () => link()
    window.addEventListener('skazanie:group-link', handle)
    return () => window.removeEventListener('skazanie:group-link', handle)
  }, [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3000)
    return () => window.clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    setChoosing(false)
    setNotice('')
  }, [disabled, player.id, following, state.scene.location_id, here?.floor])

  const status = heroStatusSummary(heroStatusFor(state, player.id))
  const resources = Object.entries(state.mechanics?.resources?.[player.id] ?? {})
    .filter(([, r]) => r.max > 0 && Number.isFinite(r.current))
    .map(([key, r]) => `${heroResourceLabel(key)} ${r.current}/${r.max}`)
  const peer = others.find(p=>p.id===interruption?.id)
  const sameFloor = peer && peer.online !== false && player.online !== false
  const gap = peer ? distance(peer) : Infinity
  function followDetail(failure: FollowBreak) {
    const at = positions?.[failure.id]?.world
    if (!peer) return at && here && at.location_id === here.location_id && (at.floor??0)!==(here.floor??0)
      ? followMessages.floor : followMessages.hidden
    if (!sameFloor) return followMessages.offline
    if (failure.reason==='path' || failure.reason==='blocked') return followMessages[failure.reason]
    if (gap<=8) return failure.reason==='arrived' ? followMessages.arrived : 'Можно идти вместе. Следование выключено.'
    return gap>12 && failure.reason==='distance' ? followMessages.distance : followMessages.far
  }
  const action = following ? catching ? 'Остановиться' : 'Разъединить группу' : choosing ? 'Отменить выбор' : 'Идти за спутником'
  return <aside className="world-party-rail" aria-label="Спутники рядом" onKeyDown={e => {
    if (e.code === 'KeyG' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      if (!e.repeat) toggle()
    }
    if ((choosing || interruption) && e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onInterrupt()
      setChoosing(false)
    }
  }}>
    {[player, ...others].map(p => {
      const own = p.id === player.id
      const linked = following === p.id
      const known = Number.isFinite(p.hp) && Number.isFinite(p.maxHp) && p.maxHp > 0
      const hp = known ? `${p.hp}/${p.maxHp}` : ''
      const hint = own ? 'Ваш герой' : linked ? catching ? 'Догоняем' : 'Идём следом' : reason(p) || 'Идти следом'
      return <button type="button" className="world-party-member" key={p.id} disabled={disabled}
        data-own={own} data-linked={linked} data-choice={choosing && !own && !reason(p)}
        aria-label={`${p.character}. ${hint}${known ? '. ОЗ ' + hp : ''}`}
        draggable={own && !disabled}
        onDragStart={e => {
          if (!own || disabled) return e.preventDefault()
          dragging.current = true
          e.dataTransfer.setData('application/x-skazanie-party', 'self')
          e.dataTransfer.effectAllowed = 'link'
        }}
        onDragEnd={() => { dragging.current = false }}
        onDragOver={e => {
          if (!own && dragging.current) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'link'
          }
        }}
        onDrop={e => {
          if (own || !dragging.current) return
          e.preventDefault()
          dragging.current = false
          follow(p)
        }}
        onClick={() => own ? onOpenParty() : follow(linked ? undefined : p)}>
        <GameHeroPortrait className="world-party-face" player={p} />
        {known && <span className="world-party-hp">
          <i style={{ width: Math.min(100, Math.max(0, p.hp / p.maxHp * 100)) + '%' }} />
          <b>{hp}</b>
        </span>}
        {linked && <Link2 className="world-party-chain" size={18} aria-hidden />}
        <span className="world-party-tip"><span className="world-party-details"><strong>{p.character}</strong>{hint}
          {own && status && <span>{status}</span>}
          {own && resources.length > 0 && <span>{resources.join(' · ')}</span>}
        </span></span>
      </button>
    })}
    <button type="button" disabled={disabled} aria-pressed={!!following} aria-label={action}
      aria-keyshortcuts="G" title={action} onClick={toggle}>
      {following ? <Unlink2 size={16} /> : <Link2 size={16} />} G
    </button>
    <button type="button" disabled={disabled} aria-label="Открыть отряд" title="Открыть отряд" onClick={onOpenParty}>
      <Users size={14} /> TAB
    </button>
    {!disabled && <>
      <WorldMeeting key={[state.sessionCode,player.id,state.scene.location_id].join('/')} campaign={state.sessionCode}
        player={player} party={party} location={state.scene.location_id} onMeeting={onMeeting}
        blocked={!!interruption} dismissBreak={()=>onInterrupt()} />
      {interruption && <section className="world-follow-break party-letter" aria-label="Следование">
        <button type="button" className="letter-close" aria-label="Закрыть подсказку" onClick={()=>onInterrupt()}>×</button>
        <strong>{peer ? peer.character : 'Следование прервано'}</strong>
        <span role="status">{followDetail(interruption)}</span>
        {sameFloor && <>
          <span>{gap.toLocaleString('ru-RU',{maximumFractionDigits:1})} м · для начала нужно 8 м или меньше</span>
          <meter min="0" max="12" value={Math.min(gap,12)} optimum={2} high={8} aria-label="Расстояние до спутника"/>
          <button type="button" onClick={()=>gap>8 ? onFollow(peer.id,true) : follow(peer)}>
            {gap>8 ? 'Догнать' : 'Идти следом'}
          </button>
        </>}
      </section>}
    </>}
    <span role="status">{notice || (choosing ? 'Выберите портрет спутника' : '')}</span>
  </aside>
}
