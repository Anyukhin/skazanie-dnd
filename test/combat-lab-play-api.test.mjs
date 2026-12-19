import assert from 'node:assert/strict'
import test from 'node:test'
import { createCampaign, createClient, expectStatus, registerUser, setupAdmin, startTestServer } from './kit/http.mjs'
import { buildCombatLabState } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const root = '/api/admin/combat-lab'
const play = root + '/play'
const step = play + '/step'
const cursor = ({ id, version }) => ({ id, version })

test('личная арена — права, ручное заклинание, автодействие и возврат к герою', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-lab-play-' })
  const { client: admin } = await setupAdmin(server)
  const { client: player } = await registerUser(server)
  for (const [client, denied] of [[createClient(server), 401], [player, 403]]) {
    expectStatus(await client.get(root + '/spells'), denied)
    expectStatus(await client.get(play), denied)
    expectStatus(await client.post(play, { seed: 1 }), denied)
    expectStatus(await client.post(step, {}), denied)
    expectStatus(await client.delete(play), denied)
  }
  assert.equal(expectStatus(await admin.get(play)), null)
  const catalog = expectStatus(await admin.get(root + '/spells'))
  assert.ok(catalog.levels['cleric-3'].ids.includes('bless'))
  const first = expectStatus(await admin.post(play, { seed: 1, scenario: 'concentration' }))
  const actor = first.actorId
  assert.ok(first.view.players.find(hero => hero.id === actor).combatSpells.some(spell => spell.id === 'bless' && spell.prepared))
  assert.ok(first.view.enemies.every(enemy => enemy.hp == null))
  const spell = { command_type: 'CastSpell', spell_id: 'bless', actor_id: actor, target_id: actor, target_ids: [actor] }
  const cast = { ...cursor(first), command: spell }
  expectStatus(await admin.post(step, { ...cast, command: { ...spell, actor_id: 'enemy' } }), 403)
  expectStatus(await admin.post(step, { ...cast, command: { command_type: 'EndCombat', actor_id: actor } }), 400)
  expectStatus(await admin.post(step, { ...cast, command: { ...spell, spell_id: 'fireball' } }), 400)
  assert.deepEqual(expectStatus(await admin.get(play)).frame, first.frame)
  const [a, b] = await Promise.all([admin.post(step, cast), admin.post(step, cast)])
  const after = expectStatus(a)
  assert.deepEqual(expectStatus(b), after)
  assert.equal(after.view.mechanics.combat.action_economy[actor].action, false)
  assert.equal(expectStatus(await admin.post(step, cursor(first)), 409).code, 'IDEMPOTENCY_CONFLICT')
  const auto = expectStatus(await admin.post(step, cursor(after)))
  const restored = expectStatus(await admin.get(play))
  assert.deepEqual(restored.frame, auto.frame)
  assert.ok(restored.frames.length > auto.frames.length)
  const resumed = expectStatus(await admin.post(step, { ...cursor(auto), command: { command_type: 'EndTurn', actor_id: auto.actorId } }))
  assert.ok(resumed.version > auto.version)
  expectStatus(await admin.delete(play, { body: cursor(auto) }), 409)
  expectStatus(await admin.delete(play, { body: cursor(resumed) }))
  assert.equal(expectStatus(await admin.get(play)), null)
})

test('отряд с выбранной магией и копия героя проходят через одну арену без записи в исходную кампанию', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-lab-copy-' })
  const { client: admin } = await setupAdmin(server)
  const config = {
    mapId: 'open-courtyard',
    party: [{ source: 'class', classId: 'cleric', level: 3, x: 0, y: 0, spellIds: ['bless', 'sacred-flame'] }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:goblin', x: 8, y: 5 }],
  }
  const source = await buildCombatLabState(config)
  source.sessionCode = 'PLAY-SOURCE'
  source.enemies = []
  await createCampaign(admin, { code: source.sessionCode, state: source })
  const readSource = () => readJournal(server, source.sessionCode)
  const before = await readSource()
  const first = expectStatus(await admin.post(play, { seed: 1, config }))
  assert.ok(first.view.players[0].combatSpells.some(spell => spell.id === 'bless' && spell.prepared))

  // Копию героя можно довести до конца боя без записи в исходную кампанию.
  const party = [{ source: 'hero', campaignId: source.sessionCode, heroId: source.players[0].id, x: 0, y: 0 }]
  let battle = expectStatus(await admin.post(play, { seed: 1, config: { ...config, party } }))
  expectStatus(await admin.delete(play, { body: cursor(first) }), 409)
  for (let i = 0; i < 80 && !battle.finished; i++) {
    battle = expectStatus(await admin.post(step, cursor(battle)))
  }
  assert.equal(battle.finished, true)
  assert.ok(battle.reason)
  assert.equal(battle.view, null)
  expectStatus(await admin.post(step, cursor(battle)), 409)
  expectStatus(await admin.delete(play, { body: cursor(battle) }))
  assert.equal(expectStatus(await admin.get(play)), null)
  assert.deepEqual(await readSource(), before)
})

