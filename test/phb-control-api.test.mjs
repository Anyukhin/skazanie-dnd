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

function secondHero(state) {
  const guest = 'hero-slot-2'
  state.players.push({
    ...state.players[0], id: guest, character: 'Лев', characterClass: 'fighter', level: 8,
    knownSpellIds: [], preparedSpellIds: [], inventory: [], x: 7, y: 3,
  })
  state.partyMemberIds.push(guest)
  state.mechanics.combat.initiative.splice(1, 0, { actor_id: guest, total: 22 })
  state.mechanics.combat.action_economy[guest] = { ...state.mechanics.combat.action_economy[caster] }
  state.enemies[0].x = 12
  state.enemies[1].x = 14
  return guest
}

test('Смятение 2014 — пропуск действий во втором кресле, конец хода и повтор без переброса', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-confusion-', dice: { rules: [
    { purpose: '^spell:confusion:behavior$', value: 2 },
    { purpose: '^spell_repeat_save:confusion:', value: 'max' },
    { value: 'min' },
  ] } })
  const state = battle('confusion')
  const guestId = secondHero(state)
  const code = state.sessionCode
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state })
  const { client: owner } = await addPlayer(server, admin, code, { heroIds: [caster] })
  const { client: guest } = await addPlayer(server, admin, code, { heroIds: [guestId] })
  const room = async () => expectStatus(await guest.get(`/api/rooms/${code}`)).state
  expectStatus(await sendCommand(owner, code, 'cast', { command_type: 'CastSpell', spell_id: 'confusion', slot_level: 4, actor_id: caster, to: { x: 7, y: 3 } }))
  const pass = () => sendCommand(owner, code, 'pass', { command_type: 'EndTurn', actor_id: caster })
  expectStatus(await pass())
  assert.equal(expectStatus(await pass()).idempotent_replay, true)
  const paused = await room()
  assert.equal(paused.mechanics.movement[guestId].movement_remaining, 0)
  assert.match(paused.mechanics.movement[guestId].blocked_reason, /Смятение/u)
  const end = { command_type: 'EndTurn', actor_id: guestId }
  expectStatus(await sendCommand(owner, code, 'foreign', end), 403)
  const illegal = expectStatus(await sendCommand(guest, code, 'illegal', { command_type: 'MoveActor', actor_id: guestId, to: { x: 7, y: 2 } }), 400)
  assert.equal(illegal.code, 'CONFUSION_RESTRICTS_TURN')
  assert.equal((await room()).state_version, paused.state_version)
  await server.restart()
  assert.equal((await room()).mechanics.movement[guestId].movement_remaining, 0)
  expectStatus(await sendCommand(guest, code, 'end', end))
  const restored = await room()
  assert.ok(!restored.mechanics.conditions[guestId]?.some(c => c.id === 'confused' || c.id === 'confusion-turn'))
  await server.stop()
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter(e => e.payload?.purpose === 'spell:confusion:behavior').length, 1)
  assert.ok(!journal.state.mechanics.concentration[caster])
})

test('Принуждение 2014 — направление доступно заклинателю, повтор не тратит ячейку, путь фиксируется один раз', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-compulsion-', dice: { rules: [
    { purpose: '^spell_repeat_save:compulsion:', value: 'max' },
    { value: 'min' },
  ] } })
  const state = battle('compulsion')
  const guestId = secondHero(state)
  Object.assign(state.players[0], { characterClass: 'bard', abilities: { ...state.players[0].abilities, cha: 18 } })
  state.players[1].x = 2
  state.enemies = [state.enemies[0]]
  state.enemies[0].x = 5
  state.mechanics.combat.initiative = [{ actor_id: caster, total: 25 }, { actor_id: 'first', total: 20 }, { actor_id: guestId, total: 15 }]
  delete state.mechanics.combat.action_economy.second
  const code = state.sessionCode
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state })
  const { client: owner } = await addPlayer(server, admin, code, { heroIds: [caster] })
  const { client: guest } = await addPlayer(server, admin, code, { heroIds: [guestId] })
  const room = async client => expectStatus(await client.get(`/api/rooms/${code}`)).state
  const cards = state => (state.players.find(hero => hero.id === caster)?.combatActions ?? []).filter(card => card.id.startsWith('compulsion-'))
  const east = { command_type: 'UseCombatAction', actor_id: caster, action_id: 'compulsion-east', target_id: caster, target_ids: [caster] }
  assert.equal(cards(await room(owner)).length, 0)
  expectStatus(await sendCommand(owner, code, 'too-soon', east), 400)
  expectStatus(await sendCommand(owner, code, 'cast', { command_type: 'CastSpell', spell_id: 'compulsion', slot_level: 4, actor_id: caster, target_id: 'first', target_ids: ['first'] }))
  assert.equal(cards(await room(owner)).length, 8)
  assert.equal(cards(await room(guest)).length, 0)
  expectStatus(await sendCommand(guest, code, 'not-owner', east), 403)
  const directed = expectStatus(await sendCommand(owner, code, 'direction', east))
  assert.ok(directed.mechanics.some(e => e.event_type === 'CombatActionUsed' && e.payload.action_id === 'compulsion-east'))
  assert.ok(!directed.mechanics.some(e => e.event_type === 'ResourceSpent'))
  assert.equal(expectStatus(await sendCommand(owner, code, 'direction', east)).idempotent_replay, true)
  expectStatus(await sendCommand(owner, code, 'no-bonus', { ...east, action_id: 'compulsion-west' }), 400)
  await server.restart()
  const restored = await room(owner)
  assert.equal(restored.mechanics.combat.action_economy[caster].bonus_action, false)
  assert.equal(restored.mechanics.resources[caster].spell_slots_4.current, 0)
  expectStatus(await sendCommand(owner, code, 'end', { command_type: 'EndTurn', actor_id: caster }))
  const after = await room(owner)
  assert.equal(cards(after).length, 0)
  assert.ok(!after.mechanics.concentration[caster])
  await server.stop()
  const journal = await readJournal(server, code, { useSnapshots: false })
  const movement = journal.events.filter(e => e.event_type === 'ActorMoved' && e.actor_id === 'first')
  assert.equal(movement.length, 1)
  assert.deepEqual(movement[0].payload.to, { x: 11, y: 3 })
  assert.equal(journal.events.filter(e => e.event_type === 'SpellSavingThrowResolved' && e.payload.spell_id === 'compulsion').length, 2)
})
