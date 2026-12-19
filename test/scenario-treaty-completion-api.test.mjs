import assert from 'node:assert/strict'
import test from 'node:test'

import {
  campaignScenario, createCampaignState, normalizeCampaignState, planScene, replayEvents, resolveCommands, scenarioClueFactId, scenarioEnding, scenarioSecretsFor,
} from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { chatCompletion, startFakeProvider } from './kit/llm.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const CODE = 'TREATY-HTTP'
const HERO_ID = 'treaty-http-hero'
const SARGAT = 'astohan-sargat'
const HERO = {
  id: HERO_ID,
  character: 'Рейна',
  name: 'Игрок договора',
  role: 'Воин · ур. 9',
  species: 'Человек',
  background: 'Странница',
  level: 9,
  hp: 70,
  maxHp: 70,
  armor: 16,
  speed: 30,
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 16 },
  inventory: [],
}

const MAX_DICE = {
  format: 'skazanie.test-dice/1',
  unmatched: 'random',
  rules: [{ sides: 20, value: 'max' }, { value: 'max' }],
}

const COMPANION = { ...HERO, id: 'treaty-http-companion', character: 'Тавин' }

async function lairState(code = CODE, { combat = false, players = [HERO], decisionTtlMs } = {}) {
  let state = await normalizeCampaignState(await createCampaignState({
    code,
    worldTemplateId: 'astohan-plains',
    players,
    campaignMode: 'adventure',
  }))
  const scenario = await campaignScenario(state)
  for (const clueId of ['stormberg-journal-page', 'ares-confession']) {
    const factId = await scenarioClueFactId(scenario, clueId)
    const secret = state.worldMemory.facts.find((fact) => fact.id === factId)
    assert.ok(secret, `${clueId}: исходная тайна должна быть записана`)
    state.worldMemory.facts.push({
      id: `fact-found-${clueId}`,
      subject_id: secret.subject_id,
      predicate: 'discovery',
      object: 'clue',
      summary: secret.summary,
      visibility: 'party',
      source_event_ids: [],
      supersedes_fact_id: factId,
      status: 'active',
    })
  }
  for (const locationId of ['astohan-ash-watch', 'astohan-obsidian-pass', 'astohan-vulkanis-brazier']) {
    const { sceneArgs } = await planScene({
      state,
      decision: `Идём в ${locationId}`,
      destinationLocationId: locationId,
    })
    state = await normalizeCampaignState((await resolveCommands([{
      command_type: 'AdvanceScene',
      command_id: `${code}-arrive-${locationId}`,
      scene_args: sceneArgs,
    }], state, { fixed: 10, context: { isAdmin: true } })).state)
  }
  assert.equal(state.scene.location_id, 'astohan-vulkanis-brazier')
  if (combat) {
    state = await normalizeCampaignState((await resolveCommands([{
      command_type: 'CreateEncounter',
      command_id: `${code}-encounter`,
      actor_id: HERO.id,
      npc_id: SARGAT,
      difficulty: 'deadly',
      seed: `${code}-fight`,
    }], state, { fixed: 10, context: { isDirector: true } })).state)
    state = await normalizeCampaignState((await resolveCommands([{
      command_type: 'StartCombat', command_id: `${code}-start`, actor_id: HERO.id, server_authoritative: true,
    }], state, { fixed: 10, context: { isDirector: true } })).state)
    const boss = state.enemies.find((enemy) => enemy.id === SARGAT)
    assert.ok(boss, 'финальный босс должен быть в бою')
    boss.hp = Math.floor(Number(boss.maxHp) * 0.45)
    state.mechanics.combat.active_index = state.mechanics.combat.initiative.findIndex((entry) => entry.actor_id === HERO.id)
  }
  return await normalizeCampaignState({
    sessionCode: code,
    campaign: 'Договор Асстохана',
    partyName: 'Отряд договора',
    partyMemberIds: players.map(({ id }) => id),
    partyDecisionPolicy: { decisionTtlMs },
    campaignConcept: state.campaignConcept,
    worldMap: state.worldMap,
    worldMemory: state.worldMemory,
    adventure: state.adventure,
    players: state.players,
    enemies: combat ? state.enemies : [],
    entities: [],
    merchants: [],
    mechanics: state.mechanics,
    activePlayerId: HERO.id,
    ruleset_id: state.ruleset_id,
    ruleset_version: state.ruleset_version,
    enabled_rule_packs: state.enabled_rule_packs,
    scene: state.scene,
    social: state.social,
    npc_world: state.npc_world,
    scenario_attention: state.scenario_attention,
    autonomy: state.autonomy,
    law: state.law,
    messages: [],
    battleLog: [],
    rulings: {},
    state_version: 0,
  })
}

// Даже у единственного игрока предложение условий и необратимое согласие — два шага.
async function confirmSolo(player, code, proposal) {
  const state = proposal.authoritative_state
  assert.equal(state.mechanics.campaign_lifecycle.status, 'active')
  assert.ok(state.agentInteraction?.scenarioTreaty)
  assert.equal(state.agentInteraction.requiredVotes, 1)
  assert.match(state.agentInteraction.description, /С героев виру не взимают/u)
  assert.ok(!proposal.mechanics.some((event) => ['AbilityCheckResolved', 'ScenarioTreatyConcluded', 'CampaignCompleted', 'CombatActionUsed'].includes(event.event_type)))
  return expectStatus(await castTreatyVote(player, code, state.agentInteraction, HERO, 'accept', 'solo-accept')).state
}

