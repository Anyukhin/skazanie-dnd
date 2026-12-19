import assert from 'node:assert/strict'
import test from 'node:test'

import { buildCombatLabState, replayEvents, resolveCommand, serverCall } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const hero = 'hero-1'
const ally = 'hero-2'
const foe = 'enemy-zombie-1'
const action = (action_id, options) => ({ command_type: 'UseCombatAction', actor_id: hero, action_id, ...options })
const sense = action('divine-sense')
const ready = action('ready-action', { readied_trigger: 'enemy-approaches', readied_spell_id: 'magic-missile' })

async function arena(classId) {
  const state = await buildCombatLabState({
    mapId: 'forest-clearing',
    party: [{ source: 'class', classId, level: 12, x: 1, y: 4 }, { source: 'class', classId: 'fighter', level: 5, x: 1, y: 5 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:zombie', x: 4, y: 4 }],
  })
  assert.equal(state.ruleset_id, 'dnd_5e_2014')
  const order = [hero, foe, ally]
  Object.assign(state.mechanics.combat, {
    active: true, round: 1, active_index: 0,
    initiative: order.map(actor_id => ({ actor_id })),
    action_economy: Object.fromEntries(order.map(id => [id, { action: true, bonus_action: true, reaction: true }])),
  })
  return state
}

function expect(result, status = 200) {
  assert.equal(result.status, status, JSON.stringify({ code: result.body.code, error: result.body.error }))
  return result.body
}

async function campaign(t, code, state) {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-sense-ready-', env: { DND_COMBAT_TURN_TIMEOUT_MS: '3600000' } })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: { ...state, sessionCode: code } })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [hero] })
  const { client: other } = await addPlayer(server, admin, code, { heroIds: [ally], email: 'ally@sense-ready.test' })
  return {
    server, player, other,
    view: async (client = player) => expect(await client.get(`/api/rooms/${code}`)).state,
    send: (key, command, client = player) => sendCommand(client, code, key, command),
    say: (key, action) => player.post('/api/narrate', { campaign_id: code, actor_id: hero, action, request_kind: 'action', idempotency_key: key }),
  }
}

test('Божественное чувство передаёт тип и клетку только паладину, даже после переподключения', { timeout: runnerTimeout(90_000) }, async t => {
  const state = await arena('paladin')
  const { server, send, view, other } = await campaign(t, 'DIVINE-SENSE', state)
  expect(await send('foreign', sense, other), 403)
  const before = await view()
  assert.equal(before.mechanics.resources[hero].divine_sense.current, 3)
  assert.deepEqual(before.players[0].combatActions.filter(card => card.id.startsWith('ready')).map(card => card.id), ['ready-approach', 'ready-casting'])
  const used = expect(await send('sense', sense))
  assert.equal(expect(await send('sense', sense)).idempotent_replay, true)
  const after = await view()
  assert.equal(after.mechanics.resources[hero].divine_sense.current, 2)
  assert.equal(after.mechanics.combat.action_economy[hero].action, false)
  assert.equal(after.mechanics.combat.action_economy[hero].reaction, true)
  assert.deepEqual(after.divineSense, [{ type: 'undead', x: 4, y: 4 }])
  assert.match(after.messages.at(-1).text, /нежить.*4.*4/iu)
  assert.equal((await view(other)).divineSense, undefined)
  assert.ok(!(await view(other)).messages.some(message => message.id === after.messages.at(-1).id))
  assert.ok(!JSON.stringify(used.mechanics).includes('undead'))
  await server.restart()
  assert.deepEqual((await view()).divineSense, after.divineSense)
})

test('Божественное чувство без целей сообщает об этом, расходуя действие и один заряд', { timeout: runnerTimeout(90_000) }, async () => {
  const state = await arena('paladin')
  state.enemies[0].creature_type = 'humanoid'
  const used = await step(state, sense)
  const room = await serverCall('campaignStateForViewer', used.state, { role: 'player' }, hero)
  assert.deepEqual(room.divineSense, [])
  assert.match(room.messages.at(-1).text, /не ощущаете/iu)
  assert.equal(used.state.mechanics.resources[hero].divine_sense.current, 2)
  assert.equal(used.state.mechanics.combat.action_economy[hero].action, false)
  await assert.rejects(step(used.state, sense), { code: 'ACTION_SPENT' })
})

test('Карточки выбора условия и личная сводка не появляются в редакции 2024', { timeout: runnerTimeout(90_000) }, async () => {
  const state = await arena('paladin')
  Object.assign(state, { ruleset_id: 'srd_5_2_1', ruleset_version: '5.2.1', enabled_rule_packs: ['srd_5_2_1'] })
  const room = await serverCall('campaignStateForViewer', state, { role: 'player' }, hero)
  assert.deepEqual(room.players[0].combatActions.filter(card => card.id.startsWith('ready')).map(card => card.id), ['ready', 'ready-action'])
  assert.equal(room.divineSense, undefined)
  await assert.rejects(step(state, action('ready-approach')), { code: 'COMBAT_ACTION_NOT_AVAILABLE' })
})

test('Готовность через HTTP сохраняет выбранную магию, списывает ячейку один раз и удерживает концентрацию', { timeout: runnerTimeout(90_000) }, async t => {
  const state = await arena('wizard')
  const { server, send, view } = await campaign(t, 'READY-MAGIC', state)
  const before = await view()
  assert.ok(before.players[0].combatSpells.some(spell => spell.id === 'magic-missile'))
  for (const [id, command, code] of [
    ['missing', action('ready'), 'READIED_TRIGGER_UNKNOWN'],
    ['unexpected', { ...ready, readied_trigger: 'a-secret-event' }, 'READIED_TRIGGER_UNKNOWN'],
    ['unknown', { ...ready, readied_spell_id: 'invented' }, 'SPELL_NOT_AVAILABLE'],
    ['reaction', { ...ready, readied_spell_id: 'shield' }, 'READIED_SPELL_ACTION_ONLY'],
    ['area', { ...ready, readied_spell_id: 'fireball' }, 'READIED_POINT_SPELL_UNSUPPORTED'],
  ]) {
    assert.equal(expect(await send(id, command), 400).code, code)
  }
  assert.deepEqual((await view()).mechanics.resources[hero], before.mechanics.resources[hero])
  const prepared = expect(await send('prepare', ready))
  const paid = prepared.mechanics.find(event => event.event_type === 'ActionReadied').payload
  assert.equal(paid.spell_id, 'magic-missile')
  assert.equal(paid.trigger, 'enemy-approaches')
  assert.equal(expect(await send('prepare', ready)).idempotent_replay, true)
  assert.equal(expect(await send('prepare', { ...ready, readied_trigger: 'enemy-casts-spell' }), 409).code, 'IDEMPOTENCY_CONFLICT')
  await server.restart()
  const after = await view()
  assert.equal(after.mechanics.resources[hero].spell_slots_1.current, before.mechanics.resources[hero].spell_slots_1.current - 1)
  assert.equal(after.mechanics.combat.action_economy[hero].action, false)
  assert.equal(after.mechanics.combat.action_economy[hero].reaction, true)
  assert.equal(after.mechanics.combat.action_economy[hero].other_spell_cast_2014, true)
  assert.equal(after.mechanics.concentration[hero].effect_id, paid.effect_id)
})

test('Обе карточки готовности задают ровно одно условие и сохраняют оружие игрока', { timeout: runnerTimeout(90_000) }, async t => {
  const state = await arena('paladin')
  const { view, send } = await campaign(t, 'READY-BUTTONS', state)
  const cards = (await view()).players[0].combatActions
  const item_id = state.players[0].inventory.find(item => item.type === 'weapon' && item.equipped).id
  for (const [id, trigger] of [['ready-approach', 'enemy-approaches'], ['ready-casting', 'enemy-casts-spell']]) {
    const card = cards.find(card => card.id === id)
    assert.equal(card.requiresWeapon, true)
    assert.deepEqual(card.effect.triggers, [trigger])
    const command = action(card.id, { item_id })
    const result = id === 'ready-approach' ? expect(await send('approach', command)).mechanics : (await step(state, command)).events
    const readied = result.filter(event => event.event_type === 'ActionReadied')
    assert.equal(readied.length, 1)
    assert.equal(readied[0].payload.trigger, trigger)
    assert.equal(readied[0].payload.item_id, item_id)
  }
})

test('Свободная заявка на заготовку не выпускает заклинание немедленно', { timeout: runnerTimeout(90_000) }, async t => {
  const { say, view } = await campaign(t, 'READY-TEXT', await arena('wizard'))
  assert.equal(expect(await say('ambiguous', 'Готовлю Волшебную стрелу'), 400).code, 'READIED_ACTION_AMBIGUOUS')
  assert.equal((await view()).mechanics.resources[hero].spell_slots_1.current, 4)
  const result = expect(await say('ready-text', 'Готовлю Волшебную стрелу, когда враг начнёт колдовать'))
  const event = result.mechanics.find(entry => entry.event_type === 'ActionReadied')
  assert.equal(event?.payload.trigger, 'enemy-casts-spell')
  assert.equal(event?.payload.spell_id, 'magic-missile')
  assert.ok(!result.mechanics.some(entry => ['DamageApplied', 'SpellCast'].includes(entry.event_type)))
  assert.equal((await view()).mechanics.resources[hero].spell_slots_1.current, 3)
})

test('Паладин вправе лечить себя и тратит ровно недостающие хиты', { timeout: runnerTimeout(90_000) }, async t => {
  const state = await arena('paladin')
  state.players[0].hp -= 7
  const { say, view, send } = await campaign(t, 'LAY-ON-HANDS', state)
  const before = await view()
  assert.equal(expect(await send('full', action('lay-on-hands', { target_id: ally })), 400).code, 'HEALING_NOT_NEEDED')
  expect(await say('heal', 'Лечу себя наложением рук'))
  const after = await view()
  assert.equal(after.players[0].hp, before.players[0].hp + 7)
  assert.equal(after.mechanics.resources[hero].lay_on_hands.current, before.mechanics.resources[hero].lay_on_hands.current - 7)
  assert.equal(after.mechanics.combat.action_economy[hero].action, false)
})

test('Готовность не открывает окно на невидимого врага или при потраченной реакции', { timeout: runnerTimeout(90_000) }, async () => {
  const prepared = await step(await arena('paladin'), action('ready-approach'))
  const enemyTurn = await step(prepared.state, { command_type: 'EndTurn', actor_id: hero })
  for (const reason of ['invisible', 'reaction']) {
    const state = structuredClone(enemyTurn.state)
    if (reason === 'invisible') state.mechanics.conditions[foe] = [{ id: 'invisible' }]
    else state.mechanics.combat.action_economy[hero].reaction = false
    const moved = await step(state, { command_type: 'MoveActor', actor_id: foe, to: { x: 2, y: 4 }, path: [{ x: 3, y: 4 }, { x: 2, y: 4 }] })
    assert.equal(moved.pending, false, reason)
    assert.equal(moved.state.mechanics.combat.reaction_window, null)
  }
})

test('Если условие не наступило, ячейка не вернётся, а удержание закончится в начале хода', { timeout: runnerTimeout(90_000) }, async () => {
  let state = (await step(await arena('wizard'), { ...ready, slot_level: 2 })).state
  assert.equal(state.mechanics.resources[hero].spell_slots_2.current, 2)
  assert.equal(state.mechanics.resources[hero].spell_slots_1.current, 4)
  for (const actor_id of [hero, foe, ally]) state = (await step(state, { command_type: 'EndTurn', actor_id })).state
  assert.equal(state.mechanics.combat.readied[hero], undefined)
  assert.ok(!state.mechanics.concentration[hero])
  assert.equal(state.mechanics.resources[hero].spell_slots_2.current, 2)
})

test('Недееспособность прерывает удержание без возврата ячейки', { timeout: runnerTimeout(90_000) }, async () => {
  const prepared = await step(await arena('wizard'), ready)
  const lost = await step(prepared.state, { command_type: 'AddCondition', actor_id: hero, target_id: hero, condition: 'stunned' })
  assert.equal(lost.state.mechanics.combat.readied[hero], undefined)
  assert.ok(!lost.state.mechanics.concentration[hero])
  assert.equal(lost.state.mechanics.resources[hero].spell_slots_1.current, 3)
  assert.equal(lost.events.find(event => event.event_type === 'ReadiedActionExpired').payload.reason, 'concentration-lost')
})

test('Для ограничения магии бонусным действием важен ход заготовки, а не выпуска', { timeout: runnerTimeout(90_000) }, async () => {
  const state = await arena('wizard')
  const caster = state.players[0]
  caster.knownSpellIds.push('misty-step')
  caster.preparedSpellIds.push('misty-step')
  const bonus = { command_type: 'CastSpell', actor_id: hero, spell_id: 'misty-step', to: { x: 2, y: 4 } }
  const prepared = await step(state, ready)
  await assert.rejects(step(prepared.state, bonus), { code: 'BONUS_ACTION_SPELL_RESTRICTION' })
  const teleported = await step(state, bonus)
  await assert.rejects(step(teleported.state, ready), { code: 'BONUS_ACTION_SPELL_RESTRICTION' })
  const cantrip = await step(teleported.state, { ...ready, readied_spell_id: 'fire-bolt' })
  assert.equal(cantrip.state.mechanics.combat.readied[hero].spell_id, 'fire-bolt')
  assert.deepEqual(cantrip.state.mechanics.resources[hero], teleported.state.mechanics.resources[hero])
})

async function step(state, command) {
  const isNpcScheduler = state.enemies.some(enemy => enemy.id === command.actor_id)
  const result = await resolveCommand({ ...command, server_authoritative: true }, state, { context: { isAdmin: true, serverAuthoritativeCombat: true, isNpcScheduler }, fixed: 15 })
  assert.deepEqual(await replayEvents(state, result.events), result.state)
  return result
}

test('Божественное чувство истекает в конце следующего хода паладина', { timeout: runnerTimeout(90_000) }, async () => {
  let state = (await step(await arena('paladin'), sense)).state
  const active = () => state.mechanics.conditions[hero].some(entry => entry.id === 'divine-sense')
  for (const actor_id of [hero, foe, ally]) {
    state = (await step(state, { command_type: 'EndTurn', actor_id })).state
    assert.ok(active(), actor_id)
  }
  state = (await step(state, { command_type: 'EndTurn', actor_id: hero })).state
  assert.equal(active(), false)
})

test('При начале сотворения реакция предшествует магии противника, принятие и отказ возобновляют её один раз', { timeout: runnerTimeout(90_000) }, async () => {
  const mage = 'enemy-mage-1'
  const state = await buildCombatLabState({
    mapId: 'forest-clearing',
    party: [{ source: 'class', classId: 'paladin', level: 12, x: 1, y: 4 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:mage', x: 2, y: 4 }],
  })
  Object.assign(state.mechanics.combat, { active: true, round: 1, active_index: 0, initiative: [hero, mage].map(actor_id => ({ actor_id })) })
  const prepared = await step(state, action('ready-action', { readied_trigger: 'enemy-casts-spell' }))
  const enemyTurn = await step(prepared.state, { command_type: 'EndTurn', actor_id: hero })
  const trigger = await step(enemyTurn.state, { command_type: 'CastSpell', actor_id: mage, spell_id: 'magic-missile', target_id: hero, target_ids: [hero] })
  assert.equal(trigger.pending, true)
  assert.equal(trigger.state.players[0].hp, state.players[0].hp)
  assert.ok(!trigger.events.some(event => ['SpellCast', 'ResourceSpent', 'DamageApplied'].includes(event.event_type)))
  for (const choice of ['readied-attack', 'decline-reaction']) {
    const result = await step(trigger.state, action(choice))
    assert.equal(result.pending, false)
    assert.equal(result.events.filter(event => event.event_type === 'SpellCast').length, 1)
    assert.equal(result.state.players[0].hp, state.players[0].hp - 15)
    assert.equal(result.state.enemies[0].hp < state.enemies[0].hp, choice === 'readied-attack')
    assert.equal(result.state.mechanics.combat.action_economy[hero].reaction, choice === 'decline-reaction')
  }
})

for (const classId of ['wizard', 'paladin']) {
  test(`Готовность, ${classId} — подход прерывает ход, отказ сохраняет реакцию, выпуск тратит её один раз`, { timeout: runnerTimeout(90_000) }, async () => {
    const state = await arena(classId)
    const magic = classId === 'wizard'
    const command = magic ? ready : action('ready-action', { readied_trigger: ready.readied_trigger, item_id: state.players[0].inventory.find(item => item.equipped && item.type === 'weapon').id })
    const prepared = await step(state, command)
    const enemyTurn = await step(prepared.state, { command_type: 'EndTurn', actor_id: hero })
    const movement = { command_type: 'MoveActor', actor_id: foe, to: { x: 2, y: 4 }, path: [{ x: 3, y: 4 }, { x: 2, y: 4 }] }
    const trigger = await step(enemyTurn.state, movement)
    const reaction = magic ? 'readied-spell' : 'readied-attack'
    assert.equal(trigger.pending, true)
    assert.deepEqual(trigger.state.mechanics.combat.reaction_window.action_ids, [reaction])
    assert.equal(trigger.state.mechanics.combat.reaction_window.actor_id, hero)
    await assert.rejects(step(trigger.state, { command_type: 'EndTurn', actor_id: foe }), { code: 'COMBAT_REACTION_PENDING' })
    const declined = await step(trigger.state, action('decline-reaction'))
    assert.equal(declined.state.mechanics.combat.action_economy[hero].reaction, true)
    assert.equal(declined.state.enemies[0].hp, state.enemies[0].hp)
    const used = await step(trigger.state, action(reaction))
    assert.equal(used.pending, false)
    assert.equal(used.state.mechanics.combat.action_economy[hero].reaction, false)
    assert.equal(used.state.mechanics.combat.readied[hero], undefined)
    assert.ok(used.state.enemies[0].hp < state.enemies[0].hp)
    assert.deepEqual(used.state.mechanics.resources[hero], prepared.state.mechanics.resources[hero])
    assert.equal(used.events.filter(event => event.event_type === (magic ? 'SpellCast' : 'AttackResolved')).length, 1)
    await assert.rejects(step(used.state, action(reaction)), error => ['OUT_OF_TURN', 'REACTION_NOT_AVAILABLE', 'REACTION_SPENT'].includes(error.code))
  })
}
