import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createCampaignState, materializeCatalogItem } from './kit/fixtures.mjs'
import { city, cityState, destination } from './shared-world-spell-fixture.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const fountain = { x: 1099.5, z: 212.86 }
const cast = { command_type: 'CastSpell', actor_id: 'mirta', spell_id: 'fireball', world_to: fountain }
const code = 'CITY-STRIKE'
const timeout = runnerTimeout(90_000)

async function setup(t, configure = async () => {}, solo = false, dice = []) {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-street-combat-',
    dice: { rules: [...dice, { sides: 20, value: 'min' }, { sides: 6, value: 'min' }] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await cityState(code)
  state.players.push({ ...state.players[1], id: 'omar', character: 'Омар', x: 5 })
  state.partyMemberIds.push('omar')
  state.mechanics.positions.omar = { x: 5, y: 3, world: { location_id: city, x: 1104, z: 320 } }
  await configure(state)
  await createCampaign(admin, { code, state })
  const { client: owner } = await addPlayer(server, admin, code, { heroIds: ['mirta'] })
  const join = async id => (await addPlayer(server, admin, code, { heroIds: [id] })).client
  const guest = solo ? null : await join('runa')
  const far = solo ? null : await join('omar')
  const room = async who => expectStatus(await who.get('/api/rooms/' + code)).state
  const send = (key, command, who = owner) => sendCommand(who, code, key, command)
  return { server, admin, owner, guest, far, room, send, join }
}

const slots = state => state.mechanics.resources.mirta.spell_slots_3.current
const byType = (events, type) => events.filter(e => e.event_type === type)
const nils = 'astohan-stormberg-palace-0-resident-4'
const guard = 'astohan-stormberg-palace-0-resident-5'
const attack = { command_type: 'MakeAttack', actor_id: 'mirta', resident_id: nils, item_id: 'blade' }

function vote(client, decision, actor, choice, key) {
  return client.post(`/api/campaigns/${code}/party-decisions/${decision.id}/votes`, {
    actor_id: actor, option_id: choice, idempotency_key: key,
  })
}

async function propose(session, key, command) {
  const { guest, owner, far, room, send } = session
  const proposed = expectStatus(await send(key, command))
  const card = proposed.authoritative_state.agentInteraction
  assert.equal(card.scenarioHostility.npcId, 'world-assault')
  assert.equal(card.requiredVotes, 3)
  assert.equal(slots(proposed.authoritative_state), 2)
  assert.equal(proposed.authoritative_state.mechanics.combat.active, false)
  assert.equal(byType(proposed.mechanics, 'PartyDecisionOpened').length, 1)
  assert.equal(JSON.stringify(proposed).match(/world_assault_request/u)?.[0], undefined)
  for (const client of [guest, far]) {
    const view = await room(client)
    assert.equal(view.agentInteraction.id, card.id)
    assert.equal(JSON.stringify(view).match(/world_assault_request/u)?.[0], undefined)
    assert.equal(JSON.stringify(view.agentInteraction).match(/resident-\d|world_to|world_aim/u)?.[0], undefined)
  }
  expectStatus(await vote(owner, card, 'runa', 'accept', 'forged-vote'), 403)
  const partial = expectStatus(await vote(far, card, 'omar', 'accept', 'omar-vote'))
  assert.equal(partial.state.agentInteraction.status, 'open')
  assert.equal(partial.state.mechanics.combat.active, false)
  assert.equal(slots(await room(owner)), 2)
  return card
}

async function approve(session, key, command) {
  const card = await propose(session, key, command)
  const confirm = () => vote(session.guest, card, 'runa', 'accept', 'runa-vote')
  expectStatus(await confirm())
  expectStatus(await confirm())
  const active = await session.room(session.owner)
  const [detail] = outcomes(active)
  assert.equal(outcomes(active).length, 1)
  assert.match(detail, /Отряд одобрил нападение.*Начался бой/u)
  assert.match(detail, /Нильс/u)
  if (command === cast) {
    for (const name of ['Фрида', 'Густав', 'Олаф']) assert.ok(detail.includes(name), name)
    assert.match(detail, /8 урона/u)
  } else {
    assert.match(detail, /промах/u)
    assert.doesNotMatch(detail, /урона/u)
  }
  const nearby = outcomes(await session.room(session.guest))
  assert.equal(nearby.length, 1)
  assert.match(nearby[0], /Начался бой/u)
  assert.doesNotMatch(nearby[0], /Нильс|Фрида|Густав|Олаф|урона|промах/u)
  return active
}

test('Карман на прогулке требует согласия владельцев и не даёт второй добычи', { timeout }, async t => {
  const session = await setup(t, state => {
    Object.assign(state.mechanics.positions.mirta.world, { x: 1099.5, z: 214 })
  }, false, [{ sides:20, value:'max' }])
  const { guest, owner, send, server, room } = session
  const command = { command_type:'PickpocketNpc', actor_id:'mirta', npc_id:nils }
  expectStatus(await send('foreign-pocket', command, guest), 403)
  const card = await propose(session, 'street-pocket', command)
  assert.match(card.title, /карман/u)
  assert.equal(byType((await readJournal(server, code)).events, 'NpcPocketPicked').length, 0)
  const confirm = () => vote(guest, card, 'runa', 'accept', 'pocket-vote')
  expectStatus(await confirm())
  expectStatus(await confirm())
  assert.equal(expectStatus(await send('street-pocket',command)).idempotent_replay, true)
  assert.equal(expectStatus(await send('second-pocket',command),400).code,'PICKPOCKET_POCKET_EMPTY')
  assert.match(outcomes(await room(owner)).join(' '), /Кража удалась/u)
  assert.deepEqual(outcomes(await room(guest)), [])
  const { events } = await readJournal(server, code, { useSnapshots:false })
  assert.equal(byType(events,'NpcPocketPicked').length,1)
  assert.equal(byType(events,'CombatStarted').length,0)
})

function checkCombat(state) {
  const combat = state.mechanics.combat
  assert.equal(state.scene.location_id, city)
  assert.equal(combat.active, true)
  assert.equal(combat.world_origin.version, 1)
  assert.ok(combat.initiative.some(row => row.actor_id === 'mirta'))
  assert.ok(combat.initiative.some(row => state.enemies.some(e => e.id === row.actor_id)))
  assert.ok(!combat.initiative.some(row => row.actor_id === 'omar'))
  assert.equal(combat.action_economy.mirta.action, false)
  assert.equal(state.world_assault, undefined)
  assert.equal(state.mechanics.resident_vitals, undefined)
}

const outcomes = state => state.messages.filter(m => m.id.startsWith('street-outcome:')).map(m => m.text)

function checkRemote(state) {
  assert.deepEqual(outcomes(state), [])
  assert.equal(state.mechanics.combat.world_origin, undefined)
  assert.equal(JSON.stringify(state).match(/world_assault_request|astohan-stormberg-\w+-\d+-resident-\d+|world_origin/u)?.[0], undefined)
  if (state.mechanics.combat.active) assert.equal(state.worldBystander.z, 320)
  assert.ok(!state.worldResidents?.length)
  assert.ok(!state.worldScorches?.length)
  assert.ok(!state.battleLog?.some(e => e.worldWeapon || e.worldCast || e.worldHits))
  assert.equal(JSON.stringify(state).match(/"world_assault"|"resident_vitals"|"witness_ids"|ResidentDamaged|WorldAssaultStarted/u)?.[0], undefined)
}

async function streamedCombat(reader) {
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    assert.equal(done, false)
    const frames = (buffer + value).split(/\r?\n\r?\n/u)
    buffer = frames.pop()
    for (const frame of frames) {
      if (!/^event: room$/mu.test(frame)) continue
      const { state } = JSON.parse(frame.slice(frame.indexOf('data: ') + 6))
      if (state?.worldBystander || state?.mechanics?.combat?.active) return state
    }
  }
}

