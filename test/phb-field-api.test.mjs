// Перенос и поле проверяются двумя владельцами на одной карте и через
// обычные /commands. Состояние изолированное, правила и кости серверные.
import assert from 'node:assert/strict'
import test from 'node:test'
import { materializeCatalogItem, tacticalMap } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'PHB-FIELD'
const point = (x, y = 2) => ({ x, y })
const cast = (spell_id, to, slot_level) => ({ command_type: 'CastSpell', actor_id: 'caster', spell_id, to, slot_level })

async function field() {
  const { map, cells } = await tacticalMap({ width: 14, height: 7, locationId: 'field', fill: { passable: true, revealed: true } })
    .cell(5, 2, { type: 'wall', passable: false, revealed: true })
    .cell(7, 3, { revealed: false })
    .build()
  const spells = ['misty-step', 'dimension-door', 'fog-cloud', 'jump']
  const wizard = {
    id: 'caster', name: 'Элла', character: 'Элла', characterClass: 'wizard', level: 8,
    hp: 40, maxHp: 40, speed: 30, armor: 12, proficiency: 3, ...point(2),
    abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 10, cha: 10 },
    knownSpellIds: spells, preparedSpellIds: spells, inventory: [await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'bag', quantity: 1 })],
  }
  const guest = { id: 'ally', name: 'Яр', character: 'Яр', characterClass: 'fighter', level: 8, hp: 55, maxHp: 55, armor: 15, speed: 30, inventory: [], ...point(3) }
  return {
    sessionCode: code, partyMemberIds: ['caster', 'ally'], activePlayerId: 'caster',
    campaign: 'Облако на поле', partyName: 'Отряд', players: [wizard, guest], enemies: [],
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce',
    scene: { turn: 1, title: 'Площадь', location: 'Площадь', location_id: 'field', map, cells },
    mechanics: { resources: { caster: Object.fromEntries([1, 2, 3, 4].map(level => [`spell_slots_${level}`, { current: 2, max: 2 }])) } },
  }
}

test('двое на поле — видимость тумана, цена телепорта, чужая команда, повтор ключа и восстановление', { timeout: runnerTimeout(150_000) }, async (t) => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: await field() })
  const { client: mage } = await addPlayer(server, admin, code, { heroIds: ['caster'] })
  const { client: ally } = await addPlayer(server, admin, code, { heroIds: ['ally'] })
  const room = async (client) => expectStatus(await client.get(`/api/rooms/${code}`)).state
  const send = (client, key, command) => sendCommand(client, code, key, command)
  const cloud = cast('fog-cloud', point(3), 2)
  const initial = await room(mage)
  const forbidden = expectStatus(await send(ally, 'foreign', cloud), 403)
  assert.match(forbidden.code, /ACTOR.*FORBIDDEN/u)
  const blocked = expectStatus(await send(mage, 'wall', cast('misty-step', point(6), 2)), [400, 409, 422])
  assert.equal(blocked.code, 'TRAJECTORY_BLOCKED')
  assert.equal((await room(mage)).state_version, initial.state_version)
  const created = expectStatus(await send(mage, 'cloud', cloud))
  const repeated = expectStatus(await send(mage, 'cloud', cloud))
  assert.equal(repeated.idempotent_replay, true)
  assert.equal(repeated.state_version, created.state_version)
  const conflict = expectStatus(await send(mage, 'cloud', { ...cloud, to: point(4) }), 409)
  assert.equal(conflict.code, 'IDEMPOTENCY_CONFLICT')
  const seen = await room(ally)
  const area = seen.mechanics.active_effects.find(effect => effect.spell_id === 'fog-cloud')
  assert.equal(area.radius_feet, 40)
  assert.equal(area.obscurement, 'heavy')
  assert.ok(area.cells.some(cell => cell.x === 2 && cell.y === 2))
  assert.ok(!area.cells.some(cell => cell.x === 7 && cell.y === 3))
  assert.equal(area.save_dc, undefined)
  const noSight = expectStatus(await send(mage, 'blind', cast('misty-step', point(4), 2)), [400, 409, 422])
  assert.equal(noSight.code, 'SPELL_TARGET_REQUIRES_SIGHT')
  const refused = await room(mage)
  assert.equal(refused.state_version, created.state_version)
  assert.equal(refused.mechanics.resources.caster.spell_slots_2.current, initial.mechanics.resources.caster.spell_slots_2.current - 1)
  const door = cast('dimension-door', point(6), 4)
  const moved = expectStatus(await send(mage, 'door', door))
  assert.equal(moved.mechanics.filter(event => event.event_type === 'ActorMoved').length, 1)
  assert.deepEqual((await room(ally)).mechanics.positions.caster, door.to)
  const head = await readJournal(server, code)
  const replay = await readJournal(server, code, { useSnapshots: false })
  for (const key of ['positions', 'resources', 'active_effects', 'concentration']) {
    assert.deepEqual(replay.state.mechanics[key], head.state.mechanics[key])
  }
  assert.equal(head.events.filter(event => event.event_type === 'SpellCast').length, 2)
  await server.restart()
  assert.equal((await room(ally)).mechanics.active_effects[0].radius_feet, 40)
  expectStatus(await send(admin, 'hour', { command_type: 'AdvanceTime', actor_id: 'caster', amount: 1, unit: 'hour' }))
  const cleared = await room(mage)
  assert.equal(cleared.mechanics.active_effects.length, 0)
  assert.equal(cleared.mechanics.concentration.caster, undefined)
})
