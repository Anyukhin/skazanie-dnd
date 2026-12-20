import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'
import * as recovery from '../src/tactical-command-recovery.mjs'
import * as roomStream from '../src/room-stream.mjs'
import * as gameSessionState from '../src/game-session-state.mjs'
import { canIssueUiTacticalCommand } from '../src/tactical-command-guard.mjs'
import { isAutomaticWorldTravel } from '../src/director-decision.mjs'
import { withLootTakenRecord } from '../src/loot-panel-rules.mjs'

/**
 * Аудит PR #131: REC-04, UI-08/REC-03, REC-02 и клиентская половина LIVE-01/02
 * на настоящих колбэках `useGameSession`.
 *
 * Хук транспилируется из `src/useGameSession.ts` тем же способом, что в пробе
 * аудита (docs/reviews/2026-10-04/round-4/23-queued-room-state-probe.mjs), и
 * исполняется с маленьким рендерером: `useState`/`useRef`/`useCallback`/
 * `useEffect` с настоящим сравнением зависимостей, эффекты перезапускаются
 * только при их смене — как в React. Чистые модули (`room-stream`,
 * `tactical-command-recovery`) и транспорт `src/ai-client.ts` с декодером хода
 * — настоящие; подменены только сеть (`fetch`), EventSource и хранилища.
 * DOM и планировщика React нет: перерисовка вызывается там, где её сделал бы
 * React, поэтому это проверка порядка колбэков, а не браузерный сценарий.
 */

const { modules: [{ worldVote, canAnswerWorldVote }] } = await compileClientModules(['src/open-world-party.ts'])
const root = fileURLToPath(new URL('..', import.meta.url))
const compiler = join(root, 'node_modules', 'typescript', 'bin', 'tsc')
const buildDir = mkdtempSync(join(tmpdir(), 'skazanie-game-session-'))
test.after(() => rmSync(buildDir, { recursive: true, force: true }))

function compile(args) {
  const result = spawnSync(process.execPath, [compiler, '--ignoreConfig', ...args], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr || result.stdout)
}

// Транспорт — настоящий: тот же `narrateWithAgent` с декодером хода.
const clientDir = join(buildDir, 'client')
compile(['--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler', '--lib', 'ES2022,DOM',
  '--strict', '--skipLibCheck', '--outDir', clientDir, join(root, 'src', 'ai-client.ts'), join(root, 'src', 'merchant-command-recovery.ts')])
renameSync(join(clientDir, 'ai-client.js'), join(clientDir, 'ai-client.mjs'))
renameSync(join(clientDir, 'merchant-command-recovery.js'), join(clientDir, 'merchant-command-recovery.mjs'))
const client = await import(pathToFileURL(join(clientDir, 'ai-client.mjs')).href)
const merchantRecovery = await import(pathToFileURL(join(clientDir, 'merchant-command-recovery.mjs')).href)

// Хук — без импортов: их подставляет контекст ниже.
const sessionSource = readFileSync(join(root, 'src', 'useGameSession.ts'), 'utf8')
const hookPath = join(buildDir, 'hook.ts')
writeFileSync(hookPath, sessionSource.slice(sessionSource.indexOf('const ACTIVE_CAMPAIGN_KEY ='))
  .replace('export function useGameSession', 'function useGameSession'))
compile(['--noCheck', '--target', 'ES2022', '--module', 'ES2022', '--outDir', buildDir, hookPath])
const hookCode = readFileSync(join(buildDir, 'hook.js'), 'utf8').replace(/export \{\};\s*$/u, '')

const ACTIVE_CAMPAIGN_KEY = 'skazanie-active-campaign-v2'
const settle = async (rounds = 8) => { for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setImmediate(resolve)) }
const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

function memoryStorage() {
  const values = new Map()
  return {
    values,
    getItem: (key) => values.get(String(key)) ?? null,
    setItem: (key, value) => values.set(String(key), String(value)),
    removeItem: (key) => values.delete(String(key)),
  }
}

class FakeEventSource {
  static instances = []

  constructor(url) {
    this.url = url
    this.listeners = new Map()
    this.closed = false
    FakeEventSource.instances.push(this)
  }

  addEventListener(name, listener) { this.listeners.set(name, listener) }
  removeEventListener(name, listener) { if (this.listeners.get(name) === listener) this.listeners.delete(name) }
  close() { this.closed = true }
  emit(name, value) { if (!this.closed) this.listeners.get(name)?.({ data: typeof value === 'string' ? value : JSON.stringify(value) }) }
  open() { this.onopen?.() }
}

class FakeBroadcastChannel {
  static open = new Set()
  constructor(name) {
    this.name = name
    FakeBroadcastChannel.open.add(this)
  }
  postMessage(value) {
    for (const peer of FakeBroadcastChannel.open) {
      if (peer !== this && peer.name === this.name) peer.onmessage?.({ data: structuredClone(value) })
    }
  }
  close() { FakeBroadcastChannel.open.delete(this) }
}

function roomState(campaign, extra = {}) {
  return {
    sessionCode: campaign,
    campaign: `Кампания ${campaign}`,
    partyName: 'Отряд',
    partyMemberIds: ['hero'],
    players: [{ id: 'hero', character: 'Герой', hp: 10, maxHp: 10, inventory: [], abilities: {}, currency: {} }],
    activePlayerId: 'hero',
    messages: [],
    pendingCheck: null,
    pendingAction: null,
    agentInteraction: null,
    isNarrating: false,
    state_version: 1,
    scene: null,
    enemies: [],
    merchants: [],
    ...extra,
  }
}

