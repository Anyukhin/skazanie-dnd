import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { buildCombatLabState, replayEvents, resolveCommand } from './kit/fixtures.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const attack = { command_type: 'MakeAttack', actor_id: 'hero', target_id: 'wolf' }
const grapple = { ...attack, command_type: 'UseCombatAction', action_id: 'grapple' }
const shove = { ...grapple, action_id: 'shove' }
const economy = state => state.mechanics.combat.action_economy.hero

async function battle(code, level = 7) {
  const lab = await buildCombatLabState({
    mapId: 'open-courtyard', party: [{ source: 'class', classId: 'paladin', level, x: 1, y: 1 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:wolf', x: 2, y: 1 }],
  })
  const positions = { hero: { x: 1, y: 1 }, ally: { x: 4, y: 1 }, wolf: { x: 2, y: 1 } }
  const players = ['hero', 'ally'].map(id => ({
    id, character: id, characterClass: 'paladin', level, hp: 40, maxHp: 40, armor: 16, speed: 30, inventory: [],
    abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, ...positions[id],
  }))
  const initiative = ['hero', 'wolf', 'ally'].map((actor_id, index) => ({ actor_id, total: 20 - index * 5 }))
  const action_economy = Object.fromEntries(initiative.map(({ actor_id }) => [
    actor_id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
  ]))
  return {
    sessionCode: code, partyMemberIds: ['hero', 'ally'], activePlayerId: 'hero', players,
    enemies: [{ ...lab.enemies[0], id: 'wolf', name: 'Волк', ...positions.wolf, hp: 100, maxHp: 100 }],
    scene: { title: 'Площадь', location: 'Площадь', turn: 1,
      cells: Array.from({ length: 30 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10), type: 'floor', revealed: true })) },
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', enabled_rule_packs: ['dnd_5e_2014'], engine_mode: 'enforce',
    mechanics: { positions, combat: { active: true, active_index: 0, round: 1, initiative, action_economy } },
  }
}

test('2014 · захват и толчок заменяют по атаке паладина. Отказ, права, повтор и replay не дают третью атаку', { timeout: runnerTimeout(90_000) }, async t => {
  const dice = { rules: [{ actor: '^hero$', sides: 20, value: 18 }, { value: 3 }] }
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  const code = 'ATTACK-REPLACE'
  await createCampaign(admin, { code, state: await battle(code) })
  const { client: hero } = await addPlayer(server, admin, code, { heroIds: ['hero'] })
  const { client: ally } = await addPlayer(server, admin, code, { heroIds: ['ally'] })
  const room = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = (id, command) => sendCommand(hero, code, id, command)
  expectStatus(await sendCommand(ally, code, 'wrong-owner', grapple), 403)
  const before = await room(hero)
  expectStatus(await send('too-far', { ...grapple, target_id: 'ally' }), 400)
  assert.deepEqual(economy(await room(hero)), economy(before))
  expectStatus(await send('hold', grapple))
  const first = await room(hero)
  assert.equal(economy(first).action, false)
  assert.equal(economy(first).attacks_used, 1)
  assert.equal(economy(first).attacks_allowed, 2)
  assert.equal(economy(first).bonus_action, true)
  assert.equal(economy(first).reaction, true)
  assert.ok(first.mechanics.conditions.wolf.some(c => c.id === 'grappled'))
  expectStatus(await send('hold', grapple))
  expectStatus(await send('hold', shove), 409)
  assert.equal(expectStatus(await send('dash', { ...grapple, action_id: 'dash', target_id: 'hero' }), 400).code, 'ACTION_SPENT')
  assert.deepEqual(economy(await room(hero)), economy(first))
  expectStatus(await send('knock', shove))
  for (const client of [hero, ally]) {
    const view = await room(client)
    assert.ok(view.mechanics.conditions.wolf.some(c => c.id === 'prone'))
    assert.equal(view.players.find(p => p.id === (client === hero ? 'ally' : 'hero')).reactionModes, undefined)
  }
  assert.equal(economy(await room(hero)).attacks_used, 2)
  for (const [i, command] of [attack, grapple, shove].entries()) {
    assert.equal(expectStatus(await send('spent-' + i, command), 400).code, 'ACTION_SPENT')
  }
  const journal = await readJournal(server, code)
  assert.deepEqual(journal.events.filter(e => e.event_type === 'CombatActionUsed').map(e => e.payload.action_id), ['grapple', 'shove'])
  await server.restart()
  const restored = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(economy(restored.state), economy(journal.state))
  assert.deepEqual(restored.state.mechanics.conditions, journal.state.mechanics.conditions)
  expectStatus(await send('knock', shove))
  assert.equal((await readJournal(server, code)).events.length, journal.events.length)
})

