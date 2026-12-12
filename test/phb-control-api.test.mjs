import assert from 'node:assert/strict'
import test from 'node:test'

import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const caster = 'hero-slot-1'

function battle(spellId) {
  const cells = Array.from({ length: 16 * 7 }, (_, i) => ({ x: i % 16, y: Math.floor(i / 16), type: 'floor', revealed: true }))
  const abilities = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }
  const foe = (id, x) => ({ id, name: id, creature_type: 'humanoid', hp: 40, maxHp: 40, armor: 12, speed: 30, abilities: { ...abilities }, x, y: 3, alive: true })
  const initiative = [caster, 'first', 'second'].map((actor_id, i) => ({ actor_id, total: 25 - i * 5 }))
  const action_economy = Object.fromEntries(initiative.map(({ actor_id }) => [actor_id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }]))
  const slots = Object.fromEntries([1, 2, 3, 4, 5, 6].map(level => [`spell_slots_${level}`, { current: 1, max: 1 }]))
  return {
    sessionCode: 'CONTROL-PHB', ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    partyMemberIds: [caster], activePlayerId: caster,
    players: [{
      id: caster, character: 'Зоя', characterClass: 'wizard', level: 12, characterSetupRequired: false,
      hp: 60, maxHp: 60, armor: 14, speed: 30, proficiency: 4, abilities: { ...abilities, int: 18 },
      knownSpellIds: [spellId], preparedSpellIds: [spellId], x: 1, y: 3,
      inventory: [{ id: 'pouch', catalog_id: 'srd_5_2_1:component-pouch', quantity: 1, component_pouch: true }],
    }],
    enemies: [foe('first', 2), foe('second', 4)],
    scene: { turn: 1, title: 'Площадь', location: 'square', cells },
    mechanics: { resources: { [caster]: slots }, combat: { active: true, round: 1, active_index: 0, initiative, action_economy } },
  }
}

test('Глухота 2014 — выбор до списания, спасбросок цели в конце хода и повтор журнала', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-control-', dice: { rules: [
    { purpose: '^spell_save:blindness-deafness:', value: 'min' },
    { purpose: '^spell_repeat_save:blindness-deafness:', value: 'max' },
    { value: 'min' },
  ] } })
  const spell_id = 'blindness-deafness'
  const state = battle(spell_id)
  const code = state.sessionCode
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: [caster] })
  const room = async () => expectStatus(await client.get(`/api/rooms/${code}`)).state
  const cast = { command_type: 'CastSpell', actor_id: caster, spell_id, target_id: 'first', target_ids: ['first'], slot_level: 2 }
  const before = await room()
  const rejected = expectStatus(await sendCommand(client, code, 'choose', cast), 400)
  assert.equal(rejected.code, 'SPELL_OPTION_REQUIRED')
  const after = await room()
  assert.equal(after.state_version, before.state_version)
  assert.equal(after.mechanics.resources[caster].spell_slots_2.current, 1)
  assert.equal(after.mechanics.combat.action_economy[caster].action, true)

  const deafen = () => sendCommand(client, code, 'cast', { ...cast, spell_option: 'deafened' })
  const applied = expectStatus(await deafen())
  assert.ok(applied.mechanics.some(e => e.event_type === 'ConditionAdded' && e.payload.condition === 'deafened'))
  assert.equal(expectStatus(await deafen()).idempotent_replay, true)
  const conflict = expectStatus(await sendCommand(client, code, 'cast', { ...cast, spell_option: 'blinded' }), 409)
  assert.equal(conflict.code, 'IDEMPOTENCY_CONFLICT')
  const turn = expectStatus(await sendCommand(client, code, 'pass', { command_type: 'EndTurn', actor_id: caster }))
  const saves = turn.mechanics.filter(e => e.event_type === 'SpellSavingThrowResolved' && e.payload.spell_id === spell_id)
  assert.equal(saves.length, 1)
  assert.equal(saves[0].payload.saved, true)
  assert.equal(saves[0].payload.ability, 'con')
  assert.equal(saves[0].target_ids[0], 'first')
  await server.restart()
  const restored = await room()
  assert.equal(restored.mechanics.resources[caster].spell_slots_2.current, 0)
  assert.ok(!restored.mechanics.conditions.first.some(c => c.id === 'deafened'))
  await server.stop()
  const log = await readJournal(server, code, { useSnapshots: false })
  assert.equal(log.events.filter(e => e.event_type === 'SpellCast').length, 1)
  assert.ok(!log.state.mechanics.conditions.first.some(c => c.id === 'deafened'))
})