const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
  && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))

/**
 * Монтирует хук в изолированном «браузере». `routes` — пары [регулярное
 * выражение по URL, обработчик]; всё прочее получает 404, как незнакомый путь.
 */
function mountSession({ campaign = 'A', accountId = 'account-a', initialCampaignIds, invite = false, onAccessRevoked, routes = [] } = {}) {
  const localStorage = memoryStorage()
  const sessionStorage = memoryStorage()
  const timers = []
  const window = {
    location: { search: `?room=${campaign}`, href: `http://localhost/?room=${campaign}`, hash: invite ? '#invite=test-token' : '' },
    history: {
      replaceState: (_state, _title, url) => {
        window.location.href = String(url)
        window.location.search = new URL(String(url)).search
      },
    },
    localStorage,
    sessionStorage,
    BroadcastChannel: FakeBroadcastChannel,
    EventSource: FakeEventSource,
    setTimeout: (callback, delay) => { timers.push({ callback, delay }); return timers.length },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  }
  // defineProperty, а не присваивание: в новых Node `localStorage` на
  // globalThis — встроенный аксессор, и простое присваивание ему не годится.
  for (const [name, value] of Object.entries({ window, localStorage, sessionStorage, BroadcastChannel: FakeBroadcastChannel, EventSource: FakeEventSource })) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  FakeEventSource.instances.length = 0

  const requests = []
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    const body = init.body ? JSON.parse(String(init.body)) : null
    requests.push({ url, method: init.method ?? 'GET', body })
    for (const [pattern, handler] of routes) if (pattern.test(url)) return handler({ url, body })
    return json(404, { error: 'Не найдено' })
  }

  const slots = []
  let cursor = 0
  let effects = []
  const react = {
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { value: typeof initial === 'function' ? initial() : initial }
      const slot = slots[index]
      return [slot.value, (value) => { slot.value = typeof value === 'function' ? value(slot.value) : value }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { current: initial }
      return slots[index]
    },
    useCallback(callback, deps) {
      const index = cursor++
      if (slots[index] && sameDeps(slots[index].deps, deps)) return slots[index].callback
      slots[index] = { callback, deps }
      return callback
    },
    useEffect(effect, deps) {
      const index = cursor++
      const previous = slots[index]
      if (previous && sameDeps(previous.deps, deps)) return
      effects.push({ index, effect, cleanup: previous?.cleanup })
      slots[index] = { deps, cleanup: previous?.cleanup }
    },
  }
  const context = {
    ...react,
    emptyState: initialCampaignIds
      ? roomState('', { campaign: 'Кампания не выбрана', activePlayerId: '', players: [] })
      : roomState(campaign, { campaign: 'Кампания не выбрана' }),
    ApiRequestError: client.ApiRequestError,
    autoRollEnabled: client.autoRollEnabled,
    fetchWithTimeout: client.fetchWithTimeout,
    generateItemImage: async () => ({ url: '', model: 'test' }),
    isStateVersionConflictError: client.isStateVersionConflictError,
    MEMORY_TRANSPORT_VERSION: client.MEMORY_TRANSPORT_VERSION,
    memoryTransportRequestInit: client.memoryTransportRequestInit,
    narrateWithAgent: client.narrateWithAgent,
    newIdempotencyKey: client.newIdempotencyKey,
    publishNarrationPreview: client.publishNarrationPreview,
    rollDice: client.rollDice,
    rollSharedDie: client.rollSharedDie,
    playerMessage: (author, text) => ({ id: `player-${Math.random()}`, speaker: 'player', author, text, timestamp: '' }),
    withLootTakenRecord,
    forgetSceneMaps: () => {},
    latestSceneMapHash: () => '',
    resolveSceneMap: (scene) => scene,
    canIssueUiTacticalCommand, worldVote, canAnswerWorldVote,
    isAutomaticWorldTravel,
    ...recovery,
    ...merchantRecovery,
    ...roomStream,
    ...gameSessionState,
  }
  const useGameSession = new Function(...Object.keys(context), `${hookCode}\nreturn useGameSession`)(...Object.values(context))
  const props = { accountId, initialCampaignIds, ...(onAccessRevoked ? { onAccessRevoked } : {}) }
  // Перерисовка: React сделал бы её сам после setState. Сначала очистки
  // сменившихся эффектов, потом сами эффекты — тем же порядком, что в React.
  // Эффект мог сам поменять состояние (например, применить отложенный
  // снимок), поэтому рисуем ещё раз, пока эффекты не перестанут срабатывать.
  const render = () => {
    for (let pass = 0; pass < 10; pass += 1) {
      cursor = 0
      effects = []
      const session = useGameSession(props)
      if (!effects.length) return session
      for (const item of effects) item.cleanup?.()
      for (const item of effects) {
        const cleanup = item.effect()
        slots[item.index].cleanup = typeof cleanup === 'function' ? cleanup : undefined
      }
    }
    throw new Error('Эффекты не успокоились за десять перерисовок')
  }
  const unmount = () => { for (const slot of slots) slot?.cleanup?.() }
  return { render, unmount, requests, timers, localStorage, sessionStorage, window }
}