function fountainScene(state) {
  // Отряд на дороге к югу от фонтана. Шаг от стражи должен завершить бой.
  state.mechanics.positions.mirta.world.z = 238
  Object.assign(state.mechanics.positions.runa.world, { x: 1102, z: 239 })
  // Состав области остаётся прежним до последнего голоса.
  const { residents } = JSON.parse(readFileSync(new URL('../data/open-world-residents.json', import.meta.url)))
  const vitals = {}
  for (const r of residents) {
    if (r.route.length <= 1 || !r.route.some(p => Math.hypot(p.x - fountain.x, p.z - fountain.z) < 7 || Math.hypot(p.x - 1104, p.z - 224.5) < 7)) continue
    const max = r.role.startsWith('дозорн') ? 11 : 4
    vitals[r.id] = { hp: max - 1, max_hp: max, dead: false, world: { location_id: city, x: r.x, z: r.z } }
  }
  // Раненый дозорный у фонтана переживает удар и вступает в бой.
  vitals[guard] = { hp: 10, max_hp: 11, dead: false, world: { location_id: city, x: 1101, z: 211 } }
  state.mechanics.resident_vitals = vitals
}

test('Игрок вошёл после отхода. Разбор начала боя скрывает стражу, инициативу и центр сражения', { timeout }, async t => {
  const { owner, join, send, room } = await setup(t, fountainScene, true)
  const result = expectStatus(await send('single', cast))
  assert.equal(result.authoritative_state.mechanics.combat.active, true)
  const url = '/api/campaigns/' + code + '/turns/' + result.turn_id + '/explanation'
  const own = expectStatus(await owner.get(url))
  assert.ok(own.events.some(e => e.event_type === 'CombatStarted'))
  const { x, y } = result.authoritative_state.mechanics.positions.mirta
  const after = expectStatus(await send('leave', { command_type: 'MoveActor', actor_id: 'mirta', to: { x, y: y + 2 } }))
  assert.equal(after.authoritative_state.mechanics.combat.active, false)
  const far = await join('omar')
  const trace = expectStatus(await far.get(url))
  assert.equal(trace.turn_id, result.turn_id)
  assert.equal(JSON.stringify(trace).match(/world_origin|resident-\d|"initiative"|CombatStarted|world_assault_request/u)?.[0], undefined)
  checkRemote(await room(far))
})

