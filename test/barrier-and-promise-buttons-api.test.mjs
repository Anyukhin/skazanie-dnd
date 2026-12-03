// Решение владельца Р17 (план «Асстоханские равнины», доделка В) через
// настоящий HTTP, без модели:
//
// * «сломать барьер» живыми словами и кнопкой — одно и то же предложение
//   отряду `ProposeScenarioLine`: один герой отвечает на карточку из одного
//   голоса, двое — голосуют; исход `ScenarioLineResolved` пишет сервер,
//   исполняя решённое голосование, — прямой `ResolveScenarioLine` игроку
//   закрыт;
// * не у Сердца, без просьбы мага, после исхода — честный ответ без броска
//   и коммита;
// * кнопка — признак проекции `scenario_choices`: только пока шаг доступен,
//   второй игрок видит то же, посторонний аккаунт комнату не видит; реестр
//   `scenario_lines` игроку не виден;
// * обещание «исполнено» или «нарушено» отмечает ведущий (`ResolveNpcPromise`),
//   игрок той же командой получает отказ; статус виден в ответе «мои
//   обещания»; повтор ключа и перезапуск сходятся.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, planScene, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO_ID = 'barrier-hero'
const LOMAR = 'astohan-lomar'
const TOWER = 'astohan-lomar-tower'
const HEART = 'astohan-eldrin-heart'
const HERO = {
  id: HERO_ID, character: 'Велена', name: 'Велена', hp: 40, maxHp: 40, armor: 14, level: 5,
  abilities: { str: 10, dex: 12, con: 12, int: 12, wis: 12, cha: 16 },
  inventory: [], currency: { copper: 0, silver: 0, gold: 5, platinum: 0 },
}
const COMPANION = { ...HERO, id: 'barrier-companion', character: 'Тавин', name: 'Тавин' }
const DICE = { format: 'skazanie.test-dice/1', unmatched: 'random', rules: [{ sides: 20, value: 'max' }] }
const PACT = { [LOMAR]: { flags: ['lomar-offer', 'lomar-pact'], chosen: {}, attempted: {}, granted: [] } }

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)

