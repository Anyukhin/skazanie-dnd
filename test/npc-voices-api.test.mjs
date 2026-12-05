import { startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// Живая речь без модели (`docs/vision-plan.md`, этап А): собеседник отвечает
// голосом своего характера из `data/npc-voices-v1.json`, рассказчик
// пересказывает исход проверки словами ведущего, а не протоколом. Сведений
// каталог голосов не добавляет: проверяется, что каждая реплика — из него.

const CODE = 'VOICES-API'
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const catalog = JSON.parse(readFileSync(new URL('../data/npc-voices-v1.json', import.meta.url), 'utf8'))
const voice = (id) => [...catalog.archetypes, ...catalog.characters].find((entry) => entry.id === id)
const LEGACY = /Больше мне сказать нечего|Меня это не убеждает|Говори, я слушаю|Обещать пока нечего|завершилась (?:успехом|неудачей)|В сцене присутствуют|Присутствующие:|Здесь есть/u

async function request(baseUrl, path, { method = 'GET', cookie, body } = {}) {
  const headers = { ...(body === undefined ? {} : JSON_HEADERS), ...(cookie ? { Cookie: cookie } : {}) }
  const response = await fetch(`${baseUrl}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await response.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* ниже утверждение покажет сырой ответ */ }
  return { response, status: response.status, body: json, text }
}

const sessionCookie = (result) => result.response.headers.get('set-cookie')?.split(';')[0]
const npc = (id, name, role) => ({ id, name, role, location: 'Штормберг', visibility: 'party', available: true, public_summary: role })
/** Реплика собеседника — то, что стоит в кавычках последней фразы. */
const quoted = (text) => text.slice(text.lastIndexOf('«') + 1, text.lastIndexOf('»'))

test('без модели король, архивист, стражник и торговка говорят каждый своим голосом, а рассказчик — словами ведущего', { timeout: runnerTimeout(120_000) }, async (t) => {
  const setupToken = 'npc-voices-api-setup'
  // Все d20 — тройки: проверки убеждения и восприятия проваливаются.
  const server = await startTestServer(t, { storagePrefix: 'skazanie-npc-voices-api-', setupToken, dice: { format: 'skazanie.test-dice/1', rules: [{ sides: 20, value: 3 }] } })
  const log = server.output
  const baseUrl = server.baseUrl
  const ok = (result, status = 200) => { assert.equal(result.status, status, `${result.text.slice(0, 1500)}\n${log().slice(-1500)}`); return result }
  const admin = ok(await request(baseUrl, '/api/auth/setup-admin', { method: 'POST', body: { name: 'Мастер', email: 'gm@voices-api.test', password: 'voices-gm-password', setupToken } }), 201)
  const adminCookie = sessionCookie(admin)
  const player = ok(await request(baseUrl, '/api/auth/register', { method: 'POST', body: { name: 'Мирель', email: 'hero@voices-api.test', password: 'voices-hero-password' } }), 201)
  const heroCookie = sessionCookie(player)
  const state = {
    sessionCode: CODE, campaign: 'Голоса Штормберга', partyMemberIds: ['hero'], activePlayerId: 'hero', ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    players: [{ id: 'hero', name: 'Мирель', character: 'Мирель', characterClass: 'rogue', level: 5, hp: 30, maxHp: 30, armor: 14, speed: 30, proficiency: 3,
      abilities: { str: 10, dex: 16, con: 12, int: 12, wis: 12, cha: 14 }, inventory: [], x: 2, y: 2 }],
    enemies: [], actors: [],
    scene: { turn: 4, title: 'Зал Штормберга', location: 'Штормберг', cells: Array.from({ length: 64 }, (_, index) => ({ x: index % 8, y: Math.floor(index / 8), type: 'floor', revealed: true })) },
    social: {
      npcs: [npc('astohan-ares', 'Король Арес', 'король Валедора'), npc('astohan-oren', 'Орен Фаль', 'хранитель архива'), npc('halv', 'Хальв', 'стражник у дверей зала'), npc('ilsa', 'Ильса', 'торговка пряностями')],
      conversations: [], promises: [], relationships: [],
    },
    worldMemory: { entities: [], facts: [], summaries: [], quests: [], threads: [], relationships: [], epistemic_claims: [], knowledge_ledger: [] },
    mechanics: { combat: { active: false, round: 0, active_index: 0, initiative: [], action_economy: {} } }, engine_mode: 'enforce',
  }
  ok(await request(baseUrl, '/api/campaigns', { method: 'POST', cookie: adminCookie, body: { code: CODE, name: state.campaign, state } }), 201)
  const users = await request(baseUrl, '/api/admin/users', { cookie: adminCookie })
  const user = users.body.users.find((entry) => entry.email === 'hero@voices-api.test')
  ok(await request(baseUrl, `/api/admin/users/${user.id}`, { method: 'PATCH', cookie: adminCookie, body: { heroIds: ['hero'] } }))
  let turn = 0
  const say = async (action) => ok(await request(baseUrl, '/api/narrate', { method: 'POST', cookie: heroCookie, body: { campaign_id: CODE, actor_id: 'hero', action, idempotency_key: `voices-${++turn}` } })).body

  // Житейский вопрос — житейский ответ, у каждого свой.
  const chats = [
    ['Спрашиваю короля, как он провёл утро', 'astohan-ares', 'Король Арес'],
    ['Спрашиваю Орена, как он провёл утро', 'astohan-oren', 'Орен Фаль'],
    ['Спрашиваю стражника Хальва, как прошла его смена', 'soldier', 'Хальв'],
    ['Спрашиваю Ильсу, как идёт торговля', 'merchant', 'Ильса'],
  ]
  const heard = new Set()
  for (const [action, id, name] of chats) {
    const answer = await say(action)
    assert.equal(answer.provider, 'NpcSocialController', answer.narration)
    assert.match(answer.narration, new RegExp(`^${name} `, 'u'), answer.narration)
    assert.ok(voice(id).lines.smalltalk.includes(quoted(answer.narration)), `${name}: реплика не из своего голоса: ${answer.narration}`)
    assert.doesNotMatch(answer.narration, LEGACY)
    heard.add(quoted(answer.narration))
  }
  assert.equal(heard.size, chats.length, 'четыре собеседника — четыре разных ответа')

  // Проваленное убеждение: отказ — словами характера, с ремаркой манеры.
  const refusals = [
    ['Убеждаю короля рассказать, чего он ждёт от нас', 'astohan-ares', 'Король Арес'],
    ['Убеждаю Хальва пропустить нас в архив', 'soldier', 'Хальв'],
  ]
  for (const [action, id, name] of refusals) {
    const answer = await say(action)
    assert.ok(answer.mechanics.some((event) => event.event_type === 'AbilityCheckResolved' && event.payload.success === false), 'проверка провалена')
    assert.ok(voice(id).lines.refuse.includes(quoted(answer.narration)), `${name}: отказ не из своего голоса: ${answer.narration}`)
    assert.doesNotMatch(answer.narration, LEGACY)
  }

  // Тот же вопрос второй раз — другая реплика того же голоса.
  const again = await say('Спрашиваю короля, как он провёл утро')
  assert.ok(voice('astohan-ares').lines.smalltalk.includes(quoted(again.narration)), again.narration)
  assert.ok(!heard.has(quoted(again.narration)), `король повторился: ${again.narration}`)

  // Рассказчик: исход проверки — словами ведущего, без названия навыка и чисел.
  const look = await say('Осматриваю зал')
  assert.ok(look.mechanics.some((event) => event.event_type === 'AbilityCheckResolved'), JSON.stringify(look).slice(0, 600))
  assert.match(look.narration, /^Мирель /u, look.narration)
  assert.doesNotMatch(look.narration, LEGACY)
  assert.doesNotMatch(look.narration, /Проверка|Восприятие|\d/u, look.narration)
  const sneak = await say('Пытаюсь незаметно прокрасться к двери')
  assert.match(sneak.narration, /^Мирель /u, sneak.narration)
  assert.doesNotMatch(sneak.narration, /Проверка|Скрытность|завершилась/u, sneak.narration)
  assert.notEqual(sneak.narration, look.narration)
})