const streamFor = (campaign) => FakeEventSource.instances.filter((source) => source.url.includes(`/campaigns/${campaign}/stream`)).at(-1)
const roomReads = (harness, campaign) => harness.requests.filter(({ url }) => url === `/api/rooms/${campaign}`).length

test('две вкладки разных аккаунтов получают личное только из своих ответов сервера', async (t) => {
  const first = mountSession({ accountId: 'owner' })
  t.after(() => first.unmount())
  first.render()
  const ownerStream = streamFor('A')
  const second = mountSession({ accountId: 'guest' })
  t.after(() => second.unmount())
  second.render()
  const guestStream = streamFor('A')
  const outsider = new FakeBroadcastChannel('skazanie-room:A')
  t.after(() => outsider.close())
  const overheard = []
  outsider.onmessage = ({ data }) => overheard.push(data)
  await settle()
  const before = [first.requests.length, second.requests.length]
  const personal = (secret) => roomState('A', { messages: [{ id: 'm', text: secret }] })
  ownerStream.emit('room', { version: 3, state: personal('секрет первого') })
  guestStream.emit('room', { version: 3, state: personal('секрет второго') })
  assert.equal(first.render().state.messages[0]?.text, 'секрет первого')
  assert.equal(second.render().state.messages[0]?.text, 'секрет второго')
  assert.doesNotMatch(JSON.stringify(overheard), /секрет|partyMemberIds/u)
  // Соседняя вкладка может открыть канал, даже не имея членства в кампании.
  outsider.postMessage(personal('поддельный снимок'))
  await settle()
  assert.equal(first.render().state.messages[0]?.text, 'секрет первого')
  assert.equal(second.render().state.messages[0]?.text, 'секрет второго')
  assert.deepEqual([first.requests.length, second.requests.length], before, 'получение SSE не дублирует запрос комнаты или ход')
})

test('разрешённый путь ожидает перехода сервера без второго запроса рассказчику', async () => {
  const harness = mountSession()
  harness.render()
  streamFor('A').emit('room', { version: 2, state: roomState('A', { agentInteraction: {
    id: 'travel', type: 'vote', status: 'resolved', resolvedOptionId: 'leave', destinationLocationId: 'astohan-ash-watch',
    options: [{ id: 'leave', label: 'Идём на заставу' }],
  } }) })
  await harness.render().continueAgentInteraction('hero')
  assert.equal(harness.requests.some(request => request.url === '/api/narrate'), false)
  harness.unmount()
})

test('до вступления по приглашению не открываются ни комната, ни живой поток', async () => {
  const harness = mountSession({
    campaign: 'INVITED',
    invite: true,
    initialCampaignIds: new Set(),
    routes: [[/\/api\/rooms\/INVITED$/u, () => json(200, { version: 1, state: roomState('INVITED') })]],
  })
  harness.localStorage.setItem(ACTIVE_CAMPAIGN_KEY, 'INVITED')
  const waiting = harness.render()
  assert.equal(waiting.state.sessionCode, '')
  assert.deepEqual(harness.requests, [])
  assert.equal(FakeEventSource.instances.length, 0)

  await waiting.switchCampaign('INVITED')
  assert.equal(harness.render().state.sessionCode, 'INVITED')
  assert.equal(harness.requests[0].url, '/api/rooms/INVITED')
  assert.ok(streamFor('INVITED'))
  harness.unmount()
})

test('прямая ссылка на старую кампанию оставляет проверку доступа серверу', () => {
  const harness = mountSession({ campaign: 'LEGACY', initialCampaignIds: new Set() })
  assert.equal(harness.render().state.sessionCode, 'LEGACY')
  assert.equal(harness.requests[0].url, '/api/rooms/LEGACY')
  assert.ok(streamFor('LEGACY'))
  harness.unmount()
})

test('по прямой ссылке опрос и вход участника делят только начальное чтение комнаты', async () => {
  const held = deferred()
  let version = 0
  const harness = mountSession({
    initialCampaignIds: new Set(['A']),
    routes: [[/\/api\/rooms\/A$/u, async () => {
      await held.promise
      return json(200, { version, state: roomState('A', { state_version: version }) })
    }]],
  })
  const session = harness.render()
  const entry = session.switchCampaign('A')
  held.resolve()
  await entry
  assert.equal(roomReads(harness, 'A'), 1)
  assert.equal(harness.render().state.campaign, 'Кампания A', 'первая версия может быть нулевой')
  version = 2
  await session.switchCampaign('A')
  assert.equal(roomReads(harness, 'A'), 2, 'следующее открытие снова проверяет сервер')
  assert.equal(harness.render().state.state_version, 2)
  harness.unmount()
})

test('ошибка входа по ссылке доходит до формы и не кэшируется', async () => {
  let allowed = false
  const harness = mountSession({
    initialCampaignIds: new Set(['A']),
    routes: [[/\/api\/rooms\/A$/u, () => allowed
      ? json(200, { version: 1, state: roomState('A') })
      : json(403, { error: 'Доступ закрыт' })]],
  })
  const session = harness.render()
  await assert.rejects(session.switchCampaign('A'), /Доступ закрыт/u)
  assert.equal(roomReads(harness, 'A'), 1)
  assert.equal(harness.render().state.players.length, 0)
  allowed = true
  await session.switchCampaign('A')
  assert.equal(roomReads(harness, 'A'), 2)
  assert.equal(harness.render().state.players.length, 1)
  harness.unmount()
})

