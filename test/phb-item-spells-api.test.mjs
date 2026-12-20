// Заклинания PHB 2014, меняющие предметы. Обе роли действуют через обычный HTTP.
import assert from 'node:assert/strict'
import test from 'node:test'
import { materializeCatalogItem } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const options = { timeout: runnerTimeout(180_000) }
const rules = [{ sides: 20, value: 3 }, { value: 'max' }]
const caster = 'caster', ally = 'ally'
const turn = { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }
const events = (body, type) => body.mechanics.filter(event => event.event_type === type)

async function scene(t, { code, spells, characterClass = 'druid', combat = true, inventory = [] }) {
  const server = await startTestServer(t, { dice: { rules } })
  const { client: admin } = await setupAdmin(server)
  const abilities = { str: 10, dex: 14, con: 12, int: 18, wis: 18, cha: 18 }
  const hero = { level: 7, hp: 40, maxHp: 52, armor: 12, speed: 30, proficiency: 3, x: 1, y: 1, abilities }
  const enemy = async (id, x, material, equipped = true) => {
    const foe = { id, x, y: 2, name: id, hp: 100, maxHp: 100, armor: 16, speed: 30, alive: true, abilities }
    if (material) {
      const itemId = 'private-gear-' + id
      const catalog_id = 'srd_5_2_1:' + material
      const snapshot = await materializeCatalogItem(catalog_id, { id: itemId, quantity: 1, equipped })
      foe.loadout = { schema_version: 1, items: [{
        schema_version: 1, item_instance_id: itemId, catalog_id, quantity: 1, equipped, snapshot,
        owner: { kind: 'enemy', actor_id: id }, origin: { kind: 'enemy_loadout', source_id: 'private-source' }, lootable: true,
      }] }
    }
    return foe
  }
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'pouch', quantity: 1 })
  const state = {
    sessionCode: code, partyMemberIds: [caster, ally], activePlayerId: caster,
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'], engine_mode: 'enforce',
    players: [
      { ...hero, id: caster, character: 'Лиса', characterClass, inventory: [pouch, ...inventory], knownSpellIds: spells, preparedSpellIds: spells },
      { ...hero, y: 2, id: ally, character: 'Лис', characterClass: 'fighter', inventory: [] },
    ],
    enemies: [
      await enemy('bare', 2), await enemy('packed', 3, 'longsword', false), await enemy('wood', 4, 'club'),
      await enemy('guard', 5, 'chain-mail'), await enemy('blade', 6, 'longsword'), await enemy('hidden', 7, 'plate-armor'),
    ],
    scene: { turn: 1, title: 'Проверка предметов', location: 'item-magic',
      cells: Array.from({ length: 60 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12), type: 'floor', revealed: true })) },
    mechanics: { conditions: { hidden: [{ id: 'invisible', duration: 'rounds:5' }] },
      combat: { active: combat, round: combat ? 1 : 0, active_index: 0,
        initiative: combat ? [{ actor_id: caster, total: 20 }] : [], action_economy: combat ? { caster: turn } : {} } },
  }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [caster] })
  const { client: peer } = await addPlayer(server, admin, code, { heroIds: [ally] })
  const room = async (client = admin) => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = (key, command, client = player) => sendCommand(client, code, key, { actor_id: caster, ...command })
  const next = async key => expectStatus(await send(key, { command_type: 'EndTurn' }))
  const journal = async () => readJournal(server, code, { useSnapshots: false })
  return { server, player, peer, admin, room, send, next, journal }
}

const heat = (target_id, slot_level = 2) => ({ command_type: 'CastSpell', spell_id: 'heat-metal', slot_level, target_id })
const repeat = { command_type: 'UseCombatAction', action_id: 'heat-metal-repeat' }
const combatActions = state => state.players.find(hero => hero.id === caster).combatActions
const available = state => combatActions(state).find(action => action.id === repeat.action_id)
const noGearLeak = view => assert.doesNotMatch(JSON.stringify(view), /private-gear-|private-source/)

test('Раскалённый металл требует видимый предмет в руках или на теле, отказ не тратит ход', options, async t => {
  const { room, send, peer } = await scene(t, { code: 'PHB-HEAT', spells: ['heat-metal'] })
  const before = await room()
  for (const id of ['bare', 'packed', 'wood', 'hidden']) {
    const result = await send('bad-' + id, heat(id))
    assert.equal(result.status, 400, id)
    assert.equal(result.body.code, id === 'hidden' ? 'SPELL_TARGET_REQUIRES_SIGHT' : 'HEAT_METAL_TARGET_REQUIRED')
    noGearLeak(result.body)
  }
  assert.equal((await send('foreign', heat('guard'), peer)).status, 403)
  const after = await room()
  assert.equal(after.state_version, before.state_version)
  assert.deepEqual(after.mechanics.resources, before.mechanics.resources)
  assert.deepEqual(after.mechanics.combat.action_economy, before.mechanics.combat.action_economy)
})