test('Огненный шар у фонтана. Урон жителям, ответ стражи, переподключение и отход по той же улице', { timeout }, async t => {
  const session = await setup(t, fountainScene)
  const { server, owner, guest, far, room, send } = session
  const before = await readJournal(server, code)
  expectStatus(await send('foreign', cast, guest), 403)
  expectStatus(await send('forged', { ...cast, target_id: nils }), 400)
  expectStatus(await send('far', { ...cast, world_to: { x: 1104, z: 320 } }), 400)
  assert.deepEqual((await readJournal(server, code)).events, before.events)
  const stream = await far.fetch('/api/campaigns/' + code + '/stream', { signal: AbortSignal.timeout(runnerTimeout(20_000)) })
  assert.equal(stream.status, 200)
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  t.after(() => reader.cancel().catch(() => {}))
  const active = await approve(session, 'cast', cast)
  assert.equal(slots(active), 1)
  checkCombat(active)
  checkRemote(await streamedCombat(reader))
  await reader.cancel()
  assert.equal(expectStatus(await send('cast', cast)).idempotent_replay, true)
  assert.equal(expectStatus(await send('cast', { ...cast, world_to: destination }), 409).code, 'IDEMPOTENCY_CONFLICT')
  const { events, state } = await readJournal(server, code, { useSnapshots: false })
  for (const type of ['SpellCast', 'WorldAssaultStarted', 'CombatStarted']) assert.equal(byType(events, type).length, 1, type)
  const hits = byType(events, 'ResidentDamaged')
  const injured = new Set(hits.map(e => e.payload.target_id))
  assert.equal(injured.size, hits.length)
  // Три неподвижных поста и дозорный.
  assert.equal(hits.length, 4)
  for (const id of [nils, guard, 'astohan-stormberg-palace-0-resident-6', 'astohan-stormberg-palace-0-resident-8']) {
    assert.ok(injured.has(id), id)
  }
  assert.equal(state.enemies.find(e => e.id === guard).hp, 2)
  for (const { payload: hit } of hits) {
    assert.equal(hit.amount, 8)
    assert.equal(hit.damage_type, 'fire')
    assert.equal(hit.hp_after, Math.max(0, hit.hp_before - 8))
    assert.equal(state.mechanics.resident_vitals[hit.target_id].dead, hit.hp_after === 0)
    for (const type of ['NpcSavingThrowResolved', 'NpcAssaulted']) {
      assert.equal(byType(events, type).filter(e => e.payload.npc_id === hit.target_id).length, 1, type)
    }
  }
  assert.equal(slots(state), 1)
  await server.restart()
  const restored = await room(owner)
  checkCombat(restored)
  assert.deepEqual(outcomes(restored), outcomes(active))
  assert.equal(outcomes(await room(guest)).length, 1)
  assert.ok(restored.worldResidents.some(r => r.id === nils && r.dead))
  assert.ok(restored.battleLog.find(row => row.worldCast).worldHits.some(hit => hit.residentId === nils && hit.hp === 0))
  const { center, originCell, version } = state.mechanics.combat.world_origin
  assert.deepEqual(restored.mechanics.combat.world_origin, { center, originCell, version })
  assert.equal(expectStatus(await send('cast', cast)).idempotent_replay, true)
  checkRemote(await room(far))
  const { x, y } = restored.mechanics.positions.mirta
  const move = { command_type: 'MoveActor', actor_id: 'mirta', to: { x, y: y + 2 } }
  const after = expectStatus(await send('leave', move)).authoritative_state
  assert.equal(after.mechanics.combat.active, false)
  assert.equal(after.scene.location_id, city)
  assert.ok(after.mechanics.positions.mirta.world.z > 238)
  assert.equal(slots(after), 1)
  const distant = await room(far)
  checkRemote(distant)
  assert.deepEqual(distant.mechanics.positions.omar.world, before.state.mechanics.positions.omar.world)
  assert.ok(!distant.mechanics.combat.initiative?.length)
  assert.equal(expectStatus(await send('cast', cast)).idempotent_replay, true)
  checkRemote(await room(far))
  assert.ok((await room(guest)).worldResidents.some(r => r.id === nils && r.dead && r.hp === 0))
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.equal(byType(replay.events, 'WorldAssaultFinished').length, 1)
  assert.equal(byType(replay.events, 'CombatEnded')[0].payload.reason, 'party_retreated')
  assert.equal(replay.state.mechanics.resident_vitals[nils].dead, true)
  assert.equal(replay.state.mechanics.resident_vitals[guard].hp, 2)
  assert.deepEqual(replay.state.mechanics.positions.mirta.world, after.mechanics.positions.mirta.world)
})

