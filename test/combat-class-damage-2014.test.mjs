import assert from 'node:assert/strict'
import test from 'node:test'

import { buildCombatLabState, replayEvents, resolveCommand } from './kit/fixtures.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

async function strike(classId, level, fixed, { smite = false, weapon, edition, resistance } = {}) {
  const state = await buildCombatLabState({
    mapId: 'forest-clearing',
    party: [{ source: 'class', classId, level, x: 1, y: 4 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:zombie', x: 2, y: 4 }],
  })
  if (edition) Object.assign(state, { ruleset_id: edition, ruleset_version: '5.2.1', enabled_rule_packs: [edition] })
  const [actor] = state.players
  const [target] = state.enemies
  target.hp = target.maxHp = 250
  if (resistance) target.damage_resistances = [resistance]
  if (weapon) actor.inventory = [weapon]
  const item = actor.inventory.find(item => item.type === 'weapon' && item.equipped)
  Object.assign(state.mechanics.combat, {
    active: true, active_index: 0, round: 1,
    initiative: [actor.id, target.id].map(actor_id => ({ actor_id })),
    action_economy: { [actor.id]: { action: true, bonus_action: true, reaction: true } },
  })
  const command = {
    ...(smite ? { command_type: 'UseCombatAction', action_id: 'divine-smite', slot_level: 1 } : { command_type: 'MakeAttack' }),
    actor_id: actor.id, target_id: target.id, item_id: item.id, server_authoritative: true,
  }
  const result = await resolveCommand(command, state, { context: { allowedActorIds: [actor.id], serverAuthoritativeCombat: true }, fixed })
  assert.deepEqual(await replayEvents(state, result.events), result.state)
  const effects = kind => result.events.filter(event => event.event_type === kind).map(event => event.payload)
  return {
    total: target.hp - result.state.enemies[0].hp,
    spent: effects('ResourceSpent').map(event => event.resource),
    damage: effects('DamageApplied').map(event => [event.damage_type, event.applied_amount]),
    economy: result.state.mechanics.combat.action_economy[actor.id],
  }
}

test('Паладин получает 1к8 излучения с 11-го уровня, без ячейки и с удвоением на крите', { timeout: runnerTimeout(90_000) }, async () => {
  assert.deepEqual((await strike('paladin', 10, 15)).damage, [['slashing', 11]])
  const attack = await strike('paladin', 11, 15)
  assert.deepEqual(attack.damage, [['slashing', 11], ['radiant', 8]])
  assert.deepEqual(attack.spent, [])
  assert.equal(attack.economy.attacks_used, 1)
  assert.equal(attack.economy.attacks_allowed, 2)
  assert.deepEqual((await strike('paladin', 12, 20)).damage, [['slashing', 19], ['radiant', 16]])
  assert.deepEqual((await strike('paladin', 11, 15, { resistance: 'radiant' })).damage, [['slashing', 11], ['radiant', 4]])
  assert.equal((await strike('paladin', 12, 1)).total, 0)
  const smite = await strike('paladin', 12, 15, { smite: true })
  assert.deepEqual(smite.damage, [['slashing', 11], ['radiant', 32]], '2к8 за ячейку, по 1к8 за нежить и уровень')
  assert.deepEqual(smite.spent, ['spell_slots_1'])
})

test('Классовые поправки 2014 не меняют расходы и урон редакции 2024', { timeout: runnerTimeout(90_000) }, async () => {
  const options = { edition: 'srd_5_2_1' }
  assert.equal((await strike('paladin', 11, 15, options)).total, 11)
  assert.equal((await strike('barbarian', 9, 20, options)).total, 27)
})

test('Варвар с 9-го уровня на крите получает одну кость оружия, даже если исходно их две', { timeout: runnerTimeout(90_000) }, async () => {
  assert.equal((await strike('barbarian', 8, 20)).total, 27)
  const critical = await strike('barbarian', 9, 20)
  assert.deepEqual(critical.damage, [['slashing', 39]])
  assert.deepEqual(critical.spent, [])
  assert.equal((await strike('barbarian', 12, 15)).total, 15)
  const weapon = { id: 'blade', name: 'Двуручный меч', type: 'weapon', quantity: 1, equipped: true, combat: { kind: 'melee', damage: '2d6', damageType: 'slashing', normalRange: 5, ability: 'str' } }
  assert.equal((await strike('barbarian', 12, 20, { weapon })).total, 33)
})

test('Дальнобойное оружие не получает добавок паладина и варвара', { timeout: runnerTimeout(90_000) }, async () => {
  const weapon = { id: 'bow', name: 'Короткий лук', type: 'weapon', quantity: 1, equipped: true, combat: { kind: 'ranged', damage: '1d6', damageType: 'piercing', normalRange: 80, ability: 'dex' } }
  for (const [classId, before] of [['paladin', 10], ['barbarian', 8]]) {
    const base = await strike(classId, before, 20, { weapon })
    assert.deepEqual((await strike(classId, 12, 20, { weapon })).damage, base.damage)
  }
})
