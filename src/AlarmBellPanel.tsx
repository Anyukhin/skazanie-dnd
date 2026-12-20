import { useEffect, useRef } from 'react'
import { Scissors } from 'lucide-react'
import conditionEffects from '../rust/data/condition-effects.json'
import type { CombatAudio } from './combat-audio'
import type { CombatAlarm, GameState, Player } from './types'
import { hudMeasurements, type CombatPoint } from './world-combat-measures'

const { distance } = hudMeasurements(true)
const incapacitating = new Set(Object.entries(conditionEffects)
  .filter(([, effect]) => 'incapacitated' in effect && effect.incapacitated)
  .map(([id]) => id))

function activeAlarm(state: GameState) {
  const combat = state.mechanics?.combat
  return combat?.active ? combat.alarm : undefined
}

export function alarmGuides(state: GameState) {
  const alarm = activeAlarm(state)
  return alarm ? { alarm: [{ x: alarm.x, z: alarm.z }], alarmStatus: alarm.status } : {}
}

export function alarmTransition(state: GameState) {
  const alarm = activeAlarm(state)
  return alarm && { session: state.sessionCode, id: alarm.prop_id, status: alarm.status }
}

export function alarmRang(previous: ReturnType<typeof alarmTransition>, next: ReturnType<typeof alarmTransition>) {
  return previous?.status === 'armed' && next?.status === 'rung'
    && previous.session === next.session && previous.id === next.id
}

export function useAlarmAudio(state: GameState, audio?: CombatAudio) {
  const previous = useRef<ReturnType<typeof alarmTransition>>(undefined)
  useEffect(() => {
    const next = alarmTransition(state)
    if (alarmRang(previous.current, next)) void audio?.playAction('alarm:bell')
    previous.current = next
  }, [state, audio])
}

const results = {
  cut: ['Верёвка перерезана', 'На это ушло действие. Дозорный не сможет вызвать подмогу.'],
  stopped: ['Дозорный повержен', 'Подать сигнал некому. Подмога не придёт.'],
  rung: ['Рында прозвучала', 'Дозорный вызвал подмогу. К бою присоединились два стражника.'],
}

type AlarmProps = {
  state: GameState
  actorId: string | null
  actionReady: boolean
  close: () => void
  clearPath: boolean
  distanceFeet: (hero: Player, target: CombatAlarm['anchor'] & { combatPoint: CombatPoint }) => number
  onOperate: (actorId: string, propId: string, intent: 'use') => Promise<unknown>
}

export function AlarmBell({ state, actorId, actionReady, clearPath, distanceFeet, onOperate, close }: AlarmProps) {
  const submitting = useRef(false)
  const alarm = activeAlarm(state)
  if (!alarm) return null
  const cancel = <button type="button" className="hud-choice-cancel" onClick={close}>Закрыть · Esc</button>
  if (alarm.status !== 'armed') {
    const [title, body] = results[alarm.status]
    return <section className="hud-choice" data-alarm-panel={alarm.status} aria-label="Рында">
      <div role="status"><strong>{title}</strong><span>{body}</span></div>{cancel}
    </section>
  }
  const watchman = state.enemies?.find(enemy => enemy.id === alarm.watchman_id)
  const initiative = watchman && state.mechanics?.combat?.initiative?.find(entry => entry.actor_id === watchman.id)?.total
  const hero = state.players.find(player => player.id === actorId)
  const range = hero ? distanceFeet(hero, { ...alarm.anchor, combatPoint: alarm }) : Infinity
  const reason = !hero ? 'Нужен ход вашего героя.'
    : hero.hp <= 0 || state.mechanics?.conditions?.[hero.id]?.some(effect => incapacitating.has(effect.id))
      ? 'Герой сейчас не может действовать.'
    : !actionReady ? 'Действие уже потрачено.'
    : range > 5 ? 'До рынды ' + distance(range) + '. Подойдите на ' + distance(5) + '.'
    : !clearPath ? 'Путь к верёвке преграждён.' : null
  async function cut() {
    if (!hero || !alarm || reason || submitting.current) return
    submitting.current = true
    try { await onOperate(hero.id, alarm.prop_id, 'use') }
    finally { submitting.current = false }
  }
  return <section className="hud-choice" data-alarm-panel={alarm.status} aria-label="Рында">
    <div role="status">
      <strong>{watchman?.name ?? 'Дозорный'}{initiative != null && ' · инициатива ' + initiative}</strong>
      <span>{alarm.warning ?? 'Со второго раунда дозорный может вызвать двух стражников. Чтобы перерезать верёвку, потратьте действие.'}</span>
      {reason && <span>{reason}</span>}
    </div>
    <button className="confirm" type="button" disabled={Boolean(reason)} onClick={cut}>
      <Scissors size={16} aria-hidden /> Перерезать верёвку
    </button>
    {cancel}
  </section>
}