test('Второй шар задевает новых прохожих. Отказ сохраняет действие, повторное согласие не перезапускает бой', { timeout }, async t => {
  const session = await setup(t, state => {
    fountainScene(state)
    state.players[1].inventory = [{ ...state.players[0].inventory[0], id: 'runa-pouch' }]
    state.mechanics.resources.runa = structuredClone(state.mechanics.resources.mirta)
  })
  const { admin, guest, owner, far, room, send, server } = session
  await approve(session, 'cast', cast)
  expectStatus(await send('end', { command_type: 'EndTurn', actor_id: 'mirta' }))
  const second = { command_type: 'CastSpell', spell_id: 'fireball', actor_id: 'runa', to: { x: 25, y: 24 } }
  // В бою цель задаётся клеткой. Отправка команды не должна создавать голос за чужого мага.
  const before = await readJournal(server, code)
  for (const [key, client] of [['admin-two', admin], ['other-two', owner]]) {
    assert.equal(expectStatus(await send(key, second, client), 403).code, 'ACTOR_FORBIDDEN')
  }
  assert.deepEqual((await readJournal(server, code)).events, before.events)
  const first = expectStatus(await send('decline-two', second, guest)).authoritative_state.agentInteraction
  const proposed = await readJournal(server, code)
  assert.deepEqual(proposed.state.agentInteraction.votes, { runa: 'accept' })
  assert.equal(expectStatus(await send('decline-two', second, admin), 403).code, 'ACTOR_FORBIDDEN')
  for (const actor of ['runa', 'mirta']) {
    assert.equal(expectStatus(await vote(admin, first, actor, 'accept', 'admin-vote-' + actor), 403).code, 'ACTOR_FORBIDDEN')
  }
  assert.deepEqual((await readJournal(server, code)).events, proposed.events)
  expectStatus(await vote(far, first, 'omar', 'accept', 'omar-decline'))
  expectStatus(await vote(owner, first, 'mirta', 'decline', 'mirta-decline'))
  const paused = await room(guest)
  assert.ok(!paused.agentInteraction)
  assert.equal(paused.mechanics.combat.action_economy.runa.action, true)
  assert.equal(paused.mechanics.resources.runa.spell_slots_3.current, 2)
  assert.equal(paused.messages.filter(m => m.text === 'Отряд решил не нападать.').length, 1)
  assert.equal(outcomes(paused).length, 1)
  const offer = expectStatus(await send('two', second, guest))
  const card = offer.authoritative_state.agentInteraction
  assert.notEqual(card.id, first.id)
  assert.equal(card.requiredVotes, 3)
  expectStatus(await vote(far, card, 'omar', 'accept', 'omar-two'))
  expectStatus(await vote(owner, card, 'mirta', 'accept', 'mirta-two'))
  expectStatus(await vote(owner, card, 'mirta', 'accept', 'mirta-two'))
  const { events, state } = await readJournal(server, code, { useSnapshots: false })
  assert.equal(byType(events, 'CombatStarted').length, 1)
  assert.equal(byType(events, 'WorldAssaultStarted').length, 1)
  assert.equal(byType(events, 'SpellCast').length, 2)
  assert.equal(state.mechanics.resources.runa.spell_slots_3.current, 1)
  assert.equal(state.mechanics.combat.action_economy.runa.action, false)
  const hits = byType(events, 'ResidentDamaged').filter(e => e.actor_id === 'runa')
  assert.equal(hits.length, 3)
  for (const { payload: hit } of hits) {
    assert.equal(hit.amount, 8)
    assert.equal(state.mechanics.resident_vitals[hit.target_id].hp, 0)
  }
  const lines = outcomes(await room(guest))
  assert.equal(lines.length, 2)
  assert.match(lines[1], /8 урона/u)
  for (const name of ['Стен', 'Аста', 'Юст']) assert.ok(lines[1].includes(name), name)
  assert.doesNotMatch(lines[1], /Начался бой|Нильс|Густав/u)
  checkRemote(await room(far))
})

