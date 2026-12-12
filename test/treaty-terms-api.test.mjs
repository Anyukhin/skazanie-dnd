// План «Асстоханские равнины», задача 5.2 «Гедрик и вира» через настоящий
// HTTP, без модели. Отряд встречал Гедрика в лагере Тихой Стражи, и договор с
// Саргатом решает его судьбу карточкой решения отряда:
//
// * один герой: карточка на один голос — «выдать» уводит Гедрика из лагеря,
//   повтор ключа не пишет второй договор, перезапуск и replay сходятся;
// * два героя: оба голосуют «защитить» — вира списывается с двух кошельков по
//   правилу (сначала переговорщик), запись в торговом журнале; разные голоса —
//   отказ от договора;
// * денег на полную виру нет — карточка честно говорит об этом до броска и
//   предлагает меньшую сумму с клятвой; клятва — обещание Саргату со сроком.
import assert from 'node:assert/strict'
import test from 'node:test'

import { campaignScenario, createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioClueFactId } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const SARGAT = 'astohan-sargat'
const GEDRIK = 'astohan-gedrik'
const CAMP = 'astohan-quiet-watch-camp'
const LAIR = 'astohan-vulkanis-brazier'
const DICE = { format: 'skazanie.test-dice/1', unmatched: 'random', rules: [{ sides: 20, value: 'max' }, { value: 'max' }] }
const hero = (id, character, gold) => ({
  id, character, name: character, role: 'Воин · ур. 9', level: 9, hp: 70, maxHp: 70, armor: 16, speed: 30,
  abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 16 },
  inventory: [], currency: { copper: 0, silver: 0, gold, platinum: 0 },
})

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const purse = (state, id) => {
  const currency = state.players.find((player) => player.id === id)?.currency ?? {}
  return (currency.copper ?? 0) + (currency.silver ?? 0) * 10 + (currency.electrum ?? 0) * 50 + (currency.gold ?? 0) * 100 + (currency.platinum ?? 0) * 1000
}

