import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCombatLabState, serverCall, tacticalMapFromLegacyCells } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

// Два обычных аккаунта. Ведущий готовит только стартовую расстановку из
// каталога. Все хиты, ресурсы, способности и инициатива приходят с сервера.
async function battle(t, code, firstClass, enemies, partnerAt = { x: 1, y: 5 }) {
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [firstClass, 'rogue'].map((classId, i) => ({ source: 'class', classId, level: 7, ...(i ? partnerAt : { x: 0, y: 0 }) })),
    enemies: enemies.map(([id, x, y]) => ({ monsterId: 'dnd_5e_2014:monster:' + id, x, y })),
  })
  assert.equal(state.ruleset_id, 'dnd_5e_2014')
  assert.deepEqual(state.enabled_rule_packs, ['dnd_5e_2014'])
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-enemy-decisions-',
    dice: { rules: [
      { actor: '^hero-1$', sides: 20, value: 19 },
      { actor: 'acolyte|cult-fanatic', sides: 20, value: 14 },
      { actor: '^hero-2$', sides: 20, value: 8 },
      { value: 1 },
    ] },
  })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
  const [first, second] = state.players.map(player => player.id)
  const { client: owner } = await addPlayer(server, admin, code, { heroIds: [first] })
  const { client: partner } = await addPlayer(server, admin, code, { heroIds: [second] })
  const room = async (client = owner) => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = async (key, command, status = 200, client = owner) =>
    expectStatus(await sendCommand(client, code, key, { actor_id: first, ...command }), status)
  await send('start', { command_type: 'StartCombat' })
  return { server, admin, first, second, owner, partner, room, send, enemies: state.enemies.map(enemy => enemy.id) }
}

// Подписываемся до команды. Начальный снимок и изменения присутствия не
// подменяют проверку того коммита, в котором изменился результат боя.
async function watchedCommand(server, code, clients, command) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), runnerTimeout(15_000))
  try {
    const streams = await Promise.all(clients.map(async client => {
      const response = await fetch(server.baseUrl + '/api/campaigns/' + code + '/stream', {
        headers: { Cookie: client.cookie, Accept: 'text/event-stream' }, signal: controller.signal,
      })
      assert.equal(response.status, 200)
      return response.body.pipeThrough(new TextDecoderStream())
    }))
    const result = await command()
    const frames = await Promise.all(streams.map(async stream => {
      let buffer = ''
      for await (const chunk of stream) {
        const messages = (buffer + chunk).split(/\r?\n\r?\n/u)
        buffer = messages.pop() ?? ''
        for (const message of messages) {
          if (!/^event: room$/mu.test(message)) continue
          const data = message.split(/\r?\n/u).filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
          const state = JSON.parse(data).state
          if (state?.state_version >= result.authoritative_state.state_version) return state
        }
      }
      assert.fail('Поток комнаты закрылся до события боя')
    }))
    return { result, frames }
  } finally {
    clearTimeout(timeout)
    controller.abort()
  }
}

async function checkUndisclosedTarget(client, code, actor_id, enemyId) {
  for (const command of [
    { command_type: 'MakeAttack' },
    { command_type: 'IdentifyEnemy' },
    { command_type: 'CastSpell', spell_id: 'magic-missile' },
    { command_type: 'UseCombatAction', action_id: 'shove' },
    { command_type: 'UseItem', item_id: 'missing-item' },
  ]) {
    const reject = async target_id => expectStatus(await sendCommand(client, code, command.command_type + target_id, { ...command, actor_id, target_id }), 400)
    const missing = await reject('no-such-enemy')
    const hidden = await reject(enemyId)
    assert.equal(hidden.code, missing.code, command.command_type)
    assert.equal(hidden.error, missing.error.replace('no-such-enemy', enemyId), command.command_type)
  }
}