test('поздний ответ на вход не возвращает предыдущую комнату и не откатывает SSE или команду', async () => {
  for (const change of ['stream', 'command', 'campaign']) {
    const held = deferred()
    const harness = mountSession({
      initialCampaignIds: new Set(['A']),
      routes: [[/\/api\/rooms\/A$/u, async () => {
        await held.promise
        return json(200, { version: 1, state: roomState('A') })
      }]],
    })
    const session = harness.render()
    const entry = session.switchCampaign('A')
    const next = { version: 2, state: roomState(change === 'campaign' ? 'B' : 'A', { state_version: 2 }) }
    if (change === 'campaign') await session.switchCampaign('B', next)
    if (change === 'stream') streamFor('A').emit('room', next)
    if (change === 'command') session.applyImageResponse('A', next)
    held.resolve()
    await entry
    assert.equal(harness.render().state.sessionCode, next.state.sessionCode, change)
    assert.equal(harness.render().state.state_version, 2, change)
    assert.equal(roomReads(harness, 'A'), 1, change)
    harness.unmount()
  }
})

test('отзыв доступа прерывает вход и проверяет комнату отдельным запросом', async () => {
  const held = deferred()
  let revoked = false
  const harness = mountSession({
    initialCampaignIds: new Set(['A']),
    routes: [[/\/api\/rooms\/A$/u, async () => {
      if (revoked) return json(403, { error: 'Доступ закрыт' })
      await held.promise
      return json(200, { version: 1, state: roomState('A') })
    }]],
  })
  const entry = harness.render().switchCampaign('A')
  revoked = true
  streamFor('A').emit('access', { status: 'revoked', reason: 'session_ended' })
  await settle()
  held.resolve()
  await entry
  assert.equal(harness.render().connectionState, 'revoked')
  assert.equal(harness.render().state.players.length, 0)
  assert.equal(roomReads(harness, 'A'), 2)
  harness.unmount()
})

test('после выхода новый аккаунт открывает ту же комнату со своей проекцией', async () => {
  const held = deferred()
  const first = mountSession({
    initialCampaignIds: new Set(['A']),
    routes: [[/\/api\/rooms\/A$/u, async () => {
      await held.promise
      return json(200, { version: 5, state: roomState('A', { campaign: 'Прежняя партия' }) })
    }]],
  })
  const entry = first.render().switchCampaign('A')
  first.unmount()
  const second = mountSession({
    accountId: 'account-b',
    initialCampaignIds: new Set(['A']),
    routes: [[/\/api\/rooms\/A$/u, () => json(200, { version: 1, state: roomState('A') })]],
  })
  await second.render().switchCampaign('A')
  second.localStorage.setItem(ACTIVE_CAMPAIGN_KEY, 'B')
  held.resolve()
  await entry
  assert.equal(roomReads(first, 'A'), 1)
  assert.equal(roomReads(second, 'A'), 1)
  assert.equal(second.render().state.campaign, 'Кампания A')
  assert.equal(first.localStorage.getItem(ACTIVE_CAMPAIGN_KEY), null)
  assert.equal(second.localStorage.getItem(ACTIVE_CAMPAIGN_KEY), 'B', 'старый вход не перезаписывает новый выбор')
  second.unmount()
})

test('частичная передача стопки не откатывает более позднюю картинку исходной вещи', async () => {
  const held = deferred()
  const harness = mountSession({ routes: [[/\/commands$/u, () => held.promise]] })
  const snapshot = (version, quantity, image) => {
    const state = roomState('A', { state_version: version })
    state.players[0].inventory = [{ id: 'book', quantity, image }]
    return state
  }
  const session = harness.render()
  streamFor('A').emit('room', { version: 1, state: snapshot(1, 2, 'old') })
  const pending = session.transferItem('hero', 'book', 'ally', 1)
  await settle()
  assert.equal(harness.render().tacticalBusy, true)
  session.applyImageResponse('A', { version: 3, state: snapshot(3, 1, 'new') })
  held.resolve(json(200, { room_version: 2, authoritative_state: snapshot(2, 1, 'old') }))
  assert.deepEqual(await pending, { ok: true })
  const after = harness.render().state
  assert.equal(after.state_version, 3)
  assert.deepEqual(after.players[0].inventory[0], { id: 'book', quantity: 1, image: 'new' })
  harness.unmount()
})

test('поздняя загрузка портрета не откатывает версию комнаты и не меняет кампанию', async () => {
  const harness = mountSession()
  const session = harness.render()
  session.applyImageResponse('A', { version: 5, state: roomState('A', { state_version: 5 }) })
  assert.equal(harness.render().state.state_version, 5)
  streamFor('A').emit('room', { version: 7, state: roomState('A', { state_version: 7 }) })
  session.applyImageResponse('A', { version: 6, state: roomState('A', { state_version: 6 }) })
  assert.equal(harness.render().state.state_version, 7)
  await session.switchCampaign('B', { version: 1, state: roomState('B') })
  session.applyImageResponse('A', { version: 8, state: roomState('A', { state_version: 8 }) })
  assert.equal(harness.render().state.sessionCode, 'B')
  assert.equal(harness.localStorage.getItem(ACTIVE_CAMPAIGN_KEY), 'B')
  harness.unmount()
})

