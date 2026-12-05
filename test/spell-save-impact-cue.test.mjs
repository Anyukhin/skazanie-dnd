import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

// Вечер вдвоём, 2026-12-05: второй игрок видел вспышку «Молнии» по журналу,
// но не попадание и не падение цели. Урон заклинания со спасброском журнал
// вписывает в строку `spell-save`, отдельной `spell-damage` у неё нет.
const { modules: [animation] } = await compileClientModules(['src/combat-animation.ts'])

const castLog = {
  id: 'cast-1', type: 'spell', actorId: 'wizard', targetId: 'wizard', spellId: 'lightning-bolt',
  area: { x: 58, y: 35, radiusFeet: 100 },
}
const saveLog = {
  id: 'save-1', type: 'spell-save', actorId: 'wizard', targetId: 'bugbear', spellId: 'lightning-bolt',
  ability: 'dex', result: 'failure', damage: 29, damageType: 'lightning', hpBefore: 27, hpAfter: 0,
}

test('журнал: спасбросок с уроном даёт попадание и падение цели', () => {
  const cues = animation.combatAnimationCuesFromBattleLog([castLog, saveLog])
  const impact = cues.find((cue) => cue.kind === 'impact')
  assert.ok(impact, 'у второго игрока должно быть попадание по цели')
  assert.equal(impact.id, 'save-1:save-impact')
  assert.equal(impact.targetId, 'bugbear')
  assert.equal(impact.amount, 29)
  assert.equal(impact.damageType, 'lightning')
  assert.equal(impact.sourceActorId, 'wizard')
  assert.deepEqual(impact.from, { x: 58, y: 35 }, 'импульс летит из центра области заклинания')
  assert.equal(impact.fromIsAreaCenter, true)
  const death = cues.find((cue) => cue.kind === 'death')
  assert.equal(death?.id, 'save-1:save-death')
  assert.equal(death?.targetId, 'bugbear')
})

test('журнал: спасбросок без урона и выживший не дают лишних тактов', () => {
  const noDamage = animation.combatAnimationCuesFromBattleLog([{ ...saveLog, id: 'save-2', damage: undefined, hpAfter: undefined }])
  assert.equal(noDamage.some((cue) => cue.kind === 'impact' || cue.kind === 'death'), false)
  const survived = animation.combatAnimationCuesFromBattleLog([{ ...saveLog, id: 'save-3', damage: 13, hpAfter: 14 }])
  assert.equal(survived.filter((cue) => cue.kind === 'impact').length, 1)
  assert.equal(survived.some((cue) => cue.kind === 'death'), false)
})

test('живой пакет заклинателя берёт те же id, что журнал: попадание не играет дважды', () => {
  const events = [
    {
      event_id: 'cast-1', event_type: 'SpellCast', command_id: 'cmd-1', actor_id: 'wizard', target_ids: ['wizard'],
      payload: { spell_id: 'lightning-bolt', area_shape: 'line', area_origin: 'self', to: { x: 58, y: 35 }, radius_feet: 100 },
    },
    {
      event_id: 'save-1', event_type: 'SpellSavingThrowResolved', command_id: 'cmd-1', actor_id: 'wizard', target_ids: ['bugbear'],
      payload: { spell_id: 'lightning-bolt', target_id: 'bugbear', ability: 'dex', success: false },
    },
    {
      event_id: 'damage-1', event_type: 'DamageApplied', command_id: 'cmd-1', actor_id: 'wizard', target_ids: ['bugbear'],
      payload: { spell_id: 'lightning-bolt', applied_amount: 29, damage_type: 'lightning', hp_after: 0 },
    },
  ]
  const live = animation.combatAnimationCuesFromEvents(events)
  const recorded = animation.combatAnimationCuesFromBattleLog([castLog, saveLog])
  const liveIds = new Set(live.map((cue) => cue.id))
  for (const kind of ['impact', 'death']) {
    const cue = recorded.find((entry) => entry.kind === kind)
    assert.ok(cue && liveIds.has(cue.id), `такт «${kind}» журнала совпадает по id с живым пакетом`)
  }

  // Урон без спасброска (атака заклинанием) сохраняет прежний id события.
  const plain = animation.combatAnimationCuesFromEvents([events[2]])
  assert.equal(plain.find((cue) => cue.kind === 'impact')?.id, 'damage-1')
  assert.equal(plain.find((cue) => cue.kind === 'death')?.id, 'damage-1:death')
})
