// Сценарий по сиду (этап В1): мир каталога без авторского сюжета получает
// при создании кампании сценарий из скелета `data/scenario-skeletons-v1.json`
// — без модели, в снимке создания. Игрок его не видит, улики открываются
// обычным поиском и разговором с хранителем, логово с главным противником
// достижимо, перезапуск и replay без снимков дают то же состояние.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, planScene, resolveCommands, serverCall } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const TEMPLATE_ID = 'league-nine-tides'
const HERO_ID = 'gen-hero'
const HERO = {
  id: HERO_ID, character: 'Следопыт сюжета', name: 'Игрок сюжета', role: 'Воин · ур. 3',
  species: 'Человек', background: 'Солдат', level: 3, hp: 30, maxHp: 30,
  armor: 16, speed: 30, proficiency: 2,
  abilities: { str: 16, dex: 12, con: 14, int: 14, wis: 14, cha: 12 }, inventory: [],
}
const MAX_D20 = { format: 'skazanie.test-dice/1', rules: [{ sides: 20, value: 'max' }] }

function startCard(scenario) {
  return scenario.locations.find((card) => card.secrets?.some((secret) => secret.id.startsWith('start-')))
}

function finaleBeat(scenario) {
  return scenario.beats.find((beat) => beat.kind === 'finale')
}

async function clueFactId(scenario, clueId) {
  return serverCall('scenarioClueFactId', scenario, clueId)
}

function found(state, factId) {
  const facts = state.worldMemory?.facts ?? []
  const told = state.worldMemory?.knowledge_revealed ?? []
  return facts.filter((fact) => fact.predicate === 'discovery' && fact.supersedes_fact_id === factId).length
    + told.filter((entry) => entry.fact_id === factId).length
}