test('договор через диалог после подтверждения одним игроком завершает кампанию без нового боя', { timeout: runnerTimeout(180_000) }, async (t) => {
  const server = await startTestServer(t, { dice: MAX_DICE, storagePrefix: 'skazanie-treaty-completion-' })
  const { client: admin } = await setupAdmin(server, {
    name: 'Ведущий договора',
    email: 'treaty-completion-admin@test.local',
    password: 'secure-treaty-admin-password',
  })
  const state = await lairState()
  await createCampaign(admin, { code: CODE, name: 'Договор Асстохана', state })
  const player = (await addPlayer(server, admin, CODE, {
    heroIds: [HERO_ID],
    name: 'Игрок договора',
    email: 'treaty-completion-player@test.local',
    password: 'secure-treaty-player-password',
  })).client

  const before = expectStatus(await player.get(`/api/rooms/${CODE}`))
  const dialogue = before.state.scene_dialogues?.[SARGAT]
  assert.ok(dialogue, 'Саргат должен быть доступен для разговора в логове')
  assert.ok(dialogue.options.some((option) => option.id === 'treaty'), 'вариант договора должен быть виден игроку')

  const chosen = expectStatus(await sendCommand(player, CODE, 'treaty-dialogue', {
    command_type: 'ChooseDialogueOption',
    actor_id: HERO_ID,
    npc_id: SARGAT,
    option_id: 'treaty',
  }))
  await confirmSolo(player, CODE, chosen)

  const after = expectStatus(await player.get(`/api/rooms/${CODE}`))
  assert.equal(after.state.mechanics.campaign_lifecycle.status, 'completed')
  assert.equal(after.state.mechanics.campaign_lifecycle.ending?.id, 'treaty')
  assert.match(String(after.state.mechanics.campaign_lifecycle.epilogue), /Саргат|договор/u)
  assert.equal(after.state.mechanics.combat?.active, false)
  assert.equal(after.state.mechanics.encounter?.status ?? 'none', 'none')

  const repeated = expectStatus(await sendCommand(player, CODE, 'treaty-dialogue', {
    command_type: 'ChooseDialogueOption', actor_id: HERO_ID, npc_id: SARGAT, option_id: 'treaty',
  }))
  assert.equal(repeated.idempotent_replay, true)
  assert.equal(repeated.authoritative_state.mechanics.campaign_lifecycle.ending.id, 'treaty')

  const directorial = await admin.post(`/api/campaigns/${CODE}/autonomy/advance`, {
    idempotency_key: 'treaty-after-director', actor_id: HERO_ID,
    player_action: 'Ищем бой с Саргатом в Жаровне Вулканиса',
  })
  assert.equal(directorial.status, 409, directorial.text)
  assert.match(String(directorial.body?.code), /CAMPAIGN|LIFECYCLE|COMPLETED/u)

  const journal = await readJournal(server, CODE)
  const completed = journal.events.filter((event) => event.event_type === 'CampaignCompleted')
  const treaty = journal.events.filter((event) => event.event_type === 'ScenarioTreatyConcluded')
  assert.ok(!journal.events.some((event) => event.event_type === 'ScenarioWergildPaid'))
  assert.equal(treaty.length, 1)
  assert.equal(completed.length, 1)
  assert.ok(journal.events.indexOf(completed[0]) > journal.events.indexOf(treaty[0]))
  assert.ok(!journal.events.slice(journal.events.indexOf(treaty[0]) + 1, journal.events.indexOf(completed[0])).some((event) => event.event_type === 'EncounterCreated' || event.event_type === 'CombatStarted'))

  const replayed = await readJournal(server, CODE, { useSnapshots: false })
  assert.equal(replayed.state.mechanics.campaign_lifecycle.ending.id, 'treaty')
  assert.equal(replayed.state.mechanics.campaign_lifecycle.status, 'completed')
})

