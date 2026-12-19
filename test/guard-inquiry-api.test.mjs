// Одни и те же команды на авторской карте и на двух картах, созданных
// мастером с нуля. Жителей не переставляем и дело в состояние не вписываем.
import assert from 'node:assert/strict'
import test from 'node:test'
import { tacticalRoutes } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const hero = 'mirta'
const players = ['Мирта', 'Глеб'].map((name, i) => ({
  id: i ? 'gleb' : hero, name, character: name, level: 3, hp: 30, maxHp: 30, armor: 12, speed: 30, inventory: [],
}))
const places = [
  ['COURT-INQUIRY', 'Штормберг'],
  ['TOWN-000', 'Торговый город Бережки'],
  ['TOWN-024', 'Рынок Старого моста'],
]
const point = ({ x, y }) => ({ x, y })
const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))
const eventsOf = (events, type) => events.filter(event => event.event_type === type)
const explanation = 'Я полез в чужой карман. Признаю вину.'
const denial = 'Объясняю страже: Это не я'
const flight = 'Убегаю от стражи'

// Выбираем место по открытой части карты. Путь до него проверяет тот же
// движок, что при перемещении. Подходим к учётчице вдоль оси Y, чтобы
// не занять проход с западной стороны прилавка, по которому идёт дозорная.
async function approach(state) {
  const people = state.scene_npcs.filter(n => n.activity?.kind === 'study' && n.id.startsWith('resident-'))
  const occupied = [...state.scene_npcs, ...Object.values(state.mechanics.positions)]
  const cells = state.scene.cells.filter(p => p.revealed && people.some(n => n.x === p.x && Math.abs(n.y - p.y) === 1)
    && !occupied.some(other => distance(other, p) === 0))
  const routes = await tacticalRoutes(state, hero, cells)
  const target = cells.map((p, i) => ({ p, cost: routes[i].cost }))
    .filter(row => row.cost > 0).sort((a, b) => a.cost - b.cost)[0]
  assert.ok(target, 'в городе должен быть доступный житель')
  return point(target.p)
}

function privateToSuspect(data, inquiry) {
  const text = JSON.stringify(data)
  for (const hidden of [inquiry.question, inquiry.testimony, inquiry.additional_testimony, explanation, denial].filter(Boolean)) {
    assert.ok(!text.includes(hidden), 'второй игрок увидел личные слова дознания')
  }
}

// Не ограничиваемся чтением комнаты после решения. Уже открытый поток
// второго игрока проходит через все версии от вызова до результата.
async function observe(second, code, signal) {
  const response = await second.fetch('/api/campaigns/' + code + '/stream', {
    headers: { Accept: 'text/event-stream' }, signal: AbortSignal.any([signal, AbortSignal.timeout(runnerTimeout(60_000))]),
  })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  return async (version, inquiry) => {
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        assert.ok(!done, 'поток закрылся до выдачи результата')
        const frames = (buffer + value).split(/\r?\n\r?\n/u)
        buffer = frames.pop()
        for (const frame of frames) {
          privateToSuspect(frame, inquiry)
          if (!/^event: room$/mu.test(frame)) continue
          const room = JSON.parse(frame.split(/\r?\n/u).find(s => s.startsWith('data: ')).slice(6))
          assert.ok(!room.state.guard_inquiry)
          if (room.state.state_version >= version) return
        }
      }
    } finally { await reader.cancel() }
  }
}

