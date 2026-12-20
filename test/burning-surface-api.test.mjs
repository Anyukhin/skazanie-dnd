import { startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'

import { materializeCatalogItem, tacticalMap } from './kit/fixtures.mjs'
import { auditStorage } from './kit/rooms.mjs'

// Горящая трава «как в BG3» — правило дома от 2026-12-04
// (rust/crates/sk-rules/src/burning_surface.rs): «Огненный шар» поджигает луг,
// герой, вошедший в огонь, получает «Горит», и второй игрок это видит; враг,
// начавший ход в огне, загорается и сразу получает 1к4 урона огнём. Повтор
// ключа хода не удваивает состояние, перезапуск и replay его сохраняют.

const CODE = 'BURNING-SURFACE'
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

function assertStatus(result, expected, log) {
  assert.equal(result.status, expected, `${result.text.slice(0, 2000)}\n${log().slice(-2000)}`)
}

const command = (baseUrl, cookie, key, value) => request(baseUrl, `/api/campaigns/${CODE}/commands`, {
  method: 'POST', cookie, body: { idempotency_key: key, message: `HTTP: ${value.command_type}`, command: value },
})

const burningOf = (state, id) => (state.mechanics.conditions?.[id] ?? []).filter((condition) => condition?.id === 'ablaze')

test('горящая трава: герой входит в огонь, второй игрок видит «Горит», враг горит с начала хода', { timeout: runnerTimeout(120_000) }, async (t) => {
  const setupToken = 'burning-surface-api-setup'
  const server = await startTestServer(t, { storagePrefix: 'skazanie-burning-surface-api-', setupToken })
  const log = server.output
  let baseUrl = server.baseUrl
  const admin = await request(baseUrl, '/api/auth/setup-admin', { method: 'POST', body: {
    name: 'Мастер', email: 'admin@burning.test', password: 'burning-admin-password', setupToken,
  } })
  assertStatus(admin, 201, log)
  const adminCookie = sessionCookie(admin)
  const cookies = {}
  for (const id of ['caster', 'scout']) {
    const account = await request(baseUrl, '/api/auth/register', { method: 'POST', body: {
      name: id, email: `${id}@burning.test`, password: `burning-${id}-password`,
    } })
    assertStatus(account, 201, log)
    cookies[id] = sessionCookie(account)
  }
  const { map, cells } = await tacticalMap({ width: 16, height: 9, locationId: 'burning-meadow', fill: { passable: true, revealed: true, material: 'grass' } }).build()
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'caster-component-pouch', quantity: 1 })
  const dagger = await materializeCatalogItem('srd_5_2_1:dagger', { id: 'scout-dagger', quantity: 1 })
  const initial = {
    sessionCode: CODE, campaign: 'Горящий луг', partyMemberIds: ['caster', 'scout'], activePlayerId: 'caster',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'],
    players: ['caster', 'scout'].map((id) => ({
      id, name: id, character: id, characterClass: 'wizard', level: 5,
      hp: 40, maxHp: 40, armor: 14, speed: 30, proficiency: 3,
      abilities: { str: 10, dex: 10, con: 14, int: 18, wis: 10, cha: 10 },
      inventory: id === 'caster' ? [pouch] : [dagger],
      x: id === 'caster' ? 1 : 2, y: id === 'caster' ? 4 : 7,
      knownSpellIds: id === 'caster' ? ['fireball'] : [],
      preparedSpellIds: id === 'caster' ? ['fireball'] : [],
    })),
    enemies: [{ id: 'raider', name: 'Налётчик', hp: 100, maxHp: 100, alive: true, armor: 12, speed: 30,
      abilities: { str: 10, dex: 10, con: 10 }, attackBonus: 0, damageDice: 4, damageBonus: 0, x: 9, y: 4 }],
    scene: { turn: 1, title: 'Луг', location: 'burning-meadow', map, cells },
    mechanics: { combat: { active: true, round: 1, active_index: 0,
      initiative: [{ actor_id: 'caster', total: 20 }, { actor_id: 'scout', total: 10 }, { actor_id: 'raider', total: 1 }],
      action_economy: Object.fromEntries(['caster', 'scout'].map((id) => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
    } }, engine_mode: 'enforce',
  }
  const created = await request(baseUrl, '/api/campaigns', { method: 'POST', cookie: adminCookie, body: { code: CODE, name: initial.campaign, state: initial } })
  assertStatus(created, 201, log)
  const users = await request(baseUrl, '/api/admin/users', { cookie: adminCookie })
  for (const id of ['caster', 'scout']) {
    const user = users.body.users.find((entry) => entry.email === `${id}@burning.test`)
    assertStatus(await request(baseUrl, `/api/admin/users/${user.id}`, { method: 'PATCH', cookie: adminCookie, body: { heroIds: [id] } }), 200, log)
  }

  // «Огненный шар» под ноги налётчику: луг горит, вошедших в бою он поджигает.
  const fired = await command(baseUrl, cookies.caster, 'burning-fireball', { command_type: 'CastSpell', actor_id: 'caster', spell_id: 'fireball', to: { x: 9, y: 4 } })
  assertStatus(fired, 200, log)
  const mark = fired.body.mechanics.find((event) => event.event_type === 'TerrainMarked')?.payload.mark
  assert.ok(mark?.burning_cells.some((cell) => cell.x === 9 && cell.y === 4), 'трава под налётчиком горит')
  assert.equal(fired.body.mechanics.some((event) => event.event_type === 'ConditionAdded' && event.payload.condition === 'ablaze'), false,
    'само заклинание «Горит» не накладывает: поджигает вход в огонь и начало хода в нём')
  assertStatus(await command(baseUrl, cookies.caster, 'burning-caster-end', { command_type: 'EndTurn', actor_id: 'caster' }), 200, log)

  // Разведчик шагает в горящую клетку — ближайшую, до которой хватает движения.
  const scoutAt = { x: 2, y: 7 }
  const steps = (cell) => Math.abs(cell.x - scoutAt.x) + Math.abs(cell.y - scoutAt.y)
  const target = mark.burning_cells.filter((cell) => steps(cell) <= 6 && !(cell.x === 9 && cell.y === 4)).sort((a, b) => steps(a) - steps(b) || a.x - b.x || a.y - b.y)[0]
  assert.ok(target, JSON.stringify(mark.burning_cells))
  const move = { command_type: 'MoveActor', actor_id: 'scout', to: target }
  const walked = await command(baseUrl, cookies.scout, 'burning-scout-walk', move)
  assertStatus(walked, 200, log)
  const ignited = walked.body.mechanics.filter((event) => event.event_type === 'ConditionAdded' && event.payload.condition === 'ablaze')
  assert.equal(ignited.length, 1, JSON.stringify(walked.body.mechanics.map((event) => event.event_type)))
  assert.deepEqual(ignited[0].target_ids, ['scout'])
  assert.equal(ignited[0].payload.recurring_damage, '1d4')
  assert.equal(ignited[0].payload.recurring_damage_type, 'fire')
  assert.equal(ignited[0].payload.duration, 'rounds:4')
  assert.equal(walked.body.mechanics.some((event) => event.event_type === 'DamageApplied'), false, 'урон — в начале хода, не при входе')

  // Повтор ключа: тот же коммит, состояние одно.
  const retry = await command(baseUrl, cookies.scout, 'burning-scout-walk', move)
  assertStatus(retry, 200, log)
  assert.equal(retry.body.idempotent_replay, true)
  assert.equal(retry.body.authoritative_state.state_version, walked.body.authoritative_state.state_version)

  // Второй игрок видит «Горит» у разведчика.
  const seen = await request(baseUrl, `/api/rooms/${CODE}`, { cookie: cookies.caster })
  assertStatus(seen, 200, log)
  assert.equal(burningOf(seen.body.state, 'scout').length, 1, JSON.stringify(seen.body.state.mechanics.conditions))

  // Обмакнуть можно только своё оружие, только возле открытого огня.
  const scoutView = await request(baseUrl, `/api/rooms/${CODE}`, { cookie: cookies.scout })
  assert.deepEqual(scoutView.body.state.mechanics.weapon_dip, { actor_id: 'scout', modes: ['dip_fire'] })
  assert.equal(seen.body.state.mechanics.weapon_dip, undefined)
  const dip = { command_type: 'UseItem', actor_id: 'scout', item_id: dagger.id, use_mode: 'dip_fire' }
  assertStatus(await command(baseUrl, cookies.caster, 'dip-foreign', dip), 403, log)
  const dipped = await command(baseUrl, cookies.scout, 'dip-scout', dip)
  assertStatus(dipped, 200, log)
  const coating = dipped.body.mechanics.find(event => event.event_type === 'ConditionAdded' && event.payload.condition === 'weapon-coated:' + dagger.id)
  assert.equal(coating?.payload.rider_damage_type, 'fire')
  assert.equal((await command(baseUrl, cookies.scout, 'dip-scout', dip)).body.idempotent_replay, true)
  assertStatus(await command(baseUrl, cookies.scout, 'dip-scout', { ...dip, use_mode: 'dip_poison' }), 409, log)

  // Конец хода разведчика: ход налётчика начинается в огне — загорается и горит сразу.
  const ended = await command(baseUrl, cookies.scout, 'burning-scout-end', { command_type: 'EndTurn', actor_id: 'scout' })
  assertStatus(ended, 200, log)
  const events = ended.body.mechanics
  const types = events.map((event) => event.event_type)
  const raiderIgnited = events.findIndex((event) => event.event_type === 'ConditionAdded' && event.payload.condition === 'ablaze' && event.target_ids?.[0] === 'raider')
  const raiderBurned = events.findIndex((event) => event.event_type === 'DamageApplied' && event.payload.source === 'burning-surface' && event.target_ids?.[0] === 'raider')
  assert.ok(raiderIgnited >= 0 && raiderBurned > raiderIgnited, types.join(', '))
  assert.ok(types.indexOf('TurnStarted') < raiderIgnited, 'поджог — после начала хода')
  const burn = events[raiderBurned].payload
  assert.equal(burn.damage_type, 'fire')
  assert.equal(burn.trigger, 'turn-start')
  assert.ok(burn.applied_amount >= 1 && burn.applied_amount <= 4, JSON.stringify(burn))
  const rolled = events.slice(raiderIgnited, raiderBurned).find((event) => event.event_type === 'DieRolled')
  assert.equal(rolled?.payload.expression, '1d4', 'урон — серверная кость 1к4')
  assert.equal(rolled.payload.total, burn.raw_amount ?? burn.applied_amount)

  // Перезапуск: состояние на месте; хранилище сходится со своим replay.
  await server.restart()
  baseUrl = server.baseUrl
  const relogin = await request(baseUrl, '/api/auth/login', { method: 'POST', body: { email: 'caster@burning.test', password: 'burning-caster-password' } })
  assertStatus(relogin, 200, log)
  const after = await request(baseUrl, `/api/rooms/${CODE}`, { cookie: sessionCookie(relogin) })
  assert.equal(burningOf(after.body.state, 'scout').length, 1)
  assert.ok(after.body.state.mechanics.conditions.scout.some(entry => entry.id === 'weapon-coated:' + dagger.id))
  await server.stop()
  const audit = await auditStorage(server)
  assert.deepEqual(audit.blockers, [], JSON.stringify(audit.blockers).slice(0, 800))
})
