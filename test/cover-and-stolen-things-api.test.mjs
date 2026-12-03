// Решения владельца Р18 и Р19 через HTTP на Пепельной заставе Асстохана.
//
// Р18: «прячусь» на виду, когда рядом нечем укрыться, — ответ без броска и без
// цены: «здесь негде укрыться» и где ближайшее укрытие. У укрытия — прежняя
// проверка Скрытности. Р19: украденный журнал уходит с карты у всех, поиск на
// месте его больше не находит, а прочитать его можно в другом месте — один
// раз, тем же фактом находки, что при осмотре. Повтор ключа и перезапуск
// сходятся. Кости: у Мирель каждая d20 — 20, у Борена — 1.
import assert from 'node:assert/strict'
import test from 'node:test'

import { campaignScenario, createCampaignState, normalizeCampaignState, planScene, resolveCommands, scenarioClueFactId } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const DICE = {
  format: 'skazanie.test-dice/1',
  rules: [
    { actor: '^mirel$', sides: 20, value: 20 },
    { actor: '^boren$', sides: 20, value: 1 },
  ],
}

const PLAYERS = [
  { id: 'mirel', character: 'Мирель', name: 'Мирель', characterClass: 'rogue', level: 3, hp: 24, maxHp: 24, armor: 14, abilities: { str: 10, dex: 16, con: 12, int: 12, wis: 14, cha: 12 }, classSkillProficiencies: ['stealth', 'sleight_of_hand', 'perception'], inventory: [] },
  { id: 'boren', character: 'Борен', name: 'Борен', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30, armor: 16, abilities: { str: 16, dex: 10, con: 14, int: 9, wis: 10, cha: 10 }, inventory: [] },
]

const LOCATION = 'astohan-ash-watch'
const JOURNAL_PROP = 'astohan-ash-watch:burnt-journal'

// Отряд выходит из Штормберга к заставе; на месте Мирель стоит на открытом
// месте (61, 30), Хальвар — на виду, груда камней (61–62, 26–27) — в двух шагах.
async function arrive(code) {
  let state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players: PLAYERS })
  for (let hop = 0; hop < 8 && state.scene.location_id !== LOCATION; hop += 1) {
    const { sceneArgs } = await planScene({ state, decision: `В ${LOCATION}`, destinationLocationId: LOCATION })
    state = await normalizeCampaignState((await resolveCommands([{ command_type: 'AdvanceScene', command_id: `arrive-${hop}`, scene_args: sceneArgs }], state, { fixed: 10, context: { isAdmin: true } })).state)
  }
  assert.equal(state.scene.location_id, LOCATION)
  return state
}

async function setup(t, code) {
  const state = await arrive(code)
  const server = await startTestServer(t, { storagePrefix: 'skazanie-cover-stolen-', dice: DICE })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: {
    sessionCode: code, partyMemberIds: state.partyMemberIds, players: state.players, activePlayerId: 'mirel',
    ruleset_id: state.ruleset_id, ruleset_version: state.ruleset_version, enabled_rule_packs: state.enabled_rule_packs,
    campaignConcept: state.campaignConcept, adventure: state.adventure, worldMemory: state.worldMemory, social: state.social,
    worldMap: state.worldMap, scene: state.scene, mechanics: state.mechanics,
  } })
  const clients = {
    admin,
    mirel: (await addPlayer(server, admin, code, { heroIds: ['mirel'], email: `${code.toLowerCase()}-mirel@example.test`, name: 'Мирель' })).client,
    boren: (await addPlayer(server, admin, code, { heroIds: ['boren'], email: `${code.toLowerCase()}-boren@example.test`, name: 'Борен' })).client,
  }
  let serial = 0
  // Заявка до конца: карточка броска, бросок и исход тем же ключом.
  async function act(hero, action) {
    const key = `${hero}-${++serial}`
    const narrate = (extra) => clients[hero].post('/api/narrate', { campaignId: code, actor_id: hero, action, idempotency_key: key, ...extra })
    const offer = expectStatus(await narrate({ manual_roll: true }))
    if (!offer.check?.check_id) return { offer, key, replay: () => narrate({ manual_roll: true }) }
    const roll = expectStatus(await clients[hero].post('/api/roll', { campaignId: code, playerId: hero, checkId: offer.check.check_id }))
    const body = { roll: { roll_id: roll.roll_id } }
    const result = expectStatus(await narrate(body))
    return { offer, result, key, replay: () => narrate(body) }
  }
  const room = async (hero = 'mirel') => expectStatus(await clients[hero].get(`/api/rooms/${code}`)).state
  const journal = async () => (await readJournal(server, code)).events
  const scenario = await campaignScenario(state)
  return { server, clients, act, room, journal, scenario }
}

const STORMBERG = 'astohan-stormberg'

