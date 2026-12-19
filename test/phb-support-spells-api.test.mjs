import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { materializeCatalogItem, replayEvents, resolveCommand } from './kit/fixtures.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const options = { timeout: runnerTimeout(90_000) }
const caster = 'hero-slot-1'
const ally = 'hero-slot-2'
const hero = (state, id = ally) => state.players.find((actor) => actor.id === id)
const has = (state, condition, id = ally) => state.mechanics.conditions[id]?.some((item) => item.id === condition) ?? false
const cast = (spell_id, target_id = ally, extra = {}) => ({ command_type: 'CastSpell', actor_id: caster, spell_id, target_id, ...extra })

async function campaign(t, code, spells, { characterClass = 'cleric', subclass, inventory = [], conditions = {}, combat = false, casterX = 1, allyX = 2, expanded = [], allySetup = {}, foeSetup = {}, extraEnemies = [], dice = [{ value: 2 }] } = {}) {
  const server = await startTestServer(t, { dice: { format: 'skazanie.test-dice/1', rules: dice } })
  const { client: gm } = await setupAdmin(server)
  const actor = (id, character, x) => ({
    id, character, characterClass: 'fighter', level: 12, proficiency: 4, hp: 10, maxHp: 60, speed: 30, armor: 14,
    abilities: { str: 14, dex: 14, con: 12, int: 10, wis: 18, cha: 16 },
    characterSetupRequired: false, inventory: [], x, y: 1,
  })
  const participants = [caster, ally, 'foe']
  const state = {
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    partyMemberIds: [caster, ally], activePlayerId: caster, character_start_level: 12,
    players: [
      { ...actor(caster, 'Иара', casterX), characterClass, subclass, inventory, creationBenefits: { expanded_spells: expanded }, knownSpellIds: spells, preparedSpellIds: spells },
      { ...actor(ally, 'Бор', allyX), ...allySetup },
    ],
    enemies: [{ ...actor('foe', 'Мертвец', 3), name: 'Мертвец', creature_type: 'undead', hp: 60, alive: true, attackBonus: 4, damageDice: 4, ...foeSetup }, ...extraEnemies],
    scene: { turn: 1, title: 'Часовня', location: 'chapel', cells: Array.from({ length: 60 }, (_, i) => ({
      x: i % 12, y: Math.floor(i / 12), type: 'floor', revealed: true,
    })) },
    mechanics: {
      conditions, world_time: { elapsed_minutes: 0, elapsed_seconds: 0, clock_version: 2 },
      resources: Object.fromEntries([caster, ally].map((id) => [id, Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => ['spell_slots_' + n, { current: 2, max: 2 }]))])),
      combat: combat ? {
        active: true, round: 1, active_index: 0,
        initiative: participants.map((actor_id, i) => ({ actor_id, total: 20 - i })),
        action_economy: Object.fromEntries(participants.map((id) => [id, { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 }])),
      } : { active: false, round: 0, active_index: 0, initiative: [], action_economy: {} },
    },
  }
  await createCampaign(gm, { code, state })
  const { client: owner } = await addPlayer(server, gm, code, { heroIds: [caster] })
  const { client: guest } = await addPlayer(server, gm, code, { heroIds: [ally] })
  return {
    send: async (key, command, status = 200, client = owner) => expectStatus(await sendCommand(client, code, key, command), status),
    room: async (client = owner) => expectStatus(await client.get('/api/rooms/' + code)).state,
    replay: async () => (await readJournal(server, code, { useSnapshots: false })).state,
    server, gm, guest,
  }
}

test('Защита от смерти один раз отменяет гибель от снижения максимума до нуля', options, async (t) => {
  const api = await campaign(t, 'PHB-WARD', ['death-ward'])
  const ward = cast('death-ward')
  await api.send('not-owner', ward, 403, api.guest)
  const applied = await api.send('ward', ward)
  assert.ok(has(applied.authoritative_state, 'death-ward'))
  assert.equal(applied.authoritative_state.mechanics.resources[caster].spell_slots_4.current, 1)
  await api.server.restart()
  assert.equal((await api.send('ward', ward)).idempotent_replay, true)
  const reduce = { command_type: 'ReduceHitPointMaximum', actor_id: caster, target_id: ally, amount: 60 }
  const first = await api.send('reduce', reduce, 200, api.gm)
  assert.equal(hero(first.authoritative_state).maxHp, 60)
  assert.equal(hero(first.authoritative_state).hp, 10)
  assert.equal(has(first.authoritative_state, 'death-ward'), false)
  assert.ok(first.mechanics.some((event) => event.event_type === 'ConditionRemoved' && event.payload.condition === 'death-ward'))
  const second = await api.send('reduce-again', reduce, 200, api.gm)
  assert.ok(second.mechanics.some((event) => event.event_type === 'HeroDied'))
  assert.equal(has(await api.replay(), 'death-ward'), false)
})

