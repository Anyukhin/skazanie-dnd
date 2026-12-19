import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const scroll = (id, spell) => ({ id, catalog_id: 'dnd_5e_2014:spell-scroll-' + spell,
  name: 'Свиток', type: 'consumable', quantity: 1, mechanics_status: 'verified' })
const missile = { command_type: 'CastSpell', spell_id: 'magic-missile', item_id: 'first', target_id: 'foe' }
const step = { command_type: 'CastSpell', spell_id: 'misty-step', item_id: 'step', to: { x: 3, y: 1 } }

async function setup(t, { code, characterClass = 'sorcerer', level = 3, combat = true, roll = 3 }) {
  const server = await startTestServer(t, { dice: { rules: [{ sides: 20, value: roll }, { value: 'max' }] } })
  const { client: admin } = await setupAdmin(server)
  const abilities = { str: 10, dex: 14, con: 12, int: 16, wis: 12, cha: 16 }
  const hero = { level, hp: 30, maxHp: 30, armor: 12, speed: 30, proficiency: 2, x: 1, y: 1, abilities }
  const state = {
    sessionCode: code, partyMemberIds: ['hero', 'ally'], activePlayerId: 'hero',
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'], engine_mode: 'enforce',
    players: [
      { ...hero, id: 'hero', character: 'Лиса', characterClass, knownSpellIds: ['light', 'sleep'],
        inventory: [scroll('first', 'magic-missile'), scroll('second', 'magic-missile'), scroll('step', 'misty-step')] },
      { ...hero, y: 2, id: 'ally', character: 'Лис', characterClass: 'fighter', inventory: [] },
    ],
    enemies: combat ? [{ ...hero, x: 5, y: 1, id: 'foe', name: 'Страж', alive: true }] : [],
    scene: { title: 'Арена', location: 'Арена', turn: 1,
      cells: Array.from({ length: 60 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12), type: 'floor', revealed: true })) },
    mechanics: { combat: { active: combat, round: combat ? 1 : 0, active_index: 0,
      initiative: combat ? [{ actor_id: 'hero', total: 20 }] : [], action_economy: combat ? {
        hero: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 },
      } : {} } },
  }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: ['hero'] })
  const { client: peer } = await addPlayer(server, admin, code, { heroIds: ['ally'] })
  const send = (key, command, client = player) => sendCommand(client, code, key, { actor_id: 'hero', ...command })
  const journal = () => readJournal(server, code, { useSnapshots: false })
  return { peer, send, journal }
}

const options = { timeout: runnerTimeout(180_000) }
test('Свиток расходуется один раз, заклинание не требует изучения или ячейки', options, async t => {
  const { peer, send, journal } = await setup(t, { code: 'SCROLL-CAST' })
  assert.equal((await send('foreign', missile, peer)).status, 403)
  for (const [key, change] of Object.entries({
    forged: { item_id: 'step' }, missing: { item_id: 'missing' }, target: { target_id: 'missing' }, boost: { slot_level: 3 },
  })) assert.equal((await send(key, { ...missile, ...change })).status, 400, key)
  const result = expectStatus(await send('cast', missile))
  assert.ok(result.mechanics.some(e => e.event_type === 'SpellCast' && e.payload.source?.kind === 'spell-scroll'))
  assert.ok(result.mechanics.some(e => e.event_type === 'DamageApplied'))
  assert.equal(result.mechanics.some(e => e.event_type === 'ResourceSpent'), false)
  assert.equal(expectStatus(await send('cast', missile)).idempotent_replay, true)
  assert.equal((await send('cast', { ...missile, item_id: 'second' })).status, 409)
  const replay = await journal()
  assert.equal(replay.events.filter(e => e.event_type === 'ItemConsumed').length, 1)
  assert.deepEqual(replay.state.players[0].inventory.map(i => i.id), ['second', 'step'])
})

test('Чужой классу свиток остаётся в сумке', options, async t => {
  const { send, journal } = await setup(t, { code: 'SCROLL-CLASS', characterClass: 'fighter' })
  assert.equal(expectStatus(await send('class', missile), 400).code, 'SCROLL_CLASS_REQUIRED')
  assert.equal((await journal()).state.players[0].inventory.length, 3)
})

for (const roll of [2, 19]) test('Чтение выше доступного круга вне боя, к20 = ' + roll, options, async t => {
  const { send, journal } = await setup(t, { code: 'SCROLL-LEVEL-' + roll, level: 1, combat: false, roll })
  const result = expectStatus(await send('read', step))
  const check = result.mechanics.find(e => e.event_type === 'AbilityCheckResolved')
  assert.equal(check.payload.success, roll === 19)
  assert.equal(result.mechanics.some(e => e.event_type === 'SpellCast'), roll === 19)
  assert.equal(result.mechanics.some(e => e.event_type === 'ResourceSpent'), false)
  const replay = await journal()
  assert.equal(replay.events.filter(e => e.event_type === 'ItemConsumed').length, 1)
  assert.equal(replay.state.mechanics.positions.hero.x, roll === 19 ? 3 : 1)
})

test('Ручная арена чародея показывает цели свитков и восстанавливает расход', options, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const play = '/api/admin/combat-lab/play'
  const battle = expectStatus(await admin.post(play, { seed: 1, scenario: 'scrolls' }))
  const items = battle.view.players[0].inventory
  assert.equal(items.find(i => i.id === 'potion').quantity, 2)
  assert.equal(items.find(i => i.id === 'wand').capabilities.use.kind, 'cast_spell')
  for (const [spell, target] of [['magic-missile', 'enemy'], ['misty-step', 'point']]) {
    const cap = items.find(i => i.id === 'scroll-' + spell).capabilities
    assert.equal(cap.usable, true)
    assert.equal(cap.use.kind, 'spell_scroll')
    assert.equal(cap.use.target, target)
    assert.equal(cap.use.spell_id, spell)
  }
  const input = { id: battle.id, version: battle.version, command: {
    ...missile, actor_id: battle.actorId, item_id: 'scroll-magic-missile', target_id: battle.view.enemies[0].id,
  } }
  const after = expectStatus(await admin.post(play + '/step', input))
  assert.equal(expectStatus(await admin.post(play + '/step', input)).version, after.version)
  const restored = expectStatus(await admin.get(play)).view
  assert.equal(restored.players[0].inventory.some(i => i.id === 'scroll-magic-missile'), false)
  assert.equal(restored.players[0].inventory.some(i => i.id === 'scroll-misty-step'), true)
})