test('старое активное сохранение с treaty.concluded закрывается перед первым запросом Директора', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'TREATY-OLD'
  const server = await startTestServer(t, { dice: MAX_DICE, storagePrefix: 'skazanie-treaty-old-' })
  const { client: admin } = await setupAdmin(server, {
    name: 'Ведущий старого договора',
    email: 'treaty-old-admin@test.local',
    password: 'secure-treaty-old-admin-password',
  })
  const state = await lairState(code)
  state.scenario_attention.treaty.concluded = true
  state.mechanics.campaign_lifecycle = { ...state.mechanics.campaign_lifecycle, status: 'active', ending: null, epilogue: null }
  await createCampaign(admin, { code, name: 'Старое сохранение договора', state })
  await addPlayer(server, admin, code, {
    heroIds: [HERO_ID],
    name: 'Игрок старого договора',
    email: 'treaty-old-player@test.local',
    password: 'secure-treaty-old-player-password',
  })
  const request = {
    idempotency_key: 'old-treaty-director',
    actor_id: HERO_ID,
    player_action: 'Ищем бой с Саргатом в Жаровне Вулканиса',
  }
  const advanced = await admin.post(`/api/campaigns/${code}/autonomy/advance`, request)
  assert.equal(advanced.status, 200, advanced.text)
  assert.equal(advanced.body.state.mechanics.campaign_lifecycle.status, 'completed')
  assert.equal(advanced.body.state.mechanics.campaign_lifecycle.ending?.id, 'treaty')
  assert.match(String(advanced.body.state.mechanics.campaign_lifecycle.epilogue), /Саргат|договор/u)
  assert.equal(advanced.body.state.mechanics.combat?.active, false)
  const repeat = expectStatus(await admin.post(`/api/campaigns/${code}/autonomy/advance`, request))
  assert.equal(repeat.duplicate, true)
  assert.equal(repeat.state.mechanics.campaign_lifecycle.ending?.id, 'treaty')

  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
  assert.equal(journal.events.filter((event) => event.event_type === 'EncounterCreated' || event.event_type === 'CombatStarted').length, 0)
  assert.equal(journal.state.mechanics.campaign_lifecycle.ending.id, 'treaty')
})

test('диалог о подписанном признании завершает кампанию без броска', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'SIGNED-TREATY-HTTP'
  const fake = await startFakeProvider(t, () => chatCompletion('Резервный ответ не должен использоваться.'))
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-signed-treaty-',
    env: { OPENROUTER_API_KEY: 'kit-free', DND_AI_OPENROUTER_BASE_URL: fake.baseUrl },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await lairState(code)
  state.dialogues = { 'astohan-ares': { flags: ['ares-signed-confession'] } }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  const before = expectStatus(await player.get(`/api/rooms/${code}`)).state
  const option = before.scene_dialogues[SARGAT].options.find((entry) => entry.id === 'signed-treaty')
  assert.ok(option)
  assert.equal(option.check, undefined)
  const result = expectStatus(await sendCommand(player, code, 'signed-treaty-dialogue', {
    command_type: 'ChooseDialogueOption', actor_id: HERO_ID, npc_id: SARGAT, option_id: option.id,
  }))
  const done = await confirmSolo(player, code, result)
  const { events } = await readJournal(server, code)
  assert.ok(events.some((event) => event.event_type === 'ScenarioTreatyConcluded'))
  assert.ok(events.every((event) => event.event_type !== 'AbilityCheckResolved'))
  assert.equal(done.mechanics.campaign_lifecycle.status, 'completed')
  assert.equal(done.mechanics.campaign_lifecycle.ending.id, 'treaty')
  assert.equal(fake.requests.length, 0)
})