test('Восстановление требует подходящего состояния и убирает только выбранное', options, async (t) => {
  const dust = await materializeCatalogItem('srd_5_2_1:material-diamond-dust-100gp', { id: 'dust', quantity: 2 })
  const api = await campaign(t, 'PHB-RESTORE', ['lesser-restoration', 'greater-restoration'], {
    inventory: [dust], conditions: { [ally]: [{ id: 'poisoned' }, { id: 'blinded' }, { id: 'exhaustion:3' }, { id: 'unconscious', spell_id: 'sleep', effect_id: 'sleep:old' }] },
  })
  const lesser = (spell_option) => cast('lesser-restoration', ally, { spell_option })
  const greater = (spell_option) => cast('greater-restoration', ally, { spell_option })
  const reject = await api.send('no-condition', lesser('paralyzed'), 400)
  assert.equal(reject.code, 'RESTORATION_EFFECT_NOT_FOUND')
  await api.send('no-stone', greater('petrified'), 400)
  const initial = await api.room()
  assert.equal(initial.mechanics.resources[caster].spell_slots_2.current, 2)
  assert.equal(initial.mechanics.resources[caster].spell_slots_5.current, 2)
  assert.equal(hero(initial, caster).inventory.find((item) => item.id === 'dust').quantity, 2)
  const clean = (await api.send('clean', lesser('poisoned'))).authoritative_state
  assert.ok(has(clean, 'blinded'))
  assert.ok(!has(clean, 'poisoned'))
  const rested = (await api.send('rested', greater('exhaustion'))).authoritative_state
  assert.ok(has(rested, 'exhaustion:2'))
  assert.ok(!has(rested, 'exhaustion:3'))
  assert.equal(hero(rested, caster).inventory.find((item) => item.id === 'dust').quantity, 1)
  await api.send('drain', { command_type: 'ReduceHitPointMaximum', actor_id: caster, target_id: ally, amount: 8 }, 200, api.gm)
  assert.equal(hero(await api.room()).maxHp, 52)
  await api.server.restart()
  const restored = (await api.send('restore-max', greater('hit-point-maximum'))).authoritative_state
  assert.equal(hero(restored).maxHp, 60)
  assert.equal(hero(restored).hp, 10)
  assert.ok(has(restored, 'unconscious'))
  assert.equal(hero(restored, caster).inventory.some((item) => item.id === 'dust'), false)
  assert.equal((await api.send('restore-max', greater('hit-point-maximum'))).idempotent_replay, true)
  const replay = await api.replay()
  assert.equal(hero(replay).maxHp, 60)
  assert.ok(has(replay, 'blinded'))
  assert.ok(has(replay, 'exhaustion:2'))
})

test('Снятие проклятия освобождает от двух источников. Чужие состояния остаются', options, async (t) => {
  const dust = await materializeCatalogItem('srd_5_2_1:material-diamond-dust-100gp', { id: 'dust', quantity: 1 })
  const api = await campaign(t, 'PHB-CURSE', ['remove-curse', 'greater-restoration'], {
    inventory: [dust], conditions: { [ally]: [
      { id: 'hexed:foe', spell_id: 'hex', source_actor: 'foe', effect_id: 'hex:one' },
      { id: 'bestow-curse:attack', spell_id: 'bestow-curse', source_actor: 'foe', effect_id: 'bestow-curse:two' },
      { id: 'charmed', spell_id: 'hypnotic-pattern', effect_id: 'pattern:1' },
      { id: 'incapacitated', spell_id: 'hypnotic-pattern', effect_id: 'pattern:1' },
      { id: 'speed-zero', spell_id: 'hypnotic-pattern', effect_id: 'pattern:1' },
      { id: 'incapacitated', spell_id: 'other', effect_id: 'other:2' },
    ] },
  })
  const ambiguous = await api.send('one-curse', cast('greater-restoration', ally, { spell_option: 'curse' }), 400)
  assert.equal(ambiguous.code, 'RESTORATION_EFFECT_AMBIGUOUS')
  const result = await api.send('all-curses', cast('remove-curse'))
  const state = result.authoritative_state
  assert.ok(!has(state, 'hexed:foe'))
  assert.ok(!has(state, 'bestow-curse:attack'))
  assert.ok(has(state, 'charmed'))
  assert.equal(state.mechanics.resources[caster].spell_slots_5.current, 2)
  await api.send('one-charm', cast('greater-restoration', ally, { spell_option: 'charmed' }))
  const replay = await api.replay()
  assert.deepEqual(replay.mechanics.conditions[ally].map((c) => c.effect_id), ['other:2'])
})

test('Маяк надежды максимизирует кость и сохраняет прибавку домена Жизни', options, async (t) => {
  const api = await campaign(t, 'PHB-BEACON', ['beacon-of-hope', 'cure-wounds'], { subclass: 'Домен жизни' })
  await api.send('hope', cast('beacon-of-hope'))
  const healed = await api.send('cure', cast('cure-wounds', ally, { slot_level: 1 }))
  const result = healed.mechanics.find((event) => event.event_type === 'HealingApplied' && event.target_ids.includes(ally)).payload
  assert.equal(result.disciple_of_life_bonus, 3)
  assert.equal(result.maximized_by, 'beacon-of-hope')
  assert.equal(result.applied_amount, 15) // 8 + Мудрость 4 + 3 за домен
  assert.equal(hero(healed.authoritative_state, caster).hp, 13)
})

test('Полное исцеление требует видеть цель, снимает слепоту и глухоту', options, async (t) => {
  const api = await campaign(t, 'PHB-HEAL', ['heal', 'lesser-restoration'], {
    conditions: { [caster]: [{ id: 'blinded' }], [ally]: [{ id: 'blinded' }, { id: 'deafened' }, { id: 'poisoned' }] },
  })
  const rejected = await api.send('blind', cast('heal'), 400)
  assert.equal(rejected.code, 'SPELL_TARGET_REQUIRES_SIGHT')
  assert.equal((await api.room()).mechanics.resources[caster].spell_slots_6.current, 2)
  await api.send('see', cast('lesser-restoration', caster, { spell_option: 'blinded' }))
  const healed = (await api.send('heal', cast('heal'))).authoritative_state
  assert.equal(hero(healed).hp, 60)
  assert.ok(!has(healed, 'blinded'))
  assert.ok(!has(healed, 'deafened'))
  assert.ok(has(healed, 'poisoned'))
})