test('Промах по жителю расходует действие и открывает бой. Подмена цели и чужой герой отклоняются', { timeout }, async t => {
  const session = await setup(t, async state => {
    Object.assign(state.mechanics.positions.mirta.world, { x: 1099.5, z: 214 })
    const blade = await materializeCatalogItem('srd_5_2_1:shortsword', { id: 'blade', quantity: 1 })
    state.players[0].inventory.push({ ...blade, equipped: true })
  })
  const { server, guest, far, room, send } = session
  const before = await readJournal(server, code)
  expectStatus(await send('foreign', attack, guest), 403)
  for (const [key, extra, reason] of [
    ['mixed', { target_id: 'runa' }, 'INVALID_ATTACK_TARGET'],
    ['fake', { resident_id: 'made-up' }, 'TARGET_NOT_FOUND'],
    ['far', { resident_id: 'astohan-stormberg-shop-37-resident-1' }, 'ATTACK_OUT_OF_RANGE'],
  ]) assert.equal(expectStatus(await send(key, { ...attack, ...extra }), 400).code, reason)
  assert.deepEqual((await readJournal(server, code)).events, before.events)
  const active = await approve(session, 'strike', attack)
  checkCombat(active)
  assert.ok(active.battleLog.some(e => e.worldWeapon && e.targetId === nils))
  assert.equal(expectStatus(await send('strike', attack)).idempotent_replay, true)
  const changed = await send('strike', { ...attack, resident_id: 'astohan-stormberg-palace-0-resident-6' })
  assert.equal(expectStatus(changed, 409).code, 'IDEMPOTENCY_CONFLICT')
  checkRemote(await room(far))
  const { events } = await readJournal(server, code, { useSnapshots: false })
  const strikes = byType(events, 'AttackResolved').filter(e => e.actor_id === 'mirta')
  assert.equal(strikes.length, 1)
  assert.equal(strikes[0].payload.hit, false)
  assert.equal(byType(events, 'ResidentDamaged').length, 0)
  assert.equal(byType(events, 'CombatStarted').length, 1)
  assert.equal(byType(events, 'NpcAssaulted').length, 1)
})

