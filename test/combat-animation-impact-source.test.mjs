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

  const [liveWithoutSource] = animation.combatAnimationCuesFromEvents([{ ...event, actor_id: null }])
  const [recordedWithoutSource] = animation.combatAnimationCuesFromBattleLog([{ ...log, actorId: undefined }])
  assert.equal(Object.hasOwn(liveWithoutSource, 'sourceActorId'), false)
  assert.equal(Object.hasOwn(recordedWithoutSource, 'sourceActorId'), false)
})
