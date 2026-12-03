import { startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'

// Припоминание по всей истории кампании (этап А2 плана docs/vision-plan.md):
// «вспоминаю…» отвечает из памяти без броска и коммита — и про то, что было
// много сцен назад; книжное знание памятью кампании не считается; рассказчик
// без модели сам вспоминает оскорбление, когда оскорблённый рядом.

const CODE = 'RECALL-API'
const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function request(baseUrl, path, { method = 'GET', cookie, body } = {}) {
  const headers = { ...(body === undefined ? {} : JSON_HEADERS), ...(cookie ? { Cookie: cookie } : {}) }
  const response = await fetch(`${baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await response.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* ниже утверждение покажет сырой ответ */ }
  return { response, status: response.status, body: json, text }
}

const sessionCookie = (result) => result.response.headers.get('set-cookie')?.split(';')[0]
const npc = (id, name, role, location) => ({ id, name, role, location, visibility: 'party', available: true, public_summary: role })
const talk = (index, npcId, said, reply, extra = {}) => ({ id: `conversation:${index}`, npc_id: npcId, hero_id: 'hero', player_message: said, npc_reply: reply, stance: 'guarded', visibility: 'party', ...extra })
const summary = (index, title, body) => ({ id: `summary:${index}`, kind: 'scene', title, summary: body, visibility: 'party', source_event_ids: [`event:${index}`] })
const step = (index, title, location, objective, outcome) => ({ id: `step:${index}`, title, location, objective, outcome })

test('ведущий помнит всю кампанию: «вспоминаю…» отвечает из истории, тайны и книжное знание — нет', { timeout: runnerTimeout(120_000) }, async (t) => {
  const setupToken = 'campaign-recall-api-setup'
  const server = await startTestServer(t, { storagePrefix: 'skazanie-campaign-recall-api-', setupToken })
  const log = server.output
  const baseUrl = server.baseUrl
  const ok = (result, status = 200) => { assert.equal(result.status, status, `${result.text.slice(0, 1500)}\n${log().slice(-1500)}`); return result }
  const admin = ok(await request(baseUrl, '/api/auth/setup-admin', { method: 'POST', body: { name: 'Мастер', email: 'gm@recall-api.test', password: 'recall-gm-password', setupToken } }), 201)
  const adminCookie = sessionCookie(admin)
  const player = ok(await request(baseUrl, '/api/auth/register', { method: 'POST', body: { name: 'Мирель', email: 'hero@recall-api.test', password: 'recall-hero-password' } }), 201)
  const heroCookie = sessionCookie(player)
  const place = 'Штормберг'
  const state = {
    sessionCode: CODE, campaign: 'Охота на Саргата', partyMemberIds: ['hero'], activePlayerId: 'hero', ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    players: [{ id: 'hero', name: 'Мирель', character: 'Мирель', characterClass: 'rogue', level: 5, hp: 30, maxHp: 30, armor: 14, speed: 30, proficiency: 3,
      abilities: { str: 10, dex: 16, con: 12, int: 12, wis: 12, cha: 14 }, inventory: [], x: 2, y: 2 }],
    enemies: [], actors: [],
    scene: { turn: 40, title: 'Зал Штормберга', location: place, cells: Array.from({ length: 64 }, (_, index) => ({ x: index % 8, y: Math.floor(index / 8), type: 'floor', revealed: true })) },
    adventure: { history: [
      step(1, 'Пленный налётчик', 'Пепельная застава', 'Решить судьбу пленного налётчика', 'Отряд пощадил пленного налётчика и отпустил его без оружия.'),
      step(2, 'Склад у пристани', 'Митглайд', 'Что делать со складом контрабандистов', 'Отряд сжёг склад контрабандистов у пристани.'),
      step(3, 'Барьер Древа', 'Башня Ломара', 'Помочь ли магу сломать барьер', 'Отряд отказался ломать барьер Великого Древа.'),
      step(4, 'Ночлег', 'Дорога к перевалу', 'Где переждать бурю', 'Отряд заночевал в пастушьей хижине.'),
      step(5, 'Тропа', 'Обсидиановый перевал', 'Каким путём идти к логову', 'Отряд выбрал верхнюю тропу над осыпью.'),
    ] },
    social: {
      npcs: [npc('ares', 'Король Арес', 'король Валедора', place), npc('oren', 'Орен Фаль', 'хранитель архива', place), npc('lars', 'Ларс', 'перевозчик', 'Митглайд')],
      conversations: [
        talk(1, 'oren', 'Называю Орена лжецом: он прячет страницу журнала', 'Я это запомню. Хочешь говорить дальше — начни с извинения.', { deed: 'insult' }),
        talk(2, 'lars', 'Спрашиваю перевозчика, кому он светит плошкой', 'По ночам через реку уходят лодки, а с того берега отвечают сигнальным огнём.'),
        // Разговор, которого отряд не слышал: в ответ попасть не должен.
        talk(3, 'lars', 'Кто платит за лодки?', 'За лодки платит маршал Ивара, но это между нами.', { visibility: 'gm_only' }),
      ],
      promises: [{ id: 'promise:ares', npc_id: 'ares', hero_id: 'hero', direction: 'party_to_npc', text: 'вернуться с головой дракона', status: 'open', due_hint: '', visibility: 'party' }],
      relationships: [],
    },
    worldMemory: {
      entities: [], facts: [],
      summaries: [
        summary(1, 'Аудиенция в Штормберге', 'Король Арес поручил отряду найти молодого красного дракона и дал кошель на сборы.'),
        summary(2, 'Митглайд: переправа', 'Перевозчик Ларс проговорился о ночных лодках; отряд пообещал молчать.'),
        summary(3, 'Редстоуновка: мельница', 'На дворе старой мельницы нашлась клетка со стрижами и записка в горы.'),
        summary(4, 'Дорога к перевалу', 'Отряд переждал бурю в пастушьей хижине и починил снаряжение.'),
        summary(5, 'Обсидиановый перевал', 'У перевала отряд увидел оплавленные скалы и свежие кости скота.'),
      ],
      quests: [], threads: [], relationships: [], epistemic_claims: [], knowledge_ledger: [],
    },
    mechanics: { combat: { active: false, round: 0, active_index: 0, initiative: [], action_economy: {} } }, engine_mode: 'enforce',
  }
  ok(await request(baseUrl, '/api/campaigns', { method: 'POST', cookie: adminCookie, body: { code: CODE, name: state.campaign, state } }), 201)
  const users = await request(baseUrl, '/api/admin/users', { cookie: adminCookie })
  const user = users.body.users.find((entry) => entry.email === 'hero@recall-api.test')
  ok(await request(baseUrl, `/api/admin/users/${user.id}`, { method: 'PATCH', cookie: adminCookie, body: { heroIds: ['hero'] } }))
  const say = async (key, action) => ok(await request(baseUrl, '/api/narrate', { method: 'POST', cookie: heroCookie, body: { campaign_id: CODE, actor_id: 'hero', action, idempotency_key: key } })).body
  const version = async () => (await request(baseUrl, `/api/rooms/${CODE}`, { cookie: heroCookie })).body.state.state_version
  const before = await version()

  // Разговор из второй сцены — пять сцен назад, собеседника рядом нет.
  const boats = await say('recall-boats', 'Вспоминаю, что перевозчик говорил про лодки и сигнальный огонь')
  assert.match(boats.narration, /Мирель вспоминает/u)
  assert.match(boats.narration, /через реку уходят лодки/u)
  assert.doesNotMatch(boats.narration, /платит маршал/u, 'закрытый разговор не вспоминается')
  assert.doesNotMatch(boats.narration, /лжецом/u, 'то, о чём не спрашивали, в ответ не лезет')
  assert.equal(boats.model, 'recollection')
  assert.equal(boats.turn_consumed, false)
  assert.deepEqual(boats.mechanics, [])
  // Решение из первой сцены.
  const prisoner = await say('recall-prisoner', 'Напомни, что мы решили с пленным налётчиком на заставе')
  assert.match(prisoner.narration, /пощадил пленного налётчика/u)
  // Сводка третьей сцены.
  const mill = await say('recall-mill', 'Припоминаю мельницу и стрижей')
  assert.match(mill.narration, /клетка со стрижами/u)
  assert.equal(await version(), before, 'воспоминание ничего не записывает')

  // Книжное знание — не память кампании: ответ не «вспоминает».
  const books = await say('recall-books', 'Вспоминаю, что читал в книгах о красных драконах')
  assert.doesNotMatch(books.narration ?? '', /Мирель вспоминает/u)
  assert.notEqual(books.model, 'recollection')

  // Рассказчик без модели сам вспоминает оскорбление, когда оскорблённый рядом.
  const look = await say('recall-look', 'Осматриваю зал и думаю, с чего начать')
  assert.match(look.narration, /прозвучало оскорбление/u, look.narration)
})