for (const [command_type, status, event] of [
  ['ReleaseCaptive', 'released', 'CaptiveReleased'],
  ['HandCaptiveToGuards', 'handed_over', 'CaptiveHandedOver'],
  ['ExecuteCaptive', 'dead', 'CaptiveExecuted'],
]) {
  test(`Теодор в плену. Торговля, разговор и пост после ${command_type}`, { timeout }, async t => {
    const vendor = 'astohan-stormberg-shop-38'
    const id = vendor + '-resident-0'
    // Снимок из браузера с Руной у стены лавки. Сохраняем исходную точность.
    const wallX = 1117.0500000000002
    const session = await setup(t, async state => {
      state.worldMap = { currentLocationId: city, locations: [{ id: city, name: 'Штормберг', kind: 'city', x: 1104, y: 224 }], routes: [] }
      for (const [i, name] of ['mirta', 'runa'].entries()) {
        const blade = await materializeCatalogItem('srd_5_2_1:shortsword', { id: 'blade-' + name, quantity: 1 })
        state.players[i].inventory.push({ ...blade, equipped: true })
        Object.assign(state.mechanics.positions[name].world, { x: i ? wallX : 1114.25, z: 235.44 })
      }
    }, false, [
      { actor: '^runa$', purpose: '^attack$', sides: 20, value: 'max' },
      { actor: '^runa$', sides: 6, value: 'max' },
    ])
    const { server, owner, guest, far, room, send } = session
    const base = '/api/campaigns/' + code
    let restoredX
    const availability = async (stage, available, suffix = '') => {
      await Promise.all([[owner, 'mirta'], [guest, 'runa']].map(async ([client, actor_id]) => {
        const key = stage + '-' + actor_id + suffix
        const shop = await client.get(base + '/merchants/' + vendor + '?actor_id=' + actor_id)
        const talk = await client.post(base + '/world-dialogue', {
          actor_id, resident_id: id, message: 'Вы здесь?', idempotency_key: key,
        })
        expectStatus(shop, available ? 200 : 409)
        expectStatus(talk, available ? 200 : 409)
        const nearby = await room(client)
        const position = nearby.mechanics.positions[actor_id].world
        assert.equal(position.location_id, city, key)
        assert.equal(position.floor ?? 0, 0, key)
        assert.equal(position.z, 235.44, key)
        if (actor_id === 'mirta') {
          assert.equal(position.x, 1114.25, key)
        } else {
          assert.ok(Math.abs(position.x - 1116.68) < 1e-8, key + ' x=' + position.x)
          restoredX ??= position.x
          assert.equal(position.x, restoredX, key)
        }
        if (!available) {
          const buy = {
            command_type: 'BuyItem', actor_id, merchant_id: vendor, stock_id: 'herbalism-kit',
            quantity: 1, expected_state_version: nearby.state_version,
          }
          const blocked = expectStatus(await send('buy-' + key, buy, client), 400)
          assert.ok(['NPC_UNAVAILABLE', 'MERCHANT_NOT_PRESENT'].includes(blocked.code), blocked.code)
          assert.equal((await room(client)).state_version, nearby.state_version)
        }
        assert.equal(nearby.worldUnavailableResidents?.includes(id) ?? false, !available, key)
        const profile = nearby.worldResidents?.find(r => r.id === id)
        if (!available) assert.equal(profile, undefined, key)
        if (stage === 'released') {
          assert.equal(profile?.hp, 1, key)
          assert.equal(profile.dead, false, key)
          assert.equal(profile.position.x, 1115.65, key)
          assert.equal(profile.position.z, 235.44, key)
        }
      }))
      const distant = await room(far)
      assert.ok(!distant.worldUnavailableResidents?.includes(id))
      assert.ok(!distant.worldResidents?.some(r => r.id === id))
    }
    await availability('before', true)
    const open = { ...attack, item_id: 'blade-mirta', resident_id: id }
    const declined = expectStatus(await send('ask', open)).authoritative_state.agentInteraction
    expectStatus(await vote(far, declined, 'omar', 'accept', 'first-yes'))
    const refuse = () => vote(guest, declined, 'runa', 'decline', 'no')
    expectStatus(await refuse())
    expectStatus(await refuse())
    const before = await readJournal(server, code)
    assert.equal(before.state.mechanics.positions.runa.world.x, wallX)
    assert.equal(byType(before.events, 'AttackResolved').length, 0)
    assert.equal(byType(before.events, 'CaptiveTaken').length, 0)
    await availability('declined', true)

    const card = await propose(session, 'open', open)
    expectStatus(await vote(guest, card, 'runa', 'accept', 'accept'))
    expectStatus(await send('end', { command_type: 'EndTurn', actor_id: 'mirta' }))
    const ko = { command_type: 'MakeAttack', actor_id: 'runa', target_id: id, item_id: 'blade-runa', knock_out: true }
    expectStatus(await send('ko', ko, guest))
    assert.equal(expectStatus(await send('ko', ko, guest)).idempotent_replay, true)
    const held = await readJournal(server, code, { useSnapshots: false })
    assert.equal(byType(held.events, 'WorldAssaultStarted')[0].payload.positions.runa.world.x, restoredX)
    assert.equal(held.state.mechanics.positions.runa.world.x, restoredX)
    const captive = held.state.captives.captives.find(row => row.npc_id === id)
    assert.equal(captive.status, 'held')
    assert.equal(captive.actor_id, id)
    const shown = (await room(owner)).captives.captives.find(row => row.id === captive.id)
    assert.equal(shown.name, 'Теодор, алхимик')
    assert.equal(shown.npc_id, id)
    assert.equal(held.state.mechanics.combat.active, false)
    assert.equal(held.state.mechanics.resident_vitals[id].hp, 1)
    await availability('held', false)
    const settle = { command_type, actor_id: 'mirta', captive_id: captive.id }
    expectStatus(await send('settle', settle))
    await availability(status, status === 'released')
    await server.restart()
    assert.equal(expectStatus(await send('settle', settle)).idempotent_replay, true)
    await availability(status, status === 'released', '-rejoin')
    const { events, state } = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(state.captives.captives.map(c => [c.id, c.status]), [[captive.id, status]])
    assert.equal(state.mechanics.resident_vitals[id].captive_status, status)
    assert.equal(state.mechanics.resident_vitals[id].dead, status === 'dead')
    assert.equal(state.mechanics.resident_vitals[id].hp, status === 'dead' ? 0 : 1)
    for (const type of ['CreatureKnockedOut', 'CaptiveTaken', 'CombatStarted', 'CombatEnded', event]) {
      assert.equal(byType(events, type).length, 1, type)
    }
  })
}

