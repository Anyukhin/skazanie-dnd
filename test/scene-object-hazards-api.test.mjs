import assert from 'node:assert/strict'
import test from 'node:test'
import { tacticalMap } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('Действия с обстановкой из 3D сохраняют намерение, проверяют видимость и не повторяют бросок', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [{ sides: 20, value: 'max' }] } })
  const { client: gm } = await setupAdmin(server)
  const code = 'SCENE-HAZARDS'
  const hero = {
    id: 'hero', name: 'Игрок', character: 'Ингвар', role: 'Воин', level: 7, hp: 48, maxHp: 48, x: 2, y: 2,
    abilities: { str: 18 }, proficiency: 3, inventory: [],
  }
  const prop = (id, x, y, assetId = 'table_royal') => ({ id, assetId, x: x + .5, y: y + .5, footprint: [{ x, y }] })
  const { map, cells } = await tacticalMap({ width: 9, height: 6, locationId: 'hall', seed: 'council', fill: { passable: true, revealed: true } })
    .cell(1, 1, { revealed: false })
    .cell(3, 1, { revealed: false })
    .door({ id: 'door', x: 2, y: 2, dir: 'e', state: 'closed', blocksMove: true, blocksSight: true })
    .prop(prop('near', 1, 2))
    .prop(prop('unreachable', 3, 2))
    .prop(prop('unknown', 1, 1))
    .prop(prop('unseen-light', 3, 1, 'campfire'))
    .prop(prop('far', 7, 4))
    .prop(prop('stone', 2, 1, 'pillar'))
    .prop(prop('other', 2, 3, 'barrel'))
    .prop(prop('light', 2, 5, 'campfire'))
    .build()
  await createCampaign(gm, { code, state: {
    sessionCode: code, campaign: 'Галерея', ruleset_id: 'dnd_5e_2014', enabled_rule_packs: ['dnd_5e_2014'],
    players: [hero], activePlayerId: hero.id, partyMemberIds: [hero.id],
    scene: { location: 'Галерея', map, cells },
    mechanics: { positions: { [hero.id]: { x: 2, y: 2 } } }, enemies: [], entities: [], messages: [], battleLog: [], state_version: 0,
  } })
  const { client: player } = await addPlayer(server, gm, code, { heroIds: [hero.id] })
  const use = (key, propId, intent = 'topple', actor = hero.id) => sendCommand(player, code, key, {
    command_type: 'OperateSceneObject', actor_id: actor, prop_id: propId, intent, approach: 'force', success: true,
  })
  const view = async () => expectStatus(await player.get(`/api/rooms/${code}`)).state.scene.map.props
  const projected = await view()
  assert.ok(projected.find(p => p.id === 'near')?.interaction?.verbs.includes('topple'))
  assert.ok(!projected.some(p => ['unknown', 'unseen-light'].includes(p.id)))
  const before = (await readJournal(server, code)).events.length
  for (const [id, intent, error] of [
    ['unknown', 'topple', 'SCENE_OBJECT_NOT_FOUND'], ['unknown', 'inspect', 'SCENE_OBJECT_NOT_FOUND'],
    ['absent', 'topple', 'SCENE_OBJECT_NOT_FOUND'],
    ['far', 'topple', 'SCENE_OBJECT_OUT_OF_REACH'], ['unreachable', 'topple', 'SCENE_OBJECT_OUT_OF_REACH'],
    ['near', 'ignite', 'SCENE_OBJECT_NO_FIRE_SOURCE'], ['stone', 'ignite', 'SCENE_OBJECT_INTENT_NOT_ALLOWED'],
  ]) {
    const response = await use('denied-' + intent + '-' + id, id, intent)
    assert.equal(response.body?.code, error, id + ' ' + JSON.stringify(response.body?.error))
    assert.equal(response.status, 400)
  }
  assert.equal((await use('foreign', 'near', 'topple', 'other-player')).status, 403)
  assert.equal((await readJournal(server, code)).events.length, before)
  const result = expectStatus(await use('success', 'near'))
  const operated = result.mechanics.find(e => e.event_type === 'SceneObjectOperated').payload
  assert.equal(operated.intent, 'topple')
  assert.equal(operated.approach, 'hand')
  assert.equal(operated.action_spent, false)
  assert.equal(result.mechanics.find(e => e.event_type === 'SceneObjectStateChanged').payload.state, 'toppled')
  assert.equal((await view()).find(p => p.id === 'near')?.state, 'toppled')
  assert.equal(expectStatus(await use('success', 'near')).idempotent_replay, true)
  assert.equal(expectStatus(await use('success', 'near', 'ignite'), 409).code, 'IDEMPOTENCY_CONFLICT')
  const after = await readJournal(server, code)
  assert.equal(after.events.filter(e => e.event_type === 'SceneObjectCheckResolved').length, 1)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.scene.map.props, after.state.scene.map.props)
})

test('Поджог требует доступного огня и расходует единственное действие в бою', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: gm } = await setupAdmin(server)
  const code = 'SCENE-FIRE'
  const { map, cells } = await tacticalMap({ width: 7, height: 6, locationId: 'hall', seed: 'fire', fill: { passable: true, revealed: true } })
    .prop({ id: 'flame', assetId: 'campfire', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
    .prop({ id: 'furniture', assetId: 'table_royal', x: 2.5, y: 3.5, footprint: [{ x: 2, y: 3 }] })
    .prop({ id: 'barrel', assetId: 'barrel', x: 1.5, y: 2.5, footprint: [{ x: 1, y: 2 }] })
    .build()
  await createCampaign(gm, { code, state: {
    sessionCode: code, campaign: 'Огонь', ruleset_id: 'dnd_5e_2014', enabled_rule_packs: ['dnd_5e_2014'],
    players: [{ id: 'hero', name: 'Игрок', character: 'Воин', level: 7, hp: 40, maxHp: 40, x: 2, y: 2 }],
    enemies: [{ id: 'raider', name: 'Налётчик', hp: 40, maxHp: 40, alive: true, x: 5, y: 4 }],
    activePlayerId: 'hero', partyMemberIds: ['hero'], scene: { turn: 1, location: 'Зал', map, cells },
    mechanics: { combat: { active: true, round: 1, active_index: 0,
      initiative: [{ actor_id: 'hero', total: 20 }, { actor_id: 'raider', total: 1 }],
      action_economy: { hero: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 } },
    } }, entities: [], messages: [], battleLog: [], state_version: 0,
  } })
  const { client: player } = await addPlayer(server, gm, code, { heroIds: ['hero'] })
  const act = (key, propId, intent) => sendCommand(player, code, key, {
    command_type: 'OperateSceneObject', actor_id: 'hero', prop_id: propId, intent,
  })
  const result = expectStatus(await act('ignite', 'furniture', 'ignite'))
  assert.equal(result.mechanics.find(e => e.event_type === 'SceneObjectOperated').payload.action_spent, true)
  assert.equal(result.mechanics.find(e => e.event_type === 'SceneObjectStateChanged').payload.state, 'burning')
  assert.equal(expectStatus(await act('ignite', 'furniture', 'ignite')).idempotent_replay, true)
  assert.equal(expectStatus(await act('spent', 'barrel', 'topple'), 400).code, 'ACTION_SPENT')
  const history = await readJournal(server, code)
  assert.equal(history.events.filter(e => e.event_type === 'SpellAreaCreated').length, 1)
})
