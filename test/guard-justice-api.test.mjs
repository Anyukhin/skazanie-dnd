// Правосудие начинается с хода игрока. Ни пост стража, ни чужую вещь,
// ни дело и срок не подставляем в состояние. Кости фиксируют исход проверок.
import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const MIRTA = 'mirta'
const GLEB = 'gleb'
const timeout = runnerTimeout(150_000)
const player = (state, id) => state.players.find(p => p.id === id)
const balance = (state, id) => {
  const { copper, silver, gold, platinum } = player(state, id).currency
  return copper + silver * 10 + gold * 100 + platinum * 1000
}
const crimes = (state, id) => state.law.crimes.filter(c => c.actor_id === id && c.cleared_at_minutes == null)
const custody = (state, id) => state.law.custody_v1?.find(c => c.actor_id === id)
const option = (card, id) => card.options.find(o => o.id === id)
const worldStep = (x, z) => ({ command_type: 'MoveActor', world_walk: { version: 1, path: [{ x, z }] } })
const world = (state, id = MIRTA) => state.mechanics.positions[id].world
const point = (x, z) => ({ location_id: 'astohan-stormberg', x, z })
const move = (x, y) => ({ command_type: 'MoveActor', to: { x, y } })
const answer = (card, resolution, fields = {}) => ({
  command_type: 'ResolveGuardEncounter', resolution, case_key: card.key, ...fields,
})

// Наблюдатель подключается до получения вещи или броска. Проверяем все
// сообщения до нужной версии комнаты, включая промежуточные события SSE.
async function observe(t, client, code) {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const response = await client.fetch('/api/campaigns/' + code + '/stream', {
    headers: { Accept: 'text/event-stream' }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(runnerTimeout(60_000))]),
  })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  return async (version, hidden) => {
    let buffer = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        assert.ok(!done)
        const frames = (buffer + value).split(/\r?\n\r?\n/u)
        buffer = frames.pop()
        for (const frame of frames) {
          for (const word of hidden) assert.ok(!frame.includes(word), 'Второй игрок увидел личные данные в SSE')
          if (!/^event: room$/mu.test(frame)) continue
          const room = JSON.parse(frame.split(/\r?\n/u).find(s => s.startsWith('data: ')).slice(6))
          assert.ok(!room.state.guard_case)
          if (room.state.state_version >= version) return
        }
      }
    } finally { await reader.cancel() }
  }
}

