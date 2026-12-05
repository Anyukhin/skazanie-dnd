import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [effects, animation, mapClient] } = await compileClientModules([
  'src/spell-effects.ts', 'src/combat-animation.ts', 'src/tactical-map-client.ts',
], { args: ['--resolveJsonModule'] })

const mage = { id: 'mage', x: 2, y: 3 }
const target = { id: 'target', x: 6, y: 3 }
const actors = [mage, target]
const size = 32

function board(hidden = []) {
  const map = createTacticalMap({
    width: 12, height: 9, locationId: 'spell-geometry-test',
    fill: { passable: true, revealed: true, material: 'stone' },
  })
  for (const { x, y } of hidden) setCell(map, x, y, { revealed: false })
  return { map: mapClient.decodeTacticalMap(serializeTacticalMap(map)), cellSize: size }
}

function record() {
  const shapes = [], clips = []
  const stack = []
  let points = [], rectangles = [], transform = { x: 0, y: 0, angle: 0 }
  const point = (x, y) => {
    const { angle } = transform
    points.push([
      transform.x + x * Math.cos(angle) - y * Math.sin(angle),
      transform.y + x * Math.sin(angle) + y * Math.cos(angle),
    ])
  }
  const context = {
    save() { stack.push({ ...transform }) },
    restore() { transform = stack.pop() },
    translate(x, y) { transform.x += x; transform.y += y },
    rotate(angle) { transform.angle += angle },
    beginPath() { points = []; rectangles = [] },
    closePath() {},
    moveTo: point,
    lineTo: point,
    arc(x, y, radius, from, to) {
      for (let step = 0; step <= 12; step += 1) {
        const angle = from + (to - from) * step / 12
        point(x + radius * Math.cos(angle), y + radius * Math.sin(angle))
      }
    },
    rect(...values) { rectangles.push(values) },
    clip() { clips.push(rectangles) },
    fill() { if (points.length) shapes.push({ kind: 'fill', points }) },
    stroke() { if (points.length) shapes.push({ kind: 'stroke', points }) },
    setLineDash() {},
    fillText() {},
    fillRect(x, y, width, height) {
      shapes.push({ kind: 'fill', points: [[x, y], [x + width, y + height]] })
    },
  }
  return { context, shapes, clips }
}

function cueFor(spellId, properties = {}, outcome) {
  const spellCast = {
    event_id: spellId, command_id: spellId, event_type: 'SpellCast', actor_id: mage.id, target_ids: [target.id],
    payload: { spell_id: spellId, from: mage, to: target, center: target, ...properties },
  }
  const event = ['healing-word', 'cure-wounds'].includes(spellId)
    ? { ...spellCast, event_type: 'HealingApplied', payload: { spell_id: spellId, applied_amount: 4 } } : spellCast
  const events = outcome ? [event, {
    event_id: spellId + '-result', command_id: spellId, event_type: 'AttackResolved',
    actor_id: mage.id, target_ids: [target.id], payload: { spell_id: spellId, target_id: target.id, hit: outcome === 'hit' },
  }] : [event]
  const cue = animation.combatAnimationCuesFromEvents(events).find(effects.isSpellAnimationCue)
  assert.ok(cue, spellId)
  return cue
}

function frame(cue, progress, options = {}) {
  const { context, ...drawing } = record()
  const { scene = board(), ...overrides } = options
  effects.drawSpellEffect(context, scene, { cue, actors, progress, reducedMotion: false, ...overrides })
  return drawing
}

function bounds(shapes) {
  const points = shapes.flatMap(({ points }) => points)
  const x = points.map(([coordinate]) => coordinate)
  const y = points.map(([, coordinate]) => coordinate)
  return [Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)]
}

