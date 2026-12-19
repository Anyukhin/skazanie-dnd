import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { createCampaignState, tacticalMap } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, createClient, expectStatus, registerUser, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { chatCompletion, startFakeProvider } from './kit/llm.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'AMBIENT'
const endpoint = '/api/rooms/' + code + '/ambient'
const line = 'Перебираю травы, а руки пахнут мятой.'
const herbRows = ['n1', 'n2'].map(id => ({
  id, занятие: 'Перебирает травы', манера: 'Мягко выделяет одну важную деталь, обходится без наставлений.',
}))
const reply = lines => {
  const result = chatCompletion(lines)
  result.choices[0].finish_reason = 'stop'
  return result
}

async function setup(t, answer, enemies = [], deeds = []) {
  const provider = await startFakeProvider(t, answer)
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-ambient-',
    env: { DND_AMBIENT_STUB_URL: new URL(provider.baseUrl).origin },
  })
  const { client: gm } = await setupAdmin(server)
  const scene = await tacticalMap({ width: 18, height: 16, locationId: 'yard', seed: code, fill: { passable: true, revealed: true } })
    .cell(1, 5, { revealed: false })
    .edge(1, 3, 2, 3, { kind: 'wall', blocksSight: true, blocksMove: true })
    .edge(4, 1, 5, 1, { kind: 'wall', blocksSight: true, blocksMove: true })
    .build()
  const people = [
    ['mira', 3, 1], ['anya', 3, 2], ['bor', 2, 3], ['hidden', 1, 5], ['fence', 1, 3], ['distant', 8, 8], ['angry', 2, 1],
    ['beyond', 1, 7], ['wall', 6, 1], ['far', 15, 8], ['sleeping', 3, 3],
  ]
  const hero = (id, y) => ({ id, name: id, character: id, x: 1, y, hp: 15, maxHp: 15, armor: 12, speed: 30, level: 3, inventory: [] })
  await createCampaign(gm, { code, state: {
    sessionCode: code, campaign: 'Окраина', partyMemberIds: ['lada', 'gleb'], activePlayerId: 'lada', enemies,
    players: [hero('lada', 1), hero('gleb', 2)],
    world_deeds: { deeds },
    scene: { ...scene, location: 'Двор', location_id: 'yard', turn: 1 },
    social: { npcs: people.map(([id]) => ({
      id, name: 'Житель ' + id, role: 'Травница', voice: 'Говорит тихо. Скрытый пароль ' + id, available: true, visibility: 'party',
      location: 'Двор', location_id: 'yard', tags: ['activity:tend'], beliefs: ['Личная тайна'], goals: ['Скрытая цель'],
    })) },
    npc_world: {
      placements: people.map(([npc_id, x, y]) => ({ npc_id, location_id: 'yard', x, y })),
      stances: { angry: { stance: 'hostile' } },
      vitals: { sleeping: { hp: 0, max_hp: 4, alive: true } },
    },
  } })
  const { client: lada } = await addPlayer(server, gm, code, { heroIds: ['lada'] })
  const { client: gleb } = await addPlayer(server, gm, code, { heroIds: ['gleb'] })
  const fetchLines = (client, npc_ids, actor_id = client === gleb ? 'gleb' : 'lada') => client.post(endpoint, { actor_id, npc_ids })
  return { server, provider, gm, lada, gleb, fetchLines }
}

function delayed() {
  let signal, finish
  const started = new Promise(resolve => { signal = resolve })
  const pending = new Promise(resolve => { finish = resolve })
  return { finish, answer: () => { signal(); return pending }, async wait(request) {
    await Promise.race([started, request.then(r => assert.fail('Генерация не началась ' + r.text))])
  } }
}