test('туман скрывает врага у двух игроков в комнате, команде и открытом потоке до разведки', { timeout: runnerTimeout(40_000) }, async t => {
  const code = 'ENEMY-FOG'
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-enemy-fog-',
    dice: { rules: [{ actor: '^hero-1$', sides: 20, value: 20 }, { actor: '^hero-2$', sides: 20, value: 12 }, { value: 2 }] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [0, 4].map(y => ({ source: 'class', classId: 'fighter', level: 7, x: 0, y })),
    enemies: ['skeleton', 'goblin'].map((id, i) => ({ monsterId: 'dnd_5e_2014:monster:' + id, x: i ? 3 : 8, y: i ? 2 : 0 })),
  })
  const [hidden, known] = state.enemies
  const cells = Array.from({ length: 60 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10), type: 'floor', revealed: i % 10 < 7 }))
  Object.assign(state.scene, await tacticalMapFromLegacyCells(cells, { locationId: 'field' }))
  await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
  const clients = []
  for (const player of state.players) {
    const { client } = await addPlayer(server, admin, code, { heroIds: [player.id] })
    clients.push(client)
  }
  const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = async (key, command) => expectStatus(await sendCommand(clients[0], code, key, { actor_id: state.players[0].id, ...command }))
  const concealed = value => {
    for (const marker of [hidden.id, hidden.name]) assert.equal(JSON.stringify(value).includes(marker), false, marker)
  }
  for (const client of clients) concealed(await room(client))
  const start = await watchedCommand(server, code, clients, () => send('start', { command_type: 'StartCombat' }))
  concealed(start.result)
  for (const view of [...start.frames, ...await Promise.all(clients.map(room))]) {
    concealed(view)
    assert.deepEqual(view.enemies.map(enemy => enemy.id), [known.id])
    assert.ok(view.combatForecast.targets[known.id])
    assert.equal(view.mechanics.combat.initiative[view.mechanics.combat.active_index].actor_id, state.players[0].id)
  }
  assert.ok((await room(admin)).mechanics.combat.initiative.some(entry => entry.actor_id === hidden.id))
  await checkUndisclosedTarget(clients[0], code, state.players[0].id, hidden.id)
  assert.equal((await room(clients[0])).state_version, start.result.authoritative_state.state_version)
  const step = await watchedCommand(server, code, clients, () => send('move', { command_type: 'MoveActor', to: { x: 2, y: 0 } }))
  for (const view of [step.result.authoritative_state, ...step.frames, ...await Promise.all(clients.map(room))]) {
    assert.ok(view.enemies.some(enemy => enemy.id === hidden.id && enemy.x === 8))
    assert.ok(view.mechanics.combat.initiative.some(entry => entry.actor_id === hidden.id))
    if (view !== step.result.authoritative_state) assert.ok(view.combatForecast.targets[hidden.id])
  }
})

