import assert from 'node:assert/strict'
import test from 'node:test'

import { startTestServer } from './kit/http.mjs'
import { actorPosition, findActor, footprintCellsFor, publicSceneFor, serverBatch, tacticalMap } from './kit/fixtures.mjs'

const MVP_REQUEST_TIMEOUT_MS = 30_000
// Кости сценария — данные `skazanie.test-dice/1`, их одинаково исполняют
// JS-сервер и Rust-перенос (test/kit/hooks-format.mjs).
const MVP_DICE = 'test/fixtures/mvp-player-cycle.dice.json'
let mvpTrace = null

function mvpStage(stage) {
  if (mvpTrace) mvpTrace.stage = String(stage)
}

function redactedMvpTail(value) {
  return String(value ?? '').slice(-4_000)
    .replace(/\bBearer\s+[^\s"',;]+/giu, 'Bearer <REDACTED>')
    .replace(/(["']?(?:password|token|secret|api[_-]?key|authorization|cookie)["']?\s*[=:]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;]+)/giu, '$1<REDACTED>')
}

test('MVP diagnostics скрывает секреты в JSON и Bearer, ограничивает хвост', () => {
  const log = 'prefix\n' + JSON.stringify({ password: 'synthetic-password', token: 'synthetic-token', ROUTERAI_API_KEY: 'synthetic-key' })
    + '\nAuthorization: Bearer synthetic-auth\nsecret=synthetic-secret\ncookie="synthetic-cookie"'
  assert.doesNotMatch(redactedMvpTail(log), /synthetic-/u)
  assert.match(redactedMvpTail(log), /<REDACTED>/u)
  assert.equal(redactedMvpTail('a'.repeat(5000)).length, 4000)
})

function mvpCommandTrace(command) {
  if (!command || typeof command.command_type !== 'string') return null
  const summary = {}
  for (const key of ['command_type', 'command_id', 'actor_id', 'target_id', 'action_id', 'spell_id', 'item_id', 'slot_level']) {
    if (typeof command[key] === 'string') summary[key] = command[key].slice(0, 120)
    else if (Number.isFinite(command[key])) summary[key] = command[key]
  }
  if (Array.isArray(command.target_ids)) summary.target_ids = command.target_ids.slice(0, 12).map((id) => String(id).slice(0, 120))
  if (Number.isInteger(command.to?.x) && Number.isInteger(command.to?.y)) summary.to = { x: command.to.x, y: command.to.y }
  return summary
}

function mvpErrorTrace(error, depth = 0, seen = new Set()) {
  if (!error || typeof error !== 'object') return null
  if (seen.has(error)) return { cycle: true }
  if (depth >= 5) return { truncated: true }
  seen.add(error)
  const summary = {}
  // Только транспортные идентификаторы; message, stack, headers и socket
  // могут содержать приватный ввод и в диагностическую цепочку не попадают.
  for (const key of ['name', 'code', 'syscall', 'errno']) {
    if (typeof error[key] === 'string') summary[key] = error[key].slice(0, 120)
    else if (Number.isFinite(error[key])) summary[key] = error[key]
  }
  if (error.cause != null) summary.cause = mvpErrorTrace(error.cause, depth + 1, seen)
  return summary
}

function mvpStateTrace(state) {
  if (!state || typeof state !== 'object') return null
  const combat = state.mechanics?.combat
  const reaction = combat?.reaction_window
  const decision = state.agentInteraction
  const check = state.pendingCheck
  const activeActor = combat?.initiative?.[combat?.active_index]?.actor_id ?? '-'
  const expectedDecision = reaction
    ? { kind: 'reaction', id: reaction.id, actor_id: reaction.actor_id, action_ids: reaction.action_ids?.slice(0, 12) }
    : decision?.status === 'open'
      ? { kind: 'party-decision', id: decision.id, option_ids: decision.options?.slice(0, 12).map((option) => option.id) }
      : check
        ? { kind: 'check', id: check.id, actor_id: check.actorId ?? check.actor_id, ability: check.ability }
        : { kind: combat?.active ? 'turn' : 'advance', actor_id: combat?.active ? activeActor : state.activePlayerId }
  return {
    version: state.state_version ?? '?', combatActive: combat?.active ?? false,
    activeActor, reactionTrigger: reaction?.trigger ?? '-', reactionOwner: reaction?.actor_id ?? '-',
    decisionStatus: decision?.status ?? '-', worldSeed: state.worldMap?.seed ?? null, expectedDecision,
  }
}

function mvpDiagnostics(trace = mvpTrace) {
  if (!trace) return '[MVP-DIAG] trace unavailable'
  const elapsed = Date.now() - trace.startedAt
  const request = trace.lastRequest
    ? `${trace.lastRequest.method} ${trace.lastRequest.path} ${trace.lastRequest.status ?? 'pending'} ${trace.lastRequest.status === 'pending' ? Date.now() - trace.lastRequest.startedAt : trace.lastRequest.elapsedMs}ms`
    : 'none'
  const state = trace.lastState
    ? `v=${trace.lastState.version} combat=${trace.lastState.combatActive} active=${trace.lastState.activeActor} reaction=${trace.lastState.reactionTrigger}/${trace.lastState.reactionOwner} decision=${trace.lastState.decisionStatus}`
    : 'none'
  const process = trace.childExit
    ? `exit=${trace.childExit.code ?? 'null'} signal=${trace.childExit.signal ?? 'null'}`
    : 'running'
  return [
    `[MVP-DIAG] stage=${trace.stage} elapsedMs=${elapsed} last=${request}`,
    `[MVP-DIAG] transport=${JSON.stringify(trace.lastRequest?.error ?? null)}`,
    `[MVP-DIAG] state=${state} server=${process}`,
    // Изолированный положительный MVP запускает сервер с тестовым Dice Service
    // preload; остальные броски и все правила остаются серверными.
    `[MVP-DIAG] world-seed=${redactedMvpTail(JSON.stringify(trace.lastState?.worldSeed ?? null))} dice=controlled-positive-fixture`,
    `[MVP-DIAG] command=${redactedMvpTail(JSON.stringify(trace.lastCommand ?? null))}`,
    `[MVP-DIAG] expected=${redactedMvpTail(JSON.stringify(trace.lastState?.expectedDecision ?? null))}`,
    `[MVP-DIAG] server-log-tail:\n${redactedMvpTail(trace.logs?.())}`,
  ].join('\n')
}

test('MVP diagnostics сохраняет команду, seed карты, ожидание и причину выхода без приватного ввода', () => {
  const lastCommand = mvpCommandTrace({ command_type: 'MoveActor', actor_id: 'hero', to: { x: 2, y: 3 },
    document: { password: 'private-document' }, token: 'private-token', message: 'private-message' })
  assert.deepEqual(lastCommand, { command_type: 'MoveActor', actor_id: 'hero', to: { x: 2, y: 3 } })
  const lastState = mvpStateTrace({ state_version: 17, worldMap: { seed: 'world-test-seed' },
    mechanics: { combat: { active: true, reaction_window: { id: 'reaction-1', actor_id: 'hero', trigger: 'attack-shield-choice', action_ids: ['cast:shield'] } } },
    agentInteraction: { status: 'open', prompt: 'private-prompt', options: [] },
  })
  const diagnostics = mvpDiagnostics({ startedAt: Date.now(), stage: 'player combat loop', lastCommand, lastState,
    lastRequest: { method: 'POST', path: '/commands', status: 'pending', startedAt: Date.now() - 50 },
    childExit: { code: 1, signal: 'SIGTERM' }, logs: () => 'x'.repeat(5_000) + '\nAuthorization: Bearer private-auth',
  })
  assert.match(diagnostics, /v=17/u)
  assert.match(diagnostics, /world-seed="world-test-seed" dice=controlled-positive-fixture/u)
  assert.match(diagnostics, /expected=.*"kind":"reaction".*"action_ids":\["cast:shield"\]/u)
  assert.match(diagnostics, /exit=1 signal=SIGTERM/u)
  assert.match(diagnostics, /POST \/commands pending \d+ms/u)
  assert.doesNotMatch(diagnostics, /private-|x{4001}/u)
  assert.deepEqual(mvpStateTrace({ agentInteraction: { id: 'vote-1', status: 'open', prompt: 'private-prompt',
    options: [{ id: 'continue', text: 'private-option' }] } }).expectedDecision,
  { kind: 'party-decision', id: 'vote-1', option_ids: ['continue'] })
})

test('MVP diagnostics сохраняет вложенный транспортный код, ограничивает цепочку и не читает приватные поля', () => {
  const reset = Object.assign(new Error('private-message'), { code: 'ECONNRESET', syscall: 'read', errno: -4077,
    headers: { authorization: 'private-header' }, socket: { token: 'private-socket' } })
  const transport = Object.assign(new Error('private-transport'), { name: 'SocketError', code: 'UND_ERR_SOCKET', cause: reset })
  const error = new TypeError('private-fetch', { cause: transport })
  const summary = mvpErrorTrace(error)
  assert.deepEqual(summary, { name: 'TypeError', cause: { name: 'SocketError', code: 'UND_ERR_SOCKET',
    cause: { name: 'Error', code: 'ECONNRESET', syscall: 'read', errno: -4077 } } })
  const diagnostics = mvpDiagnostics({ startedAt: Date.now(), stage: 'transport',
    lastRequest: { method: 'GET', path: '/room', status: 'TypeError', elapsedMs: 42, error: summary }, logs: () => '',
  })
  assert.match(diagnostics, /transport=.*UND_ERR_SOCKET.*ECONNRESET/u)
  assert.doesNotMatch(diagnostics, /private-|headers|socket|message|stack/u)
  reset.cause = error
  assert.deepEqual(mvpErrorTrace(error).cause.cause.cause, { cycle: true })
  const deep = Array.from({ length: 10 }, () => new Error('private-deep')).reduce((cause, next) => Object.assign(next, { cause }), null)
  const bounded = JSON.stringify(mvpErrorTrace(deep))
  assert.equal((bounded.match(/"name"/gu) ?? []).length, 5)
  assert.match(bounded, /"truncated":true/u)
})

/** Причина выхода процесса сервера — в диагностику сценария. */
function traceServerExit(server) {
  if (mvpTrace) mvpTrace.childExit = null
  server.child?.once('exit', (code, signal) => {
    if (mvpTrace) mvpTrace.childExit = { code, signal }
  })
}

async function startMvpServer(t) {
  const server = await startTestServer(t, {
    setupToken: 'mvp-player-cycle-setup-token',
    storagePrefix: 'skazanie-mvp-player-cycle-',
    dice: MVP_DICE,
  })
  traceServerExit(server)
  return server
}

/** Новый процесс на том же хранилище: сессии и журнал переживают перезапуск. */
async function restartMvpServer(server) {
  await server.restart()
  traceServerExit(server)
}

async function request(baseUrl, path, { method = 'GET', cookie = '', body, key = '' } = {}) {
  const startedAt = Date.now()
  if (mvpTrace) {
    mvpTrace.lastRequest = { method, path, status: 'pending', startedAt, elapsedMs: 0 }
    const command = mvpCommandTrace(body?.command)
    if (command) mvpTrace.lastCommand = command
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MVP_REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        // Каждый запрос проверяет одно соединение, не заимствуя idle-сокет
        // предыдущего шага или остановленного тестового процесса.
        Connection: 'close',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(key ? { 'X-Idempotency-Key': key } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    })
    const text = await response.text()
    let parsed = null
    try { parsed = text ? JSON.parse(text) : null } catch { /* assertion reports text */ }
    if (mvpTrace) {
      const state = parsed?.authoritative_state ?? parsed?.state
      mvpTrace.lastRequest = { method, path, status: response.status, elapsedMs: Date.now() - startedAt }
      if (state) mvpTrace.lastState = mvpStateTrace(state)
    }
    return { response, status: response.status, body: parsed, text }
  } catch (error) {
    if (mvpTrace) mvpTrace.lastRequest = { method, path, status: error?.name ?? 'error', elapsedMs: Date.now() - startedAt,
      error: mvpErrorTrace(error) }
    throw new Error(`MVP HTTP ${method} ${path} failed after ${Date.now() - startedAt}ms: ${error?.name ?? error}\n${mvpDiagnostics()}`, { cause: error })
  } finally {
    clearTimeout(timer)
  }
}

const cookie = (result) => result.response.headers.get('set-cookie')?.split(';')[0]

function hero(index) {
  return {
    id: `mvp-hero-${index + 1}`, name: `Игрок ${index + 1}`, character: `Герой ${index + 1}`,
    role: 'Воин · ур. 1', species: 'Человек', background: 'Странник', backstory: 'Ищет пропавший караван.',
    level: 1, hp: 30, maxHp: 30, armor: 18, speed: 30, proficiency: 2,
    abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    inventory: index === 0 ? [
      { id: 'mvp-leather', catalog_id: 'srd_5_2_1:leather-armor', name: 'Кожаный доспех', type: 'armor', quantity: 1, weight: 10, equipped: false },
      { id: 'mvp-potion', catalog_id: 'srd_5_2_1:potion-of-healing', name: 'Лечебное зелье', type: 'consumable', quantity: 1, weight: 0.5, equipped: false },
      { id: 'mvp-rations', catalog_id: 'srd_5_2_1:rations-one-day', name: 'Рационы', type: 'consumable', quantity: 2, weight: 2, equipped: false },
    ] : [],
    online: true,
    attackBonus: 7, damageDice: 8, damageBonus: 4, damageType: 'slashing', attackRange: 5,
  }
}

function characterDocument(character, experience = 0) {
  const baseScores = { str: 15, dex: 13, con: 14, int: 10, wis: 12, cha: 8 }
  return {
    schema: 'skazanie.character',
    schema_version: 1,
    character: {
      character,
      name: character,
      role: 'Варвар · ур. 1',
      characterClass: 'barbarian',
      species: 'Человек',
      background: 'Солдат',
      level: 1,
      experience,
      abilities: baseScores,
      abilityGeneration: {
        policyId: 'skazanie.character-abilities.standard-array',
        policyVersion: 1,
        method: 'standard_array',
        baseScores,
        originBonusProfileId: 'none',
        originBonuses: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
        speciesOptionId: 'human',
      },
      baseSpeed: 30,
      hitPointIncreases: [],
      classSkillProficiencies: ['athletics', 'perception'],
      selectedFeatureIds: [],
      knownSpellIds: [],
      preparedSpellIds: [],
    },
  }
}

function livingEnemies(state) {
  return (state.enemies ?? []).filter((enemy) => enemy.alive !== false)
}

/**
 * Дистанция как у браузерного клиента: между занятыми площадями, а не между
 * якорями. Медведь 2×2 стоит в четырёх клетках, и «рядом с якорем» бывает
 * внутри его самого.
 */
// Позиции и дистанции считает сервер (`actorPosition`, `findActor`,
// `footprintDistanceFeet`): все враги — двумя пакетами вместо вызова на врага.
async function enemyDistances(state, actorId, enemies) {
  const [from, current, ...targets] = await serverBatch([
    ['actorPosition', state, actorId],
    ['findActor', state, actorId],
    ...enemies.map((enemy) => ['actorPosition', state, enemy.id]),
  ])
  const measured = from ? enemies.map((enemy, index) => ({ enemy, to: targets[index] })).filter(({ to }) => to) : []
  const feet = measured.length
    ? await serverBatch(measured.map(({ enemy, to }) => ['footprintDistanceFeet', current ?? null, enemy, from, to]))
    : []
  const byEnemy = new Map(measured.map(({ enemy }, index) => [enemy, feet[index] ?? Infinity]))
  return { from, distances: enemies.map((enemy) => ({ enemy, distance: byEnemy.get(enemy) ?? Infinity })) }
}

async function nearestEnemy(state, actorId) {
  const { from, distances } = await enemyDistances(state, actorId, livingEnemies(state))
  if (!from) return null
  return distances
    .sort((left, right) => left.distance - right.distance || String(left.enemy.id).localeCompare(String(right.enemy.id)))[0] ?? null
}

function publicMovementBlockedKeys(state) {
  return new Set((state.scene?.cells ?? [])
    .filter((cell) => cell?.movementBlocked === true)
    .map((cell) => `${Number(cell.x)},${Number(cell.y)}`))
}

function stateForProjectedMovement(state) {
  const blocked = publicMovementBlockedKeys(state)
  if (!blocked.size) return state
  return {
    ...state,
    scene: {
      ...state.scene,
      // `shortestTacticalPath` is the server helper and has no public-only
      // marker concept. Turn those revealed marker cells into local wall
      // inputs so this test driver follows the same route as the browser.
      cells: (state.scene?.cells ?? []).map((cell) => blocked.has(`${Number(cell.x)},${Number(cell.y)}`)
        ? { ...cell, type: 'wall' }
        : cell),
    },
  }
}

async function approachPath(state, actorId, targetId) {
  const [target, targetActor] = await serverBatch([['actorPosition', state, targetId], ['findActor', state, targetId]])
  if (!target) return null
  const pathState = stateForProjectedMovement(state)
  // Цель — клетка вплотную к площади врага, а не к его якорю: у крупного
  // существа соседняя с якорем клетка занята им самим.
  const occupied = await footprintCellsFor(targetActor, target)
  const taken = new Set(occupied.map((cell) => `${cell.x},${cell.y}`))
  const goals = new Map()
  for (const cell of occupied) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const goal = { x: cell.x + dx, y: cell.y + dy }
    if (!taken.has(`${goal.x},${goal.y}`)) goals.set(`${goal.x},${goal.y}`, goal)
  }
  const goalList = [...goals.values()]
  const paths = goalList.length ? await serverBatch(goalList.map((goal) => ['shortestTacticalPath', pathState, actorId, goal])) : []
  return paths
    .filter((path) => Array.isArray(path))
    .sort((left, right) => left.length - right.length)[0] ?? null
}

async function playerCommand(baseUrl, cookieValue, key, commandValue) {
  return request(baseUrl, '/api/campaigns/PLAYER-MVP/commands', {
    method: 'POST', cookie: cookieValue, key,
    body: { idempotency_key: key, message: `UI E2E: ${commandValue.command_type}`, command: commandValue },
  })
}

test('MVP helper follows the public movement marker around a partially hidden prop', async () => {
  const { map, cells } = await tacticalMap({ width: 5, height: 2, fill: { passable: true, revealed: true } })
    .prop({
      id: 'hidden-table', assetId: 'table_long', x: 2.5, y: 0.5, blocksMove: true,
      footprint: [{ x: 2, y: 0 }, { x: 3, y: 0 }],
    })
    .cell(3, 0, { revealed: false })
    .build()
  const sourceScene = { cells, map }
  const state = {
    players: [{ id: 'hero', x: 0, y: 0, hp: 10 }],
    enemies: [{ id: 'enemy', x: 4, y: 0, alive: true }],
    scene: await publicSceneFor(sourceScene),
  }
  const path = await approachPath(state, 'hero', 'enemy')
  assert.ok(path)
  assert.ok(path.every((cell) => cell.x !== 2 || cell.y !== 0), 'helper must avoid public movementBlocked cells')
  assert.ok(path.some((cell) => cell.y === 1), 'helper must retain the legal route around the prop')
})

// Сценарий проигрывает целый бой на настоящих случайных костях: длительность
// плавает втрое (замер 2026-07-26 — от 72 до 217 секунд в одиночном прогоне),
// а весь набор идёт с `--test-concurrency=4`, где на процессор претендуют ещё
// три файла. Прежние 240 секунд лежали внутри этого разброса, и тест падал по
// таймауту на длинном бою, а не из-за механики.
/**
 * Сценарий поднимает настоящий сервер, проигрывает случайный по длине бой и
 * несколько раз перезапускает процесс. Локально одиночный прогон занимает
 * 72–338 с, но на общем раннере GitHub, где рядом идут ещё два job'а, тот же
 * сценарий вышел за 600 с и был отменён по таймауту — при зелёном локальном
 * прогоне той же ревизии.
 *
 * Поэтому лимит зависит от среды: на машине разработчика он прежний и ловит
 * зависание, на общем раннере — вдвое больше, потому что там он мерил бы
 * загруженность чужими job'ами, а не поведение кода.
 */
const SHARED_RUNNER = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true'
const MVP_TIMEOUT_MS = SHARED_RUNNER ? 1_200_000 : 600_000

async function runMvpScenario(t) {
  mvpStage('startup')
  const server = await startMvpServer(t)
  if (mvpTrace) mvpTrace.logs = server.output

  const admin = await request(server.baseUrl, '/api/auth/setup-admin', { method: 'POST', body: {
    name: 'Setup only', email: 'setup@mvp.test', password: 'secure-setup-password', setupToken: 'mvp-player-cycle-setup-token',
  } })
  assert.equal(admin.status, 201, admin.text)

  const owner = await request(server.baseUrl, '/api/auth/register', { method: 'POST', body: {
    name: 'Owner', email: 'owner@mvp.test', password: 'secure-owner-password',
  } })
  const guest = await request(server.baseUrl, '/api/auth/register', { method: 'POST', body: {
    name: 'Guest', email: 'guest@mvp.test', password: 'secure-guest-password',
  } })
  const guestThree = await request(server.baseUrl, '/api/auth/register', { method: 'POST', body: {
    name: 'Guest Three', email: 'guest-three@mvp.test', password: 'secure-guest-three-password',
  } })
  const guestFour = await request(server.baseUrl, '/api/auth/register', { method: 'POST', body: {
    name: 'Guest Four', email: 'guest-four@mvp.test', password: 'secure-guest-four-password',
  } })
  assert.equal(owner.status, 201, owner.text)
  assert.equal(guest.status, 201, guest.text)
  assert.equal(guestThree.status, 201, guestThree.text)
  assert.equal(guestFour.status, 201, guestFour.text)
  const ownerCookie = cookie(owner)
  const guestCookie = cookie(guest)
  const guestThreeCookie = cookie(guestThree)
  const guestFourCookie = cookie(guestFour)

  const created = await request(server.baseUrl, '/api/campaigns', { method: 'POST', cookie: ownerCookie, body: {
    code: 'PLAYER-MVP', name: 'Игроки и автономный режиссёр',
    bootstrap: { partyName: 'Четверо', world: { preset: 'Классическое фэнтези' }, players: [0, 1, 2, 3].map(hero) },
  } })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.body.state.players.length, 4)
  assert.deepEqual(created.body.user.campaignMemberships[0].heroIds, ['mvp-hero-1'])
  assert.equal(created.body.state.worldMemory.quests.length >= 1, true)
  assert.equal(created.body.state.social.npcs.length >= 1, true)

  const unauthorizedRoom = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: guestCookie })
  assert.equal(unauthorizedRoom.status, 403, unauthorizedRoom.text)
  const bareJoin = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/join', { method: 'POST', cookie: guestCookie, body: {} })
  assert.equal(bareJoin.status, 400, bareJoin.text)

  const joinHero = async (heroId, cookieValue) => {
    const issued = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/invites', {
      method: 'POST', cookie: ownerCookie, body: { hero_ids: [heroId] },
    })
    assert.equal(issued.status, 201, issued.text)
    const joined = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/join', {
      method: 'POST', cookie: cookieValue, body: { invite_token: issued.body.token },
    })
    assert.equal(joined.status, 200, joined.text)
    assert.deepEqual(joined.body.hero_ids, [heroId])
    return { issued, joined }
  }
  const { issued: invite } = await joinHero('mvp-hero-2', guestCookie)
  await joinHero('mvp-hero-3', guestThreeCookie)
  await joinHero('mvp-hero-4', guestFourCookie)
  const joinedAgain = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/join', {
    method: 'POST', cookie: guestCookie, body: { invite_token: invite.body.token },
  })
  assert.equal(joinedAgain.status, 200, joinedAgain.text)
  assert.equal(joinedAgain.body.duplicate, true)

  const ownerRoom = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: ownerCookie })
  const guestRoom = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: guestCookie })
  assert.equal(ownerRoom.status, 200, ownerRoom.text)
  assert.equal(guestRoom.status, 200, guestRoom.text)
  assert.equal(ownerRoom.body.state.state_version, guestRoom.body.state.state_version)

  const heroCookies = new Map([
    ['mvp-hero-1', ownerCookie],
    ['mvp-hero-2', guestCookie],
    ['mvp-hero-3', guestThreeCookie],
    ['mvp-hero-4', guestFourCookie],
  ])
  for (let index = 1; index <= 4; index += 1) {
    const actorId = `mvp-hero-${index}`
    const imported = await playerCommand(server.baseUrl, heroCookies.get(actorId), `initial-import-${index}`, {
      command_type: 'ImportCharacter',
      actor_id: actorId,
      document: characterDocument(`Герой ${index}`),
    })
    assert.equal(imported.status, 200, imported.text)
    assert.equal(imported.body.authoritative_state.players.find((player) => player.id === actorId).characterSetupRequired, false)
  }

  const retiredRoomWrite = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', {
    method: 'PUT', cookie: ownerCookie,
    body: { state: ownerRoom.body.state, baseVersion: ownerRoom.body.version },
  })
  assert.equal(retiredRoomWrite.status, 410, retiredRoomWrite.text)
  assert.equal(retiredRoomWrite.body.code, 'ROOM_MUTATION_RETIRED')

  const characterKey = 'character-build-1'
  const characterChoice = await playerCommand(server.baseUrl, ownerCookie, characterKey, {
    command_type: 'SetCharacterChoices', actor_id: 'mvp-hero-1',
    subclass: '', class_skill_proficiencies: ['athletics', 'perception'],
    selected_feature_ids: [],
  })
  assert.equal(characterChoice.status, 200, characterChoice.text)
  const builtHero = characterChoice.body.authoritative_state.players.find((player) => player.id === 'mvp-hero-1')
  assert.deepEqual(builtHero.classSkillProficiencies, ['athletics', 'perception'])
  assert.deepEqual(builtHero.selectedFeatureIds, [])

  const characterReplayMismatch = await playerCommand(server.baseUrl, ownerCookie, characterKey, {
    command_type: 'SetCharacterChoices', actor_id: 'mvp-hero-1',
    subclass: '', class_skill_proficiencies: ['nature', 'survival'],
    selected_feature_ids: [],
  })
  assert.equal(characterReplayMismatch.status, 409, characterReplayMismatch.text)

  const forgedItemOwner = await playerCommand(server.baseUrl, guestCookie, 'item-owner-forgery', {
    command_type: 'EquipItem', actor_id: 'mvp-hero-1', item_id: 'mvp-hero-1-starter-kit2024-1', equipped: false,
  })
  assert.equal(forgedItemOwner.status, 403, forgedItemOwner.text)

  const unequippedItem = await playerCommand(server.baseUrl, ownerCookie, 'item-unequip-1', {
    command_type: 'EquipItem', actor_id: 'mvp-hero-1', item_id: 'mvp-hero-1-starter-kit2024-1', equipped: false,
  })
  assert.equal(unequippedItem.status, 200, unequippedItem.text)
  assert.equal(unequippedItem.body.authoritative_state.players.find((player) => player.id === 'mvp-hero-1').inventory.find((item) => item.id === 'mvp-hero-1-starter-kit2024-1').equipped, false)
  const equippedItem = await playerCommand(server.baseUrl, ownerCookie, 'item-equip-1', {
    command_type: 'EquipItem', actor_id: 'mvp-hero-1', item_id: 'mvp-hero-1-starter-kit2024-1', equipped: true,
  })
  assert.equal(equippedItem.status, 200, equippedItem.text)
  assert.equal(equippedItem.body.authoritative_state.players.find((player) => player.id === 'mvp-hero-1').inventory.find((item) => item.id === 'mvp-hero-1-starter-kit2024-1').equipped, true)

  mvpStage('character import and choices')
  const importDocument = characterDocument('Герой 1', 225)
  // Готового героя игрок своим документом не переписывает: иначе он сам
  // назначал бы себе класс, опыт и уровень. Лист целиком заменяет ведущий.
  const playerReimport = await playerCommand(server.baseUrl, ownerCookie, 'character-import-player', {
    command_type: 'ImportCharacter', actor_id: 'mvp-hero-1', document: importDocument,
  })
  assert.equal(playerReimport.status, 400, playerReimport.text)
  assert.equal(playerReimport.body.code, 'CHARACTER_ALREADY_CREATED')
  const adminLogin = await request(server.baseUrl, '/api/auth/login', { method: 'POST', body: { email: 'setup@mvp.test', password: 'secure-setup-password' } })
  const adminCookie = cookie(adminLogin)
  const importedCharacter = await playerCommand(server.baseUrl, adminCookie, 'character-import-1', {
    command_type: 'ImportCharacter', actor_id: 'mvp-hero-1', document: importDocument,
  })
  assert.equal(importedCharacter.status, 200, importedCharacter.text)
  const importedHero = importedCharacter.body.authoritative_state.players.find((player) => player.id === 'mvp-hero-1')
  assert.equal(importedHero.characterClass, 'barbarian')
  assert.equal(importedHero.experience, 225)
  assert.equal(importedHero.proficiency, 2)
  assert.equal(importedHero.inventory.find((item) => item.id === 'mvp-hero-1-starter-kit2024-1').equipped, true)
  const forgedImport = await playerCommand(server.baseUrl, adminCookie, 'character-import-forged', {
    command_type: 'ImportCharacter', actor_id: 'mvp-hero-1',
    document: { ...importDocument, character: { ...importDocument.character, hp: 999, gold: 999 } },
  })
  assert.equal(forgedImport.status, 400, forgedImport.text)
  assert.equal(forgedImport.body.code, 'IMPORT_UNKNOWN_FIELD')

  const forgedIntent = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/intents', {
    method: 'POST', cookie: ownerCookie, key: 'forged-player-intent',
    body: { type: 'request_encounter', theme: 'beasts', difficulty: 'deadly' },
  })
  assert.equal(forgedIntent.status, 403, forgedIntent.text)

  mvpStage('autonomy pre-combat')
  // Житель первой сцены запасного пролога выбирается по сиду кампании.
  const sceneNpc = String(ownerRoom.body.state.social.npcs[0].name)
  const intentTypes = []
  let resolvedChecks = 0
  for (let turn = 1; turn <= 4; turn += 1) {
    const key = `player-director-${turn}`
    const playerAction = turn === 4 ? 'Ищем бой с угрозой у дороги' : 'Продолжить приключение'
    const advanced = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/advance', {
      method: 'POST', cookie: ownerCookie, key, body: { idempotency_key: key, player_action: playerAction },
    })
    assert.equal(advanced.status, 200, advanced.text)
    assert.equal(advanced.body.admin_commands, 0)
    intentTypes.push(advanced.body.intent.type)
    if (turn === 1) {
      const duplicate = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/advance', {
        method: 'POST', cookie: ownerCookie, key, body: { idempotency_key: key, player_action: 'Повтор сети' },
      })
      assert.equal(duplicate.status, 200, duplicate.text)
      assert.equal(duplicate.body.duplicate, true)
      assert.equal(duplicate.body.state_version, advanced.body.state_version)
    }
    const playerActions = turn === 1
      ? ['Я внимательно осматриваю следы и ищу скрытый проход.']
      : turn === 2
        ? [`Я убеждаю ${sceneNpc} рассказать всё, что знает.`, `Я запугиваю ${sceneNpc}, требуя назвать источник угрозы.`]
        : []
    let actionState = advanced.body.state
    for (let actionIndex = 0; actionIndex < playerActions.length; actionIndex += 1) {
      const activeId = String(actionState.activePlayerId)
      const activeCookie = heroCookies.get(activeId)
      const action = playerActions[actionIndex]
      const narrated = await request(server.baseUrl, '/api/narrate', {
        method: 'POST', cookie: activeCookie,
        body: { action, campaignId: 'PLAYER-MVP', idempotency_key: `player-check-${turn}-${actionIndex + 1}` },
      })
      assert.equal(narrated.status, 200, narrated.text)
      assert.ok(narrated.body.mechanics.some((event) => event.event_type === 'AbilityCheckResolved'), `action did not resolve a server check: ${action}; ${JSON.stringify(narrated.body)}`)
      resolvedChecks += 1
      actionState = narrated.body.authoritative_state
      if (turn === 2 && actionIndex === 0) {
        const dialogueVersion = actionState.state_version
        const dialogueCount = actionState.social.conversations.length
        await restartMvpServer(server)
        const restoredDialogue = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: activeCookie })
        assert.equal(restoredDialogue.status, 200, restoredDialogue.text)
        assert.equal(restoredDialogue.body.state.state_version, dialogueVersion)
        assert.equal(restoredDialogue.body.state.social.conversations.length, dialogueCount)
        actionState = restoredDialogue.body.state
      }
    }
  }
  assert.equal(resolvedChecks, 3)
  assert.equal(intentTypes[0], 'continue_exploration')
  assert.equal(intentTypes[1], 'open_social_scene')
  assert.ok(intentTypes.includes('request_encounter'), `explicit combat request should produce encounter: ${intentTypes.join(',')}`)

  mvpStage('combat setup and restart')
  const combatRoom = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: guestCookie })
  assert.equal(combatRoom.status, 200, combatRoom.text)
  assert.equal(combatRoom.body.state.players.length, 4)
  assert.ok(combatRoom.body.state.enemies.length >= 3, `expected at least three enemies, received ${combatRoom.body.state.enemies.length}`)
  assert.equal(combatRoom.body.state.mechanics.combat.active, true)
  assert.ok(combatRoom.body.state.mechanics.combat.initiative.length >= 7)

  const stableCombat = structuredClone(combatRoom.body.state.mechanics.combat)
  await restartMvpServer(server)
  const restored = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: guestCookie })
  assert.equal(restored.status, 200, restored.text)
  assert.deepEqual(restored.body.state.mechanics.combat, stableCombat)
  assert.equal(restored.body.state.enemies.length, combatRoom.body.state.enemies.length)
  assert.equal(restored.body.state.players.find((player) => player.id === 'mvp-hero-1').inventory.find((item) => item.id === 'mvp-hero-1-starter-kit2024-1').equipped, true)
  const repeatedRead = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: guestCookie })
  assert.equal(repeatedRead.body.version, restored.body.version, 'GET must not mutate the room projection')
  assert.deepEqual(repeatedRead.body.state.mechanics.combat, restored.body.state.mechanics.combat)

  mvpStage('player combat loop')
  let battleState = restored.body.state
  const combatEvents = []
  let midCombatRestarted = false
  const restoredActorId = String(battleState.mechanics.combat.initiative[battleState.mechanics.combat.active_index]?.actor_id ?? '')
  if (!(battleState.players ?? []).some((heroEntry) => heroEntry.id === restoredActorId)) {
    const ticked = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/system-tick', { method: 'POST', cookie: guestCookie })
    assert.equal(ticked.status, 200, ticked.text)
    battleState = ticked.body.state
  }
  let commandIndex = 0
  let playerTurns = 0
  const cookieFor = (actorId) => heroCookies.get(actorId)
  for (let attempt = 0; attempt < 160 && battleState.mechanics.combat.active; attempt += 1) {
    const combat = battleState.mechanics.combat
    if (combat.reaction_window) {
      const reactionActorId = String(combat.reaction_window.actor_id ?? '')
      const declined = await playerCommand(server.baseUrl, cookieFor(reactionActorId), `player-reaction-${++commandIndex}`, {
        command_type: 'UseCombatAction', actor_id: reactionActorId, action_id: 'decline-reaction',
      })
      assert.equal(declined.status, 200, declined.text)
      combatEvents.push(...(declined.body.mechanics ?? []))
      battleState = declined.body.authoritative_state
      continue
    }
    const actorId = String(combat.initiative[combat.active_index]?.actor_id ?? '')
    const current = await findActor(battleState, actorId)
    assert.ok(current, `active actor ${actorId} must exist`)
    assert.ok((battleState.players ?? []).some((heroEntry) => heroEntry.id === actorId), `NPC scheduler left enemy ${actorId} for the browser client`)
    const actorCookie = cookieFor(actorId)

    if (Number(current.hp) > 0 && current.alive !== false) {
      const conditions = battleState.mechanics.conditions?.[actorId] ?? []
      const prone = conditions.some((entry) => String(entry?.id ?? entry) === 'prone')
      if (prone) {
        const stoodUp = await playerCommand(server.baseUrl, actorCookie, `player-stand-up-${++commandIndex}`, {
          command_type: 'UseCombatAction', actor_id: actorId, action_id: 'stand-up',
        })
        assert.equal(stoodUp.status, 200, stoodUp.text)
        combatEvents.push(...(stoodUp.body.mechanics ?? []))
        battleState = stoodUp.body.authoritative_state
      }
      const raging = conditions.some((entry) => String(entry?.id ?? entry) === 'raging')
      const bonusReady = combat.action_economy?.[actorId]?.bonus_action !== false
      if (!raging && bonusReady) {
        const rage = await playerCommand(server.baseUrl, actorCookie, `player-rage-${++commandIndex}`, {
          command_type: 'UseCombatAction', actor_id: actorId, action_id: 'rage',
        })
        if (rage.status === 200) {
          combatEvents.push(...(rage.body.mechanics ?? []))
          battleState = rage.body.authoritative_state
        } else {
          assert.equal(rage.body?.code, 'INSUFFICIENT_RESOURCE', rage.text)
        }
      }
      let target = await nearestEnemy(battleState, actorId)
      if (target && target.distance > 5) {
        const path = await approachPath(battleState, actorId, target.enemy.id)
        const spent = Number(combat.action_economy?.[actorId]?.movement_spent ?? 0)
        const availableSteps = Math.max(0, Math.floor((Number(current.speed) || 30) / 5) - Math.floor(spent / 5))
        if (path?.length && availableSteps > 0) {
          const to = path[Math.min(path.length, availableSteps) - 1]
          const moved = await playerCommand(server.baseUrl, actorCookie, `player-move-${++commandIndex}`, {
            command_type: 'MoveActor', actor_id: actorId, to,
          })
          if (moved.status === 200) {
            combatEvents.push(...(moved.body.mechanics ?? []))
            battleState = moved.body.authoritative_state
            target = await nearestEnemy(battleState, actorId)
            // У крупной цели центр смещён относительно соседней клетки.
            // После обхода препятствий подходим на 30 см ближе к её краю.
            if (target?.distance === 5 && path.length <= availableSteps) {
              const cells = await footprintCellsFor(target.enemy, await actorPosition(battleState, target.enemy.id))
              const edge = cells.find(cell => Math.abs(cell.x - to.x) + Math.abs(cell.y - to.y) === 1)
              if (cells.length > 1 && edge) {
                const close = await playerCommand(server.baseUrl, actorCookie, 'player-close-' + (++commandIndex), {
                  command_type: 'MoveActor', actor_id: actorId, to,
                  combat_point: {
                    x: to.x * 1.524 + (edge.x - to.x) * 0.3,
                    z: to.y * 1.524 + (edge.y - to.y) * 0.3,
                  },
                })
                assert.equal(close.status, 200, close.text)
                combatEvents.push(...(close.body.mechanics ?? []))
                battleState = close.body.authoritative_state
              }
            }
          } else {
            // Путь по клеткам лишь оценка. Из смещённой позиции сервер
            // проверяет реальный отрезок до цели, препятствия и остаток скорости.
            assert.ok(
              ['INVALID_DESTINATION', 'SPEED_EXCEEDED', 'PATH_BLOCKED', 'WALK_BLOCKED'].includes(moved.body.code),
              `неожиданный отказ на перемещение: ${moved.text}`,
            )
            const afterRefusal = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: actorCookie })
            assert.equal(afterRefusal.status, 200, afterRefusal.text)
            assert.deepEqual(afterRefusal.body.state.mechanics.positions[actorId]?.combat_point,
              battleState.mechanics.positions[actorId]?.combat_point, 'отказ не меняет точку внутри клетки')
            assert.deepEqual(
              await actorPosition(afterRefusal.body.state, actorId),
              await actorPosition(battleState, actorId),
              'отклонённое перемещение не имеет права сдвинуть героя',
            )
          }
        }
      }
      const actionReady = battleState.mechanics.combat.action_economy?.[actorId]?.action !== false
      let attacked = null
      if (battleState.mechanics.combat.active && actionReady) {
        const candidates = (await enemyDistances(battleState, actorId, livingEnemies(battleState))).distances
          .filter((candidate) => candidate.distance === 5)
          .sort((left, right) => left.distance - right.distance)
        for (const candidate of candidates) {
          const attempted = await playerCommand(server.baseUrl, actorCookie, `player-attack-${++commandIndex}`, {
            command_type: 'MakeAttack', actor_id: actorId, target_id: candidate.enemy.id,
            item_id: `${actorId}-starter-kit2024-1`,
          })
          if (attempted.status === 200) {
            attacked = attempted
            break
          }
          assert.ok(['TARGET_OUT_OF_RANGE', 'TRAJECTORY_BLOCKED'].includes(attempted.body?.code), attempted.text)
        }
      }
      if (attacked) {
        combatEvents.push(...(attacked.body.mechanics ?? []))
        battleState = attacked.body.authoritative_state
        playerTurns += 1
        if (!midCombatRestarted && battleState.mechanics.combat.active) {
          const committedVersion = battleState.state_version
          const committedCombat = structuredClone(battleState.mechanics.combat)
          const committedEnemies = structuredClone(battleState.enemies)
          const committedHp = battleState.players.map((entry) => [entry.id, entry.hp])
          await restartMvpServer(server)
          const midCombat = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: actorCookie })
          assert.equal(midCombat.status, 200, midCombat.text)
          assert.equal(midCombat.body.state.state_version, committedVersion)
          assert.deepEqual(midCombat.body.state.mechanics.combat, committedCombat)
          assert.deepEqual(midCombat.body.state.enemies, committedEnemies)
          assert.deepEqual(midCombat.body.state.players.map((entry) => [entry.id, entry.hp]), committedHp)
          battleState = midCombat.body.state
          midCombatRestarted = true
        }
      }
    }

    const actorFate = battleState.mechanics.death?.heroes?.[actorId]
    if (battleState.mechanics.combat.active && actorFate?.status === 'dead') {
      const resurrected = await playerCommand(server.baseUrl, actorCookie, `player-resurrect-${++commandIndex}`, {
        command_type: 'ResolveHeroDeath', actor_id: actorId, resolution: 'resurrect',
      })
      assert.equal(resurrected.status, 200, resurrected.text)
      combatEvents.push(...(resurrected.body.mechanics ?? []))
      battleState = resurrected.body.authoritative_state
      continue
    }
    if (battleState.mechanics.combat.active) {
      const endedTurn = await playerCommand(server.baseUrl, actorCookie, `player-end-turn-${++commandIndex}`, {
        command_type: 'EndTurn', actor_id: actorId,
      })
      if (endedTurn.status === 400 && endedTurn.body?.code === 'HERO_DEAD_UNRESOLVED') {
        const resurrected = await playerCommand(server.baseUrl, actorCookie, `player-resurrect-${++commandIndex}`, {
          command_type: 'ResolveHeroDeath', actor_id: actorId, resolution: 'resurrect',
        })
        assert.equal(resurrected.status, 200, resurrected.text)
        combatEvents.push(...(resurrected.body.mechanics ?? []))
        battleState = resurrected.body.authoritative_state
        continue
      }
      assert.equal(endedTurn.status, 200, endedTurn.text)
      combatEvents.push(...(endedTurn.body.mechanics ?? []))
      battleState = endedTurn.body.authoritative_state
    }
  }
  assert.equal(battleState.mechanics.combat.active, false, 'browser-compatible player commands must finish combat')
  assert.ok(playerTurns >= 3, `expected a tactical fight, received ${playerTurns} attacking turns`)
  assert.equal(midCombatRestarted, true, 'combat must survive a restart after at least one committed attack')
  assert.equal(livingEnemies(battleState).length, 0, 'the party must win the mandatory encounter')
  for (const hero of battleState.players ?? []) {
    if (battleState.mechanics.death?.heroes?.[hero.id]?.status !== 'dead') continue
    const resurrected = await playerCommand(server.baseUrl, cookieFor(hero.id), `player-post-combat-resurrect-${++commandIndex}`, {
      command_type: 'ResolveHeroDeath', actor_id: hero.id, resolution: 'resurrect',
    })
    assert.equal(resurrected.status, 200, resurrected.text)
    assert.ok(resurrected.body.mechanics.some((event) => event.event_type === 'HeroResurrected'))
    combatEvents.push(...(resurrected.body.mechanics ?? []))
    battleState = resurrected.body.authoritative_state
    assert.notEqual(battleState.mechanics.death?.heroes?.[hero.id]?.status, 'dead')
  }
  const uniqueCombatEvents = combatEvents.filter((event, index, all) => all.findIndex((candidate) => candidate.event_id === event.event_id) === index)
  const combatRolls = uniqueCombatEvents.filter((event) => event.event_type === 'DieRolled')
  const hpChanges = uniqueCombatEvents.filter((event) => ['DamageApplied', 'HealingApplied'].includes(event.event_type))
  assert.ok(combatRolls.length > 0)
  assert.ok(hpChanges.length > 0)
  for (const event of combatRolls) {
    assert.ok(event.payload.roll_id, `roll ${event.event_id} has no durable roll_id`)
    assert.ok(event.command_id, `roll ${event.event_id} has no command provenance`)
    assert.ok(event.source_rule_ids.length > 0, `roll ${event.event_id} has no rule provenance`)
  }
  const enemyIds = new Set((battleState.enemies ?? []).map((enemy) => enemy.id))
  for (const event of hpChanges) {
    const targetIsEnemy = (event.target_ids ?? []).some((id) => enemyIds.has(id))
    if (targetIsEnemy) {
      assert.equal(event.payload.hp_before, undefined, `enemy HP leaked from ${event.event_id}`)
      assert.equal(event.payload.hp_after, undefined, `enemy HP leaked from ${event.event_id}`)
    } else {
      assert.ok(Number.isFinite(event.payload.hp_before), `HP event ${event.event_id} has no hp_before`)
      assert.ok(Number.isFinite(event.payload.hp_after), `HP event ${event.event_id} has no hp_after`)
    }
    assert.ok(event.command_id, `HP event ${event.event_id} has no command provenance`)
    assert.ok(event.source_rule_ids.length > 0, `HP event ${event.event_id} has no rule provenance`)
  }

  mvpStage('post-combat transition')
  // Перемещения и завершённые раунды уже продвинули игровые часы. Длинный
  // бой может накопить целую минуту; отдых и переход добавляются к ней.
  const worldSecondsBeforeDowntime = Number(battleState.mechanics.world_time?.elapsed_minutes ?? 0) * 60
    + Number(battleState.mechanics.world_time?.second_remainder ?? 0)
  const continued = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/advance', {
    method: 'POST', cookie: ownerCookie, key: 'player-after-combat',
    body: { idempotency_key: 'player-after-combat', player_action: 'Забрать добычу, восстановиться и продолжить путь' },
  })
  assert.equal(continued.status, 200, continued.text)
  assert.equal(continued.body.admin_commands, 0)
  let transition = continued
  let transitionKey = 'player-after-combat'
  for (let retry = 1; retry <= 3 && transition.body.intent.type !== 'end_scene'; retry += 1) {
    transitionKey = `player-after-combat-transition-${retry}`
    transition = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/advance', {
      method: 'POST', cookie: ownerCookie, key: transitionKey,
      body: { idempotency_key: transitionKey, player_action: 'Перейти дальше после разрешённого боя' },
    })
    assert.equal(transition.status, 200, transition.text)
  }
  assert.equal(transition.body.intent.type, 'end_scene')
  assert.equal(transition.body.state.agentInteraction?.status, 'open')
  const transitionId = transition.body.state.agentInteraction.id
  for (const [heroId, heroCookie] of heroCookies.entries()) {
    const vote = await request(server.baseUrl, `/api/campaigns/PLAYER-MVP/party-decisions/${encodeURIComponent(transitionId)}/votes`, {
      method: 'POST', cookie: heroCookie, key: `player-transition-vote-${heroId}`,
      body: { actor_id: heroId, option_id: 'continue', idempotency_key: `player-transition-vote-${heroId}` },
    })
    assert.equal(vote.status, 200, vote.text)
    if (vote.body.state.agentInteraction?.status === 'resolved') break
  }
  const continuedAfterVote = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/advance', {
    method: 'POST', cookie: ownerCookie, key: transitionKey,
    body: { idempotency_key: transitionKey, player_action: 'Продолжить подтверждённый переход' },
  })
  assert.equal(continuedAfterVote.status, 200, continuedAfterVote.text)
  assert.equal(continuedAfterVote.body.state.agentInteraction, null)
  const continuedState = continuedAfterVote.body.state
  assert.ok(continued.body.reward)
  assert.ok(continued.body.reward.xp > 0)
  assert.ok(continued.body.reward.loot.length >= 1)
  assert.ok(continued.body.state.players.some((entry) => entry.inventory.some((item) => String(item.id).startsWith('loot-'))))
  const completedTravel = continuedState.autonomy.travel_history.at(-1)
  assert.ok(completedTravel?.duration_minutes > 0)
  // После победы привала без заявки нет (решение владельца 2026-10-10):
  // время после боя — только дорога.
  const downtimeMinutes = continued.body.state.autonomy.downtime_history.at(-1)?.duration_minutes ?? 0
  assert.equal(downtimeMinutes, 0, `после победы не должно быть автопривала: ${downtimeMinutes}`)
  const worldSecondsAfterTravel = Number(continuedState.mechanics.world_time.elapsed_minutes) * 60
    + Number(continuedState.mechanics.world_time.second_remainder ?? 0)
  const expectedWorldSeconds = worldSecondsBeforeDowntime + (downtimeMinutes + completedTravel.duration_minutes) * 60
  assert.ok(Math.abs(worldSecondsAfterTravel - expectedWorldSeconds) < .001,
    `игровое время: ${worldSecondsAfterTravel} с вместо ${expectedWorldSeconds} с с учётом завершённого боя`)
  assert.equal(continuedState.adventure.chapter, 2)

  const levelCandidate = continuedState.players.find((entry) => entry.id === 'mvp-hero-1')
  assert.ok(levelCandidate.experience >= 300, `expected enough XP for level 2, received ${levelCandidate.experience}`)
  const leveled = await playerCommand(server.baseUrl, ownerCookie, 'character-level-up-1', {
    command_type: 'LevelUp', actor_id: 'mvp-hero-1', expected_level: 1,
  })
  assert.equal(leveled.status, 200, leveled.text)
  const leveledHero = leveled.body.authoritative_state.players.find((entry) => entry.id === 'mvp-hero-1')
  assert.equal(leveledHero.level, 2)
  assert.equal(leveledHero.proficiency, 2)
  assert.ok(leveled.body.mechanics.some((event) => event.event_type === 'CharacterLeveledUp'))

  mvpStage('peaceful chapter three')
  const peacefulIntents = []
  let peacefulState = leveled.body.authoritative_state
  for (let step = 1; step <= 6 && peacefulState.adventure.chapter < 3; step += 1) {
    const key = `player-peaceful-scene-${step}`
    // После исследования отряд сам выбирает уход: число тактов не завершает квест.
    const playerAction = step >= 3 ? 'Перейти дальше после исследования' : 'Продолжить расследование без нового боя'
    let advanced = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/advance', {
      method: 'POST', cookie: ownerCookie, key, body: { idempotency_key: key, player_action: playerAction },
    })
    assert.equal(advanced.status, 200, advanced.text)
    peacefulIntents.push(advanced.body.intent.type)
    if (advanced.body.state.agentInteraction?.status === 'open') {
      const interactionId = advanced.body.state.agentInteraction.id
      for (const [heroId, heroCookie] of heroCookies.entries()) {
        const vote = await request(server.baseUrl, `/api/campaigns/PLAYER-MVP/party-decisions/${encodeURIComponent(interactionId)}/votes`, {
          method: 'POST', cookie: heroCookie, key: `player-peaceful-vote-${step}-${heroId}`,
          body: { actor_id: heroId, option_id: 'continue', idempotency_key: `player-peaceful-vote-${step}-${heroId}` },
        })
        assert.equal(vote.status, 200, vote.text)
        if (vote.body.state.agentInteraction?.status === 'resolved') break
      }
      advanced = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/autonomy/advance', {
        method: 'POST', cookie: ownerCookie, key, body: { idempotency_key: key, player_action: 'Продолжить подтверждённое расследование' },
      })
      assert.equal(advanced.status, 200, advanced.text)
    }
    peacefulState = advanced.body.state
  }
  assert.equal(peacefulState.adventure.chapter, 3)
  assert.equal(peacefulIntents.includes('request_encounter'), false, 'second encounter must remain avoidable')
  const finalGuestRoom = await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: guestCookie })
  assert.equal(finalGuestRoom.status, 200, finalGuestRoom.text)
  assert.equal(finalGuestRoom.body.state.adventure.chapter, 3)
  assert.equal(finalGuestRoom.body.state.state_version, peacefulState.state_version)

  mvpStage('lifecycle completion')
  const completed = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/lifecycle', {
    method: 'POST', cookie: ownerCookie, key: 'complete-player-mvp',
    body: { action: 'complete', idempotency_key: 'complete-player-mvp' },
  })
  assert.equal(completed.status, 200, completed.text)
  assert.equal(completed.body.lifecycle.status, 'completed')
  assert.match(completed.body.lifecycle.epilogue, /Игроки и автономный режиссёр/u)
  const sessionSummary = completed.body.state.worldMemory.summaries.findLast(
    (entry) => entry.kind === 'session',
  )
  assert.ok(sessionSummary, 'campaign completion must persist a session summary')
  assert.ok(sessionSummary.source_event_ids.some((eventId) => eventId.startsWith('campaign-lifecycle:')))
  const readOnlyCommand = await playerCommand(server.baseUrl, ownerCookie, 'after-completion', {
    command_type: 'EndTurn', actor_id: 'mvp-hero-1',
  })
  assert.equal(readOnlyCommand.status, 400, readOnlyCommand.text)
  assert.equal(readOnlyCommand.body.code, 'CAMPAIGN_READ_ONLY')
  const archived = await request(server.baseUrl, '/api/campaigns/PLAYER-MVP/lifecycle', {
    method: 'POST', cookie: ownerCookie, key: 'archive-player-mvp',
    body: { action: 'archive', idempotency_key: 'archive-player-mvp' },
  })
  assert.equal(archived.status, 200, archived.text)
  assert.equal(archived.body.lifecycle.status, 'archived')
  assert.equal((await request(server.baseUrl, '/api/rooms/PLAYER-MVP', { cookie: guestCookie })).status, 200)
}

test('обычные игроки проходят автономную кампанию, полный бой, награды и три сцены', { timeout: MVP_TIMEOUT_MS }, async (t) => {
  mvpTrace = {
    startedAt: Date.now(),
    stage: 'startup',
    lastRequest: null,
    lastCommand: null,
    lastState: null,
    childExit: null,
    logs: () => '',
  }
  const watchdog = setTimeout(() => {
    const message = mvpDiagnostics()
    if (typeof t.diagnostic === 'function') t.diagnostic(message)
    if (typeof t.fail === 'function') t.fail(message)
  }, Math.max(1_000, MVP_TIMEOUT_MS - 1_000))
  watchdog.unref?.()
  try {
    await runMvpScenario(t)
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${mvpDiagnostics()}`, { cause: error })
  } finally {
    clearTimeout(watchdog)
    mvpTrace = null
  }
})