async function campaign(t, code, { gold = 20, loot = false, escape = 'min', depart = false } = {}) {
  const town = code === 'TOWN-000'
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-justice-', env: { PLAYTEST_DICE_SEED: '327' },
    dice: { format: 'skazanie.test-dice/1', rules: [
      ...(loot ? [{ actor: '^mirta$', purpose: '^pickpocket:astohan-mira$', sides: 20, value: 'max' }] : []),
      { purpose: '^custody-escape:athletics$', sides: 20, value: escape },
      { sides: 20, value: 'min' },
    ] },
  })
  const { client: admin } = await setupAdmin(server)
  const players = [MIRTA, GLEB].map((id, i) => ({
    id, name: i ? 'Глеб' : 'Мирта', character: i ? 'Глеб' : 'Мирта',
    level: 3, hp: 30, maxHp: 30, armor: 12, speed: 30, inventory: [],
    currency: { copper: 0, silver: 0, gold: i ? 20 : gold, platinum: 0 },
  }))
  const world = { genre: 'фэнтези', startingLocation: 'Торговый город Бережки', premise: 'За перевалом пропал караван.' }
  await createCampaign(admin, { code, bootstrap: town ? { players, world } : { players, worldTemplateId: 'astohan-plains', partyName: 'Караул' } })
  const clients = {}
  for (const id of [MIRTA, GLEB]) clients[id] = (await addPlayer(server, admin, code, { heroIds: [id] })).client
  const room = async (id = MIRTA) => expectStatus(await clients[id].get('/api/rooms/' + code)).state
  const journal = () => readJournal(server, code)
  const state = async () => (await journal()).state
  const send = (key, command, actor = MIRTA, caller = actor) =>
    sendCommand(clients[caller], code, key, { actor_id: actor, ...command })
  async function once(key, command, actor = MIRTA) {
    const result = expectStatus(await send(key, command, actor))
    const repeated = expectStatus(await send(key, command, actor))
    assert.equal(repeated.idempotent_replay, true, key)
    assert.equal(repeated.narration, result.narration, key)
    return result
  }
  async function catchThief(actor, npc, position) {
    expectStatus(await send('near-' + actor, position, actor))
    const result = await once('theft-' + actor, { command_type: 'PickpocketNpc', npc_id: npc }, actor)
    assert.ok(result.mechanics.some(e => e.event_type === 'NpcPickpocketNoticed'))
    for (let step = 0; step < 15; step++) {
      const current = await room(actor)
      if (current.guard_inquiry) {
        assert.equal(current.guard_inquiry.witness_id, npc)
        const card = current.guard_case
        assert.equal(card?.phase, 'inquiry')
        assert.equal(card.actor_id, actor)
        assert.equal(card.key, current.guard_inquiry.key)
        return card
      }
      expectStatus(await sendCommand(admin, code, 'wait-' + actor + step, {
        command_type: 'AdvanceTime', actor_id: actor, amount: 3, unit: 'second',
      }))
    }
    assert.fail('стража не дошла до пострадавшего')
  }
  async function verifyReplay() {
    const head = await journal()
    const replay = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(replay.state.law, head.state.law)
    assert.deepEqual(replay.state.mechanics.positions, head.state.mechanics.positions)
    assert.deepEqual(replay.state.mechanics.city_justice, head.state.mechanics.city_justice)
    for (const actor of [MIRTA, GLEB]) {
      assert.equal(balance(replay.state, actor), balance(head.state, actor))
      assert.deepEqual(player(replay.state, actor).inventory, player(head.state, actor).inventory)
    }
    return head
  }
  if (depart) {
    for (const id of [MIRTA, GLEB]) {
      for (const option_id of ['task', 'depart']) {
        await once(id + '-' + option_id, { command_type: 'ChooseDialogueOption', npc_id: 'astohan-ares', option_id }, id)
      }
    }
    await once('gleb-square', worldStep(1104, 216), GLEB)
  }
  const observed = loot ? await observe(t, clients.gleb, code) : null
  if (loot) {
    // В COURT-CALL у Миры действительно есть вещь. После провала у Ареса
    // эта вещь не становится доказательством кражи именно у короля.
    expectStatus(await send('near-mira', move(14, 8)))
    const picked = await once('loot', { command_type: 'PickpocketNpc', npc_id: 'astohan-mira' })
    assert.ok(picked.mechanics.some(e => e.event_type === 'NpcPocketPicked'))
    assert.equal(player(await state(), MIRTA).inventory.filter(i => i.origin === 'stolen').length, 1)
  }
  const card = town
    ? await catchThief(MIRTA, (await room()).scene_npcs.find(n => n.activity?.kind === 'study' && n.id.startsWith('resident-')).id, move(17, 24))
    : await catchThief(MIRTA, 'astohan-ares', move(12, 5))
  assert.ok(!(await room(GLEB)).guard_case)
  return { server, room, state, send, once, card, catchThief, verifyReplay, clients, admin, observed }
}