test('директор записывает исходы финала без повторного боя', { timeout: runnerTimeout(180_000) }, async (t) => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const lair = await lairState()
  const completed = []
  for (const [outcome, ending] of [
    ['enemies_defeated', 'slain'], ['fled', 'banished'], ['parley', 'treaty'], ['party_incapacitated', 'defeat'],
  ]) {
    const code = `FINALE-${ending.toUpperCase()}`
    const state = structuredClone(lair)
    state.sessionCode = code
    state.mechanics.encounter = { id: 'boss', status: 'ended', outcome, enemy_ids: [SARGAT], difficulty: 'deadly', location: lair.scene.location }
    state.autonomy.encounter_outcomes = [{ encounter_id: 'boss', outcome }]
    await createCampaign(admin, { code, state })
    const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
    const initial = await readJournal(server, code)
    assert.equal((await scenarioEnding(initial.state))?.id, ending, outcome)
    const result = expectStatus(await admin.post(`/api/campaigns/${code}/autonomy/advance`, {
      idempotency_key: 'complete-finale', actor_id: HERO_ID, player_action: 'Подводим итог встречи с Саргатом',
    })).state
    assert.equal(result.mechanics.campaign_lifecycle.ending?.id, ending, outcome)
    assert.equal(expectStatus(await player.get(`/api/rooms/${code}`)).state.mechanics.campaign_lifecycle.ending?.id, ending)
    const replay = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(replay.state.mechanics.campaign_lifecycle, result.mechanics.campaign_lifecycle)
    assert.equal(replay.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
    assert.ok(!replay.events.some((event) => event.event_type === 'EncounterCreated'), outcome)
    completed.push({ player, code, lifecycle: result.mechanics.campaign_lifecycle })
  }
  await server.restart()
  for (const { player, code, lifecycle } of completed) {
    const restored = expectStatus(await player.get(`/api/rooms/${code}`)).state
    assert.deepEqual(restored.mechanics.campaign_lifecycle, lifecycle)
    assert.equal(restored.scene.objective, lifecycle.ending.title)
    const adminView = expectStatus(await admin.get(`/api/rooms/${code}`)).state
    assert.equal(adminView.scene.objective, lifecycle.ending.title)
    assert.equal(restored.scene_dialogues?.[SARGAT], undefined)
    const again = await sendCommand(player, code, 'late-dialogue', treatyOption('treaty'))
    assert.equal(again.body.code, 'DIALOGUE_NPC_ABSENT')
    const replay = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(replay.state.mechanics.campaign_lifecycle, lifecycle)
    assert.equal(replay.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
  }
})

function treatyOption(option_id) {
  return { command_type: 'ChooseDialogueOption', actor_id: HERO_ID, npc_id: SARGAT, option_id }
}

test('без Ареса журнал и слова Гедрика дают проверку, после успеха Совет принимает улики', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'TREATY-COUNCIL'
  const server = await startTestServer(t, { dice: MAX_DICE })
  const { client: admin } = await setupAdmin(server)
  const state = await lairState(code)
  const testimony = (await scenarioSecretsFor(state, 'astohan-quiet-watch-camp')).find((secret) => secret.clue_id === 'camp-gedrik')
  Object.assign(state.worldMemory.facts.find((fact) => fact.id === 'fact-found-ares-confession'), {
    id: 'fact-found-camp-gedrik', subject_id: 'astohan-gedrik', summary: testimony.clue, supersedes_fact_id: testimony.fact_id,
  })
  state.npc_world.vitals['astohan-ares'] = { ...state.npc_world.vitals['astohan-ares'], alive: false, hp: 0 }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  const room = expectStatus(await player.get(`/api/rooms/${code}`)).state
  const options = room.scene_dialogues[SARGAT].options
  assert.ok(options.some((entry) => entry.id === 'treaty'))
  assert.ok(!options.some((entry) => entry.id === 'signed-treaty'))
  assert.doesNotMatch(JSON.stringify(room.scene_dialogues[SARGAT]), /Люди Ареса|Король её назовёт/u)
  const result = expectStatus(await sendCommand(player, code, 'witnesses', treatyOption('treaty')))
  assert.doesNotMatch(result.authoritative_state.agentInteraction.description, /Король Арес|Подписанное признание/u)
  const lifecycle = (await confirmSolo(player, code, result)).mechanics.campaign_lifecycle
  assert.equal(lifecycle.ending?.id, 'treaty')
  assert.equal(expectStatus(await player.get(`/api/rooms/${code}`)).state.scene.objective, lifecycle.ending.title)
  assert.match(lifecycle.epilogue, /Совет Штормберга/u)
  assert.doesNotMatch(lifecycle.epilogue, /на троне|признание Ареса/u)
  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.mechanics.campaign_lifecycle, lifecycle)
  const checks = replay.events.filter((event) => event.event_type === 'AbilityCheckResolved')
  assert.equal(checks.length, 1)
  assert.equal(checks[0].payload.skill, 'persuasion')
  assert.equal(checks[0].payload.success, true)
  const treaty = replay.events.find((event) => event.event_type === 'ScenarioTreatyConcluded')
  assert.match(treaty.payload.text, /Совет огласит/u)
  assert.equal(replay.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
})

async function addressSargat(player, code) {
  return player.post('/api/narrate', {
    campaign_id: code, actor_id: HERO_ID, npc_id: SARGAT, request_kind: 'action',
    manual_roll: true, npc_dialogue: true, idempotency_key: 'late-offer',
    action: 'Саргат, я предлагаю тебе мир по письменному признанию короля.',
  })
}

