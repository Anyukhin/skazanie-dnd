import type { GameEvent } from './types'

type Frame = { gameEvents?: GameEvent[]; activeActorId: string | null; round: number }

const ACTIONS = new Set(['ActorMoved', 'AttackResolved', 'SpellCast', 'CombatActionUsed', 'ReactionUsed', 'DeathSavingThrowRolled'])

/** В записи автохода сначала действует враг, затем TurnStarted передаёт
 * ход следующему. Для показа берём участника и номер хода на момент действия. */
export function combatLabTimeline(frames: readonly Frame[]) {
  let round = 0, turn = 0
  return frames.map(frame => {
    let action
    for (const event of frame.gameEvents ?? []) {
      if (event.event_type === 'TurnStarted') {
        const nextRound = Number(event.payload?.round) || frame.round
        const index = event.payload?.active_index
        turn = typeof index === 'number' ? index + 1 : round === nextRound ? turn + 1 : 1
        round = nextRound
      } else if (!action && event.actor_id && ACTIONS.has(event.event_type)) {
        action = { actorId: event.actor_id, round: round || frame.round, turn }
      }
    }
    return action ?? { actorId: frame.activeActorId, round: frame.round, turn: frame.activeActorId ? turn : 0 }
  })
}

/** Только подтверждённые характеристики атаки и расход пути. */
export function combatLabActionText(events: readonly GameEvent[] = []) {
  const save = events.find(event => event.event_type === 'DeathSavingThrowRolled')?.payload
  if (save) {
    const outcome = save.result === 'stabilized' ? 'Стабилизация' : save.result === 'failure' ? 'Провал'
      : save.result === 'success' ? 'Успех' : save.result === 'died' ? 'Смерть' : save.result === 'revived' ? 'Возвращение в сознание' : ''
    return ['Спасбросок от смерти', save.total, outcome].filter(Boolean).join(' · ')
  }
  const attack = events.find(event => event.event_type === 'AttackResolved')?.payload
  const move = events.find(event => event.event_type === 'ActorMoved')?.payload
  const action = events.find(event => event.event_type === 'CombatActionUsed')?.payload?.name
  const label = typeof action === 'string' ? action : ''
  if (attack) {
    const weapon = typeof attack.item_name === 'string' ? attack.item_name : attack.attack_kind === 'ranged' ? 'Дальняя атака' : 'Атака'
    const distance = typeof attack.distance_feet === 'number' ? ` · ${attack.distance_feet} фт.` : ''
    const mode = attack.mode === 'disadvantage' ? ' · Помеха' : attack.mode === 'advantage' ? ' · Преимущество' : ''
    const result = attack.hit === false ? ' · Промах' : attack.hit ? ' · Попадание' : ''
    return weapon + distance + mode + result + (label && move ? ` · ${label}` : '')
  }
  if (typeof move?.distance !== 'number') return label
  const cost = typeof move.movement_cost === 'number' && move.movement_cost !== move.distance ? ` · Потрачено ${move.movement_cost} фт.` : ''
  return `${label || 'Перемещение'} · ${move.distance} фт.${cost}`
}