test('Обыск находит ранее украденную вещь. Штраф платит только Мирта, даже после перезапуска', { timeout }, async t => {
  const { server, room, state, send, once, card, verifyReplay, observed } = await campaign(t, 'COURT-CALL', { loot: true })
  const before = await state()
  const wallet = balance(before, MIRTA)
  const search = answer(card, 'search')
  expectStatus(await send('foreign', search, MIRTA, GLEB), 403)
  expectStatus(await send('other', search, GLEB), [400, 403])
  await once('search', search)
  const searched = (await room()).guard_case
  assert.ok(searched.searched)
  assert.ok(searched.evidence.some(text => /факел/iu.test(text)))
  assert.ok(searched.evidence.some(text => /ничего не взяли/iu.test(text)))
  assert.equal(option(searched, 'search').enabled, false)
  assert.deepEqual(player(await state(), MIRTA).inventory, player(before, MIRTA).inventory)
  assert.equal(balance(await state(), MIRTA), wallet)
  const guest = await room(GLEB)
  assert.ok(!guest.guard_case)
  assert.ok(!(guest.economyLog ?? []).some(entry => ['pickpocket', 'stolen_receipt'].includes(entry.type)))
  const stolen = player(before, MIRTA).inventory.find(i => i.origin === 'stolen')
  assert.ok(player(await room(), MIRTA).inventory.some(i => i.id === stolen.id))
  assert.ok(!JSON.stringify(guest).includes(stolen.id))
  assert.ok(!JSON.stringify(guest).includes('PersonalJusticeResolved'))
  await observed(guest.state_version, [stolen.id, 'PersonalJusticeResolved', ...searched.evidence])
  for (const text of searched.evidence) assert.ok(!JSON.stringify(guest).includes(text))
  assert.equal(expectStatus(await send('search-again', search), 400).code, 'GUARD_SEARCH_ALREADY_DONE')
  await server.restart()
  assert.deepEqual((await room()).guard_case, searched)
  assert.equal(expectStatus(await send('search', search)).idempotent_replay, true)

  const fine = answer(card, 'fine')
  expectStatus(await send('free', { ...fine, amount_cp: 0 }), 400)
  expectStatus(await send('foreign-pay', fine, MIRTA, GLEB), 403)
  assert.equal(option(searched, 'fine').cost_cp, searched.fine_cp)
  assert.equal(searched.fine_cp, 500)
  const payment = await once('pay', fine)
  assert.ok(payment.narration?.trim())
  assert.ok(!JSON.stringify(await room(GLEB)).includes(payment.narration))
  assert.doesNotMatch(JSON.stringify(payment.mechanics), /crime_ids|evidence_names|evidence_item_ids|currency_after/u)
  assert.equal(expectStatus(await send('pay', answer(card, 'surrender')), 409).code, 'IDEMPOTENCY_CONFLICT')
  await server.restart()
  assert.equal(expectStatus(await send('pay', fine)).idempotent_replay, true)
  const { state: final, events } = await verifyReplay()
  assert.equal(balance(final, MIRTA), wallet - searched.fine_cp)
  assert.equal(balance(final, GLEB), balance(before, GLEB))
  assert.deepEqual(crimes(final, MIRTA), [])
  assert.ok(!(await room()).guard_case)
  const receipts = events.filter(e => e.event_type === 'PersonalJusticeResolved')
  assert.deepEqual(receipts.map(e => e.payload.resolution), ['search', 'fine'])
  assert.equal(receipts[0].payload.evidence_count, 1)
  assert.equal(receipts[1].payload.paid_cp, searched.fine_cp)
})

test('У двоих два дела. Чужой ответ и платёж не закрывают дело второго игрока', { timeout }, async t => {
  const { room, state, send, once, card, catchThief, verifyReplay } = await campaign(t, 'JUSTICE-TWO')
  await once('explain', answer(card, 'explain', { explanation: 'Признаю свою вину.' }))
  assert.equal((await room()).guard_case.phase, 'wanted')
  const other = await catchThief(GLEB, 'astohan-mira', move(14, 8))
  assert.notEqual(other.key, card.key)
  const two = await state()
  assert.equal(crimes(two, MIRTA).length, 1)
  assert.equal(crimes(two, GLEB).length, 1)
  assert.equal(other.fine_cp, 500)
  const mine = (await room()).guard_case
  assert.equal(mine.key, card.key)
  assert.equal(mine.fine_cp, 500)
  expectStatus(await send('wrong-case', answer(other, 'fine')), [400, 403])
  await once('fine-mirta', answer(mine, 'fine'))
  const { state: paid } = await verifyReplay()
  assert.deepEqual(crimes(paid, MIRTA), [])
  assert.deepEqual(crimes(paid, GLEB), crimes(two, GLEB))
  assert.equal(balance(paid, MIRTA), 1500)
  assert.equal(balance(paid, GLEB), 2000)
  assert.equal((await room(GLEB)).guard_case.key, other.key)
  assert.ok(!(await room()).guard_case)
})