test('удар и провал морали, поражение отряда завершают охоту сразу, признание не меняет исход', { timeout: runnerTimeout(240_000) }, async (t) => {
  const dice = { ...MAX_DICE, rules: [
    { purpose: '^death_saving_throw$', sides: 20, value: 10 },
    { actor: '^astohan-sargat$', purpose: '^attack$', sides: 20, value: 19 },
    ...MAX_DICE.rules,
  ] }
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  const cases = []
  // Для ENDING-FLY-2 проверка морали в начале второго раунда даёт бегство.
  for (const [code, outcome, ending, command] of [
    ['ENDING-FLY-2', 'fled', 'banished', { command_type: 'EndTurn', actor_id: HERO_ID }],
    ['ENDING-REAL-SLAIN', 'enemies_defeated', 'slain', { command_type: 'MakeAttack', actor_id: HERO_ID, target_id: SARGAT }],
    ['ENDING-REAL-DEFEAT', 'party_incapacitated', 'defeat', { command_type: 'EndTurn', actor_id: HERO_ID }],
  ]) {
    const state = await lairState(code, { combat: true })
    state.campaign_id = code
    state.dialogues = { 'astohan-ares': { flags: ['ares-signed-confession'] } }
    const boss = state.enemies.find(({ id }) => id === SARGAT)
    const hero = state.players.find(({ id }) => id === HERO_ID)
    if (ending === 'defeat') {
      // Герой выдержит урон без мгновенной гибели и стабилизируется за три спасброска.
      Object.assign(hero, { hp: 1, maxHp: 180 })
      boss.hp = boss.maxHp
      state.mechanics.combat.initiative = [{ actor_id: HERO_ID, total: 20 }, { actor_id: SARGAT, total: 10 }]
      state.mechanics.combat.active_index = 0
      state.mechanics.conditions[SARGAT] = []
    } else {
      boss.hp = ending === 'slain' ? 1 : Math.floor(boss.maxHp * 0.3)
    }
    // У Саргата площадь 2×2. От центра прежней клетки до края цели 5,4 фута.
    // Подводим героя на 30 см ближе, не меняя досягаемость оружия.
    state.mechanics.positions = {
      [HERO_ID]: { x: 2, y: 3, combat_point: { x: 2 * 1.524 + 0.3, z: 3 * 1.524 } },
      [SARGAT]: { x: 3, y: 3 },
    }
    Object.assign(hero, state.mechanics.positions[HERO_ID])
    Object.assign(boss, state.mechanics.positions[SARGAT])
    state.mechanics.combat.action_economy[HERO_ID].action = true
    state.scene = { ...state.scene, grid: { width: 8, height: 8, cellSize: 1 }, map: undefined, walls: [],
      cells: Array.from({ length: 64 }, (_, i) => ({ x: i % 8, y: Math.floor(i / 8), type: 'floor', revealed: true })) }
    await createCampaign(admin, { code, state })
    const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
    const result = expectStatus(await sendCommand(player, code, 'resolve-ending', command))
    const lifecycle = result.authoritative_state.mechanics.campaign_lifecycle
    assert.equal(lifecycle.ending?.id, ending)
    assert.equal(lifecycle.ending.outcome, outcome)
    assert.ok(lifecycle.epilogue)
    const room = expectStatus(await player.get(`/api/rooms/${code}`)).state
    assert.equal(room.scene_dialogues?.[SARGAT], undefined)
    assert.equal(room.scene.objective, lifecycle.ending.title)
    assert.equal((await addressSargat(player, code)).body.code, 'CAMPAIGN_READ_ONLY')
    assert.equal((await sendCommand(player, code, 'late-treaty', treatyOption('signed-treaty'))).body.code, 'DIALOGUE_NPC_ABSENT')
    cases.push({ player, code, command, lifecycle, outcome })
  }
  await server.restart()
  for (const { player, code, command, lifecycle, outcome } of cases) {
    const retry = expectStatus(await sendCommand(player, code, 'resolve-ending', command))
    assert.equal(retry.idempotent_replay, true)
    assert.deepEqual(retry.authoritative_state.mechanics.campaign_lifecycle, lifecycle)
    const replay = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(replay.state.mechanics.campaign_lifecycle, lifecycle)
    for (const type of ['EncounterEnded', 'EncounterOutcomeRecorded']) {
      assert.deepEqual(replay.events.filter((event) => event.event_type === type).map((event) => event.payload.outcome), [outcome])
    }
    assert.equal(replay.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
    assert.ok(!replay.events.some((event) => ['ScenarioTreatyConcluded', 'EncounterCreated'].includes(event.event_type)))
  }
})

test('старое сохранение между бегством и наградами закрывает разговор и договор до хода Режиссёра', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'ENDING-RECOVER-FLED'
  const server = await startTestServer(t, { dice: MAX_DICE })
  const { client: admin } = await setupAdmin(server)
  // Сохраняем полный состав встречи, нужный для расчёта наград. Стадия
  // после коммита ещё не запущена, как при остановке сразу за EncounterEnded.
  // После провала морали ConditionAdded отмечает бегство живого противника.
  const combat = await replayEvents(await lairState(code, { combat: true }), [{
    event_type: 'ConditionAdded', actor_id: SARGAT, target_ids: [SARGAT], payload: { condition: 'fled', source_actor: SARGAT },
  }])
  const { state } = await resolveCommands([{
    command_type: 'EndCombat', actor_id: HERO_ID, command_id: 'dragon-fled', reason: 'fled',
  }], combat, { fixed: 10, context: { isDirector: true } })
  state.dialogues = { 'astohan-ares': { flags: ['ares-signed-confession'] } }
  assert.equal(state.mechanics.encounter.outcome, 'fled')
  assert.equal((await scenarioEnding(state)) ?? null, null)
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  await server.restart()
  const room = expectStatus(await player.get(`/api/rooms/${code}`)).state
  assert.equal(room.mechanics.campaign_lifecycle.status, 'active')
  assert.equal(room.scene_dialogues?.[SARGAT], undefined)
  assert.notEqual(room.scene.objective, 'Саргат изгнан')
  assert.ok(!room.social.npcs.some((npc) => npc.id === SARGAT && npc.available !== false))
  const initial = await readJournal(server, code, { useSnapshots: false })
  assert.match((await addressSargat(player, code)).body.code, /^NPC_(?:NOT_VISIBLE|UNAVAILABLE)$/u)
  const phrase = await player.post('/api/narrate', {
    campaign_id: code, actor_id: HERO_ID, action: 'Предлагаю Саргату договор', idempotency_key: 'late-treaty-phrase',
  })
  assert.equal(phrase.body.code, 'SCENARIO_TREATY_BOSS_GONE', phrase.text)
  for (const choice of ['signed-treaty', 'treaty', 'why']) {
    assert.equal((await sendCommand(player, code, choice, treatyOption(choice))).body.code, 'DIALOGUE_NPC_ABSENT')
  }
  const before = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(before.events, initial.events, 'отказы не меняют журнал')
  const result = expectStatus(await player.post(`/api/campaigns/${code}/autonomy/advance`, {
    idempotency_key: 'recover-finale', actor_id: HERO_ID, player_action: 'Подводим итог встречи с Саргатом',
  }))
  assert.equal(result.state.mechanics.campaign_lifecycle.ending?.id, 'banished', server.output())
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.mechanics.campaign_lifecycle, result.state.mechanics.campaign_lifecycle)
  assert.equal(replay.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
  assert.ok(!replay.events.some((event) => ['ScenarioTreatyConcluded', 'EncounterCreated'].includes(event.event_type)))
})