test('Старое пленение без записи ОЗ закрывает лавку по npc_id до освобождения', { timeout }, async t => {
  const vendor = 'astohan-stormberg-shop-38'
  const id = vendor + '-resident-0'
  const captive_id = 'captive:previous-record'
  const { owner, room, send, server } = await setup(t, state => {
    Object.assign(state.mechanics.positions.mirta.world, { x: 1114.25, z: 235.44 })
    state.captives = { schema_version: 1, captives: [{
      id: captive_id, npc_id: id, actor_id: id, name: 'Теодор, алхимик', status: 'held', location_id: city,
    }] }
  }, true)
  const path = '/api/campaigns/' + code + '/merchants/' + vendor + '?actor_id=mirta'
  expectStatus(await owner.get(path), 409)
  assert.ok((await room(owner)).worldUnavailableResidents.includes(id))
  const release = { command_type: 'ReleaseCaptive', actor_id: 'mirta', captive_id }
  expectStatus(await send('release', release))
  await server.restart()
  assert.equal(expectStatus(await send('release', release)).idempotent_replay, true)
  expectStatus(await owner.get(path))
  const restored = await room(owner)
  assert.ok(!restored.worldUnavailableResidents?.includes(id))
  assert.equal(restored.captives.captives.find(row => row.id === captive_id).status, 'released')
})

