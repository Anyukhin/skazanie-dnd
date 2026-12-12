// Основной путь игрока и журнал заклинаний PHB 2014. Числа задают серверные кости,
// участник выбирает только цель, ячейку, вариант урона и распределение лучей.
import assert from 'node:assert/strict'
import test from 'node:test'
import { materializeCatalogItem, tacticalMap } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const options = { timeout: runnerTimeout(180_000) }
const dice = { rules: [{ sides: 20, value: 12 }, { value: 'max' }] }
const events = (body, type) => body.mechanics.filter(event => event.event_type === type)
const caster = 'caster'

async function encounter(server, admin, code, id, { level = 11, characterClass = 'wizard', adjacent = false, invisible = false, diamond = false, wall = false } = {}) {
  const abilities = { str: 10, dex: 10, con: 12, int: 18, wis: 18, cha: 18 }
  const enemy = (id, x, y) => ({
    id, name: id, x, y, hp: 150, maxHp: 150, armor: 12, speed: 30, alive: true,
    abilities: { ...abilities, dex: 8 }, attackBonus: 1, attackRange: 5, damageDice: 4, damageBonus: 0,
  })
  const inventory = diamond ? [await materializeCatalogItem('srd_5_2_1:diamond-50gp', { id: 'gem', quantity: 1 })] : []
  if (id === 'witch-bolt') inventory.push(await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'pouch', quantity: 1 }))
  const cells = Array.from({ length: 90 }, (_, i) => ({ x: i % 30, y: Math.floor(i / 30), type: 'floor', revealed: true }))
  const state = {
    sessionCode: code, partyMemberIds: [caster], activePlayerId: caster,
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'], engine_mode: 'enforce',
    players: [{
      id: caster, name: 'Мира', character: 'Мира', characterClass, level, hp: 80, maxHp: 80,
      armor: 14, speed: 30, proficiency: 4, abilities, inventory, x: 1, y: 1,
      knownSpellIds: [id], preparedSpellIds: [id],
    }],
    enemies: [enemy('left', adjacent ? 2 : 5, 1), enemy('right', 5, 2), enemy('far', 29, 1)],
    scene: { turn: 1, title: 'Полигон', location: 'spell-attacks', cells },
    mechanics: {
      conditions: invisible ? { right: [{ id: 'invisible', duration: 'rounds:5' }] } : {},
      combat: { active: true, round: 1, active_index: 0, initiative: [{ actor_id: caster, total: 20 }],
        action_economy: { caster: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 } },
      },
    },
  }
  if (wall) {
    const builder = tacticalMap({ width: 30, height: 3, fill: { material: 'stone', passable: true, revealed: true } })
    builder.edge(1, 1, 2, 1, { kind: 'wall' })
    state.scene.map = (await builder.build()).map
    state.scene.cells = []
  }
  if (id === 'witch-bolt') {
    state.partyMemberIds.push('observer')
    state.players.push({ id: 'observer', character: 'Борен', characterClass: 'fighter', level: 5, hp: 40, maxHp: 40,
      armor: 14, abilities, inventory: [], x: 1, y: 2 })
  }
  await createCampaign(admin, { code, state })
  const { client: player } = await addPlayer(server, admin, code, { heroIds: [caster] })
  const room = async () => expectStatus(await admin.get('/api/rooms/' + code)).state
  const cast = (fields, key = 'cast') => sendCommand(player, code, key, {
    command_type: 'CastSpell', actor_id: caster, spell_id: id, ...fields,
  })
  return { room, cast, code, player }
}

async function refused(scene, command, reason, key = 'refused') {
  const before = await scene.room()
  const response = await scene.cast(command, key)
  assert.equal(response.status, 400, scene.code + ' ' + response.text.slice(0, 220))
  if (reason) assert.equal(response.body.code, reason, scene.code)
  const after = await scene.room()
  assert.equal(after.state_version, before.state_version)
  assert.deepEqual(after.mechanics.resources, before.mechanics.resources)
  assert.deepEqual(after.mechanics.combat.action_economy, before.mechanics.combat.action_economy)
}

