import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Bot, ChevronLeft, ChevronRight, Dices, Hand, Pause, Play, RotateCcw, SkipForward, Swords, Users } from 'lucide-react'
import { CombatLabSetup, type ArenaConfig } from './CombatLabSetup'
import { hudMeasurements } from './world-combat-measures'
import { labControls, labFrameUpdate } from './combat-lab-sync'
import { CombatLabRoom, type LabRoom } from './CombatLabRoom'
import { CombatLabBoard } from './CombatLabBoard'
import { LabRequestError, labRequest } from './combat-lab-client'
import { combatLabActionText, labEventSource, labEventText } from './combat-lab-timeline'
import { GameHeroPortrait } from './GameHeroPortrait'
import { hasHeroPortrait } from './app-shared'
import { validAppearance } from './character-creation/appearance'
import { ThrowConsent } from './ThrowConsent'
import { DungeonMap } from './DungeonMap'
import { spellTargetFields, type GameState, type ActorFootprint } from './types'
import type { LabFrame } from './CombatLabView'
import type { CombatAudio } from './combat-audio'
import type { CommandOutcome } from './useGameSession'
import { reactionSlotChoices } from './tactical-ui'
import './combat-sandbox.css'
import { LabReview } from './LabReview'

type Battle = {
  id: string
  version: number
  canAct?: boolean
  canAuto?: boolean
  heroIds?: string[]
  actorId: string | null
  frames: LabFrame[]
  frame: LabFrame
  view: GameState | null
  finished: boolean
  reason: string | null
}
type Order = { command_type: string; actor_id: string; [key: string]: unknown }
type Mode = 'manual' | 'auto'

function controls(mode: Mode, choose: (value: Mode) => void) {
  return <div className="lab-style" role="group" aria-label="Управление отрядом">
    <button aria-pressed={mode === 'manual'} onClick={() => choose('manual')}><Hand size={17} />Вручную</button>
    <button aria-pressed={mode === 'auto'} onClick={() => choose('auto')}><Bot size={18} />Автобой</button>
  </div>
}

const journalKey = 'skazanie.combatLab.showJournal'
const { describe } = hudMeasurements(true)

function journalText(frame: LabFrame) {
  const events = frame.events.filter(event => event.text && event.text !== 'CombatRoundTimeMarked')
  const labels = [...frame.actors].sort((a, b) => b.id.length - a.id.length)
  const text = events.map(event => {
    const message = labEventText(labEventSource(frame, event.id), event.text)
    return labels.reduce((text, actor) => text.replaceAll(actor.id, actor.name), message)
  }).join(' · ')
    || combatLabActionText(frame.gameEvents)
  return describe(text)
}

function Journal({ frames, cursor, seek }: { frames: LabFrame[]; cursor: number; seek: (index: number) => void }) {
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }) }, [cursor, frames])
  const first = Math.max(0, cursor - 99)
  return <aside className="lab-journal">
    <h2>Журнал боя</h2>
    <div ref={log} tabIndex={0}>
      {frames.slice(first, cursor + 1).map((frame, i) => {
        const description = journalText(frame)
        const actor = frame.actors.find(a => a.id === frame.activeActorId)
        return <button key={frame.index} onClick={() => seek(first + i)}>
          <small>Раунд {frame.round || 1} · Запись {frame.index + 1}</small>
          {description || actor?.name || 'Начало боя'}
        </button>
      })}
    </div>
  </aside>
}

const unavailable = async (): Promise<CommandOutcome> => ({ ok: false, error: 'Доступно только в кампании' })
const noop = () => {}

