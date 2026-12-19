// Нападение словами (план Асстохана, 3.5): удар, написанный своими словами,
// без модели получает игровой исход — атаку по цели на доске, бой с бойцом,
// нападение на мирного человека событиями или прямой ответ «рядом нет», —
// а не вопрос «чего герой хочет добиться».
import assert from 'node:assert/strict'
import test from 'node:test'

import { createCampaignState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const HERO = 'boren'
const GENERAL_QUESTION = /хочет добиться: «|не понял способ действия|Уточните цель действия/u

async function astohan(t, code, { unarmed = [], campaignMode = 'adventure' } = {}) {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({
    code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode,
    players: [{ id: HERO, character: 'Борен', name: 'Борен', hp: 40, maxHp: 40, armor: 16, abilities: { str: 16, cha: 12 }, inventory: [] }],
  })
  // У всех людей Штормберга есть боевой лист; мирный человек без листа (как
  // перевозчик Ларс на переправе) — тот же NPC без профиля механики.
  for (const id of unarmed) {
    assert.ok(state.npc_world?.profiles?.[id], `профиль ${id}`)
    delete state.npc_world.profiles[id]
  }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [HERO] })
  const say = async (action, key) => player.post('/api/narrate', { campaign_id: code, actor_id: HERO, action, idempotency_key: key })
  return { server, say }
}

const types = (body) => (body.mechanics ?? []).map((event) => event.event_type)

test('мирный NPC: нападение — событиями, повтор ключа не удваивает последствие, replay сходится', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { server, say } = await astohan(t, 'HOSTILE-ASSAULT', { unarmed: ['astohan-oren'] })
  const action = 'Хватаю архивиста Орена Фаля и бью его по лицу'
  const first = expectStatus(await say(action, 'assault-1'))
  assert.doesNotMatch(String(first.narration), GENERAL_QUESTION)
  assert.ok(types(first).includes('NpcAssaulted'), `${types(first)} ${first.narration}`)
  assert.match(String(first.narration), /Орен Фаль/u)
  assert.match(String(first.narration), /боя не выходит/u)
  assert.match(String(first.narration), /держится с героем недружелюбно/u, 'текст называет последствие')
  assert.match(String(first.narration), /Свидетели запомнили побои/u)
  assert.match(String(first.narration), /Борен теперь в розыске/u)
  assert.doesNotMatch(String(first.narration), /Отряд в розыске|за отрядом/u)
  assert.equal(first.free_action_outcome, 'npc_assault')
  assert.ok(!types(first).some((type) => /Damage|Attack|Combat/u.test(type)), 'урона и боя нет')

  const again = expectStatus(await say(action, 'assault-1'))
  assert.equal(again.narration, first.narration, 'повтор ключа — прежний ответ')
  const journal = await readJournal(server, 'HOSTILE-ASSAULT')
  const assaults = journal.events.filter((event) => event.event_type === 'NpcAssaulted')
  assert.equal(assaults.length, 1, 'одно нападение на один ключ')
  assert.equal(assaults[0].payload.npc_id, journal.events.find((event) => event.event_type === 'NpcRelationshipAdjusted')?.payload?.npc_id)

  const crimes = journal.state.law.crimes.filter((crime) => crime.kind === 'violence')
  assert.equal(crimes.length, 1, 'одно нападение — одна запись о насилии')
  assert.equal(crimes[0].actor_id, HERO)
  assert.ok(crimes[0].witnesses > 0)

  const replayed = await readJournal(server, 'HOSTILE-ASSAULT', { useSnapshots: false })
  for (const key of ['world_deeds', 'law', 'social']) {
    assert.deepEqual(replayed.state[key], journal.state[key], `replay: ${key}`)
  }
})

// В вольной кампании встреча с королём не зависит от решения по сюжету.
test('боец и отсутствующий: бой с королём вольной кампании, прямой ответ про Ларса', { timeout: runnerTimeout(120_000) }, async (t) => {
  const { say } = await astohan(t, 'HOSTILE-FIGHT', { campaignMode: 'persistent' })
  const absent = expectStatus(await say('Выхватываю меч и бью Ларса — раз не хочет говорить по-хорошему.', 'absent-1'))
  assert.match(String(absent.narration), /Ларс/u)
  assert.match(String(absent.narration), /нападать не на кого/u)
  assert.equal(absent.turn_consumed, false)
  assert.deepEqual(types(absent), [], 'без последствий')

  const fight = await say('Я начинаю драку с королём Аресом', 'fight-1')
  assert.equal(fight.status, 200, fight.text?.slice(0, 500))
  assert.doesNotMatch(String(fight.body.narration), GENERAL_QUESTION)
  assert.ok(types(fight.body).includes('CombatStarted'), `${types(fight.body)} ${fight.body.narration}`)
  assert.equal(fight.body.authoritative_state.mechanics.combat.active, true)
})