async function committed(server, scene, command, slot, expectedHpLoss) {
  const before = await scene.room()
  const body = expectStatus(await scene.cast(command))
  const after = await scene.room()
  assert.equal(after.mechanics.combat.action_economy.caster.action, false, scene.code)
  const slotKey = 'spell_slots_' + slot
  const spent = events(body, 'ResourceSpent').filter(event => event.payload.resource.startsWith('spell_slots_'))
  assert.equal(spent.length, slot ? 1 : 0, scene.code)
  if (slot) {
    assert.equal(spent[0].payload.resource, slotKey)
    assert.equal(after.mechanics.resources.caster[slotKey].current, before.mechanics.resources.caster[slotKey].current - 1)
  }
  for (const [id, loss] of Object.entries(expectedHpLoss)) {
    const target = after.enemies.find(enemy => enemy.id === id)
    assert.equal(target.hp, 150 - loss, scene.code + ' ' + id)
  }
  const retry = expectStatus(await scene.cast(command))
  assert.equal(retry.idempotent_replay, true)
  assert.equal((await scene.room()).state_version, after.state_version)
  const replay = await readJournal(server, scene.code, { useSnapshots: false })
  assert.deepEqual(replay.state.mechanics.resources, after.mechanics.resources)
  assert.deepEqual(replay.state.mechanics.conditions, after.mechanics.conditions)
  assert.deepEqual(replay.state.enemies.map(enemy => enemy.hp), after.enemies.map(enemy => enemy.hp))
  return body
}

test('видимость каждой цели, общий урон кислоты и дротиков, отказ без расхода', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  for (const [code, id, slot, damage] of [['PHB-ACID', 'acid-splash', 0, 18], ['PHB-DART', 'magic-missile', 2, 20]]) {
    const scene = await encounter(server, admin, code, id, { invisible: true })
    const fields = slot ? { slot_level: slot } : {}
    await refused(scene, { ...fields, target_ids: ['left', 'right'] }, 'SPELL_TARGET_REQUIRES_SIGHT')
    const body = await committed(server, scene, { ...fields, target_id: 'left' }, slot, { left: damage, right: 0 })
    assert.equal(events(body, 'DieRolled').filter(event => event.payload.purpose === 'spell_damage:' + id).length, 1)
  }
})

test('попадание, точный срок эффектов и цена заклинаний по одной цели', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  const wall = await encounter(server, admin, 'PHB-WALL', 'shocking-grasp', { wall: true, adjacent: true })
  await refused(wall, { target_id: 'left' }, 'TRAJECTORY_BLOCKED')
  const noGem = await encounter(server, admin, 'PHB-NOGEM', 'chromatic-orb')
  await refused(noGem, { target_id: 'left', slot_level: 1, spell_option: 'acid' }, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
  const scenes = []
  for (const [code, id, settings, slot, damage, condition, duration] of [
    ['PHB-FROST', 'ray-of-frost', {}, 0, 24, 'speed-reduced-10', 'until-source-next-turn'],
    ['PHB-TOUCH', 'chill-touch', {}, 0, 24, 'healing-blocked', 'until-source-next-turn'],
    ['PHB-SHOCK', 'shocking-grasp', { adjacent: true }, 0, 24, 'no-reactions', 'until-next-turn'],
    ['PHB-GUIDE', 'guiding-bolt', { characterClass: 'cleric' }, 3, 36, 'guiding-bolt-advantage', 'source-turns:2'],
    ['PHB-ORB', 'chromatic-orb', { diamond: true }, 3, 40],
  ]) {
    const scene = await encounter(server, admin, code, id, settings)
    const fields = { ...(slot ? { slot_level: slot } : {}), ...(settings.diamond ? { spell_option: 'poison' } : {}) }
    if (settings.diamond) {
      await refused(scene, { target_id: 'left', slot_level: slot, spell_option: 'psychic' }, 'SPELL_OPTION_REQUIRED', 'option')
    }
    await refused(scene, { ...fields, target_id: 'far' }, 'TARGET_OUT_OF_RANGE')
    const command = { ...fields, target_id: 'left' }
    const body = await committed(server, scene, command, slot, { left: damage, right: 0 })
    if (condition) {
      const effect = events(body, 'ConditionAdded').find(event => event.payload.condition === condition)
      assert.equal(effect?.payload.duration, duration, code)
      assert.equal(effect.payload.source_actor, caster)
    } else {
      assert.equal(events(body, 'DamageApplied')[0].payload.damage_type, 'poison')
      assert.equal((await scene.room()).players[0].inventory.find(item => item.id === 'gem')?.quantity, 1)
    }
    scenes.push({ scene, command })
  }
  await server.restart()
  for (const { scene, command } of scenes) assert.equal(expectStatus(await scene.cast(command)).idempotent_replay, true)
})

