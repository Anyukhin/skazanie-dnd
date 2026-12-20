// Два владельца, отдельные клиентские сессии и восстановление из журнала без снимков.
import assert from 'node:assert/strict'
import test from 'node:test'
import { materializeCatalogItem } from './kit/fixtures.mjs'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const options = { timeout: runnerTimeout(120_000) }
const caster = 'hero-slot-1'
const ally = 'hero-slot-2'
const hero = (state, id) => state.players.find(player => player.id === id)
const has = (state, effect) => state.mechanics.conditions[ally]?.some(row => row.id === effect) ?? false
const slots = (state, level) => state.mechanics.resources[caster]['spell_slots_' + level].current
const hp = state => [caster, ally].map(id => hero(state, id).hp)
const spell = (spell_id, slot_level, target_id) => ({ command_type: 'CastSpell', actor_id: caster, spell_id, slot_level, target_id })

async function campaign(t, code, characterClass, id, { inventory = [], other = [], combat = false } = {}) {
  const server = await startTestServer(t, { dice: { rules: [{ sides: 20, value: 1 }, { value: 'max' }] } })
  const { client: gm } = await setupAdmin(server)
  const actor = (id, x, inventory) => ({
    id, x, y: 1, inventory, character: x === 1 ? 'Иара' : 'Бор', characterClass: 'fighter', level: 8,
    hp: 20, maxHp: 40, armor: 14, speed: 30, proficiency: 3, characterSetupRequired: false,
    abilities: { str: 12, dex: 12, con: 14, int: 10, wis: 18, cha: 10 },
  })
  const state = {
    ruleset_id: 'dnd_5e_2014', ruleset_version: '2014.1.0', engine_mode: 'enforce',
    enabled_house_rules: ['skazanie:2014-preview-legacy-catalogs-v1'],
    partyMemberIds: [caster, ally], activePlayerId: caster,
    players: [{ ...actor(caster, 1, inventory), characterClass, knownSpellIds: [id], preparedSpellIds: [id] }, actor(ally, 2, other)],
    enemies: combat ? ['hidden', 'foe'].map((id, i) => ({
      id, name: i ? 'Дозорный' : 'Разведчик', hp: 30, maxHp: 40, alive: true, x: 4 + i, y: 1, armor: 12, speed: 30,
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    })) : [],
    scene: { turn: 1, title: 'Поляна', location: 'glade',
      cells: Array.from({ length: 40 }, (_, i) => ({ x: i % 8, y: Math.floor(i / 8), type: 'floor', revealed: true })) },
    mechanics: {
      conditions: combat ? { hidden: [{ id: 'invisible', duration: 'rounds:5' }] } : {},
      world_time: { clock_version: 2, elapsed_minutes: 0, elapsed_seconds: 0 },
      combat: combat ? { active: true, round: 1, active_index: 0, initiative: [{ actor_id: caster, total: 15 }, { actor_id: ally, total: 12 }, { actor_id: 'hidden', total: 8 }, { actor_id: 'foe', total: 5 }],
        action_economy: { [caster]: { action: true, bonus_action: true, reaction: true, movement: true, movement_spent: 0 } } } : { active: false },
    },
  }
  await createCampaign(gm, { code, state })
  const { client: owner } = await addPlayer(server, gm, code, { heroIds: [caster] })
  const { client: guest } = await addPlayer(server, gm, code, { heroIds: [ally] })
  const room = async (client = gm) => expectStatus(await client.get('/api/rooms/' + code)).state
  const send = async (client, key, command, status = 200) => expectStatus(await sendCommand(client, code, key, command), status)
  const repeat = async (client, key, command) => {
    const before = await room()
    assert.equal((await send(client, key, command)).idempotent_replay, true)
    assert.equal((await room()).state_version, before.state_version)
  }
  return { server, owner, guest, gm, room, send, repeat, replay: async () => (await readJournal(server, code, { useSnapshots: false })).state }
}