test('REC-04: после смены кампании отложенный снимок прежней не возвращает её на экран, а снимок новой применяется', async () => {
  const narrate = []
  const harness = mountSession({
    routes: [
      [/\/api\/narrate$/u, () => narrate.shift()()],
      [/\/api\/rooms\/B$/u, () => json(200, { version: 1, state: roomState('B') })],
    ],
  })
  let session = harness.render()
  const streamA = streamFor('A')
  streamA.emit('room', { version: 5, state: roomState('A', { state_version: 5 }) })
  session = harness.render()
  assert.equal(session.state.campaign, 'Кампания A')

  // Свободное действие в A ждёт ответа; снимок A версии 7 уходит в очередь.
  const heldA = deferred()
  narrate.push(() => heldA.promise)
  const pendingA = session.submitAction('Проверяю силу', 'hero')
  await settle()
  session = harness.render()
  assert.equal(session.state.isNarrating, true)
  streamA.emit('room', { version: 7, state: roomState('A', { campaign: 'Кампания A, версия 7', state_version: 7 }) })

  // Игрок выбирает B. Хвост потока A долетает раньше, чем React снимет подписку.
  await session.switchCampaign('B')
  streamA.emit('room', { version: 8, state: roomState('A', { campaign: 'Кампания A, версия 8', state_version: 8 }) })
  session = harness.render()
  assert.equal(session.state.sessionCode, 'B')
  assert.equal(session.state.campaign, 'Кампания B', 'очередь A не перекрыла загруженную B')
  assert.equal(harness.localStorage.getItem(ACTIVE_CAMPAIGN_KEY), 'B', 'кэш активной кампании совпадает с экраном')
  assert.equal(new URL(harness.window.location.href).searchParams.get('room'), 'B')
  assert.equal(streamA.closed, true, 'подписка A снята')

  // Поздний ответ действия A отменяется и экрана не трогает.
  heldA.resolve(json(200, { narration: 'Поздний ответ A', effects: {} }))
  assert.deepEqual(await pendingA, { ok: false, error: 'Действие было отменено.' })
  session = harness.render()
  assert.equal(session.state.campaign, 'Кампания B')

  // Снимок самой B, отложенный на время её действия, применяется: хвост A не
  // сдвинул счётчик версий B своим номером 8.
  const heldB = deferred()
  narrate.push(() => heldB.promise)
  const pendingB = session.submitAction('Осматриваюсь', 'hero')
  await settle()
  session = harness.render()
  streamFor('B').emit('room', { version: 2, state: roomState('B', { campaign: 'Кампания B, версия 2', state_version: 2 }) })
  session = harness.render()
  assert.equal(session.state.campaign, 'Кампания B', 'пока ждём ответа, снимок B отложен')
  heldB.resolve(json(200, { narration: 'Тихо.', effects: {}, room_version: 1 }))
  assert.deepEqual(await pendingB, { ok: true })
  session = harness.render()
  assert.equal(session.state.campaign, 'Кампания B, версия 2')
  harness.unmount()
})

test('UI-08/REC-03: неполный ответ 200 не блокирует хук, а повтор той же заявки идёт с прежним ключом', async () => {
  const bodies = []
  const replies = [
    () => json(200, {}),
    () => json(200, { narration: 'Сила не подвела.', effects: {}, idempotent_replay: true }),
  ]
  const harness = mountSession({ routes: [[/\/api\/narrate$/u, ({ body }) => { bodies.push(body); return replies.shift()() }]] })
  let session = harness.render()
  streamFor('A').emit('room', { version: 3, state: roomState('A') })
  session = harness.render()

  const first = await session.submitAction('Проверяю силу', 'hero')
  assert.equal(first.ok, false)
  assert.equal(first.uncertain, true, 'неполный ответ — неизвестный исход')
  session = harness.render()
  assert.equal(session.state.isNarrating, false, 'ход не остался «в работе»')

  const second = await session.submitAction('Проверяю силу', 'hero')
  assert.deepEqual(second, { ok: true }, 'тот же экземпляр хука принимает следующее действие')
  assert.equal(bodies[1].idempotency_key, bodies[0].idempotency_key, 'повтор — с прежним ключом (REC-01)')
  session = harness.render()
  assert.equal(session.state.messages.at(-1).text, 'Сила не подвела.')
  harness.unmount()
})

test('UI-08/REC-03: исключение при показе принятого ответа снимает блокировку хода', async () => {
  const replies = [
    // Декодер проверяет только то, что клиент читает без условий; битый герой
    // внутри состояния роняет слияние уже после ответа.
    () => json(200, { narration: 'Ок.', effects: {}, authoritative_state: { players: [null] } }),
    () => json(200, { narration: 'Дверь открыта.', effects: {} }),
  ]
  const harness = mountSession({ routes: [[/\/api\/narrate$/u, () => replies.shift()()]] })
  let session = harness.render()
  streamFor('A').emit('room', { version: 3, state: roomState('A') })
  session = harness.render()

  const first = await session.submitAction('Осматриваюсь', 'hero')
  assert.equal(first.ok, false)
  session = harness.render()
  assert.equal(session.state.isNarrating, false)
  assert.match(session.state.messages.at(-1).text, /не удалось завершить на экране/u)

  const second = await session.submitAction('Открываю дверь', 'hero')
  assert.deepEqual(second, { ok: true })
  harness.unmount()
})