test('согласие на автоход в комнате не передаёт ручное управление и скрытые сведения', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-lab-auto-' })
  const { client: host } = await setupAdmin(server)
  const { client: friend, user } = await registerUser(server)
  const rooms = '/api/combat-lab/rooms'
  const config = {
    mapId: 'open-courtyard',
    party: [{ source: 'class', classId: 'fighter', level: 3, x: 0, y: 0 }],
    // У гоблина хватает ОЗ не всегда, а после победы уже нет ручного хода.
    enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 7, y: 4 }],
  }
  const created = expectStatus(await host.post(rooms, { config, seed: 1 }))
  const room = rooms + '/' + created.code
  const fight = room + '/play'
  let lobby = expectStatus(await friend.post(room + '/join', {}))
  config.party[0].ownerId = user.id
  lobby = expectStatus(await friend.post(room + '/setup', { version: lobby.version, config, seed: 1 }))
  lobby = expectStatus(await host.post(room + '/ready', { version: lobby.version, ready: true }))
  lobby = expectStatus(await friend.post(room + '/ready', { version: lobby.version, ready: true, auto: true }))
  const battle = expectStatus(await host.post(fight, { version: lobby.version }))
  const mine = expectStatus(await friend.get(fight))
  assert.equal(mine.canAct, true)
  assert.equal(battle.canAct, false)
  assert.equal(battle.canAuto, true)
  assert.deepEqual(battle.heroIds, [])
  assert.deepEqual(mine.heroIds, [battle.actorId])
  assert.ok(battle.view.enemies.every(enemy => enemy.hp == null && enemy.maxHp == null))
  const enemy = battle.frame.actors.find(actor => actor.side === 'enemy')
  assert.equal(enemy.healthHidden, true)
  assert.equal(enemy.maxHp, 1)
  assert.deepEqual(enemy.arsenal, [])
  assert.deepEqual(enemy.resources, {})
  const move = { ...cursor(battle), command: { command_type: 'MoveActor', actor_id: battle.actorId, to: { x: 1, y: 0 } } }
  expectStatus(await host.post(fight + '/step', move), 403)
  const moved = expectStatus(await friend.post(fight + '/step', move))
  assert.equal(moved.frame.actors.find(actor => actor.id === battle.actorId).x, 1)
  const auto = expectStatus(await host.post(fight + '/step', cursor(moved)))
  const resumed = expectStatus(await friend.get(fight + '?after=' + moved.frame.index))
  assert.deepEqual(resumed.frames, auto.frames)
  assert.equal(resumed.version, auto.version)
  assert.equal(resumed.canAct, true)
  assert.deepEqual(resumed.heroIds, mine.heroIds)
})

