// Бой с Аресом требует единогласного решения. Семь остальных мирных лиц
// сохраняют защиту, а нападение при свидетелях по-прежнему влечёт розыск.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, planScene, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { palaceFixture } from './shared-npc-consequence-fixture.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const CODE = 'PROTECTED-KING'
const ARES = 'astohan-ares'
const IVARA = 'astohan-ivara'
const HERO = {
  id: 'boren', character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30, armor: 16,
  abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 }, inventory: [],
  attackBonus: 5, damageDice: 8, damageBonus: 3, damageType: 'slashing', attackRange: 5,
}
const DICE = { format: 'skazanie.test-dice/1', rules: [{ actor: '^boren$', sides: 20, value: 10 }] }

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const refusalCode = (response) => response.body?.code ?? response.body?.error?.code ?? response.body?.refusal?.code ?? ''
const INVESTIGATION = 'quest:astohan-independent-investigation'

async function crownCampaign(t, code) {
  const fighter = { ...HERO, level: 7, hp: 64, maxHp: 64, speed: 30, abilities: { ...HERO.abilities, str: 18, dex: 16, cha: 16 } }
  const state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: [fighter], campaignMode: 'adventure',
  }))
  const dice = { rules: [{ actor: '^boren$', value: 'max' }, { value: 'min' }] }
  const server = await startTestServer(t, { storagePrefix: 'skazanie-ares-', dice })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['boren'], name: 'Борен' })
  const room = async () => expectStatus(await client.get(`/api/rooms/${code}`)).state
  const send = (key, command) => sendCommand(client, code, key, { actor_id: 'boren', ...command })
  const vote = async (card, choice, key) => expectStatus(await client.post(`/api/campaigns/${code}/party-decisions/${card.id}/votes`, {
    actor_id: 'boren', option_id: choice, idempotency_key: key,
  }))
  return { client, server, dice, room, send, vote }
}