function lionsState({ lions }) {
  const cells = []
  for (let y = 0; y < 3; y += 1) for (let x = 0; x < 8; x += 1) cells.push({ x, y, type: 'floor', revealed: true })
  const hero = {
    id: 'mirel', name: 'Мирель', character: 'Мирель', characterClass: 'fighter', level: 3, hp: 30, maxHp: 30, armor: 14, speed: 30, proficiency: 2,
    abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, inventory: [], x: 1, y: 1,
  }
  const lion = (id, name, x, y) => ({ id, name, hp: 26, maxHp: 26, armor: 12, speed: 50, attackBonus: 5, damageDice: 8, damageBonus: 3,
    abilities: { str: 17, dex: 15, con: 13, int: 3, wis: 12, cha: 8 }, x, y, alive: true })
  const enemies = lions === 2 ? [lion('lion-1', 'Лев 1', 2, 1), lion('lion-2', 'Лев 2', 2, 0)] : [lion('lion-1', 'Лев', 2, 1)]
  return {
    sessionCode: 'HOSTILE-LIONS', campaign: 'Львы', partyMemberIds: ['mirel'], activePlayerId: 'mirel',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'],
    players: [hero], enemies,
    scene: { turn: 1, title: 'Саванна', location: 'hostile-lions', cells },
    mechanics: { combat: { active: true, round: 1, active_index: 0,
      initiative: [{ actor_id: 'mirel', total: 20 }, ...enemies.map((enemy, index) => ({ actor_id: enemy.id, total: 10 - index }))],
      action_economy: Object.fromEntries(['mirel', ...enemies.map((enemy) => enemy.id)].map((id) => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])) } },
    engine_mode: 'enforce',
  }
}

async function lions(t, count) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-hostile-words-', dice: 'test/fixtures/hostile-words.dice.json' })
  const { client: admin } = await setupAdmin(server, { name: 'Мастер', email: 'admin@hostile-words.test', password: 'hostile-words-admin-password' })
  const { client: player } = await registerUser(server, { name: 'Игрок', email: 'player@hostile-words.test', password: 'hostile-words-player-password' })
  expectStatus(await admin.post('/api/campaigns', { code: 'HOSTILE-LIONS', name: 'Львы', state: lionsState({ lions: count }) }), 201)
  const users = await admin.get('/api/admin/users')
  const user = users.body.users.find((entry) => entry.email === 'player@hostile-words.test')
  expectStatus(await admin.patch(`/api/admin/users/${user.id}`, { heroIds: ['mirel'] }), 200)
  return (action, key) => player.post('/api/narrate', { campaign_id: 'HOSTILE-LIONS', actor_id: 'mirel', action, idempotency_key: key })
}

const attackOn = (body, target) => (body.mechanics ?? []).find((event) => event.event_type === 'AttackResolved' && event.actor_id === 'mirel' && (event.target_id === target || event.payload?.target_id === target))

test('в бою удар словами — атака оружием по названному льву', { timeout: runnerTimeout(120_000) }, async (t) => {
  const say = await lions(t, 2)
  const ambiguous = expectStatus(await say('С рёвом рублю льва по шее!', 'lion-ambiguous'))
  assert.match(String(ambiguous.narration), /Кого именно — Лев 1 или Лев 2\?/u)
  assert.equal(ambiguous.turn_consumed, false)
  assert.deepEqual(types(ambiguous), [])

  const named = expectStatus(await say('С рёвом обрушиваю длинный меч на Льва 1, целясь в шею.', 'lion-named'))
  assert.ok(attackOn(named, 'lion-1'), `${types(named)} ${named.narration}`)
})

test('в бою с одним львом «рублю льва по шее» — атака по нему', { timeout: runnerTimeout(120_000) }, async (t) => {
  const say = await lions(t, 1)
  const body = expectStatus(await say('С рёвом рублю льва по шее!', 'lion-single'))
  assert.ok(attackOn(body, 'lion-1'), `${types(body)} ${body.narration}`)
})
