// План Асстохана, 4.2 «Режиссёр действует сам» (находка П7): встреча места
// сценария выходит по приходу без просьбы игрока, «продолжим» всегда что-то
// меняет, бой по просьбе понимает живые фразы. Модель не нужна: шаг делает
// запасная политика Режиссёра.
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState, normalizeCampaignState, planScene, resolveCommands } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const LAKE = 'astohan-mirror-lake'
const ARRIVAL_REASON = `scenario-arrival:${LAKE}`
const PLAYERS = [
  { id: 'lada', character: 'Лада', characterClass: 'barbarian', level: 7, hp: 68, maxHp: 68, abilities: { str: 16, dex: 14, con: 15, int: 9, wis: 12, cha: 11 }, inventory: [] },
  { id: 'gleb', character: 'Глеб', characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] },
]
const STALL = /пока ничего не меняется/iu
const DICE = { format: 'skazanie.test-dice/1', rules: [{ value: 'max' }] }

const opening = createCampaignState({
  code: 'DIRECTOR-BASE', worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players: PLAYERS,
})

/** Тот же отряд уже у озера: приход — коммитом сборки, без стадии Режиссёра. */
const atLake = opening.then(async (state) => {
  const { sceneArgs } = await planScene({ state, decision: 'Идём к озеру', destinationLocationId: LAKE })
  return normalizeCampaignState((await resolveCommands([{
    command_type: 'AdvanceScene', command_id: 'arrive-lake', scene_args: sceneArgs,
  }], state, { fixed: 10, context: { isAdmin: true } })).state)
})

/** Встреча озера уже была: метка прихода в истории Режиссёра. */
const LAKE_FOUGHT = { director_history: [{ intent: { type: 'request_encounter', theme: 'wilderness', difficulty: 'hard', reason: ARRIVAL_REASON } }] }
/** То же, и после схватки отряд осматривал берег: следующий бой — уже не повтор шага Режиссёра. */
const LAKE_HELD = { director_history: [...LAKE_FOUGHT.director_history, { intent: { type: 'continue_exploration', reason: 'После схватки отряд осматривает берег.' } }] }

/** Тестовый сервер с ведущим; кампании одного теста живут на нём рядом. */
async function startTable(t) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-director-acts-api-', dice: DICE })
  const { client: owner } = await setupAdmin(server)
  // Толчки при старте идут через 250 мс после `listen`: кампания «у озера
  // без стадии», созданная раньше них, получила бы змея от толчка старта, и
  // состояние «ждёт встреча» не сложилось бы.
  await pause(runnerTimeout(1_000))
  return { server, owner }
}

/** Кампания Асстохана с двумя игроками; `at` — исходное состояние, `autonomy` — по желанию теста. */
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
  const gleb = (await addPlayer(server, owner, code, { heroIds: ['gleb'], email: `${code.toLowerCase()}-gleb@example.test`, name: 'Глеб' })).client
  const room = async () => expectStatus(await lada.get(`/api/rooms/${code}`)).state
  const events = async () => (await readJournal(server, code)).events
  const say = async (key, action) => expectStatus(await lada.post('/api/narrate', { campaignId: code, actor_id: 'lada', action, idempotency_key: key }))
  return { server, owner, lada, gleb, room, events, say, code }
}

