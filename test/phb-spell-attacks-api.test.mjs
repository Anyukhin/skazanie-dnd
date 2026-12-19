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

async function encounter(server, admin, code, id, { level = 11, characterClass = 'wizard', adjacent = false, invisible = false, diamond = false, wall = false, gear = [] } = {}) {
  const abilities = { str: 10, dex: 10, con: 12, int: 18, wis: 18, cha: 18 }
  const enemy = (id, x, y) => ({
    id, name: id, x, y, hp: 150, maxHp: 150, armor: 12, speed: 30, alive: true,
    abilities: { ...abilities, dex: 8 }, attackBonus: 1, attackRange: 5, damageDice: 4, damageBonus: 0,
  })
  const inventory = diamond ? [await materializeCatalogItem('srd_5_2_1:diamond-50gp', { id: 'gem', quantity: 1 })] : []
  inventory.push(...gear)
  if (['witch-bolt', 'flame-blade'].includes(id)) {
    inventory.push(await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'pouch', quantity: 1 }))
  }
  if (id === 'swift-quiver') {
    inventory.push(await materializeCatalogItem('srd_5_2_1:longbow', { id: 'bow', quantity: 1, equipped: true }))
    inventory.push(await materializeCatalogItem('srd_5_2_1:arrows-20', { id: 'quiver', quantity: 1 }))
  }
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
  if (['swift-quiver', 'conjure-volley'].includes(id)) state.players[0].creationBenefits = { expanded_spells: [id] }
  if (['flame-blade', 'vampiric-touch'].includes(id)) {
    state.players[0].knownSpellIds.push('detect-magic')
    state.players[0].preparedSpellIds.push('detect-magic')
  }
  if (id === 'vampiric-touch') {
    state.players[0].hp = 30
    // Вторая цель должна быть в радиусе касания. По диагонали расстояние уже 2,16 м.
    state.enemies[1].x = 1
    state.enemies.push(enemy('diagonal', 2, 2))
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

test('клинок и касание повторяют рукопашную атаку по новой цели без повторного каста', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  for (const [code, id, action, characterClass] of [
    ['PHB-BLADE', 'flame-blade', 'flame-blade-strike', 'druid'],
    ['PHB-VAMP', 'vampiric-touch', 'vampiric-touch-repeat', 'wizard'],
  ]) {
    const blade = id === 'flame-blade'
    const { room, cast, player } = await encounter(server, admin, code, id, { characterClass, adjacent: true })
    const use = (key, fields) => sendCommand(player, code, key, { actor_id: caster, ...fields })
    const strike = { command_type: 'UseCombatAction', action_id: action, target_id: blade ? 'left' : 'right' }
    const first = expectStatus(await cast({ slot_level: 4, ...(blade ? {} : { target_id: 'left' }) }))
    assert.equal(events(first, 'AttackResolved').length, blade ? 0 : 1)
    if (!blade) expectStatus(await use('turn', { command_type: 'EndTurn' }))
    const before = await room()
    assert.equal(before.mechanics.combat.action_economy.caster.action, true)
    const refused = await use('far', { ...strike, target_id: 'far' })
    assert.equal(refused.status, 400)
    if (!blade) {
      const diagonal = await use('diagonal', { ...strike, target_id: 'diagonal' })
      assert.equal(expectStatus(diagonal, 400).code, 'TARGET_OUT_OF_RANGE')
    }
    assert.equal((await room()).state_version, before.state_version)
    const result = expectStatus(await use('strike', strike))
    assert.equal(events(result, 'DamageApplied')[0].payload.applied_amount, 24)
    assert.equal(events(result, 'SpellCast').length, 0)
    assert.equal(events(result, 'ResourceSpent').length, 0)
    assert.equal(events(result, 'AttackResolved').length, 1)
    assert.equal(expectStatus(await use('strike', strike)).idempotent_replay, true)
    const after = await room()
    if (!blade) assert.equal(after.players[0].hp, 54)
    assert.equal(after.mechanics.combat.action_economy.caster.action, false)
    assert.deepEqual(after.mechanics.resources, before.mechanics.resources)
    const journal = await readJournal(server, code, { useSnapshots: false })
    assert.deepEqual(journal.state.mechanics.concentration, after.mechanics.concentration)
    expectStatus(await use('another-turn', { command_type: 'EndTurn' }))
    const change = expectStatus(await use('replace', { command_type: 'CastSpell', spell_id: 'detect-magic', slot_level: 1 }))
    assert.ok(events(change, 'ConcentrationEnded').some(event => event.payload.reason === 'replaced'))
    expectStatus(await use('after-replacement', { command_type: 'EndTurn' }))
    assert.equal((await use('after-end', strike)).status, 400)
  }
})

test('лоза повторяет проверку по новой цели от исходной клетки', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  const code = 'PHB-VINE'
  const { cast, room, player } = await encounter(server, admin, code, 'grasping-vine', { characterClass: 'druid' })
  const first = expectStatus(await cast({ slot_level: 4, to: { x: 2, y: 1 }, target_ids: ['left'] }))
  assert.equal(events(first, 'ActorMoved')[0].payload.to.x, 3)
  expectStatus(await sendCommand(player, code, 'next', { actor_id: caster, command_type: 'EndTurn' }))
  const command = { command_type: 'UseCombatAction', actor_id: caster, action_id: 'grasping-vine-pull', target_id: 'right' }
  const prior = await room()
  const far = await sendCommand(player, code, 'far', { ...command, target_id: 'far' })
  assert.equal(far.status, 400)
  assert.equal((await room()).state_version, prior.state_version)
  const result = expectStatus(await sendCommand(player, code, 'pull', command))
  assert.equal(events(result, 'SpellSavingThrowResolved')[0].payload.saved, false)
  const movement = events(result, 'ActorMoved')[0]
  assert.equal(movement.target_ids[0], 'right')
  assert.deepEqual(movement.payload.to, { x: 3, y: 2 })
  assert.notDeepEqual(movement.payload.to, events(first, 'ActorMoved')[0].payload.to)
  assert.equal(movement.payload.spend_movement, false)
  assert.equal((await room()).mechanics.combat.action_economy.caster.bonus_action, false)
  assert.equal(expectStatus(await sendCommand(player, code, 'pull', command)).idempotent_replay, true)
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.deepEqual(journal.state.mechanics.positions, (await room()).mechanics.positions)
})

