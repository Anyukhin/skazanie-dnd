// План Асстохана, 5.4 «Встречи по месту» (находка П8): у озера и в
// проклятом лесу встреча — из таблицы места, а не из общей темы; состав
// выбирают кости сервера, повтор ключа и перезапуск его не меняют; в мирном
// месте драки нет. Модель не нужна: шаг делает запасная политика Режиссёра.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, planScene, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const LAKE = 'astohan-mirror-lake'
const WOODS = 'astohan-cursed-woods'
const CAMP = 'astohan-quiet-watch-camp'
const PLAYERS = [
  { id: 'lada', character: 'Лада', characterClass: 'barbarian', level: 7, hp: 68, maxHp: 68, abilities: { str: 16, dex: 14, con: 15, int: 9, wis: 12, cha: 11 }, inventory: [] },
  { id: 'gleb', character: 'Глеб', characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] },
]
// Кости по кругу: разные броски на варианте и числе, без ручного выбора.
const DICE = { format: 'skazanie.test-dice/1', rules: [{ value: 'max' }] }
const LAKE_TYPES = new Set(['elemental', 'aberration', 'monstrosity'])
const WOODS_TYPES = new Set(['undead'])

const opening = createCampaignState({
  code: 'PLACE-BASE', worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players: PLAYERS,
})

/** Отряд уже в месте `location_id`: приход — коммитом сборки. Сценарий ведёт
 * первым шагом к озеру; другое место — та же сцена под его карточкой. */
const arrivedAt = (location_id) => opening.then(async (state) => {
  const { sceneArgs } = await planScene({ state, decision: `Идём в ${location_id}`, destinationLocationId: LAKE })
  const arrived = await normalizeCampaignState((await resolveCommands([{
    command_type: 'AdvanceScene', command_id: `arrive-${location_id}`, scene_args: sceneArgs,
  }], state, { fixed: 10, context: { isAdmin: true } })).state)
  if (location_id === LAKE) return arrived
  const name = arrived.worldMap.locations.find((location) => location.id === location_id).name
  return { ...arrived, scene: { ...arrived.scene, location_id, location: name, title: name }, worldMap: { ...arrived.worldMap, currentLocationId: location_id } }
})

/** Встреча прихода места уже была: следующая просьба — жребий таблицы. */
const arrivalHeld = (location_id) => ({ director_history: [
  { intent: { type: 'request_encounter', theme: 'wilderness', difficulty: 'hard', reason: `scenario-arrival:${location_id}` } },
  { intent: { type: 'continue_exploration', reason: 'Отряд осматривается.' } },
] })

async function startTable(t) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-place-encounters-api-', dice: DICE })
  const { client: owner } = await setupAdmin(server)
  await pause(runnerTimeout(1_000))
  return { server, owner }
}

