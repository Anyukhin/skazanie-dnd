import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { materializeCatalogItem } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

test('Выбор −5/+10 привязан к владельцу и ключу атаки', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [{ actor: '^hero$', sides: 20, value: 20 }, { value: 3 }] } })
  const { client: admin } = await setupAdmin(server)
  const code = 'POWER-2014'
  const positions = { hero: { x: 1, y: 1 }, ally: { x: 4, y: 1 }, foe: { x: 2, y: 1 } }
  const players = ['hero', 'ally'].map(id => ({
    id, character: id, characterClass: 'fighter', level: 4, hp: 40, maxHp: 40, armor: 16, speed: 30, inventory: [],
    abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, ...positions[id],
  }))
  players[0].levelFeats = { 4: { id: 'great-weapon-master' } }
  players[0].inventory = [await materializeCatalogItem('srd_5_2_1:greatsword', { id: 'blade', quantity: 1, equipped: true })]
  const initiative = ['hero', 'foe', 'ally'].map((actor_id, index) => ({ actor_id, total: 20 - index * 5 }))
  const action_economy = Object.fromEntries(initiative.map(({ actor_id }) => [actor_id, { action: true, bonus_action: true, reaction: true }]))
  const state = {
    sessionCode: code, partyMemberIds: ['hero', 'ally'], activePlayerId: 'hero', players,
    enemies: [{ id: 'foe', name: 'Страж', hp: 100, maxHp: 100, alive: true, armor: 12, speed: 30, ...positions.foe }],
    scene: { title: 'Площадь', location: 'Площадь', turn: 1,
      cells: Array.from({ length: 30 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10), type: 'floor', revealed: true })) },
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', enabled_rule_packs: ['dnd_5e_2014'], engine_mode: 'enforce',
    mechanics: { positions, combat: { active: true, active_index: 0, round: 1, initiative, action_economy } },
  }
  await createCampaign(admin, { code, state })
  const { client: hero } = await addPlayer(server, admin, code, { heroIds: ['hero'] })
  const { client: ally } = await addPlayer(server, admin, code, { heroIds: ['ally'] })
  const command = { command_type: 'MakeAttack', actor_id: 'hero', target_id: 'foe', item_id: 'blade', power_attack: true }
  const send = (client, patch = {}) => sendCommand(client, code, 'strike', { ...command, ...patch })
  expectStatus(await send(hero))
  expectStatus(await send(hero))
  expectStatus(await send(ally), 403)
  for (const patch of [{ power_attack: false }, { great_weapon_bonus: true }]) {
    assert.equal(expectStatus(await send(hero, patch), 409).code, 'IDEMPOTENCY_CONFLICT')
  }
  const attacks = (await readJournal(server, code)).events.filter(event => event.event_type === 'AttackResolved')
  assert.equal(attacks.length, 1)
  assert.equal(attacks[0].payload.power_attack_feat, 'great-weapon-master')
})