/** Отряд голосует за дорогу к озеру; возвращает голоса для повтора. */
async function travelToLake({ lada, gleb, room, code }) {
  const view = await room()
  const target = view.worldMap.locations.find((entry) => entry.id === LAKE)
  const current = view.worldMap.locations.find((entry) => entry.id === view.worldMap.currentLocationId)
  expectStatus(await lada.post('/api/narrate', {
    campaignId: code, actor_id: 'lada', idempotency_key: 'travel-offer',
    action: `[ГЛОБАЛЬНАЯ КАРТА] [destination_location_id=${encodeURIComponent(target.id)}] Отряд предлагает отправиться из «${current.name}» в «${target.name}». Выбранный путь: ${current.name} → ${target.name}.`,
  }))
  const vote = (await room()).agentInteraction
  assert.equal(vote?.status, 'open', 'дорогу решает голосование отряда')
  const votes = []
  for (const [client, hero] of [[lada, 'lada'], [gleb, 'gleb']]) {
    const body = { actor_id: hero, option_id: vote.options[0].id, idempotency_key: `vote-${hero}` }
    const path = `/api/campaigns/${code}/party-decisions/${encodeURIComponent(vote.id)}/votes`
    const reply = expectStatus(await client.post(path, body))
    votes.push({ client, path, body })
    if (reply.state?.agentInteraction?.status !== 'open') break
  }
  return votes
}