test('2014 · обычный удар до и после приёма, низкий уровень и редакция 2024', { timeout: runnerTimeout(90_000) }, async () => {
  const resolve = (state, command) => resolveCommand({ ...command, server_authoritative: true }, state, {
    context: { allowedActorIds: ['hero'], serverAuthoritativeCombat: true }, fixed: 10,
  })
  for (const [first, second] of [[attack, grapple], [{ ...shove, shove_mode: 'prone' }, attack]]) {
    const state = await battle('REPLACE-ORDER')
    const one = await resolve(state, first)
    const two = await resolve(one.state, second)
    assert.equal(economy(two.state).attacks_used, 2)
    assert.deepEqual(await replayEvents(state, [...one.events, ...two.events]), two.state)
  }
  const low = await resolve(await battle('NO-EXTRA', 4), grapple)
  assert.equal(economy(low.state).attacks_allowed, 1)
  assert.equal(economy(low.state).action, false)
  const newer = await resolve({ ...await battle('NEW-EDITION'), ruleset_id: 'srd_5_2_1', ruleset_version: '5.2.1', enabled_rule_packs: ['srd_5_2_1'] }, shove)
  assert.equal(economy(newer.state).action, false)
  assert.equal(economy(newer.state).attacks_used ?? 0, 0)
})
test('2014 · слова и кнопка заменяют по одному удару. Двусмысленная цель не расходует действия', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [{ actor: '^hero$', sides: 20, value: 1 }, { value: 17 }] } })
  const { client: admin } = await setupAdmin(server)
  const code = 'ATTACK-WORDS'
  const state = await battle(code)
  state.enemies.push({ ...state.enemies[0], id: 'bear', name: 'Медведь', x: 1, y: 2 })
  state.mechanics.positions.bear = { x: 1, y: 2 }
  await createCampaign(admin, { code, state })
  const { client } = await addPlayer(server, admin, code, { heroIds: ['hero'] })
  const room = async () => expectStatus(await client.get('/api/rooms/' + code)).state
  const say = (key, action) => client.post('/api/narrate', { campaign_id: code, actor_id: 'hero', action, request_kind: 'action', idempotency_key: key })
  const before = await room()
  assert.equal(expectStatus(await say('unsure', 'Хватаю противника'), 400).code, 'COMBAT_TARGET_AMBIGUOUS')
  assert.deepEqual(economy(await room()), economy(before))
  expectStatus(await say('hold', 'Хватаю волка'))
  expectStatus(await say('hold', 'Хватаю волка'))
  assert.equal(economy(await room()).attacks_used, 1)
  expectStatus(await say('push', 'Толкаю медведя'))
  const journal = await readJournal(server, code)
  assert.deepEqual(journal.events.filter(e => e.event_type === 'CombatActionUsed').map(e => [e.payload.action_id, e.payload.success]), [['grapple', false], ['shove', false]])
  assert.equal(economy(await room()).attacks_used, 2)
  assert.equal(expectStatus(await sendCommand(client, code, 'too-many', attack), 400).code, 'ACTION_SPENT')
})
test('Старое событие приёма списывает действие по-прежнему. Ускорение не разрешает лишнего захвата', { timeout: runnerTimeout(90_000) }, async () => {
  const state = await battle('REPLACE-HASTE')
  const resolve = (state, command) => resolveCommand({ ...command, server_authoritative: true }, state, {
    context: { allowedActorIds: ['hero'], serverAuthoritativeCombat: true }, fixed: 10,
  })
  const { events } = await resolve(state, grapple)
  const used = events.find(e => e.event_type === 'CombatActionUsed')
  assert.equal(used.payload.attack_replacement_version, 1)
  delete used.payload.attack_replacement_version
  const old = await replayEvents(state, events)
  assert.equal(economy(old).action, false)
  assert.equal(economy(old).attacks_used ?? 0, 0)
  Object.assign(economy(state), {
    action_economy_version: 2, attack_action_id: 'haste:hero', attack_action_kind: 'haste', attack_action_limit: 1,
    extra_actions: 1, attacks_allowed: 1, attacks_used: 0,
    attack_action_stack: [{ id: 'normal:hero', kind: 'normal', limit: 2, attacks_used: 0 }],
  })
  const first = await resolve(state, grapple)
  assert.equal(economy(first.state).attack_action_stack[0].attacks_used, 1)
  const second = await resolve(first.state, shove)
  assert.deepEqual(economy(second.state).attack_action_stack, [])
  await assert.rejects(resolve(second.state, grapple), { code: 'HASTE_ACTION_LIMIT' })
  const final = await resolve(second.state, attack)
  assert.equal(economy(final.state).action, false)
  await assert.rejects(resolve(final.state, attack), { code: 'ACTION_SPENT' })
})
