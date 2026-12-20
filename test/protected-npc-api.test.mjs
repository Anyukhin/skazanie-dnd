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
  const fighter = {
    ...HERO, role: 'Воин · ур. 7', level: 7, hp: 64, maxHp: 64, speed: 30, armor: 18, species: 'Человек', background: 'Солдат',
    abilities: { str: 18, dex: 16, con: 16, int: 10, wis: 12, cha: 16 }, attackBonus: 7, damageBonus: 4,
  }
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
  return { client, admin, server, dice, room, send, vote }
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

test('Отказ в лагере закрывает оставшееся в первой главе поручение короля', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'ARES-ROAD'
  const { client, room, vote, server } = await crownCampaign(t, code)
  expectStatus(await client.post('/api/narrate', {
    campaignId: code, actor_id: 'boren', idempotency_key: 'camp',
    action: '[ГЛОБАЛЬНАЯ КАРТА] [destination_location_id=astohan-quiet-watch-camp] Отряд предлагает отправиться из «Штормберг» в «Лагерь Тихой Стражи».',
  }))
  const away = await room()
  assert.equal(away.scene.location_id, 'astohan-quiet-watch-camp')
  const mission = away.worldMemory.quests.find((quest) => quest.id.startsWith('quest-') && quest.status === 'active')
  expectStatus(await client.post(`/api/campaigns/${code}/quests/abandon`, {
    actor_id: 'boren', quest_id: mission.id, idempotency_key: 'propose',
  }))
  await vote((await room()).agentInteraction, 'abandon', 'approve')
  const journal = await readJournal(server, code, { useSnapshots: false })
  const quests = journal.state.worldMemory.quests
  assert.equal(quests.find((q) => q.id === 'quest:chapter:1').status, 'abandoned')
  assert.equal(quests.find((q) => q.id === INVESTIGATION).status, 'active')
  assert.ok(!quests.some((q) => q.status === 'active' && q.title.includes('Получить поручение Ареса')))
  assert.equal(journal.state.scene.location_id, away.scene.location_id)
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

// На седьмом раунде у Ареса 48 из 168 ОЗ. Код кампании задаёт
// детерминированную проверку морали без модели. Исход записывает сам бой.
async function playCourtBattle(t, code) {
  const game = await crownCampaign(t, code)
  const { room, send, vote, server } = game
  expectStatus(await send('open', { command_type: 'AttackNpc', npc_id: ARES }))
  await vote((await room()).agentInteraction, 'accept', 'accept')
  assert.equal((await readJournal(server, code)).state.npc_world.vitals[ARES].hp, 168)
  // Арес тратит первый ход на сближение.
  expectStatus(await send('wait', { command_type: 'EndTurn' }))
  for (let turn = 1; turn <= 12; turn++) {
    const combat = (await room()).mechanics.combat
    if (!combat.active) break
    if (combat.reaction_window) {
      expectStatus(await send('reaction', { command_type: 'UseCombatAction', action_id: 'decline-reaction' }))
      continue
    }
    expectStatus(await send(`hit-${turn}`, { command_type: 'MakeAttack', target_id: ARES }))
    if (!(await room()).mechanics.combat.active) break
    expectStatus(await send(`end-${turn}`, { command_type: 'EndTurn' }))
  }
  const journal = await readJournal(server, code)
  assert.equal(journal.state.mechanics.combat.active, false)
  assert.equal(ofType(journal.events, 'CombatStarted').length, 1)
  assert.equal(ofType(journal.events, 'EncounterEnded').length, 1)
  assert.equal(ofType(journal.events, 'CampaignCompleted').length, 0)
  assert.equal(journal.state.worldMemory.quests.find((quest) => quest.id === INVESTIGATION)?.status, 'active')
  assert.equal(journal.state.worldMemory.quests.find((quest) => quest.responsibility?.npc_id === ARES)?.status, 'failed')
  assert.equal(journal.state.worldMemory.facts.filter((fact) => fact.id === 'fact:astohan-crown-conflict').length, 1)
  return { ...game, journal }
}

test('Гибель Ареса оставляет архив доступным. Корона переходит Иваре только через сутки', { timeout: runnerTimeout(360_000) }, async (t) => {
  const code = 'ARES-PATH-2'
  const { server, room, send, journal, dice, admin } = await playCourtBattle(t, code)
  const office = (state) => state.world_offices.offices.find((office) => office.id === 'office:astohan-crown')
  assert.deepEqual(ofType(journal.events, 'NpcDied').map((event) => event.payload.npc_id), [ARES])
  assert.equal(office(journal.state).status, 'vacant')
  assert.equal(office(journal.state).holder_npc_id, null)
  const deadline = office(journal.state).pending.due_at_minutes
  assert.equal(deadline - office(journal.state).pending.vacated_at_minutes, 1_440)
  const reply = await send('talk', { command_type: 'ChooseDialogueOption', npc_id: ARES, option_id: 'task' })
  assert.equal(refusalCode(reply), 'DIALOGUE_NPC_ABSENT')
  assert.ok(!(await room()).scene_dialogues?.[ARES])
  for (const option_id of ['campaign-roster', 'journal']) {
    expectStatus(await send(option_id, { command_type: 'ChooseDialogueOption', npc_id: 'astohan-oren', option_id }))
  }
  assert.match((await room()).scene.objective, /Гедрика Сола/u)
  const advance = (key, amount) => sendCommand(admin, code, key, { command_type: 'AdvanceTime', actor_id: 'boren', amount, unit: 'minute' })
  const now = (await readJournal(server, code)).state.mechanics.world_time.elapsed_minutes
  expectStatus(await advance('eve', deadline - now - 1))
  assert.equal(office((await readJournal(server, code)).state).status, 'vacant')
  await server.restart({ dice })
  expectStatus(await advance('succession', 1))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(office(replay.state).holder_npc_id, IVARA)
  assert.equal(ofType(replay.events, 'NpcDied').length, 1)
  assert.equal(replay.state.npc_world.vitals[ARES].alive, false)
  assert.match(replay.state.scene.objective, /Гедрика Сола/u)
})

test('Пленный Арес жив. Для казни требуется новое единогласное решение', { timeout: runnerTimeout(360_000) }, async (t) => {
  const code = 'ARES-PATH-1'
  const { server, room, send, vote, journal, dice, admin } = await playCourtBattle(t, code)
  const captive = journal.state.captives.captives.find((entry) => entry.npc_id === ARES)
  assert.equal(captive.status, 'held')
  assert.equal(journal.state.npc_world.vitals[ARES].alive, true)
  assert.equal(ofType(journal.events, 'OfficeVacated').length, 0)
  const execute = { command_type: 'ExecuteCaptive', captive_id: captive.id }
  const first = expectStatus(await send('propose-execution', execute))
  assert.deepEqual(first.mechanics.map((event) => event.event_type), ['PartyDecisionOpened'])
  const card = (await room()).agentInteraction
  assert.match(card.title, /Казнить/u)
  const impersonation = await admin.post(`/api/campaigns/${code}/party-decisions/${card.id}/votes`, {
    actor_id: 'boren', option_id: 'accept', idempotency_key: 'admin-vote',
  })
  expectStatus(impersonation, 403)
  assert.deepEqual((await room()).agentInteraction.votes, {})
  await vote(card, 'decline', 'spare')
  const spared = await readJournal(server, code)
  assert.equal(ofType(spared.events, 'NpcDied').length, 0)
  assert.equal(spared.state.captives.captives.find((entry) => entry.id === captive.id)?.status, 'held')
  expectStatus(await send('ask-again', execute))
  await server.restart({ dice })
  await vote((await room()).agentInteraction, 'accept', 'confirm-execution')
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(ofType(replay.events, 'CaptiveExecuted').length, 1)
  assert.deepEqual(ofType(replay.events, 'NpcDied').map((event) => event.payload.npc_id), [ARES])
  assert.equal(ofType(replay.events, 'CombatStarted').length, 1)
  assert.equal(ofType(replay.events, 'OfficeVacated').length, 1)
  assert.equal(replay.state.worldMemory.quests.find((quest) => quest.id === INVESTIGATION)?.status, 'active')
})

test('Бегство Ареса закрывает аудиенцию и сохраняет за ним корону', { timeout: runnerTimeout(360_000) }, async (t) => {
  const code = 'ARES-PATH'
  const { server, room, send, journal, dice } = await playCourtBattle(t, code)
  assert.ok(ofType(journal.events, 'ConditionAdded').some((event) => event.payload.condition === 'fled' && event.target_ids.includes(ARES)))
  assert.equal(ofType(journal.events, 'NpcDied').length, 0)
  assert.equal(ofType(journal.events, 'CaptiveTaken').length, 0)
  assert.equal(ofType(journal.events, 'OfficeVacated').length, 0)
  await server.restart({ dice })
  assert.ok(!(await room()).scene_dialogues?.[ARES])
  const reply = await send('talk', { command_type: 'ChooseDialogueOption', npc_id: ARES, option_id: 'task' })
  assert.equal(refusalCode(reply), 'DIALOGUE_NPC_ABSENT')
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.state.npc_world.vitals[ARES].alive, true)
  assert.equal(replay.state.social.npcs.find((npc) => npc.id === ARES)?.available, false)
  assert.equal(replay.state.world_offices.offices[0].holder_npc_id, ARES)
})