for (const success of [false, true]) {
  test(success ? 'Побег из заключения сохраняет исходное дело и усиливает личный розыск' : 'После сорванного побега можно отбыть срок без перемотки дня второго героя',
    { timeout }, async t => {
      const { server, room, state, send, once, card, verifyReplay } = await campaign(t,
        success ? 'COURT-ESCAPE' : 'COURT-JAIL', { escape: success ? 'max' : 'min', gold: 1 })
      assert.equal(option(card, 'fine').enabled, false)
      assert.equal(expectStatus(await send('poor', answer(card, 'fine')), 400).code, 'INSUFFICIENT_FUNDS')
      await once('jail', answer(card, 'surrender'))
      const jailed = await state()
      assert.equal(custody(jailed, MIRTA).until_minutes - custody(jailed, MIRTA).started_at_minutes, 1440)
      assert.ok(!custody(jailed, GLEB))
      await server.restart()
      const prison = (await room()).guard_case
      assert.equal(prison.phase, 'custody')
      assert.ok(option(prison, 'escape').enabled && option(prison, 'serve').enabled)
      assert.ok(!(await room(GLEB)).guard_case)
      assert.equal(expectStatus(await send('blocked', move(11, 5)), 400).code, 'HERO_IN_CUSTODY')
      expectStatus(await send('free-hero', move(9, 9), GLEB))
      const escape = answer(prison, 'escape')
      expectStatus(await send('foreign-escape', escape, MIRTA, GLEB), 403)
      await once('try', escape)
      const attempted = await state()
      if (success) {
        assert.ok(!custody(attempted, MIRTA))
        assert.deepEqual(crimes(attempted, MIRTA).map(c => c.kind), ['theft', 'defiance'])
      } else {
        assert.ok(custody(attempted, MIRTA).escape_attempted)
        assert.equal(option((await room()).guard_case, 'escape').enabled, false)
        assert.equal(expectStatus(await send('again', escape), 400).code, 'GUARD_ESCAPE_ALREADY_ATTEMPTED')
        await once('serve', answer(prison, 'serve'))
        const served = await state()
        assert.deepEqual(served.mechanics.world_time, attempted.mechanics.world_time)
        assert.deepEqual(crimes(served, MIRTA), [])
        assert.ok(!custody(served, MIRTA))
      }
      const { events, state: final } = await verifyReplay()
      const tries = events.filter(e => e.event_type === 'PersonalJusticeResolved' && e.payload.resolution === 'escape')
      assert.equal(tries.length, 1)
      assert.equal(tries[0].payload.success, success)
      assert.equal(balance(final, MIRTA), 100)
      assert.equal(balance(final, GLEB), 2000)
      assert.deepEqual(crimes(final, GLEB), [])
    })
}

for (const accepted of [true, false]) {
  test(accepted ? 'Бережки. Обыск пуст, взятка списывается один раз' : 'Штормберг. Ивара отвергает подкуп, ничего не списывает и не даёт повторить',
    { timeout }, async t => {
      const { state, send, once, card, room, verifyReplay } = await campaign(t, accepted ? 'TOWN-000' : 'COURT-BRIBE')
      await once('search', answer(card, 'search'))
      const searched = (await room()).guard_case
      assert.ok(searched.searched)
      assert.equal(option(searched, 'bribe').cost_cp, 250)
      assert.ok(searched.evidence.some(line => /не нашли/u.test(line)))
      const before = await state()
      const bribe = answer(card, 'bribe')
      await once('bribe', bribe)
      if (!accepted) {
        assert.equal(expectStatus(await send('again', bribe), 400).code, 'GUARD_BRIBE_ALREADY_ATTEMPTED')
      }
      const { state: final, events } = await verifyReplay()
      const receipts = events.filter(e => e.event_type === 'PersonalJusticeResolved')
      assert.equal(receipts.find(e => e.payload.resolution === 'search').payload.evidence_count, 0)
      const paid = receipts.filter(e => e.payload.resolution === 'bribe')
      assert.equal(paid.length, 1)
      assert.equal(paid[0].payload.success, accepted)
      assert.equal(balance(final, MIRTA), balance(before, MIRTA) - (accepted ? searched.bribe_cp : 0))
      assert.equal(balance(final, GLEB), 2000)
      assert.deepEqual(crimes(final, MIRTA).map(c => c.kind), accepted ? [] : ['theft', 'defiance'])
      assert.deepEqual(crimes(final, GLEB), [])
    })
}