/** Переход после голоса ставит сервер: ждём его в комнате. */
async function waitFor(read, check, { timeoutMs = runnerTimeout(15_000) } = {}) {
  const until = Date.now() + timeoutMs
  for (;;) {
    const view = await read()
    if (check(view) || Date.now() > until) return view
    await new Promise((done) => setTimeout(done, 100))
  }
}

const ofType = (events, type) => (events ?? []).filter((event) => event.event_type === type)
const committed = (events) => events.map((event) => event.event_type).filter((type) => type !== 'ActionDeclared')

test('«прячусь» на виду: без укрытия — ответ без броска с ближайшим укрытием, у камней — проверка; ключ и перезапуск', { timeout: runnerTimeout(180_000) }, async (t) => {
  const code = 'COVER-ASH-WATCH'
  const { server, clients, act, room, journal } = await setup(t, code)

  const before = (await journal()).length
  const exposed = await act('mirel', 'Прячусь, чтобы меня никто не заметил')
  const text = String(exposed.offer.narration)
  assert.equal(exposed.offer.check, undefined, `без броска: ${text}`)
  assert.match(text, /^Здесь негде укрыться: /u)
  assert.match(text, /На виду: Хальвар\./u)
  assert.match(text, /Ближайшее укрытие — камни, в двух шагах к северо-востоку: сначала нужно туда дойти\./u)
  assert.match(text, /Попытка ничего не расходует\.$/u)
  assert.equal(exposed.offer.clarification, undefined, 'ответ, а не открытое уточнение')
  assert.deepEqual(committed((await journal()).slice(before)), [], 'ни скрытности, ни цены')
  // Тот же ключ — тот же ответ, журнал не растёт.
  const again = expectStatus(await exposed.replay())
  assert.equal(again.narration, exposed.offer.narration)
  assert.deepEqual(committed((await journal()).slice(before)), [])

  // Шаг к камням — и прежняя проверка Скрытности.
  expectStatus(await sendCommand(clients.mirel, code, 'mirel-to-rocks', { command_type: 'MoveActor', actor_id: 'mirel', to: { x: 61, y: 28 } }))
  const hide = await act('mirel', 'Прячусь за камнями, чтобы меня никто не заметил')
  assert.equal(hide.offer.check?.skill, 'stealth', String(hide.offer.narration))
  assert.equal(hide.result.free_action_outcome, 'check_success')
  const hidden = ofType(hide.result.mechanics, 'ConditionAdded').find((event) => event.payload.condition === 'hidden')
  assert.equal(hidden?.payload.duration, 'until-revealed')
  const replayed = expectStatus(await hide.replay())
  assert.equal(replayed.idempotent_replay, true)
  assert.equal((await journal()).filter((event) => event.event_type === 'ConditionAdded' && event.payload.condition === 'hidden').length, 1)

  const check = async () => {
    const conditions = (await room('mirel')).mechanics?.conditions?.mirel ?? []
    assert.ok(conditions.some((condition) => condition.id === 'hidden' && condition.duration === 'until-revealed'), JSON.stringify(conditions))
  }
  await check()
  await server.restart()
  await check()
})