test('Отказ от службы открывает самостоятельную цель только после явного голоса', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'ARES-MISSION'
  const { client, server, dice, room, send, vote } = await crownCampaign(t, code)
  const opening = await room()
  const mission = opening.worldMemory.quests.find((quest) => quest.id.startsWith('quest-') && quest.status === 'active')
  assert.ok(mission)
  const request = async (key) => expectStatus(await client.post(`/api/campaigns/${code}/quests/abandon`, {
    actor_id: 'boren', quest_id: mission.id, idempotency_key: key,
  }))
  await request('propose-1')
  await vote((await room()).agentInteraction, 'keep', 'keep')
  assert.equal((await room()).scene.objective, opening.scene.objective)
  await request('propose-2')
  await vote((await room()).agentInteraction, 'abandon', 'abandon')
  const independent = await room()
  const current = (state) => state.worldMemory.quests.find((quest) => quest.id === INVESTIGATION)
  assert.match(independent.scene.objective, /Орена Фаля/u)
  assert.equal(current(independent)?.status, 'active')
  assert.equal(current(independent).objectives[0], independent.scene.objective)
  assert.equal(independent.worldMemory.quests.find((q) => q.id === mission.id)?.status, 'abandoned')
  assert.equal(independent.worldMemory.quests.find((q) => q.id === 'quest:astohan-crown-report')?.status, 'offered')
  assert.equal(independent.mechanics.combat.active, false)
  const choose = (option_id) => send(option_id, { command_type: 'ChooseDialogueOption', npc_id: 'astohan-oren', option_id })
  expectStatus(await choose('campaign-roster'))
  expectStatus(await choose('journal'))
  const informed = await room()
  assert.match(informed.scene.objective, /Гедрика Сола/u)
  assert.equal(current(informed).objectives[0], informed.scene.objective)
  const before = await readJournal(server, code)
  assert.equal(ofType(before.events, 'QuestResolved').filter((event) => event.payload.quest_id === mission.id).length, 1)
  for (const kind of ['CombatStarted', 'ScenarioPurseReceived', 'NpcDied']) assert.equal(ofType(before.events, kind).length, 0)
  await server.restart({ dice })
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.worldMemory.quests, before.state.worldMemory.quests)
  assert.equal(replay.state.scene.objective, before.state.scene.objective)
  assert.equal((await room()).scene.objective, informed.scene.objective)

  // Переводим отряд между настоящими карточками мест. Возвращение не
  // выдаёт снова поручение короля. На транзитной остановке важен маршрут.
  let state = replay.state
  for (const [index, destination] of ['astohan-ash-watch', 'astohan-stormberg'].entries()) {
    const { sceneArgs } = await planScene({ state, decision: `Идём в ${destination}`, destinationLocationId: destination })
    const result = await resolveCommands([{ command_type: 'AdvanceScene', command_id: `independent-trip-${index}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })
    state = await normalizeCampaignState(result.state)
    assert.equal(state.scene.location_id, destination)
    assert.equal(current(state).status, 'active')
  }
  assert.equal(state.scene.objective, informed.scene.objective)
  assert.equal(state.adventure.currentHook, informed.scene.objective)
})

test('Даже один игрок подтверждает вражду отдельно. Бой и его последствия воспроизводятся', { timeout: runnerTimeout(300_000) }, async (t) => {
  const code = 'ARES-CONFLICT'
  const { server, dice, room, send, vote } = await crownCampaign(t, code)
  const command = { command_type: 'AttackNpc', npc_id: ARES }
  const opening = await room()
  const first = expectStatus(await send('ask', command))
  assert.deepEqual(first.mechanics.map((event) => event.event_type), ['PartyDecisionOpened'])
  const proposed = await room()
  assert.equal(proposed.mechanics.combat.active, false)
  assert.equal(proposed.agentInteraction.requiredVotes, 1)
  assert.equal(proposed.scene.objective, opening.scene.objective)
  assert.equal(expectStatus(await send('ask', command)).idempotent_replay, true)
  assert.equal((await send('ask', { ...command, npc_id: IVARA })).status, 409)
  await vote(proposed.agentInteraction, 'decline', 'decline')
  const pass = await room()
  assert.equal(pass.mechanics.combat.active, false)
  assert.equal(pass.scene.objective, opening.scene.objective)
  assert.ok(!pass.agentInteraction)
  assert.ok(!pass.worldMemory.quests.some((quest) => quest.id === INVESTIGATION))
  const second = expectStatus(await send('ask-again', command))
  assert.deepEqual(second.mechanics.map((event) => event.event_type), ['PartyDecisionOpened'])
  const card = (await room()).agentInteraction
  await server.restart({ dice })
  assert.equal((await room()).agentInteraction.id, card.id)
  await vote(card, 'accept', 'accept')
  const inCombat = await room()
  assert.equal(inCombat.mechanics.combat.active, true)
  assert.deepEqual(inCombat.enemies.map((npc) => npc.id), [ARES], 'Ивара и Орен остаются мирными лицами')
  const journal = await readJournal(server, code)
  assert.equal(ofType(journal.events, 'DamageApplied').length, 0, 'голосование само не наносит урон')
  assert.equal(ofType(journal.events, 'CombatStarted').length, 1)
  assert.equal(ofType(journal.events, 'EncounterCreated').length, 1)
  assert.equal(journal.state.npc_world.vitals[ARES].alive, true)
  assert.equal(journal.state.world_offices.offices[0].holder_npc_id, ARES)
  assert.equal(journal.state.worldMemory.quests.find((quest) => quest.id === INVESTIGATION)?.status, 'active')
  assert.match(inCombat.scene.objective, /Орена Фаля/u)
  assert.ok(!inCombat.agentInteraction)
  await server.restart({ dice })
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.worldMemory.quests, journal.state.worldMemory.quests)
  assert.equal(replay.state.scene.objective, journal.state.scene.objective)
  assert.equal(replay.state.mechanics.combat.active, true)
  assert.equal(ofType(replay.events, 'CombatStarted').length, 1)
})

test('Ивара под защитой сюжета. Побои при свидетелях влекут розыск', { timeout: runnerTimeout(240_000) }, async (t) => {
  const opening = await normalizeCampaignState(await createCampaignState({ code: CODE, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: [HERO], campaignMode: 'adventure' }))
  assert.equal(opening.scene.location_id, 'astohan-stormberg')
  const server = await startTestServer(t, { storagePrefix: 'skazanie-protected-npc-', dice: DICE })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code: CODE, state: { ...opening, locationMaps: undefined, messages: [], battleLog: [] } })
  const { client: player } = await addPlayer(server, admin, CODE, { heroIds: ['boren'], email: 'protected-boren@example.test', name: 'Борен' })
  const narrate = (action, key) => player.post('/api/narrate', { campaignId: CODE, actor_id: 'boren', action, idempotency_key: key })

  await t.test('в комнате предложение боя доступно только с Аресом', async () => {
    const room = expectStatus(await player.get(`/api/rooms/${CODE}`))
    const npcs = room.scene_npcs ?? room.state?.scene_npcs ?? []
    assert.equal(npcs.find((npc) => npc.id === ARES)?.can_start_combat, true)
    assert.notEqual(npcs.find((npc) => npc.id === IVARA)?.can_start_combat, true)
  })

  let assaultBody
  await t.test('«бью маршала Ивару» — нападение со свидетелями и сразу розыск', async () => {
    assaultBody = expectStatus(await narrate('Бью маршала Ивару кулаком в лицо', 'assault-marshal'))
    const events = assaultBody.mechanics ?? assaultBody.visible_state_changes ?? []
    const assaulted = ofType(events, 'NpcAssaulted')
    assert.equal(assaulted.length, 1, JSON.stringify(events.map((event) => event.event_type)))
    assert.equal(assaulted[0].payload.npc_id, IVARA)
    assert.equal(assaulted[0].payload.policy_id, 'skazanie:npc-assault-v2')
    for (const kind of ['CombatStarted', 'EncounterCreated', 'DamageApplied', 'NpcHarmed']) assert.equal(ofType(events, kind).length, 0, kind)
    assert.match(String(assaultBody.narration), /Отряд в розыске/u, String(assaultBody.narration))
    const journal = await readJournal(server, CODE)
    assert.notEqual(journal.state.mechanics?.combat?.active, true, 'бой не начат')
    const crimes = journal.state.law?.crimes ?? []
    assert.equal(crimes.length, 1, JSON.stringify(journal.state.law))
    assert.equal(crimes[0].points, 2, 'нападение при свидетелях стоит порога первой ступени')
    const room = expectStatus(await player.get(`/api/rooms/${CODE}`))
    assert.ok((room.state.law?.signs ?? []).length > 0, `игрок видит признаки розыска: ${JSON.stringify(room.state.law)}`)
  })

  await t.test('повтор ключа — тот же коммит, второго нападения нет', async () => {
    const before = (await readJournal(server, CODE)).events.length
    const again = expectStatus(await narrate('Бью маршала Ивару кулаком в лицо', 'assault-marshal'))
    assert.equal((await readJournal(server, CODE)).events.length, before)
    assert.equal(String(again.narration), String(assaultBody.narration))
  })

  await t.test('команда AttackNpc, встреча ведущего и удар-открытие по маршалу — отказ', async () => {
    const before = (await readJournal(server, CODE)).events.length
    const attack = await sendCommand(player, CODE, 'attack-marshal', { command_type: 'AttackNpc', actor_id: 'boren', npc_id: IVARA })
    assert.ok(attack.status >= 400, attack.text)
    assert.equal(refusalCode(attack), 'SCENARIO_NPC_PROTECTED', attack.text)
    const strike = await sendCommand(player, CODE, 'strike-marshal', { command_type: 'MakeAttack', actor_id: 'boren', target_id: IVARA })
    assert.ok(strike.status >= 400, strike.text)
    assert.equal(refusalCode(strike), 'SCENARIO_NPC_PROTECTED', strike.text)
    const version = (await readJournal(server, CODE)).current_state_version
    const encounter = await admin.post(`/api/campaigns/${CODE}/encounters/assemble`, { npc_id: IVARA, theme: 'raiders', difficulty: 'medium', seed: 'protected-marshal', idempotency_key: 'encounter-marshal', expected_state_version: version })
    // Маршрут ведущего NPC в запросе не принимает вовсе; `CreateEncounter`
    // с `npc_id` от ведущего и Режиссёра отвергает движок
    // (`sk-rules/tests/protected_npc.rs`).
    assert.ok(encounter.status >= 400, encounter.text)
    assert.ok(['SCENARIO_NPC_PROTECTED', 'UNEXPECTED_ENCOUNTER_FIELD'].includes(refusalCode(encounter)), encounter.text)
    assert.equal((await readJournal(server, CODE)).events.length, before, 'отказы ничего не пишут')
  })

  await t.test('«начинаю драку с архивистом» — тоже нападение, а не бой', async () => {
    const body = expectStatus(await narrate('Начинаю драку с Ореном Фалем', 'assault-archivist'))
    const events = body.mechanics ?? body.visible_state_changes ?? []
    assert.equal(ofType(events, 'NpcAssaulted')[0]?.payload.npc_id, 'astohan-oren', JSON.stringify(events.map((event) => event.event_type)))
    assert.equal(ofType(events, 'CombatStarted').length, 0)
  })

  await t.test('перезапуск: розыск и журнал на месте', async () => {
    const before = await readJournal(server, CODE)
    await server.restart()
    const after = await readJournal(server, CODE)
    assert.ok(after.current_state_version >= before.current_state_version)
    assert.equal(ofType(after.events, 'NpcAssaulted').length, ofType(before.events, 'NpcAssaulted').length)
    assert.deepEqual(after.state.law, before.state.law)
  })

  await t.test('стража встречает отряд при следующем входе в город', async () => {
    let state = (await readJournal(server, CODE)).state
    for (const [index, destination] of ['astohan-ash-watch', 'astohan-stormberg'].entries()) {
      const { sceneArgs } = await planScene({ state, decision: `Идём в ${destination}`, destinationLocationId: destination })
      const result = await resolveCommands([{ command_type: 'AdvanceScene', command_id: `guard-hop-${index}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })
      state = await normalizeCampaignState(result.state)
    }
    assert.equal(state.scene.location_id, 'astohan-stormberg')
    assert.ok(state.law?.encounter, `стража у ворот: ${JSON.stringify(state.law)}`)
    assert.ok(state.law.encounter.level >= 1)
  })
})

