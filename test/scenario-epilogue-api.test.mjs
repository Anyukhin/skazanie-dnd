// Составной эпилог Асстохана (план 5.3): две кампании с разными судьбами
// линий доходят до развязки «Саргат убит» и получают разные эпилоги — абзац
// развязки, судьбы Ареса, Каэлана, раскрытых осведомителей и летопись отряда.
// Нераскрытого осведомителя эпилог не называет, даже если решение по нему
// записано. Текст записан в CampaignCompleted с ключами фактов; перезапуск и
// replay его не меняют.

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

import {
  campaignScenario, createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioClueFactId,
} from './kit/fixtures.mjs'
import { REPO_ROOT, addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const SARGAT = 'astohan-sargat'
const HERO = {
  id: 'epilogue-hero',
  character: 'Рейна',
  name: 'Игрок эпилога',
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

async function scenarioData() {
  const raw = JSON.parse(await readFile(join(REPO_ROOT, 'data', 'campaign-scenarios-v1.json'), 'utf8'))
  return raw.scenarios.find((entry) => entry.id === 'astohan-dragon-hunt')
}

/** Отряд в Жаровне Вулканиса; найденные улики — по списку. */
async function lairState(code, clues = []) {
  let state = await normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: 'astohan-plains', players: [HERO], campaignMode: 'adventure',
  }))
  const scenario = await campaignScenario(state)
  for (const clueId of clues) {
    const factId = await scenarioClueFactId(scenario, clueId)
    // Заготовка тайны есть не у каждого места исходной карты; находка ссылается
    // на неё по id в любом случае.
    const secret = state.worldMemory.facts.find((fact) => fact.id === factId)
    const summary = secret?.summary ?? 'Находка отряда.'
    state.worldMemory.facts.push({
      id: `fact-found-${clueId}`, subject_id: secret?.subject_id ?? 'astohan-plains', predicate: 'discovery', object: 'clue', summary,
      visibility: 'party', source_event_ids: [], supersedes_fact_id: factId, status: 'active',
    })
  }
  for (const locationId of ['astohan-ash-watch', 'astohan-obsidian-pass', 'astohan-vulkanis-brazier']) {
    const { sceneArgs } = await planScene({ state, decision: `Идём в ${locationId}`, destinationLocationId: locationId })
    state = await normalizeCampaignState((await resolveCommands([{
      command_type: 'AdvanceScene', command_id: `${code}-arrive-${locationId}`, scene_args: sceneArgs,
    }], state, { fixed: 10, context: { isAdmin: true } })).state)
  }
  assert.equal(state.scene.location_id, 'astohan-vulkanis-brazier')
  // Бой с Саргатом в логове завершён победой, исход встречи записан.
  state.mechanics.encounter = { id: 'boss', status: 'ended', outcome: 'enemies_defeated', enemy_ids: [SARGAT], difficulty: 'deadly', location: state.scene.location }
  state.autonomy.encounter_outcomes = [{ encounter_id: 'boss', outcome: 'enemies_defeated' }]
  // Сохранение без карт пройденных мест: тело запроса создания кампании ограничено.
  return {
    sessionCode: code,
    campaign: 'Охота на Саргата',
    partyName: 'Отряд эпилога',
    partyMemberIds: [HERO.id],
    campaignConcept: state.campaignConcept,
    worldMap: state.worldMap,
    worldMemory: state.worldMemory,
    adventure: state.adventure,
    players: state.players,
    enemies: [],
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
  }
}

async function finish(server, admin, code, state) {
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO.id] })
  const result = expectStatus(await admin.post(`/api/campaigns/${code}/autonomy/advance`, {
    idempotency_key: 'complete-finale', actor_id: HERO.id, player_action: 'Подводим итог встречи с Саргатом',
  })).state
  assert.equal(result.mechanics.campaign_lifecycle.status, 'completed', code)
  assert.equal(result.mechanics.campaign_lifecycle.ending?.id, 'slain', code)
  const room = expectStatus(await player.get(`/api/rooms/${code}`)).state.mechanics.campaign_lifecycle
  return { player, room }
}

