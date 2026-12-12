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

async function campaign(t, code, spells, { characterClass = 'cleric', subclass, inventory = [], conditions = {}, combat = false, casterX = 1, allyX = 2, expanded = [] } = {}) {
  const server = await startTestServer(t, { dice: { format: 'skazanie.test-dice/1', rules: [{ value: 2 }] } })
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
      actor(ally, 'Бор', allyX),
    ],
    enemies: [{ ...actor('foe', 'Мертвец', 3), name: 'Мертвец', creature_type: 'undead', hp: 60, alive: true, attackBonus: 4, damageDice: 4 }],
    scene: { turn: 1, title: 'Часовня', location: 'chapel', cells: Array.from({ length: 60 }, (_, i) => ({
      x: i % 12, y: Math.floor(i / 12), type: 'floor', revealed: true,
    })) },
    mechanics: {
      conditions, world_time: { elapsed_minutes: 0, elapsed_seconds: 0, clock_version: 2 },
      resources: { [caster]: Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => ['spell_slots_' + n, { current: 2, max: 2 }])) },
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
  const first = await api.send('protect', cast(spell))
  assert.ok(first.mechanics.some((event) => event.event_type === 'ItemConsumed' && event.payload.item_id === 'flask'))
  assert.equal(first.authoritative_state.mechanics.resources[caster].spell_slots_1.current, 1)
  assert.equal((await api.send('protect', cast(spell))).idempotent_replay, true)
  await api.send('end-caster', { command_type: 'EndTurn', actor_id: caster })
  await api.send('end-ally', { command_type: 'EndTurn', actor_id: ally }, 200, api.guest)
  await api.send('decline-reroll', { command_type: 'UseCombatAction', actor_id: ally, action_id: 'decline-reaction' }, 200, api.guest)
  const events = (await readJournal(api.server, 'PHB-PROTECT', { useSnapshots: false })).events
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

test('Повторная «Подмога» не складывает прибавки максимума и не расходует ячейку на неподдержанную замену', options, async (t) => {
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'pouch', quantity: 1 })
  const api = await campaign(t, 'PHB-AID', ['aid'], { inventory: [pouch] })
  const buff = cast('aid', ally, { slot_level: 3 })
  const initial = await api.send('strength', buff)
  assert.equal(hero(initial.authoritative_state).maxHp, 70)
  assert.equal(hero(initial.authoritative_state).hp, 20)
  const repeat = await api.send('overlap', { ...buff, target_ids: [caster, ally] }, 400)
  assert.equal(repeat.code, 'AID_ALREADY_ACTIVE')
  const after = await api.replay()
  assert.equal(hero(after).maxHp, 70)
  assert.equal(hero(after, caster).maxHp, 60)
  assert.equal(after.mechanics.resources[caster].spell_slots_3.current, 1)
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