test('названные заклинания из событий рисуют основную форму и отдельный остаток', () => {
  const pairs = [
    ['healing-word', 'cure-wounds'], ['counterspell', 'haste'],
    ['banishment', 'invisibility'], ['sacred-flame', 'guiding-bolt'],
  ]
  for (const pair of pairs) {
    const draws = pair.map(id => {
      const cue = cueFor(id)
      const impact = frame(cue, .72)
      const aftermath = frame(cue, .94)
      const legacy = frame(cue, .72, { signature: false })
      assert.ok(impact.shapes.length && aftermath.shapes.length, id)
      const span = bounds(impact.shapes).map(Math.round)
      assert.ok(span.every(length => length >= size), id + ' ' + span.join('×'))
      assert.notDeepEqual(impact.shapes, legacy.shapes, id)
      assert.notDeepEqual(impact.shapes, aftermath.shapes, id)
      return [impact, aftermath]
    })
    for (let phase = 0; phase < 2; phase += 1) assert.notDeepEqual(draws[0][phase].shapes, draws[1][phase].shapes)
  }
})

test('площадная анимация обрезает весь рисунок по точным раскрытым клеткам события', () => {
  const cells = [{ x: 5, y: 2 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 7, y: 3 }]
  const cue = cueFor('web', { cells, area_shape: 'cube', area_side_feet: 20 })
  const drawn = frame(cue, .72, { scene: board([{ x: 6, y: 3 }]) })
  assert.ok(drawn.shapes.some(({ kind }) => kind === 'fill'))
  assert.deepEqual(drawn.clips, [[[160, 64, 32, 32], [160, 96, 32, 32], [224, 96, 32, 32]]])
})

test('линейная область разворачивается от заклинателя внутри того же контура', () => {
  const cells = [{ x: 3, y: 3 }, { x: 4, y: 3 }, { x: 5, y: 3 }, { x: 6, y: 3 }]
  const cue = cueFor('lightning-bolt', {
    from: { x: 7, y: 3 }, center: { x: 6, y: 3 }, cells, area_shape: 'line', area_origin: 'self',
  })
  const windup = frame(cue, .06)
  const impact = frame(cue, .72)
  // «Молния» — светящаяся ломаная вдоль оси: заряд у рук, затем разряд до конца полосы.
  const allPoints = drawing => drawing.shapes.flatMap(({ points }) => points)
  assert.ok(allPoints(windup).length && allPoints(windup).every(([x]) => x >= 6 * size))
  assert.ok(allPoints(impact).some(([x]) => x < 4 * size))
  const normalizedClips = drawing => drawing.clips.map((clip) => [...clip].sort((left, right) => left[0] - right[0] || left[1] - right[1]))
  assert.deepEqual(normalizedClips(windup), normalizedClips(impact))
})

test('направляющий снаряд не вспыхивает в цели без исхода и неподвижен при меньшем движении', () => {
  const unknown = cueFor('guiding-bolt', { kind: 'attack' })
  const hit = cueFor('guiding-bolt', { kind: 'attack' }, 'hit')
  const missed = cueFor('guiding-bolt', { kind: 'attack' }, 'miss')
  assert.equal(hit.targetOutcomes?.target, 'hit')
  assert.equal(missed.targetOutcomes?.target, 'miss')
  const leadingInk = cue => Math.max(...frame(cue, .72).shapes.flatMap(({ points }) => points.map(([x]) => x)))
  assert.ok(leadingInk(hit) > leadingInk(unknown) + size * .4)
  assert.ok(leadingInk(unknown) > leadingInk(missed) + size * .15)
  assert.deepEqual(frame(unknown, .72, { scene: board([{ x: 4, y: 3 }]) }).shapes, [])
  assert.deepEqual(frame(unknown, .72, { actors: [mage] }).shapes, [])
  const early = frame(unknown, .1, { reducedMotion: true })
  assert.ok(early.shapes.length)
  assert.deepEqual(early, frame(unknown, .9, { reducedMotion: true }))
})

test('целевая форма не подменяет скрытого получателя заклинателем', () => {
  const cue = cueFor('haste')
  assert.ok(frame(cue, .72).shapes.length)
  assert.deepEqual(frame(cue, .72, { scene: board([target]) }).shapes, [])
  assert.deepEqual(frame(cue, .72, { actors: [mage] }).shapes, [])
})

test('огненный шар сохраняет нативные фазы', () => {
  const cue = cueFor('fireball', { area_shape: 'sphere', radius_feet: 20 })
  for (const progress of [.32, .72, .94]) assert.deepEqual(frame(cue, progress), frame(cue, progress, { signature: false }))
})