async function astohanTable({ server, owner }, code, { at = opening, autonomy } = {}) {
  const state = await at
  await createCampaign(owner, { code, state: {
    sessionCode: code, partyMemberIds: state.partyMemberIds, players: state.players, activePlayerId: 'lada',
    ruleset_id: state.ruleset_id, ruleset_version: state.ruleset_version, enabled_rule_packs: state.enabled_rule_packs,
    campaignConcept: state.campaignConcept, adventure: state.adventure, worldMemory: state.worldMemory, social: state.social,
    worldMap: state.worldMap, scene: state.scene,
    ...(autonomy ? { autonomy } : {}),
  } })
  const lada = (await addPlayer(server, owner, code, { heroIds: ['lada'], email: `${code.toLowerCase()}-lada@example.test`, name: 'Лада' })).client
  const room = async () => expectStatus(await lada.get(`/api/rooms/${code}`)).state
  const events = async () => (await readJournal(server, code)).events
  const say = async (key, action) => expectStatus(await lada.post('/api/narrate', { campaignId: code, actor_id: 'lada', action, idempotency_key: key }))
  return { server, owner, lada, room, events, say, code }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const count = (events, type) => events.filter((event) => event.event_type === type).length
const staged = (events) => events.filter((event) => event.event_type === 'EncounterCreated').map((event) => event.payload.encounter)

function assertPlaceEncounter(encounter, types, label) {
  assert.ok(encounter.place_table?.variant_id, `${label}: состав из таблицы места: ${JSON.stringify(encounter.place_table)}`)
  assert.equal(encounter.place_table.ruleset_id, 'dnd_5e_2014', label)
  const kinds = encounter.enemies.map((enemy) => String(enemy.creature_type ?? '').toLowerCase())
  assert.ok(kinds.length > 0 && kinds.length <= 5, `${label}: группа по числу героев (два героя — не больше пяти): ${kinds.length}`)
  assert.ok(!kinds.includes('dragon'), `${label}: драконов нет`)
  for (const kind of kinds) assert.ok(types.has(kind), `${label}: ${kind} — не существо этого места`)
  assert.ok(encounter.threat.spent_xp <= encounter.threat.budget_xp, `${label}: в бюджете`)
}

test('у озера по приходу выходит морской змей, повтор ключа и перезапуск сходятся', { timeout: runnerTimeout(120_000) }, async (t) => {
  const table = await astohanTable(await startTable(t), 'PLACE-LAKE', { at: arrivedAt(LAKE) })
  const first = await table.say('go-1', 'продолжим')
  assert.equal(first.intent?.type, 'request_encounter')
  assert.equal(first.intent?.reason, `scenario-arrival:${LAKE}`)
  let events = await table.events()
  const [encounter] = staged(events)
  assertPlaceEncounter(encounter, LAKE_TYPES, 'озеро')
  assert.equal(encounter.place_table.variant_id, 'lake-serpent', 'приход даёт обещанного змея')
  assert.equal(encounter.place_table.arrival, true)
  const view = await table.room()
  assert.ok(view.enemies.some((enemy) => enemy.name === 'Морской змей 1'), `игрок видит змея: ${view.enemies.map((enemy) => enemy.name)}`)

  const repeat = await table.say('go-1', 'продолжим')
  assert.equal(repeat.idempotent_replay, true, 'повтор ключа — прежний ход')
  events = await table.events()
  assert.equal(count(events, 'EncounterCreated'), 1, 'повтор ключа не бросает кости заново')
  const before = events.length
  await table.server.restart()
  await pause(500)
  const restarted = await table.room()
  assert.equal(restarted.mechanics.encounter?.id, view.mechanics.encounter.id)
  assert.deepEqual(restarted.enemies.map((enemy) => [enemy.id, enemy.name]), view.enemies.map((enemy) => [enemy.id, enemy.name]), 'после перезапуска тот же состав')
  assert.equal((await table.events()).length, before, 'перезапуск ничего не дописывает')
})

test('озеро и проклятый лес по просьбе дают свои составы, без драконов и толпы', { timeout: runnerTimeout(180_000) }, async (t) => {
  const host = await startTable(t)
  const seen = new Map()
  for (const [place, types] of [[LAKE, LAKE_TYPES], [WOODS, WOODS_TYPES]]) {
    for (const index of [1, 2]) {
      const table = await astohanTable(host, `PLACE-${place === LAKE ? 'L' : 'W'}${index}`, { at: arrivedAt(place), autonomy: arrivalHeld(place) })
      const reply = await table.say(`fight-${index}`, 'ищем бой')
      assert.equal(reply.intent?.type, 'request_encounter', `${place}: просьба о бое`)
      const [encounter] = staged(await table.events())
      assertPlaceEncounter(encounter, types, place)
      seen.set(place, [...(seen.get(place) ?? []), encounter.place_table.variant_id])
    }
  }
  const lake = new Set(seen.get(LAKE))
  const woods = new Set(seen.get(WOODS))
  assert.ok([...lake].every((id) => id.startsWith('lake-')), `озеро: ${[...lake]}`)
  assert.ok([...woods].every((id) => id.startsWith('oath-')), `лес: ${[...woods]}`)
})

test('в лагере Тихой Стражи драки нет: ни по просьбе, ни шагами Режиссёра', { timeout: runnerTimeout(120_000) }, async (t) => {
  const table = await astohanTable(await startTable(t), 'PLACE-CAMP', { at: arrivedAt(CAMP) })
  assert.equal((await table.room()).scene.location_id, CAMP)
  const words = await table.say('fight-1', 'ищем бой')
  assert.match(words.narration, /драться не с кем/u, 'честный отказ сценой')
  const asked = expectStatus(await table.lada.post(`/api/campaigns/${table.code}/autonomy/advance`, { idempotency_key: 'ask-1', actor_id: 'lada', player_action: 'Ищем бой с теми, кто разорил эти земли' }))
  assert.equal(asked.no_fight_here, true, 'просьба через шаг Режиссёра — тот же отказ')
  assert.equal(asked.narration, words.narration, 'одна формулировка отказа')
  for (const index of [1, 2, 3]) {
    expectStatus(await table.lada.post(`/api/campaigns/${table.code}/autonomy/advance`, { idempotency_key: `step-${index}`, actor_id: 'lada' }))
  }
  const events = await table.events()
  assert.equal(count(events, 'EncounterCreated'), 0, 'шаги Режиссёра в мирном месте встречу не ставят')
  assert.equal(((await table.room()).enemies ?? []).length, 0)
})
