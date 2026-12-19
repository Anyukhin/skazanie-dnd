import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('Изменение памяти 2014. Своя беседа с жителем, повтор, снятие чар и второй герой', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-memory-', dice: { rules: [{ value: 'min' }] } })
  const code = 'CITY-MEMORY'
  const { client: admin } = await setupAdmin(server)
  const { residents } = JSON.parse(readFileSync(new URL('../data/open-world-residents.json', import.meta.url)))
  const location_id = 'astohan-stormberg'
  const npc = residents.find(r => r.role === 'алхимик' && r.location_id === location_id)
  const spells = ['modify-memory', 'remove-curse']
  const heroes = ['mage', 'friend']
  const state = {
    sessionCode: code, partyMemberIds: heroes, activePlayerId: 'mage', engine_mode: 'enforce',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    players: heroes.map((id, i) => ({
      id, character: id, characterClass: 'wizard', level: 12, characterSetupRequired: false,
      hp: 40, maxHp: 40, armor: 14, speed: 30, proficiency: 4, x: 3 + i, y: 3, inventory: [],
      abilities: { str: 10, dex: 10, con: 10, int: 18, wis: 10, cha: 10 },
      knownSpellIds: spells, preparedSpellIds: spells,
    })),
    scene: { title: 'Площадь', location: 'Штормберг', location_id, turn: 1, cells: [] },
    mechanics: {
      positions: Object.fromEntries(heroes.map((id, i) => [id, { x: 3 + i, y: 3, world: { location_id, x: npc.x, z: npc.z + 1.2 } }])),
      resources: Object.fromEntries(heroes.map(id => [id, { spell_slots_5: { current: 1, max: 1 }, spell_slots_3: { current: 1, max: 1 } }])),
    },
  }
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['mage'] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: ['friend'] })
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state
  const talk = async (who, actor_id, idempotency_key, message) => expectStatus(await who.post('/api/campaigns/' + code + '/world-dialogue', {
    actor_id, resident_id: npc.id, idempotency_key, message, offline_fallback: true,
  })).reply
  const original = await talk(client, 'mage', 'first', 'Как вас зовут?')
  assert.ok(original.includes(npc.name))
  const before = await room(client)
  const event = before.memoryChoices.find(row => row.target_id === npc.id)
  assert.ok(event)
  assert.ok(!JSON.stringify(await room(other)).includes(event.event_id))
  const version = 'На рассвете к нам зашёл портной с зелёной шалью.'
  const cast = { command_type: 'CastSpell', actor_id: 'mage', spell_id: 'modify-memory', slot_level: 5, target_ids: [npc.id],
    memory_mode: 'replace', memory_text: version, memory_event_id: event.event_id }
  const rejected = expectStatus(await sendCommand(other, code, 'forged', { ...cast, actor_id: 'friend' }), 400)
  assert.equal(rejected.code, 'INVALID_SPELL_MEMORY')
  assert.equal((await room(client)).state_version, before.state_version)
  expectStatus(await sendCommand(client, code, 'cast', cast))
  assert.equal(expectStatus(await sendCommand(client, code, 'cast', cast)).idempotent_replay, true)
  assert.equal(expectStatus(await sendCommand(client, code, 'cast', { ...cast, memory_text: 'Иная версия.' }), 409).code, 'IDEMPOTENCY_CONFLICT')
  await server.restart()
  assert.equal(await talk(client, 'mage', 'first', 'Как вас зовут?'), original)
  assert.equal(expectStatus(await sendCommand(client, code, 'cast', cast)).idempotent_replay, true)
  const after = await room(client)
  assert.equal(after.mechanics.resources.mage.spell_slots_5.current, 0)
  assert.ok(!JSON.stringify(await room(other)).includes(version))
  assert.ok((await talk(client, 'mage', 'remember', 'Что вы помните?')).includes(version))
  assert.ok(!(await talk(other, 'friend', 'remember', 'Что вы помните?')).includes(version))
  // Из старой позиции внутри прилавка герой отступает к внешнему краю.
  // Беседа доступна, но для прикосновения нужно обойти прилавок.
  const restore = { command_type: 'CastSpell', actor_id: 'mage', spell_id: 'remove-curse', slot_level: 3, target_ids: [npc.id] }
  const distance = ({ x, z }) => Math.hypot(npc.x - x, npc.z - z)
  const reach = 5 * 0.3048
  const outside = await room(client)
  assert.ok(distance(outside.mechanics.positions.mage.world) > reach)
  assert.equal(expectStatus(await sendCommand(client, code, 'too-far', restore), 400).code, 'INVALID_SPELL_TARGET')
  const unchanged = await room(client)
  assert.equal(unchanged.state_version, outside.state_version)
  assert.equal(unchanged.mechanics.resources.mage.spell_slots_3.current, 1)
  const walk = expectStatus(await sendCommand(client, code, 'around-counter', {
    command_type: 'MoveActor', actor_id: 'mage', world_walk: { version: 1, path: [
      { x: npc.x - 1.65, z: npc.z + 1.96 }, { x: npc.x - 1.65, z: npc.z }, { x: npc.x - 1.2, z: npc.z },
    ] },
  }))
  assert.ok(distance(walk.authoritative_state.mechanics.positions.mage.world) <= reach)
  expectStatus(await sendCommand(client, code, 'restore', restore))
  assert.equal((await room(client)).mechanics.resources.mage.spell_slots_3.current, 0)
  assert.ok(!(await talk(client, 'mage', 'restored', 'Что вы помните?')).includes(version))
  const journal = await readJournal(server, code)
  assert.equal(journal.state.worldConversations.filter(row => row.id === event.event_id).length, 1)
  assert.equal(journal.events.filter(e => e.event_type === 'MemoryModified').length, 1)
  assert.equal(journal.events.filter(e => e.event_type === 'MemoryRestored').length, 1)
  assert.equal(journal.state.worldConversations[0].npc_reply, original)
  assert.deepEqual(journal.state.modifiedMemories, [])
})
