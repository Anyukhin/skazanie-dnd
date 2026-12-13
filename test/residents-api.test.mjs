import assert from 'node:assert/strict'
import test from 'node:test'
import { tacticalMap } from './kit/fixtures.mjs'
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