test('подписанное признание требует три голоса из трёх и обходится без проверки', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'SIGNED-TREATY-PARTY'
  const server = await startTestServer(t, { storagePrefix: 'skazanie-signed-treaty-party-', dice: MAX_DICE })
  const { client: admin } = await setupAdmin(server)
  const witness = { ...HERO, id: 'treaty-http-witness', character: 'Зоя' }
  const state = await lairState(code, { players: [HERO, COMPANION, witness] })
  state.dialogues = { 'astohan-ares': { flags: ['ares-signed-confession'] } }
  await createCampaign(admin, { code, state })
  const first = (await addPlayer(server, admin, code, { heroIds: [HERO_ID] })).client
  const second = (await addPlayer(server, admin, code, { heroIds: [COMPANION.id] })).client
  const third = (await addPlayer(server, admin, code, { heroIds: [witness.id] })).client
  const before = expectStatus(await first.get("/api/rooms/" + code)).state
  const option = before.scene_dialogues[SARGAT].options.find((entry) => entry.id === 'signed-treaty')
  assert.ok(option)
  const opened = expectStatus(await sendCommand(first, code, 'signed-party-open', {
    command_type: 'ChooseDialogueOption', actor_id: HERO_ID, npc_id: SARGAT, option_id: option.id,
  }))
  assert.equal(opened.mechanics.filter((event) => event.event_type === 'PartyDecisionOpened').length, 1)
  const decision = opened.authoritative_state.agentInteraction
  assert.equal(decision.requiredVotes, 3)
  const one = expectStatus(await castTreatyVote(first, code, decision, HERO, 'accept', 'signed-party-a'))
  assert.equal(one.state.mechanics.campaign_lifecycle.status, 'active')
  assert.equal(one.state.agentInteraction.status, 'open')
  const two = expectStatus(await castTreatyVote(second, code, decision, COMPANION, 'accept', 'signed-party-b'))
  assert.equal(two.state.mechanics.campaign_lifecycle.status, 'active')
  assert.equal(two.state.agentInteraction.status, 'open')
  await server.restart()
  const after = expectStatus(await third.get(`/api/rooms/${code}`)).state
  assert.equal(after.agentInteraction.requiredVotes, 3)
  assert.equal(after.agentInteraction.id, decision.id)
  const done = expectStatus(await castTreatyVote(third, code, decision, witness, 'accept', 'signed-party-c'))
  assert.equal(done.state.mechanics.campaign_lifecycle.status, 'completed')
  assert.equal(done.state.mechanics.campaign_lifecycle.ending.id, 'treaty')
  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'AbilityCheckResolved').length, 0)
  assert.equal(journal.events.filter((event) => event.event_type === 'ScenarioTreatyConcluded').length, 1)
  assert.equal(journal.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
})

async function startTreatyParty(t, code, { dice = MAX_DICE, ...options } = {}) {
  const server = await startTestServer(t, { dice, storagePrefix: 'skazanie-treaty-vote-' })
  const { client: admin } = await setupAdmin(server, {
    name: 'Ведущий отряда', email: 'treaty-party-admin@test.local', password: 'secure-treaty-admin-password',
  })
  const state = await lairState(code, { ...options, players: [HERO, COMPANION] })
  await createCampaign(admin, { code, name: 'Решение отряда', state })
  const first = (await addPlayer(server, admin, code, {
    heroIds: [HERO.id], name: HERO.character, email: 'treaty-party-first@test.local', password: 'secure-treaty-player-password',
  })).client
  const second = (await addPlayer(server, admin, code, {
    heroIds: [COMPANION.id], name: COMPANION.character, email: 'treaty-party-second@test.local', password: 'secure-treaty-player-password',
  })).client
  return { server, first, second }
}

function castTreatyVote(client, code, decision, hero, option, key) {
  return client.post(`/api/campaigns/${code}/party-decisions/${decision.id}/votes`, {
    actor_id: hero.id, option_id: option, idempotency_key: key,
  })
}