test('закрытого врага нельзя выбрать по угаданному идентификатору даже на открытой клетке', { timeout: runnerTimeout(30_000) }, async t => {
  const code = 'ENEMY-PRIVATE'
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-enemy-private-',
    dice: { rules: [{ actor: '^hero-1$', sides: 20, value: 20 }, { value: 2 }] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [{ source: 'class', classId: 'fighter', level: 7, x: 0, y: 0 }],
    enemies: ['skeleton', 'goblin'].map((id, i) => ({ monsterId: 'dnd_5e_2014:monster:' + id, x: i ? 0 : 1, y: i ? 1 : 0 })),
  })
  const [hidden, known] = state.enemies
  hidden.visibility = 'gm_only'
  const actor_id = state.players[0].id
  await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
  const { client } = await addPlayer(server, admin, code, { heroIds: [actor_id] })
  const start = expectStatus(await sendCommand(client, code, 'start', { command_type: 'StartCombat', actor_id }))
  await checkUndisclosedTarget(client, code, actor_id, hidden.id)
  const attack = targetId => ({ command_type: 'MakeAttack', actor_id, targetId })
  const refused = await sendCommand(client, code, 'strike', attack(hidden.id))
  const missing = await sendCommand(client, code, 'missing', attack('no-such-enemy'))
  assert.equal(refused.status, missing.status)
  assert.equal(refused.body.code, 'INVALID_ATTACK_TARGET')
  assert.equal(refused.body.error, missing.body.error)
  assert.equal(expectStatus(await client.get('/api/rooms/' + code)).state.state_version, start.authoritative_state.state_version)
  const accepted = expectStatus(await sendCommand(client, code, 'strike', attack(known.id)))
  assert.ok(accepted.mechanics.some(event => event.event_type === 'AttackResolved' && event.target_ids.includes(known.id)))
  const replay = expectStatus(await sendCommand(client, code, 'strike', attack(known.id)))
  assert.equal(replay.idempotent_replay, true)
  assert.equal(expectStatus(await sendCommand(client, code, 'strike', attack(hidden.id)), 409).code, 'IDEMPOTENCY_CONFLICT')
  const gm = expectStatus(await sendCommand(admin, code, 'gm-strike', { command_type: 'MakeAttack', actor_id, target_id: hidden.id }))
  assert.ok(gm.mechanics.some(event => event.event_type === 'AttackResolved' && event.target_ids.includes(hidden.id)))
  const journal = expectStatus(await client.get('/api/rooms/' + code)).state.messages
  assert.ok(journal.some(message => message.text.includes('неизвестное существо')))
  assert.ok(journal.every(message => !message.text.includes(hidden.name)))
})

test('волшебник узнаёт иммунитет только по своему попаданию и после перезапуска меняет стихию', { timeout: runnerTimeout(40_000) }, async t => {
  const code = 'OBSERVED-FIRE'
  const { server, first, second, owner, partner, room, send, enemies: [elemental] } =
    await battle(t, code, 'wizard', [['fire-elemental', 8, 4]])
  const plan = async () => {
    // Как в прохождении Асстохана, на входе только то, что видит игрок.
    const { command } = await serverCall('planHeroCombatCommand', await room(), first)
    const { server_authoritative: _authority, ...intent } = command
    return intent
  }
  const before = await room()
  assert.equal(before.enemies[0].damage_immunities, undefined)
  assert.equal(before.mechanics.combat.observed_immunities, undefined)
  const fire = await plan()
  assert.equal(fire.spell_id, 'fireball')
  assert.equal((await send('foreign', fire, 403, partner)).code, 'ACTOR_FORBIDDEN')
  assert.equal((await room()).state_version, before.state_version)
  const { result: cast, frames: [wizardFrame, partnerFrame] } = await watchedCommand(server, code, [owner, partner], () => send('first-cast', fire))
  const hit = cast.mechanics.find(event => event.event_type === 'DamageApplied' && event.target_ids.includes(elemental))
  assert.equal(hit?.payload.immune, true)
  assert.equal(hit.payload.raw_amount, undefined)
  assert.equal(hit.payload.applied_amount, 0)
  assert.equal((await send('first-cast', fire)).idempotent_replay, true)
  assert.equal((await send('first-cast', { command_type: 'EndTurn' }, 409)).code, 'IDEMPOTENCY_CONFLICT')
  await send('first-end', { command_type: 'EndTurn' })
  assert.equal((await room(partner)).mechanics.combat.observed_immunities, undefined)
  await send('second-end', { command_type: 'EndTurn', actor_id: second }, 200, partner)
  const journal = await readJournal(server, code)
  assert.ok(journal.events.find(e => e.event_id === hit.event_id).payload.raw_amount > 0)
  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state, journal.state)
  assert.equal(replay.events.filter(e => e.event_type === 'SpellCast' && e.actor_id === first).length, 1)
  const next = await plan()
  assert.equal(next.spell_id, 'magic-missile', 'ещё одна огненная атака заведомо бесполезна')
  const after = await room()
  for (const view of [cast.authoritative_state, wizardFrame, after]) {
    assert.deepEqual(view.mechanics.combat.observed_immunities, [{ actor_id: first, target_id: elemental, damage_type: 'fire' }])
  }
  assert.equal(partnerFrame.mechanics.combat.observed_immunities, undefined)
  assert.equal(after.enemies[0].damage_immunities, undefined)
  assert.equal(after.mechanics.resources[first].spell_slots_3.current, before.mechanics.resources[first].spell_slots_3.current - 1)
  const missile = await send('second-cast', next)
  assert.ok(missile.mechanics.some(e => e.event_type === 'DamageApplied' && e.payload.damage_type === 'force' && e.payload.applied_amount > 0))
})