test('Охраняющая связь требует двух надетых колец и переносит урон после перезапуска', options, async t => {
  const ring = (id, equipped) => materializeCatalogItem('srd_5_2_1:material-platinum-ring-50gp', { id, quantity: 1, equipped })
  const { server, owner, guest, gm, room, send, repeat, replay } = await campaign(t, 'WAVE-BOND', 'cleric', 'warding-bond', {
    inventory: [await ring('caster-ring', true)], other: [await ring('ally-ring', false)],
  })
  const cast = spell('warding-bond', 2, ally)
  const before = await room()
  await send(guest, 'foreign', cast, 403)
  assert.equal((await send(owner, 'missing', cast, 400)).code, 'SPELL_MATERIAL_COMPONENT_REQUIRED')
  assert.equal((await room()).state_version, before.state_version)
  const wear = { command_type: 'EquipItem', actor_id: ally, item_id: 'ally-ring', equipped: true }
  await send(owner, 'foreign-ring', wear, 403)
  await send(guest, 'wear', wear)
  const answer = (action_id, reaction_window_id, actor_id = ally) => ({ command_type: 'UseCombatAction', actor_id, action_id, reaction_window_id })
  await send(owner, 'ask', { ...cast, willing: true, spellConsentActors: [] })
  const pending = (await room(guest)).mechanics.combat.reaction_window
  assert.equal(pending.trigger, 'spell-consent')
  assert.equal(pending.actor_id, ally)
  assert.equal(pending.pending_spell_command, undefined)
  assert.equal(has(await room(), 'warding-bond'), false)
  assert.equal(slots(await room(), 2), slots(before, 2))
  await send(owner, 'forged', answer('accept-spell', pending.id), 403)
  await send(guest, 'no', answer('decline-reaction', pending.id))
  assert.equal((await room()).mechanics.combat.reaction_window, null)
  await send(owner, 'ask-again', cast)
  const next = (await room(owner)).mechanics.combat.reaction_window
  await send(guest, 'stale', answer('accept-spell', pending.id), 400)
  await send(owner, 'withdraw', answer('withdraw-spell', next.id, caster))
  assert.equal(slots(await room(), 2), slots(before, 2))
  await send(owner, 'bond', cast)
  await server.restart()
  await repeat(owner, 'bond', cast)
  const current = (await room(guest)).mechanics.combat.reaction_window
  const accept = answer('accept-spell', current.id)
  await send(guest, 'agree', accept)
  await repeat(guest, 'agree', accept)
  assert.equal(slots(await room(owner), 2), slots(before, 2) - 1)
  assert.ok(has(await room(guest), 'warding-bond'))
  const hit = { command_type: 'ApplyDamage', actor_id: caster, target_id: ally, amount: 9, damage_type: 'fire' }
  const damage = await send(gm, 'hit', hit)
  assert.equal(damage.mechanics.filter(event => event.event_type === 'DamageApplied').length, 2)
  await repeat(gm, 'hit', hit)
  assert.deepEqual(hp(await room()), [16, 16])
  assert.equal(hero(await room(owner), caster).hp, 16)
  assert.equal(hero(await room(guest), ally).hp, 16)
  await send(guest, 'remove', { ...wear, equipped: false })
  assert.equal(has(await room(), 'warding-bond'), false)
  await send(gm, 'unprotected', hit)
  assert.deepEqual(hp(await room()), [16, 7])
  assert.deepEqual(hp(await replay()), [16, 7])
})

test('Чудо-ягоды сохраняют срок при передаче другому игроку, повтор не удваивает лечение', options, async t => {
  const pouch = await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'pouch', quantity: 1 })
  const { server, owner, guest, gm, room, send, repeat, replay } = await campaign(t, 'WAVE-BERRY', 'druid', 'goodberry', { inventory: [pouch] })
  const berries = (state, id) => hero(state, id).inventory.filter(item => item.source_spell_id === 'goodberry')
  const cast = { ...spell('goodberry', 1, caster), spell_option: '3' }
  const before = await room()
  await send(guest, 'foreign', cast, 403)
  assert.equal((await send(owner, 'too-many', { ...cast, spell_option: '11' }, 400)).code, 'SPELL_OPTION_REQUIRED')
  assert.equal((await room()).state_version, before.state_version)
  await send(owner, 'grow', cast)
  await repeat(owner, 'grow', cast)
  assert.equal((await send(owner, 'grow', { ...cast, spell_option: '2' }, 409)).code, 'IDEMPOTENCY_CONFLICT')
  const created = await room(owner)
  assert.equal(slots(created, 1), slots(before, 1) - 1)
  const [batch] = berries(created, caster)
  assert.equal(batch.quantity, 3)
  const advance = amount => send(gm, 'time-' + amount, { command_type: 'AdvanceTime', actor_id: caster, amount, unit: 'minute' })
  await advance(60)
  const give = { command_type: 'TransferItem', actor_id: caster, recipient_id: ally, item_id: batch.id, quantity: 2 }
  await send(guest, 'steal', give, 403)
  await send(owner, 'give', give)
  await server.restart()
  await repeat(owner, 'give', give)
  assert.equal(berries(await room(owner), caster)[0].quantity, 1)
  const [gift] = berries(await room(guest), ally)
  assert.equal(gift.quantity, 2)
  const eat = { command_type: 'UseItem', actor_id: ally, item_id: gift.id }
  await send(owner, 'foreign-eat', eat, 403)
  await send(guest, 'eat', eat)
  await repeat(guest, 'eat', eat)
  assert.deepEqual(hp(await room()), [20, 21])
  assert.equal(berries(await room(guest), ally)[0].quantity, 1)
  await advance(1380)
  assert.equal((await send(guest, 'expired', eat, 400)).code, 'ITEM_NOT_FOUND')
  for (const state of [await room(), await replay()]) {
    assert.deepEqual(hp(state), [20, 21])
    assert.deepEqual(berries(state, caster), [])
    assert.deepEqual(berries(state, ally), [])
    assert.ok(has(state, 'well-fed'))
  }
})