function Battlefield({ battle, busy, manual, step, audio, error, animate }: {
  battle: Battle; busy: boolean; manual: boolean; step: (command?: Order) => Promise<CommandOutcome>
  audio?: CombatAudio; error: string; animate: boolean
}) {
  const { actorId } = battle
  const view = useMemo(() => {
    if (!battle.view) return null
    const { players, scene } = battle.view
    return {
      ...battle.view,
      players: players.map(hero => hero.character === hero.id
        ? { ...hero, character: battle.frame.actors.find(actor => actor.id === hero.id)?.name ?? hero.character }
        : hero),
      scene: scene.location?.startsWith('combat-lab') ? { ...scene, location: 'Боевая арена' } : scene,
    }
  }, [battle])
  const batch = useMemo(() => ({
    id: battle.id + ':' + battle.version,
    events: battle.frames.flatMap(frame => frame.gameEvents ?? []), npcTurns: [],
  }), [battle])
  if (!view || !actorId) return null
  const reaction = view.mechanics?.combat?.reaction_window
  const hero = view.players.find(actor => actor.id === actorId)
  const viewer = battle.canAct === false ? view.players.find(actor => battle.heroIds?.includes(actor.id)) : undefined
  const portrait = viewer ?? hero
  return <div className="game-area combat-active lab-field">
    <DungeonMap statusContent={null} combatLab state={view} players={view.players} turnActorId={actorId} typingActorId={viewer?.id ?? actorId}
      foreignTurn={viewer && { turnName: hero?.character ?? 'Союзник', heroName: viewer.character }}
      canAct={manual && !busy && !reaction} tacticalBusy={busy} tacticalError={error || null} autoAttackRoll
      scenicBackdrop boardLighting combatAnimations={animate} combatAudio={audio} visualBatch={batch}
      canConverse={false} dialogueBusy={false} narrating={false} merchantOpen={false} leaveLocationDisabled
      playerHud={portrait && <div className="lab-hero">
        <strong>{portrait.character}</strong>
        <span className="lab-medallion">
          {hasHeroPortrait(portrait) || validAppearance(portrait.appearanceV1) || !portrait.characterClass
            ? <GameHeroPortrait player={portrait} className="hud-portrait" />
            : <img src={'/assets/ui/class-icons/' + portrait.characterClass + '.webp'} alt="" />}
          <span className="lab-vital">{portrait.hp} / {portrait.maxHp} ОЗ</span>
        </span>
        <meter min={0} max={Math.max(1, portrait.maxHp)} value={portrait.hp} aria-label="Здоровье" />
        {portrait.level && <small>Уровень {portrait.level}</small>}
      </div>}
      onMove={(actor_id, x, y, _walk, combat_point, jump) => step({ command_type: 'MoveActor', actor_id, combat_point, jump, to: { x, y } })}
      onAttack={(actor_id, target_id, item_id, choice) => step({
        command_type: 'MakeAttack', actor_id, target_id, item_id,
        power_attack: choice?.powerAttack, great_weapon_bonus: choice?.greatWeaponBonus,
        attack_mode: choice?.attackMode, attack_ability: choice?.attackAbility,
        zephyr_strike: choice?.zephyrStrike, sneak_attack: choice?.sneakAttack, knock_out: choice?.knockOut,
      })}
      onAreaAttack={(actor_id, item_id, x, y, _note, combat_point) => step({ command_type: 'MakeAreaAttack', actor_id, item_id, combat_point, to: { x, y } })}
      onChangeWeapon={(actor_id, item_id) => step({ command_type: 'ChangeWeapon', actor_id, item_id })}
      onUseItem={(actor_id, item_id, options) => step({
        command_type: 'UseItem', actor_id, item_id, target_id: options.targetId,
        charges_to_spend: options.chargesToSpend, to: options.to, use_mode: options.useMode, weapon_id: options.weaponId,
      })}
      onActivateItem={(actor_id, item_id, activated) => step({ command_type: 'ActivateItem', actor_id, item_id, activated })}
      onCastSpell={(actor_id, spell_id, target) => step({
        command_type: 'CastSpell', actor_id, spell_id,
        ...('targetId' in target ? { target_id: target.targetId } : {}),
        ...('x' in target ? { to: { x: target.x, y: target.y } } : {}),
        ...('targetIds' in target ? spellTargetFields(target) : { missile_target_ids: target.missileTargetIds }),
        combat_point: target.combatPoint, door_id: target.doorId, item_id: target.itemId, spell_option: target.spellOption,
        slot_level: target.slotLevel || undefined, casting_resource: target.castingResource, zephyr_strike: target.zephyrStrike, knock_out: target.knockOut,
      })}
      onUseCombatAction={(actor_id, action_id, target_id, item_id, beneficiary_id, _note, slot_level, options) => step({
        command_type: 'UseCombatAction', actor_id, action_id, target_id, item_id, beneficiary_id, slot_level,
        to: options?.to, combat_point: options?.combatPoint, shove_mode: options?.shoveMode, font_mode: options?.fontMode, form_id: options?.formId,
        wake_spell_id: options?.wakeSpellId, readied_trigger: options?.readiedTrigger, readied_spell_id: options?.readiedSpellId,
      })}
      onFinishTurn={(skipSave) => step({ command_type: 'EndTurn', actor_id: actorId, ...(skipSave ? { skip_enfeeblement_save: true } : {}) })}
      onLeaveLocation={noop} onShowInquiry={noop} onTypingChange={noop} onOpenMerchant={noop}
      onNpcAction={unavailable} onFreeAction={unavailable} onStartCombat={unavailable} onNpcAttack={unavailable}
      onOperateDoor={(actor_id, door_id, intent, approach) => step({ command_type: 'OperateDoor', actor_id, door_id, intent, approach })}
      onOperateSceneObject={(actor_id, prop_id, intent) => step({ command_type: 'OperateSceneObject', actor_id, prop_id, intent })}
      onSetSpellBonusPreference={(actor_id, enabled) => step({ command_type: 'SetSpellBonusPreference', actor_id, spell_id: 'bless', enabled })}
      onSetReactionMode={(actor_id, reaction_id, mode) => step({ command_type: 'SetReactionPreference', actor_id, reaction_id, mode })}
      onUseLevelTransition={unavailable}
      onCaptiveAction={unavailable} onLootContainer={(container_id, lines, recipient_id) => step({ command_type: 'LootContainer', actor_id: actorId, container_id, lines, recipient_id })} onBeastAction={unavailable}
      onGuardInquiry={unavailable} onResolveGuardEncounter={unavailable} onProposeParley={unavailable}
      onSettleParley={unavailable} onOpenTavernDiceRound={unavailable} onAnswerTavernDiceRound={unavailable}
      onLeaveTavernDiceRound={unavailable} onOrderTavernDrink={unavailable} onSendLetter={unavailable}
      onReceiveNpcBlessing={unavailable} onTransferItem={unavailable} onDialogueOption={unavailable}
      onStartRest={unavailable} onSpendHitPointDie={unavailable} onCompleteRest={unavailable} />
    {reaction?.trigger === 'throw-consent'
      ? <ThrowConsent window={reaction} state={view} busy={busy} owners={battle.heroIds ?? view.players.map(player => player.id)}
          send={(actor_id, action_id) => step({ command_type: 'UseCombatAction', actor_id, action_id, reaction_window_id: reaction.id })} />
      : manual && reaction && <Response key={reaction.id} view={view} busy={busy} step={step} />}
  </div>
}