test('договор требует голосов двух игроков, переживает перезапуск и исполняется один раз', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'TREATY-PARTY'
  const { server, first, second } = await startTreatyParty(t, code)
  const command = { command_type: 'ChooseDialogueOption', actor_id: HERO.id, npc_id: SARGAT, option_id: 'treaty' }
  const opened = expectStatus(await sendCommand(first, code, 'treaty-open', command))
  assert.deepEqual(opened.mechanics.map((event) => event.event_type), ['PartyDecisionOpened'])
  const decision = opened.authoritative_state.agentInteraction
  assert.equal(decision.scenarioTreaty.actorId, HERO.id)
  assert.equal(decision.requiredVotes, 2)
  assert.match(decision.description, /Вулканиса.*вир.*эпилог/u)
  const duplicate = expectStatus(await sendCommand(first, code, 'treaty-open', command))
  assert.equal(duplicate.idempotent_replay, true)
  assert.equal(duplicate.authoritative_state.agentInteraction.id, decision.id)
  const view = expectStatus(await second.get(`/api/rooms/${code}`))
  assert.deepEqual(view.state.agentInteraction.options, decision.options)
  assert.equal(view.state.agentInteraction.description, decision.description)
  assert.equal(view.state.mechanics.campaign_lifecycle.status, 'active')

  const forced = await sendCommand(first, code, 'treaty-force', {
    command_type: 'NegotiateScenarioTreaty', actor_id: HERO.id, interaction_id: decision.id,
    resolved_option_id: 'accept', isDirector: true, difficulty: 0,
  })
  assert.equal(forced.status, 403, forced.text)
  const forgedResolution = await sendCommand(first, code, 'treaty-forged-resolution', {
    command_type: 'ResolveScenarioTreatyDecision', actor_id: HERO.id, interaction_id: decision.id, resolved_option_id: 'accept',
  })
  assert.equal(forgedResolution.status, 403, forgedResolution.text)
  const forged = await castTreatyVote(first, code, decision, COMPANION, 'accept', 'treaty-forged')
  assert.equal(forged.status, 403, forged.text)
  const firstVote = expectStatus(await castTreatyVote(first, code, decision, HERO, 'accept', 'treaty-vote-a'))
  assert.equal(firstVote.state.mechanics.campaign_lifecycle.status, 'active')
  assert.equal(firstVote.state.agentInteraction.status, 'open')
  await server.restart()
  assert.equal(expectStatus(await second.get(`/api/rooms/${code}`)).state.agentInteraction.id, decision.id)

  const agreed = expectStatus(await castTreatyVote(second, code, decision, COMPANION, 'accept', 'treaty-vote-b'))
  assert.equal(agreed.state.agentInteraction, null)
  assert.equal(agreed.state.mechanics.campaign_lifecycle.status, 'completed')
  const repeat = expectStatus(await castTreatyVote(second, code, decision, COMPANION, 'accept', 'treaty-vote-b'))
  assert.equal(repeat.state.mechanics.campaign_lifecycle.ending.id, 'treaty')
  const lateProposalRetry = expectStatus(await sendCommand(first, code, 'treaty-open', command))
  assert.equal(lateProposalRetry.idempotent_replay, true)
  assert.equal(lateProposalRetry.authoritative_state.mechanics.campaign_lifecycle.ending.id, 'treaty')
  const replay = await readJournal(server, code, { useSnapshots: false })
  const counts = ['PartyDecisionOpened', 'PartyDecisionResolved', 'PartyDecisionConsumed', 'AbilityCheckResolved', 'ScenarioTreatyConcluded', 'CampaignCompleted']
  assert.deepEqual(replay.events.filter((event) => counts.includes(event.event_type)).map((event) => event.event_type), counts)
  assert.equal(replay.state.mechanics.campaign_lifecycle.ending.id, 'treaty')
})

test('молчание второго игрока и отказ сохраняют кампанию без попытки проверки', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'TREATY-DECLINE'
  const { server, first, second } = await startTreatyParty(t, code, { decisionTtlMs: 8_000 })
  const proposal = (key) => first.post('/api/narrate', {
    campaign_id: code, actor_id: HERO.id, action: 'Предлагаю Саргату договор', idempotency_key: key,
  })
  const open = expectStatus(await proposal('treaty-await'))
  const decision = open.authoritative_state.agentInteraction
  assert.ok(decision?.scenarioTreaty)
  const firstVote = expectStatus(await castTreatyVote(first, code, decision, HERO, 'accept', 'treaty-await-a'))
  assert.equal(firstVote.state.agentInteraction.status, 'open')
  await new Promise((resolve) => setTimeout(resolve, Math.max(1, decision.expiresAt - Date.now() + 20)))
  const expiredResponse = await second.get(`/api/rooms/${code}`)
  assert.equal(expiredResponse.status, 200, server.output())
  const expired = expiredResponse.body
  assert.equal(expired.state.agentInteraction, null)
  assert.equal(expired.state.mechanics.campaign_lifecycle.status, 'active')
  const fresh = expectStatus(await proposal('treaty-decline')).authoritative_state.agentInteraction
  assert.notEqual(fresh.id, decision.id)
  expectStatus(await castTreatyVote(first, code, fresh, HERO, 'accept', 'treaty-decline-a'))
  const refused = expectStatus(await castTreatyVote(second, code, fresh, COMPANION, 'decline', 'treaty-decline-b'))
  assert.equal(refused.state.agentInteraction, null)
  assert.equal(refused.state.mechanics.campaign_lifecycle.status, 'active')
  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'PartyDecisionConsumed').length, 2)
  assert.ok(!journal.events.some((event) => ['AbilityCheckResolved', 'ScenarioTreatyConcluded', 'CampaignCompleted'].includes(event.event_type)))

  const offeredToNpc = { campaign_id: code, actor_id: HERO.id, npc_id: SARGAT, action: 'Предлагаю Саргату договор', idempotency_key: 'treaty-late-confirm' }
  const another = expectStatus(await first.post('/api/narrate', offeredToNpc)).authoritative_state.agentInteraction
  assert.ok(another?.scenarioTreaty)
  expectStatus(await castTreatyVote(first, code, another, HERO, 'accept', 'treaty-confirm-a'))
  const final = expectStatus(await castTreatyVote(second, code, another, COMPANION, 'accept', 'treaty-confirm-b'))
  assert.equal(final.state.mechanics.campaign_lifecycle.ending?.id, 'treaty')
  const retried = expectStatus(await first.post('/api/narrate', offeredToNpc))
  assert.equal(retried.idempotent_replay, true)
  assert.equal(retried.authoritative_state.mechanics.campaign_lifecycle.ending?.id, 'treaty')
})