test('Риск для мирных жителей в бою блокирует ход и допускает только один ответ на открытую карточку', async () => {
  const vote = {id:'street',type:'vote',status:'open',options:[{id:'accept'},{id:'decline'}],votes:{ally:'accept'},
    eligibleActorIds:['hero','ally'],scenarioHostility:{schemaVersion:1,npcId:'world-assault'}}
  const response = deferred()
  const votes = []
  const harness = mountSession({routes:[
    [/\/party-decisions\/street\/votes$/u, ({body})=>{votes.push(body);return response.promise}],
  ]})
  harness.render()
  const room = agentInteraction => roomState('A',{agentInteraction,mechanics:{combat:{active:true,initiative:[{actor_id:'hero'}]}}})
  streamFor('A').emit('room',{version:5,state:room(vote)})
  const session=harness.render()
  const blocked = await session.attackEnemy('hero','target')
  assert.equal(blocked.ok,false)
  assert.match(blocked.error,/решения отряда/)
  const answer = () => session.voteAgentInteraction('hero','accept','street')
  const first = answer()
  await answer()
  assert.equal(votes.length,1)
  response.resolve(json(200,{version:6,state:room({...vote,votes:{...vote.votes,hero:'accept'}})}))
  await first
  await answer()
  streamFor('A').emit('room',{version:7,state:room({...vote,id:'other'})})
  await answer()
  assert.equal(votes.length,1)
  harness.unmount()
})

test('REC-02: повтор голоса и общего броска после неизвестного исхода идёт с прежним ключом', async () => {
  const vote = { id: 'decision-1', type: 'vote', status: 'open', options: [{ id: 'north', label: 'Север' }, { id: 'south', label: 'Юг' }] }
  const roll = { id: 'decision-2', type: 'roll', status: 'open', options: [{ id: 'fate', label: 'Судьба' }] }
  const voteBodies = []
  const rollBodies = []
  const voteReplies = [
    () => { throw new TypeError('fetch failed') },
    () => json(200, { version: 6, state: roomState('A', { agentInteraction: vote }) }),
    () => json(200, { version: 7, state: roomState('A', { agentInteraction: vote }) }),
  ]
  const rollReplies = [
    () => json(503, { error: 'Прокси не дождался ответа' }),
    () => json(200, { version: 8, state: roomState('A', { agentInteraction: roll }), roll: { id: 'roll-1', total: 14 } }),
    () => json(409, { error: 'Решение уже принято', code: 'PARTY_DECISION_CLOSED' }),
  ]
  const harness = mountSession({
    routes: [
      [/\/party-decisions\/decision-1\/votes$/u, ({ body }) => { voteBodies.push(body); return voteReplies.shift()() }],
      [/\/party-decisions\/decision-2\/roll$/u, ({ body }) => { rollBodies.push(body); return rollReplies.shift()() }],
    ],
  })
  let session = harness.render()
  streamFor('A').emit('room', { version: 5, state: roomState('A', { agentInteraction: vote }) })
  session = harness.render()
  const partyKey = recovery.pendingPartyDecisionStorageKey('account-a', 'A')

  await session.voteAgentInteraction('hero', 'north')
  session = harness.render()
  assert.match(session.directorError, /Повторите то же действие/u)
  assert.ok(harness.sessionStorage.getItem(partyKey), 'запись голоса пережила обрыв')

  await session.voteAgentInteraction('hero', 'north')
  session = harness.render()
  assert.equal(voteBodies[1].idempotency_key, voteBodies[0].idempotency_key, 'тот же голос — тот же ключ')
  assert.deepEqual(voteBodies[1], voteBodies[0])
  assert.equal(session.directorError, null)
  assert.equal(harness.sessionStorage.getItem(partyKey), null, 'принятый ответ снимает запись')

  await session.voteAgentInteraction('hero', 'south')
  assert.notEqual(voteBodies[2].idempotency_key, voteBodies[0].idempotency_key, 'другой вариант — новый ключ')
  assert.equal(voteBodies[2].option_id, 'south')

  streamFor('A').emit('room', { version: 9, state: roomState('A', { agentInteraction: roll }) })
  session = harness.render()
  await assert.rejects(session.rollAgentInteraction('hero'), (error) => error.status === 503)
  assert.ok(harness.sessionStorage.getItem(partyKey), 'запись броска пережила 503')
  const rolled = await session.rollAgentInteraction('hero')
  assert.equal(rolled.total, 14, 'повтор вернул уже выпавшую кость')
  assert.equal(rollBodies[1].idempotency_key, rollBodies[0].idempotency_key)

  await assert.rejects(session.rollAgentInteraction('hero'), (error) => error.status === 409)
  assert.notEqual(rollBodies[2].idempotency_key, rollBodies[0].idempotency_key, 'после известного исхода — новый ключ')
  assert.equal(harness.sessionStorage.getItem(partyKey), null, 'авторитетный отказ снимает запись')
  harness.unmount()
})

