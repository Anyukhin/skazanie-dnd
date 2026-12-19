import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [animation] } = await compileClientModules(['src/combat-animation.ts'])

test('отдельный урон берёт источник из подтверждённого события или журнала', () => {
  const event = {
    event_id: 'damage', event_type: 'DamageApplied', actor_id: 'caster', target_ids: ['target'],
    payload: { applied_amount: 4, hp_after: 8, source_actor: 'payload-source' },
  }
  const log = { id: 'damage', type: 'spell-damage', actorId: 'caster', targetId: 'target', damage: 4, hpAfter: 8 }
  const [live] = animation.combatAnimationCuesFromEvents([event])
  const [recorded] = animation.combatAnimationCuesFromBattleLog([log])
  assert.equal(live.kind, 'impact')
  assert.equal(recorded.kind, 'impact')
  assert.equal(live.sourceActorId, 'caster')
  assert.equal(recorded.sourceActorId, 'caster')

  const [liveAtSource] = animation.combatAnimationCuesFromEvents([{
    ...event,
    payload: { ...event.payload, from: { x: 2, y: 3 } },
  }])
  assert.deepEqual(liveAtSource.from, { x: 2, y: 3 })
  assert.equal(liveAtSource.fromIsAreaCenter, undefined)

  const areaCues = animation.combatAnimationCuesFromEvents([
    {
      event_id: 'area-cast', event_type: 'SpellCast', command_id: 'area-command', actor_id: 'caster', target_ids: ['target'],
      payload: { spell_id: 'moonbeam', area_shape: 'sphere', to: { x: 4, y: 5 }, radius_feet: 10 },
    },
    {
      event_id: 'area-created', event_type: 'SpellAreaCreated', command_id: 'area-command', actor_id: 'caster',
      payload: { effect: { id: 'moonbeam:1', spell_id: 'moonbeam', center: { x: 6, y: 7 }, radius_feet: 10 } },
    },
    {
      event_id: 'area-damage', event_type: 'DamageApplied', command_id: 'area-command', actor_id: 'caster', target_ids: ['target'],
      payload: { spell_id: 'moonbeam', area_effect: true, applied_amount: 4, hp_after: 8 },
    },
  ])
  const areaImpact = areaCues.find((cue) => cue.kind === 'impact')
  assert.ok(areaImpact)
  assert.deepEqual(areaImpact.from, { x: 6, y: 7 }, 'центр SpellAreaCreated имеет приоритет над точкой SpellCast')
  assert.equal(areaImpact.fromIsAreaCenter, true)

  const [recordedArea] = animation.combatAnimationCuesFromBattleLog([{
    id: 'recorded-area', type: 'spell-damage', actorId: 'caster', targetId: 'target', damage: 4, hpAfter: 8,
    area: { x: 4, y: 5, radiusFeet: 10 },
  }])
  assert.deepEqual(recordedArea.from, { x: 4, y: 5 })
  assert.equal(recordedArea.fromIsAreaCenter, true)

  const [unknownOrigin] = animation.combatAnimationCuesFromEvents([event])
  assert.equal(unknownOrigin.from, undefined, 'без публичной точки impact не должен угадывать финальную позицию caster')

  const [liveWithoutSource] = animation.combatAnimationCuesFromEvents([{ ...event, actor_id: null }])
  const [recordedWithoutSource] = animation.combatAnimationCuesFromBattleLog([{ ...log, actorId: undefined }])
  assert.equal(Object.hasOwn(liveWithoutSource, 'sourceActorId'), false)
  assert.equal(Object.hasOwn(recordedWithoutSource, 'sourceActorId'), false)
})

test('Остановленные преградой чары без цели не дают попадания ни в живом потоке, ни в журнале', () => {
  for (const id of ['magic-missile', 'healing-word', 'ray-of-frost', 'hold-person']) {
    const event = { event_type: 'SpellCast', actor_id: 'caster', target_ids: [], command_id: 'cast',
      payload: { spell_id: id, no_effect_reason: 'magical-barrier' } }
    assert.deepEqual(animation.combatAnimationCuesFromEvents([event]), [])
    const log = { type: 'spell', actorId: 'caster', spellId: id, noEffectReason: 'magical-barrier' }
    assert.deepEqual(animation.combatAnimationCuesFromBattleLog([log]), [])
  }
})