test('кнопка переговоров с Саргатом ведёт в тот же кворум и не обходит провал проверки', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'TREATY-HOTBAR'
  const dice = { ...MAX_DICE, rules: [{ value: 1 }] }
  const { server, first, second } = await startTreatyParty(t, code, { combat: true, dice })
  const open = expectStatus(await first.post(`/api/campaigns/${code}/commands`, {
    idempotency_key: 'treaty-hotbar', manual_roll: true, command: { command_type: 'ProposeParley', actor_id: HERO.id, skill: 'intimidation' },
  }))
  assert.equal(open.check ?? null, null)
  const decision = open.authoritative_state.agentInteraction
  assert.ok(decision?.scenarioTreaty, server.output())
  assert.equal(decision.requiredVotes, 2)
  assert.equal(open.authoritative_state.mechanics.combat.active, true)
  assert.notEqual(open.authoritative_state.mechanics.combat.action_economy[HERO.id]?.action, false)
  expectStatus(await castTreatyVote(first, code, decision, HERO, 'accept', 'treaty-hotbar-a'))
  const refused = expectStatus(await castTreatyVote(second, code, decision, COMPANION, 'accept', 'treaty-hotbar-b'))
  assert.equal(refused.state.agentInteraction, null)
  assert.equal(refused.state.mechanics.campaign_lifecycle.status, 'active')
  assert.equal(refused.state.mechanics.combat.active, true)
  assert.equal(refused.state.mechanics.combat.action_economy[HERO.id].action, false)
  expectStatus(await castTreatyVote(second, code, decision, COMPANION, 'accept', 'treaty-hotbar-b'))
  const journal = await readJournal(server, code)
  const actionUses = journal.events.filter((event) => event.event_type === 'CombatActionUsed' && event.payload.action_id === 'scenario-treaty')
  assert.equal(actionUses.length, 1)
  assert.equal(actionUses[0].actor_id, HERO.id)
  const checks = journal.events.filter((event) => event.event_type === 'AbilityCheckResolved')
  assert.equal(checks.length, 1)
  assert.equal(checks[0].payload.skill, 'persuasion')
  assert.equal(checks[0].payload.success, false)
  assert.equal(journal.events.filter((event) => event.event_type === 'ScenarioTreatyRefused').length, 1)
  assert.ok(!journal.events.some((event) => event.event_type === 'CampaignCompleted' || event.event_type === 'TruceOpened'))
})

test('договор в уже начатом бою через обычную фразу закрывает бой и пишет эпилог', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'TREATY-COMBAT'
  const server = await startTestServer(t, { dice: MAX_DICE, storagePrefix: 'skazanie-treaty-combat-' })
  const { client: admin } = await setupAdmin(server, {
    name: 'Ведущий боя договора',
    email: 'treaty-combat-admin@test.local',
    password: 'secure-treaty-combat-admin-password',
  })
  const state = await lairState(code, { combat: true })
  await createCampaign(admin, { code, name: 'Договор в бою', state })
  const player = (await addPlayer(server, admin, code, {
    heroIds: [HERO_ID],
    name: 'Игрок боя договора',
    email: 'treaty-combat-player@test.local',
    password: 'secure-treaty-combat-player-password',
  })).client

  const body = {
    campaign_id: code,
    actor_id: HERO_ID,
    action: 'Предлагаю Саргату договор',
    manual_roll: true,
    idempotency_key: 'treaty-combat-narrate',
  }
  const answer = expectStatus(await player.post('/api/narrate', body))
  assert.equal(answer.check ?? null, null)
  assert.equal(answer.authoritative_state.mechanics.combat.active, true)
  const done = await confirmSolo(player, code, answer)
  assert.equal(done.mechanics.campaign_lifecycle.status, 'completed')
  assert.equal(done.mechanics.campaign_lifecycle.ending?.id, 'treaty')
  assert.equal(done.mechanics.combat?.active, false)
  const journal = await readJournal(server, code)
  assert.equal(journal.events.filter((event) => event.event_type === 'ScenarioTreatyConcluded').length, 1)
  assert.equal(journal.events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
  assert.equal(journal.events.filter((event) => event.event_type === 'EncounterOutcomeRecorded' && event.payload?.outcome === 'parley').length, 1)
  assert.equal(journal.events.filter((event) => event.event_type === 'CombatActionUsed' && event.payload.action_id === 'scenario-treaty').length, 1)
  assert.equal(journal.state.mechanics.campaign_lifecycle.ending.id, 'treaty')
})
