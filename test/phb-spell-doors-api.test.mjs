// Владелец и второй игрок видят изменения одной и той же двери.
import assert from 'node:assert/strict'
import test from 'node:test'
import { tacticalMap } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'PHB-DOORS'
const point = (x, y = 2) => ({ x, y })
const hero = (id, characterClass, spells, y) => ({
  id, name: id, character: id, characterClass, level: 12, x: 1, y, hp: 55, maxHp: 55,
  speed: 30, armor: 12, proficiency: 4, inventory: [], knownSpellIds: spells, preparedSpellIds: spells,
  abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 18, cha: 10 },
})

test('магия дверей — две створки, два владельца, отдельное действие руки, перезапуск и повтор', { timeout: runnerTimeout(150_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { map, cells } = await tacticalMap({ width: 16, height: 6, locationId: 'vault', seed: 'lockpick-6', fill: { passable: true, revealed: true } })
    .door({ id: 'gate', x: 4, y: 2, dir: 'e', state: 'locked', blocksMove: true, blocksSight: true })
    .door({ id: 'side', x: 4, y: 2, dir: 's', state: 'locked', blocksMove: true, blocksSight: true })
    .door({ id: 'secret', x: 12, y: 3, dir: 'e', state: 'closed', blocksMove: true, blocksSight: true })
    .cell(12, 3, { revealed: false }).cell(13, 3, { revealed: false })
    .prop({ id: 'prop-chest', assetId: 'chest', x: 1.5, y: 4.5, footprint: [point(1, 4)] })
    .build()
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ['mage', 'priest'], activePlayerId: 'mage',
    campaign: 'Два замка', partyName: 'Отряд', enemies: [],
    players: [hero('mage', 'wizard', ['mage-hand', 'knock'], 2), hero('priest', 'cleric', ['thaumaturgy'], 1)],
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce',
    scene: { turn: 1, title: 'Ворота', location: 'Ворота', location_id: 'vault', map, cells },
    mechanics: { resources: { mage: { spell_slots_2: { current: 2, max: 3 } } } },
  } })
  const { client: mage } = await addPlayer(server, admin, code, { heroIds: ['mage'] })
  const { client: priest } = await addPlayer(server, admin, code, { heroIds: ['priest'] })
  const room = async client => expectStatus(await client.get(`/api/rooms/${code}`)).state
  const send = (client, key, command) => sendCommand(client, code, key, command)
  const refuse = async (client, key, command, error) => {
    const before = (await room(client)).state_version
    assert.equal(expectStatus(await send(client, key, command), [400, 409, 422]).code, error)
    assert.equal((await room(client)).state_version, before)
  }
  const status = (state, id) => state.scene.map.doors.find(door => door.id === id)?.state
  const knock = { command_type: 'CastSpell', spell_id: 'knock', slot_level: 2, to: point(4), actor_id: 'mage' }
  const exact = { ...knock, door_id: 'gate' }
  const miracle = { command_type: 'CastSpell', spell_id: 'thaumaturgy', actor_id: 'priest', to: point(4), door_id: 'gate' }
  const remote = { command_type: 'OperateDoor', actor_id: 'mage', door_id: 'gate', approach: 'mage-hand', intent: 'open' }
  await refuse(mage, 'ambiguous', knock, 'SPELL_DOOR_AMBIGUOUS')
  await refuse(mage, 'other', { ...knock, door_id: 'secret' }, 'NO_LOCK_TO_OPEN')
  await refuse(mage, 'not-yet', remote, 'MAGE_HAND_REQUIRED')
  await refuse(priest, 'locked', miracle, 'DOOR_LOCKED')
  assert.match(expectStatus(await send(priest, 'foreign', exact), 403).code, /ACTOR.*FORBIDDEN/u)
  const unlocked = expectStatus(await send(mage, 'unlock', exact))
  assert.equal(unlocked.mechanics.filter(event => event.event_type === 'ResourceSpent').length, 1)
  assert.equal(expectStatus(await send(mage, 'unlock', exact)).idempotent_replay, true)
  assert.equal(expectStatus(await send(mage, 'unlock', { ...exact, door_id: 'side' }), 409).code, 'IDEMPOTENCY_CONFLICT')
  const seen = await room(priest)
  assert.equal(status(seen, 'gate'), 'closed')
  assert.equal(status(seen, 'side'), 'locked')
  const castHand = { command_type: 'CastSpell', actor_id: 'mage', spell_id: 'mage-hand', target_id: 'mage' }
  expectStatus(await send(mage, 'hand', castHand))
  await server.restart()
  assert.equal((await room(mage)).mechanics.resources.mage.spell_slots_2.current, 1)
  const before = await room(mage)
  assert.ok(before.mechanics.conditions.mage.some(condition => condition.id === 'mage-hand'))
  await refuse(mage, 'locked-hand', { ...remote, door_id: 'side' }, 'DOOR_LOCKED')
  await refuse(mage, 'hidden', { ...remote, door_id: 'secret' }, 'INVALID_SPELL_DOOR')
  await refuse(mage, 'missing', { ...remote, door_id: 'unknown' }, 'INVALID_SPELL_DOOR')
  const opened = expectStatus(await send(mage, 'open', remote))
  assert.equal(opened.mechanics.filter(event => event.event_type === 'CombatActionUsed').length, 1)
  assert.equal(status(await room(priest), 'gate'), 'open')
  expectStatus(await send(priest, 'slam', miracle))
  assert.equal(status(await room(mage), 'gate'), 'closed')
  const chest = expectStatus(await send(mage, 'chest', { ...knock, to: point(1, 3) }))
  assert.ok(chest.mechanics.some(event => event.event_type === 'SceneObjectStateChanged' && event.payload.state === 'closed'))
  assert.equal(chest.mechanics.some(event => event.event_type === 'SceneObjectLootRevealed'), false)
  assert.equal((await room(mage)).mechanics.resources.mage.spell_slots_2.current, 0)
  const head = await readJournal(server, code)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.scene.map.doors, head.state.scene.map.doors)
  assert.deepEqual(replay.state.mechanics.scene_interactions, head.state.mechanics.scene_interactions)
  assert.deepEqual(replay.state.mechanics.conditions, head.state.mechanics.conditions)
  assert.equal(head.events.filter(event => event.event_type === 'DoorStateChanged').length, 3)
  expectStatus(await send(admin, 'minute', { command_type: 'AdvanceTime', actor_id: 'mage', amount: 1, unit: 'minute' }))
  await refuse(mage, 'expired', remote, 'MAGE_HAND_REQUIRED')
})

