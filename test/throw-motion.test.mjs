import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [animation, motion, world] } = await compileClientModules([
  'src/combat-animation.ts', 'src/throw-motion.ts', 'src/open-world-combat.ts',
])
const from = { x: 1, y: 1 }, to = { x: 4, y: 1 }
const payload = { action_id: 'throw-creature', house_rule_id: 'throw-creature-v1',
  source_actor_id: 'hero', target_id: 'other', ally: false, from, to }
const move = { event_type: 'ActorMoved', event_id: 'move', actor_id: 'hero', payload }
const log = { type: 'move', id: 'move', actorId: 'other', sourceActorId: 'hero',
  actionId: 'throw-creature', ally: false, from, to }

test('Бросок в журнале и событии совпадает и не повторяется в мире', () => {
  const live = animation.combatAnimationCuesFromEvents([move])
  assert.deepEqual(live, animation.combatAnimationCuesFromBattleLog([log]))
  assert.equal(live[0].actorId, 'other')
  assert.equal(live[0].thrownAlly, false)
  assert.equal(live[0].forced, true)
  const prone = { event_type: 'ConditionAdded', target_ids: ['other'], payload: { condition: 'prone' } }
  assert.deepEqual(animation.combatAnimationCuesFromEvents([move, prone]), live)
  assert.equal(animation.combatAnimationCuesFromEvents([prone])[0].condition, 'prone')
  const effects = ids => world.publicWorldEffects({ events: [move] }, [log], new Set(ids), () => true)
  assert.deepEqual(effects(['hero', 'other']), live)
  assert.deepEqual(effects(['other']), [])
  assert.deepEqual(effects(['hero']), [])
  assert.deepEqual(animation.combatAnimationCuesFromEvents([{ ...move, event_type: 'CreatureThrowRequested' }]), [])
})

test('Подъём, баллистика, посадка и масштаб на доске и в мире', () => {
  for (const meters of [1, 1.524]) {
    const start = new Vector3(1 / meters, 0, 0), source = new Vector3(), end = new Vector3(5 / meters, 0, 0)
    const frame = (t, ally = false) => motion.throwFrame(start, source, end, t, ally, meters)
    assert.deepEqual(frame(0).point, start)
    assert.ok(frame(.3).point.y * meters > 1)
    assert.ok(frame(.61).point.y > frame(.3).point.y)
    assert.deepEqual(frame(1).point, end)
    assert.equal(frame(1).pose, 'prone')
    assert.equal(frame(1, true).pose, 'idle')
    assert.equal(frame(1).reach, 0)
    const scene = new Scene()
    const aim = motion.createThrowAim(scene, meters)
    aim(source, end)
    assert.ok(scene.children[0].geometry.attributes.position.getY(20) * meters > 1)
    assert.ok(Math.abs(scene.children[0].geometry.attributes.position.getY(20) - frame(.61).point.y) < 1e-5)
    aim()
    assert.equal(scene.children.length, 0)
  }
})

test('Прыжок из журнала и события совпадает, обычный шаг не взлетает', () => {
  const leap = { ...move, payload: { from, to, movement_mode: 'long_jump' } }
  const live = animation.combatAnimationCuesFromEvents([leap])
  assert.equal(live[0].jump, true)
  assert.deepEqual(live, animation.combatAnimationCuesFromBattleLog([
    { type: 'move', id: 'move', actorId: 'hero', movementMode: 'long_jump', from, to },
  ]))
  assert.equal(animation.combatAnimationCuesFromEvents([{ ...move, payload: { from, to } }])[0].jump, undefined)
  assert.deepEqual(world.publicWorldEffects({ events: [leap] }, [], new Set(['hero']), p => p.x !== to.x), [])
  assert.deepEqual(world.publicWorldEffects({ events: [leap] }, [], new Set(['observer']), () => true), [])
  for (const height of [-1, 0, 1]) {
    const start = new Vector3(1, 0, 1), end = new Vector3(5, height, 1)
    assert.deepEqual(motion.jumpFrame(start, end, 0, 1).point, start)
    assert.ok(motion.jumpFrame(start, end, .49, 1).point.y > Math.max(height, 0))
    assert.deepEqual(motion.jumpFrame(start, end, 1, 1).point, end)
    assert.ok(Math.abs(motion.jumpFrame(start, end, 1, 1).pitch) < 1e-8)
  }
})

test('Зритель видит только раскрытую вещь, полёт требует доступных источника и назначения', async () => {
  const { modules: [items] } = await compileClientModules(['src/ground-items.ts'])
  const card = { kind: 'dropped', cell_revealed: true, id: 'drop', status: 'available', item_count: 1,
    ...to, catalog_id: 'srd_5_2_1:torch', items: [{ item_instance_id: 'secret' }] }
  const thrownItem = { origin: from, owner_id: 'hero', container_id: 'drop' }
  const project = (visible, actor, cards = [card]) => items.visibleGroundItems(cards,
    [{ type: 'loot-container', thrownItem }], null, visible, actor)
  const yes = () => true
  const allowed = project(yes, yes)
  assert.equal(allowed[0].owner, 'hero')
  assert.equal(JSON.stringify(allowed).includes('secret'), false)
  assert.deepEqual(items.visibleGroundItems([card], [], {
    events: [{ event_type: 'LootContainerCreated', payload: { thrown_item: thrownItem } }],
  }, yes, yes), allowed)
  assert.equal(project(yes, () => false)[0].owner, undefined)
  assert.equal(project(p => p.x !== from.x, yes)[0].owner, undefined)
  assert.deepEqual(project(p => p.x !== to.x, yes), [])
  assert.deepEqual(project(yes, yes, [{ ...card, cell_revealed: false }]), [])
  assert.deepEqual(project(yes, yes, [{ ...card, status: 'emptied' }]), [])
})
