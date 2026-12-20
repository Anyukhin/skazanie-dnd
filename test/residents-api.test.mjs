import assert from 'node:assert/strict'
import test from 'node:test'
import { createCampaignState, normalizeCampaignState, planScene, resolveCommands, tacticalMap } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('новые жители видны после открытия поста, отвечают и сохраняются после перезапуска', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-residents-' })
  const { client: gm } = await setupAdmin(server)
  const hero = (id, character, y) => ({ id, character, name: character, x: 1, y, hp: 15, maxHp: 15, armor: 12, speed: 30, level: 3, inventory: [] })
  const players = [hero('lada', 'Лада', 1), hero('gleb', 'Глеб', 2)]
  const { state: generated } = await createCampaign(gm, { code: 'RESIDENTS', bootstrap: {
    players, world: { genre: 'фэнтези', startingLocation: 'Лесная деревня Липки', premise: 'Вальд ждёт обоз.' },
  } })
  const locals = generated.social.npcs.filter(npc => npc.tags.includes('resident'))
  assert.equal(locals.length, 2)
  assert.equal(generated.resident_policy_id, 'skazanie:residents-v1')

  // Двух реальных жителей одной деревни ставим по разные стороны границы тумана.
  // Так проверка доступности не зависит от того, где генератор поставил дома.
  const code = 'RESIDENTS-FOG'
  const locationId = generated.scene.location_id
  const scene = await tacticalMap({ width: 16, height: 16, locationId, seed: code, fill: { passable: true, revealed: true } })
    .cell(12, 12, { revealed: false })
    .prop({ id: 'hidden-work', assetId: 'workbench', x: 12.5, y: 12.5, footprint: [{ x: 12, y: 12 }] })
    .build()
  const [near, far] = locals
  far.tags = [...far.tags.filter(tag => !tag.startsWith('anchor:')), 'anchor:hidden-work']
  await createCampaign(gm, { code, state: {
    sessionCode: code, campaign: 'Окраина деревни', resident_policy_id: generated.resident_policy_id,
    players, activePlayerId: 'lada', partyMemberIds: ['lada', 'gleb'],
    scene: { ...scene, location: generated.scene.location, location_id: locationId },
    social: { npcs: [near, far] }, npc_world: { placements: [{ npc_id: near.id, location_id: locationId, x: 2, y: 1 }] },
  } })
  const { client: lada } = await addPlayer(server, gm, code, { heroIds: ['lada'] })
  const { client: gleb } = await addPlayer(server, gm, code, { heroIds: ['gleb'] })
  const room = async client => expectStatus(await client.get(`/api/rooms/${code}`)).state
  const ask = (npc, key) => lada.post('/api/narrate', {
    campaign_id: code, actor_id: 'lada', npc_id: npc.id, npc_dialogue: true, request_kind: 'action',
    action: 'Добрый день! Как работа?', idempotency_key: key,
  })
  for (const client of [lada, gleb]) {
    const view = await room(client)
    assert.ok(view.scene_npcs.some(npc => npc.id === near.id))
    const profile = view.social.npcs.find(npc => npc.id === near.id)
    assert.equal(profile.public_summary, near.public_summary)
    assert.ok(!profile.tags.some(tag => tag.startsWith('anchor:')))
    for (const key of ['known_fact_ids', 'goals', 'beliefs']) assert.ok(!(key in profile))
    for (const hidden of [far.id, far.name, far.public_summary]) assert.ok(!JSON.stringify(view).includes(hidden), hidden)
  }
  assert.equal((await ask(far, 'hidden')).body.code, 'NPC_NOT_VISIBLE')
  const dialogue = expectStatus(await ask(near, 'near'))
  const reply = dialogue.mechanics.find(event => event.event_type === 'NpcConversationRecorded')?.payload.conversation
  assert.equal(reply?.npc_id, near.id)
  assert.ok(reply.npc_reply.trim())
  expectStatus(await sendCommand(gm, code, 'discover', { command_type: 'RevealArea', cells: [{ x: 12, y: 12 }] }))
  const checkBoth = async () => {
    for (const client of [lada, gleb]) {
      const view = await room(client)
      assert.equal(view.social.npcs.filter(npc => npc.id === far.id).length, 1)
      assert.equal(view.scene_npcs.filter(npc => npc.id === far.id).length, 1)
      assert.ok(view.social.conversations.some(talk => talk.npc_reply === reply.npc_reply))
    }
  }
  await checkBoth()
  await server.restart()
  await checkBoth()
  assert.equal(expectStatus(await ask(near, 'near')).idempotent_replay, true)
})

