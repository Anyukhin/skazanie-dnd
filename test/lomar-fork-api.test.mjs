// План «Асстоханские равнины», задача 5.1 «Развилка Ломара — механикой»
// через настоящий HTTP, без модели:
//
// * «отговорён» — удачное Убеждение в разговоре с Ломаром после истории
//   Древа: исход `ScenarioLineResolved`, факты леса и башни видны отряду,
//   повтор ключа не пишет второй исход, исход переживает перезапуск и replay;
// * «барьер сломан» — решение отряда у Сердца Элдрина по просьбе мага
//   (`ProposeScenarioLine` и голоса, Р17; прямой `ResolveScenarioLine`
//   игроку закрыт): маг уходит, лавовый ход закрыт, второй раз — отказ,
//   чужим героем — отказ;
// * реестр `scenario_lines` (служебный) игроку не виден — отряд узнаёт исход
//   из текста, фактов и карты.
import assert from 'node:assert/strict'
import test from 'node:test'

import { campaignScenario, createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioClueFactId } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO_ID = 'lomar-hero'
const LOMAR = 'astohan-lomar'
const TOWER = 'astohan-lomar-tower'
const HEART = 'astohan-eldrin-heart'
const HERO = {
  id: HERO_ID, character: 'Велена', name: 'Велена', hp: 40, maxHp: 40, armor: 14, level: 5,
  abilities: { str: 10, dex: 12, con: 12, int: 12, wis: 12, cha: 16 },
  inventory: [], currency: { copper: 0, silver: 0, gold: 5, platinum: 0 },
}
const COMPANION = { ...HERO, id: 'lomar-companion', character: 'Тавин', name: 'Тавин' }
const DICE = { format: 'skazanie.test-dice/1', unmatched: 'random', rules: [{ sides: 20, value: 'max' }] }

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const lineFacts = (state) => (state?.worldMemory?.facts ?? []).filter((fact) => String(fact.id).startsWith('fact:scenario-line:lomar:'))