test('разные судьбы линий дают разные эпилоги, перезапуск и replay текст не меняют', { timeout: runnerTimeout(240_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-scenario-epilogue-' })
  const { client: admin } = await setupAdmin(server)
  const data = await scenarioData()
  const slain = data.endings.find((entry) => entry.id === 'slain')
  const fates = slain.fates

  // Кампания А: правда не собрана, Каэлан отпущен, раскрытого Тобана выдали
  // страже; решение по Ларсу записано, но Ларса отряд не раскрыл.
  const first = await lairState('EPILOGUE-A', ['redstone-mill'])
  first.scenario_knight = { released: true, head_returned: true }
  first.scenario_attention = { ...first.scenario_attention, informants: { toban: 'expose', ferryman: 'release' } }
  // Кампания Б: две улики правды из трёх, признания нет, Каэлан не тронут,
  // раскрытый Ларс перевербован, Тобан не раскрыт.
  const second = await lairState('EPILOGUE-B', ['stormberg-journal-page', 'ares-confession', 'mittlayd-informant'])
  second.scenario_attention = { ...second.scenario_attention, informants: { ferryman: 'turn', toban: 'expose' } }

  const a = await finish(server, admin, 'EPILOGUE-A', first)
  const b = await finish(server, admin, 'EPILOGUE-B', second)
  for (const { room } of [a, b]) {
    assert.ok(room.epilogue.startsWith(slain.opening), room.epilogue)
    assert.ok(room.epilogue.includes(slain.plains), room.epilogue)
    assert.ok(room.epilogue.includes('Рейна'), 'летопись отряда остаётся частью эпилога')
    assert.equal(room.epilogue_fact_keys[0], 'scenario-epilogue:v1')
  }
  assert.notEqual(a.room.epilogue, b.room.epilogue)
  assert.ok(a.room.epilogue.includes(fates.ares.hidden))
  assert.ok(a.room.epilogue.includes(fates.kaelan.released))
  assert.ok(a.room.epilogue.includes(fates.informants.toban.expose))
  assert.ok(!a.room.epilogue.includes('Ларс') && !/перевозчик/i.test(a.room.epilogue), 'нераскрытый Ларс не упомянут')
  assert.ok(b.room.epilogue.includes(fates.ares.revealed))
  assert.ok(b.room.epilogue.includes(fates.kaelan.untouched))
  assert.ok(b.room.epilogue.includes(fates.informants.ferryman.turn))
  assert.ok(!b.room.epilogue.includes('Тобан'), 'нераскрытый Тобан не упомянут')
  // Прежнего одного текста развязки больше нет в комнате.
  assert.notEqual(a.room.epilogue, slain.epilogue)

  for (const [code, { room }] of [['EPILOGUE-A', a], ['EPILOGUE-B', b]]) {
    const journal = await readJournal(server, code)
    const completed = journal.events.filter((event) => event.event_type === 'CampaignCompleted')
    assert.equal(completed.length, 1, code)
    assert.equal(completed[0].payload.epilogue, room.epilogue, `${code}: текст записан в событии`)
    assert.deepEqual(completed[0].payload.epilogue_fact_keys, room.epilogue_fact_keys, code)
    const replay = await readJournal(server, code, { useSnapshots: false })
    assert.equal(replay.state.mechanics.campaign_lifecycle.epilogue, room.epilogue, `${code}: replay`)
  }

  await server.restart()
  for (const [code, { player, room }] of [['EPILOGUE-A', a], ['EPILOGUE-B', b]]) {
    const after = expectStatus(await player.get(`/api/rooms/${code}`)).state.mechanics.campaign_lifecycle
    assert.equal(after.status, 'completed', code)
    assert.equal(after.epilogue, room.epilogue, `${code}: перезапуск`)
  }
  // Повтор шага Директора после финала: кампания только для чтения, второго эпилога нет.
  const repeat = await admin.post('/api/campaigns/EPILOGUE-A/autonomy/advance', {
    idempotency_key: 'complete-finale', actor_id: HERO.id, player_action: 'Подводим итог встречи с Саргатом',
  })
  assert.equal(repeat.status, 409, repeat.text)
  assert.equal((await readJournal(server, 'EPILOGUE-A')).events.filter((event) => event.event_type === 'CampaignCompleted').length, 1)
})

test('кампания, завершённая до составного эпилога, читается прежним текстом развязки', { timeout: runnerTimeout(180_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-scenario-epilogue-old-' })
  const { client: admin } = await setupAdmin(server)
  const data = await scenarioData()
  const slain = data.endings.find((entry) => entry.id === 'slain')
  const state = await lairState('EPILOGUE-OLD')
  // Сохранение старого формата: развязка записана, эпилог — прежняя склейка, ключей сценария нет.
  state.mechanics.campaign_lifecycle = {
    ...state.mechanics.campaign_lifecycle,
    status: 'completed',
    epilogue: `${slain.epilogue} История «Охота на Саргата» завершена.`,
    epilogue_fact_keys: [`hero:${HERO.id}`],
    ending: { id: 'slain', title: slain.title, outcome: 'enemies_defeated' },
  }
  await createCampaign(admin, { code: 'EPILOGUE-OLD', state })
  const { client: player } = await addPlayer(server, admin, 'EPILOGUE-OLD', { heroIds: [HERO.id] })
  const room = expectStatus(await player.get('/api/rooms/EPILOGUE-OLD')).state.mechanics.campaign_lifecycle
  assert.equal(room.epilogue, slain.epilogue)
})