test('Множественное лечащее слово проверяет видимость до расхода и лечит одним броском за бонусное действие', options, async t => {
  const { owner, guest, room, send, repeat, replay } = await campaign(t, 'WAVE-WORD', 'cleric', 'mass-healing-word', { combat: true })
  const cast = { ...spell('mass-healing-word', 4, caster), target_ids: [caster, ally] }
  const before = await room()
  await send(guest, 'foreign', cast, 403)
  const hidden = await send(owner, 'hidden', { ...cast, target_ids: [caster, 'hidden'] }, 400)
  assert.equal(hidden.code, 'SPELL_TARGET_REQUIRES_SIGHT')
  const refused = await room()
  assert.equal(refused.state_version, before.state_version)
  assert.equal(slots(refused, 4), slots(before, 4))
  assert.equal(refused.mechanics.combat.action_economy[caster].bonus_action, true)
  const first = await send(owner, 'word', cast)
  assert.equal(first.mechanics.filter(event => event.event_type === 'DieRolled').length, 1)
  assert.equal(first.mechanics.filter(event => event.event_type === 'HealingApplied').length, 2)
  await repeat(owner, 'word', cast)
  for (const state of [await room(), await replay()]) {
    assert.equal(slots(state, 4), slots(before, 4) - 1)
    assert.equal(state.mechanics.combat.action_economy[caster].bonus_action, false)
    assert.equal(state.mechanics.combat.action_economy[caster].action, true)
    assert.deepEqual(hp(state), [32, 32])
  }
  assert.equal(hero(await room(guest), ally).hp, 32)
})

for (const [id, characterClass, ability, damage, effect] of [
  ['frostbite', 'wizard', 'con', 12, 'disadvantage-next-weapon-attack'],
  ['vicious-mockery', 'bard', 'wis', 8, 'disadvantage-next-attack'],
]) {
  test(`${id} проверяет видимость, спасбросок и вид помехи без расхода ячейки`, options, async t => {
    const { owner, guest, room, send, repeat, replay } = await campaign(t, 'WAVE-' + ability.toUpperCase(), characterClass, id, { combat: true })
    const cast = { command_type: 'CastSpell', actor_id: caster, spell_id: id, target_id: 'foe' }
    const before = await room()
    await send(guest, 'foreign', cast, 403)
    assert.equal((await send(owner, 'hidden', { ...cast, target_id: 'hidden' }, 400)).code, 'SPELL_TARGET_REQUIRES_SIGHT')
    assert.equal((await room()).state_version, before.state_version)
    const result = await send(owner, 'cast', cast)
    const save = result.mechanics.find(event => event.event_type === 'SpellSavingThrowResolved')
    assert.equal(save.payload.ability, ability)
    assert.equal(save.payload.saved, false)
    assert.equal(result.mechanics.some(event => event.event_type === 'ResourceSpent'), false)
    await repeat(owner, 'cast', cast)
    for (const state of [await room(), await replay()]) {
      assert.equal(state.enemies.find(enemy => enemy.id === 'foe').hp, 30 - damage)
      assert.ok(state.mechanics.conditions.foe.some(condition => condition.id === effect))
      assert.equal(state.mechanics.combat.action_economy[caster].action, false)
      assert.deepEqual(state.mechanics.resources[caster], before.mechanics.resources[caster])
    }
  })
}