/** Кампания Асстохана, приведённая через `waypoints` штатной сменой сцены; отряд знает тайны `clues`. */
async function campaignAt(code, waypoints, clues = [], players = [HERO]) {
  let state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players, campaignMode: 'adventure' }))
  const scenario = await campaignScenario(state)
  for (const [index, clue] of clues.entries()) {
    const factId = await scenarioClueFactId(scenario, clue)
    // Тайну рассказал хранитель (Элдрин): запись тайны и находка поверх неё.
    state.worldMemory.facts.push(
      { id: factId, subject_id: 'astohan-eldrin', predicate: 'gm_secret', object: 'clue', summary: `Тайна сценария ${clue}.`, visibility: 'gm_only', source_event_ids: [], status: 'active' },
      { id: `${code}:found:${index}`, subject_id: 'astohan-eldrin', predicate: 'discovery', object: 'clue', summary: `Отряд узнал ${clue}.`, visibility: 'party', source_event_ids: [], supersedes_fact_id: factId, status: 'active' },
    )
  }
  for (const locationId of waypoints) {
    for (let hop = 0; hop < 6 && state.scene.location_id !== locationId; hop += 1) {
      const { sceneArgs } = await planScene({ state, decision: `Идём в ${locationId}`, destinationLocationId: locationId })
      state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `${code}:${locationId}:${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
    }
    assert.equal(state.scene.location_id, locationId)
  }
  return { ...state, locationMaps: undefined, messages: [], battleLog: [] }
}

function assertRegistryHidden(label, view) {
  assert.ok(!JSON.stringify(view).includes('"scenario_lines"'), `${label}: служебный реестр развилок игроку не виден`)
}

test('Ломар отговорён: исход и факты видны отряду, повтор и перезапуск не пишут второй', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'LOMAR-DISSUADED'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-lomar-dissuaded-' })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: await campaignAt(code, ['astohan-mirror-lake', 'astohan-wild-forest', TOWER], ['eldrin-story']) })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })

  const before = expectStatus(await player.get(`/api/rooms/${code}`))
  const options = before.state.scene_dialogues?.[LOMAR]?.options ?? []
  assert.ok(options.some((option) => option.id === 'dissuade'), `история Древа открывает вариант: ${options.map((option) => option.id)}`)

  const talk = { command_type: 'ChooseDialogueOption', actor_id: HERO_ID, npc_id: LOMAR, option_id: 'dissuade' }
  const answer = expectStatus(await sendCommand(player, code, 'lomar-dissuade', talk))
  const resolved = ofType(answer.mechanics, 'ScenarioLineResolved')
  assert.equal(resolved.length, 1, JSON.stringify(answer.mechanics?.map((event) => event.event_type)))
  assert.equal(resolved[0].payload.outcome, 'dissuaded')
  assert.match(resolved[0].payload.text, /лавовый ход/u)
  assertRegistryHidden('ответ на уговор', answer)

  const room = expectStatus(await player.get(`/api/rooms/${code}`))
  assertRegistryHidden('комната', room)
  assert.equal(lineFacts(room.state).length, 2, 'факты Дикого леса и башни видны отряду')

  const repeated = expectStatus(await sendCommand(player, code, 'lomar-dissuade', talk))
  assert.equal(repeated.idempotent_replay, true)
  let journal = await readJournal(server, code)
  assert.equal(ofType(journal.events, 'ScenarioLineResolved').length, 1, 'повтор ключа не пишет второй исход')
  assert.equal(journal.state.scenario_lines.lomar.outcome, 'dissuaded')

  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  journal = await readJournal(server, code)
  assert.deepEqual(replay.state.scenario_lines, journal.state.scenario_lines, 'replay сходится со снимком')
  assert.deepEqual(lineFacts(replay.state).map((fact) => fact.id).sort(), lineFacts(journal.state).map((fact) => fact.id).sort())
  assertRegistryHidden('комната после перезапуска', expectStatus(await player.get(`/api/rooms/${code}`)))
})

test('барьер сломан ради Ломара: маг уходит, исход один, чужой герой барьер не ломает', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'LOMAR-BARRIER'
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-lomar-barrier-' })
  const { client: admin } = await setupAdmin(server)
  const state = await campaignAt(code, ['astohan-mirror-lake', 'astohan-wild-forest', HEART], [], [HERO, COMPANION])
  state.dialogues = { [LOMAR]: { flags: ['lomar-offer', 'lomar-pact'], chosen: {}, attempted: {}, granted: [] } }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO_ID] })
  const { client: stranger } = await addPlayer(server, admin, code, { heroIds: [COMPANION.id] })

  // Решение владельца Р17: исход пишет сервер по решению отряда, прямой
  // `ResolveScenarioLine` игроку закрыт; игрок предлагает шаг отряду.
  const direct = await sendCommand(player, code, 'lomar-break-direct', { command_type: 'ResolveScenarioLine', actor_id: HERO_ID, line_id: 'lomar', choice: 'break_barrier' })
  assert.equal(direct.status, 403, direct.text)
  assert.match(direct.text, /PLAYER_COMMAND_FORBIDDEN/u)
  const command = { command_type: 'ProposeScenarioLine', actor_id: HERO_ID, line_id: 'lomar', choice: 'break_barrier' }
  const foreign = await sendCommand(stranger, code, 'lomar-break-foreign', command)
  assert.equal(foreign.status, 403, foreign.text)
  const forged = await sendCommand(player, code, 'lomar-break-forged', { ...command, outcome: 'defeated' })
  assert.equal(forged.status, 400, `клиент исход не выбирает: ${forged.text}`)

  const opened = expectStatus(await sendCommand(player, code, 'lomar-break', command))
  const decision = opened.authoritative_state.agentInteraction
  assert.equal(decision?.scenarioLine?.actorId, HERO_ID, JSON.stringify(opened.mechanics?.map((event) => event.event_type)))
  assert.equal(ofType(opened.mechanics, 'ScenarioLineResolved').length, 0, 'до голосования исхода нет')
  const repeated = expectStatus(await sendCommand(player, code, 'lomar-break', command))
  assert.equal(repeated.idempotent_replay, true)
  const vote = (client, heroId, key) => client.post(`/api/campaigns/${code}/party-decisions/${decision.id}/votes`, { actor_id: heroId, option_id: 'break_barrier', idempotency_key: key })
  expectStatus(await vote(player, HERO_ID, 'lomar-break-vote-a'))
  const answer = expectStatus(await vote(stranger, COMPANION.id, 'lomar-break-vote-b'))
  assert.equal(answer.state.agentInteraction, null)
  assertRegistryHidden('ответ на слом барьера', answer)
  const resolved = ofType((await readJournal(server, code)).events, 'ScenarioLineResolved')
  assert.equal(resolved.length, 1)
  assert.equal(resolved[0].payload.outcome, 'barrier_broken')
  assert.equal(resolved[0].payload.hidden_route, 'closed')
  const again = await sendCommand(player, code, 'lomar-break-again', command)
  assert.equal(again.status, 400, again.text)
  assert.match(again.text, /SCENARIO_LINE_RESOLVED/u)

  await server.restart()
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(ofType(journal.events, 'ScenarioLineResolved').length, 1)
  assert.equal(journal.state.scenario_lines.lomar.outcome, 'barrier_broken')
  const lomar = journal.state.social.npcs.find((npc) => npc.id === LOMAR)
  assert.equal(lomar?.available, false, 'маг ушёл из сцены')
  assert.equal(lineFacts(journal.state).length, 2)
  const lava = (journal.state.worldMap?.routes ?? []).find((route) => route.from === 'astohan-smugglers-cave' && route.to === 'astohan-vulkanis-brazier')
  assert.equal(lava?.discovered, false, 'лавовый ход завален')
})