for (const [command_type, words, event, status] of [
  ['ReleaseCaptive', 'Отпускаю пленного Ареса', 'CaptiveReleased', 'released'],
  ['HandCaptiveToGuards', 'Передаю пленного короля Ареса страже', 'CaptiveHandedOver', 'handed_over'],
]) {
  test(`«${words}» и кнопка требуют одного и того же согласия`, { timeout: runnerTimeout(360_000) }, async (t) => {
    const code = 'ARES-PATH-1'
    const { server, client, room, send, vote, journal, dice } = await playCourtBattle(t, code)
    const captiveOf = (state) => state.captives.captives.find((entry) => entry.npc_id === ARES)
    const captive_id = captiveOf(journal.state).id
    assert.notEqual((await room()).scene_npcs.find((npc) => npc.id === ARES)?.can_start_combat, true)
    assert.ok((await send('attack-captive', { command_type: 'AttackNpc', npc_id: ARES })).status >= 400)
    assert.equal((await readJournal(server, code)).events.length, journal.events.length)
    const first = expectStatus(await send('propose-disposition', { command_type, captive_id }))
    assert.deepEqual(first.mechanics.map((entry) => entry.event_type), ['PartyDecisionOpened'])
    const proposed = (await readJournal(server, code)).state.agentInteraction
    assert.equal(proposed.scenarioHostility.captiveId, captive_id)
    const conflict = await send('wrong-action', { command_type: 'ExecuteCaptive', captive_id })
    assert.equal(refusalCode(conflict), 'PARTY_DECISION_CONFLICT')
    await vote(proposed, 'decline', 'decline-disposition')
    const pass = await readJournal(server, code)
    assert.equal(captiveOf(pass.state).status, 'held')
    assert.ok(!pass.state.agentInteraction)
    const ask = () => client.post('/api/narrate', {
      campaignId: code, actor_id: 'boren', request_kind: 'action', action: words, idempotency_key: 'speak-disposition',
    })
    const result = expectStatus(await ask())
    assert.equal(result.free_action_outcome, 'hostility_vote')
    assert.match(result.narration, /голосован/iu)
    assert.equal(ofType(result.mechanics, 'PartyDecisionOpened').length, 1)
    for (const kind of ['CaptiveExecuted', 'CaptiveReleased', 'CaptiveHandedOver', 'NpcDied']) {
      assert.equal(ofType(result.mechanics, kind).length, 0)
    }
    const before = await readJournal(server, code)
    assert.deepEqual(before.state.agentInteraction.scenarioHostility, proposed.scenarioHostility)
    expectStatus(await ask())
    assert.equal((await readJournal(server, code)).events.length, before.events.length)
    await server.restart({ dice })
    await vote((await room()).agentInteraction, 'accept', 'accept-disposition')
    const replay = await readJournal(server, code, { useSnapshots: false })
    assert.equal(captiveOf(replay.state).status, status)
    assert.equal(ofType(replay.events, event).length, 1)
    assert.equal(ofType(replay.events, 'NpcDied').length, 0)
    assert.equal(ofType(replay.events, 'OfficeVacated').length, 0)
    assert.equal(replay.state.npc_world.vitals[ARES].alive, true)
    assert.equal(replay.state.world_offices.offices[0].holder_npc_id, ARES)
    assert.ok(!replay.state.agentInteraction)
    assert.equal(replay.state.worldMemory.quests.find((quest) => quest.id === INVESTIGATION)?.status, 'active')
    if (status === 'handed_over') {
      assert.equal(ofType(replay.events, event)[0].payload.bounty_cp, 0)
      assert.ok(!(await room()).scene_dialogues?.[ARES])
    } else {
      const king = (await room()).scene_dialogues?.[ARES]
      assert.ok(king, 'освобождённый король доступен для разговора')
      assert.ok(!king.options.some((option) => ['task', 'purse', 'armory'].includes(option.id)))
    }
  })
}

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
    assert.match(String(assaultBody.narration), /Борен теперь в розыске/u, String(assaultBody.narration))
    assert.doesNotMatch(String(assaultBody.narration), /Отряд в розыске|за отрядом/u)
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
    assert.equal(state.law.encounter.actor_id, HERO.id)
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
