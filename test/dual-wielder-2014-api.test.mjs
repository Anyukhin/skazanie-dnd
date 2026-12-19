import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { buildCombatLabState } from './kit/fixtures.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const attack = { command_type: 'MakeAttack', actor_id: 'hero', target_id: 'wolf' }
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
test('Два длинных меча за одно взаимодействие, КБ и бонусная атака', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { dice: { rules: [{ actor: '^hero$', sides: 20, value: 18 }, { value: 3 }] } })
  const { client: admin } = await setupAdmin(server)
  const code = 'DUAL-2014'
  const state = await battle(code)
  state.players[0].levelFeats = { 4: { id: 'dual-wielder' } }
  state.players[0].inventory = ['first', 'second'].map(id => ({ id, catalog_id: 'srd_5_2_1:longsword', name: id, type: 'weapon', quantity: 1, equipped: false }))
  await createCampaign(admin, { code, state })
  const { client: hero } = await addPlayer(server, admin, code, { heroIds: ['hero'] })
  const room = async () => expectStatus(await hero.get('/api/rooms/' + code)).state
  const send = (id, command) => sendCommand(hero, code, id, command)
  const equip = { command_type: 'EquipItem', actor_id: 'hero', equipped: true }
  expectStatus(await send('first', { ...equip, item_id: 'first' }))
  const before = (await room()).players[0]
  assert.equal(before.armor, 11)
  const second = { ...equip, item_id: 'second', equip_slot: 'off_hand' }
  expectStatus(await send('second', second))
  expectStatus(await send('second', second))
  const paired = await room()
  assert.equal(paired.mechanics.combat.action_economy.hero.action, true)
  assert.equal(paired.players[0].armor, 12)
  assert.equal(paired.players[0].characterSheet.armor_class.value, before.characterSheet.armor_class.value + 1)
  assert.equal(before.inventory.find(item => item.id === 'second').capabilities.off_hand, true)
  const bonus = { ...attack, command_type: 'UseCombatAction', action_id: 'offhand-attack' }
  assert.equal(expectStatus(await send('early', bonus), 400).code, 'OFFHAND_ATTACK_REQUIRES_ATTACK')
  expectStatus(await send('wrong-hand', { ...attack, item_id: 'second' }))
  assert.equal(expectStatus(await send('same-weapon', bonus), 400).code, 'OFFHAND_ATTACK_REQUIRES_ATTACK')
  expectStatus(await send('attack', { ...attack, item_id: 'first' }))
  expectStatus(await send('bonus', bonus))
  assert.equal((await room()).mechanics.combat.action_economy.hero.bonus_action, false)
  const journal = await readJournal(server, code)
  const attacks = journal.events.filter(event => event.event_type === 'AttackResolved')
  assert.deepEqual(attacks.map(event => event.payload.item_id), ['second', 'first', 'second'])
  assert.equal(attacks[2].payload.damage_expression, '1d8')
  const replay = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(replay.state.mechanics.combat.action_economy.hero, journal.state.mechanics.combat.action_economy.hero)
  const stow = { ...equip, equipped: false, item_id: 'second' }
  assert.equal(expectStatus(await send('third', stow), 400).code, 'ACTION_SPENT')
})

test('Убрать два оружия можно вместе, повторно достать их стоит действия', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  const code = 'STOW-2014'
  const state = await battle(code)
  state.players[0].creationBenefits = { feat: { id: 'dual-wielder' } }
  state.players[0].inventory = ['first', 'second'].map(id => ({
    id, catalog_id: 'srd_5_2_1:rapier', name: id, type: 'weapon', quantity: 1, equipped: true,
    ...(id === 'second' ? { equipped_slot: 'off_hand' } : {}),
  }))
  await createCampaign(admin, { code, state })
  const { client: hero } = await addPlayer(server, admin, code, { heroIds: ['hero'] })
  const room = async () => expectStatus(await hero.get('/api/rooms/' + code)).state
  const send = async (item_id, equipped) => expectStatus(await sendCommand(hero, code, item_id + equipped, {
    command_type: 'EquipItem', actor_id: 'hero', equipped, item_id,
    ...(equipped && item_id === 'second' ? { equip_slot: 'off_hand' } : {}),
  }))
  const paired = await room()
  await send('second', false)
  const unpaired = await room()
  assert.equal(unpaired.players[0].characterSheet.armor_class.value, paired.players[0].characterSheet.armor_class.value - 1)
  await send('first', false)
  assert.equal((await room()).mechanics.combat.action_economy.hero.action, true)
  await send('first', true)
  assert.equal((await room()).mechanics.combat.action_economy.hero.action, false)
  await send('second', true)
  assert.equal((await room()).players[0].characterSheet.armor_class.value, paired.players[0].characterSheet.armor_class.value)
})

test('Без черты или в редакции 2024 сохраняется ограничение лёгкого оружия', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t)
  const { client: admin } = await setupAdmin(server)
  for (const code of ['NO-FEAT', 'ONLY-2024']) {
    const state = await battle(code)
    if (code === 'ONLY-2024') {
      Object.assign(state, { ruleset_id: 'srd_5_2_1', ruleset_version: '5.2.1', enabled_rule_packs: ['srd_5_2_1'] })
      state.players[0].levelFeats = { 4: { id: 'dual-wielder' } }
    }
    state.players[0].inventory = ['first', 'second'].map(id => ({
      id, catalog_id: 'srd_5_2_1:longsword', name: id, type: 'weapon', quantity: 1, equipped: id === 'first',
    }))
    await createCampaign(admin, { code, state })
    const command = { command_type: 'EquipItem', actor_id: 'hero', item_id: 'second', equipped: true, equip_slot: 'off_hand' }
    assert.equal(expectStatus(await sendCommand(admin, code, 'refused', command), 400).code, 'OFF_HAND_WEAPON_NOT_LIGHT')
    assert.equal((await readJournal(server, code)).events.some(event => event.event_type === 'ItemEquipped'), false)
  }
})