test('двое видимых жителей, два игрока и один локальный пакет без записи в журнал', { timeout: runnerTimeout(90_000) }, async t => {
  const delay = delayed()
  const { server, provider, gm, lada, gleb, fetchLines } = await setup(t, delay.answer)
  const before = await readJournal(server, code)
  const { client: stranger } = await registerUser(server)
  assert.equal((await fetchLines(createClient(server), ['mira'])).status, 401)
  for (const client of [stranger, gm, gleb]) assert.equal((await fetchLines(client, ['mira'], 'lada')).status, 403)
  for (const npc_ids of [[], ['mira', 'mira'], ['a', 'b', 'c', 'd', 'e'], [123]]) {
    assert.equal((await fetchLines(lada, npc_ids)).status, 400)
  }
  assert.equal((await lada.post(endpoint, { actor_id: 'lada', npc_ids: ['mira'], prompt: 'Текст игрока' })).status, 400)
  for (const ids of [['hidden', 'wall', 'beyond', 'far'], ['unknown', 'sleeping']]) {
    assert.deepEqual(expectStatus(await fetchLines(lada, ids)).lines, [])
  }
  assert.equal(provider.requests.length, 0)
  const first = fetchLines(lada, ['mira', 'anya', 'hidden'])
  await delay.wait(first)
  const second = fetchLines(gleb, ['anya', 'mira'])
  try {
    assert.deepEqual(expectStatus(await fetchLines(lada, ['bor'])).lines, [])
    const view = expectStatus(await gleb.get('/api/rooms/' + code)).state
    assert.ok(view.scene_npcs.some(n => n.id === 'mira'))
    assert.ok(!view.scene_npcs.some(n => n.id === 'hidden'))
  } finally {
    delay.finish(reply({ n1: 'Найди тайник под старым мостом.', n2: line }))
  }
  for (const result of await Promise.all([first, second])) {
    const data = expectStatus(result)
    assert.deepEqual(data.lines, [{ npc_id: 'mira', text: line }])
    assert.ok(data.retry_after_ms > 0)
  }
  assert.deepEqual(expectStatus(await fetchLines(lada, ['anya', 'mira'])).lines, [])
  assert.equal(provider.requests.length, 1)
  const [{ body, path, headers }] = provider.requests
  assert.equal(path, '/v1/chat/completions')
  assert.equal(headers.authorization, undefined)
  assert.equal(body.temperature, 0.35)
  assert.match(body.messages[0].content, /npc_controller\/ambient-v3/u)
  assert.doesNotMatch(JSON.stringify(body.messages), /Скрытый пароль|Личная тайна|Скрытая цель|Житель |Травница/u)
  assert.deepEqual(JSON.parse(body.messages[1].content), {
    тема: 'Какое ощущение замечаю за работой',
    lines: herbRows,
  })
  assert.deepEqual((await readJournal(server, code)).events, before.events)
  const ledger = JSON.parse(await readFile(join(server.storageDir, 'engine', 'ambient-usage.json'), 'utf8'))
  assert.equal(Object.values(ledger.requests).filter(entry => entry.role === 'npc-ambient').length, 1)
  assert.ok(!JSON.stringify(ledger).includes(line))
  await server.restart({ env: { DND_AMBIENT_STUB_URL: '' } })
  assert.deepEqual(expectStatus(await fetchLines(lada, ['mira'])).lines, [])
  assert.equal(provider.requests.length, 1)
})

test('ожидание генерации не задерживает шаг, смену поста и выход из сессии', { timeout: runnerTimeout(90_000) }, async t => {
  let delay = delayed()
  const { provider, gm, lada, gleb, fetchLines } = await setup(t, () => delay.answer())
  const pending = fetchLines(lada, ['mira'])
  await delay.wait(pending)
  const started = performance.now()
  try {
    expectStatus(await sendCommand(gleb, code, 'step', { command_type: 'MoveActor', actor_id: 'gleb', to: { x: 2, y: 2 } }))
    expectStatus(await sendCommand(gm, code, 'move', { command_type: 'MoveNpc', npc_id: 'mira', location_id: 'yard', to: { x: 14, y: 10 } }))
  } finally {
    delay.finish(reply({ n1: line }))
  }
  t.diagnostic('Шаг и смена поста при ожидающей модели за ' + Math.round(performance.now() - started) + ' мс')
  assert.deepEqual(expectStatus(await pending).lines, [])
  delay = delayed()
  const signedOut = fetchLines(lada, ['anya'])
  await delay.wait(signedOut)
  try {
    expectStatus(await lada.post('/api/auth/logout', {}))
  } finally {
    delay.finish(reply({ n1: line }))
  }
  assert.equal((await signedOut).status, 401)
  assert.equal(provider.requests.length, 2)
})