function Response({ view, step, busy }: { view: GameState; step: (command: Order) => Promise<CommandOutcome>; busy: boolean }) {
  const [recipient, setRecipient] = useState('')
  const [slots, setSlots] = useState<Record<string, number>>({})
  const choice = view.mechanics?.combat?.reaction_window
  if (!choice) return null
  const allies = [...view.players, ...(view.actors ?? []).filter(actor => actor.faction === 'party')]
    .filter(actor => 'alive' in actor ? actor.alive !== false : actor.hp > 0)
  const levels = Object.entries(view.mechanics?.resources?.[choice.actor_id] ?? {})
    .map(([key, pool]) => pool.current > 0 ? Number(/^spell_slots_(\d)$/u.exec(key)?.[1]) : 0).filter(Boolean).sort()
  const respond = (action_id: string, beneficiary_id?: string, slot_level?: number) => step({
    command_type: 'UseCombatAction', actor_id: choice.actor_id, action_id, beneficiary_id, slot_level,
    reaction_window_id: choice.id,
    target_id: action_id === 'decline-reaction' ? undefined : choice.source_actor_id,
  })
  return <section className="lab-reaction" role="alertdialog" aria-label="Выбор реакции">
    <strong>{view.players.find(hero => hero.id === choice.actor_id)?.character} · Выбор реакции</strong>
    {choice.trigger === 'enemy-entered-reach' && <span>Враг входит в досягаемость древкового оружия. Можно провести провоцированную атаку.</span>}
    {choice.action_options.some(option => option.requires_beneficiary) && <label>Союзник
      <select value={recipient || allies[0]?.id} disabled={busy} onChange={event => setRecipient(event.target.value)}>
        {allies.map(ally => <option value={ally.id} key={ally.id}>{'character' in ally ? ally.character : ally.name}</option>)}
      </select>
    </label>}
    {choice.action_options.map(option => {
      const circles = reactionSlotChoices(option, levels)
      return <div key={option.id}>
        <button className="game-action" disabled={busy || (option.requires_beneficiary && !allies.length)}
          title={option.description} onClick={() => void respond(option.id, option.requires_beneficiary ? recipient || allies[0]?.id : undefined, slots[option.id])}>
          {option.name}
        </button>
        {circles.length > 1 && <select aria-label="Ячейка" disabled={busy} value={slots[option.id] ?? option.slot_level}
          onChange={event => setSlots({ ...slots, [option.id]: Number(event.target.value) })}>
          {circles.map(level => <option key={level} value={level}>{level}-й круг</option>)}
        </select>}
      </div>
    })}
    <button className="game-action" disabled={busy} onClick={() => void respond('decline-reaction')}>Не реагировать</button>
  </section>
}