test('Аура живучести открывает бонусное действие только заклинателю и только при концентрации', options, async (t) => {
  const api = await campaign(t, 'PHB-VITALITY', ['aura-of-vitality'], { characterClass: 'paladin', combat: true })
  const action = { command_type: 'UseCombatAction', actor_id: caster, action_id: 'aura-of-vitality-heal', target_id: ally }
  const offered = (state) => hero(state, caster).combatActions.some((a) => a.id === action.action_id)
  assert.ok(!offered(await api.room()))
  await api.send('not-yet', action, 400)
  const opened = await api.send('vitality', cast('aura-of-vitality', caster))
  const state = opened.authoritative_state
  assert.equal(hero(state).hp, 10)
  assert.equal(state.mechanics.resources[caster].spell_slots_3.current, 1)
  assert.equal(state.mechanics.combat.action_economy[caster].action, false)
  assert.equal(state.mechanics.combat.action_economy[caster].bonus_action, true)
  assert.ok(offered(state))
  assert.ok(!offered(await api.room(api.guest)))
  await api.send('foreign', action, 403, api.guest)
  await api.server.restart()
  assert.ok(offered(await api.room()))
  const healed = await api.send('pulse', action)
  assert.equal(hero(healed.authoritative_state).hp, 14)
  assert.equal(healed.authoritative_state.mechanics.combat.action_economy[caster].bonus_action, false)
  assert.equal(healed.authoritative_state.mechanics.resources[caster].spell_slots_3.current, 1)
  assert.equal((await api.send('pulse', action)).idempotent_replay, true)
  const conflict = await api.send('pulse', { ...action, target_id: 'foe' }, 409)
  assert.equal(conflict.code, 'IDEMPOTENCY_CONFLICT')
  await api.send('spent', action, 400)
  assert.equal(hero(await api.replay()).hp, 14)
})

test('Аура живучести вне боя даёт десять применений, включая лечение себя', options, async (t) => {
  const api = await campaign(t, 'PHB-AURA-TIME', ['aura-of-vitality'], { characterClass: 'paladin' })
  await api.send('open', cast('aura-of-vitality', caster))
  const self = { command_type: 'UseCombatAction', actor_id: caster, action_id: 'aura-of-vitality-self' }
  const first = await api.send('own', self)
  assert.equal(first.authoritative_state.mechanics.world_time.second_remainder, 6)
  assert.equal(hero(first.authoritative_state, caster).hp, 14)
  for (let n = 2; n <= 10; n++) await api.send('own-' + n, self)
  const after = await api.room()
  assert.equal(after.mechanics.world_time.elapsed_minutes, 1)
  assert.equal(hero(after, caster).hp, 50)
  assert.ok(!has(after, 'aura-of-vitality', caster))
  assert.ok(!after.mechanics.concentration[caster])
  await api.send('eleventh', self, 400)
  assert.equal(hero(await api.replay(), caster).hp, 50)
})

async function castWithConsent(api, key, spell, itemId, level) {
  const command = cast(spell)
  const slots = state => state.mechanics.resources[caster]['spell_slots_' + level].current
  const quantity = state => hero(state, caster).inventory.find(item => item.id === itemId)?.quantity ?? 0
  const before = await api.room()
  const answer = (request, action_id) => {
    const window = request.authoritative_state.mechanics.combat.reaction_window
    assert.equal(window.trigger, 'spell-consent')
    assert.equal(window.actor_id, ally)
    assert.equal(request.mechanics.some(event => event.event_type === 'ItemConsumed'), false)
    assert.equal(slots(request.authoritative_state), slots(before))
    assert.equal(quantity(request.authoritative_state), 1)
    return { command_type: 'UseCombatAction', actor_id: ally, action_id, reaction_window_id: window.id }
  }
  const refused = await api.send(key + '-offer', command)
  await api.send(key + '-decline', answer(refused, 'decline-reaction'), 200, api.guest)
  const declined = await api.room()
  assert.equal(quantity(declined), 1)
  assert.equal(slots(declined), slots(before))
  assert.equal(has(declined, spell), false)
  const request = await api.send(key, command)
  const accept = answer(request, 'accept-spell')
  const accepted = await api.send(key + '-accept', accept, 200, api.guest)
  assert.equal((await api.send(key + '-accept', accept, 200, api.guest)).idempotent_replay, true)
  assert.equal((await api.send(key, command)).idempotent_replay, true)
  const after = await api.room()
  assert.equal(quantity(after), 0)
  assert.equal(slots(after), slots(before) - 1)
  assert.ok(has(after, spell))
  return accepted
}