for (const x of [2, 5]) test(`послушник в ${(x - 1) * 5} футах лечит союзника, запас ячеек известен только ведущему`, { timeout: runnerTimeout(40_000) }, async t => {
  const code = 'ACOLYTE-HELP-' + x
  const { server, admin, second, owner, partner, room, send, enemies: [goblin, acolyte] } =
    await battle(t, code, 'fighter', [['goblin', 1, 0], ['acolyte', x, 0]])
  const forged = { command_type: 'CastSpell', spell_id: 'cure-wounds', actor_id: acolyte, target_id: goblin }
  assert.equal((await send('forged', forged, 403)).code, 'ACTOR_FORBIDDEN')
  await send('injury', { command_type: 'MakeAttack', target_id: goblin })
  const end = { command_type: 'EndTurn' }
  const { result: ended, frames } = await watchedCommand(server, code, [owner, partner], () => send('end', end))
  assert.equal((await send('end', end)).idempotent_replay, true)
  const view = await room()
  assert.equal(view.mechanics.combat.initiative[view.mechanics.combat.active_index].actor_id, second)
  assert.ok(view.enemies.every(enemy => !enemy.spellcasting && !enemy.armor && !enemy.hp))
  const journal = await readJournal(server, code, { useSnapshots: false })
  const actions = journal.events.filter(e => e.actor_id === acolyte)
  assert.deepEqual(actions.filter(e => ['ActorMoved', 'SpellCast', 'HealingApplied', 'TurnEnded'].includes(e.event_type)).map(e => e.event_type),
    [...(x === 2 ? [] : ['ActorMoved']), 'SpellCast', 'HealingApplied', 'TurnEnded'])
  const heal = actions.find(e => e.event_type === 'HealingApplied')
  assert.equal(heal.payload.spell_id, 'cure-wounds')
  assert.deepEqual(heal.target_ids, [goblin])
  assert.ok(heal.payload.applied_amount > 0)
  assert.equal(actions.filter(e => e.event_type === 'ResourceSpent' && e.payload.resource === 'spell_slots_1').length, 1)
  const slots = journal.state.mechanics.resources[acolyte].spell_slots_1
  assert.equal(slots.current, slots.max - 1)
  assert.deepEqual((await room(admin)).mechanics.resources[acolyte].spell_slots_1, slots)
  for (const state of [view, await room(partner), ended.authoritative_state, ...frames]) {
    assert.equal(state.mechanics.resources[acolyte]?.spell_slots_1, undefined)
  }
  const spent = ended.mechanics.find(e => e.event_type === 'ResourceSpent' && e.actor_id === acolyte)
  assert.deepEqual(spent.payload, { resource: 'spell_slots_1', amount: 1 })
  const publicHeal = ended.mechanics.find(e => e.event_id === heal.event_id)
  assert.equal(publicHeal.payload.spell_id, 'cure-wounds')
  assert.equal(publicHeal.payload.amount, undefined)
})