test('после отзыва доступа позднее подтверждение покупки не возвращает витрину и прежнюю проекцию', async () => {
  const sent = deferred()
  const reply = deferred()
  const view = { merchant: { id: 'shop' }, actor_id: 'hero', expected_state_version: 1 }
  const harness = mountSession({ routes: [
    [/\/api\/rooms\/A$/u, () => json(403, { error: 'Доступ закрыт' })],
    [/\/merchants\/shop\?/u, () => json(200, { merchant_view: view })],
    [/\/merchants\/shop\/commands$/u, () => { sent.resolve(); return reply.promise }],
  ] })
  await harness.render().loadMerchant('shop', 'hero')
  streamFor('A').emit('room', { version: 2, state: roomState('A', { messages: [{ id: 'm', text: 'Прежняя запись' }] }) })
  assert.equal(harness.render().state.messages[0].text, 'Прежняя запись')
  const buying = harness.render().buyFromMerchant('shop', 'hero', 'torch', 1)
  await sent.promise
  streamFor('A').emit('room', { version: 5, state: roomState('A', { campaign: 'Отложенный снимок' }) })
  streamFor('A').emit('access', { status: 'revoked', reason: 'access_lost' })
  await settle()
  const closed = harness.render().state
  assert.equal(closed.campaign, 'Доступ к кампании закрыт')
  assert.deepEqual(closed.messages, [])
  reply.resolve(json(200, {
    merchant_view: view, narration: 'Сообщение прежнего героя',
    authoritative_state: roomState('A', { campaign: 'Прежняя проекция' }),
  }))
  await buying
  const session = harness.render()
  assert.equal(session.connectionState, 'revoked')
  assert.equal(session.state, closed, 'ответ прежней покупки не подменяет закрытую комнату')
  assert.equal(session.merchantView, null)
  assert.equal(session.merchantNarration, null)
  assert.equal(session.merchantBusy, false)
  harness.unmount()
})

for (const operation of ['загрузка цен', 'покупка']) {
  test(`другой аккаунт в той же кампании не получает поздний ответ после выхода — ${operation}`, async () => {
    const sent = deferred()
    const old = deferred()
    const view = (actor) => ({ merchant: { id: 'shop' }, actor_id: actor, expected_state_version: 1 })
    const first = mountSession({ routes: [
      [/\/merchants\/shop/u, ({ body }) => {
        if (operation === 'покупка' && !body) return json(200, { merchant_view: view('hero') })
        sent.resolve()
        return old.promise
      }],
    ] })
    if (operation === 'покупка') await first.render().loadMerchant('shop', 'hero')
    const waiting = operation === 'покупка'
      ? first.render().buyFromMerchant('shop', 'hero', 'torch', 1)
      : first.render().loadMerchant('shop', 'hero')
    await sent.promise
    first.unmount()
    const next = mountSession({ accountId: 'other', routes: [
      [/\/merchants\/shop\?/u, () => json(200, { merchant_view: view('ally') })],
    ] })
    await next.render().loadMerchant('shop', 'ally')
    old.resolve(json(200, {
      merchant_view: view('hero'), narration: 'Сообщение прежнего героя', authoritative_state: roomState('A'),
    }))
    await waiting
    assert.equal(next.render().merchantView.actor_id, 'ally')
    assert.equal(next.render().merchantNarration, null)
    assert.equal(next.localStorage.getItem(ACTIVE_CAMPAIGN_KEY), null, 'старый ответ не записал состояние в новом браузерном сеансе')
    next.unmount()
  })
}

test('LIVE-01/02: кадр отзыва закрывает поток, аккаунт сверяется один раз, без переподключения вслепую', async () => {
  const reasons = []
  const harness = mountSession({
    onAccessRevoked: async (reason) => { reasons.push(reason); return null },
    routes: [[/\/api\/rooms\/A$/u, () => json(401, { error: 'Нужно войти' })]],
  })
  let session = harness.render()
  const stream = streamFor('A')
  stream.open()
  session = harness.render()
  assert.equal(session.connectionState, 'connected')

  const delayedRoom = stream.listeners.get('room')
  stream.emit('access', { status: 'revoked', reason: 'session_ended' })
  assert.equal(stream.closed, true, 'поток закрыт сразу, браузер не переподключится сам')
  await settle()
  session = harness.render()
  assert.deepEqual(reasons, ['session_ended'], 'аккаунт сверяется ровно один раз')
  assert.equal(session.connectionState, 'revoked')
  assert.equal(FakeEventSource.instances.length, 1, 'нового подключения нет')
  assert.equal(harness.timers.length, 0, 'переподключение не запланировано')
  const outsider = new FakeBroadcastChannel('skazanie-room:A')
  outsider.postMessage(roomState('A', { messages: [{ id: 'm', text: 'после отзыва' }] }))
  outsider.close()
  assert.ok(!harness.render().state.messages.some(({ text }) => text === 'после отзыва'))
  delayedRoom?.({ data: JSON.stringify({ version: 5, state: roomState('A', { messages: [{ id: 'm', text: 'поздний кадр' }] }) }) })
  stream.open()
  assert.ok(!harness.render().state.messages.some(({ text }) => text === 'поздний кадр'))
  assert.equal(harness.render().connectionState, 'revoked')
  stream.onerror?.()
  assert.equal(harness.timers.length, 0, 'поздняя ошибка закрытого потока не будит переподключение')
  harness.unmount()
})

