import { useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown } from 'lucide-react'
import { residents } from '../data/open-world-residents.json'
import { vendors } from '../data/stormberg-shops.json'
import type { GameState, Player } from './types'
import type { CommandOutcome } from './useGameSession'
import { visibleCityPlans, patrolPauseAt, worldVote, worldVoteStatus, newFieldEffects, worldAction, worldBalance, worldChannel, worldHero, fromWorld, venueNames, type WorldAction, type WorldVenue } from './open-world-party'
import { visibleGroundItems } from './ground-items'
import { projectWorldCombat, worldCombatOrigin, worldCombatPick, WorldCombatContext } from './open-world-combat'
import { residentMagic } from './resident-magic'
import { ScoutPanel, type ScoutAction, type ScoutCast } from './ScoutPanel'
import { FieldRibbonContext } from './FieldRibbon'
import { fieldPoint } from './field-casting'
import { fieldEffects, fieldSound, type FieldEffect } from './field-effects'
import { sendPartyPing, subscribePartyPings } from './party-ping'
import { frameThreatAlt } from './combat-threat-alt'
import { acceptsFieldKey, combatKey, fieldSection } from './world-shortcuts'
import type { FollowBreak } from '../tools/open-world/group-follow'
import { visibleCompanions } from './party-meeting'
import { WorldPartyRail } from './WorldPartyRail'
import { WorldChest, type TakeChest } from './WorldChest'
import './open-world-party.css'

const residentIds = new Set(residents.map(resident => resident.id))
const shopkeepers = new Map(residents.filter(r => r.merchant_id).map(r => [r.merchant_id!, r.id]))

type FieldView = 'inventory' | 'tasks' | 'characters'

type Props = {
  scoutCast?: ScoutCast
  scoutAction?: ScoutAction
  state: GameState
  player: Player
  party: Player[]
  onTakeChest: TakeChest
  onAction: (campaign: string, actor: string, action: WorldAction) => Promise<CommandOutcome>
  onDialogueRecorded: () => Promise<boolean>
  requestOverview: boolean
  onVote: (playerId: string, optionId: string, decisionId: string) => Promise<void>
  voteError?: string | null
  onClose: () => void
  onRoutes: (cityId?:string) => void
  travelBlocked:boolean
  onNavigate: (view: FieldView) => void
  onVisit: (id: string | null) => void
  venue?: WorldVenue
  justice?: React.ReactNode
  onCampaigns: () => void
  witnessPanel?: React.ReactNode
  children?: React.ReactNode
}