test('при ошибке локального процесса фоновый ответ пуст и повтор генерации отложен', { timeout: runnerTimeout(90_000) }, async t => {
  const { provider, lada, gleb, fetchLines } = await setup(t, () => ({ status: 503 }))
  for (const client of [lada, gleb]) {
    const data = expectStatus(await fetchLines(client, ['mira']))
    assert.deepEqual(data.lines, [])
    assert.ok(data.retry_after_ms >= 60_000)
  }
  assert.equal(provider.requests.length, 1)
})

async function changeLifecycle(gm, action) {
  const result = await gm.post('/api/campaigns/' + code + '/lifecycle', { action }, { idempotencyKey: 'ambient-' + action })
  return expectStatus(result).lifecycle.status
}

test('в приостановленной и архивной кампании фоновые реплики не запускают модель', { timeout: runnerTimeout(90_000) }, async t => {
  const { provider, gm, lada, fetchLines } = await setup(t, () => reply({ n1: line }), [], [witnessedTheft])
  assert.equal(expectStatus(await meeting(lada, 'lada')).scene?.kind, 'support')
  for (const [action, status] of [['pause', 'paused'], ['archive', 'archived']]) {
    assert.equal(await changeLifecycle(gm, action), status)
    assert.deepEqual(expectStatus(await fetchLines(lada, ['mira'])).lines, [])
    assert.deepEqual(expectStatus(await pair(lada, 'lada')).lines, [])
    assert.equal(expectStatus(await meeting(lada, 'lada')).scene, null)
    assert.equal(provider.requests.length, 0)
  }
})

test('пауза во время генерации закрывает ожидающий ответ и готовый пакет для второго игрока', { timeout: runnerTimeout(90_000) }, async t => {
  const delay = delayed()
  const { provider, gm, lada, gleb, fetchLines } = await setup(t, delay.answer)
  const pending = fetchLines(lada, ['mira'])
  await delay.wait(pending)
  try {
    assert.equal(await changeLifecycle(gm, 'pause'), 'paused')
  } finally {
    delay.finish(reply({ n1: line }))
  }
  assert.deepEqual(expectStatus(await pending).lines, [])
  assert.deepEqual(expectStatus(await fetchLines(gleb, ['mira'])).lines, [])
  assert.deepEqual(expectStatus(await pair(gleb, 'gleb')).lines, [])
  assert.equal(expectStatus(await meeting(gleb, 'gleb')).scene, null)
  assert.equal(provider.requests.length, 1)
})

test('с началом боя отложенные реплики отменяются, новых вызовов нет', { timeout: runnerTimeout(90_000) }, async t => {
  const delay = delayed()
  const { provider, lada, gleb, fetchLines } = await setup(t, delay.answer, [
    { id: 'enemy', name: 'Гоблин', hp: 9, maxHp: 9, armor: 12, x: 8, y: 7, alive: true },
  ], [witnessedTheft])
  assert.equal(expectStatus(await meeting(gleb, 'gleb')).scene?.kind, 'support')
  const pending = fetchLines(lada, ['mira'])
  await delay.wait(pending)
  try {
    const result = expectStatus(await sendCommand(lada, code, 'battle', { command_type: 'StartCombat', actor_id: 'lada' }))
    assert.ok(result.mechanics.some(event => event.event_type === 'CombatStarted'))
  } finally {
    delay.finish(reply({ n1: line }))
  }
  assert.deepEqual(expectStatus(await pending).lines, [])
  assert.deepEqual(expectStatus(await fetchLines(gleb, ['mira'])).lines, [])
  assert.deepEqual(expectStatus(await pair(gleb, 'gleb')).lines, [])
  assert.equal(expectStatus(await meeting(gleb, 'gleb')).scene, null)
  assert.equal(provider.requests.length, 1)
})

