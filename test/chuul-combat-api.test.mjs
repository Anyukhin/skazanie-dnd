import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCombatLabState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const code = 'CHUUL-TACTICS'
const dice = { rules: [
  { actor: '^chuul$', sides: 20, value: 15 },
  { purpose: '^monster_action_save:tentacles:', sides: 20, value: 2 },
  { sides: 20, value: 18 },
  { value: 3 },
] }

async function battle() {
  const lab = await buildCombatLabState({
    mapId: 'open-courtyard',
    party: [{ source: 'class', classId: 'fighter', level: 3, x: 1, y: 1 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:chuul', x: 2, y: 1 }],
  })
  // За обычное движение Чууль не достанет второго героя клешнёй.
  // Повторный спасбросок проверяем в конце ближайшего хода первого героя.
  const width = 16
  const positions = { first: { x: 1, y: 1 }, second: { x: width - 2, y: 1 }, chuul: { x: 2, y: 1 } }
  const players = ['first', 'second'].map((id) => ({
    id, character: id, characterClass: 'fighter', level: 3, hp: 60, maxHp: 60, armor: 12, speed: 30, inventory: [],
    abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, ...positions[id],
  }))
  const initiative = ['second', 'chuul', 'first'].map((actor_id, index) => ({ actor_id, total: 20 - index * 5 }))
  const action_economy = Object.fromEntries(initiative.map(({ actor_id }) => [
    actor_id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
  ]))
  return {
    sessionCode: code, partyMemberIds: ['first', 'second'], activePlayerId: 'second', players,
    enemies: [{ ...lab.enemies[0], id: 'chuul', ...positions.chuul }],
    scene: { title: 'Причал', location: 'Причал', turn: 1,
      cells: Array.from({ length: width * 3 }, (_, i) => ({ x: i % width, y: Math.floor(i / width), type: 'floor', revealed: true })) },
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', enabled_rule_packs: ['dnd_5e_2014'], engine_mode: 'enforce',
    mechanics: { positions, combat: { active: true, active_index: 0, round: 1, initiative, action_economy } },
  }
}

test('две клешни и щупальца Чууля за одно действие, права и восстановление боя', { timeout: runnerTimeout(60_000) }, async (t) => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-chuul-', dice })
  const { client: admin } = await setupAdmin(server)
  await createCampaign(admin, { code, state: await battle() })
  const { client: first } = await addPlayer(server, admin, code, { heroIds: ['first'] })
  const { client: second } = await addPlayer(server, admin, code, { heroIds: ['second'] })
  const room = async (client) => expectStatus(await client.get('/api/rooms/' + code)).state
  const play = async () => expectStatus(await sendCommand(second, code, 'second-ends', { command_type: 'EndTurn', actor_id: 'second' }))
  const early = await sendCommand(first, code, 'too-early', { command_type: 'EndTurn', actor_id: 'first' })
  assert.equal(expectStatus(early, 400).code, 'OUT_OF_TURN')
  const response = await play()
  const before = await readJournal(server, code)
  const actions = before.events.filter((e) => ['AttackResolved', 'CombatActionUsed'].includes(e.event_type))
  assert.deepEqual(actions.map((e) => e.payload.action_id), ['pincer', 'pincer', 'tentacles'])
  assert.deepEqual(actions.map((e) => e.target_ids), [['first'], ['first'], ['first']])
  const heroConditions = (state) => state.mechanics.conditions.first.filter((c) => ['grappled', 'poisoned', 'paralyzed'].includes(c.id))
  assert.equal(heroConditions(before.state).find((c) => c.id === 'poisoned').save_dc, 13)
  for (const state of [await room(first), await room(second), response.authoritative_state]) {
    const conditions = heroConditions(state)
    assert.deepEqual(conditions.map((c) => c.id), ['grappled', 'poisoned', 'paralyzed'])
    assert.doesNotMatch(JSON.stringify(conditions), /save_dc|escape_dc|monster-grapple|monster-poison/u)
  }
  assert.doesNotMatch(JSON.stringify(response.mechanics), /monster-action-used:tentacles|monster-grapple|monster-poison|escape_dc|save_dc/u)
  expectStatus(await sendCommand(second, code, 'wrong-owner', { command_type: 'EndTurn', actor_id: 'first' }), 403)
  await play()
  await server.restart()
  const after = await readJournal(server, code, { useSnapshots: false })
  assert.equal(after.events.length, before.events.length)
  assert.deepEqual(after.state.mechanics.conditions, before.state.mechanics.conditions)
  const retry = expectStatus(await sendCommand(first, code, 'first-ends', { command_type: 'EndTurn', actor_id: 'first' }))
  assert.deepEqual(heroConditions(await room(first)).map((c) => c.id), ['grappled'])
  assert.doesNotMatch(JSON.stringify(retry.mechanics), /monster-poison|"difficulty":13/u)
})