test('лучи распределяются в указанном порядке с отдельными атаками, одним действием и одной ценой', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  for (const [code, id, settings, slot, order, loss] of [
    ['PHB-RAYS', 'scorching-ray', {}, 4, ['right', 'right', 'left', 'right', 'left'], { left: 24, right: 36 }],
    ['PHB-BLAST', 'eldritch-blast', { characterClass: 'warlock' }, 0, ['right', 'left', 'right'], { left: 10, right: 20 }],
  ]) {
    const scene = await encounter(server, admin, code, id, settings)
    const fields = { ...(slot ? { slot_level: slot } : {}), target_ids: ['left', 'right'] }
    await refused(scene, { ...fields, beam_target_ids: order.slice(1) }, 'INVALID_BEAM_TARGETS', 'short')
    await refused(scene, { ...fields, beam_target_ids: ['far', ...order.slice(1)] }, 'INVALID_BEAM_TARGETS', 'forged')
    await refused(scene, { ...fields, beam_target_ids: order.map(() => 'left') }, 'INVALID_BEAM_TARGETS', 'unused')
    const command = { ...fields, beam_target_ids: order }
    const body = await committed(server, scene, command, slot, loss)
    assert.deepEqual(events(body, 'DamageApplied').map(event => event.target_ids[0]), order)
    assert.deepEqual(events(body, 'AttackResolved').map(event => event.target_ids[0]), order)
    const changed = await scene.cast({ ...command, beam_target_ids: [...order.slice(1), order[0]] })
    assert.equal(changed.status, 409)
    assert.equal(changed.body.code, 'IDEMPOTENCY_CONFLICT')
  }
})

test('Ведьмин снаряд сохраняет связь после перезапуска, другое действие её обрывает', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  const scene = await encounter(server, admin, 'PHB-WITCH', 'witch-bolt')
  const { code, player } = scene
  const { client: observer } = await addPlayer(server, admin, code, { heroIds: ['observer'] })
  const repeat = { command_type: 'UseCombatAction', actor_id: caster, action_id: 'witch-bolt-repeat', target_id: 'left' }
  const send = (key, command) => sendCommand(player, code, key, command)
  const next = async key => expectStatus(await send(key, { command_type: 'EndTurn', actor_id: caster }))
  const hasAction = async client => {
    const state = expectStatus(await client.get('/api/rooms/' + code)).state
    const hero = state.players.find(actor => actor.id === caster)
    return (hero.combatActions ?? []).some(action => action.id === repeat.action_id)
  }
  assert.equal(await hasAction(player), false)
  await committed(server, scene, { target_id: 'left', slot_level: 3 }, 3, { left: 36 })
  await next('turn-2')
  await server.restart()
  assert.equal(await hasAction(player), true)
  assert.equal(await hasAction(observer), false)
  const before = await scene.room()
  assert.equal((await sendCommand(observer, code, 'forged', repeat)).status, 403)
  const wrong = await send('wrong-target', { ...repeat, target_id: 'right' })
  assert.equal(wrong.body.code, 'WITCH_BOLT_TARGET_MISMATCH')
  assert.equal((await scene.room()).state_version, before.state_version)
  const result = expectStatus(await send('repeat', repeat))
  assert.equal(events(result, 'DamageApplied')[0].payload.applied_amount, 12)
  assert.equal(events(result, 'DamageApplied')[0].payload.damage_type, 'lightning')
  for (const type of ['AttackResolved', 'SpellCast', 'ResourceSpent', 'HealingApplied']) assert.equal(events(result, type).length, 0)
  assert.equal(expectStatus(await send('repeat', repeat)).idempotent_replay, true)
  const after = await scene.room()
  assert.equal(after.enemies.find(enemy => enemy.id === 'left').hp, 102)
  assert.equal(after.mechanics.combat.action_economy.caster.action, false)
  assert.deepEqual(after.mechanics.resources, before.mechanics.resources)
  await next('turn-3')
  const dash = expectStatus(await send('dash', { command_type: 'UseCombatAction', actor_id: caster, action_id: 'dash' }))
  assert.equal(events(dash, 'ConcentrationEnded')[0].payload.reason, 'action-other')
  assert.equal(await hasAction(player), false)
  await next('turn-4')
  const ended = await scene.room()
  assert.equal((await send('no-link', repeat)).body.code, 'WITCH_BOLT_NOT_ACTIVE')
  assert.equal((await scene.room()).state_version, ended.state_version)
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(journal.state.mechanics.concentration, ended.mechanics.concentration)
  assert.equal(journal.events.filter(e => e.event_type === 'DamageApplied' && e.payload.continuation).length, 1)
})