test('после отзыва старый опрос комнаты не открывает личные сведения даже при повторном входе', async () => {
  for (const restored of [false, true]) {
    const waiting = deferred()
    let reads = 0
    const harness = mountSession({
      routes: [[/\/api\/rooms\/A$/u, () => {
        if (++reads === 1) return waiting.promise
        return restored ? json(200, { version: 3, state: roomState('A') }) : json(403, { error: 'Доступ закрыт' })
      }]],
    })
    harness.render()
    const stream = streamFor('A')
    stream.open()
    stream.emit('room', { version: 1, state: roomState('A') })
    stream.emit('access', { status: 'revoked', reason: 'membership_removed' })
    await settle()
    if (restored) {
      streamFor('A').open()
      streamFor('A').emit('room', { version: 3, state: roomState('A', { campaign: 'Обновлённый доступ' }) })
    }
    waiting.resolve(json(200, { version: 5, state: roomState('A', { campaign: 'Закрытые сведения' }) }))
    await settle()
    const session = harness.render()
    assert.notEqual(session.state.campaign, 'Закрытые сведения')
    if (restored) assert.equal(session.state.campaign, 'Обновлённый доступ')
    else assert.equal(session.connectionState, 'revoked')
    assert.equal(reads, 2)
    harness.unmount()
  }
})

test('перечитывание после конфликта не возвращает данные прежнего допуска', async () => {
  const held = deferred()
  let reads = 0
  const harness = mountSession({
    routes: [
      [/\/api\/rooms\/A$/u, () => {
        reads += 1
        if (reads === 2) return held.promise
        return json(200, { version: 1, state: roomState('A') })
      }],
      [/\/api\/narrate$/u, () => json(409, { code: 'STATE_VERSION_CONFLICT', error: 'Состояние изменилось' })],
    ],
  })
  harness.render()
  await settle()
  const pending = harness.render().submitAction('Осматриваюсь', 'hero')
  await settle()
  assert.equal(reads, 2)
  streamFor('A').emit('access', { status: 'revoked', reason: 'access_unverified' })
  await settle()
  streamFor('A').emit('room', { version: 4, state: roomState('A', { campaign: 'Обновлённый доступ' }) })
  held.resolve(json(200, { version: 5, state: roomState('A', { campaign: 'Прежний доступ' }) }))
  await pending
  await settle()
  assert.equal(harness.render().state.campaign, 'Обновлённый доступ')
  assert.equal(reads, 3)
  harness.unmount()
})

test('отзыв во время хода отбрасывает отложенный кадр и поздний ответ до восстановления доступа', async () => {
  const held = deferred()
  const harness = mountSession({
    routes: [
      [/\/api\/rooms\/A$/u, () => json(403, { error: 'Доступ закрыт' })],
      [/\/api\/narrate$/u, () => held.promise],
    ],
  })
  harness.render()
  const stream = streamFor('A')
  stream.emit('room', { version: 1, state: roomState('A') })
  const pending = harness.render().submitAction('Осматриваюсь', 'hero')
  await settle()
  stream.emit('room', { version: 5, state: roomState('A', { campaign: 'Закрытый кадр' }) })
  stream.emit('access', { status: 'revoked', reason: 'membership_removed' })
  await settle()
  held.resolve(json(200, { narration: 'Закрытый ответ', effects: {}, room_version: 2 }))
  await pending
  await settle()
  harness.render()
  const session = harness.render()
  assert.equal(session.connectionState, 'revoked')
  assert.notEqual(session.state.campaign, 'Закрытый кадр')
  assert.ok(!session.state.messages.some(({ text }) => text === 'Закрытый ответ'))
  assert.equal(harness.requests.filter(({ method }) => method === 'POST').length, 1)
  harness.unmount()
})

test('при новом вступлении в ту же комнату снова открывается ровно один поток', async () => {
  let allowed = false
  const harness = mountSession({ routes: [[/\/api\/rooms\/A$/u, () => allowed
    ? json(200, { version: 3, state: roomState('A') })
    : json(403, { error: 'Доступ закрыт' })]] })
  harness.render()
  streamFor('A').emit('access', { status: 'revoked', reason: 'membership_removed' })
  await settle()
  assert.equal(harness.render().connectionState, 'revoked')
  allowed = true
  await harness.render().switchCampaign('A')
  harness.render()
  assert.equal(FakeEventSource.instances.filter((stream) => !stream.closed).length, 1)
  streamFor('A').open()
  assert.equal(harness.render().connectionState, 'connected')
  harness.unmount()
})

test('LIVE-01/02: если доступ к комнате подтвердился, поток переподключается один раз', async () => {
  const harness = mountSession({
    onAccessRevoked: async () => null,
    routes: [[/\/api\/rooms\/A$/u, () => json(200, { version: 3, state: roomState('A') })]],
  })
  let session = harness.render()
  const stream = streamFor('A')
  stream.open()
  stream.emit('access', { status: 'revoked', reason: 'access_unverified' })
  await settle()
  session = harness.render()
  assert.equal(FakeEventSource.instances.length, 2, 'переподключение после проверки, а не вслепую')
  assert.notEqual(session.connectionState, 'revoked')
  streamFor('A').open()
  session = harness.render()
  assert.equal(session.connectionState, 'connected')
  harness.unmount()
})