test('Защита от зла и добра расходует святую воду и даёт нежити помеху при атаке', options, async (t) => {
  const holy = await materializeCatalogItem('srd_5_2_1:holy-water', { id: 'flask', quantity: 1 })
  const spell = 'protection-from-evil-and-good'
  const api = await campaign(t, 'PHB-PROTECT', [spell], {
    combat: true, inventory: [holy],
    conditions: {
      [ally]: [{ id: 'charmed', source_actor: 'foe', spell_id: 'charm-person', effect_id: 'old-charm', repeat_save_timing: 'turn-end', save_ability: 'wis', save_dc: 20 }],
    },
  })
  await api.send('hostile', cast(spell, 'foe'), 400)
  const first = await castWithConsent(api, 'protect', spell, 'flask', 1)
  assert.ok(first.mechanics.some((event) => event.event_type === 'ItemConsumed' && event.payload.item_id === 'flask'))
  assert.equal((await api.room()).mechanics.resources[caster].spell_slots_1.current, 1)
  await api.send('end-caster', { command_type: 'EndTurn', actor_id: caster })
  await api.send('end-ally', { command_type: 'EndTurn', actor_id: ally }, 200, api.guest)
  await api.send('decline-reroll', { command_type: 'UseCombatAction', actor_id: ally, action_id: 'decline-reaction' }, 200, api.guest)
  const events = (await readJournal(api.server, 'PHB-PROTECT', { useSnapshots: false })).events
  assert.equal(events.filter(e => e.event_type === 'ItemConsumed' && e.payload.item_id === 'flask').length, 1)
  const repeat = events.find((e) => e.event_type === 'SpellSavingThrowResolved' && e.payload.spell_id === 'charm-person')
  assert.equal(repeat?.payload.mode, 'advantage')
  const attack = events.find((e) => e.event_type === 'AttackResolved' && e.actor_id === 'foe')
  assert.equal(attack?.payload.target_id, ally)
  assert.equal(attack.payload.mode, 'disadvantage')
  assert.ok(attack.payload.condition_disadvantage.includes('target:protection-from-evil-and-good'))
  const noWater = await api.send('dry', cast(spell), 400)
  assert.equal(noWater.code, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
  assert.equal((await api.room()).mechanics.resources[caster].spell_slots_1.current, 1)
})

test('Защита от яда нейтрализует один из двух ядов, сохраняет сопротивление и преимущество', options, async (t) => {
  const poison = (id) => ({
    id: 'poisoned', source_actor: 'foe', effect_id: id, spell_id: 'ray-of-sickness',
    repeat_save_timing: 'turn-end', save_ability: 'con', save_dc: 19,
  })
  const api = await campaign(t, 'PHB-POISON', ['protection-from-poison'], { combat: true, conditions: { [ally]: [poison('first'), poison('second')] } })
  const result = await api.send('protect', cast('protection-from-poison'))
  const poisons = result.authoritative_state.mechanics.conditions[ally].filter((c) => c.id === 'poisoned')
  assert.equal(poisons.length, 1)
  assert.equal(poisons[0].effect_id, 'first')
  const hit = await api.send('damage', { command_type: 'ApplyDamage', actor_id: caster, target_id: ally, damage_type: 'poison', amount: 7 }, 200, api.gm)
  assert.equal(hero(hit.authoritative_state).hp, 7)
  await api.send('end-caster', { command_type: 'EndTurn', actor_id: caster })
  await api.send('end-ally', { command_type: 'EndTurn', actor_id: ally }, 200, api.guest)
  await api.send('decline-reroll', { command_type: 'UseCombatAction', actor_id: ally, action_id: 'decline-reaction' }, 200, api.guest)
  const { events } = await readJournal(api.server, 'PHB-POISON', { useSnapshots: false })
  const save = events.find((e) => e.event_type === 'SpellSavingThrowResolved' && e.payload.spell_id === 'ray-of-sickness')
  assert.equal(save?.payload.mode, 'advantage')
})

test('Аура очищения учитывает вход и выход союзника из радиуса в 30 футов', options, async (t) => {
  // Чужое заклинание барда 12-го уровня в расширенном списке. Получение умения здесь не проверяется.
  const api = await campaign(t, 'PHB-PURITY', ['aura-of-purity'], { characterClass: 'bard', expanded: ['aura-of-purity'], allyX: 8 })
  await api.send('open', cast('aura-of-purity', caster))
  const poison = { command_type: 'ApplyDamage', actor_id: caster, target_id: ally, damage_type: 'poison', amount: 3 }
  const hit = async (id) => hero((await api.send(id, poison, 200, api.gm)).authoritative_state).hp
  const move = async (id, x) => api.send(id, { command_type: 'MoveActor', actor_id: ally, to: { x, y: 1 } }, 200, api.guest)
  assert.equal(await hit('outside'), 7)
  await move('closer', 7)
  assert.equal(await hit('inside'), 6)
  await move('farther', 8)
  assert.equal(await hit('gone'), 3)
  assert.equal(hero(await api.replay()).hp, 3)
})

test('Повторная «Подмога» усиливает новую цель без суммирования прибавок для прежней', options, async (t) => {
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'pouch', quantity: 1 })
  const api = await campaign(t, 'PHB-AID', ['aid'], { inventory: [pouch] })
  const buff = cast('aid', ally, { slot_level: 3 })
  const initial = await api.send('strength', buff)
  assert.equal(hero(initial.authoritative_state).maxHp, 70)
  assert.equal(hero(initial.authoritative_state).hp, 20)
  await api.send('overlap', { ...buff, target_ids: [caster, ally] })
  const after = await api.replay()
  assert.equal(hero(after).maxHp, 70)
  assert.equal(hero(after).hp, 20)
  assert.equal(hero(after, caster).maxHp, 70)
  assert.equal(after.mechanics.resources[caster].spell_slots_3.current, 0)
})

test('Аура жизни поднимает с нуля перед спасброском от смерти, кроме цели с запретом лечения', options, async () => {
  const turn = { command_type: 'EndTurn', actor_id: caster, command_id: 'life-turn', server_authoritative: true }
  const state = {
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0',
    partyMemberIds: [caster, ally], activePlayerId: caster,
    players: [caster, ally].map((id, i) => ({
      id, character: id, characterClass: 'bard', level: 12, hp: i === 0 ? 50 : 0, maxHp: 50, inventory: [], x: i, y: 0,
    })),
    scene: { turn: 1, cells: [0, 1, 2].map((x) => ({ x, y: 0, type: 'floor', revealed: true })) },
    mechanics: {
      concentration: { [caster]: { effect_id: 'aura-of-life:cast' } },
      conditions: {
        [caster]: [{ id: 'aura-of-life', source_actor: caster, effect_id: 'aura-of-life:cast' }],
        [ally]: [{ id: 'unconscious' }],
      },
      combat: {
        active: true, round: 1, active_index: 0, action_economy: {},
        initiative: [{ actor_id: caster, total: 15 }, { actor_id: ally, total: 12 }],
      },
    },
  }
  const context = { allowedActorIds: [caster], serverAuthoritativeCombat: true }
  const raised = await resolveCommand(turn, state, { context, fixed: 9 })
  assert.equal(hero(raised.state).hp, 1)
  assert.ok(!has(raised.state, 'unconscious'))
  state.mechanics.conditions[ally].push({ id: 'healing-blocked', spell_id: 'chill-touch' })
  const blocked = await resolveCommand(turn, state, { context, fixed: 9 })
  assert.equal(hero(blocked.state).hp, 0)
  assert.ok(has(blocked.state, 'unconscious'))
})