test('после перехода отряда в другую сцену готовый пакет старой карты не выдаётся', { timeout: runnerTimeout(90_000) }, async t => {
  const delay = delayed()
  const { provider, gm, lada, gleb, fetchLines } = await setup(t, delay.answer)
  const pending = fetchLines(lada, ['mira'])
  await delay.wait(pending)
  try {
    const narrate = (key, action) => gm.post('/api/narrate', { campaignId: code, action }, { idempotencyKey: key })
    const vote = expectStatus(await narrate('open-vote', 'Предлагаю покинуть двор и отправиться в большой город Норвин')).effects.interaction
    const option = vote.options[0]
    for (const [client, actor_id] of [[lada, 'lada'], [gleb, 'gleb']]) {
      expectStatus(await client.post('/api/campaigns/' + code + '/party-decisions/' + encodeURIComponent(vote.id) + '/votes',
        { actor_id, option_id: option.id }, { idempotencyKey: 'vote-' + actor_id }))
    }
    const result = expectStatus(await narrate('travel', '[РЕШЕНИЕ ГРУППЫ] ' + option.label))
    assert.ok(result.mechanics.some(event => event.event_type === 'SceneAdvanced'))
  } finally {
    delay.finish(reply({ n1: line }))
  }
  assert.deepEqual(expectStatus(await pending).lines, [])
  assert.deepEqual(expectStatus(await fetchLines(gleb, ['mira'])).lines, [])
  assert.deepEqual(expectStatus(await pair(gleb, 'gleb')).lines, [])
  assert.equal(provider.requests.length, 1)
})

const question = 'Почему эти травы так пахнут?'
const answer = 'Эти травы ещё пахнут летом.'
const pair = (client, actor_id, npc_ids = ['mira', 'anya']) => client.post(endpoint, { actor_id, npc_ids, pair: true })
const meeting = (client, actor_id, npc_ids = ['mira', 'anya']) => client.post(endpoint, { actor_id, npc_ids, social_scene: true })
const witnessedTheft = {
  id: 'deed:private-theft', kind: 'theft', actor_ids: ['lada'], actor_names: ['Лада'],
  subject: 'Житель anya', summary: 'Лада украла брошь', witness_ids: ['mira', 'anya'], at_minutes: 0,
}

test('фоновая встреча требует владельца и общей видимости, не вызывает генерацию', { timeout: runnerTimeout(90_000) }, async t => {
  const { provider, lada, gleb } = await setup(t, () => reply({ n1: question, n2: answer }))
  assert.equal((await meeting(gleb, 'lada')).status, 403)
  for (const ids of [['mira'], ['mira', 'anya', 'mira'], Array.from({ length: 13 }, (_, i) => String(i))]) {
    assert.equal((await meeting(lada, 'lada', ids)).status, 400)
  }
  assert.equal((await lada.post(endpoint, { actor_id: 'lada', npc_ids: ['mira', 'anya'], social_scene: true, pair: true })).status, 400)
  for (const ids of [['mira', 'sleeping'], ['mira', 'angry'], ['fence', 'bor'], ['mira', 'wall'], ['mira', 'distant'], ['bor', 'hidden']]) {
    assert.equal(expectStatus(await meeting(lada, 'lada', ids)).scene, null, ids.join(','))
  }
  assert.equal(provider.requests.length, 0)
})