export function OpenWorldParty({ onRoutes, travelBlocked, onTakeChest, onNavigate, witnessPanel, scoutCast, scoutAction, state, player, party, onAction, onDialogueRecorded, onVote, voteError, requestOverview, onClose, onVisit, children, venue, justice, onCampaigns }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const source = '/tools/open-world/index.html?party=1'
  const overviewPending = useRef(requestOverview)
  const ready = useRef(false)
  const last = useRef(-1)
  const busy = useRef(false)
  const [leaving, setLeaving] = useState<'no' | 'saving' | 'timeout'>('no')
  const gold = worldBalance(player)
  const combatUI = useContext(WorldCombatContext)
  const fighting = Boolean(combatUI)
  const ribbon = useContext(FieldRibbonContext)
  const aim = ribbon?.aim
  const weapon = ribbon?.weapon
  const roaming = Boolean(ribbon)
  const [following, setFollowing] = useState<string>()
  const [catching, setCatching] = useState(false)
  const [interruption, setInterruption] = useState<FollowBreak>()
  const [obscured, setObscured] = useState(false)
  const [fieldError, setFieldError] = useState('')
  const nextView = useRef<FieldView | {cityId?:string} | null>(null)
  const [more,setMore]=useState(false)
  const [overview,setOverview]=useState(false)
  const menuButton=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(!more)return
    function dismiss(event:PointerEvent){
      if(event.target instanceof Element&&!event.target.closest('.world-more,.world-more-button'))setMore(false)
    }
    const hide=()=>setMore(false)
    document.addEventListener('pointerdown',dismiss)
    window.addEventListener('blur',hide)
    return ()=>{document.removeEventListener('pointerdown',dismiss);window.removeEventListener('blur',hide)}
  },[more])
  const inFlight = useRef(false)
  const effects = useRef(new Set(fieldEffects(state).map(e => e.eventId)))
  const audible = useRef(new Map<string, FieldEffect>())
  const [chestId, setChestId] = useState<string>()
  const opened = state.world_chests?.find(c => c.id===chestId && c.items)
  const chest = roaming && !obscured ? opened : undefined
  const decision = venue ? null : worldVote(state.agentInteraction, fighting)
  const overlay = !!decision || !!chest || !!ribbon?.restOpen || !!state.mechanics?.combat?.reaction_window || !!ribbon?.picking
  // Перемещение внутри боя не должно сдвигать его начало координат.
  const origin = useMemo(() => fighting ? worldCombatOrigin(state, party) : null,
    [fighting, state.sessionCode, state.scene.location_id, state.mechanics?.combat?.world_origin])
  const combat = useMemo(() => combatUI ? projectWorldCombat(state, player, party, combatUI.hud, origin, combatUI.map, combatUI.visualBatch, combatUI.animationsEnabled) : null,
    [state, player, party, combatUI, origin])
  const assault = Boolean(decision?.scenarioHostility)
  const vote = decision && worldVoteStatus(decision, player.id)
  const locked = Boolean(venue || fighting || decision)
  const [voting, setVoting] = useState(false)
  const votePanel = useRef<HTMLElement | null>(null)
  const restoreBattleFocus = useRef(false)
  const VotePanel = fighting ? 'dialog' : 'aside'
  const [visiting, setVisiting] = useState<string>()
  const unavailable = state.worldUnavailableResidents
  const shopClosed = !!visiting && unavailable?.includes(visiting)
  const trading = Boolean(children && !locked && !shopClosed)
  useEffect(() => {
    if (shopClosed) onVisit(null)
    if (!children || shopClosed) setVisiting(undefined)
  }, [children, shopClosed, onVisit])
  useEffect(() => {
    if (chestId && (locked || trading || !roaming || !chest)) setChestId(undefined)
  }, [chestId, locked, trading, roaming, chest])
  useEffect(() => {
    if (ready.current) send({type:'chestLid', id:chest?.id})
  }, [chest?.id])
  const closeChest = () => {
    setChestId(undefined)
    frame.current?.focus()
  }

  function depart() {
    const view = nextView.current
    nextView.current = null
    if (view && typeof view==='object') onRoutes(view.cityId)
    else if (view) onNavigate(view)
    else onClose()
  }
  function leave(view?: FieldView | {cityId?:string}) {
    setMore(false)
    if (leaving === 'saving' || inFlight.current) return
    nextView.current = view ?? null
    if (!ready.current || leaving === 'timeout') return depart()
    setLeaving('saving')
    send({ type: 'flush' })
  }
  useEffect(() => {
    if (leaving !== 'saving') return
    const timeout = window.setTimeout(() => setLeaving('timeout'), 30000)
    return () => window.clearTimeout(timeout)
  }, [leaving])

  function send(data: Record<string, unknown>) {
    frame.current?.contentWindow?.postMessage({ channel: worldChannel, ...data }, window.location.origin)
  }
  // Слой подсказок в отдельном 3D-документе должен знать фактическую высоту ленты.
  function syncRibbonSize() {
    const element = document.getElementById('hero-ribbon')
    if (!element || !ready.current) return
    const height = element.hidden ? 0 : Math.ceil(element.getBoundingClientRect().height) + 6
    send({type:'ribbonSize', height})
  }
  useLayoutEffect(() => {
    const element = document.getElementById('hero-ribbon')
    if (!element || (!roaming && !fighting)) return
    const observer = new ResizeObserver(syncRibbonSize)
    observer.observe(element)
    return () => observer.disconnect()
  }, [roaming, fighting])
  // Один путь и для первого открытия, и для повторного на той же сцене.
  // При загрузке сообщение должно прийти после координат героя.
  const showOverview = useEffectEvent(() => {
    if (!ready.current || !overviewPending.current) return
    overviewPending.current = false
    // Состояние вложенных окон может отставать на кадр после M. Проверку
    // активного меню делает сама сцена в момент получения команды.
    if (locked || trading || overlay || leaving !== 'no') return
    send({type:'fieldControl',command:'overview'})
    frame.current?.focus()
  })
  useEffect(() => {
    if (requestOverview) {
      overviewPending.current = true
      showOverview()
    }
  }, [requestOverview])
  const sync = useEffectEvent(() => {
    if (!ready.current) return
    const heroes = fighting ? [] : [player,...visibleCompanions(state,player.id,party)]
      .map(p => ({ ...worldHero(state, p), online:p.online }))
      .map(({ strength, ...figure }) => figure)
    send({ type: 'state', overlay:trading || overlay, ribbon:roaming, campaign: state.sessionCode, hero: worldHero(state, player), heroes, gold,
      patrolPauseAt:patrolPauseAt(state), residents:state.worldResidents, unavailableResidents:state.worldUnavailableResidents,
      worldResidentPauses:state.worldResidentPauses, cityPlans:visibleCityPlans(state.worldMap),
      streetEvents:state.battleLog?.filter(e=>e.worldCast || e.worldWeapon || (e.type==='spell' && e.worldHits?.length)),
      droppedItems: fighting ? [] : visibleGroundItems(state.loot_containers?.containers ?? [], [], null, () => true, () => false)
        .flatMap(item => {
          const world = state.loot_containers?.containers?.find(card => card.id === item.id)?.world
          return world && world.location_id === state.scene.location_id && Number.isFinite(world.x) && Number.isFinite(world.z)
            ? [{ ...item, world: { x: world.x, z: world.z, floor: world.floor } }] : []
        }),
      scouts: fighting ? [] : state.scouts?.filter(s => s.ownerId === player.id && s.world),
      weather:state.weather?.weather,clock:state.weather?.clock, elapsedMinutes:state.mechanics?.world_time?.elapsed_minutes??0,
      admitted:state.citadel_access?.includes(player.id)===true, jobs:state.city_jobs??[], roads:state.road_events??[], heroLevel:player.level,
      magic: locked ? undefined : residentMagic(state, player), errands:state.stormberg_errands??{}, venue: venue ?? null, locked, combat, turns: state.mechanics?.world_turns ?? null })
  })
  useEffect(() => { sync() }, [state, player, venue, combat, locked, overlay, roaming, trading])
  const syncAim = useEffectEvent(() => {
    const enabled = !locked && !trading && !overlay && !obscured
    if (ready.current) send({type:'fieldAim', aim: enabled ? aim ?? null : null,
      weapon: enabled && weapon ? {key: weapon.key, name: weapon.name, armed: weapon.armed} : null})
  })
  useEffect(() => { syncAim() }, [aim?.key, weapon?.key, locked, trading, overlay, obscured])
  useEffect(() => { setFieldError('') }, [locked, trading, overlay, obscured])
  useEffect(() => {
    const list = fieldEffects(state)
    for (const fx of newFieldEffects(effects.current,list)) {
      if (!ready.current || trading || (!roaming && !fighting)) continue
      audible.current.set(fx.eventId,fx)
      if (audible.current.size > 24) audible.current.delete(audible.current.keys().next().value!)
      send({type:'fieldEffect', effect:fx})
    }
    // Сначала запуск полёта, затем следы, уже видимые этому игроку.
    if (ready.current) send({type:'scorches', marks:state.worldScorches ?? []})
  }, [state, fighting, trading, roaming])
  useEffect(() => subscribePartyPings(state.sessionCode, ping => {
    if (ready.current && roaming && !locked && !trading && ping.space==='world') send({type:'ping',ping})
  }), [state.sessionCode, roaming, locked, trading])
  useEffect(() => {
    if (!ribbon) return
    const ref = ribbon.input
    ref.current = command => {
      if (locked || trading || leaving !== 'no' || obscured) return
      if (command === 'rest') return ribbon.onRest()
      if (command === 'inventory') return leave('inventory')
      if (command === 'group') return leave('characters')
      send({type:'fieldControl',command})
      frame.current?.focus()
    }
    return ()=>{ref.current = null}
  }, [ribbon,locked,trading,leaving,obscured])
  useEffect(() => {
    if (!ribbon || locked || overlay || trading || obscured || leaving !== 'no') return
    const handle = (event: KeyboardEvent) => {
      if (!acceptsFieldKey(event) || event.ctrlKey || event.shiftKey ||
          document.querySelector('dialog[open]:not(.open-world-party),[role="dialog"][aria-modal="true"],[role="alertdialog"]')) return
      if (event.code!=='KeyM' && event.code!=='KeyB') return
      event.preventDefault()
      setMore(false)
      ribbon.input.current?.(event.code==='KeyM'?'overview':state.mechanics?.world_turns?'stop':'start')
    }
    window.addEventListener('keydown',handle)
    return ()=>window.removeEventListener('keydown',handle)
  }, [ribbon,locked,overlay,trading,obscured,leaving,state.mechanics?.world_turns])
  useEffect(() => {
    if (!fieldError) return
    const id = window.setTimeout(()=>setFieldError(''),3600)
    return ()=>window.clearTimeout(id)
  },[fieldError])
  useEffect(() => { if (locked) { setLeaving('no');setMore(false) } }, [locked])

  const reject = useEffectEvent((seq: number, message: string) => {
    send({ type: 'error', seq, message, hero: worldHero(state, player) })
    setLeaving('no')
  })
  const receive = useEffectEvent(async (event: MessageEvent) => {
    if (!fromWorld(event, frame.current?.contentWindow ?? null, window.location.origin)) return
    const input = event.data
    if (input.type === 'combatThreatAlt') {
      const focused = ready.current && document.activeElement === frame.current && !document.hidden
        && !trading && !overlay && !obscured
      const held = frameThreatAlt(input, combat, focused)
      if (held !== undefined) combatUI?.onThreatAlt?.(held)
      return
    }
    if (input.type === 'close') return locked || leaving !== 'saving' ? undefined : depart()
    if (input.type === 'ready') {
      ready.current = true
      syncRibbonSize()
      sync()
      syncAim()
      send({type:'scorches', marks:state.worldScorches ?? []})
      showOverview()
      if (!locked && !trading) frame.current?.focus()
      return
    }
    if (ready.current && input.type === 'following') {
      setFollowing(typeof input.target==='string' && party.some(p=>p.id===input.target) ? input.target : undefined)
      setCatching(input.catching===true)
      setInterruption(input.interruption)
      return
    }
    if (!ready.current || trading) return
    if (chest && input.type!=='fieldCue') return
    if(input.type==='cityPlan'&&!locked&&!overlay&&typeof input.id==='string'&&visibleCityPlans(state.worldMap).includes(input.id)){
      leave({cityId:input.id})
      return
    }
    if (input.type === 'fieldCue') {
      const fx = audible.current.get(input.eventId)
      if (fx && fx.id === input.id) {
        audible.current.delete(fx.eventId)
        if (!document.hidden) (ribbon?.audio ?? combatUI?.combatAudio)?.schedule(fieldSound(fx))
      }
      return
    }
    if (decision && input.type !== 'combatCue' && input.type !== 'fieldOverlay') return
    if (input.type === 'fieldOverlay' && typeof input.active === 'boolean') {
      setOverview(input.active && input.overview===true)
      if (input.active) setMore(false)
      setObscured(input.active)
      ribbon?.onObscured(input.active)
      if (input.active) ribbon?.onCancel()
      return
    }
    if (input.type === 'shortcut' && !overlay && !obscured) {
      const code = input.code
      if (combatKey(code) && (combatUI || ribbon)) {
        const ctrlKey = code === 'ControlLeft' || code === 'ControlRight'
        window.dispatchEvent(new KeyboardEvent('keydown', {code, ctrlKey, shiftKey:input.shift===true, cancelable:true}))
      } else if (ribbon && !locked) {
        const view = fieldSection(code)
        if (code==='KeyG') window.dispatchEvent(new CustomEvent('skazanie:group-link'))
        else if (code==='Rest') ribbon.onRest()
        else if (code==='Ribbon') ribbon.onToggle()
        else if (view==='inventory'||view==='tasks'||view==='characters') leave(view)
      }
      return
    }
    if (ribbon && !locked && !overlay && !obscured && leaving==='no') {
      if (input.type==='groundPing') {
        const point = fieldPoint(input.point)
        if (point) void sendPartyPing(state.sessionCode,player.id,{space:'world',...point})
          .catch(()=>setFieldError('Здесь нельзя поставить отметку'))
        return
      }
      if (input.type==='fieldCancel') {
        if ((aim && input.key===aim.key) || (weapon && input.key===weapon.key)) ribbon.onCancel()
        return
      }
      if (input.type==='fieldPick') {
        const point = fieldPoint(input.point)
        if (!point || !aim || aim.key!==input.key || inFlight.current || busy.current) return
        inFlight.current = true
        try {
          if (!await ribbon.onPick(point)) {
            setFieldError('Заклинание не применено. Проверьте дальность и преграды.')
            syncAim()
          }
        } finally { inFlight.current = false }
        return
      }
    }
    if (input.type === 'combatCue' && combat && combatUI) {
      if (input.locationId !== combat.locationId || document.hidden) return
      const cue = combat.effects?.find(item => item.id === input.id)
      if (cue) combatUI.combatAudio?.schedule(cue, {
        castGesture: combat.animationsEnabled !== false && cue.motion !== 'reduced',
        actor: 'actorId' in cue ? combat.actors.find(actor => actor.id === cue.actorId)?.actor : undefined,
      })
      return
    }
    if (input.type === 'dialogueRecorded' && !locked) {
      await onDialogueRecorded()
      return
    }
    if (input.type === 'combatHover' && combat && combatUI) {
      if (input.locationId !== combat.locationId || input.version !== combat.version) return
      const pick = worldCombatPick(input, combat)
      combatUI.onHover?.(pick && 'cell' in pick ? pick.point ?? null : null, pick && 'actorId' in pick ? pick.actorId : undefined)
      return
    }
    if (input.type === 'combatInspect' && combat && combatUI && !overlay && !obscured) {
      const pick = worldCombatPick(input, combat)
      if (pick && 'actorId' in pick) combatUI.onInspect?.(pick.actorId)
      return
    }
    if (input.type === 'combatPick' && combat && combatUI) {
      const pick = worldCombatPick(input, combat)
      if (pick) combatUI.onPick(pick)
      return
    }
    if (!['residentAttack','residentPocket','residentEffect','residentCast', 'move', 'shop', 'errand','entry','water','ferry','job','road','turn','chest'].includes(input.type)) return
    if (locked) return reject(input.seq, fighting ? 'Сначала завершите бой.' : 'Сначала завершите дело со стражей.')
    const street = weapon && !overlay && !obscured && leaving==='no' && !inFlight.current
      ? { weapon, residents:residentIds } : undefined
    const action = worldAction(input, vendors, street)
    if (!action && input.type==='residentAttack') return setFieldError('Проверьте цель и выбранное оружие.')
    if (!action) return reject(input.seq, 'Проверьте маршрут или выбранное действие.')
    // Между нажатием и доставкой сообщения из окна прогулки мог смениться снимок комнаты.
    const participant = 'residentId' in action ? action.residentId : action.type === 'shop' ? shopkeepers.get(action.npcId) : undefined
    if (action.type === 'residentPocket' && !residentIds.has(action.residentId)) return reject(action.seq, 'Выберите жителя поблизости.')
    if (participant && unavailable?.includes(participant)) {
      return reject(action.seq, 'Этот житель сейчас недоступен.')
    }
    if (action.seq <= last.current) return
    if (busy.current) return reject(input.seq, 'Дождитесь подтверждения предыдущего действия.')
    last.current = action.seq
    if (action.type === 'chest' && (overlay || !roaming || obscured)) return reject(action.seq,'Сначала завершите текущее действие.')
    if (action.type === 'shop') {
      setVisiting(participant)
      onVisit(action.npcId)
      send({type:'ack',seq:action.seq})
      return
    }
    busy.current = true
    setFieldError('')
    try {
      const result = await onAction(state.sessionCode, player.id, action)
      if (result.ok) {
        if (action.type==='residentAttack') ribbon?.onCancel()
        if (action.type==='chest') {
          ribbon?.onCancel()
          setChestId(action.containerId)
        }
        if (result.pocketReply) setFieldError(result.pocketReply)
        send({ type: 'ack', seq: action.seq, reply:result.spellReply ?? result.errandReply })
      } else if (action.type==='residentAttack') {
        setFieldError(result.error)
        syncAim()
      } else reject(action.seq, result.error)
    } finally {
      busy.current = false
    }
  })
  useLayoutEffect(() => {
    const host = dialog.current!
    function listener(event: MessageEvent) { void receive(event) }
    window.addEventListener('message', listener)
    // В бою общий HUD и его окна должны получать фокус поверх поля.
    // Смена режима самого dialog сохраняет документ и WebGL-контекст iframe.
    if (fighting || roaming) host.show()
    else host.showModal()
    return () => {
      window.removeEventListener('message', listener)
      host.close()
    }
  }, [fighting,roaming])
  useLayoutEffect(() => {
    const panel = votePanel.current
    if (!panel) {
      if (restoreBattleFocus.current && fighting && !overlay) frame.current?.focus({preventScroll:true})
      restoreBattleFocus.current = false
      return
    }
    restoreBattleFocus.current = fighting
    // В бою сам мир остаётся в сетке стола. Только вопрос выносим поверх
    // управления боем, не меняя размеры кадра и положение камеры.
    if (panel instanceof HTMLDialogElement) panel.showModal()
    panel.focus({preventScroll:true})
    return () => { if (panel instanceof HTMLDialogElement) panel.close() }
  }, [decision?.id, fighting, overlay])

  useEffect(() => {
    if (!locked && !trading && ready.current && !overlay) frame.current?.focus()
  }, [trading, locked, overlay, aim?.key])

  return <dialog ref={dialog} className="open-world-party" aria-label="Открытый мир" data-venue={venue} data-locked={locked} data-combat={fighting} data-roaming={roaming} data-obscured={obscured}
    onCancel={event => { event.preventDefault(); if (locked) return; if(more){setMore(false);menuButton.current?.focus();return} if (children) onVisit(null); else frame.current?.focus() }}>
    {!fighting && (!overview || leaving!=='no' || venue) && <header inert={trading || !!decision}>
      {venue ? <>
        <button type="button" className="game-action is-compact" onClick={onCampaigns}>Кампания</button>
        <b>{venueNames[venue]}</b>
      </> : <>
        <button type="button" className="game-action is-compact world-more-button" ref={menuButton}
          aria-expanded={more} onClick={()=>leaving==='timeout'?depart():setMore(!more)} disabled={leaving==='saving'}>
          {leaving==='saving'?'Сохраняем путь…':leaving==='timeout'?'Выйти без подтверждения':'Ещё'}<ChevronDown size={16}/>
        </button>
        {more&&<div className="world-more" role="group" aria-label="Действия на прогулке" onKeyDown={event=>{
          if(event.key==='Escape'){event.preventDefault();setMore(false);menuButton.current?.focus()}
        }}>
          <button type="button" className="game-action is-compact" disabled={travelBlocked||overlay||obscured}
            title={travelBlocked||overlay||obscured?'Завершите текущее действие или проверку':'Выбрать путь для отряда'} onClick={()=>leave({})}>Предложить путь</button>
          <button type="button" className="game-action is-compact world-board-return" onClick={()=>leave()}>
            <ArrowLeft size={16}/>К игровой доске
          </button>
        </div>}
      </>}
      <strong>{player.character}</strong>
      <span>{player.hp}/{player.maxHp} ОЗ</span>
      <span>{gold.toLocaleString('ru-RU')} зм</span>
    </header>}
    {scoutAction && !trading && !decision && !venue && <ScoutPanel scouts={state.scouts} hero={player} act={scoutAction} terrain={state.scene.cells} cast={fighting ? undefined : scoutCast} disabled={leaving !== 'no'} />}
    {!trading && !decision && !venue && witnessPanel}
    {trading && <div className="city-trade">{children}</div>}
    {ribbon && !obscured && <WorldPartyRail state={state} player={player} party={party}
      following={following} catching={catching} interruption={interruption} onInterrupt={setInterruption}
      onFollow={(target,catching)=>{send({type:'follow',target,catching});frame.current?.focus()}}
      onMeeting={(id,walk)=>{
        if (aim || weapon?.armed) {
          ribbon.onCancel()
          send({type:'fieldAim',aim:null,weapon:null})
        }
        send({type:'meeting',id,walk})
        frame.current?.focus()
      }}
      disabled={locked||trading||leaving!=='no'||overlay||!!state.mechanics?.world_turns}
      onOpenParty={()=>leave('characters')}/>}
    {fieldError && <p role="status" className="world-field-error">{fieldError}</p>}
    <iframe inert={trading || !!decision || overlay && !fighting} ref={frame} title="Асстохан в 3D" src={source} />
    {chest && <WorldChest key={chest.id} chest={chest} player={player} onClose={closeChest} onTake={onTakeChest}/>}
    {decision && vote && <VotePanel ref={node=>{votePanel.current=node}} className="city-justice travel-vote" data-world-assault={assault} tabIndex={-1}
      onCancel={event=>event.preventDefault()}
      onKeyDown={event=>{
        event.stopPropagation()
        if (event.key==='Escape' || event.repeat && (event.key==='Enter'||event.key===' ')) event.preventDefault()
      }}
      aria-label={assault ? decision.title || 'Решение отряда' : 'Переход отряда'}>
      <strong>{decision.title}</strong>
      <p>{decision.description}</p>
      <p role="status">{decision.status === 'resolved' ? 'Отряд принял решение…'
        : `Согласились ${vote.accepted} из ${vote.required}`}</p>
      {vote.canVote && decision.options.map(option =>
        <button key={option.id} className="game-action" type="button" data-vote={option.id}
          aria-pressed={vote.selected === option.id} disabled={voting || vote.selected === option.id}
          onClick={async () => {
            setVoting(true)
            try { await onVote(player.id, option.id, decision.id) } finally { setVoting(false) }
          }}>{option.label}</button>)}
      {voteError && <p role="alert">{voteError}</p>}
    </VotePanel>}
    {!venue && justice && !locked && !trading && !overlay && !obscured && !decision &&
      <details className="city-justice" key={state.guard_case?.key}>
        <summary>Стража рядом · Штраф или сдача</summary>
        {justice}
      </details>}
    {venue && <aside className="city-justice" aria-label={venueNames[venue]}>{justice}</aside>}
  </dialog>
}