/** Кампания Асстохана, приведённая штатной сменой сцены к `target`. */
async function campaignAt(code, target, players, { dialogues = PACT } = {}) {
  let state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players, campaignMode: 'adventure' }))
  for (const locationId of ['astohan-mirror-lake', 'astohan-wild-forest', target]) {
    for (let hop = 0; hop < 6 && state.scene.location_id !== locationId; hop += 1) {
      const { sceneArgs } = await planScene({ state, decision: `Идём в ${locationId}`, destinationLocationId: locationId })
      state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `${code}:${locationId}:${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
    }
    assert.equal(state.scene.location_id, locationId)
  }
  return { ...state, dialogues, locationMaps: undefined, messages: [], battleLog: [] }
}

function assertRegistryHidden(label, view) {
  assert.ok(!JSON.stringify(view).includes('"scenario_lines"'), `${label}: служебный реестр развилок игроку не виден`)
}

const say = (client, code, key, action) => client.post('/api/narrate', { campaign_id: code, actor_id: client.heroId, action, idempotency_key: key })

function vote(client, code, decision, heroId, option, key) {
  return client.post(`/api/campaigns/${code}/party-decisions/${decision.id}/votes`, { actor_id: heroId, option_id: option, idempotency_key: key })
}

test('один герой: «ломаю барьер» у Сердца — карточка на один голос, ответ пишет исход один раз', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'BARRIER-SOLO'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-barrier-solo-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: await campaignAt(code, HEART, [HERO]) })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  player.heroId = HERO_ID

  const before = expectStatus(await player.get(`/api/rooms/${code}`))
  assert.deepEqual(before.state.scenario_choices?.map((choice) => [choice.id, choice.label]), [['lomar:break_barrier', 'Сломать барьер']])
  assertRegistryHidden('комната до решения', before)

  // Прямой исход игроку закрыт: один путь — через решение отряда.
  const direct = await sendCommand(player, code, 'barrier-direct', { command_type: 'ResolveScenarioLine', actor_id: HERO_ID, line_id: 'lomar', choice: 'break_barrier' })
  assert.equal(direct.status, 403, direct.text)
  assert.match(direct.text, /PLAYER_COMMAND_FORBIDDEN/u)

  const asked = expectStatus(await say(player, code, 'barrier-say', 'Ломаю барьер'))
  const decision = asked.authoritative_state.agentInteraction
  assert.ok(decision?.scenarioLine, JSON.stringify(asked.mechanics?.map((event) => event.event_type)))
  assert.equal(decision.requiredVotes, 1, 'один герой — один голос')
  assert.match(decision.description, /не восстановить/u)
  assert.equal(ofType(asked.mechanics, 'ScenarioLineResolved').length, 0, 'до ответа исхода нет')
  assertRegistryHidden('ответ на фразу', asked)
  const waiting = expectStatus(await player.get(`/api/rooms/${code}`))
  assert.equal(waiting.state.scenario_choices, undefined, 'пока решение открыто, кнопки нет')
  const repeated = expectStatus(await say(player, code, 'barrier-say', 'Ломаю барьер'))
  assert.equal(repeated.idempotent_replay, true)
  assert.equal((await readJournal(server, code)).events.filter((event) => event.event_type === 'PartyDecisionOpened').length, 1, 'повтор ключа не открывает второе решение')

  const answered = expectStatus(await vote(player, code, decision, HERO_ID, 'break_barrier', 'barrier-vote'))
  assert.equal(answered.state.agentInteraction, null, 'решение исполнено и закрыто')
  assert.equal(answered.state.scenario_choices, undefined, 'после исхода кнопки нет')
  assertRegistryHidden('ответ на голос', answered)
  let journal = await readJournal(server, code)
  const resolved = ofType(journal.events, 'ScenarioLineResolved')
  assert.equal(resolved.length, 1)
  assert.equal(resolved[0].payload.outcome, 'barrier_broken')
  assert.equal(resolved[0].payload.party_decision_id, decision.id)
  assert.equal(journal.state.scenario_lines.lomar.outcome, 'barrier_broken')
  expectStatus(await vote(player, code, decision, HERO_ID, 'break_barrier', 'barrier-vote'))
  assert.equal(ofType((await readJournal(server, code)).events, 'ScenarioLineResolved').length, 1, 'повтор голоса не пишет второй исход')

  // После исхода фраза — честный ответ без коммита.
  const versionBefore = (await readJournal(server, code)).events.length
  const late = expectStatus(await say(player, code, 'barrier-late', 'Ломаю барьер'))
  assert.equal(late.scenario_line_refusal?.code, 'SCENARIO_LINE_RESOLVED', JSON.stringify(late.scenario_line_refusal))
  assert.equal(late.turn_consumed, false)
  assert.equal((await readJournal(server, code)).events.length, versionBefore, 'отказ ничего не пишет')

  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  journal = await readJournal(server, code)
  assert.deepEqual(replay.state.scenario_lines, journal.state.scenario_lines, 'replay сходится со снимком')
  assert.equal(replay.state.social.npcs.find((npc) => npc.id === LOMAR)?.available, false, 'маг ушёл')
  assertRegistryHidden('комната после перезапуска', expectStatus(await player.get(`/api/rooms/${code}`)))
})

test('двое: кнопка открывает голосование, исход — только большинством; второй видит то же, посторонний — ничего', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'BARRIER-PARTY'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-barrier-party-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: await campaignAt(code, HEART, [HERO, COMPANION]) })
  const { client: first } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  const { client: second } = await addPlayer(server, admin, code, { heroIds: [COMPANION.id] })
  const { client: outsider } = await registerUser(server)

  const firstView = expectStatus(await first.get(`/api/rooms/${code}`)).state.scenario_choices
  const secondView = expectStatus(await second.get(`/api/rooms/${code}`)).state.scenario_choices
  assert.equal(firstView?.[0]?.id, 'lomar:break_barrier')
  assert.deepEqual(secondView, firstView, 'второй игрок видит ту же кнопку')
  const outside = await outsider.get(`/api/rooms/${code}`)
  assert.ok([403, 404].includes(outside.status), `посторонний комнату не видит: ${outside.status}`)
  assert.ok(!outside.text.includes('scenario_choices'))

  const proposal = { command_type: 'ProposeScenarioLine', actor_id: HERO_ID, line_id: 'lomar', choice: 'break_barrier' }
  const foreign = await sendCommand(second, code, 'barrier-foreign', proposal)
  assert.equal(foreign.status, 403, `чужим героем не предлагают: ${foreign.text}`)
  const forged = await sendCommand(first, code, 'barrier-forged', { ...proposal, outcome: 'barrier_broken' })
  assert.equal(forged.status, 400, `клиент исход не выбирает: ${forged.text}`)

  const opened = expectStatus(await sendCommand(first, code, 'barrier-button', proposal))
  assert.deepEqual(opened.mechanics.map((event) => event.event_type), ['PartyDecisionOpened'])
  const decision = opened.authoritative_state.agentInteraction
  assert.equal(decision.requiredVotes, 2)
  assert.equal(decision.scenarioLine.actorId, HERO_ID)
  const shared = expectStatus(await second.get(`/api/rooms/${code}`)).state.agentInteraction
  assert.equal(shared.id, decision.id, 'второй игрок видит то же решение')

  const one = expectStatus(await vote(first, code, decision, HERO_ID, 'break_barrier', 'barrier-a'))
  assert.equal(one.state.agentInteraction.status, 'open', 'одного голоса мало')
  assert.equal(ofType((await readJournal(server, code)).events, 'ScenarioLineResolved').length, 0)
  await server.restart()
  assert.equal(expectStatus(await second.get(`/api/rooms/${code}`)).state.agentInteraction.id, decision.id, 'решение переживает перезапуск')
  const done = expectStatus(await vote(second, code, decision, COMPANION.id, 'break_barrier', 'barrier-b'))
  assert.equal(done.state.agentInteraction, null)
  const journal = await readJournal(server, code, { useSnapshots: false })
  const resolved = ofType(journal.events, 'ScenarioLineResolved')
  assert.equal(resolved.length, 1)
  assert.equal(resolved[0].actor_id, HERO_ID, 'ломает предложивший')
  assert.equal(journal.state.scenario_lines.lomar.outcome, 'barrier_broken')
  const chronicle = expectStatus(await first.get(`/api/rooms/${code}`)).state.messages ?? []
  assert.ok(chronicle.some((message) => String(message.id).startsWith('line-decision:')), 'исход в летописи')
})

test('не у Сердца, без просьбы мага и «ломаю дверь» — без коммита и без чужого перехвата', { timeout: runnerTimeout(240_000) }, async (t) => {
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-barrier-refusals-' })
  const { client: admin } = await setupAdmin(server)
  const cases = [
    { code: 'BARRIER-TOWER', target: TOWER, dialogues: PACT, phrase: 'Ломаю барьер Древа', refusal: 'SCENARIO_LINE_WRONG_PLACE' },
    { code: 'BARRIER-UNASKED', target: HEART, dialogues: {}, phrase: 'Ломаю барьер', refusal: 'SCENARIO_LINE_NOT_ASKED' },
  ]
  for (const { code, target, dialogues, phrase, refusal } of cases) {
    await createCampaign(admin, { code, state: await campaignAt(code, target, [HERO], { dialogues }) })
    const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
    player.heroId = HERO_ID
    assert.equal(expectStatus(await player.get(`/api/rooms/${code}`)).state.scenario_choices, undefined, `${code}: кнопки нет`)
    const length = (await readJournal(server, code)).events.length
    const answer = expectStatus(await say(player, code, `${code}-say`, phrase))
    assert.equal(answer.scenario_line_refusal?.code, refusal, `${code}: ${answer.narration}`)
    assert.equal(answer.turn_consumed, false)
    assert.equal(answer.check ?? null, null, `${code}: без броска`)
    assert.ok(answer.narration.length > 10, answer.narration)
    assert.equal((await readJournal(server, code)).events.length, length, `${code}: без коммита`)
    const room = expectStatus(await player.get(`/api/rooms/${code}`)).state
    assert.equal(room.agentInteraction ?? null, null, `${code}: без открытого решения`)
    assert.equal(room.pendingClarification ?? null, null, `${code}: без открытого уточнения`)
  }
  // «Ломаю дверь» у Сердца — не слом барьера: словарь развилки молчит.
  const code = 'BARRIER-DOOR'
  await createCampaign(admin, { code, state: await campaignAt(code, HEART, [HERO]) })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  player.heroId = HERO_ID
  const door = expectStatus(await say(player, code, 'door', 'Ломаю дверь'))
  assert.equal(door.scenario_line_refusal, undefined)
  assert.ok(!door.authoritative_state?.agentInteraction?.scenarioLine, 'дверь не открывает решение о барьере')
  assert.equal(ofType((await readJournal(server, code)).events, 'ScenarioLineResolved').length, 0)
})

test('обещание отмечает ведущий: игроку отказ, статус в «моих обещаниях», повтор и перезапуск сходятся', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'PROMISE-BUTTONS'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-promise-buttons-' })
  const { client: admin } = await setupAdmin(server)
  const state = await campaignAt(code, HEART, [HERO])
  // Отряд уже знаком с магом (обещание даётся в разговоре): его карточка видна отряду.
  const lomar = state.social.npcs.find((npc) => npc.id === LOMAR)
  assert.ok(lomar, 'Ломар в списке NPC')
  lomar.visibility = 'party'
  state.social.promises = [{
    id: 'promise-lomar-heart', npc_id: LOMAR, hero_id: HERO_ID, direction: 'party_to_npc',
    text: 'Вернуться к Ломару до заката', due_hint: 'до заката', status: 'open', visibility: 'party', created_at_minutes: 0,
  }]
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  player.heroId = HERO_ID
  const settle = (status) => ({ command_type: 'ResolveNpcPromise', actor_id: HERO_ID, promise_id: 'promise-lomar-heart', status })

  const forbidden = await sendCommand(player, code, 'promise-player', settle('fulfilled'))
  assert.equal(forbidden.status, 403, forbidden.text)
  assert.match(forbidden.text, /PLAYER_COMMAND_FORBIDDEN/u)
  const relationship = (journalState) => journalState.social.relationships?.[LOMAR]?.[HERO_ID] ?? 0
  const before = relationship((await readJournal(server, code)).state)

  const marked = expectStatus(await sendCommand(admin, code, 'promise-gm', settle('fulfilled')))
  assert.equal(ofType(marked.mechanics, 'NpcPromiseResolved').length, 1, JSON.stringify(marked.mechanics?.map((event) => event.event_type)))
  let journal = await readJournal(server, code)
  assert.equal(journal.state.social.promises.find((promise) => promise.id === 'promise-lomar-heart').status, 'fulfilled')
  assert.equal(relationship(journal.state) - before, 8, 'исполненное обещание отряда — +8 к отношению')
  const repeated = expectStatus(await sendCommand(admin, code, 'promise-gm', settle('fulfilled')))
  assert.equal(repeated.idempotent_replay, true)
  const again = await sendCommand(admin, code, 'promise-gm-broken', settle('broken'))
  assert.equal(again.status, 400, `закрытое обещание второй раз не отмечается: ${again.text}`)

  const asked = expectStatus(await say(player, code, 'promise-ask', 'Что я обещал?'))
  assert.match(asked.narration, /Вернуться к Ломару до заката.*исполнено/u, asked.narration)
  assert.equal(asked.turn_consumed, false)
  const view = expectStatus(await player.get(`/api/rooms/${code}`)).state
  assert.equal(view.social.promises.find((promise) => promise.id === 'promise-lomar-heart')?.status, 'fulfilled', 'игрок видит итог')

  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  journal = await readJournal(server, code)
  assert.equal(ofType(replay.events, 'NpcPromiseResolved').length, 1)
  assert.deepEqual(replay.state.social.promises, journal.state.social.promises, 'replay сходится со снимком')
  assert.equal(relationship(replay.state), relationship(journal.state))
})
