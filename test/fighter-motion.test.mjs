import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [animation, combat, audio] } = await compileClientModules([
  'src/combat-animation.ts', 'src/board3d-combat.ts', 'src/combat-audio.ts',
])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/audio/combat/manifest.json', import.meta.url), 'utf8'))
const event = (event_type, payload) => ({
  event_id: event_type, command_id: 'turn', actor_id: 'fighter', target_ids: ['foe'], event_type, payload,
})
const action = event('CombatActionUsed', { action_id: 'shove', success: true })
const contest = event('ContestedCheckResolved', { success: true })
const fall = event('ConditionAdded', { condition: 'prone' })

test('только успешный толчок той же цели объясняет причину падения', () => {
  const label = events => animation.combatAnimationCuesFromEvents(events).find(cue => cue.condition === 'prone')?.label
  assert.equal(label([fall]), 'Лежит')
  assert.equal(label([{ ...fall, target_ids: ['fighter'] }]), 'Лежит')
  assert.equal(label([fall, { ...action, target_ids: ['other'] }]), 'Лежит')
  assert.equal(label([fall, { ...action, command_id: 'other' }]), 'Лежит')
  assert.equal(label([contest, fall, action]), 'Сбит с ног')
})

test('толчок предшествует падению, хватание не превращается в толчок, при отказе нет падения', () => {
  const cues = animation.combatAnimationCuesFromEvents([contest, fall, action])
  assert.deepEqual(cues.map(c => c.condition), ['shove', 'prone'])
  assert.deepEqual(cues.map(c => c.targetId), ['foe', 'foe'])
  assert.equal(cues[0].sourceActorId, 'fighter')
  assert.deepEqual(animation.combatAnimationCuesFromEvents([contest, event('CombatActionUsed', { action_id: 'grapple' })]), [])
  const refused = animation.combatAnimationCuesFromEvents([event('CombatActionUsed', { action_id: 'shove', success: false })])
  assert.deepEqual(refused.map(c => c.resisted), [true])
  assert.equal(audio.resolveCombatAudioPlan(refused[0], manifest)[0].intent, 'blocked')
})

test('при отталкивании едет цель события, при обычной ходьбе движется сам участник', () => {
  const path = { from: { x: 2, y: 1 }, to: { x: 3, y: 1 } }
  const [shove, move] = animation.combatAnimationCuesFromEvents([action, event('ActorMoved', { ...path, forced_movement: true })])
  assert.equal(shove.condition, 'shove')
  assert.equal(move.actorId, 'foe')
  assert.equal(move.forced, true)
  assert.deepEqual(move.path, [path.to])
  const [walk] = animation.combatAnimationCuesFromEvents([event('ActorMoved', path)])
  assert.equal(walk.actorId, 'fighter')
  assert.equal(walk.forced, undefined)
})

test('контакт слышен один раз в нужный момент, подъём не воспроизводит удар о землю', () => {
  const [push, down, up] = animation.combatAnimationCuesFromEvents([contest, fall, action, event('ConditionRemoved', { condition: 'prone' })])
  for (const [cue, time, key] of [[push,.38,'attack:unarmed'],[down,.72,'action:death:fall'],[up,.48,'action:step:earth']]) {
    const plan = audio.resolveCombatAudioPlan(cue, manifest)
    assert.equal(plan.length, 1)
    assert.equal(plan[0].profileKey, key)
    assert.ok(plan[0].clipIds.length)
    assert.ok(Math.abs(plan[0].atMs - cue.durationMs*time) < 1)
  }
  assert.equal(combat.proneFrame(.72), 1)
  assert.equal(combat.proneFrame(0,true), 1)
  assert.equal(combat.proneFrame(1,true), 0)
  assert.equal(combat.crawlStroke(.1,1), 0)
  assert.ok(combat.crawlStroke(.15,.5)*combat.crawlStroke(.49,.5)<0)
})

test('на контакте крит задерживает движение, при промахе замедления нет, конец совпадает со стойкой', () => {
  for (const hit of [false,true]) for (const critical of [false,true]) {
    const sample = t => combat.strikeFrame(t, critical, hit, 'a')
    assert.ok(sample(.12).lunge < 0)
    assert.ok(sample(.3).lunge > 0)
    assert.equal(sample(.3).phase, .3)
    assert.equal(sample(.39).phase === .3, hit && critical)
    assert.equal(Math.abs(sample(1).lunge)+Math.abs(sample(1).twist)+Math.abs(sample(1).lean),0)
  }
})
