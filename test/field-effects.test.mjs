import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [field, audio, motion] } = await compileClientModules([
  'src/field-effects.ts', 'src/combat-audio.ts', 'src/astohan-combat-motion.ts',
], { args: ['--resolveJsonModule'] })
const manifest = JSON.parse(readFileSync(new URL('../public/assets/audio/combat/manifest.json', import.meta.url), 'utf8'))
const cast = {
  id: 'one', type: 'spell', worldCast: true, spellId: 'fireball', actorId: 'mage',
  worldFrom: { x: 2, z: 4, floor: 0 }, worldTo: { x: 10, z: 4, floor: 0 }, radiusFeet: 20,
}
const save = { type: 'spell-save', actorId: 'mage', spellId: 'fireball', targetId: 'target', damage: 6 }
const world = { x: 9, z: 4, location_id: 'city' }
const effects = (...battleLog) => field.fieldEffects({
  battleLog, scene: { location_id: 'city' }, mechanics: { positions: {
    target: { world }, upstairs: { world: { ...world, floor: 1 } },
    far: { world: { ...world, x: 50 } }, elsewhere: { world: { ...world, location_id: 'inn' } },
  } },
})

test('Порядок применений, пустая область и отдельный урон после каждого взрыва', () => {
  const events = effects(save, cast, save, { ...cast, id: 'two' }, { ...cast, id: 'three' },
    { ...save, type: 'spell-damage', damage: 10 })
  assert.deepEqual(events.map(e => e.eventId), ['one', 'two', 'three'])
  assert.deepEqual(events.map(e => e.damage), [
    [{ x: 9, z: 4, floor: 0, amount: 6 }], undefined, [{ x: 9, z: 4, floor: 0, amount: 10 }],
  ])
  assert.notEqual(field.fieldSound(events[0]).id, field.fieldSound(events[2]).id)
})

test('Скрытые позиции, защита и чужие спасброски не дают чисел урона', () => {
  const [effect] = effects(cast, ...['hidden', 'upstairs', 'far', 'elsewhere'].map(targetId => ({ ...save, targetId })),
    { ...save, sceneTurn: 2 }, { ...save, blocked: true }, { ...save, damage: 0 }, { ...save, actorId: 'other' },
    { ...save, spellId: 'shatter' }, { ...cast, countered: true }, save)
  assert.equal(effect.damage, undefined)
})

test('Неполная проекция, отмена и обычные боевые записи не порождают взрыв', () => {
  assert.deepEqual(field.fieldEffects({}), [])
  for (const patch of [{ worldCast: false }, { worldFrom: undefined }, { worldTo: { ...cast.worldTo, x: NaN } },
    { countered: true }, { noEffectReason: 'magical-barrier' }, { blocked: true }, { radiusFeet: 0 }, { spellId: 'light' }]) {
    assert.deepEqual(effects({ ...cast, ...patch }, save), [])
  }
})

test('Все полевые взрывы звучат по боевому расписанию даже без целей', () => {
  for (const spellId of ['fireball', 'shatter', 'circle-of-death']) {
    const [event] = effects({ ...cast, spellId })
    const cue = field.fieldSound(event)
    const plan = audio.resolveCombatAudioPlan(cue, manifest)
    const contact = plan.find(step => step.phase === 'contact')
    assert.equal(contact.atMs, motion.spellEffectTime(cue, field.fieldContact(spellId)) * cue.durationMs)
    assert.ok(contact.clipIds.length, spellId)
    assert.equal(cue.spellId, spellId)
    assert.deepEqual(cue.targetIds, [])
  }
})

test('Позиция жителя на момент удара сохраняется после смерти, этаж и область ограничивают числа', () => {
  const position = { ...world, floor: 0 }
  const hit = { residentId: 'npc', dead: true, hp: 0, damage: 11, position }
  const [effect] = effects({ ...cast, worldHits: [hit, { ...hit, damage: 0 },
    ...[{ floor: 1 }, { location_id: 'inn' }, { x: 100 }].map(patch => ({ ...hit, position: { ...position, ...patch } })),
  ] }, save)
  assert.deepEqual(effect.damage.map(d => d.amount), [11, 6])
})

test('Полевой удар оружием показывает одно число, при промахе остаётся только взмах', () => {
  const attack = { ...cast, type: 'attack', worldWeapon: true, worldCast: false, targetId: 'npc', attackKind: 'ranged',
    roll: { hit: true }, damage: 8, worldHits: [{ residentId: 'npc', position: cast.worldTo, damage: 8 }] }
  const [hit, miss] = effects(attack, { ...attack, id: 'miss', roll: { hit: false } })
  assert.equal(field.fieldSound(hit).kind, 'strike')
  assert.deepEqual(hit.damage, [{ ...cast.worldTo, amount: 8 }])
  assert.equal(miss.strike.hit, false)
  assert.equal(miss.damage, undefined)
  assert.deepEqual(effects({ ...attack, worldTo: undefined }, { ...attack, worldWeapon: false }), [])
})
