// Решение владельца Р25 «обращение по должности»: в зале Штормберга «спрашиваю
// короля», «обещаю маршалу», «называю архивиста лжецом», «оскорбляю
// посланницу» доходят до Ареса, Ивары, Орена и Миры — слова должности берутся
// из `role` и меток собеседника в данных мира, склонения — тем же разбором
// имён (`intent_parser::resolve_present_social_actors`). Имя старше должности.
// Двое с одной должностью — уточнение «кому именно» с обоими именами, без
// записи. Обещание без срока получает три дня (Р23), оскорбление — сдвиг
// отношения без броска (Р24). Replay и перезапуск сходятся.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const ARES = 'astohan-ares'
const IVARA = 'astohan-ivara'
const OREN = 'astohan-oren'
const MIRA = 'astohan-mira'

const hero = (id, name) => ({
  id, character: name, name, hp: 30, maxHp: 30, armor: 14,
  abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
  inventory: [], currency: { copper: 0, silver: 0, gold: 20, platinum: 0 },
})
const HEROES = [hero('lucky', 'Везунчик'), hero('unlucky', 'Неудачник')]
const DICE = { format: 'skazanie.test-dice/1', rules: [{ actor: '^lucky$', sides: 20, value: 'max' }, { actor: '^unlucky$', sides: 20, value: 'min' }] }

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)

/** Кампания в Штормберге, по аккаунту на героя; `prepare` правит состояние до создания. */
async function table(t, code, prepare = () => {}) {
  const server = await startTestServer(t, { dice: DICE, storagePrefix: 'skazanie-address-role-' })
  const { client: admin } = await setupAdmin(server)
  const state = await normalizeCampaignState(await createCampaignState({ code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', players: HEROES, campaignMode: 'adventure' }))
  prepare(state)
  await createCampaign(admin, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const players = Object.fromEntries(await Promise.all(['lucky', 'unlucky'].map(async (id) => [id, (await addPlayer(server, admin, code, { heroIds: [id] })).client])))
  const say = async (actor, action, key) => expectStatus(await players[actor].post('/api/narrate', { campaign_id: code, actor_id: actor, action, idempotency_key: key }))
  const journal = (options) => readJournal(server, code, options)
  /** События одной реплики: всё, что журнал записал после `before`. */
  const turn = async (actor, action, key) => {
    const before = (await journal()).events.length
    const body = await say(actor, action, key)
    return { body, narration: String(body.narration), events: (await journal()).events.slice(before) }
  }
  return { server, say, journal, turn }
}

test('по должности: король, маршал, архивист и посланница в зале Штормберга; имя старше должности', { timeout: runnerTimeout(240_000) }, async (t) => {
  const { server, journal, turn } = await table(t, 'ADDRESS-ROLE')

  // Вопрос по должности — разговор с королём.
  const ask = await turn('lucky', 'Спрашиваю короля о награде', 'ask-king')
  assert.deepEqual(ofType(ask.events, 'NpcConversationRecorded').map((event) => event.payload.conversation?.npc_id), [ARES], ask.narration)

  // Обещание по должности, без срока — маршалу и на три дня (Р23).
  const promise = await turn('lucky', 'Обещаю маршалу вернуться', 'promise-marshal')
  const recorded = ofType(promise.events, 'NpcPromiseRecorded').map((event) => event.payload.promise)
  assert.equal(recorded.length, 1, promise.narration)
  assert.equal(recorded[0].npc_id, IVARA)
  assert.equal(recorded[0].text, 'вернуться')
  assert.equal(recorded[0].deadline_minutes - recorded[0].created_at_minutes, 3 * 24 * 60, 'срок по умолчанию — три дня')
  assert.match(promise.narration, /Три дня\. Я запомню\./u, promise.narration)

  // Оскорбление по должности — Орен, без броска, отношение вниз (Р24).
  const insult = await turn('unlucky', 'Называю архивиста лжецом', 'insult-archivist')
  assert.deepEqual(ofType(insult.events, 'AbilityCheckResolved'), [], `оскорбление без броска: ${insult.narration}`)
  const dropped = ofType(insult.events, 'NpcRelationshipAdjusted')
  assert.equal(dropped.length, 1, insult.narration)
  assert.equal(dropped[0].payload.npc_id, OREN)
  assert.equal(dropped[0].payload.reason, 'insult')
  assert.ok(dropped[0].payload.delta < 0, JSON.stringify(dropped[0].payload))

  const envoy = await turn('lucky', 'Оскорбляю посланницу', 'insult-envoy')
  assert.deepEqual(ofType(envoy.events, 'NpcRelationshipAdjusted').map((event) => [event.payload.npc_id, event.payload.reason]), [[MIRA, 'insult']], envoy.narration)

  // Имя старше должности: «король» со строчной — тема, а не собеседник.
  const named = await turn('lucky', 'Спрашиваю Орена о короле', 'ask-oren')
  assert.deepEqual(ofType(named.events, 'NpcConversationRecorded').map((event) => event.payload.conversation?.npc_id), [OREN], named.narration)

  // Replay с нуля и перезапуск сходятся.
  const live = (await journal()).state.social
  assert.deepEqual((await journal({ useSnapshots: false })).state.social, live)
  await server.restart()
  assert.deepEqual((await journal()).state.social, live)
})

test('двое с одной должностью: уточнение с обоими именами без записи, по имени — тот, кого назвали', { timeout: runnerTimeout(240_000) }, async (t) => {
  const { journal, turn } = await table(t, 'ADDRESS-TWO', (state) => {
    const ares = state.social.npcs.find((npc) => npc.id === ARES)
    for (const [id, name] of [['gallery-guard-bran', 'Бран Кольт'], ['gallery-guard-tora', 'Тора Вейл']]) {
      state.social.npcs.push({ id, name, role: 'стражник галереи', location: ares.location, available: true, visibility: 'party', tags: ['guard'] })
    }
  })

  for (const [action, key] of [['Спрашиваю стражника о дороге на север', 'ask-guard'], ['Обещаю стражнику вернуться', 'promise-guard'], ['Называю стражника трусом', 'insult-guard']]) {
    const version = (await journal()).current_state_version
    const answer = await turn('lucky', action, key)
    assert.match(answer.narration, /Бран Кольт/u, `${action}: ${answer.narration}`)
    assert.match(answer.narration, /Тора Вейл/u, `${action}: ${answer.narration}`)
    assert.deepEqual(ofType(answer.events, 'NpcPromiseRecorded'), [], action)
    assert.deepEqual(ofType(answer.events, 'NpcRelationshipAdjusted'), [], action)
    assert.deepEqual(ofType(answer.events, 'NpcConversationRecorded'), [], action)
    assert.equal((await journal()).current_state_version, version, `${action}: уточнение ничего не пишет`)
  }

  const bran = await turn('unlucky', 'Спрашиваю Брана о дороге на север', 'ask-bran')
  assert.deepEqual(ofType(bran.events, 'NpcConversationRecorded').map((event) => event.payload.conversation?.npc_id), ['gallery-guard-bran'], bran.narration)
})