test('в Штормберге оба игрока видят реакцию Ивары на кражу у Орена без новых событий и перемещений', { timeout: runnerTimeout(180_000) }, async t => {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-ambient-witness-',
    dice: { format: 'skazanie.test-dice/1', rules: [{ actor: '^lada$', sides: 20, value: 'min' }] },
  })
  const { client: gm } = await setupAdmin(server)
  const players = ['lada', 'gleb'].map(id => ({
    id, name: id, character: id, hp: 30, maxHp: 30, armor: 14, inventory: [],
    abilities: { str: 12, dex: 12, con: 12, int: 12, wis: 12, cha: 12 },
  }))
  await createCampaign(gm, { code, bootstrap: { partyName: 'Караул', worldTemplateId: 'astohan-plains', players } })
  const { client: lada } = await addPlayer(server, gm, code, { heroIds: ['lada'] })
  const { client: gleb } = await addPlayer(server, gm, code, { heroIds: ['gleb'] })
  const ivara = 'astohan-ivara'
  const oren = 'astohan-oren'
  const { state } = await readJournal(server, code)
  const approach = async (client, actor_id, npc) => {
    const post = state.npc_world.placements.find(p => p.npc_id === npc)
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const to = { x: post.x + dx, y: post.y + dy }
      const result = await sendCommand(client, code, 'near-' + actor_id + dx + ':' + dy, { actor_id, command_type: 'MoveActor', to })
      if (result.status === 200 || result.body.code === 'ALREADY_THERE') return
      assert.equal(result.body.code, 'INVALID_DESTINATION')
    }
    assert.fail('Нет свободной клетки рядом с ' + npc)
  }
  await approach(lada, 'lada', oren)
  await approach(gleb, 'gleb', ivara)
  const observe = async () => {
    const [first, second] = await Promise.all([meeting(lada, 'lada', [ivara, oren]), meeting(gleb, 'gleb', [oren, ivara])])
    const scene = expectStatus(first).scene
    assert.deepEqual(expectStatus(second).scene, scene)
    return scene
  }
  const before = await observe()
  assert.equal(before?.kind, 'greeting')
  const attempt = () => sendCommand(lada, code, 'attempt', { actor_id: 'lada', command_type: 'PickpocketNpc', npc_id: oren })
  expectStatus(await attempt())
  assert.equal(expectStatus(await attempt()).idempotent_replay, true)
  const committed = await readJournal(server, code)
  assert.ok(committed.state.world_deeds.deeds.some(d => d.kind === 'theft' && d.witness_ids.includes(ivara)))
  const after = await observe()
  assert.equal(after?.kind, 'support')
  assert.deepEqual([after.from, after.to], [ivara, oren])
  assert.match(after.key, /^[a-f0-9]{24}$/u)
  assert.notEqual(after.key, before?.key)
  assert.deepEqual(Object.keys(after).sort(), ['from', 'key', 'kind', 'lines', 'to'])
  assert.equal(after.lines.length, 2)
  assert.ok(after.lines.every(line => typeof line === 'string' && line.length > 0 && !/lada|gleb|astohan-|secret:/iu.test(line)))
  await server.restart()
  assert.deepEqual(await observe(), after)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.events, committed.events)
  assert.deepEqual(replay.state.npc_world.placements, committed.state.npc_world.placements)
  assert.deepEqual(replay.state.mechanics.positions, committed.state.mechanics.positions)
})

test('разговор соседей общий для двух игроков, без утечки данных или одиночной строки', { timeout: runnerTimeout(90_000) }, async t => {
  const { server, provider, gm, lada, gleb } = await setup(t, () => reply({ n1: question, n2: answer }))
  const before = await readJournal(server, code)
  assert.equal((await pair(gm, 'lada')).status, 403)
  assert.equal((await pair(gleb, 'lada')).status, 403)
  for (const ids of [['mira'], ['mira', 'mira'], ['mira', 'anya', 'bor']]) {
    assert.equal((await pair(lada, 'lada', ids)).status, 400)
  }
  for (const ids of [['mira', 'sleeping'], ['mira', 'angry'], ['fence', 'bor'], ['mira', 'wall'], ['mira', 'distant'], ['bor', 'hidden']]) {
    assert.deepEqual(expectStatus(await pair(lada, 'lada', ids)).lines, [], ids.join(','))
  }
  assert.equal(provider.requests.length, 0)
  const expected = [{ npc_id: 'mira', text: question }, { npc_id: 'anya', text: answer }]
  const both = await Promise.all([pair(lada, 'lada'), pair(gleb, 'gleb')])
  for (const result of both) assert.deepEqual(expectStatus(result).lines, expected)
  assert.equal(provider.requests.length, 1)
  const [{ body }] = provider.requests
  assert.match(body.messages[0].content, /npc_controller\/ambient-pair-v3/u)
  assert.doesNotMatch(JSON.stringify(body.messages), /Скрытый пароль|Личная тайна|Скрытая цель|Житель |Травница/u)
  const input = JSON.parse(body.messages[1].content)
  assert.deepEqual(Object.keys(input).sort(), ['lines', 'тема'])
  assert.deepEqual(input.lines, herbRows)
  assert.deepEqual((await readJournal(server, code)).events, before.events)
  await server.restart({ env: { DND_AMBIENT_STUB_URL: '' } })
  const offline = expectStatus(await pair(lada, 'lada')).lines
  assert.deepEqual(offline.map(line => line.npc_id), ['mira', 'anya'])
  assert.match(offline[0].text, /[?]$/u)
  assert.notDeepEqual(offline, expected)
  assert.equal(provider.requests.length, 1)
})