test('Быстрый колчан даёт два выстрела за одно бонусное действие и сохраняет боеприпасы залпа', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  // Расширенный список изолирует боевое правило от выдачи «Тайнами магии».
  const code = 'PHB-QUIVER'
  const { cast, room, player } = await encounter(server, admin, code, 'swift-quiver', { characterClass: 'bard' })
  expectStatus(await cast({ slot_level: 5 }))
  const volley = { command_type: 'UseCombatAction', action_id: 'swift-quiver-volley', actor_id: caster, target_id: 'left', item_id: 'bow' }
  assert.equal((await sendCommand(player, code, 'too-soon', volley)).status, 400)
  expectStatus(await sendCommand(player, code, 'turn', { command_type: 'EndTurn', actor_id: caster }))
  const before = await room()
  const result = expectStatus(await sendCommand(player, code, 'volley', volley))
  assert.equal(events(result, 'AttackResolved').length, 2)
  assert.equal(events(result, 'AmmunitionSpent').length, 0)
  assert.equal(events(result, 'ResourceSpent').length, 0)
  const after = await room()
  assert.equal(after.mechanics.combat.action_economy.caster.bonus_action, false)
  assert.equal(after.mechanics.combat.action_economy.caster.action, true)
  assert.deepEqual(after.players[0].inventory, before.players[0].inventory)
  assert.equal(expectStatus(await sendCommand(player, code, 'volley', volley)).idempotent_replay, true)
  const regular = expectStatus(await sendCommand(player, code, 'normal', { command_type: 'MakeAttack', actor_id: caster, target_id: 'left', item_id: 'bow' }))
  assert.equal(events(regular, 'AmmunitionSpent').length, 1)
  const journal = await readJournal(server, code, { useSnapshots: false })
  assert.equal(journal.events.filter(e => e.event_type === 'AmmunitionSpent').length, 1)
})

test('Завеса стрел переносит в область только имеющиеся выстрелы, сумка их не заменяет', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  const arrows = await materializeCatalogItem('srd_5_2_1:arrows-20', { id: 'arrows', quantity: 1 })
  const bolts = await materializeCatalogItem('srd_5_2_1:bolts-20', { id: 'bolts', quantity: 1 })
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'pouch', quantity: 1 })
  const three = { ...arrows, charges: { current: 3, max: 20 } }
  const fields = { to: { x: 2, y: 1 }, slot_level: 3 }
  const onlyThree = await encounter(server, admin, 'PHB-ARROWS-3', 'cordon-of-arrows', { characterClass: 'ranger', gear: [three, pouch] })
  await refused(onlyThree, fields, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
  const scene = await encounter(server, admin, 'PHB-ARROWS-6', 'cordon-of-arrows', { characterClass: 'ranger', gear: [three, bolts] })
  const result = await committed(server, scene, fields, 3, { left: 0, right: 0 })
  assert.equal(events(result, 'DamageApplied').length, 0)
  const state = await scene.room()
  assert.equal(state.players[0].inventory.some(item => item.id === 'arrows'), false)
  assert.equal(state.players[0].inventory.find(item => item.id === 'bolts').charges.current, 17)
  const area = state.mechanics.active_effects.find(effect => effect.spell_id === 'cordon-of-arrows')
  assert.equal(area.arrows_remaining, 6)
  const journal = await readJournal(server, scene.code, { useSnapshots: false })
  const stock = items => items.map(({ id, catalog_id, quantity, charges }) => ({ id, catalog_id, quantity, charges }))
  assert.deepEqual(stock(journal.state.players[0].inventory), stock(state.players[0].inventory))
  assert.equal(journal.events.filter(e => e.event_type === 'AmmunitionSpent').length, 2)
})

test('тип урона заграждения и залпа соответствует реальному предмету и не требует сумки', options, async t => {
  const server = await startTestServer(t, { dice })
  const { client: admin } = await setupAdmin(server)
  for (const [code, id, characterClass, slot, kind] of [
    ['PHB-BARRAGE', 'conjure-barrage', 'ranger', 3, 'arrows-20'],
    ['PHB-VOLLEY', 'conjure-volley', 'bard', 5, 'bolts-20'],
  ]) {
    const gear = [await materializeCatalogItem('srd_5_2_1:' + kind, { id: 'projectile', quantity: 1 })]
    const scene = await encounter(server, admin, code, id, { characterClass, gear })
    const fields = { to: { x: 6, y: 1 }, slot_level: slot }
    await refused(scene, { ...fields, spell_option: 'slashing' }, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
    const before = await scene.room()
    const result = await committed(server, scene, { ...fields, spell_option: 'piercing' }, slot, {})
    assert.ok(events(result, 'DamageApplied').some(e => e.payload.damage_type === 'piercing'))
    assert.deepEqual((await scene.room()).players[0].inventory, before.players[0].inventory)
  }
})
