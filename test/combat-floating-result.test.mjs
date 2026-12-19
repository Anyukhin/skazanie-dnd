import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [floating, animation, world] } = await compileClientModules([
  'src/combat-floating-result.ts', 'src/combat-animation.ts', 'src/open-world-combat.ts',
])
const { combatFloatingResult: result, createCombatFloatingResults } = floating

test('Открытый мир не показывает эффект со скрытой целью, источником или клеткой', () => {
  const batch = { events: [{
    event_id: 'fire', event_type: 'DamageApplied', actor_id: 'hero', target_ids: ['enemy'],
    payload: { applied_amount: 9, from: { x: 2, y: 3 } },
  }] }
  const visible = new Set(['hero', 'enemy'])
  const [cue] = world.publicWorldEffects(batch, [], visible, () => true)
  assert.equal(result(cue, 1, 1).text, '9')
  assert.deepEqual(world.publicWorldEffects(batch, [], new Set(['hero']), () => true), [])
  assert.deepEqual(world.publicWorldEffects(batch, [], new Set(['enemy']), () => true), [])
  assert.deepEqual(world.publicWorldEffects(batch, [], visible, point => point.x !== 2), [])
})

test('Цифра показывает только подтверждённый эффект, даже если в журнале известны ОЗ', () => {
  const log = { id: 'hit', type: 'spell-damage', targetId: 'enemy', damage: 9, hpAfter: 50 }
  const [recorded] = animation.combatAnimationCuesFromBattleLog([log])
  const [live] = animation.combatAnimationCuesFromEvents([{
    event_id: 'hit', event_type: 'DamageApplied', target_ids: ['enemy'], payload: { applied_amount: 9, hp_after: 50 },
  }])
  for (const cue of [live, recorded]) {
    assert.deepEqual(result(cue, .6, .6), { targetId: 'enemy', tone: 'damage', text: '9' })
    assert.equal(result({ ...cue, amount: null, hp: 50 }, .6, .6), null)
  }
  const attack = { kind: 'strike', targetId: 'ally', hit: true, critical: true, amount: 16 }
  assert.equal(result(attack, .1, .1), null)
  assert.deepEqual(result(attack, .8, .8), { targetId: 'ally', tone: 'crit', text: '16' })
  assert.equal(result({ ...attack, hit: false }, .8, .8).text, 'Промах')
  assert.equal(result({ ...attack, blocked: true }, .8, .8).text, 'Блок')
  const heal = { kind: 'channel', channelType: 'healing', targetId: 'ally', amount: 4 }
  assert.equal(result(heal, .1, null), null)
  assert.deepEqual(result(heal, .6, .4), { targetId: 'ally', tone: 'heal', text: '+4' })
  assert.equal(result({ kind: 'condition', targetId: 'ally', label: 'Shielded' }, .3, .3), null)
})

test('Серия попаданий при сокращении движения читается без сдвига, скрытая цель сразу исчезает', () => {
  const nodes = new Set()
  const layer = createCombatFloatingResults({
    ownerDocument: { createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, remove() { nodes.delete(this) } }) },
    append(node) { nodes.add(node) },
  })
  const hit = { kind: 'impact', tone: 'damage', amount: 5, targetId: 'a' }
  const draw = now => layer.draw(now, 600, 400, () => ({ x: 300, y: 200 }))
  layer.show(hit, .2, .2, true, 0)
  layer.show(hit, .9, .9, true, 90)
  layer.show({ ...hit, amount: 3 }, .2, .2, true, 130)
  assert.equal(nodes.size, 0, 'до проверки видимости числа не попадают в DOM')
  draw(130)
  const [first, second] = [...nodes]
  assert.equal(nodes.size, 2)
  assert.notEqual(first.style.top, second.style.top)
  const top = second.style.top
  draw(1160)
  assert.deepEqual([...nodes], [second])
  assert.equal(second.style.top, top)
  layer.draw(1170, 600, 400, () => undefined)
  assert.equal(nodes.size, 0)
})