test('та же расстановка без ранения — прислужник благословляет обоих бойцов вместо лечения', { timeout: runnerTimeout(30_000) }, async t => {
  const code = 'ACOLYTE-BLESS'
  const { server, send, enemies: [goblin, acolyte] } =
    await battle(t, code, 'fighter', [['goblin', 1, 0], ['acolyte', 5, 0]])
  await send('end', { command_type: 'EndTurn' })
  const { state, events } = await readJournal(server, code, { useSnapshots: false })
  const cast = events.find(e => e.event_type === 'SpellCast' && e.actor_id === acolyte)
  assert.equal(cast?.payload.spell_id, 'bless')
  assert.deepEqual(new Set(cast.target_ids), new Set([goblin, acolyte]))
  assert.ok(state.mechanics.concentration[acolyte])
  for (const id of [goblin, acolyte]) {
    assert.ok(state.mechanics.conditions[id].some(c => c.id === 'bless-d4' && c.source_actor === acolyte))
  }
  assert.equal(state.mechanics.resources[acolyte].spell_slots_1.current, 2)
})

test('фанатик удерживает первого героя, не обрывая концентрацию для приказа второму', { timeout: runnerTimeout(40_000) }, async t => {
  const code = 'FANATIC-CONTROL'
  const { server, first, second, partner, send, enemies: [fanatic] } =
    await battle(t, code, 'fighter', [['cult-fanatic', 2, 5]])
  await send('round-1', { command_type: 'EndTurn' })
  const held = await readJournal(server, code)
  const hold = held.events.find(e => e.event_type === 'SpellCast' && e.actor_id === fanatic)
  assert.equal(hold?.payload.spell_id, 'hold-person')
  assert.deepEqual(hold.target_ids, [second])
  assert.ok(held.state.mechanics.conditions[second].some(c => c.id === 'paralyzed'))
  const combat = held.state.mechanics.combat
  if (combat.initiative[combat.active_index].actor_id === second) {
    await send('held-end', { command_type: 'EndTurn', actor_id: second }, 200, partner)
  }
  await send('round-2', { command_type: 'EndTurn' })
  const { state, events } = await readJournal(server, code, { useSnapshots: false })
  const order = events.find(e => e.event_type === 'SpellCast' && e.payload.spell_id === 'command')
  assert.equal(order?.actor_id, fanatic)
  assert.deepEqual(order.target_ids, [first])
  assert.equal(order.payload.spell_option, 'halt')
  assert.deepEqual(state.mechanics.concentration[fanatic], held.state.mechanics.concentration[fanatic])
  assert.equal(state.mechanics.resources[fanatic].spell_slots_2.current, 2)
  assert.equal(state.mechanics.resources[fanatic].spell_slots_1.current, 3)
})

for (const corner of [false, true]) test(`автотактика плута после удара — ${corner ? 'без прохода не тратит бонус' : 'отходит, затем делает шаг'}`, { timeout: runnerTimeout(30_000) }, async t => {
  const code = corner ? 'ROGUE-CORNER' : 'ROGUE-STEP'
  // В углу единственный свободный выход занимает второй герой.
  const { first, room, send, enemies: [ogre] } = await battle(t, code, 'rogue',
    [corner ? ['ogre', 1, 0] : ['ogre', 3, 2]], corner ? { x: 0, y: 1 } : undefined)
  const to = corner ? { x: 0, y: 0 } : { x: 2, y: 2 }
  if (!corner) await send('move', { command_type: 'MoveActor', to })
  // Из центра соседней клетки до крупного огра чуть больше пяти футов.
  const attack = { command_type: 'MakeAttack', target_id: ogre }
  assert.equal((await send('too-far', attack, 400)).code, 'TARGET_OUT_OF_RANGE')
  await send('close', { command_type: 'MoveActor', to, combat_point: { x: to.x * 1.524 + 0.3, z: to.y * 1.524 } })
  await send('strike', attack)
  const plan = async () => (await serverCall('planHeroCombatCommand', await room(), first)).command
  const step = await plan()
  if (corner) {
    assert.equal(step.command_type, 'EndTurn')
    assert.equal((await room()).mechanics.combat.action_economy[first].bonus_action, true)
    return
  }
  assert.equal(step.action_id, 'cunning-disengage')
  await send('disengage', { command_type: step.command_type, action_id: step.action_id })
  const move = await plan()
  assert.equal(move.command_type, 'MoveActor')
  const moved = await send('step', { command_type: move.command_type, to: move.to })
  assert.ok(moved.mechanics.some(e => e.event_type === 'ActorMoved' && e.actor_id === first))
  assert.ok(!moved.mechanics.some(e => e.event_type === 'ReactionWindowOpened' || e.event_type === 'AttackResolved'))
  assert.equal(moved.authoritative_state.mechanics.combat.action_economy[first].bonus_action, false)
  assert.equal((await plan()).command_type, 'EndTurn')
})

