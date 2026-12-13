import assert from 'node:assert/strict'
import test from 'node:test'

import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

// Окно разговора с NPC (решение владельца 5 декабря 2026, вариант А): текст,
// написанный там, — всегда речь собеседнику (`npc_dialogue: true`), а не
// свободное действие. Вечер вдвоём 5 декабря: без модели «Где искать следы
// Саргата?» королю Аресу становилось проверкой Восприятия СЛ 15 по слову
// «искать», ответа не было, окно блокировалось открытой проверкой.

const CAMPAIGN = 'NPC-SPEECH'
const HAND = 'NPC-SPEECH-HAND'
const HERO = 'speech-hero'
const ALLY = 'speech-ally'
const ARES = 'astohan-ares'
const QUESTION = 'Где искать следы Саргата?'
const hero = (id, character) => ({
  id, character, name: character, role: 'Плут · ур. 3', species: 'Человек', background: 'Солдат',
  level: 3, hp: 24, maxHp: 24, armor: 14, speed: 30,
})
const conversation = (result) => result.mechanics?.find((event) => event.event_type === 'NpcConversationRecorded')?.payload?.conversation
const checked = (result) => Boolean(result.check) || (result.mechanics ?? []).some((event) => event.event_type === 'AbilityCheckResolved')

test('реплика из окна разговора без модели — ответ собеседника, а не проверка; прежний маршрут без признака окна', { timeout: runnerTimeout(120_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-npc-speech-', dice: { format: 'skazanie.test-dice/1', rules: [{ sides: 20, value: 3 }] } })
  const { client: gm } = await setupAdmin(server)
  await createCampaign(gm, { code: CAMPAIGN, bootstrap: {
    partyName: 'Отряд', worldTemplateId: 'astohan-plains', players: [hero(HERO, 'Мирт'), hero(ALLY, 'Лиса')],
  } })
  const { client: player } = await addPlayer(server, gm, CAMPAIGN, { heroIds: [HERO] })
  const { client: otherPlayer } = await addPlayer(server, gm, CAMPAIGN, { heroIds: [ALLY] })
  const room = async (client = player) => expectStatus(await client.get(`/api/rooms/${CAMPAIGN}`)).state
  const say = (key, action, extra = {}, client = player) => client.post('/api/narrate', {
    campaign_id: CAMPAIGN, actor_id: HERO, npc_id: ARES, request_kind: 'action', manual_roll: true, npc_dialogue: true, idempotency_key: key, action, ...extra,
  })

  // Прежний клиент (кнопки меню NPC шлют так же) — маршрут действия не тронут.
  const button = expectStatus(await say('old-route', QUESTION, { npc_dialogue: undefined }))
  assert.ok(checked(button), `без признака окна вопрос по глаголу шёл в проверку: ${JSON.stringify(button).slice(0, 600)}`)
  assert.equal(conversation(button), undefined)

  const far = await say('speech-far', QUESTION)
  assert.equal(far.body?.code, 'NPC_TOO_FAR', far.text)
  expectStatus(await sendCommand(player, CAMPAIGN, 'approach-ares', {
    command_type: 'MoveActor', actor_id: HERO, to: { x: 12, y: 5 },
  }))
  const spoken = expectStatus(await say('speech', QUESTION))
  assert.equal(checked(spoken), false, `из окна разговора — проверка: ${JSON.stringify(spoken).slice(0, 600)}`)
  const talk = conversation(spoken)
  assert.equal(talk?.npc_id, ARES, JSON.stringify(spoken).slice(0, 600))
  assert.ok(['offline', 'authored'].includes(talk.reply_source), talk.reply_source)
  assert.ok(talk.npc_reply.trim(), 'король промолчал')
  assert.equal(talk.player_message, QUESTION)
  // Окно не блокируется: открытой проверки ведущего после реплики нет.
  assert.equal(spoken.check ?? null, null)

  // Второй игрок видит реплику и ответ в летописи.
  const shared = (await room(otherPlayer)).messages
  assert.ok(shared.some((entry) => entry.text === QUESTION), 'реплики героя нет в летописи второго игрока')
  assert.ok(shared.some((entry) => entry.text.includes(talk.npc_reply)), 'ответа короля нет в летописи второго игрока')

  // Повтор с тем же ключом — прежний коммит; тот же ключ без признака окна — другая заявка.
  const version = (await room()).state_version
  const replay = expectStatus(await say('speech', QUESTION))
  assert.equal(replay.idempotent_replay, true)
  assert.equal(replay.narration, spoken.narration)
  assert.equal((await room()).state_version, version)
  assert.equal((await say('speech', QUESTION, { npc_dialogue: undefined })).body?.code, 'IDEMPOTENCY_CONFLICT')

  // После пропуска пролога игроку достаточно спросить Ареса и выбрать
  // одно донесение. Поручение не открывает саму улику и не тратит бросок.
  const orders = expectStatus(await say('orders', 'Что делать?'))
  assert.match(orders.narration, /Найдите Саргата.*Ивару.*Мирой Венн.*Орену Фалю/u)
  const leads = [
    ['Давай с Пепельной заставы начнём', /Иваре.*караула/u],
    ['Начнём с Пепельной заставы.', /Ивару.*выжил/u],
    ['Сперва Митглайд.', /Мирой Венн.*сборщике/u],
    ['Начнём с порта.', /Орена Фаля.*стража/u],
  ]
  for (const [index, [question, answer]] of leads.entries()) {
    const result = expectStatus(await say('lead-' + index, question))
    assert.match(result.narration, answer)
    assert.doesNotMatch(result.narration, /нитк|засов|монет|мельниц/iu)
    assert.equal(checked(result), false)
    assert.ok(!result.mechanics.some(event => event.event_type === 'KnowledgeRevealed'))
  }

  // Поле недоверенное: только логическое, только с собеседником, только речь.
  assert.equal((await say('bad-flag', QUESTION, { npc_dialogue: 'yes' })).body?.code, 'NPC_DIALOGUE_INVALID')
  assert.equal((await say('no-npc', QUESTION, { npc_id: undefined })).body?.code, 'NPC_DIALOGUE_TARGET_REQUIRED')
  assert.equal((await say('as-question', QUESTION, { request_kind: 'question' })).body?.code, 'NPC_DIALOGUE_KIND_INVALID')
  assert.equal((await say('with-roll', QUESTION, { roll: { roll_id: 'forged' } })).body?.code, 'NPC_DIALOGUE_EXECUTION_FORBIDDEN')
  assert.equal((await say('ghost', QUESTION, { npc_id: 'no-such-npc' })).body?.code, 'NPC_NOT_VISIBLE')
  assert.equal((await say('foreign', QUESTION, { actor_id: ALLY })).status, 403)

  // Собеседник ушёл — отказ маршрута, без хода.
  const ares = (await room(gm)).social.npcs.find((npc) => npc.id === ARES)
  expectStatus(await sendCommand(gm, CAMPAIGN, 'ares-departs', {
    command_type: 'UpsertNpcSocialProfile', actor_id: HERO, npc: { ...ares, available: false },
  }))
  const before = (await room()).state_version
  assert.equal((await say('departed', QUESTION)).body?.code, 'NPC_UNAVAILABLE')
  assert.equal((await room()).state_version, before)
})

test('без модели собеседник отвечает своим знанием, не знает — называет, кто знает; мёртвый не отвечает', { timeout: runnerTimeout(90_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-npc-speech-hand-' })
  const { client: gm } = await setupAdmin(server)
  const npc = (id, name, role, location) => ({ id, name, role, location, visibility: 'party', available: true, public_summary: role })
  const secret = (id, topic, holder, summary) => ({ id, subject_id: `entity:${id}`, predicate: 'gm_secret', object: JSON.stringify({ topic, holder }), summary, status: 'active', visibility: 'gm_only' })
  const state = {
    sessionCode: HAND, campaign: 'Охота на Саргата', partyMemberIds: [HERO], activePlayerId: HERO, ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    players: [{ id: HERO, name: 'Мирт', character: 'Мирт', characterClass: 'rogue', level: 3, hp: 24, maxHp: 24, armor: 14, speed: 30, proficiency: 2,
      abilities: { str: 10, dex: 16, con: 12, int: 12, wis: 12, cha: 14 }, inventory: [], x: 2, y: 2 }],
    enemies: [], actors: [],
    scene: { turn: 3, title: 'Тронный зал', location: 'Штормберг', cells: Array.from({ length: 64 }, (_, index) => ({ x: index % 8, y: Math.floor(index / 8), type: 'floor', revealed: true })) },
    social: {
      npcs: [npc('ares', 'Король Арес', 'король Валедора', 'Штормберг'), npc('lars', 'Ларс', 'перевозчик', 'Митглайд'), npc('guard', 'Стражник Бран', 'стражник у трона', 'Штормберг')],
      conversations: [], promises: [], relationships: [],
    },
    npc_world: { vitals: { guard: { hp: 0, max_hp: 11, alive: false } } },
    worldMemory: {
      entities: [{ id: 'entity:sargat', name: 'Саргат', kind: 'creature' }],
      facts: [
        { id: 'fact:sargat-tracks', subject_id: 'entity:sargat', subject: 'Саргат', predicate: 'seen_at', summary: 'Следы Саргата видели у Обсидианового перевала: оплавленные скалы и обглоданные кости скота.', status: 'active', visibility: 'public' },
        secret('fact:night-boats', 'ночные лодки через реку', 'Ларс', 'По ночам через реку уходят лодки с грузом для Пепельной сети.'),
      ],
      summaries: [], quests: [], threads: [], relationships: [], epistemic_claims: [], knowledge_ledger: [],
    },
    mechanics: { combat: { active: false, round: 0, active_index: 0, initiative: [], action_economy: {} } }, engine_mode: 'enforce',
  }
  await createCampaign(gm, { code: HAND, state })
  const { client: player } = await addPlayer(server, gm, HAND, { heroIds: [HERO] })
  const say = (key, action, npcId = 'ares') => player.post('/api/narrate', {
    campaign_id: HAND, actor_id: HERO, npc_id: npcId, request_kind: 'action', manual_roll: true, npc_dialogue: true, idempotency_key: key, action,
  })

  const known = expectStatus(await say('known', QUESTION))
  assert.equal(checked(known), false)
  assert.match(conversation(known).npc_reply, /Обсидианового перевала/u, conversation(known).npc_reply)

  const unknown = expectStatus(await say('unknown', 'Кто переправляет лодки через реку по ночам?'))
  assert.equal(checked(unknown), false)
  const lead = conversation(unknown).npc_reply
  assert.match(lead, /Ларс/u, `отказ без зацепки: ${lead}`)
  assert.doesNotMatch(lead, /Пепельной сети/u, `чужая тайна: ${lead}`)

  const dead = await say('dead', QUESTION, 'guard')
  assert.ok(['NPC_UNAVAILABLE', 'NPC_NOT_VISIBLE'].includes(dead.body?.code), JSON.stringify(dead.body))
  assert.equal((await say('elsewhere', QUESTION, 'lars')).body?.code, 'NPC_WRONG_LOCATION')
})