test('Ручной побег. Кость относится к заключённому и его делу, результат и текст личные', { timeout }, async t => {
  const code = 'COURT-MANUAL'
  const { card, clients, state, room, once, verifyReplay } = await campaign(t, code)
  await once('custody', answer(card, 'surrender'))
  const prison = (await room()).guard_case
  assert.ok(option(prison, 'escape').enabled)
  const before = await state()
  const command = { actor_id: MIRTA, ...answer(prison, 'escape') }
  const route = '/api/campaigns/' + code + '/commands'
  const request = (key, fields = {}, client = clients.mirta) => client.post(route, { idempotency_key: key, command, ...fields })
  const observed = await observe(t, clients.gleb, code)
  const announced = expectStatus(await request('announce', { manual_roll: true }))
  assert.ok(announced.check?.check_id)
  assert.equal(announced.check.sides, 20)
  assert.equal(announced.check.visibility, 'specific_player')
  assert.equal(announced.check.difficulty, custody(before, MIRTA).escape_dc)
  assert.deepEqual((await state()).law, before.law)
  const roll = { campaignId: code, playerId: MIRTA, checkId: announced.check.check_id }
  expectStatus(await clients.gleb.post('/api/roll', roll), 403)
  const rolled = expectStatus(await clients.mirta.post('/api/roll', roll))
  const fields = { roll: { roll_id: rolled.roll_id } }
  expectStatus(await request('other-player', fields, clients.gleb), 403)
  const wrong = await request('other-case', { ...fields, command: { ...command, case_key: '0'.repeat(24) } })
  assert.equal(expectStatus(wrong, 400).code, 'ROLL_CONTEXT_MISMATCH')
  assert.deepEqual((await state()).law, before.law)
  const resolved = expectStatus(await request('apply', fields))
  const event = resolved.mechanics.find(e => e.event_type === 'PersonalJusticeResolved')
  assert.equal(event?.payload.total, rolled.total)
  assert.equal(event.payload.resolution, 'escape')
  assert.equal(event.payload.case_key, prison.key)
  assert.equal(event.payload.success, rolled.total >= announced.check.difficulty)
  assert.ok(resolved.narration?.trim())
  assert.equal(expectStatus(await request('apply', fields)).idempotent_replay, true)
  const other = await room(GLEB)
  assert.ok(!other.guard_case)
  const hiddenWords = [announced.narration, resolved.narration, rolled.roll_id, announced.check.check_id, 'PersonalJusticeResolved']
  await observed(other.state_version, hiddenWords)
  for (const hidden of hiddenWords) {
    assert.ok(!JSON.stringify(other).includes(hidden))
  }
  const { events } = await verifyReplay()
  const attempts = events.filter(e => e.event_type === 'PersonalJusticeResolved' && e.payload.resolution === 'escape')
  assert.equal(attempts.length, 1)
  assert.equal(attempts[0].visibility, 'specific_player')
  assert.deepEqual(attempts[0].target_ids, [MIRTA])
})

test('Естественное окончание срока. За минуту до выхода герой в камере, после скачка часов свободен', { timeout }, async t => {
  const code = 'COURT-TERM'
  const { admin, state, room, once, card, send, verifyReplay } = await campaign(t, code)
  await once('jail', answer(card, 'surrender'))
  const end = custody(await state(), MIRTA).until_minutes
  const advance = async amount => expectStatus(await sendCommand(admin, code, 'time-' + amount, {
    command_type: 'AdvanceTime', actor_id: GLEB, amount, unit: 'minute',
  }))
  await advance(1439)
  const prison = (await room()).guard_case
  assert.equal(prison.phase, 'custody')
  assert.equal(prison.remaining_minutes, 1)
  await advance(5)
  assert.ok(!(await room()).guard_case)
  expectStatus(await send('old-cell', answer(prison, 'escape')), 400)
  const { state: final } = await verifyReplay()
  assert.ok(!custody(final, MIRTA))
  assert.equal(final.law.crimes.find(c => c.actor_id === MIRTA).cleared_at_minutes, end)
  assert.equal(balance(final, MIRTA), 2000)
  assert.equal(balance(final, GLEB), 2000)
})

test('«Разрешаю обыск» в свободной заявке. Для второго игрока скрыты слова, ответ и итог проверки', { timeout }, async t => {
  const code = 'COURT-SEARCH'
  const { card, room, clients, server, verifyReplay } = await campaign(t, code)
  const observed = await observe(t, clients.gleb, code)
  const words = 'Разрешаю обыск'
  const ask = (action = words) => clients.mirta.post('/api/narrate', {
    campaign_id: code, actor_id: MIRTA, request_kind: 'action', action, idempotency_key: 'consent',
  })
  const result = expectStatus(await ask())
  const event = result.mechanics.find(e => e.event_type === 'PersonalJusticeResolved')
  assert.equal(event?.payload.resolution, 'search')
  assert.equal(event.payload.case_key, card.key)
  assert.equal(event.payload.evidence_count, 0)
  assert.ok(result.narration?.trim())
  assert.equal((await room()).guard_case.searched, true)
  const guest = await room(GLEB)
  const hidden = [words, result.narration, 'PersonalJusticeResolved']
  assert.ok(!guest.guard_case)
  for (const word of hidden) assert.ok(!JSON.stringify(guest).includes(word))
  await observed(guest.state_version, hidden)
  const replay = async () => {
    const again = expectStatus(await ask())
    assert.equal(again.idempotent_replay, true)
    assert.equal(again.narration, result.narration)
  }
  await replay()
  assert.equal(expectStatus(await ask('Плачу свой штраф'), 409).code, 'IDEMPOTENCY_CONFLICT')
  await server.restart()
  await replay()
  const { events, state } = await verifyReplay()
  assert.equal(events.filter(e => e.event_type === 'PersonalJusticeResolved').length, 1)
  assert.equal(balance(state, MIRTA), 2000)
})