/** Логово Саргата после лагеря Тихой Стражи: отряд знает Гедрика и правду о походе. */
async function lairAfterCamp(code, players) {
  let state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players, campaignMode: 'adventure' }))
  const scenario = await campaignScenario(state)
  for (const clue of ['stormberg-journal-page', 'ares-confession']) {
    const factId = await scenarioClueFactId(scenario, clue)
    const secret = state.worldMemory.facts.find((fact) => fact.id === factId)
    assert.ok(secret, `${clue}: тайна сценария записана`)
    state.worldMemory.facts.push({ id: `found-${clue}`, subject_id: secret.subject_id, predicate: 'discovery', object: 'clue', summary: secret.summary, visibility: 'party', source_event_ids: [], supersedes_fact_id: factId, status: 'active' })
  }
  const route = ['astohan-mirror-lake', 'astohan-mittlayd', CAMP, 'astohan-mittlayd', 'astohan-mirror-lake', 'astohan-stormberg', 'astohan-ash-watch', 'astohan-obsidian-pass', LAIR]
  for (const locationId of route) {
    for (let hop = 0; hop < 4 && state.scene.location_id !== locationId; hop += 1) {
      const { sceneArgs } = await planScene({ state, decision: `Идём в ${locationId}`, destinationLocationId: locationId })
      state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `${code}:${locationId}:${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
    }
    assert.equal(state.scene.location_id, locationId)
  }
  assert.ok(state.social.npcs.some((npc) => npc.id === GEDRIK && npc.available !== false), `отряд встречал Гедрика: ${state.social.npcs.map((npc) => npc.id)}`)
  return { ...state, locationMaps: undefined, messages: [], battleLog: [] }
}

async function startParty(t, code, players, { signed = false } = {}) {
  const server = await startTestServer(t, { dice: DICE, storagePrefix: `skazanie-${code.toLowerCase()}-` })
  const { client: admin } = await setupAdmin(server)
  const state = await lairAfterCamp(code, players)
  if (signed) state.dialogues = { 'astohan-ares': { flags: ['ares-signed-confession'] } }
  await createCampaign(admin, { code, state })
  const clients = []
  for (const player of players) clients.push((await addPlayer(server, admin, code, { heroIds: [player.id] })).client)
  return { server, clients }
}

const vote = (client, code, decision, heroId, option, key) => client.post(`/api/campaigns/${code}/party-decisions/${decision.id}/votes`, { actor_id: heroId, option_id: option, idempotency_key: key })
const offer = (client, code, heroId, key) => sendCommand(client, code, key, { command_type: 'ChooseDialogueOption', actor_id: heroId, npc_id: SARGAT, option_id: 'treaty' })

test('один герой выдаёт Гедрика карточкой договора: уход из лагеря, повтор и перезапуск сходятся', { timeout: runnerTimeout(300_000) }, async (t) => {
  const code = 'TERMS-SURRENDER'
  const solo = hero('terms-solo', 'Рейна', 2_000)
  const { server, clients: [player] } = await startParty(t, code, [solo])
  const opened = expectStatus(await offer(player, code, solo.id, 'terms-offer'))
  assert.deepEqual(opened.mechanics.map((event) => event.event_type), ['PartyDecisionOpened'], 'до решения отряда — ни броска, ни договора')
  const decision = opened.authoritative_state.agentInteraction
  assert.equal(decision.requiredVotes, 1)
  assert.deepEqual(decision.options.map((option) => option.id), ['decline', 'surrender', 'protect'])
  assert.match(decision.description, /Гедрик.*1000 зм.*эпилог/u)

  const done = expectStatus(await vote(player, code, decision, solo.id, 'surrender', 'terms-vote'))
  assert.equal(done.state.mechanics.campaign_lifecycle.ending?.id, 'treaty')
  const repeat = expectStatus(await vote(player, code, decision, solo.id, 'surrender', 'terms-vote'))
  assert.equal(repeat.state.mechanics.campaign_lifecycle.ending?.id, 'treaty')
  let journal = await readJournal(server, code)
  const terms = ofType(journal.events, 'ScenarioTreatyTermsSettled')
  assert.equal(terms.length, 1, 'условия записаны один раз')
  assert.equal(terms[0].payload.gedrik, 'surrendered')
  assert.equal(ofType(journal.events, 'ScenarioTreatyConcluded').length, 1)
  assert.equal(ofType(journal.events, 'ScenarioWergildPaid').length, 0)
  assert.equal(journal.state.social.npcs.find((npc) => npc.id === GEDRIK)?.available, false, 'Гедрика уводят')
  assert.equal(purse(journal.state, solo.id), 200_000, 'за выдачу не платят')
  const room = expectStatus(await player.get(`/api/rooms/${code}`))
  assert.ok(!JSON.stringify(room).includes('"scenario_lines"'), 'служебный реестр игроку не виден')
  assert.ok((room.state.worldMemory?.facts ?? []).some((fact) => fact.id === 'fact:scenario-treaty:gedrik:surrendered'), 'факт о выдаче виден отряду')

  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  journal = await readJournal(server, code)
  assert.deepEqual(replay.state.scenario_lines, journal.state.scenario_lines, 'replay сходится со снимком')
  assert.equal(replay.state.scenario_lines.gedrik.outcome, 'surrendered')
})

test('подпись Ареса отменяет бросок, оба игрока заранее видят оплату виры из кошельков отряда', { timeout: runnerTimeout(300_000) }, async (t) => {
  const code = 'TERMS-SIGNED'
  const first = hero('terms-signed-first', 'Рейна', 1_456)
  const second = hero('terms-signed-second', 'Тавин', 45)
  const { server, clients: [one, two] } = await startParty(t, code, [first, second], { signed: true })
  const proposal = expectStatus(await sendCommand(one, code, 'signed-offer', {
    command_type: 'ChooseDialogueOption', actor_id: first.id, npc_id: SARGAT, option_id: 'signed-treaty',
  }))
  const decision = proposal.authoritative_state.agentInteraction
  const viewer = expectStatus(await two.get(`/api/rooms/${code}`)).state.agentInteraction
  assert.equal(viewer.description, decision.description)
  assert.deepEqual(viewer.options, decision.options)
  assert.match(decision.description, /Подпись Ареса отменяет только бросок.*Гедрика можно выдать без платы.*1000 зм из кошельков отряда.*Сначала платит переговорщик/u)
  assert.match(decision.options.find(({ id }) => id === 'protect').label, /Отряд заплатит 1000 зм/u)
  assert.doesNotMatch(decision.description, /король.*заплатит|Арес заплатит/iu)
  expectStatus(await vote(one, code, decision, first.id, 'protect', 'signed-a'))
  const pending = await readJournal(server, code)
  assert.equal(purse(pending.state, first.id), 145_600)
  assert.equal(ofType(pending.events, 'ScenarioWergildPaid').length, 0)
  expectStatus(await vote(two, code, decision, second.id, 'protect', 'signed-b'))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(ofType(replay.events, 'AbilityCheckResolved').length, 0)
  assert.deepEqual(ofType(replay.events, 'ScenarioWergildPaid').map(({ payload }) => [payload.hero_id, payload.paid_cp]), [[first.id, 100_000]])
  assert.equal(purse(replay.state, first.id), 45_600)
  assert.equal(purse(replay.state, second.id), 4_500)
  assert.equal(replay.state.mechanics.campaign_lifecycle.ending.id, 'treaty')
})

test('двое защищают Гедрика: вира с двух кошельков по правилу, разные голоса — отказ', { timeout: runnerTimeout(300_000) }, async (t) => {
  const code = 'TERMS-PROTECT'
  const first = hero('terms-first', 'Рейна', 600)
  const second = hero('terms-second', 'Тавин', 900)
  const { server, clients: [one, two] } = await startParty(t, code, [first, second])

  const split = expectStatus(await offer(one, code, first.id, 'terms-split-offer')).authoritative_state.agentInteraction
  assert.equal(split.requiredVotes, 2)
  expectStatus(await vote(one, code, split, first.id, 'surrender', 'terms-split-a'))
  const refused = expectStatus(await vote(two, code, split, second.id, 'protect', 'terms-split-b'))
  assert.equal(refused.state.mechanics.campaign_lifecycle.status, 'active', 'голоса разошлись — договора нет')
  let journal = await readJournal(server, code)
  assert.equal(ofType(journal.events, 'ScenarioTreatyConcluded').length, 0)
  assert.equal(ofType(journal.events, 'AbilityCheckResolved').length, 0, 'без согласия — без броска')

  const decision = expectStatus(await offer(one, code, first.id, 'terms-offer')).authoritative_state.agentInteraction
  assert.ok(decision.options.some((option) => option.id === 'protect'), 'на полную виру у отряда хватает')
  assert.match(decision.description, /1000 зм из кошельков отряда.*Сначала платит переговорщик, при нехватке — остальные по порядку/u)
  expectStatus(await vote(one, code, decision, first.id, 'protect', 'terms-vote-a'))
  const done = expectStatus(await vote(two, code, decision, second.id, 'protect', 'terms-vote-b'))
  assert.equal(done.state.mechanics.campaign_lifecycle.ending?.id, 'treaty')
  expectStatus(await vote(two, code, decision, second.id, 'protect', 'terms-vote-b'))
  journal = await readJournal(server, code)
  const paid = ofType(journal.events, 'ScenarioWergildPaid').map((event) => [event.payload.hero_id, event.payload.paid_cp])
  assert.deepEqual(paid, [[first.id, 60_000], [second.id, 40_000]], 'сначала переговорщик, затем остальные по порядку отряда')
  assert.equal(purse(journal.state, first.id), 0)
  assert.equal(purse(journal.state, second.id), 50_000)
  assert.equal(journal.state.scenario_lines.gedrik.outcome, 'protected')
  assert.equal(journal.state.scenario_lines.wergild.paid_cp, 100_000)
  assert.ok((journal.state.economyLog ?? []).filter((entry) => entry.type === 'wergild').length === 2, 'вира — в торговом журнале')
  assert.notEqual(journal.state.social.npcs.find((npc) => npc.id === GEDRIK)?.available, false, 'защищённый Гедрик остаётся')
  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.scenario_lines, journal.state.scenario_lines)
  assert.equal(ofType(replay.events, 'ScenarioWergildPaid').length, 2, 'повтор голоса не списывает второй раз')
})

test('на полную виру денег нет: карточка говорит это до броска, клятва — обещание Саргату со сроком', { timeout: runnerTimeout(300_000) }, async (t) => {
  const code = 'TERMS-OATH'
  const poor = hero('terms-poor', 'Рейна', 400)
  const { server, clients: [player] } = await startParty(t, code, [poor])
  const decision = expectStatus(await offer(player, code, poor.id, 'terms-offer')).authoritative_state.agentInteraction
  assert.deepEqual(decision.options.map((option) => option.id), ['decline', 'surrender', 'oath'], 'вместо полной виры — меньшая с клятвой')
  assert.match(decision.description, /не хватает/u)
  assert.match(decision.options.find(({ id }) => id === 'oath').label, /Задаток 300 зм из кошельков отряда.*700 зм.*30 дн/u)
  assert.match(decision.description, /Сначала платит переговорщик.*эпилогом\.$/u)
  let journal = await readJournal(server, code)
  assert.equal(ofType(journal.events, 'AbilityCheckResolved').length, 0, 'честный ответ — до броска')

  expectStatus(await vote(player, code, decision, poor.id, 'oath', 'terms-vote'))
  journal = await readJournal(server, code)
  const terms = ofType(journal.events, 'ScenarioTreatyTermsSettled')
  assert.equal(terms.length, 1)
  assert.equal(terms[0].payload.oath, true)
  assert.equal(terms[0].payload.wergild_cp, 30_000)
  assert.equal(terms[0].payload.promised_cp, 70_000)
  assert.equal(purse(journal.state, poor.id), 10_000)
  const promise = (journal.state.social.promises ?? []).find((entry) => entry.npc_id === SARGAT)
  assert.ok(promise, 'клятва Саргату записана')
  assert.equal(promise.status, 'open')
  assert.equal(promise.deadline_minutes - promise.created_at_minutes, 43_200)
  const view = expectStatus(await player.get(`/api/rooms/${code}`)).state
  const fact = view.worldMemory.facts.find((entry) => entry.id === 'fact:scenario-treaty:gedrik:protected')
  assert.match(fact.summary, /задаток 300 зм.*Остаток виры — 700 зм.*тридцать дней/u)
  assert.ok(view.mechanics.campaign_lifecycle.epilogue.includes(fact.summary))
  assert.doesNotMatch(view.mechanics.campaign_lifecycle.epilogue, /заплатил дракону виру/u)
  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(replay.state.mechanics.campaign_lifecycle.epilogue, view.mechanics.campaign_lifecycle.epilogue)
  assert.equal(ofType(replay.events, 'ScenarioWergildPaid').length, 1)
})
