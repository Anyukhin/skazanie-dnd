import { startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'

import { materializeCatalogItem, tacticalMap } from './kit/fixtures.mjs'
import { auditStorage } from './kit/rooms.mjs'

// Следы стихий на карте (этап Г2 плана docs/vision-plan.md): «Огненный шар»
// по лугу пишет событие TerrainMarked в тот же коммит, трава под ним горит,
// игрок видит след только на открытых ему клетках, повтор ключа следа не
// удваивает, перезапуск и replay его сохраняют.

const CODE = 'TERRAIN-MARKS'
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

const keys = (cells) => (cells ?? []).map((cell) => `${cell.x},${cell.y}`).sort()

test('«Огненный шар» по лугу: след в том же коммите, туман, повтор ключа, перезапуск и replay', { timeout: runnerTimeout(120_000) }, async (t) => {
  const setupToken = 'terrain-marks-api-setup'
  const server = await startTestServer(t, { storagePrefix: 'skazanie-terrain-marks-api-', setupToken })
  const log = server.output
  let baseUrl = server.baseUrl
  const admin = await request(baseUrl, '/api/auth/setup-admin', { method: 'POST', body: {
    name: 'Мастер', email: 'admin@terrain-marks.test', password: 'terrain-admin-password', setupToken,
  } })
  assertStatus(admin, 201, log)
  const adminCookie = sessionCookie(admin)
  const cookies = {}
  for (const id of ['caster', 'scout']) {
    const account = await request(baseUrl, '/api/auth/register', { method: 'POST', body: {
      name: id, email: `${id}@terrain-marks.test`, password: `terrain-${id}-password`,
    } })
    assertStatus(account, 201, log)
    cookies[id] = sessionCookie(account)
  }
  // Луг 16×9: трава, каменная плита в центре взрыва, восточные столбцы в тумане.
  const builder = tacticalMap({ width: 16, height: 9, locationId: 'terrain-meadow', fill: { passable: true, revealed: true, material: 'grass' } })
  builder.cell(8, 4, { material: 'stone' })
  for (let y = 0; y < 9; y += 1) for (let x = 10; x < 16; x += 1) builder.cell(x, y, { revealed: false })
  const { map, cells } = await builder.build()
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'caster-component-pouch', quantity: 1 })
  const initial = {
    sessionCode: CODE, campaign: 'Горящий луг', partyMemberIds: ['caster', 'scout'], activePlayerId: 'caster',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'],
    players: ['caster', 'scout'].map((id) => ({
      id, name: id, character: id, characterClass: 'wizard', level: 5,
      hp: 40, maxHp: 40, armor: 14, speed: 30, proficiency: 3,
      abilities: { str: 10, dex: 10, con: 14, int: 18, wis: 10, cha: 10 },
      inventory: id === 'caster' ? [pouch] : [],
      x: id === 'caster' ? 1 : 2, y: id === 'caster' ? 4 : 6,
      knownSpellIds: id === 'caster' ? ['fireball'] : [],
      preparedSpellIds: id === 'caster' ? ['fireball'] : [],
    })),
    enemies: [{ id: 'raider', name: 'Налётчик', hp: 100, maxHp: 100, alive: true, armor: 12, speed: 30,
      abilities: { str: 10, dex: 10, con: 10 }, attackBonus: 0, damageDice: 4, damageBonus: 0, x: 8, y: 4 }],
    scene: { turn: 1, title: 'Луг', location: 'terrain-meadow', map, cells },
    mechanics: { combat: { active: true, round: 1, active_index: 0,
      initiative: [{ actor_id: 'caster', total: 20 }, { actor_id: 'scout', total: 10 }, { actor_id: 'raider', total: 1 }],
      action_economy: Object.fromEntries(['caster', 'scout'].map((id) => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
    } }, engine_mode: 'enforce',
  }
  const created = await request(baseUrl, '/api/campaigns', { method: 'POST', cookie: adminCookie, body: { code: CODE, name: initial.campaign, state: initial } })
  assertStatus(created, 201, log)
  const users = await request(baseUrl, '/api/admin/users', { cookie: adminCookie })
  for (const id of ['caster', 'scout']) {
    const user = users.body.users.find((entry) => entry.email === `${id}@terrain-marks.test`)
    assertStatus(await request(baseUrl, `/api/admin/users/${user.id}`, { method: 'PATCH', cookie: adminCookie, body: { heroIds: [id] } }), 200, log)
  }
  const before = await request(baseUrl, `/api/rooms/${CODE}`, { cookie: cookies.scout })
  assert.equal(before.body.state.mechanics.terrain_marks, undefined, 'до заклинания раздела следов нет')

  const cast = { command_type: 'CastSpell', actor_id: 'caster', spell_id: 'fireball', to: { x: 8, y: 4 } }
  const fired = await command(baseUrl, cookies.caster, 'meadow-fireball', cast)
  assertStatus(fired, 200, log)
  const types = fired.body.mechanics.map((event) => event.event_type)
  assert.ok(types.includes('TerrainMarked'), types.join(', '))
  assert.ok(types.indexOf('SpellCast') < types.indexOf('TerrainMarked'), 'след — после сотворения, в том же коммите')
  const mark = fired.body.mechanics.find((event) => event.event_type === 'TerrainMarked').payload.mark
  assert.equal(mark.kind, 'scorch')
  assert.equal(mark.location_id, 'terrain-meadow')
  assert.equal(mark.spell_id, 'fireball')
  assert.equal(mark.round, 1)
  assert.ok(mark.cells.length > 40, String(mark.cells.length))
  assert.ok(keys(mark.cells).includes('8,4') && !keys(mark.burning_cells).includes('8,4'), 'каменная плита выжжена, но не горит')
  assert.ok(keys(mark.burning_cells).includes('7,4'), 'трава рядом горит')
  assert.ok(mark.cells.some((cell) => cell.x >= 10), 'у ведущего след целиком, вместе с клетками в тумане')

  // Игрок: тот же след, но только на открытых клетках.
  const seen = await request(baseUrl, `/api/rooms/${CODE}`, { cookie: cookies.scout })
  const [visible] = seen.body.state.mechanics.terrain_marks
  assert.equal(seen.body.state.mechanics.terrain_marks.length, 1)
  assert.equal(visible.id, mark.id)
  assert.ok(visible.cells.length > 0 && visible.cells.length < mark.cells.length)
  assert.ok(visible.cells.every((cell) => cell.x < 10), 'клетки в тумане игроку не уходят')
  assert.ok(visible.burning_cells.every((cell) => cell.x < 10))
  assert.equal(visible.burn_until_round, 3)

  // Повтор ключа: тот же коммит, следа не два.
  const retry = await command(baseUrl, cookies.caster, 'meadow-fireball', cast)
  assertStatus(retry, 200, log)
  assert.equal(retry.body.idempotent_replay, true)
  assert.equal(retry.body.authoritative_state.state_version, fired.body.authoritative_state.state_version)
  // Чужой игрок след командой не создаёт: такой команды нет вовсе.
  const forged = await command(baseUrl, cookies.scout, 'forged-mark', { command_type: 'TerrainMarked', actor_id: 'scout', mark })
  assert.ok(forged.status >= 400 && forged.status < 500, forged.text.slice(0, 300))

  // Перезапуск: след на месте; хранилище сходится со своим replay.
  await server.restart()
  baseUrl = server.baseUrl
  const relogin = await request(baseUrl, '/api/auth/login', { method: 'POST', body: { email: 'scout@terrain-marks.test', password: 'terrain-scout-password' } })
  assertStatus(relogin, 200, log)
  const after = await request(baseUrl, `/api/rooms/${CODE}`, { cookie: sessionCookie(relogin) })
  assert.deepEqual(keys(after.body.state.mechanics.terrain_marks[0].cells), keys(visible.cells))
  await server.stop()
  const audit = await auditStorage(server)
  assert.deepEqual(audit.blockers, [], JSON.stringify(audit.blockers).slice(0, 800))
})