async function play(t, server, admin, code, location, escape, free = false) {
  const court = location === 'Штормберг'
  const setup = court ? { partyName: 'Караул', worldTemplateId: 'astohan-plains' }
    : { world: { genre: 'фэнтези', startingLocation: location, premise: 'За перевалом пропал караван.' } }
  await createCampaign(admin, { code, bootstrap: { ...setup, players } })
  const { client: first } = await addPlayer(server, admin, code, { heroIds: [hero] })
  const { client: second } = await addPlayer(server, admin, code, { heroIds: ['gleb'] })
  const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = (key, command, client = first) => sendCommand(client, code, key, { actor_id: hero, ...command })
  const to = court ? { x: 12, y: 5 } : await approach(await room(first))
  expectStatus(await send('approach', { command_type: 'MoveActor', to }))
  const initial = await room(first)
  const victim = initial.scene_npcs.find(n => court ? n.id === 'astohan-ares'
    : n.id.startsWith('resident-') && n.activity?.kind === 'study' && distance(n, to) === 1)
  assert.ok(victim)
  const stream = new AbortController()
  t.after(() => stream.abort())
  const observed = court ? await observe(second, code, stream.signal) : null
  const theft = () => send('attempt', { command_type: 'PickpocketNpc', npc_id: victim.id })
  assert.equal(eventsOf(expectStatus(await theft()).mechanics, 'NpcPickpocketNoticed').length, 1)
  assert.equal(expectStatus(await theft()).idempotent_replay, true)

  let state = await room(first)
  const guard = s => s.scene_npcs.find(n => n.guard_call?.role === 'guard')
  const responder = guard(state)
  assert.ok(responder && !responder.guard_call.arrived, 'караул должен физически пройти к пострадавшему')
  const key = responder.guard_call.key
  const explain = { command_type: 'ResolveGuardEncounter', resolution: 'explain', case_key: key, explanation }
  assert.ok(!state.guard_inquiry)
  assert.equal(expectStatus(await send('early', explain), 400).code, 'GUARD_INQUIRY_NOT_ACTIVE')
  for (let step = 0; step < 15 && !guard(state).guard_call.arrived; step++) {
    const prev = guard(state)
    expectStatus(await send('tick-' + step, { command_type: 'AdvanceTime', amount: 3, unit: 'second' }, admin))
    state = await room(first)
    const next = guard(state)
    assert.equal(next?.guard_call.key, key)
    assert.equal(Math.abs(prev.x - next.x) + Math.abs(prev.y - next.y), 1)
  }
  assert.ok(guard(state).guard_call.arrived)
  const inquiry = state.guard_inquiry
  assert.ok(inquiry, 'у причастного героя должен открыться опрос')
  assert.equal(inquiry.actor_id, hero)
  assert.equal(inquiry.guard_id, responder.id)
  assert.equal(inquiry.witness_id, victim.id)
  assert.equal(inquiry.key, key)
  assert.equal(inquiry.kind, 'theft')
  assert.match(inquiry.question, /\?/u)
  assert.match(inquiry.testimony, /обокрасть/u)
  assert.ok(!('witness_count' in inquiry))
  if (court) assert.equal(inquiry.additional_witness_id, 'astohan-mira')
  if (inquiry.additional_witness_id) {
    assert.ok(state.scene_npcs.some(n => n.id === inquiry.additional_witness_id))
    assert.ok(inquiry.additional_testimony?.trim())
    assert.ok(![inquiry.guard_id, inquiry.witness_id].includes(inquiry.additional_witness_id))
  }
  const guest = await room(second)
  assert.ok(!guest.guard_inquiry)
  privateToSuspect(guest, inquiry)

  const before = await readJournal(server, code)
  const crime = before.state.law.crimes.at(-1)
  assert.equal(crime.kind, 'theft')
  const wanted = async () => (await room(admin)).law.regions.find(region => region.region_id === crime.region_id)
  const previous = await wanted()
  assert.equal(previous.points, 2)
  expectStatus(await send('foreign', explain, second), 403)
  expectStatus(await send('innocent', { ...explain, actor_id: 'gleb' }, second), [400, 403])
  assert.equal(expectStatus(await send('wrong-case', { ...explain, case_key: '0'.repeat(24) }), 400).code, 'GUARD_INQUIRY_NOT_ACTIVE')
  assert.equal(expectStatus(await send('empty', { ...explain, explanation: '...' }), 400).code, 'GUARD_EXPLANATION_REQUIRED')
  assert.equal((await readJournal(server, code)).state_version, before.state_version)
  assert.deepEqual((await room(first)).guard_inquiry, inquiry)

  const answer = escape ? { command_type: 'MoveActor', guard_case_key: key, to: inquiry.escape_to } : explain
  if (escape) {
    assert.ok(inquiry.escape_to)
    assert.ok(distance(inquiry.escape_to, guard(state)) > 3)
    expectStatus(await send('foreign-run', answer, second), 403)
    assert.equal(expectStatus(await send('stay', { ...answer, to: point(state.mechanics.positions[hero]) }), 400).code, 'GUARD_WITHDRAW_TOO_CLOSE')
  }
  const narrate = action => first.post('/api/narrate', {
    campaign_id: code, actor_id: hero, request_kind: 'action', action, idempotency_key: 'resolve',
  })
  const act = () => free ? narrate(escape ? flight : denial) : send('resolve', answer)
  const result = expectStatus(await act())
  assert.ok(result.narration?.trim(), 'должна быть видна развязка дознания')
  const resolved = eventsOf(result.mechanics, 'GuardInquiryResolved')
  assert.equal(resolved.length, 1)
  assert.equal(resolved[0].payload.verdict, escape ? 'escaped' : free ? 'contradicted' : 'warning')
  assert.equal(resolved[0].payload.case_key, key)
  assert.equal(eventsOf(result.mechanics, 'WantedLevelRaised').length, 0)
  assert.doesNotMatch(JSON.stringify(resolved), /explanation|source_event_ids|witness_ids|witness_count|crime_ids|points/u)
  const final = await room(first)
  if (escape) assert.deepEqual(point(final.mechanics.positions[hero]), inquiry.escape_to)
  assert.ok(!final.guard_inquiry)
  assert.ok(!final.law?.crimes && !final.law?.regions)
  const other = await room(second)
  privateToSuspect(other, inquiry)
  assert.ok(!other.guard_inquiry)
  if (observed) await observed(other.state_version, inquiry)
  assert.equal(expectStatus(await send('closed', explain), 400).code, 'GUARD_INQUIRY_NOT_ACTIVE')
  const replayAnswer = async () => {
    const answer = expectStatus(await act())
    assert.equal(answer.idempotent_replay, true)
    assert.equal(answer.narration, result.narration)
  }
  await replayAnswer()
  const conflict = free ? await narrate(escape ? denial : flight) : await send('resolve', { ...explain, explanation: 'Я этого не делал.' })
  assert.equal(expectStatus(conflict, 409).code, 'IDEMPOTENCY_CONFLICT')

  await server.restart()
  await replayAnswer()
  assert.ok(!(await room(first)).guard_inquiry)
  const current = await wanted()
  assert.equal(current.points, previous.points + (escape ? 2 : 0))
  assert.equal(current.level, previous.level + (escape ? 1 : 0))
  privateToSuspect(await room(second), inquiry)
  const journal = await readJournal(server, code)
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.law, journal.state.law)
  assert.deepEqual(replay.state.mechanics.positions, journal.state.mechanics.positions)
  assert.deepEqual(replay.state.npc_world, journal.state.npc_world)
  const receipts = eventsOf(journal.events, 'GuardInquiryResolved')
  assert.equal(receipts.length, 1)
  assert.ok(!JSON.stringify(receipts).includes(explanation))
  assert.equal(eventsOf(journal.events, 'NpcPickpocketNoticed').length, 1)
  const raises = eventsOf(journal.events, 'WantedLevelRaised').filter(e => e.payload.reason === 'inquiry_escape')
  assert.equal(raises.length, escape ? 1 : 0)
  assert.ok(raises.every(e => e.visibility === 'gm_only'))
  const added = journal.state.law.crimes.slice(before.state.law.crimes.length)
  assert.deepEqual(added.map(c => [c.kind, c.points, c.region_id]), escape ? [['defiance', 2, crime.region_id]] : [])
}

for (const escape of [false, true]) {
  test('Дознание после кражи. ' + (escape ? 'Выход из радиуса усиливает розыск' : 'Объяснение не усиливает розыск'),
    { timeout: runnerTimeout(240_000) }, async t => {
      const server = await startTestServer(t, {
        storagePrefix: 'skazanie-guard-inquiry-', env: { PLAYTEST_DICE_SEED: '327' },
        dice: { format: 'skazanie.test-dice/1', rules: [{ actor: '^mirta$', sides: 20, value: 'min' }] },
      })
      const { client: admin } = await setupAdmin(server)
      for (const [code, location] of places) await t.test(location, sub => play(sub, server, admin, code, location, escape))
      await t.test(escape ? flight : denial, sub => play(sub, server, admin, 'COURT-WORDS', 'Штормберг', escape, true))
    })
}