test('заклинание на дверь словами требует ясной цели и использует те же правила, что карта', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const { map, cells } = await tacticalMap({ width: 7, height: 6, locationId: 'vault', fill: { passable: true, revealed: true } })
    .door({ id: 'exit', x: 1, y: 2, dir: 'e', state: 'locked', blocksMove: true, blocksSight: true })
    .build()
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: ['mage', 'priest'], activePlayerId: 'mage',
    campaign: 'Общий замок', partyName: 'Отряд', enemies: [],
    players: [hero('mage', 'wizard', ['knock'], 2), { ...hero('priest', 'cleric', ['thaumaturgy'], 2), x: 2 }],
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce',
    scene: { turn: 1, title: 'Ворота', location: 'Ворота', location_id: 'vault', map, cells },
    mechanics: { resources: { mage: { spell_slots_2: { current: 2, max: 3 } } } },
  } })
  const { client: mage } = await addPlayer(server, admin, code, { heroIds: ['mage'] })
  const { client: priest } = await addPlayer(server, admin, code, { heroIds: ['priest'] })
  const say = async (client, actor_id, action, idempotency_key) =>
    expectStatus(await client.post('/api/narrate', { campaign_id: code, actor_id, action, idempotency_key }))
  const unclear = await say(mage, 'mage', 'Творю Открывание', 'unclear')
  assert.match(unclear.narration, /выберите на карте/u)
  assert.ok(!unclear.mechanics?.some(event => event.event_type === 'ResourceSpent'))
  const unlock = await say(mage, 'mage', 'Творю Открывание на дверь рядом со мной', 'open-words')
  assert.equal(unlock.mechanics.filter(event => event.event_type === 'ResourceSpent').length, 1)
  assert.match(unlock.narration, /Замок отперся/u)
  const open = await say(priest, 'priest', 'Творю «Чудотворство» на дверь здесь', 'miracle-words')
  assert.match(open.narration, /Дверь распахнулась/u)
  const log = await readJournal(server, code)
  assert.deepEqual(log.events.filter(event => event.event_type === 'DoorStateChanged').map(event => event.payload.state), ['closed', 'open'])
})
