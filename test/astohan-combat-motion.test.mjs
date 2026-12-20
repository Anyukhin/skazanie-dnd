import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [motion, animation] } = await compileClientModules([
  'src/astohan-combat-motion.ts',
  'src/combat-animation.ts',
])
const { combatCastFrame, combatDodgeReaction, combatHitReaction } = motion

const baseCast = { id: 'cast', actorId: 'caster', spellId: 'bless', school: 'enchantment' }
const channel = { ...baseCast, kind: 'channel', channelType: 'cast', durationMs: 600 }
const noGesture = (progress) => ({ poseProgress: null, effectProgress: progress })

test('перенос оставляет фигуру только на концах, при пропуске и без движения сразу показывает место прибытия', () => {
  const cue = { ...channel, spellId: 'misty-step', channelType: 'teleport', from: { x: 2, y: 1 }, position: { x: 7, y: 6 } }
  const frame = progress => motion.teleportFigureFrame(cue, progress)
  assert.deepEqual(frame(0), { position: cue.from, alpha: 1 })
  assert.ok(frame(.34).alpha > 0 && frame(.34).alpha < 1)
  for (const t of [.4, .5, .599]) assert.deepEqual(frame(t), { position: undefined, alpha: 0 })
  assert.equal(frame(.6).position, cue.position)
  assert.ok(frame(.67).alpha > 0 && frame(.67).alpha < 1)
  assert.deepEqual(frame(1), { position: cue.position, alpha: 1 })
  assert.deepEqual(motion.teleportFigureFrame({ ...cue, motion: 'reduced' }, .3), frame(1))
  assert.equal(motion.teleportFigureFrame({ ...cue, from: undefined }, .23).position, undefined)
})

function cast(spellId) {
  return { event_id: spellId, event_type: 'SpellCast', actor_id: 'mage', target_ids: ['foe'], payload: { spell_id: spellId } }
}

test('одиночное заклинание можно рассмотреть и по событию, и в журнале боя', () => {
  const durations = new Set()
  for (const spellId of ['fly', 'magic-missile', 'fireball', 'chain-lightning', 'aura-of-life', 'summon-fey']) {
    const [live] = animation.combatAnimationCuesFromEvents([cast(spellId)], { reducedMotion: false })
    const [logged] = animation.combatAnimationCuesFromBattleLog([
      { id: spellId, type: 'spell', actorId: 'mage', targetId: 'foe', spellId },
    ], { reducedMotion: false })
    assert.ok(live.durationMs >= 1500 && live.durationMs <= 2500, spellId)
    assert.equal(logged.durationMs, live.durationMs, spellId)
    durations.add(live.durationMs)
  }
  assert.ok(durations.size >= 4, 'луч, залп и раскрытие ауры не идут в одном темпе')
})

test('длинная серия заклинаний сохраняет порядок и укладывается в пять секунд', () => {
  const ids = ['fly', 'magic-missile', 'fireball', 'chain-lightning', 'aura-of-life', 'summon-fey']
  const cues = animation.combatAnimationCuesFromEvents(ids.map(cast), { reducedMotion: false })
  assert.deepEqual(cues.map(c => c.spellId), ids)
  assert.ok(cues.reduce((ms, c) => ms + c.durationMs, 0) <= 5000)
  for (const cue of cues) {
    assert.ok(cue.durationMs >= 90 && cue.durationMs < 1500)
    assert.deepEqual(combatCastFrame(cue, 1), noGesture(1))
  }
})

test('уклонение идёт поперёк линии удара и заканчивается в исходной клетке', () => {
  const from = { x: 0, y: 0 }, to = { x: 2, y: 0 }
  assert.deepEqual(combatDodgeReaction(from, to, 0, .48, 1), { x: 0, y: 0, lean: 0 })
  const left = combatDodgeReaction(from, to, .48, .48, 1)
  const right = combatDodgeReaction(from, to, .48, .48, -1)
  assert.ok(left.y > left.x && left.x > 0 && left.lean > 0)
  assert.equal(left.y, -right.y)
  assert.deepEqual(combatDodgeReaction(from, to, 1, .48, 1), { x: 0, y: 0, lean: 0 })
})

