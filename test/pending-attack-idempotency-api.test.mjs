import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { buildCombatLabState } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

async function prepareShot(t, { modern = false, leveling = false } = {}) {
  const code = 'PAUSED-ARROW'
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-paused-arrow-',
    dice: { rules: [{ actor: '^hero-1$', purpose: 'initiative', value: 'max' }, { actor: '^hero-1$', value: 16 }, { actor: '^hero-2$', value: 6 }, { value: 1 }] },
    // Старое окружение не должно снова включать пропуск хода или отказ от реакции.
    env: { DND_COMBAT_TURN_TIMEOUT_MS: '50' },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await buildCombatLabState({
    mapId: 'forest-clearing',
    party: [{ source: 'class', classId: 'ranger', level: 9, x: 1, y: 4 }, { source: 'class', classId: 'fighter', level: 9, x: 1, y: 5 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:orc', x: 2, y: 4 }, { monsterId: 'dnd_5e_2014:monster:orc', x: 7, y: 8 }],
  })
  const [hero, ally] = state.players
  if (leveling) Object.assign(ally, { characterSetupRequired: true, characterSetupStage: 'leveling' })
  const [foe, other] = state.enemies
  if (modern) Object.assign(state, { ruleset_id: 'srd_5_2_1', ruleset_version: '5.2.1', enabled_rule_packs: ['srd_5_2_1'] })
  foe.name = 'Страж'
  other.name = 'Оборотень'
  hero.subclass = 'Охотник'
  hero.knownSpellIds = ['lightning-arrow']
  hero.preparedSpellIds = ['lightning-arrow']
  foe.maxHp = foe.hp = 120
  const bow = hero.inventory.find(item => item.catalog_id?.endsWith(':longbow'))
  await createCampaign(admin, { code, state })
  const { client: hunter } = await addPlayer(server, admin, code, { heroIds: [hero.id] })
  const { client: fighter } = await addPlayer(server, admin, code, { heroIds: [ally.id] })
  const send = (key, command) => sendCommand(hunter, code, key, { actor_id: hero.id, ...command })
  expectStatus(await send('equip', { command_type: 'EquipItem', item_id: bow.id, equipped: true }))
  expectStatus(await send('start', { command_type: 'StartCombat' }))
  expectStatus(await send('cast', { command_type: 'CastSpell', spell_id: 'lightning-arrow', slot_level: 3, target_id: hero.id }))
  const attack = { command_type: 'MakeAttack', actor_id: hero.id, target_id: foe.id, item_id: bow.id }
  return { code, server, hunter, fighter, ally, other, attack, send }
}

test('Оба игрока сохраняют ход без таймера после перезапуска и завершают его вручную', { timeout: runnerTimeout(90_000) }, async t => {
  const { code, server, hunter, fighter, attack, ally } = await prepareShot(t)
  for (const [player, other, actor_id] of [[hunter, fighter, attack.actor_id], [fighter, hunter, ally.id]]) {
    await server.restart()
    await sleep(150) // Три прежних срока. Оба игрока ещё не подключались.
    for (const viewer of [player, other]) {
      const room = expectStatus(await viewer.get(`/api/rooms/${code}`)).state
      assert.equal(room.turn_clock, null)
      const combat = room.mechanics.combat
      assert.equal(combat.initiative[combat.active_index].actor_id, actor_id)
    }
    const end = { command_type: 'EndTurn', actor_id }
    expectStatus(await sendCommand(other, code, `foreign-end-${actor_id}`, end), 403)
    expectStatus(await sendCommand(player, code, `manual-end-${actor_id}`, end))
  }
})

test('Незавершённое повышение в бою оставляет владельцу отказ и завершение хода', { timeout: runnerTimeout(90_000) }, async t => {
  const { code, server, hunter, fighter, ally, attack, send } = await prepareShot(t, { leveling: true })
  const asFighter = (key, command_type, action_id) => sendCommand(fighter, code, key, { actor_id: ally.id, command_type, action_id })
  const pass = { command_type: 'UseCombatAction', actor_id: ally.id, action_id: 'decline-reaction' }
  assert.equal(expectStatus(await asFighter('early', 'EndTurn'), 400).code, 'OUT_OF_TURN')
  expectStatus(await send('shot', attack))
  await server.restart()
  expectStatus(await sendCommand(hunter, code, 'foreign-pass', pass), 403)
  assert.equal(expectStatus(await asFighter('reroll', 'UseCombatAction', 'indomitable'), 400).code, 'CHARACTER_SETUP_REQUIRED')
  expectStatus(await sendCommand(fighter, code, 'pass', pass))
  assert.equal(expectStatus(await sendCommand(fighter, code, 'pass', pass)).idempotent_replay, true)
  expectStatus(await send('end-first', { command_type: 'EndTurn' }))
  assert.equal(expectStatus(await asFighter('level', 'LevelUp'), 400).code, 'LEVEL_UP_DURING_COMBAT')
  assert.equal(expectStatus(await asFighter('dodge', 'UseCombatAction', 'dodge'), 400).code, 'CHARACTER_SETUP_REQUIRED')
  expectStatus(await asFighter('end-second', 'EndTurn'))
  const { state } = await readJournal(server, code, { useSnapshots: false })
  assert.equal(state.players.find(hero => hero.id === ally.id).characterSetupRequired, true)
  assert.equal(state.mechanics.resources[ally.id].indomitable.current, 1)
})

for (const answer of ['decline-reaction', 'indomitable']) {
  const choice = answer === 'indomitable' ? 'переброс' : 'отказ'
  test(`Молниевая стрела, ${choice} и повтор атаки до и после ответа`, { timeout: runnerTimeout(90_000) }, async t => {
    const { code, server, fighter, ally, other, attack, send } = await prepareShot(t)
    const shot = expectStatus(await send('shot', attack))
    assert.ok(!JSON.stringify(shot).includes('pending_dice_transcript'))
    const paused = await readJournal(server, code)
    assert.equal(paused.pending_projection, null)
    const pending = paused.state.mechanics.combat.reaction_window
    assert.equal(pending.actor_id, ally.id)
    assert.equal(pending.trigger, 'failed-saving-throw')
    assert.equal(pending.pending_command.command_type, 'MakeAttack')
    assert.equal(paused.state.enemies[0].hp, 120)
    const repeat = async () => {
      assert.equal(expectStatus(await send('shot', attack)).idempotent_replay, true)
      for (const change of [{ target_id: other.id }, { item_id: 'another' }, { knock_out: true }, { attack_ability: 'str' }]) {
        assert.equal(expectStatus(await send('shot', { ...attack, ...change }), 409).code, 'IDEMPOTENCY_CONFLICT')
      }
      expectStatus(await sendCommand(fighter, code, 'shot', attack), 403)
    }
    await repeat()
    await server.restart()
    await sleep(150)
    assert.equal((await readJournal(server, code)).state_version, paused.state_version)
    const restored = expectStatus(await fighter.get(`/api/rooms/${code}`)).state
    assert.equal(restored.turn_clock, null)
    assert.equal(restored.mechanics.combat.reaction_window.id, pending.id)
    const decision = { command_type: 'UseCombatAction', actor_id: ally.id, action_id: answer }
    expectStatus(await sendCommand(fighter, code, 'answer', decision))
    assert.equal(expectStatus(await sendCommand(fighter, code, 'answer', decision)).idempotent_replay, true)
    await repeat()
    const after = await readJournal(server, code, { useSnapshots: false })
    assert.equal(after.pending_projection, null)
    assert.equal(after.state.mechanics.combat.reaction_window, null)
    assert.ok(after.state.enemies[0].hp < 120)
    assert.equal(after.events.filter(event => event.event_type === 'AttackResolved').length, 1)
    assert.equal(after.events.filter(event => event.event_type === 'AmmunitionSpent').length, 1)
    assert.equal(after.events.filter(event => event.event_type === 'ResourceSpent' && event.payload.resource === 'spell_slots_3').length, 1)
    assert.equal(after.state.mechanics.resources[ally.id].indomitable.current, answer === 'indomitable' ? 0 : 1)
  })
}

test('Одинаковый выстрел словами не превращает ключ заявки в ключ структурированной атаки', { timeout: runnerTimeout(90_000) }, async t => {
  const { code, server, hunter, attack, send } = await prepareShot(t)
  const words = { campaign_id: code, actor_id: attack.actor_id, action: 'Атакую Стража', idempotency_key: 'words', request_kind: 'action' }
  const shot = expectStatus(await hunter.post('/api/narrate', words))
  assert.ok(shot.mechanics.some(event => event.event_type === 'ReactionWindowOpened'))
  const before = await readJournal(server, code)
  const saved = before.state.mechanics.combat.reaction_window.pending_command
  assert.equal(saved.command_type, 'MakeAttack')
  assert.equal(saved.target_id, attack.target_id)
  assert.ok(!saved.request_fingerprint)
  assert.equal(expectStatus(await send('words', attack), 409).code, 'IDEMPOTENCY_CONFLICT')
  assert.equal((await readJournal(server, code)).state_version, before.state_version)
})

test('Сразу завершённая атака 2024 сохраняет единственный результат и прежний расход', { timeout: runnerTimeout(90_000) }, async t => {
  const { code, server, attack, send, other } = await prepareShot(t, { modern: true })
  const result = expectStatus(await send('shot', attack))
  assert.equal(result.mechanics.filter(event => event.event_type === 'AttackResolved').length, 1)
  assert.equal(expectStatus(await send('shot', attack)).idempotent_replay, true)
  assert.equal(expectStatus(await send('shot', { ...attack, target_id: other.id }), 409).code, 'IDEMPOTENCY_CONFLICT')
  const journal = await readJournal(server, code)
  assert.equal(journal.state.mechanics.combat.reaction_window, null)
  assert.equal(journal.events.filter(event => event.event_type === 'AmmunitionSpent').length, 1)
})

test('Обычная атака ожидает «Щит» волшебника, повтор не создаёт второе окно', { timeout: runnerTimeout(90_000) }, async t => {
  const code = 'PAUSED-SHIELD'
  const server = await startTestServer(t, {
    storagePrefix: 'skazanie-paused-shield-', dice: { rules: [{ value: 9 }] },
    env: { DND_COMBAT_TURN_TIMEOUT_MS: '3600000' },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await buildCombatLabState({
    mapId: 'forest-clearing',
    party: [{ source: 'class', classId: 'fighter', level: 5, x: 1, y: 4 }, { source: 'class', classId: 'wizard', level: 5, x: 2, y: 4 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:orc', x: 7, y: 8 }],
  })
  // Ведущий разрешает тренировочный удар между героями. Так ход
  // противника не начнётся автоматически, пока игрок принимает приглашение.
  const [foe, hero] = state.players
  Object.assign(state.mechanics.combat, {
    active: true, round: 1, active_index: 0, initiative: [foe.id, hero.id].map(actor_id => ({ actor_id })),
    action_economy: { [hero.id]: { reaction: true }, [foe.id]: { action: true, reaction: true } },
  })
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [hero.id] })
  const attack = { command_type: 'MakeAttack', actor_id: foe.id, target_id: hero.id, item_id: foe.inventory.find(item => item.type === 'weapon' && item.equipped).id }
  const strike = () => sendCommand(admin, code, 'attack', attack)
  expectStatus(await strike())
  assert.equal(expectStatus(await strike()).idempotent_replay, true)
  const pending = await readJournal(server, code)
  assert.deepEqual(pending.state.mechanics.combat.reaction_window.action_ids, ['cast:shield'])
  assert.equal(pending.pending_projection, null)
  expectStatus(await sendCommand(player, code, 'shield', { command_type: 'UseCombatAction', actor_id: hero.id, action_id: 'cast:shield' }))
  const after = await readJournal(server, code)
  assert.equal(after.state.players.find(player => player.id === hero.id).hp, hero.hp)
  assert.equal(after.events.filter(event => event.event_type === 'ReactionWindowOpened').length, 1)
  assert.equal(after.events.filter(event => event.event_type === 'AttackResolved').length, 1)
})