test('мир без авторского сюжета получает сценарий по сиду при создании; игрок его не видит, replay и перезапуск его не пересобирают', { timeout: runnerTimeout(120_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-generated-scenario-' })
  const { client: admin } = await setupAdmin(server)
  const bootstrap = (mode, worldTemplateId = TEMPLATE_ID) => ({
    partyName: '', slotCount: 2, rulesetId: 'srd_5_2_1', worldTemplateId, world: {}, startLevel: 3, campaignMode: mode,
  })
  await createCampaign(admin, { code: 'GEN-TIDES', name: '', bootstrap: bootstrap('adventure') })

  const journal = await readJournal(server, 'GEN-TIDES')
  const scenario = journal.state.campaign_scenario
  assert.ok(scenario, 'сценарий записан в состояние кампании')
  assert.match(scenario.id, /^gen-[0-9a-f]{12}$/u)
  assert.equal(scenario.world_template_id, TEMPLATE_ID)
  assert.equal(journal.state.campaignConcept.arc.scenario_id, scenario.id, 'арка кампании — арка сценария')
  assert.equal(journal.state.campaignConcept.arc.version, 'skazanie:scenario-arc-v1')
  assert.equal(journal.commits.length, 0, 'сценарий — часть снимка создания, а не событие')
  assert.deepEqual(scenario.endings.map((ending) => ending.id).sort(), ['banished', 'defeat', 'slain'])
  const lair = finaleBeat(scenario).boss.location_id
  const boss = journal.state.social.npcs.find((npc) => npc.id === finaleBeat(scenario).boss.npc_id)
  assert.ok(boss, 'главный противник — NPC кампании')
  assert.equal(boss.location_id, lair, 'главный противник ждёт в логове')
  assert.equal(boss.visibility, 'gm_only')
  const sheet = journal.state.npc_world.profiles[boss.id]
  assert.equal(sheet.profile_id, `scenario-boss-srd-5-2-1-${scenario.generated.boss_monster}`)
  assert.match(sheet.features[0].description, /SRD 5\.2\.1/u)
  assert.ok(!JSON.stringify(sheet).includes('MM14'), 'лист SRD не берётся из бестиария другой редакции')
  // Тайны стартового места — заготовки ведущего с первого снимка.
  const start = startCard(scenario)
  assert.equal(start.location_id, journal.state.scene.location_id, 'первая карточка — стартовое место')
  for (const secret of start.secrets) {
    const factId = await clueFactId(scenario, secret.id)
    assert.ok(journal.state.worldMemory.facts.some((fact) => fact.id === factId && fact.predicate === 'gm_secret'), `${secret.id}: тайна записана`)
  }

  // Игрок не видит ни сценария, ни противника, ни текста улик.
  const { client: player } = await addPlayer(server, admin, 'GEN-TIDES', { heroIds: ['hero-slot-2'] })
  const room = expectStatus(await player.get('/api/rooms/GEN-TIDES'))
  assert.equal(Object.hasOwn(room.state, 'campaign_scenario'), false)
  const visible = JSON.stringify(room)
  assert.ok(!visible.includes(boss.name), 'имя противника скрыто')
  for (const card of scenario.locations) {
    for (const secret of card.secrets ?? []) assert.ok(!visible.includes(secret.clue), `${secret.id}: текст улики скрыт`)
  }
  assert.ok(!visible.includes(scenario.summary), 'замысел сюжета скрыт')

  // Перезапуск и replay без снимков: тот же сценарий, без пересборки.
  await server.restart()
  const reloaded = await readJournal(server, 'GEN-TIDES')
  const replayed = await readJournal(server, 'GEN-TIDES', { useSnapshots: false })
  assert.deepEqual(reloaded.state.campaign_scenario, scenario)
  assert.deepEqual(replayed.state.npc_world.profiles[boss.id], sheet)
  assert.deepEqual(replayed.state.campaign_scenario, scenario)
  assert.deepEqual(replayed.state.campaignConcept, journal.state.campaignConcept)

  // Другой код — другой сид и другой сюжет того же мира.
  await createCampaign(admin, { code: 'GEN-TIDES-2', name: '', bootstrap: bootstrap('adventure') })
  const other = (await readJournal(server, 'GEN-TIDES-2')).state.campaign_scenario
  assert.ok(other)
  assert.notEqual(other.id, scenario.id)

  await createCampaign(admin, {
    code: 'GEN-CLASSIC', name: '', bootstrap: { ...bootstrap('adventure'), rulesetId: 'dnd_5e_2014' },
  })
  const classic = (await readJournal(server, 'GEN-CLASSIC')).state
  const classicBoss = finaleBeat(classic.campaign_scenario).boss
  const classicSheet = classic.npc_world.profiles[classicBoss.npc_id]
  assert.equal(classicSheet.profile_id, `scenario-boss-${classic.campaign_scenario.generated.boss_monster}`)
  assert.match(classicSheet.features[0].description, /MM14/u)

  // Бесконечная кампания живёт без сценария, Асстохан — по авторскому.
  await createCampaign(admin, { code: 'GEN-PERSISTENT', name: '', bootstrap: bootstrap('persistent') })
  const persistent = (await readJournal(server, 'GEN-PERSISTENT')).state
  assert.equal(Object.hasOwn(persistent, 'campaign_scenario'), false)
  assert.equal(persistent.campaignConcept.arc, undefined)
  await createCampaign(admin, { code: 'GEN-ASTOHAN', name: '', bootstrap: bootstrap('adventure', 'astohan-plains') })
  const astohan = (await readJournal(server, 'GEN-ASTOHAN')).state
  assert.equal(Object.hasOwn(astohan, 'campaign_scenario'), false)
  assert.equal(astohan.campaignConcept.arc.scenario_id, 'astohan-dragon-hunt')
})

async function seededCampaign(code) {
  return normalizeCampaignState(await createCampaignState({
    code, worldTemplateId: TEMPLATE_ID, players: [HERO], campaignMode: 'adventure', startLevel: 3,
  }))
}

async function openCampaign(server, admin, code, state) {
  await createCampaign(admin, { code, name: 'Сюжет по сиду', state })
  return (await addPlayer(server, admin, code, { heroIds: [HERO_ID], name: `Игрок ${code}` })).client
}

async function say(player, code, action, key) {
  const body = { campaign_id: code, actor_id: HERO_ID, action, idempotency_key: key }
  let answer = expectStatus(await player.post('/api/narrate', body))
  if (answer.check && !answer.mechanics?.some((event) => event.event_type === 'AbilityCheckResolved')) {
    const rolled = expectStatus(await player.post('/api/roll', { checkId: answer.check.check_id, playerId: HERO_ID, campaignId: code }))
    assert.equal(rolled.success, true, `${action}: бросок 20 должен пройти СЛ ${rolled.difficulty}`)
    answer = expectStatus(await player.post('/api/narrate', { ...body, idempotency_key: `${key}:roll`, roll: { roll_id: rolled.roll_id } }))
  }
  return answer
}

test('улику сценария по сиду открывают поиск по теме и разговор с хранителем', { timeout: runnerTimeout(180_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-generated-clues-', dice: MAX_D20 })
  const { client: admin } = await setupAdmin(server)
  const code = 'GEN-CLUES'
  const state = await seededCampaign(code)
  const scenario = (await serverCall('campaignScenario', state))
  assert.ok(scenario?.id?.startsWith('gen-'), 'сценарий по сиду в состоянии')
  const [searched, told] = startCard(scenario).secrets
  const player = await openCampaign(server, admin, code, state)
  const room = async () => expectStatus(await player.get(`/api/rooms/${code}`)).state

  const searchedId = await clueFactId(scenario, searched.id)
  assert.equal(found(await room(), searchedId), 0, 'до поиска улика скрыта')
  const search = await say(player, code, `Осматриваю место и ищу следы: ${searched.topic}.`, 'gen-search')
  const afterSearch = await room()
  assert.equal(found(afterSearch, searchedId), 1, `поиск по теме открыл улику (${search.provider}: ${search.narration})`)
  assert.ok(JSON.stringify(afterSearch.worldMemory).includes(searched.clue.slice(0, 40)), 'текст улики у отряда')

  const toldId = await clueFactId(scenario, told.id)
  const holder = afterSearch.social.npcs.find((npc) => told.holders.includes(npc.id))
  assert.ok(holder, `хранитель ${told.holders} стоит в сцене`)
  assert.equal(found(afterSearch, toldId), 0)
  const talk = await say(player, code, `Убеждаю ${holder.name} рассказать ${told.lead}.`, 'gen-talk')
  const afterTalk = await room()
  assert.equal(found(afterTalk, toldId), 1, `хранитель рассказал по теме (${talk.provider}: ${talk.narration})`)

  const journal = await readJournal(server, code)
  const replayed = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replayed.state.worldMemory, journal.state.worldMemory, 'replay сохраняет улики')
  assert.deepEqual(replayed.state.campaign_scenario, journal.state.campaign_scenario)
})

test('логово главного противника достижимо переходами, и противник ждёт там', { timeout: runnerTimeout(180_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-generated-finale-' })
  const { client: admin } = await setupAdmin(server)
  const code = 'GEN-FINALE'
  let state = await seededCampaign(code)
  const scenario = await serverCall('campaignScenario', state)
  const finale = finaleBeat(scenario)
  for (let hop = 0; hop < 10 && state.scene.location_id !== finale.boss.location_id; hop += 1) {
    const { sceneArgs } = await planScene({ state, decision: `Идём в ${finale.boss.location_id}`, destinationLocationId: finale.boss.location_id })
    state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `${code}:hop:${hop}`, scene_args: sceneArgs }], state, {
      fixed: 10, context: { isAdmin: true },
    })).state)
  }
  assert.equal(state.scene.location_id, finale.boss.location_id, 'отряд дошёл до логова')
  assert.equal(await serverCall('scenarioLocationId', state), finale.boss.location_id)
  const boss = state.social.npcs.find((npc) => npc.id === finale.boss.npc_id)
  assert.ok(boss, 'противник в кампании')
  assert.equal(boss.location_id, finale.boss.location_id)
  assert.ok(state.npc_world.placements.some((placement) => placement.npc_id === boss.id),
    `противник стоит на карте логова: ${JSON.stringify(state.npc_world.placements.map((placement) => placement.npc_id))}`)

  // То же состояние сервер принимает и отдаёт игроку без сценария.
  await openCampaign(server, admin, code, state)
  const journal = await readJournal(server, code)
  assert.deepEqual(journal.state.campaign_scenario, scenario)
  assert.equal(journal.state.scene.location_id, finale.boss.location_id)
})
