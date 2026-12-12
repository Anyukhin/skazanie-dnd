// Путь к тайнику без подстановки открытой карты, знаний и координат героя.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, planScene, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const CODE = 'ASTOHAN-CAVE-ROUTE'
const CAVE = 'astohan-smugglers-cave'
const MILL = 'astohan-redstone'
const LETTER = CAVE + ':letter-for-the-dragon'
const players = [
  { id: 'lada', character: 'Лада', characterClass: 'barbarian', level: 7, hp: 68, maxHp: 68, abilities: { str: 18, wis: 14 }, inventory: [] },
  { id: 'gleb', character: 'Глеб', characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] },
]

async function advance(state, destinationLocationId) {
  const { sceneArgs } = await planScene({ state, decision: 'Идём в ' + destinationLocationId, destinationLocationId })
  const { state: next } = await resolveCommands([{
    command_type: 'AdvanceScene', command_id: 'travel-' + destinationLocationId, scene_args: sceneArgs,
  }], state, { fixed: 10, context: { isAdmin: true } })
  assert.equal(next.scene.location_id, destinationLocationId)
  return next
}

const location = (state, id) => state.worldMap.locations.find((row) => row.id === id)
const road = (state, id) => state.worldMap.routes.find((row) => row.id === 'astohan-route-' + id)

test('Асстохан открывает пещеру всей группе по улике, а письмо можно прочитать только за дверью', { timeout: runnerTimeout(240_000) }, async (t) => {
  let state = await createCampaignState({ code: CODE, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players })
  for (const id of ['astohan-mirror-lake', 'astohan-wild-forest', MILL]) state = await advance(state, id)
  const server = await startTestServer(t, { storagePrefix: 'skazanie-cave-route-', dice: { rules: [{ sides: 20, value: 'max' }, { value: 'min' }] } })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code: CODE, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client: lada } = await addPlayer(server, admin, CODE, { heroIds: ['lada'], email: 'lada-cave@example.test' })
  const { client: gleb } = await addPlayer(server, admin, CODE, { heroIds: ['gleb'], email: 'gleb-cave@example.test' })
  const room = async (client) => expectStatus(await client.get('/api/rooms/' + CODE)).state
  const send = (key, command) => sendCommand(lada, CODE, key, { actor_id: 'lada', ...command })
  const move = async (x, y) => expectStatus(await send('move-' + x + '-' + y, { command_type: 'MoveActor', to: { x, y } }))
  const door = async (id, intent = 'open') => expectStatus(await send('door-' + id, { command_type: 'OperateDoor', door_id: id, intent }))

  // Двор → амбар → жерновой зал. Секретная каморка мельника остаётся запертой.
  await move(21, 21)
  await door(MILL + ':door-13')
  await move(20, 17)
  await door(MILL + ':door-9')
  await move(21, 14)
  const mill = await room(lada)
  assert.ok(mill.scene_npcs.some((npc) => npc.id === 'astohan-toban'), 'до Тобана можно дойти без взлома')
  assert.ok(!mill.scene.map.props.some((p) => p.id.endsWith(':toban-swift-cage')), 'клетка спрятана за дверью')
  for (const view of [mill, await room(gleb)]) {
    assert.equal(location(view, CAVE), undefined)
    assert.equal(road(view, 12), undefined)
  }

  const search = () => lada.post('/api/narrate', {
    campaign_id: CODE, actor_id: 'lada', action: 'Внимательно осматриваю двор у старой мельницы и ищу следы чужаков.', idempotency_key: 'mill-check',
  })
  const answer = expectStatus(await search())
  assert.ok(answer.mechanics.some((e) => e.event_type === 'WorldFactRecorded' && e.payload.fact.supersedes_fact_id?.endsWith(':redstone-mill')))
  assert.equal(expectStatus(await search()).idempotent_replay, true)
  for (const view of [await room(lada), await room(gleb)]) {
    assert.ok(location(view, CAVE)?.known)
    assert.ok(road(view, 12)?.discovered && road(view, 17)?.discovered)
    assert.equal(road(view, 18), undefined, 'путь в логово открывает отдельная улика')
  }
  const journal = await readJournal(server, CODE)
  assert.equal(journal.events.filter((e) => e.event_type === 'ScenarioMapRevealed').length, 1)
  assert.deepEqual((await readJournal(server, CODE, { useSnapshots: false })).state.worldMap, journal.state.worldMap)
  await server.restart()
  assert.ok(location(await room(gleb), CAVE)?.known)

  const { sceneArgs } = await planScene({ state: journal.state, decision: 'В Пещеру Чёрного Эха', destinationLocationId: CAVE })
  expectStatus(await sendCommand(admin, CODE, 'travel-cave', { command_type: 'AdvanceScene', scene_args: sceneArgs }))
  assert.equal((await room(lada)).scene.location_id, CAVE)
  const readLetter = (key) => send(key, { command_type: 'OperateSceneObject', prop_id: LETTER, intent: 'inspect', approach: 'hand' })
  await move(16, 9)
  const atDoor = await room(lada)
  assert.ok(!atDoor.scene.map.props.some((p) => p.id === LETTER))
  assert.equal((await readLetter('before-unlocking')).status, 400)
  await door(CAVE + ':door-1', 'force')
  await move(13, 10)
  const letter = expectStatus(await readLetter('read-letter'))
  assert.ok(letter.mechanics.some((e) => e.event_type === 'WorldFactRecorded' && e.payload.fact.supersedes_fact_id?.endsWith(':smugglers-letter')))
  assert.equal(expectStatus(await readLetter('read-letter')).idempotent_replay, true)
  const replay = await readJournal(server, CODE, { useSnapshots: false })
  assert.equal(replay.state.worldMemory.facts.filter((f) => f.supersedes_fact_id?.endsWith(':smugglers-letter')).length, 1)
})