test('при тех же бросках скелет меняет цель из-за колонны на линии выстрела', { timeout: runnerTimeout(45_000) }, async t => {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-archery-',
    dice: { rules: [{ actor: '^hero-1$', sides: 20, value: 19 }, { actor: '^hero-2$', sides: 20, value: 8 }, { sides: 20, value: 16 }, { value: 3 }] },
  })
  const { client: admin } = await setupAdmin(server)
  for (const covered of [false, true]) {
    const code = covered ? 'ARCHER-COVER' : 'ARCHER-OPEN'
    const state = await buildCombatLabState({
      mapId: 'open-courtyard',
      party: [0, 4].map(y => ({ source: 'class', classId: 'fighter', level: 7, x: 0, y })),
      enemies: [{ monsterId: 'dnd_5e_2014:monster:skeleton', x: 9, y: 2 }],
    })
    const [first, second] = state.players.map(player => player.id)
    const archer = state.enemies[0].id
    const cells = Array.from({ length: 60 }, (_, i) => ({
      x: i % 10, y: Math.floor(i / 10), type: 'floor', revealed: true, ...(i === 13 && covered ? { feature: 'pillar' } : {}),
    }))
    Object.assign(state.scene, await tacticalMapFromLegacyCells(cells, { locationId: 'archery' }))
    await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
    const { client } = await addPlayer(server, admin, code, { heroIds: [first] })
    const { client: partner } = await addPlayer(server, admin, code, { heroIds: [second] })
    expectStatus(await sendCommand(client, code, 'start', { command_type: 'StartCombat', actor_id: first }))
    const end = expectStatus(await sendCommand(client, code, 'end', { command_type: 'EndTurn', actor_id: first }))
    const shot = end.mechanics.find(e => e.actor_id === archer && e.event_type === 'AttackResolved')
    assert.deepEqual(shot?.target_ids, [covered ? second : first])
    assert.equal(shot.payload.hit, true)
    const other = expectStatus(await partner.get('/api/rooms/' + code)).state
    for (const view of [end.authoritative_state, other]) {
      const lost = view.players.map(player => player.maxHp - player.hp)
      assert.deepEqual(lost, covered ? [0, 5] : [5, 0])
    }
  }
})

test('гончая оценивает конус после сближения и не задевает гоблина за спиной цели', { timeout: runnerTimeout(45_000) }, async t => {
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-friendly-fire-',
    dice: { rules: [{ actor: 'hero-', sides: 20, value: 19 }, { actor: 'hell-hound', sides: 20, value: 16 }, { value: 3 }] },
  })
  const { client: admin } = await setupAdmin(server)
  for (const ally of [true, false]) {
    const code = ally ? 'HOUND-ALLY' : 'HOUND-ALONE'
    const state = await buildCombatLabState({
      mapId: 'open-courtyard',
      party: [{ source: 'class', classId: 'fighter', level: 7, x: 2, y: 2 }],
      enemies: [
        { monsterId: 'dnd_5e_2014:monster:hell-hound', x: 7, y: 2 },
        ...(ally ? [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 1, y: 2 }] : []),
      ],
    })
    const hero = state.players[0].id
    const hound = state.enemies[0].id
    await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
    const { client } = await addPlayer(server, admin, code, { heroIds: [hero] })
    expectStatus(await sendCommand(client, code, 'start', { command_type: 'StartCombat', actor_id: hero }))
    expectStatus(await sendCommand(client, code, 'end', { command_type: 'EndTurn', actor_id: hero }))
    const { events } = await readJournal(server, code)
    const turn = events.filter(e => e.actor_id === hound)
    const used = turn.filter(e => ['ActorMoved', 'CombatActionUsed', 'AttackResolved'].includes(e.event_type))
    assert.deepEqual(used.map(e => e.event_type), ['ActorMoved', ally ? 'AttackResolved' : 'CombatActionUsed'])
    assert.equal(used[1].payload.action_id, ally ? 'bite' : 'fire-breath')
    assert.deepEqual(used[1].target_ids, [hero])
    assert.ok(turn.some(e => e.event_type === 'DamageApplied' && e.payload.applied_amount > 0))
  }
})