test('Щит показывает итоговый КД против атаки огра и сохраняет подтверждённый промах', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-lab-shield-' })
  const { client: admin } = await setupAdmin(server)
  let battle = expectStatus(await admin.post(play, { seed: 1, config: {
    mapId: 'salt-wharf',
    party: [{ source: 'class', classId: 'wizard', level: 5, x: 2, y: 6 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 16, y: 4 }],
  } }))
  const actor = battle.actorId
  const target = battle.view.enemies[0].id
  const order = async command => {
    battle = expectStatus(await admin.post(step, { ...cursor(battle), command: { actor_id: actor, ...command } }))
  }
  await order({ command_type: 'CastSpell', spell_id: 'fire-bolt', target_id: target })
  await order({ command_type: 'MoveActor', to: { x: 5, y: 6 } })
  await order({ command_type: 'EndTurn' })
  assert.equal(battle.view.mechanics.combat.reaction_window.actor_id, actor)
  await order({ command_type: 'UseCombatAction', action_id: 'cast:shield', target_id: target })
  const frame = battle.frames.find(item => item.gameEvents.some(event => event.event_type === 'AttackResolved'))
  const attack = frame.gameEvents.find(event => event.event_type === 'AttackResolved')
  assert.equal(attack.payload.hit, false)
  assert.equal(attack.payload.shielded_by_reaction, true)
  const record = battle.view.battleLog.find(entry => entry.id === attack.event_id)
  assert.equal(attack.payload.armor_class, 12, 'Исходный бросок сохраняется до реакции')
  assert.match(frame.events.find(event => event.id === attack.event_id).text, /не попала.*14 против КД 17/u)
  assert.equal(record.roll.hit, false)
  assert.equal(record.blocked, true)
  assert.equal(record.roll.difficulty, undefined, 'Закрытые детали броска противника не добавляются в проекцию')
})

test('точное движение внутри одной позиции и прицел сохраняются в кадрах, после перезагрузки и автохода', { timeout: runnerTimeout(90_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-lab-metric-' })
  const { client: admin } = await setupAdmin(server)
  let battle = expectStatus(await admin.post(play, { seed: 1, config: {
    mapId: 'salt-wharf',
    party: [{ source: 'class', classId: 'wizard', level: 5, x: 2, y: 6 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 16, y: 4 }],
  } }))
  const actor = battle.actorId
  const marker = frame => frame.actors.find(entry => entry.id === actor).combat_point
  const point = { x: 3.318, z: 9.144 }
  const to = { x: 2, y: 6 }
  const move = { ...cursor(battle), command: { command_type: 'MoveActor', actor_id: actor, to, combat_point: point } }
  expectStatus(await admin.post(step, { ...move, command: { ...move.command, to: { x: 5, y: 6 } } }), 400)
  const moved = expectStatus(await admin.post(step, move))
  assert.deepEqual(expectStatus(await admin.post(step, move)), moved)
  const different = { ...move, command: { ...move.command, combat_point: { ...point, x: 3.5 } } }
  assert.equal(expectStatus(await admin.post(step, different), 409).code, 'IDEMPOTENCY_CONFLICT')
  assert.deepEqual(marker(moved.frame), point)
  assert.deepEqual(moved.view.mechanics.positions[actor].combat_point, point)
  const event = moved.frames.flatMap(frame => frame.gameEvents).find(entry => entry.event_type === 'ActorMoved')
  assert.deepEqual(event.payload.combat_point, point)
  assert.deepEqual(event.payload.combat_path.at(-1), point)
  assert.ok(Math.abs(event.payload.distance * 0.3048 - 0.27) < 0.001)
  assert.match(moved.frame.events.find(entry => entry.id === event.event_id).text, /0,27 м/u)
  // Фонарь у восточного настила закрывает прежнюю траекторию. Открытый
  // участок мостков рядом позволяет достать огра краем того же взрыва.
  const blocked = { command_type: 'CastSpell', spell_id: 'fireball', actor_id: actor, to: { x: 16, y: 4 }, combat_point: { x: 24.12, z: 6.11 } }
  assert.equal(expectStatus(await admin.post(step, { ...cursor(moved), command: blocked }), 400).code, 'TRAJECTORY_BLOCKED')
  const aim = { x: 22.91, z: 9.42 }
  const command = { ...blocked, to: { x: 15, y: 6 }, combat_point: aim }
  expectStatus(await admin.post(step, { ...cursor(moved), command: { ...command, to } }), 400)
  battle = expectStatus(await admin.post(step, { ...cursor(moved), command }))
  const cast = battle.frames.flatMap(frame => frame.gameEvents).find(entry => entry.event_type === 'SpellCast')
  assert.deepEqual(cast.payload.combat_point, aim)
  assert.deepEqual(marker(battle.frame), point)
  const auto = expectStatus(await admin.post(step, cursor(battle)))
  const resumed = expectStatus(await admin.get(play))
  assert.equal(resumed.version, auto.version)
  assert.deepEqual(marker(resumed.frames.find(frame => frame.index === moved.frame.index)), point)
  assert.deepEqual(marker(resumed.frame), point)
})