test('Записанное восстановление максимума не будит спящего, старое событие повторяется как прежде', options, async () => {
  const state = {
    ruleset_id: 'dnd_5e_2014', players: [{ id: ally, character: 'Бор', characterClass: 'fighter', level: 1, hp: 7, maxHp: 10 }],
    mechanics: { conditions: { [ally]: [{ id: 'unconscious', spell_id: 'sleep', effect_id: 'old' }] } },
  }
  const event = {
    event_type: 'HitPointMaximumIncreased', actor_id: caster, target_ids: [ally],
    payload: { maximum_hp_before: 10, maximum_hp_after: 15, hp_before: 7, hp_after: 7 },
  }
  assert.equal(has(await replayEvents(state, [event]), 'unconscious'), false)
  event.payload.restoration_version = 1
  assert.ok(has(await replayEvents(state, [event]), 'unconscious'))
})

const casterSetup = (characterClass, spells, inventory = []) => ({
  characterClass, knownSpellIds: spells, preparedSpellIds: spells, inventory, hp: 60,
  abilities: { str: 10, dex: 14, con: 14, int: 16, wis: 18, cha: 16 },
})
const asAlly = (command) => ({ ...command, actor_id: ally })
const pouchFor = (id) => materializeCatalogItem('srd_5_2_1:component-pouch', { id, quantity: 1 })