for (const outcome of ['explain','fine','escape','serve','expiry']) {
  test('Штормберг. Личное слушание и перемещение по городу — ' + outcome, { timeout }, async t => {
    const cityCode = 'CITY-' + outcome.toUpperCase()
    const { server, room, state, send, once, card, verifyReplay, admin, clients } = await campaign(t,
      cityCode, { depart: true, escape: outcome === 'escape' ? 'max' : 'min' })
    assert.deepEqual(world(await state(), GLEB), point(1104,216))
    assert.ok(option(card,'hearing')?.enabled)
    const hearing = answer(card,'hearing')
    expectStatus(await send('foreign-hearing',hearing,MIRTA,GLEB),403)
    expectStatus(await send('forged-hearing',{...hearing,world:point(1104,215)}),400)
    if (outcome === 'fine') {
      const speak = () => clients.mirta.post('/api/narrate', {
        campaign_id: cityCode, actor_id: MIRTA, request_kind: 'action', action: 'Объяснюсь в суде.', idempotency_key: 'court',
      })
      const spoken = expectStatus(await speak())
      assert.equal(spoken.mechanics.find(e => e.event_type === 'PersonalJusticeResolved').payload.resolution, 'hearing')
      assert.equal(expectStatus(await speak()).idempotent_replay, true)
    } else await once('court',hearing)
    const court = await room()
    assert.equal(court.guard_case.venue,'court')
    assert.deepEqual(world(court),point(1084,194))
    assert.equal(court.guard_inquiry.escape_to,null)
    assert.ok(option(court.guard_case,'explain')?.enabled)
    assert.equal(option(court.guard_case,'hearing'),undefined)
    assert.equal(expectStatus(await send('court-walk',worldStep(1084,195)),400).code,'HERO_IN_COURT')
    await once('walk-while-court',worldStep(1104,215),GLEB)
    const other = await room(GLEB)
    assert.equal(other.guard_case,undefined)
    assert.equal(other.mechanics.city_justice,undefined)
    assert.deepEqual(world(other,GLEB),point(1104,215))
    if (outcome === 'explain' || outcome === 'fine') {
      await once('decision',answer(card,outcome,outcome === 'explain' ? {explanation:'Я признаю свою вину.'} : {}))
      assert.deepEqual(world(await room()),point(1084,201.65))
    } else {
      await once('custody',answer(card,'surrender'))
      const prison = await room()
      assert.equal(prison.guard_case.venue,'prison')
      assert.deepEqual(world(prison),point(1124,192.65))
      assert.equal(expectStatus(await send('locked-walk',worldStep(1124,193)),400).code,'HERO_IN_CUSTODY')
      await once('free-walk',worldStep(1104,214),GLEB)
      const trip = await clients.gleb.post('/api/narrate', {
        campaign_id: cityCode, actor_id: GLEB, request_kind: 'action', action: 'Идём на Пепельную заставу.', idempotency_key: 'trip',
      })
      assert.equal(expectStatus(trip,400).code,'CITY_JUSTICE_PENDING')
      await server.restart()
      assert.deepEqual(world(await room()),point(1124,192.65))
      const clock = (await state()).mechanics.world_time
      if (outcome === 'expiry') {
        expectStatus(await sendCommand(admin,cityCode,'expire',{command_type:'AdvanceTime',actor_id:GLEB,amount:1440,unit:'minute'}))
      } else {
        await once('escape',answer(prison.guard_case,'escape'))
        if (outcome === 'serve') {
          const caught = await room()
          assert.equal(caught.guard_case.venue,'prison')
          assert.deepEqual(world(caught),point(1124,192.65))
          await once('serve',answer(caught.guard_case,'serve'))
        }
        assert.deepEqual((await state()).mechanics.world_time,clock)
      }
      const free = await room()
      assert.deepEqual(world(free),point(1124,outcome === 'escape' ? 187 : 201.65))
      assert.equal(free.guard_case?.venue,undefined)
      assert.deepEqual(world(free,GLEB),point(1104,214))
      assert.ok(!custody(await state(),MIRTA))
      assert.equal((await room(GLEB)).guard_case,undefined)
    }
    const restored = await verifyReplay()
    assert.equal(restored.state.mechanics.city_justice,undefined)
  })
}