/** Тронный зал в бою: рядом с королём — налётчик, инициатива брошена. */
async function palaceInCombat(campaignMode) {
  const fixture = await palaceFixture({ kingHp: 20, witnesses: false, campaignMode })
  const state = fixture.state
  const taken = new Set([...state.npc_world.placements.map((entry) => `${entry.x}:${entry.y}`), `${fixture.casterPoint.x}:${fixture.casterPoint.y}`])
  const cell = state.scene.cells.find((entry) => entry.type === 'floor' && Math.max(Math.abs(entry.x - fixture.kingPoint.x), Math.abs(entry.y - fixture.kingPoint.y)) === 1 && !taken.has(`${entry.x}:${entry.y}`))
  assert.ok(cell, 'у короля есть свободная клетка')
  state.enemies = [{ id: 'palace-raider', name: 'Налётчик', hp: 11, maxHp: 11, armor: 12, speed: 30, attackBonus: 3, damageDice: 6, damageBonus: 1, abilities: { str: 12, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, x: cell.x, y: cell.y, alive: true }]
  const started = await resolveCommands([{ command_type: 'StartCombat', command_id: 'palace-combat' }], await normalizeCampaignState(state), { dice: [20, 1, 1, 1], context: { isAdmin: true } })
  assert.equal(started.state.mechanics.combat.active, true)
  return { fixture, state: started.state }
}

test('огненный шар в бою по тронному залу с королём — отказ без расхода ячейки; в вольной кампании — как прежде', { timeout: runnerTimeout(120_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-protected-fireball-' })
  const { client: admin } = await setupAdmin(server)
  for (const [code, campaignMode] of [['PROTECTED-FIREBALL', 'adventure'], ['FREE-FIREBALL', 'persistent']]) {
    const { fixture, state } = await palaceInCombat(campaignMode)
    await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
    const { client: owner } = await addPlayer(server, admin, code, { heroIds: [fixture.heroId], email: `${code.toLowerCase()}@example.test`, name: 'Испытатель' })
    const before = await readJournal(server, code)
    const cast = await sendCommand(owner, code, `${code}-fireball`, { command_type: 'CastSpell', actor_id: fixture.heroId, spell_id: 'fireball', to: fixture.kingPoint })
    if (campaignMode === 'adventure') {
      assert.ok(cast.status >= 400, cast.text)
      assert.equal(refusalCode(cast), 'SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED', cast.text)
      const after = await readJournal(server, code)
      assert.equal(after.events.length, before.events.length, 'ни ячейки, ни урона')
    } else {
      assert.equal(cast.status, 200, cast.text)
      assert.equal(ofType(cast.body.mechanics, 'SpellCast').length, 1, 'вне сценария шар летит, как прежде')
    }
  }
})