test('после наблюдаемого иммунитета и перезарядки гончая меняет позицию и цель дыхания', { timeout: runnerTimeout(45_000) }, async t => {
  const code = 'OBSERVED-BREATH'
  const state = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [{ source: 'class', classId: 'fighter', level: 7, x: 3, y: 4 }],
    enemies: [
      { monsterId: 'dnd_5e_2014:monster:hell-hound', x: 7, y: 2 },
      { monsterId: 'dnd_5e_2014:monster:fire-elemental', x: 4, y: 2 },
    ],
  })
  const hero = state.players[0].id
  const [hound, elemental] = state.enemies.map(enemy => enemy.id)
  // Контроль поведения NPC. Обе карточки из MM14, включая иммунитет и
  // перезарядку. Задаём только сторону и владельца призыва, без проверки
  // доступности самого заклинания призыва.
  state.actors.push({ ...state.enemies.pop(), kind: 'summon', faction: 'party', ownerId: hero })
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-observed-breath-',
    dice: { rules: [{ actor: '^hero-1$', sides: 20, value: 19 }, { sides: 20, value: 13 }, { sides: 6, value: 6 }, { value: 3 }] },
  })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
  const { client } = await addPlayer(server, admin, code, { heroIds: [hero] })
  const send = async (key, command) => expectStatus(await sendCommand(client, code, key, command))
  const start = await send('start', { command_type: 'StartCombat', actor_id: hero })
  assert.deepEqual(start.authoritative_state.mechanics.combat.initiative.map(entry => entry.actor_id), [hero, elemental, hound])
  const end = actor_id => ({ command_type: 'EndTurn', actor_id })
  await send('hero-1', end(hero))
  const first = await send('elemental-1', end(elemental))
  const breath = first.mechanics.find(event => event.event_type === 'DamageApplied' && event.actor_id === hound)
  assert.deepEqual(breath.target_ids, [elemental])
  assert.equal(breath.payload.immune, true)
  assert.equal(breath.payload.applied_amount, 0)
  assert.equal(first.authoritative_state.mechanics.combat.observed_immunities, undefined, 'мысли противника закрыты')
  assert.equal((await send('elemental-1', end(elemental))).idempotent_replay, true)
  const one = await readJournal(server, code)
  await server.restart()
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state, one.state)
  await send('hero-2', end(hero))
  await send('elemental-2', end(elemental))
  const { events } = await readJournal(server, code, { useSnapshots: false })
  const actions = events.filter(event => event.actor_id === hound)
  assert.equal(actions.filter(e => e.event_type === 'MonsterAbilityRecharged' && e.payload.action_id === 'fire-breath').length, 1)
  const breaths = actions.filter(e => e.event_type === 'CombatActionUsed' && e.payload.action_id === 'fire-breath')
  assert.deepEqual(breaths.map(e => e.target_ids), [[elemental], [hero]])
  const moved = actions.findIndex(e => e.event_type === 'ActorMoved')
  assert.ok(moved > actions.indexOf(breaths[0]) && moved < actions.indexOf(breaths[1]))
  const hits = actions.filter(e => e.event_type === 'DamageApplied')
  assert.deepEqual(hits.map(e => [e.target_ids[0], e.payload.immune, e.payload.applied_amount]), [[elemental, true, 0], [hero, false, 18]])
})
