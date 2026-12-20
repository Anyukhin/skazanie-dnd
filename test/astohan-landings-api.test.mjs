import assert from 'node:assert/strict'
import test from 'node:test'
import { createCampaignState, planScene, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const castle = 'astohan-stormberg'
const tower = 'astohan-lomar-tower'
const stair = tower + ':stairs-to-upper-floor'
const gate = 'stormberg:south-gate'
const players = [
  { id: 'lada', character: 'Лада', characterClass: 'barbarian', level: 7, hp: 68, maxHp: 68, inventory: [] },
  { id: 'gleb', character: 'Глеб', characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] },
]

async function start(t, location) {
  const code = location === castle ? 'CASTLE-LANDINGS' : 'TOWER-LANDINGS'
  let state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players })
  for (const destinationLocationId of location === castle ? [] : ['astohan-mirror-lake', 'astohan-wild-forest', tower]) {
    const { sceneArgs } = await planScene({ state, destinationLocationId, decision: 'Идём в ' + destinationLocationId })
    state = (await resolveCommands([{ command_type: 'AdvanceScene', command_id: 'travel-' + destinationLocationId, scene_args: sceneArgs }], state, {
      fixed: 10, context: { isAdmin: true },
    })).state
  }
  assert.equal(state.scene.location_id, location)
  assert.ok(!state.scene.map.props.some(p => p.transition), 'исходная карта старой партии без переходов')
  const server = await startTestServer(t, { storagePrefix: 'skazanie-landings-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client: a } = await addPlayer(server, admin, code, { heroIds: ['lada'] })
  const { client: b } = await addPlayer(server, admin, code, { heroIds: ['gleb'] })
  let seq = 0
  const room = async (client = a) => expectStatus(await client.get('/api/rooms/' + code)).state
  const command = (cmd, key = 'command-' + ++seq) => sendCommand(a, code, key, { actor_id: 'lada', ...cmd })
  const move = async (x, y) => expectStatus(await command({ command_type: 'MoveActor', to: { x, y } }))
  const passage = (prop_id, key) => command({ command_type: 'UseLevelTransition', prop_id }, key)
  const expected = {
    '-1': ['Тора Норд', 'Лут', 'Кая Винт', 'Нес'],
    '-2': ['Эльза', 'Тим', 'Бор', 'Лея', 'Финн', 'Инга', 'Рой', 'Герд'],
    1: ['Вента', 'Ольм'],
    2: ['Астри', 'Тенн'],
  }
  async function check(level) {
    for (const client of [a, b]) {
      const current = await room(client)
      assert.equal(current.scene.location_id, location)
      assert.equal(current.scene.level?.index ?? 0, level)
      assert.ok(!current.agentInteraction)
      assert.equal(current.levelEntities, undefined)
      if (level) {
        const here = current.scene_npcs ?? []
        assert.ok(here.length >= 2, JSON.stringify({ level, here }))
        assert.equal(new Set(here.map(npc => npc.id)).size, here.length)
        for (const npc of here) {
          assert.ok(expected[level].includes(npc.name), npc.name)
          assert.ok(npc.role && npc.activity?.kind, npc.name)
          const profile = current.social.npcs.find(n => n.id === npc.id)
          assert.ok(profile)
          assert.ok(!profile.goals && !profile.known_fact_ids)
        }
        assert.ok(current.social.npcs.filter(n => n.id.startsWith('resident-')).every(n => here.some(post => post.id === n.id)))
        assert.deepEqual(Object.keys(current.scene_dialogues ?? {}), [])
        assert.notDeepEqual(current.mechanics.positions.lada, current.mechanics.positions.gleb)
      }
    }
  }
  async function travel(prop_id, level, decline = false) {
    const before = await room()
    assert.ok(before.scene.map.props.some(p => p.id === prop_id && p.transition?.toLevel === level), prop_id)
    const key = 'passage-' + ++seq
    if (decline) {
      expectStatus(await a.post('/api/narrate', {
        campaign_id: code, actor_id: 'lada', action: 'Иду в южный двор', idempotency_key: key,
      }))
    } else {
      expectStatus(await passage(prop_id, key))
    }
    const decision = (await room(b)).agentInteraction
    assert.equal(decision?.levelTransition?.propId, prop_id)
    const vote = (client, id, option_id) => client.post('/api/campaigns/' + code + '/party-decisions/' + decision.id + '/votes', {
      actor_id: id, option_id, idempotency_key: key + '-' + id,
    })
    expectStatus(await vote(a, 'lada', 'accept'))
    assert.equal((await room()).scene.level?.index, before.scene.level?.index)
    expectStatus(await vote(b, 'gleb', decline ? 'decline' : 'accept'))
    if (decline) {
      await check(before.scene.level?.index ?? 0)
      return
    }
    await check(level)
    assert.equal(expectStatus(await passage(prop_id, key)).idempotent_replay, true)
    await check(level)
  }
  async function replay() {
    const saved = await readJournal(server, code)
    const full = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(full.state.scene, saved.state.scene)
    assert.deepEqual(full.state.npc_world, saved.state.npc_world)
    assert.deepEqual(full.state.social, saved.state.social)
    const arrivals = full.events.filter(e => e.event_type === 'NpcSocialProfileUpserted').map(e => e.payload.npc.name)
    const locals = (location === castle ? [-1, -2] : [1, 2]).flatMap(level => expected[level])
    assert.deepEqual(arrivals.sort(), locals.sort())
    const ground = await room()
    assert.ok(ground.scene_npcs.every(n => !locals.includes(n.name)))
    assert.ok(ground.social.npcs.every(n => !locals.includes(n.name)))
    assert.deepEqual(full.state.mechanics.positions, saved.state.mechanics.positions)
    assert.equal(full.events.filter(e => e.event_type === 'MapLevelChanged').length, 4)
    assert.ok(!full.events.some(e => ['ScenarioLineResolved', 'SceneAdvanced', 'QuestAccepted'].includes(e.event_type)))
  }
  const pair = ids => a.post('/api/rooms/' + code + '/ambient', { actor_id: 'lada', npc_ids: ids, pair: true })
  const ask = npc_id => a.post('/api/narrate', {
    campaign_id: code, actor_id: 'lada', npc_id, npc_dialogue: true, request_kind: 'action',
    action: 'Добрый вечер! Как работа?', idempotency_key: 'talk-' + ++seq,
  })
  return { room, move, travel, command, passage, replay, server, code, pair, ask }
}

test('Двор, порт и «Семь узлов» открываются всей группе только по решению игроков', { timeout: runnerTimeout(180_000) }, async t => {
  const { room, move, travel, command, passage, replay, server, code, pair, ask } = await start(t, castle)
  const before = await room()
  assert.ok(before.scene_npcs.some(n => n.id === 'astohan-ares'))
  assert.ok(!before.scene.map.props.some(p => p.id === gate))
  expectStatus(await passage(gate), 400)
  await move(11, 15)
  const atGate = (await readJournal(server, code)).state
  atGate.mechanics.combat = { active: true, round: 1, active_index: 0, initiative: [{ actor_id: 'lada', total: 19 }, { actor_id: 'gleb', total: 8 }] }
  await assert.rejects(resolveCommands([{
    command_type: 'UseLevelTransition', actor_id: 'lada', command_id: 'fight', prop_id: gate,
  }], atGate, { fixed: 10 }), { code: 'LEVEL_TRANSITION_IN_COMBAT' })
  expectStatus(await command({ command_type: 'UseLevelTransition', actor_id: 'gleb', prop_id: gate }), 403)
  await travel(gate, -1, true)
  await travel(gate, -1)
  assert.ok((await room()).scene.cells.some(cell => !cell.revealed))
  expectStatus(await command({ command_type: 'ChooseDialogueOption', npc_id: 'astohan-ares', option_id: 'task' }), 400)
  await move(5, 12)
  await move(1, 3)
  await travel('stormberg:tavern', -2)
  const sailors = ['resident-knots-fin', 'resident-knots-ina']
  assert.equal(expectStatus(await pair(sailors)).lines.length, 2)
  await move(6, 7)
  const reply = expectStatus(await ask(sailors[1]))
  assert.ok(reply.mechanics.some(e => e.event_type === 'NpcConversationRecorded' && e.payload.conversation.npc_id === sailors[1]))
  await move(6, 4)
  const guests = (await room()).scene_npcs
  assert.deepEqual(guests.map(n => n.name).sort(), ['Эльза', 'Тим', 'Бор', 'Лея', 'Финн', 'Инга', 'Рой', 'Герд'].sort())
  assert.equal(guests.find(n => n.name === 'Эльза').role, 'хозяйка таверны')
  expectStatus(await command({ command_type: 'MoveActor', to: { x: 3, y: 3 } }), 400)
  await move(5, 11)
  await travel('stormberg:court', -1)
  assert.deepEqual(expectStatus(await pair(sailors)).lines, [])
  assert.equal((await ask(sailors[1])).body.code, 'NPC_NOT_VISIBLE')
  await move(5, 1)
  await travel('stormberg:castle', 0)
  const after = await room()
  assert.ok(after.scene_npcs.some(n => n.id === 'astohan-ares'))
  assert.ok(!after.scene.map.props.some(p => p.id === 'east-chest'))
  await replay()
})

test('Из башни Ломара можно подняться в обсерваторию и вернуться без смены сюжетной сцены', { timeout: runnerTimeout(180_000) }, async t => {
  const { room, move, travel, command, replay } = await start(t, tower)
  await move(30, 35)
  expectStatus(await command({ command_type: 'OperateDoor', door_id: tower + ':door-8', intent: 'open' }))
  await move(30, 29)
  await travel(stair, 1)
  await move(5, 3)
  await travel('lomar:dome', 2)
  await move(4, 7)
  await move(4, 2)
  await travel('lomar:gallery', 1)
  await move(5, 8)
  await travel('lomar:ground', 0)
  assert.equal((await room()).scene.map.doors.find(d => d.id === tower + ':door-8').state, 'open')
  await replay()
})