test('Раскалённый металл сохраняет предмет и круг после перезапуска, повтор тратит только бонусное действие', options, async t => {
  const { room, server, send, next, player, peer, journal, admin } = await scene(t, { code: 'PHB-BURN', spells: ['heat-metal'] })
  const first = expectStatus(await send('cast', heat('guard', 3)))
  noGearLeak(first)
  assert.equal(events(first, 'DamageApplied')[0].payload.applied_amount, 24)
  assert.equal(events(first, 'SpellSavingThrowResolved')[0].payload.saved, false)
  assert.equal(events(first, 'ResourceSpent')[0].payload.resource, 'spell_slots_3')
  assert.equal(available(first.authoritative_state), undefined)
  assert.equal((await send('early', repeat)).status, 400)
  assert.equal(expectStatus(await send('cast', heat('guard', 3))).idempotent_replay, true)
  assert.equal((await send('cast', heat('blade', 3))).status, 409)
  const before = await room()
  assert.ok(before.mechanics.conditions.guard.some(condition => condition.id === 'heat-metal-disadvantage'))
  await next('new-turn')
  await server.restart()
  for (const client of [player, peer]) {
    const view = await room(client)
    noGearLeak(view)
    assert.equal(Boolean(available(view)), client === player)
    assert.equal(view.mechanics.conditions.guard.some(condition => condition.id === 'heat-metal-disadvantage'), false)
  }
  assert.equal((await send('foreign', repeat, peer)).status, 403)
  assert.equal((await send('forged', { ...repeat, target_id: 'blade' })).status, 400)
  const second = expectStatus(await send('again', repeat))
  noGearLeak(second)
  for (const type of ['SpellCast', 'ResourceSpent', 'ConcentrationStarted']) assert.equal(events(second, type).length, 0)
  assert.equal(events(second, 'DamageApplied')[0].payload.applied_amount, 24)
  assert.equal(events(second, 'SpellSavingThrowResolved').length, 1)
  assert.equal(expectStatus(await send('again', repeat)).idempotent_replay, true)
  assert.equal((await send('twice', repeat)).status, 400)
  const after = await room()
  assert.equal(after.mechanics.combat.action_economy.caster.bonus_action, false)
  assert.equal(after.mechanics.combat.action_economy.caster.action, true)
  assert.deepEqual(after.mechanics.resources, before.mechanics.resources)
  assert.equal(after.enemies.find(enemy => enemy.id === 'guard').hp, 52)
  const replay = await journal()
  assert.deepEqual(replay.state.mechanics.conditions, after.mechanics.conditions)
  assert.deepEqual(replay.state.mechanics.concentration, after.mechanics.concentration)
  assert.equal(replay.events.filter(e => e.event_type === 'DamageApplied').length, 2)
  await next('third-turn')
  const ended = expectStatus(await send('minute', { command_type: 'AdvanceTime', amount: 1, unit: 'minute' }, admin))
  assert.equal(events(ended, 'ConcentrationEnded').length, 1)
  assert.equal(available(ended.authoritative_state), undefined)
  assert.equal((await send('lost', repeat)).status, 400)
})

test('Провал спасброска роняет ровно одно оружие и закрывает нагрев', options, async t => {
  const { room, send, next, player, peer, journal } = await scene(t, { code: 'PHB-DROP', spells: ['heat-metal'] })
  const cast = expectStatus(await send('cast', heat('blade')))
  noGearLeak(cast)
  assert.equal(events(cast, 'SpellSavingThrowResolved')[0].payload.saved, false)
  assert.equal(events(cast, 'ConcentrationEnded').length, 1)
  assert.equal(expectStatus(await send('cast', heat('blade'))).idempotent_replay, true)
  await next('next-turn')
  assert.equal((await send('lost', repeat)).status, 400)
  for (const client of [player, peer]) noGearLeak(await room(client))
  const { state, events: all } = await journal()
  assert.deepEqual(state.enemies.find(enemy => enemy.id === 'blade').loadout.items, [])
  assert.equal(all.filter(e => e.event_type === 'NpcEquipmentSpent').length, 1)
  const drops = all.filter(e => e.event_type === 'LootContainerCreated')
  assert.equal(drops.length, 1)
  assert.equal(drops[0].payload.container.items[0].catalog_id, 'srd_5_2_1:longsword')
  assert.equal(drops[0].payload.container.items[0].quantity, 1)
})