test('жест предшествует всем видам заклинаний и помещается в отведённый такт', () => {
  const cues = [
    { ...baseCast, kind: 'projectile', projectileCount: 1, targetIds: ['target'] },
    { ...baseCast, kind: 'burst', shape: 'sphere', sizeFeet: 10, targetIds: [] },
    { ...baseCast, kind: 'beam', chain: false, targetIds: ['target'] },
    { ...baseCast, kind: 'aura', active: true, auraType: 'spell', radiusFeet: 10 },
    channel,
    { ...channel, channelType: 'healing', spellId: 'healing-word', amount: 3 },
    { ...channel, channelType: 'summon', spellId: 'summon-beast' },
  ]
  for (const base of cues) {
    for (const durationMs of [90, 600, 1000]) {
      const cue = { ...base, durationMs }
      const boundary = Math.min(.2, 120 / durationMs)
      assert.deepEqual(combatCastFrame(cue, 0), { poseProgress: 0, effectProgress: null })
      assert.deepEqual(combatCastFrame(cue, boundary / 2), { poseProgress: .5, effectProgress: null })
      assert.deepEqual(combatCastFrame(cue, boundary), noGesture(0))
      assert.ok(combatCastFrame(cue, .5).effectProgress > 0)
      assert.deepEqual(combatCastFrame(cue, 1), noGesture(1))
    }
  }
})

test('концентрация, лечение без заклинания и статический показ сохраняют прежний такт', () => {
  const aura = { ...baseCast, kind: 'aura', active: true, auraType: 'spell', durationMs: 600 }
  for (const cue of [
    { ...aura, auraType: 'concentration' },
    { ...aura, auraType: 'concentration', active: false },
    { ...aura, spellId: 'paladin-aura-of-protection' },
    { ...baseCast, kind: 'burst', spellId: 'monster-area', durationMs: 600 },
    { ...channel, channelType: 'healing', spellId: '', amount: 3 },
    { ...channel, motion: 'reduced' },
  ]) {
    assert.deepEqual(combatCastFrame(cue, .1), noGesture(.1))
  }
  assert.deepEqual(combatCastFrame(channel, .1, true), noGesture(.1))
})

test('Громовой шаг получает один жест, вспышка на исходной клетке и показ одного прибытия идут без него', () => {
  const from = { x: 1, y: 2 }
  const to = { x: 8, y: 9 }
  const [arrival, departure] = animation.combatAnimationCuesFromEvents([{
    event_id: 'cast',
    event_type: 'SpellCast',
    actor_id: 'caster',
    target_ids: ['caster'],
    payload: { spell_id: 'thunder-step', from, to },
  }], { reducedMotion: false })
  assert.equal(arrival.presentationPhase, 'arrival')
  assert.equal(departure.presentationPhase, 'departure')
  assert.deepEqual(combatCastFrame(arrival, 0), { poseProgress: 0, effectProgress: null })
  assert.deepEqual(combatCastFrame(departure, 0), noGesture(0))
  assert.deepEqual(combatCastFrame({ ...arrival, from: undefined }, 0), noGesture(0))
})

test('отдача уводит цель от видимого источника и затухает к исходной клетке', () => {
  const source = { x: 3, y: 4 }, east = { x: 4, y: 4 }, northWest = { x: 2, y: 3 }
  const neutral = { x: 0, y: 0, lean: 0 }
  assert.deepEqual(combatHitReaction(source, east, 0), neutral)
  assert.deepEqual(combatHitReaction(source, east, 1, true), neutral)
  assert.deepEqual(combatHitReaction(undefined, east, .2, true), neutral)
  assert.deepEqual(combatHitReaction(source, undefined, .2, true), neutral)
  assert.deepEqual(combatHitReaction(source, source, .2, true), neutral)

  const normal = combatHitReaction(source, east, .2)
  const critical = combatHitReaction(source, east, .2, true)
  assert.ok(normal.x > 0)
  assert.equal(normal.y, 0)
  assert.ok(critical.x > normal.x && critical.x < .3)
  assert.ok(critical.lean > normal.lean)
  assert.ok(combatHitReaction(source, east, .75, true).x < critical.x)

  const diagonal = combatHitReaction(source, northWest, .2)
  assert.ok(diagonal.x < 0 && diagonal.y < 0)
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - normal.x) < 1e-12)
})
