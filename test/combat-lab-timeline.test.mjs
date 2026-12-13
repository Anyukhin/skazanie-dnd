import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ combatLabTimeline, combatLabActionText }] } = await compileClientModules(['src/combat-lab-timeline.ts'])

test('запись с движением гоблина и началом следующего хода показывает гоблина, а счётчик хода меняется отдельно', () => {
  const start = (round, active_index) => ({ event_type: 'TurnStarted', payload: { round, active_index } })
  const move = { event_type: 'ActorMoved', actor_id: 'goblin', payload: { distance: 30, movement_cost: 55 } }
  const hit = { event_type: 'AttackResolved', actor_id: 'hero', payload: { item_name: 'Лук', distance_feet: 30, hit: false } }
  const timeline = combatLabTimeline([
    { round: 0, activeActorId: null },
    { round: 1, activeActorId: 'goblin', gameEvents: [start(1, 0)] },
    { round: 1, activeActorId: 'hero', gameEvents: [move, start(1, 1)] },
    { round: 1, activeActorId: 'hero', gameEvents: [hit] },
    { round: 2, activeActorId: 'goblin', gameEvents: [start(2, 0)] },
    { round: 2, activeActorId: null },
  ])
  assert.deepEqual(timeline.map(({ actorId, round, turn }) => [actorId, round, turn]), [
    [null, 0, 0], ['goblin', 1, 1], ['goblin', 1, 1], ['hero', 1, 2], ['goblin', 2, 1], [null, 2, 0],
  ])
  assert.equal(combatLabActionText([move]), 'Перемещение · 30 фт. · Потрачено 55 фт.')
  assert.equal(combatLabActionText([hit]), 'Лук · 30 фт. · Промах')
  assert.equal(combatLabActionText([{ ...hit, payload: { attack_kind: 'ranged', mode: 'disadvantage', hit: false } }]), 'Дальняя атака · Помеха · Промах')
  assert.equal(combatLabActionText([{ event_type: 'DeathSavingThrowRolled', payload: { result: 'stabilized', total: 12 } }]), 'Спасбросок от смерти · 12 · Стабилизация')
  assert.equal(combatLabActionText(), '')
})