test('Каменная кожа требует пыль и уменьшает физический урон обычного удара', options, async (t) => {
  const dust = await materializeCatalogItem('srd_5_2_1:material-diamond-dust-100gp', { id: 'dust', quantity: 1 })
  const api = await campaign(t, 'PHB-STONE', ['stoneskin'], { characterClass: 'wizard', combat: true, inventory: [dust], foeSetup: { attackBonus: 20 } })
  await api.send('enemy', cast('stoneskin', 'foe'), 400)
  const stone = await castWithConsent(api, 'skin', 'stoneskin', 'dust', 4)
  assert.ok(stone.mechanics.some((event) => event.event_type === 'ItemConsumed' && event.payload.item_id === 'dust'))
  assert.ok(has(stone.authoritative_state, 'stoneskin'))
  await api.send('end-caster', { command_type: 'EndTurn', actor_id: caster })
  await api.send('end-ally', { command_type: 'EndTurn', actor_id: ally }, 200, api.guest)
  const { events } = await readJournal(api.server, 'PHB-STONE', { useSnapshots: false })
  assert.equal(events.filter(e => e.event_type === 'ItemConsumed' && e.payload.item_id === 'dust').length, 1)
  const damage = events.find((e) => e.event_type === 'DamageApplied' && e.actor_id === 'foe')
  assert.equal(damage?.target_ids[0], ally)
  assert.ok(damage.payload.resistant)
  assert.ok(damage.payload.raw_amount > 0)
  assert.equal(damage.payload.applied_amount, Math.floor(damage.payload.raw_amount / 2))
  assert.equal((await api.send('no-dust', cast('stoneskin'), 400)).code, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
})

test('Круг силы даёт преимущество и отменяет половину урона только союзникам в ауре', options, async (t) => {
  const api = await campaign(t, 'PHB-POWER', ['circle-of-power'], {
    characterClass: 'bard', expanded: ['circle-of-power'], combat: true, allyX: 3,
    allySetup: casterSetup('sorcerer', ['fireball'], [await pouchFor('fire-pouch')]),
    foeSetup: { x: 8 }, dice: [{ sides: 20, value: 18 }, { value: 2 }],
  })
  await api.send('circle', cast('circle-of-power', caster))
  await api.send('end', { command_type: 'EndTurn', actor_id: caster })
  await api.send('blast', asAlly({ command_type: 'CastSpell', spell_id: 'fireball', to: { x: 5, y: 1 } }), 200, api.guest)
  const { events, state } = await readJournal(api.server, 'PHB-POWER', { useSnapshots: false })
  const save = (id) => events.find((e) => e.event_type === 'SpellSavingThrowResolved' && e.target_ids.includes(id))?.payload
  assert.equal(save(ally)?.mode, 'advantage')
  assert.equal(save(ally)?.saved, true)
  assert.equal(save('foe')?.mode, 'normal')
  assert.equal(save('foe')?.saved, true)
  assert.equal(hero(state).hp, 60)
  assert.equal(state.enemies[0].hp, 52)
})

test('Сфера неуязвимости остаётся на месте и проверяет исходный круг, сторону и концентрацию', options, async (t) => {
  const api = await campaign(t, 'PHB-GLOBE', ['globe-of-invulnerability', 'detect-magic'], {
    characterClass: 'wizard', inventory: [await pouchFor('globe-pouch')], allyX: 7,
    allySetup: casterSetup('cleric', ['healing-word', 'heal', 'death-ward']),
  })
  await api.send('globe', cast('globe-of-invulnerability', caster))
  await api.server.restart()
  const heal = asAlly(cast('healing-word', caster, { slot_level: 6 }))
  await api.send('foreign', heal, 403)
  const blocked = await api.send('upcast', heal, 200, api.guest)
  const stopped = blocked.mechanics.find((e) => e.event_type === 'SpellCast')
  assert.deepEqual(stopped.target_ids, [])
  assert.equal(stopped.payload.no_effect_reason, 'magical-barrier')
  assert.ok(!blocked.mechanics.some((e) => e.event_type === 'HealingApplied'))
  assert.match(blocked.narration, /преград/iu)
  assert.equal((await api.send('upcast', heal, 200, api.guest)).idempotent_replay, true)
  const before = await api.replay()
  assert.equal(hero(before, caster).hp, 10)
  assert.equal(before.mechanics.resources[ally].spell_slots_6.current, 1)
  await api.send('inside', { command_type: 'MoveActor', actor_id: ally, to: { x: 2, y: 2 } }, 200, api.guest)
  await api.send('low-inside', { ...heal, slot_level: 1 }, 200, api.guest)
  assert.equal(hero(await api.replay(), caster).hp, 16)
  await api.send('back-out', { command_type: 'MoveActor', actor_id: ally, to: { x: 7, y: 1 } }, 200, api.guest)
  await api.send('sixth', asAlly(cast('heal', caster)), 200, api.guest)
  assert.equal(hero(await api.replay(), caster).hp, 60)
  await api.send('move', { command_type: 'MoveActor', actor_id: caster, to: { x: 6, y: 2 } })
  await api.send('outside', asAlly(cast('death-ward', caster)), 200, api.guest)
  const moved = await api.replay()
  assert.ok(has(moved, 'death-ward', caster))
  assert.deepEqual(moved.mechanics.active_effects.find((e) => e.spell_id === 'globe-of-invulnerability')?.center, { x: 1, y: 1 })
  await api.send('replace', cast('detect-magic', caster))
  assert.equal((await api.replay()).mechanics.active_effects.some((e) => e.spell_id === 'globe-of-invulnerability'), false)
})

test('Сфера неуязвимости исключает из внешней области и союзника, и противника', options, async (t) => {
  const api = await campaign(t, 'PHB-GLOBE-BATTLE', ['globe-of-invulnerability'], {
    characterClass: 'wizard', inventory: [await pouchFor('globe-pouch')], allyX: 6, combat: true,
    allySetup: casterSetup('sorcerer', ['fireball', 'magic-missile'], [await pouchFor('fire-pouch')]), foeSetup: { x: 2 },
    extraEnemies: [
      { id: 'outside', name: 'Разведчик', creature_type: 'humanoid', x: 5, y: 2, hp: 40, maxHp: 40, alive: true, armor: 12 },
      { id: 'veiled-guard', name: 'Невидимый спутник', visibility: 'gm_only', x: 2, y: 2, hp: 40, maxHp: 40, alive: true, armor: 12 },
    ],
  })
  await api.send('globe', cast('globe-of-invulnerability', caster))
  await api.send('end', { command_type: 'EndTurn', actor_id: caster })
  const blast = await api.send('fire', asAlly({ command_type: 'CastSpell', spell_id: 'fireball', to: { x: 3, y: 1 } }), 200, api.guest)
  const affected = blast.mechanics.find((e) => e.event_type === 'SpellCast').target_ids
  assert.ok(affected.includes('outside'))
  assert.ok(!affected.includes('foe') && !affected.includes(caster))
  assert.doesNotMatch(JSON.stringify(blast.mechanics), /veiled-guard|Невидимый спутник/u)
  const after = await api.replay()
  assert.equal(hero(after, caster).hp, 10)
  assert.equal(after.enemies.find((e) => e.id === 'foe').hp, 60)
  assert.equal(after.enemies.find((e) => e.id === 'veiled-guard').hp, 40)
  assert.equal(after.enemies.find((e) => e.id === 'outside').hp, 24)
  assert.equal(hero(after).hp, 44)
  assert.equal(after.mechanics.resources[ally].spell_slots_1.current, 2)
})

test('Внешнее облако не бьёт внутри сферы и возвращается после единственного рассеивания', options, async (t) => {
  const globe = 'globe-of-invulnerability'
  const api = await campaign(t, 'PHB-GLOBE-CLOUD', [globe, 'dispel-magic'], {
    characterClass: 'wizard', inventory: [await pouchFor('globe-pouch')], allyX: 8, combat: true,
    allySetup: casterSetup('wizard', ['cloudkill'], [await pouchFor('cloud-pouch')]), foeSetup: { x: 2 },
  })
  await api.send('globe', cast(globe, caster))
  await api.send('end1', { command_type: 'EndTurn', actor_id: caster })
  const cloud = await api.send('cloud', asAlly({ command_type: 'CastSpell', spell_id: 'cloudkill', to: { x: 2, y: 1 } }), 200, api.guest)
  assert.ok(!JSON.stringify(cloud.authoritative_state.mechanics.active_effects).includes('excluded_globe_ids'))
  const effects = (await api.replay()).mechanics.active_effects
  assert.deepEqual(effects.find((e) => e.spell_id === 'cloudkill').excluded_globe_ids, [effects.find((e) => e.spell_id === globe).effect_id])
  await api.send('ally1', { command_type: 'EndTurn', actor_id: ally }, 200, api.guest)
  const protectedState = await api.replay()
  assert.equal(protectedState.enemies[0].hp, 60)
  assert.equal(hero(protectedState, caster).hp, 10)
  const dispel = { command_type: 'CastSpell', actor_id: caster, spell_id: 'dispel-magic', slot_level: 6, to: { x: 1, y: 1 } }
  const simultaneous = await Promise.all([api.send('dispel', dispel), api.send('dispel', dispel)])
  assert.equal(simultaneous.filter((reply) => reply.idempotent_replay).length, 1)
  await api.server.restart()
  const restored = await api.replay()
  assert.deepEqual(restored.mechanics.active_effects.map((e) => e.spell_id), ['cloudkill'])
  assert.equal(restored.mechanics.resources[caster].spell_slots_6.current, 0)
  await api.send('end2', { command_type: 'EndTurn', actor_id: caster })
  await api.send('ally2', { command_type: 'EndTurn', actor_id: ally }, 200, api.guest)
  assert.equal((await api.replay()).enemies[0].hp, 50)
})

test('Сфера неуязвимости гаснет по мировым часам вне боя', options, async (t) => {
  const api = await campaign(t, 'PHB-GLOBE-TIME', ['globe-of-invulnerability'], {
    characterClass: 'wizard', inventory: [await pouchFor('globe-pouch')], allyX: 7,
    allySetup: casterSetup('cleric', ['healing-word']),
  })
  await api.send('globe', cast('globe-of-invulnerability', caster))
  await api.send('advance', { command_type: 'AdvanceTime', actor_id: caster, amount: 1, unit: 'minute' }, 200, api.gm)
  const after = await api.replay()
  assert.equal(after.mechanics.active_effects.some((effect) => effect.spell_id === 'globe-of-invulnerability'), false)
  assert.ok(!after.mechanics.concentration[caster])
  await api.send('heal', asAlly(cast('healing-word', caster)), 200, api.guest)
  assert.ok(hero(await api.replay(), caster).hp > 10)
})

async function barrierEncounter(t, code) {
  const api = await campaign(t, code, ['globe-of-invulnerability'], {
    characterClass: 'wizard', inventory: [await pouchFor('globe-pouch')], allyX: 7, combat: true,
    allySetup: casterSetup('sorcerer', ['magic-missile', 'scorching-ray', 'ray-of-frost', 'hold-person'], [await pouchFor('spells')]),
    foeSetup: { x: 2, creature_type: 'humanoid' },
    extraEnemies: [{ id: 'outside', name: 'Разведчик', creature_type: 'humanoid', x: 5, y: 1, hp: 40, maxHp: 40, alive: true, armor: 12 }],
    dice: [{ sides: 20, value: 18 }, { value: 2 }],
  })
  await api.send('globe', cast('globe-of-invulnerability', caster))
  await api.send('end', { command_type: 'EndTurn', actor_id: caster })
  return api
}

test('Сфера гасит явную цель и сопутствующий эффект, сохраняя цену и результат после перезапуска', options, async (t) => {
  const api = await barrierEncounter(t, 'PHB-GLOBE-DIRECT')
  const hold = asAlly(cast('hold-person', 'foe'))
  await api.send('foreign', hold, 403)
  const blocked = await api.send('hold', hold, 200, api.guest)
  assert.match(blocked.narration, /преград/iu)
  const stopped = blocked.mechanics.find((e) => e.event_type === 'SpellCast')
  assert.deepEqual(stopped.target_ids, [])
  assert.equal(stopped.payload.no_effect_reason, 'magical-barrier')
  assert.equal(stopped.payload.concentration, false)
  assert.ok(!blocked.mechanics.some((e) => ['SpellSavingThrowResolved', 'DamageApplied', 'ConditionAdded', 'ConcentrationStarted'].includes(e.event_type)))
  const state = await api.replay()
  assert.equal(state.mechanics.combat.action_economy[ally].action, false)
  assert.equal(state.mechanics.resources[ally].spell_slots_2.current, 1)
  await api.server.restart()
  assert.equal((await api.send('hold', hold, 200, api.guest)).idempotent_replay, true)
  assert.equal((await api.replay()).mechanics.resources[ally].spell_slots_2.current, 1)
})

test('Сфера не перенаправляет погашенные дротики в открытую цель', options, async (t) => {
  const api = await barrierEncounter(t, 'PHB-GLOBE-BOLTS')
  const bolts = asAlly(cast('magic-missile', 'foe', { target_ids: ['foe', 'outside'], missile_target_ids: ['foe', 'outside', 'foe'] }))
  const reply = await api.send('bolts', bolts, 200, api.guest)
  const fired = reply.mechanics.find((e) => e.event_type === 'SpellCast')
  assert.deepEqual(fired.target_ids, ['outside'])
  assert.deepEqual(fired.payload.missile_target_ids, ['outside'])
  assert.equal(fired.payload.partial_effect_reason, 'magical-barrier')
  const state = await api.replay()
  assert.equal(state.enemies.find((e) => e.id === 'foe').hp, 60)
  assert.equal(state.enemies.find((e) => e.id === 'outside').hp, 37)
  assert.equal(state.mechanics.resources[ally].spell_slots_1.current, 1)
})

test('Из трёх палящих лучей в защищённого, открытого и снова защищённого врага долетает только второй', options, async (t) => {
  const api = await barrierEncounter(t, 'PHB-GLOBE-RAYS')
  await api.send('rays', asAlly(cast('scorching-ray', 'foe', { target_ids: ['foe', 'outside'] })), 200, api.guest)
  const { events, state } = await readJournal(api.server, 'PHB-GLOBE-RAYS', { useSnapshots: false })
  const rays = events.filter((e) => e.event_type === 'SpellCast' && e.payload.spell_id === 'scorching-ray')
  assert.deepEqual(rays.map((e) => e.target_ids), [[], ['outside'], []])
  assert.equal(events.filter((e) => e.event_type === 'AttackResolved').length, 1)
  assert.equal(state.enemies.find((e) => e.id === 'foe').hp, 60)
  assert.equal(state.enemies.find((e) => e.id === 'outside').hp, 36)
  assert.equal(state.mechanics.resources[ally].spell_slots_2.current, 1)
})

const diamond = (id, quantity = 1) => materializeCatalogItem('srd_5_2_1:diamond-50gp', { id, quantity })
const kill = async (api) => {
  const fatal = await api.send('fatal', { command_type: 'ApplyDamage', actor_id: caster, target_id: ally, damage_type: 'force', amount: 80 }, 200, api.gm)
  assert.ok(fatal.mechanics.some((e) => e.event_type === 'HeroDied'))
  assert.equal((await api.replay()).mechanics.death.heroes[ally].status, 'dead')
}
const advance = (api, key, amount) => api.send(key, { command_type: 'AdvanceTime', actor_id: caster, amount, unit: 'second' }, 200, api.gm)

test('Возрождение в бою принимает шесть отдельных алмазов, сохраняет проклятие и снижает истощение на одну ступень', options, async (t) => {
  const base = await diamond('gem')
  const inventory = Array.from({ length: 6 }, (_, index) => ({ ...base, id: 'gem-' + index }))
  const api = await campaign(t, 'PHB-REVIVE', ['revivify'], {
    combat: true, inventory,
    conditions: { [ally]: [{ id: 'exhaustion:3' }, { id: 'bestow-curse:wis', spell_id: 'bestow-curse', effect_id: 'curse:one' }] },
  })
  await api.send('living', cast('revivify'), 400)
  await kill(api)
  await api.server.restart()
  await api.send('wrong-owner', cast('revivify'), 403, api.guest)
  const result = await api.send('restore', cast('revivify'))
  const paid = result.mechanics.filter((e) => e.event_type === 'ItemConsumed')
  assert.equal(new Set(paid.map((e) => e.payload.item_id)).size, 6)
  assert.equal((await api.send('restore', cast('revivify'))).idempotent_replay, true)
  const state = await api.replay()
  assert.equal(hero(state).hp, 1)
  assert.equal(hero(state, caster).inventory.length, 0)
  assert.ok(has(state, 'exhaustion:2'))
  assert.ok(has(state, 'bestow-curse:wis'))
  assert.ok(!has(state, 'dead'))
  assert.equal(state.mechanics.resources[caster].spell_slots_3.current, 1)
  assert.equal(state.mechanics.combat.action_economy[caster].action, false)
})

test('Возрождение за пределом 60 секунд не расходует алмазы и ячейку', options, async (t) => {
  const api = await campaign(t, 'PHB-REVIVE-LATE', ['revivify'], { inventory: [await diamond('gems', 6)] })
  await advance(api, 'offset', 17)
  await kill(api)
  await advance(api, 'late', 61)
  await api.server.restart()
  const rejected = await api.send('too-late', cast('revivify'), 400)
  assert.equal(rejected.code, 'REVIVIFY_TOO_LATE')
  const state = await api.replay()
  assert.equal(hero(state, caster).inventory[0].quantity, 6)
  assert.equal(state.mechanics.resources[caster].spell_slots_3.current, 2)
  assert.ok(has(state, 'dead'))
})

test('Нетленные останки останавливают отсчёт на десять дней без потери уже истекших секунд', options, async (t) => {
  const api = await campaign(t, 'PHB-REPOSE', ['gentle-repose', 'revivify'], { inventory: [await pouchFor('pouch'), await diamond('gems', 6)] })
  await kill(api)
  await advance(api, 'before', 59)
  const tooSlow = await api.send('ritual', cast('gentle-repose', ally, { as_ritual: true }), 400)
  assert.equal(tooSlow.code, 'GENTLE_REPOSE_TOO_LATE')
  const stored = await api.send('pause', cast('gentle-repose'))
  assert.ok(has(stored.authoritative_state, 'gentle-repose'))
  assert.equal(hero(stored.authoritative_state).hp, 0)
  assert.equal(stored.authoritative_state.mechanics.resources[caster].spell_slots_2.current, 1)
  assert.equal((await api.send('pause', cast('gentle-repose'))).idempotent_replay, true)
  await api.server.restart()
  await advance(api, 'ten-days', 864000)
  const unsealed = await api.replay()
  assert.ok(!has(unsealed, 'gentle-repose'))
  const tooLate = await resolveCommand({ command_type: 'AdvanceTime', actor_id: caster, command_id: 'test-time', amount: 2, unit: 'second' }, unsealed, { context: { isAdmin: true } })
  await assert.rejects(resolveCommand({ ...cast('revivify'), command_id: 'late', server_authoritative: true }, tooLate.state,
    { context: { isAdmin: true, serverAuthoritativeCombat: true } }), { code: 'REVIVIFY_TOO_LATE' })
  await advance(api, 'exactly', 1)
  await api.send('revive', cast('revivify'))
  const state = await api.replay()
  assert.equal(hero(state).hp, 1)
  assert.equal(state.mechanics.death.heroes[ally].status, 'resolved')
  assert.equal(state.mechanics.world_time.elapsed_minutes, 14401)
})

test('Пять алмазов и отсутствие фокусировки не позволяют сохранить или возродить тело', options, async (t) => {
  const api = await campaign(t, 'PHB-REPOSE-COST', ['gentle-repose', 'revivify'], {
    inventory: [await diamond('gems', 5)], combat: true,
  })
  await kill(api)
  const pending = await api.replay()
  const rejected = await api.send('not-enough', cast('revivify'), 400)
  assert.equal(rejected.code, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
  const noPouch = await api.send('no-reagent', cast('gentle-repose'), 400)
  assert.equal(noPouch.code, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
  const after = await api.replay()
  assert.deepEqual(after.mechanics.resources[caster], pending.mechanics.resources[caster])
  assert.equal(after.mechanics.combat.action_economy[caster].action, true)
  assert.equal(hero(after, caster).inventory[0].quantity, 5)
  assert.ok(has(after, 'dead'))
})