export function CombatSandbox({ combatAudio, nonAdmin, roomCode, guest }: {
  combatAudio?: CombatAudio; nonAdmin?: boolean; roomCode?: string; guest?: boolean
}) {
  const [shared, setShared] = useState(Boolean(nonAdmin || roomCode))
  const [initialCode, setInitialCode] = useState(roomCode?.toUpperCase() ?? '')
  if (!shared) return <SandboxBattle combatAudio={combatAudio} onRooms={() => setShared(true)} />
  return <CombatLabRoom guest={guest} initialCode={initialCode} onSolo={nonAdmin ? undefined : () => {
    const url = new URL(window.location.href)
    url.searchParams.delete('labRoom')
    window.history.replaceState(window.history.state, '', url.href)
    setInitialCode('')
    setShared(false)
  }}>
    {(room, onReturn) => <SandboxBattle key={room.code} combatAudio={combatAudio} room={room} onRooms={onReturn} />}
  </CombatLabRoom>
}

const manualScenarios = [
  { id: 'scrolls', name: 'Чародей со свитками' },
  { id: 'surfaces', name: 'Масло и вода', hint: 'Огонь поджигает масло между бойцами. Попадите лучом холода во врага в воде, чтобы создать труднопроходимый лёд, или ударьте молнией по воде. Разряд наносит 1к4 в начале хода.' },
  { id: 'great-weapon-master', name: 'Мастер большого оружия', hint: 'Атакуйте раненого стража двуручным мечом. Если он падёт, ударьте дозорного бонусным действием.' },
  { id: 'sharpshooter', name: 'Меткий стрелок', hint: 'Выберите длинный лук. Перед выстрелом можно принять штраф −5 к атаке, чтобы при попадании нанести на 10 урона больше.' },
  { id: 'dual-wielder', name: 'Использование двух оружий', hint: 'Атакуйте длинным мечом, затем нанесите удар рапирой бонусным действием.' },
  { id: 'polearm-master', name: 'Мастер древкового оружия', hint: 'Атакуйте глефой, затем ударьте древком бонусным действием.' },
  { id: 'twinned-spell', name: 'Удвоенное заклинание', hint: 'Включите удвоение, выберите «Луч холода», «Удержание личности» или «Цветной шарик» и укажите обоих противников.' },
]