test('краденый журнал уходит с карты у всех, поиск его не находит, а прочесть его можно в Штормберге один раз', { timeout: runnerTimeout(240_000) }, async (t) => {
  const code = 'STOLEN-ASH-JOURNAL'
  const { server, clients, act, room, journal, scenario } = await setup(t, code)
  const journalFact = await scenarioClueFactId(scenario, 'ash-journal')
  const discoveries = (events) => ofType(events, 'WorldFactRecorded').filter((event) => event.payload.fact.predicate === 'discovery')
  const onMap = (view) => (view.scene?.map?.props ?? []).some((prop) => prop.id === JOURNAL_PROP)
  assert.ok(onMap((await readJournal(server, code)).state), 'журнал лежит на карте заставы')

  const take = await act('mirel', 'Пока никто не смотрит, тайком прячу журнал себе за пазуху')
  assert.equal(take.result.free_action_outcome, 'check_success', String(take.result?.narration))
  assert.equal(ofType(take.result.mechanics, 'ItemGranted')[0]?.payload.item.id, 'stolen:ash-journal')
  const pocketed = ofType(await journal(), 'SceneThingPocketed')
  assert.equal(pocketed.length, 1)
  assert.deepEqual(pocketed[0].payload.removed_prop_ids, [JOURNAL_PROP])

  const mapGone = async () => {
    assert.ok(!onMap((await readJournal(server, code)).state), 'журнала на карте сервера нет')
    for (const hero of ['mirel', 'boren']) assert.ok(!onMap(await room(hero)), `${hero}: журнала на карте нет`)
    const borenView = await room('boren')
    const mirelSeen = borenView.players.find((player) => player.id === 'mirel')
    assert.ok(!mirelSeen?.inventory?.some((item) => item.origin === 'stolen'), 'краденое чужим не видно')
    const mirel = (await room('mirel')).players.find((player) => player.id === 'mirel')
    assert.ok(mirel.inventory.some((item) => item.id === 'stolen:ash-journal' && item.origin === 'stolen'), 'журнал в сумке вора')
  }
  await mapGone()

  // Поиск на месте журнала больше не находит: остальные тайны — да, потом «нечего искать».
  const found = []
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const search = await act('mirel', 'Осматриваю караулку и всё вокруг неё')
    if (!search.offer.check) {
      assert.match(String(search.offer.narration), /больше нечего искать/u)
      break
    }
    found.push(...discoveries(search.result.visible_state_changes).map((event) => event.payload.fact.supersedes_fact_id))
  }
  assert.ok(found.length > 0, 'остальные тайны заставы находятся')
  assert.ok(!found.includes(journalFact), 'унесённый журнал поиском не находится')

  // Отряд голосует за дорогу назад в Штормберг — журнал читают уже там.
  const view = await room('mirel')
  const named = (id) => view.worldMap.locations.find((entry) => entry.id === id).name
  expectStatus(await clients.mirel.post('/api/narrate', {
    campaignId: code, actor_id: 'mirel', idempotency_key: 'travel-offer',
    action: `[ГЛОБАЛЬНАЯ КАРТА] [destination_location_id=${encodeURIComponent(STORMBERG)}] Отряд предлагает отправиться из «${named(LOCATION)}» в «${named(STORMBERG)}». Выбранный путь: ${named(LOCATION)} → ${named(STORMBERG)}.`,
  }))
  const vote = (await room('mirel')).agentInteraction
  assert.equal(vote?.status, 'open', 'дорогу решает голосование отряда')
  for (const hero of ['mirel', 'boren']) {
    const path = `/api/campaigns/${code}/party-decisions/${encodeURIComponent(vote.id)}/votes`
    const reply = expectStatus(await clients[hero].post(path, { actor_id: hero, option_id: vote.options[0].id, idempotency_key: `vote-${hero}` }))
    if (reply.state?.agentInteraction?.status !== 'open') break
  }
  const arrived = await waitFor(() => room('mirel'), (state) => state.scene?.location_id === STORMBERG)
  assert.equal(arrived.scene.location_id, STORMBERG, 'отряд в Штормберге')
  assert.ok(!arrived.mechanics?.combat?.active, 'в Штормберге не бой')

  // Без своей вещи чтение ничего не открывает: журнал в сумке Мирель, а тема
  // заявки унесённую улику на месте не находит.
  const foreignFrom = (await journal()).length
  const foreign = await act('boren', 'Читаю обгоревший журнал')
  const foreignEvents = (await journal()).slice(foreignFrom)
  assert.deepEqual(ofType(foreignEvents, 'CarriedThingRead'), [], String(foreign.offer.narration))
  assert.ok(!discoveries(foreignEvents).some((event) => event.payload.fact.supersedes_fact_id === journalFact), String(foreign.offer.narration))

  const before = (await journal()).length
  const read = await act('mirel', 'Достаю обгоревший журнал и читаю последние страницы')
  assert.equal(read.offer.check, undefined, 'чтение без броска')
  assert.match(String(read.offer.narration), /Редстоуновка/u)
  const readEvents = (await journal()).slice(before)
  assert.equal(ofType(readEvents, 'CarriedThingRead').length, 1, String(read.offer.narration))
  const facts = discoveries(readEvents)
  assert.equal(facts.length, 1)
  assert.equal(facts[0].payload.fact.supersedes_fact_id, journalFact, 'тот же факт находки, что при осмотре')
  assert.equal(facts[0].visibility, 'party')
  // Повтор ключа — прежний коммит.
  expectStatus(await read.replay())
  assert.equal(ofType(await journal(), 'CarriedThingRead').length, 1)

  // Повторное чтение — короткий ответ, без события.
  const rereadFrom = (await journal()).length
  const reread = await act('mirel', 'Перечитываю журнал')
  assert.equal(reread.offer.check, undefined)
  assert.match(String(reread.offer.narration), /нового там нет/u)
  assert.equal(reread.offer.clarification, undefined)
  assert.deepEqual(committed((await journal()).slice(rereadFrom)), [])

  const known = async () => {
    for (const hero of ['mirel', 'boren']) {
      const view = await room(hero)
      assert.ok(view.worldMemory.facts.some((fact) => fact.predicate === 'discovery' && fact.supersedes_fact_id === journalFact), `${hero}: отряд знает, что в журнале`)
    }
    const borenView = await room('boren')
    assert.ok(!borenView.players.find((player) => player.id === 'mirel')?.inventory?.some((item) => item.origin === 'stolen'), 'краденое чужим не видно и после чтения')
  }
  await known()
  await server.restart()
  await known()
  assert.equal(ofType(await journal(), 'CarriedThingRead').length, 1, 'после перезапуска — одно чтение')
})