test('забота очевидца слышна обоим зрителям, причина и участники скрыты', { timeout: runnerTimeout(90_000) }, async t => {
  const { server, provider, lada, gleb } = await setup(t, () => reply({ n1: question, n2: answer }), [], [witnessedTheft])
  const both = await Promise.all([pair(lada, 'lada'), pair(gleb, 'gleb')])
  assert.deepEqual(expectStatus(both[0]).lines, expectStatus(both[1]).lines)
  assert.equal(provider.requests.length, 1)
  const input = JSON.parse(provider.requests[0].body.messages[1].content)
  assert.deepEqual(input.lines, [{ ...herbRows[0], 'к собеседнику': 'с заботой' }, herbRows[1]])
  assert.doesNotMatch(JSON.stringify(input), /Лада|лада|украла|брошь|private-theft|Житель|mira|anya|lada|gleb|пароль/u)
  await server.restart({ env: { DND_AMBIENT_STUB_URL: '' } })
  const offline = expectStatus(await pair(lada, 'lada')).lines
  assert.match(offline[0].text, /^(Тебе тут хватает света|Я тебе не мешаю работать|Тебе не слишком шумно здесь)\?$/u)
  const reversed = expectStatus(await pair(gleb, 'gleb', ['anya', 'mira'])).lines
  assert.equal(reversed[1].npc_id, 'mira')
  assert.match(reversed[1].text, /^(Мне хватает, лишь бы тебе светло было|Мне удобно, лишь бы тебя не потеснить|Мне не мешает, за тебя волнуюсь)\.$/u)
})

test('пока Inkling занят, соседи беседуют автономно, после ухода одного пара недоступна', { timeout: runnerTimeout(90_000) }, async t => {
  const delay = delayed()
  const { provider, gm, lada, gleb } = await setup(t, delay.answer)
  const pending = pair(lada, 'lada')
  await delay.wait(pending)
  try {
    const lines = expectStatus(await pending).lines
    assert.deepEqual(lines.map(line => line.npc_id), ['mira', 'anya'])
    assert.notEqual(lines[0].text, question)
    expectStatus(await sendCommand(gm, code, 'move-pair', { command_type: 'MoveNpc', npc_id: 'mira', location_id: 'yard', to: { x: 14, y: 10 } }))
  } finally {
    delay.finish(reply({ n1: question, n2: answer }))
  }
  assert.deepEqual(expectStatus(await pair(gleb, 'gleb')).lines, [])
  assert.equal(provider.requests.length, 1)
})

test('пока готовится разговор, проверяется доступность обоих собеседников', { timeout: runnerTimeout(90_000) }, async t => {
  const delay = delayed()
  const { gm, lada } = await setup(t, delay.answer)
  const pending = pair(lada, 'lada')
  await delay.wait(pending)
  try {
    expectStatus(await sendCommand(gm, code, 'move-second', { command_type: 'MoveNpc', npc_id: 'anya', location_id: 'yard', to: { x: 14, y: 10 } }))
  } finally {
    delay.finish(reply({ n1: question, n2: answer }))
  }
  assert.deepEqual(expectStatus(await pending).lines, [])
})

test('ведущий с собственным героем слышит сюжетных соседей в галерее Штормберга', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-ambient-gallery-' })
  const { client: gm } = await setupAdmin(server)
  const players = [{ id: 'lada', character: 'Лада', characterClass: 'fighter', level: 7, hp: 60, maxHp: 60, inventory: [] }]
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014', players })
  await createCampaign(gm, { code, state: { ...state, locationMaps: undefined, messages: [], battleLog: [] } })
  const invite = expectStatus(await gm.post('/api/campaigns/' + code + '/invites', { hero_ids: ['lada'] }), 201)
  expectStatus(await gm.post('/api/campaigns/' + code + '/join', { invite_token: invite.token }))
  expectStatus(await sendCommand(gm, code, 'near-map', { command_type: 'MoveActor', actor_id: 'lada', to: { x: 10, y: 9 } }))
  const ids = ['astohan-ivara', 'astohan-mira']
  const result = expectStatus(await pair(gm, 'lada', ids))
  assert.deepEqual(result.lines.map(line => line.npc_id), ids)
})