function SandboxBattle({ combatAudio, room, onRooms }: {
  combatAudio?: CombatAudio; room?: LabRoom; onRooms: () => void
}) {
  const endpoint = room ? '/api/combat-lab/rooms/' + room.code + '/play' : '/api/admin/combat-lab/play'
  const host = !room || room.me === room.hostId
  const [mode, setMode] = useState<Mode>('manual')
  const [config, setConfig] = useState<ArenaConfig | null>(null)
  const [footprints, setFootprints] = useState(new Map<string, ActorFootprint>())
  const [scenarios, setScenarios] = useState<{ id: string; name: string }[]>([])
  const [scenario, setScenario] = useState('')
  const availableScenarios = mode === 'manual' && !room
    ? [...scenarios, ...manualScenarios] : scenarios
  const [seed, setSeed] = useState('1')
  const [battle, setBattle] = useState<Battle | null>(null)
  const [frames, setFrames] = useState<LabFrame[]>([])
  const [reviewOpen, setReviewOpen] = useState(true)
  const [record, setRecord] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1600)
  const [showLog, setShowLog] = useState(() => {
    try { return localStorage.getItem(journalKey) === 'true' } catch { return false }
  })
  function toggleJournal() {
    setShowLog(!showLog)
    try { localStorage.setItem(journalKey, String(!showLog)) } catch { /* Выбор действует до закрытия арены. */ }
  }
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [offline, setOffline] = useState(false)
  const locked = useRef(false)
  const cursor = record ?? frames.length - 1
  const frame = frames[cursor]
  const replay = record !== null || battle?.finished
  const permissions = labControls(!!room, battle)
  const manual = !replay && mode === 'manual' && permissions.manual
  const canAuto = permissions.auto && battle?.view?.mechanics?.combat?.reaction_window?.trigger !== 'throw-consent'
  const valid = (config || scenario) && seed.trim() && Number.isSafeInteger(Number(seed)) && Number(seed) >= 0 && Number(seed) <= 0xffffffff

  function receive(next: Battle | null, append = false) {
    // При повторном входе старые события доступны в записи, но заново проигрывать их на поле не нужно.
    setBattle(next && !append ? { ...next, frames: [] } : next)
    setFrames(old => {
      if (!next) return []
      const previous = append ? old : []
      return [...previous, ...next.frames.filter(item => item.index > (previous.at(-1)?.index ?? -1))]
    })
    setRecord(null)
    if (!next || next.finished) setPlaying(false)
  }

  useEffect(() => {
    const abort = new AbortController()
    const signal = abort.signal
    setBusy(true)
    void Promise.all([
      room ? Promise.resolve({ scenarios: [] }) : labRequest<{ scenarios: typeof scenarios }>('/api/admin/combat-lab/scenarios', { signal }),
      labRequest<Battle | null>(endpoint, { signal }),
    ]).then(([catalog, current]) => {
      if (signal.aborted) return
      setScenarios(catalog.scenarios)
      receive(current)
      setOffline(false)
      setError('')
    }).catch(reason => {
      if (!signal.aborted) { setOffline(true); setError(reason.message) }
    }).finally(() => { if (!signal.aborted) setBusy(false) })
    return () => abort.abort()
  }, [reload, endpoint])

  // Чужие действия обновляют только последнюю проекцию и новые записи.
  // При смене версии или своей команде старый запрос больше не актуален.
  useEffect(() => {
    if (!room || busy || !battle || offline || replay) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await labRequest<Battle | null>(endpoint + '?after=' + battle.frame.index, { signal: abort.signal })
        if (abort.signal.aborted || locked.current) return
        if (!next) { onRooms(); return }
        const change = labFrameUpdate(battle, next)
        if (change === 'reload') { setPlaying(false); setReload(value => value + 1); return }
        if (change === 'append') { setError(''); receive(next, true); return }
        timer = setTimeout(poll, 1200)
      } catch (reason) {
        if (abort.signal.aborted) return
        setPlaying(false)
        setError(reason instanceof Error ? reason.message : 'Не удалось обновить бой')
        setOffline(true)
      }
    }
    timer = setTimeout(poll, 1000)
    return () => { abort.abort(); clearTimeout(timer) }
  }, [endpoint, battle, busy, offline, replay])

  async function send(operation: 'start' | 'step' | 'close', command?: Order): Promise<CommandOutcome> {
    const consent = battle?.view?.mechanics?.combat?.reaction_window
    const consentReply = !replay && consent?.trigger === 'throw-consent' && command?.command_type === 'UseCombatAction'
      && command.reaction_window_id === consent.id && (command.action_id === 'withdraw-throw'
        ? command.actor_id === consent.source_actor_id && (!room || battle?.heroIds?.includes(command.actor_id))
        : command.actor_id === consent.actor_id && permissions.manual && ['accept-throw', 'decline-reaction'].includes(String(command.action_id)))
    if (busy || locked.current || offline || (command && !manual && !consentReply) || (operation === 'step' && !command && !canAuto)) return { ok: false, error: 'Дождитесь окончания шага' }
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const body = room && operation === 'close' ? { version: room.version } : operation === 'start'
        ? { seed: Number(seed), ...(scenario ? { scenario } : { config }) }
        : { id: battle?.id, version: battle?.version, command }
      const next = await labRequest<Battle | null>(endpoint + (operation === 'step' ? '/step' : ''), {
        method: operation === 'close' ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (operation === 'close' && room) onRooms()
      receive(operation === 'close' ? null : next, operation === 'step')
      if (operation === 'start') setPlaying(mode === 'auto' && !next?.finished)
      return { ok: true }
    } catch (reason) {
      setPlaying(false)
      const message = reason instanceof Error ? reason.message : 'Не удалось получить ответ сервера'
      setError(message)
      if (room && reason instanceof LabRequestError && [403, 409].includes(reason.status)) setReload(value => value + 1)
      else if (!(reason instanceof LabRequestError) || [401, 403, 404, 409].includes(reason.status)) setOffline(true)
      return { ok: false, error: message }
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!playing || busy || !battle || offline || (!replay && !canAuto)) return
    const timer = setTimeout(() => {
      if (replay) {
        setRecord(cursor + 1)
        if (cursor + 1 >= frames.length - 1) setPlaying(false)
      } else if (mode === 'auto') void send('step')
    }, speed)
    return () => clearTimeout(timer)
  }, [battle, playing, busy, offline, replay, cursor, mode, speed, frames.length])

  function seek(index: number) {
    setPlaying(false)
    setRecord(index)
  }
  function choose(next: Mode) {
    if (next === 'auto' && manualScenarios.some(item => item.id === scenario)) setScenario('')
    setMode(next)
    setPlaying(Boolean(battle && next === 'auto' && !replay))
  }
  const alert = error && <div role="alert" className="lab-alert">{error}
    {offline && <button onClick={() => setReload(value => value + 1)} disabled={busy}>Обновить состояние</button>}
  </div>
  if (room && (!battle || !frame)) return <section className="lab-sandbox lab-battle">{alert || <p role="status">Получаем состояние боя…</p>}</section>
  if (!battle || !frame) return <section className="combat-lab-page combat-lab lab-sandbox lab-studio-page">
    <header className="lab-command">
      <h1><Swords size={24} />Боевой стенд</h1>
      <button onClick={onRooms} disabled={busy}><Users size={16} />С друзьями</button>
      {controls(mode, choose)}
      <select aria-label="Сценарий" disabled={busy} value={scenario} onChange={event => setScenario(event.target.value)}>
        <option value="">Своя арена</option>
        {availableScenarios.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <label title="Одинаковое число воспроизводит последовательность бросков">
        <Dices size={17} />Броски
        <input aria-label="Набор бросков" type="number" min={0} max={4294967295} value={seed} onChange={event => setSeed(event.target.value)} />
      </label>
      <button className="lab-start" disabled={busy || offline || !valid} onClick={() => void send('start')}>
        <Play size={16} />{busy ? 'Загрузка…' : mode === 'manual' ? 'Начать бой' : 'Начать автобой'}
      </button>
    </header>
    {alert}
    {scenario ? <div className="lab-scenario">
      <Swords size={42} /><h2>{availableScenarios.find(item => item.id === scenario)?.name}</h2>
      <p>{mode === 'manual'
        ? manualScenarios.find(item => item.id === scenario)?.hint ?? 'Вы управляете отрядом. Противники ходят сами.'
        : 'Обе стороны ходят сами. В любой момент можно взять управление.'}</p>
    </div> : <CombatLabSetup sandbox disabled={busy} onChange={setConfig} onFootprints={setFootprints} />}
  </section>

  // В финале сервер отдаёт запись без игровой проекции. Только при живом
  // переходе на доску записи показываем события всего последнего шага.
  const finalStep = battle.finished && record === null && battle.frames.length > 0
  const animateRecord = finalStep ? mode === 'manual' || speed > 300 : playing && speed > 300
  const last = frames.length - 1
  const result = frame.actors.filter(a => a.side === 'enemy').every(a => a.hp <= 0) ? 'Победа отряда'
    : frame.actors.filter(a => a.side === 'party').every(a => a.hp <= 0) ? 'Поражение отряда' : 'Бой завершён'
  return <section className={`lab-sandbox lab-battle ${replay ? 'lab-review-battle' : ''}`}>
    <header className="lab-command">
      {host && <button disabled={busy || offline} onClick={() => {
        if (battle.finished || window.confirm('Закрыть бой и его запись?')) void send('close')
      }}><ChevronLeft size={16} />К настройке</button>}
      {!room && <button onClick={onRooms} disabled={busy}><Users size={16} />С друзьями</button>}
      {room && !replay && <strong role="status">
        {battle.canAct ? 'Ваш ход' : 'Ходит ' + (frame.actors.find(actor => actor.id === battle.actorId)?.name ?? 'союзник')}
      </strong>}
      {replay ? <>
        <strong>{battle.finished && cursor === last ? result : 'Повтор'}</strong>
        <button disabled={!cursor} onClick={() => seek(cursor - 1)} aria-label="Назад на запись"><ChevronLeft size={16} /></button>
        <input type="range" min={0} max={last} value={cursor} aria-label="Запись боя" onChange={event => seek(Number(event.target.value))} />
        <button disabled={cursor >= last} onClick={() => seek(cursor + 1)} aria-label="Вперёд на запись"><ChevronRight size={16} /></button>
        <span>{cursor + 1} / {frames.length}</span>
        {!battle.finished && <button onClick={() => { setRecord(null); setPlaying(false) }}>Вернуться в бой</button>}
      </> : (canAuto || mode === 'auto') && controls(mode, choose)}
      {(replay || mode === 'auto') && <>
        <button className="lab-start" disabled={!!replay && !last} onClick={() => {
          if (replay && cursor === last) setRecord(0)
          setPlaying(!playing)
        }}>{playing ? <><Pause size={15} />Пауза</> : <><Play size={15} />{replay && cursor === last ? 'Сначала' : 'Продолжить'}</>}</button>
        {!replay && <button disabled={busy || offline || !canAuto} onClick={() => { setPlaying(false); void send('step') }}><SkipForward size={15} />Шаг</button>}
        <select aria-label="Скорость показа" value={speed} onChange={event => setSpeed(Number(event.target.value))}>
          <option value={3000}>Медленно</option><option value={1600}>Обычно</option><option value={300}>Быстро</option>
        </select>
      </>}
      {!replay && <button disabled={busy} onClick={() => seek(0)}><RotateCcw size={15} />Повтор</button>}
      <button aria-pressed={replay ? reviewOpen : showLog} onClick={replay ? () => setReviewOpen(value => !value) : toggleJournal}><BookOpen size={16} />Журнал</button>
    </header>
    {alert}
    <div className="lab-theatre">
      {replay ? <div className="lab-record">
        <CombatLabBoard map={frame.map} cells={frame.cells} activeActorId={frame.activeActorId}
          actors={frame.actors.map(actor => ({ ...actor, footprint: actor.side === 'enemy' ? footprints.get(actor.name) : undefined }))}
          combatAudio={animateRecord ? combatAudio : undefined}
          playFinalLabStep={finalStep}
          events={finalStep ? battle.frames.flatMap(item => item.gameEvents ?? []) : frame.gameEvents}
          animate={animateRecord} frameId={battle.id + ':' + frame.index} />
        {!reviewOpen && <div className="lab-roster">{frame.actors.map(actor => <span key={actor.id} data-side={actor.side}>{actor.name}{actor.healthHidden ? actor.hp <= 0 ? ' · выбыл' : '' : ' · ' + actor.hp + '/' + actor.maxHp + ' ОЗ'}</span>)}</div>}
      </div> : <Battlefield battle={battle} busy={busy || offline} manual={manual} audio={combatAudio}
        animate={manual || speed > 300} error={error} step={command => send('step', command)} />}
      {replay ? reviewOpen && <LabReview frames={frames} cursor={cursor} seek={seek} /> : showLog && <Journal frames={frames} cursor={cursor} seek={index => { if (!busy) seek(index) }} />}
    </div>
  </section>
}