// В Митглайде обе комнаты и двери берём из авторской карты. Рина появляется
// при открытии площади, её пост и все последующие шаги назначает сервер.
test('В полдень Рина идёт обедать через открытую дверь и возвращается к весам', { timeout: runnerTimeout(240_000) }, async t => {
  const code = 'RINA-DAY'
  const id = 'resident-rina'
  const actor = 'mirta'
  const player = { id: actor, name: 'Мирта', character: 'Мирта', hp: 30, maxHp: 30, level: 3, inventory: [] }
  let state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure', players: [player],
  }))
  const destinationLocationId = 'astohan-mittlayd'
  for (let i = 0; i < 5 && state.scene.location_id !== destinationLocationId; i++) {
    const { sceneArgs } = await planScene({ state, destinationLocationId, decision: 'Идём в Митглайд' })
    const command = { command_type: 'AdvanceScene', command_id: 'town-' + i, scene_args: sceneArgs }
    const result = await resolveCommands([command], state, { fixed: 10, context: { isAdmin: true } })
    state = await normalizeCampaignState(result.state)
  }
  assert.equal(state.scene.location_id, destinationLocationId)
  assert.ok(!state.npc_world.placements.some(p => p.npc_id === id))
  const server = await startTestServer(t, { storagePrefix: 'skazanie-rina-' })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client } = await addPlayer(server, gm, code, { heroIds: [actor] })
  const room = async () => expectStatus(await client.get('/api/rooms/' + code)).state
  const talk = key => client.post('/api/narrate', {
    campaign_id: code, actor_id: actor, npc_id: id, npc_dialogue: true, request_kind: 'action',
    action: 'Добрый день! Как работа?', idempotency_key: key,
  })
  let step = 0
  async function walk(points) {
    for (const [x, y] of points) {
      expectStatus(await sendCommand(client, code, 'move-' + step++, { command_type: 'MoveActor', actor_id: actor, to: { x, y } }))
    }
  }
  const rina = view => view.scene_npcs.find(n => n.id === id)
  const point = ({ x, y }) => ({ x, y })
  const cell = (view, p) => view.scene.cells.find(c => c.x === p.x && c.y === p.y)
  const seconds = view => {
    const time = view.mechanics.world_time
    return time.elapsed_minutes * 60 + (time.second_remainder ?? 0)
  }
  async function until(view, target) {
    const command = { command_type: 'AdvanceTime', actor_id: actor, unit: 'second', amount: target - seconds(view) }
    const tick = () => sendCommand(gm, code, 'time-' + target, command)
    expectStatus(await tick())
    if (target === 240 * 60) assert.equal(expectStatus(await tick()).idempotent_replay, true)
    const result = await room()
    assert.equal(seconds(result), target)
    return result
  }

  const table = { x: 59, y: 15 }
  const initial = await room()
  assert.equal(rina(initial), undefined)
  assert.ok(!cell(initial, table)?.revealed)
  assert.equal((await talk('fog')).body.code, 'NPC_NOT_VISIBLE')
  await walk([[44, 12], [50, 12], [45, 18], [51, 18], [55, 18], [59, 15], [60, 12], [55, 20]])
  const morning = await until(await room(), 240 * 60 - 3)
  const scales = point(rina(morning))
  assert.equal(rina(morning).activity.kind, 'trade')
  assert.ok(Math.max(Math.abs(scales.x - 45), Math.abs(scales.y - 17)) <= 2)
  assert.ok(cell(morning, table).revealed)
  const door = morning.scene.map.doors.find(d => d.x === 59 && d.y === 16 && d.dir === 's')
  assert.equal(door?.state, 'open')

  async function route(start, minute, kind) {
    let view = start
    const path = [point(rina(view))]
    for (const offset of [0, 30, 60, 90]) {
      view = await until(view, minute * 60 + offset)
      const npc = rina(view)
      if (!offset) assert.equal(npc.activity.kind, kind)
      if (npc.x === path.at(-1).x && npc.y === path.at(-1).y) continue
      assert.deepEqual(npc.recent_path[0], path.at(-1))
      assert.deepEqual(npc.recent_path.at(-1), point(npc))
      for (const p of npc.recent_path.slice(1)) {
        const last = path.at(-1)
        assert.equal(Math.abs(p.x - last.x) + Math.abs(p.y - last.y), 1)
        assert.ok(cell(start, p)?.revealed, 'маршрут не открывает туман')
        assert.notEqual(cell(view, p).type, 'wall')
        path.push(p)
      }
    }
    const ordered = kind === 'walk' ? path : path.reverse()
    assert.ok(ordered.some((p, i) => p.x === 59 && p.y === 17 && ordered[i + 1]?.x === 59 && ordered[i + 1]?.y === 16))
    return view
  }
  const lunch = await route(morning, 240, 'walk')
  assert.deepEqual(point(rina(lunch)), table)
  assert.equal(rina(lunch).activity.text, 'Обедает')
  await server.restart()
  assert.deepEqual(rina(await room()), rina(lunch))

  await walk([[51, 18], [scales.x, scales.y]])
  assert.equal((await talk('old-post')).body.code, 'NPC_TOO_FAR')
  await walk([[51, 18], [55, 18], [59, 16]])
  const answer = expectStatus(await talk('at-lunch'))
  const reply = answer.mechanics.find(e => e.event_type === 'NpcConversationRecorded')?.payload.conversation
  assert.equal(reply?.npc_id, id)
  assert.ok(reply.npc_reply.trim())
  await walk([[55, 20]])
  const afternoon = await until(await room(), 360 * 60 - 3)
  assert.deepEqual(point(rina(afternoon)), table)
  const work = await route(afternoon, 360, 'return')
  assert.deepEqual(point(rina(work)), { x: 45, y: 16 })
  assert.equal(rina(work).activity.kind, 'trade')
  const head = await readJournal(server, code)
  await server.restart()
  assert.equal(expectStatus(await talk('at-lunch')).idempotent_replay, true)
  assert.deepEqual(rina(await room()), rina(work))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.state_version, head.state_version)
  assert.deepEqual(replay.state.npc_world.placements, head.state.npc_world.placements)
  assert.deepEqual(replay.state.mechanics.world_time, head.state.mechanics.world_time)
  assert.deepEqual(replay.state.social.conversations, head.state.social.conversations)
})