/** Встреча по приходу ставится после ответа на голос: ждём её в комнате. */
async function waitFor(room, check, { timeoutMs = runnerTimeout(15_000) } = {}) {
  const until = Date.now() + timeoutMs
  for (;;) {
    const view = await room()
    if (check(view) || Date.now() > until) return view
    await new Promise((done) => setTimeout(done, 100))
  }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const count = (events, type) => events.filter((event) => event.event_type === type).length
const arrivalIntents = (events) => events.filter((event) => event.event_type === 'DirectorIntentRecorded'
  && (event.payload?.intent?.reason ?? event.payload?.reason) === ARRIVAL_REASON)

/** Летопись прихода: слова игрока, описание места, выход встречи, первый ход боя — по порядку. */
async function assertArrivalChronicle(client, code, label) {
  const messages = expectStatus(await client.get(`/api/rooms/${code}`)).state.messages
  const texts = messages.map((message) => String(message.text ?? ''))
  const arrivalAt = messages.findIndex((message) => String(message.id).startsWith('director-arrival-'))
  assert.ok(arrivalAt >= 0, `${label}: строка прихода в летописи`)
  const line = texts[arrivalAt]
  const lake = line.indexOf('Озеро лежит у слияния рек')
  assert.ok(lake === 0, `${label}: строка начинается описанием озера: ${line}`)
  const enemies = line.search(/Путь преграждают|Навстречу выходят|Первый ход/u)
  assert.ok(enemies > lake, `${label}: выход встречи — после описания места: ${line}`)
  const playerAt = messages.findIndex((message) => message.speaker === 'player')
  assert.ok(playerAt >= 0 && playerAt < arrivalAt, `${label}: слова игрока — раньше`)
  const combatAt = messages.findIndex((message) => String(message.id).startsWith('combat-'))
  assert.ok(combatAt < 0 || combatAt > arrivalAt, `${label}: ход боя — после выхода встречи`)
  return messages.map((message) => message.id)
}

test('на Озере Двух Отражений змей выходит без просьбы: одна встреча, порядок летописи, повтор голоса и перезапуск сходятся', { timeout: runnerTimeout(120_000) }, async (t) => {
  const table = await astohanTable(await startTable(t), 'DIRECTOR-LAKE')
  const votes = await travelToLake(table)
  const view = await waitFor(table.room, (state) => state.mechanics?.combat?.active)
  assert.equal(view.scene.location_id, LAKE)
  assert.equal(view.mechanics?.combat?.active, true, 'бой у озера начался без просьбы игрока')
  assert.equal(view.mechanics.encounter?.theme, 'wilderness')
  assert.equal(view.mechanics.encounter?.difficulty, 'hard')
  let events = await table.events()
  assert.equal(count(events, 'EncounterCreated'), 1)
  assert.equal(count(events, 'CombatStarted'), 1)
  assert.equal(arrivalIntents(events).length, 1, 'намерение Режиссёра с меткой прихода записано событием')
  const arrival = events.findIndex((event) => event.event_type === 'SceneAdvanced')
  assert.ok(arrival >= 0 && arrival < events.findIndex((event) => event.event_type === 'EncounterCreated'), 'встреча — после прихода')
  await pause(500)
  // Второй игрок получает и описание, и бой: стадия действует от сервера.
  const glebView = expectStatus(await table.gleb.get(`/api/rooms/${table.code}`)).state
  assert.equal(glebView.mechanics?.combat?.active, true, 'второй игрок видит бой')
  assert.equal(glebView.mechanics.encounter?.id, view.mechanics.encounter.id)
  const order = await assertArrivalChronicle(table.lada, table.code, 'Лада')
  assert.deepEqual(await assertArrivalChronicle(table.gleb, table.code, 'Глеб'), order, 'у второго игрока та же летопись')

  for (const { client, path, body } of votes) await client.post(path, body)
  await pause(500)
  events = await table.events()
  assert.equal(count(events, 'SceneAdvanced'), 1, 'повтор голоса не ведёт отряд второй раз')
  assert.equal(count(events, 'EncounterCreated'), 1, 'повтор голоса не ставит вторую встречу')

  const before = events.length
  const chronicle = (await table.room()).messages.map((message) => message.id)
  await table.server.restart()
  await pause(500)
  const restarted = await table.room()
  assert.equal(restarted.mechanics?.combat?.active, true)
  assert.equal(restarted.mechanics.encounter?.id, view.mechanics.encounter.id)
  events = await table.events()
  assert.equal(events.length, before, 'перезапуск ничего не дописывает')
  assert.equal(count(events, 'EncounterCreated'), 1)
  assert.deepEqual(restarted.messages.map((message) => message.id).slice(0, chronicle.length), chronicle, 'после перезапуска летопись та же и в том же порядке')
  await assertArrivalChronicle(table.lada, table.code, 'после перезапуска')
})

test('приход записан, а стадия не успела до перезапуска: змей всё равно выходит, один раз', { timeout: runnerTimeout(120_000) }, async (t) => {
  // Кампания уже у озера, приход — коммитом сборки: толчка стадии не было,
  // как если бы сервер упал между коммитом прихода и фоновой стадией.
  const table = await astohanTable(await startTable(t), 'DIRECTOR-RESTART', { at: atLake })
  await pause(500)
  assert.equal(count(await table.events(), 'EncounterCreated'), 0, 'до перезапуска встреча не поставлена')
  await table.server.restart()
  const view = await waitFor(table.room, (state) => state.mechanics?.combat?.active)
  assert.equal(view.mechanics?.combat?.active, true, 'после перезапуска змей вышел')
  let events = await table.events()
  assert.equal(count(events, 'EncounterCreated'), 1)
  assert.equal(arrivalIntents(events).length, 1)
  await table.server.restart()
  await pause(1_000)
  events = await table.events()
  assert.equal(count(events, 'EncounterCreated'), 1, 'второй перезапуск встречу не повторяет')
})

test('встреча прихода не ставится дважды: метка в истории Режиссёра держит второй приход', { timeout: runnerTimeout(120_000) }, async (t) => {
  const table = await astohanTable(await startTable(t), 'DIRECTOR-AGAIN', { autonomy: LAKE_FOUGHT })
  await travelToLake(table)
  const view = await waitFor(table.room, (state) => state.scene?.location_id === LAKE)
  assert.equal(view.scene.location_id, LAKE)
  await pause(1_000)
  const events = await table.events()
  assert.equal(count(events, 'SceneAdvanced'), 1)
  assert.equal(count(events, 'EncounterCreated'), 0, 'озеро уже отдало свою встречу')
  assert.equal((await table.room()).mechanics?.combat?.active ?? false, false)
})

/** Ответ — ход Режиссёра, а не уточнение и не «пока ничего не меняется». */
function assertDirectorStep(reply, label) {
  assert.equal(reply.provider, 'AgentDirector', `${label}: просьбу решает Режиссёр`)
  assert.equal(reply.turn_consumed, false, `${label}: ход героя не тратится`)
  assert.ok(reply.narration?.trim(), `${label}: есть строка`)
  assert.doesNotMatch(reply.narration, STALL, `${label}: не тупик`)
  assert.ok(reply.intent?.type, `${label}: намерение Режиссёра в ответе`)
}

test('«продолжим» в трёх состояниях: ждёт встреча, ждёт путь, ждать нечего — три разных осмысленных ответа', { timeout: runnerTimeout(180_000) }, async (t) => {
  const host = await startTable(t)

  // Ждёт встреча: отряд у озера, змей ещё не выходил.
  const waiting = await astohanTable(host, 'GO-ENCOUNTER', { at: atLake })
  const encounter = await waiting.say('go-1', 'продолжим')
  assertDirectorStep(encounter, 'ждёт встреча')
  assert.equal(encounter.intent.type, 'request_encounter')
  assert.equal(encounter.intent.reason, ARRIVAL_REASON, 'это встреча места, а не случайная')
  assert.equal((await waiting.room()).mechanics?.combat?.active, true)
  const repeat = await waiting.say('go-1', 'продолжим')
  assert.equal(repeat.idempotent_replay, true, 'повтор ключа возвращает прежний ход')
  assert.equal(count(await waiting.events(), 'EncounterCreated'), 1)

  // Ждёт путь: озеро своё отдало, место осмотрено — Режиссёр зовёт к следующему месту сценария.
  const road = await astohanTable(host, 'GO-ROUTE', { at: atLake, autonomy: LAKE_FOUGHT })
  assertDirectorStep(await road.say('go-1', 'продолжим'), 'ждёт путь, осмотр')
  const onward = await road.say('go-2', 'что дальше')
  assertDirectorStep(onward, 'ждёт путь')
  assert.equal(onward.intent.type, 'offer_next_hook')
  assert.match(onward.narration, /Замок Забытых Скал/u, 'названо следующее место')
  assert.match(onward.narration, /Перейти дальше/u, 'и что сказать, чтобы пойти')

  // Ждать нечего: начало в Штормберге — Режиссёр сам двигает мир и открывает сцену.
  const idle = await astohanTable(host, 'GO-NOTHING')
  const step = await idle.say('go-1', 'дальше')
  assertDirectorStep(step, 'ждать нечего')
  assert.equal(step.intent.type, 'continue_exploration')
  const chronicle = (await idle.room()).messages.map((message) => message.text)
  assert.ok(chronicle.includes(step.narration), 'строка Режиссёра — в летописи')

  const answers = [encounter, onward, step]
  assert.equal(new Set(answers.map((reply) => reply.intent.type)).size, 3, 'три разных шага')
  assert.equal(new Set(answers.map((reply) => reply.narration)).size, 3, 'три разных ответа')
  for (const table of [waiting, road, idle]) {
    assert.ok(count(await table.events(), 'DirectorIntentRecorded') > 0, `${table.code}: шаг Режиссёра записан событием`)
  }
})

const FIGHT_PHRASES = ['давай подерёмся', 'хочу драку', 'ищем неприятности', 'найдём, кого побить', 'нападём на кого-нибудь']

test('бой по просьбе понимает живые фразы, а нападение с названной целью идёт своим путём', { timeout: runnerTimeout(180_000) }, async (t) => {
  const host = await startTable(t)
  for (const [index, phrase] of FIGHT_PHRASES.entries()) {
    const table = await astohanTable(host, `FIGHT-${index + 1}`, { at: atLake, autonomy: LAKE_HELD })
    const reply = await table.say('fight', phrase)
    assertDirectorStep(reply, phrase)
    assert.equal(reply.director_request, 'encounter', phrase)
    assert.equal(reply.intent.type, 'request_encounter', phrase)
    const events = await table.events()
    assert.equal(count(events, 'EncounterCreated'), 1, `${phrase}: встреча поставлена событием`)
    assert.equal(count(events, 'CombatStarted'), 1, phrase)
  }

  const town = await astohanTable(host, 'FIGHT-NAMED')
  for (const [key, phrase] of [['named-1', 'атакую короля Ареса'], ['named-2', 'давай подерёмся с Аресом']]) {
    const reply = await town.say(key, phrase)
    assert.notEqual(reply.provider, 'AgentDirector', `${phrase}: не просьба к Режиссёру`)
    assert.equal(reply.director_request, undefined, phrase)
  }
  assert.equal(count(await town.events(), 'DirectorIntentRecorded'), 0, 'Режиссёр не перехватил нападение')
})

test('«где тут враги?» — вопрос: ответ об опасностях места без боя; режим «Вопрос» остаётся вопросом', { timeout: runnerTimeout(120_000) }, async (t) => {
  const host = await startTable(t)
  const lake = await astohanTable(host, 'ASK-LAKE', { at: atLake, autonomy: LAKE_HELD })
  const there = await lake.say('ask-1', 'где тут враги?')
  assert.equal(there.provider, 'AgentDirector')
  assert.equal(there.director_request, 'dangers')
  assert.match(there.narration, /Врагов на виду нет/u)
  assert.match(there.narration, /ищем бой/u, 'подсказка, как начать драку')
  assert.equal(count(await lake.events(), 'EncounterCreated'), 0, 'вопрос боя не начинает')

  const town = await astohanTable(host, 'ASK-TOWN')
  const here = await town.say('ask-1', 'Где здесь враги')
  assert.equal(here.director_request, 'dangers')
  assert.match(here.narration, /Озеро Двух Отражений/u, 'названы ближайшие неприятности')
  for (const [key, action] of [['q-1', 'что дальше'], ['q-2', 'где тут враги?'], ['q-3', 'давай подерёмся']]) {
    const reply = expectStatus(await town.lada.post('/api/narrate', { campaignId: town.code, actor_id: 'lada', action, idempotency_key: key, request_kind: 'question' }))
    assert.notEqual(reply.provider, 'AgentDirector', `«${action}» в режиме «Вопрос» — вопрос`)
    assert.equal(reply.director_request, undefined, action)
  }
  const events = await town.events()
  assert.equal(count(events, 'DirectorIntentRecorded'), 0)
  assert.equal(count(events, 'EncounterCreated'), 0)
})

test('бой по просьбе в мирном месте: честный ответ и ближайшие неприятности, а не звери посреди города', { timeout: runnerTimeout(120_000) }, async (t) => {
  const host = await startTable(t)
  const town = await astohanTable(host, 'PEACE-TOWN')
  const npcs = (await town.room()).social.npcs.map((npc) => [npc.id, npc.available])
  const words = await town.say('fight-1', 'давай подерёмся')
  assert.equal(words.provider, 'AgentDirector')
  assert.equal(words.director_request, 'encounter')
  assert.match(words.narration, /драться не с кем/u)
  assert.match(words.narration, /Озеро Двух Отражений/u, 'названы ближайшие неприятности')
  const advance = expectStatus(await town.lada.post(`/api/campaigns/${town.code}/autonomy/advance`, { idempotency_key: 'fight-2', player_action: 'ищем бой', actor_id: 'lada' }))
  assert.equal(advance.no_fight_here, true, 'кнопочный путь «ищем бой» отвечает так же')
  const view = await town.room()
  assert.ok(view.messages.some((message) => /драться не с кем/u.test(String(message.text))), 'ответ — в летописи')
  assert.deepEqual(view.social.npcs.map((npc) => [npc.id, npc.available]), npcs, 'собеседники остались собеседниками')
  assert.equal((view.enemies ?? []).length, 0)
  const events = await town.events()
  assert.equal(count(events, 'EncounterCreated'), 0)
  assert.equal(count(events, 'DirectorIntentRecorded'), 0)
})