test('Пустой участок улицы. След от огня без нападения и инициативы', { timeout }, async t => {
  const { server, guest, far, room, send } = await setup(t)
  const empty = { ...cast, world_to: destination }
  expectStatus(await send('empty', empty))
  assert.equal(expectStatus(await send('empty', empty)).idempotent_replay, true)
  const { state, events } = await readJournal(server, code, { useSnapshots: false })
  assert.equal(slots(state), 1)
  assert.equal(state.mechanics.combat.active, false)
  for (const type of ['ResidentDamaged', 'NpcAssaulted', 'CombatStarted']) assert.equal(byType(events, type).length, 0, type)
  const nearby = await room(guest)
  assert.equal(nearby.worldScorches.length, 1)
  assert.equal(nearby.worldScorches[0].z, destination.z)
  checkRemote(await room(far))
})

test('Союзник у фонтана не согласился. Ни урона жителям, ни ячейки, ни боя', { timeout }, async t => {
  const session = await setup(t, state => {
    Object.assign(state.mechanics.positions.runa.world, { x: 1099.5, z: 214 })
  })
  const { server, guest } = session
  const card = await propose(session, 'ask', { ...cast, willing: true, spellConsentActors: ['runa'] })
  assert.match(card.description, /герои отряда/u)
  expectStatus(await vote(guest, card, 'runa', 'decline', 'decline'))
  const declined = await session.room(guest)
  assert.equal(declined.messages.filter(m => m.text === 'Отряд решил не нападать.').length, 1)
  assert.deepEqual(outcomes(declined), [])
  const { state, events } = await readJournal(server, code, { useSnapshots: false })
  assert.equal(slots(state), 2)
  assert.equal(state.mechanics.combat.active, false)
  for (const type of ['ResourceSpent', 'SpellCast', 'ResidentDamaged', 'NpcAssaulted', 'CombatStarted']) {
    assert.equal(byType(events, type).length, 0, type)
  }
})

test('Открытая позиция Ареса в радиусе взрыва требует решения отряда до списания ячейки', { timeout }, async t => {
  const { server, send } = await setup(t, async state => {
    const adventure = await createCampaignState({
      code, worldTemplateId: 'astohan-plains', rulesetId: 'dnd_5e_2014', campaignMode: 'adventure', players: state.players,
    })
    state.campaignConcept = adventure.campaignConcept
    const id = 'astohan-ares'
    state.enemies = [{ id, name: 'Арес', hp: 50, maxHp: 50, x: 7, y: 3 }]
    state.mechanics.positions[id] = { x: 7, y: 3, world: { location_id: city, ...fountain } }
  })
  const before = await readJournal(server, code)
  assert.equal(before.state.campaignConcept.arc.scenario_id, 'astohan-dragon-hunt')
  const result = await send('royal', cast)
  assert.equal(expectStatus(result, 400).code, 'SCENARIO_HOSTILITY_CONFIRMATION_REQUIRED')
  const after = await readJournal(server, code)
  assert.equal(slots(after.state), 2)
  assert.deepEqual(after.events, before.events)
})
