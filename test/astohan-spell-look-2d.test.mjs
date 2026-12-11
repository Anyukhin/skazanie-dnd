import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [effects, animation, mapClient, families, motifs] } = await compileClientModules([
  'src/spell-effects.ts', 'src/combat-animation.ts', 'src/tactical-map-client.ts', 'src/spell-families.ts', 'src/spell-motifs.ts',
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
  const shapes = [], clips = [], clipPaths = []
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
    clip() { clips.push(rectangles); clipPaths.push(points) },
    fill() { if (points.length) shapes.push({ kind: 'fill', points }) },
    stroke() { if (points.length) shapes.push({ kind: 'stroke', points }) },
    setLineDash() {},
    fillText() {},
    fillRect(x, y, width, height) {
      shapes.push({ kind: 'fill', points: [[x, y], [x + width, y + height]] })
    },
  }
  return { context, shapes, clips, clipPaths }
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

test('плоский залп достигает подтверждённой цели в кадр первого звукового удара', () => {
  for (const [id, contact] of [['magic-missile', .46], ['fire-bolt', .45], ['guiding-bolt', .32]]) {
    const cue = cueFor(id, {}, 'hit')
    const reaches = phase => frame(cue, phase).shapes.some(shape =>
      shape.points.some(([x]) => x >= (target.x + .5) * size))
    assert.equal(reaches(contact * .5), false, id)
    assert.equal(reaches(contact), true, id)
  }
})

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

test('крылья раскрываются по обе стороны от фишки и не закрашивают её центр перьями', () => {
  const cue = cueFor('fly')
  const feathers = t => frame(cue, t).shapes.filter(shape => shape.kind === 'stroke' && shape.points.length > 16)
  const [width] = bounds(feathers(.72))
  assert.ok(width > 3.5 * size && width > 1.6 * bounds(feathers(.23))[0])
  const offsets = feathers(.72).flatMap(shape => shape.points.map(([x]) => x - (target.x + .5) * size))
  assert.ok(Math.abs(Math.max(...offsets) + Math.min(...offsets)) < .01)
  assert.ok(offsets.every(x => Math.abs(x) > size * .29))
})

test('широкие шлейфы и перья вырезают соседнюю скрытую клетку, сохраняя свет в видимой', () => {
  const hidden = { x: target.x, y: target.y - 1 }
  for (const id of ['ice-knife', 'chain-lightning', 'fly']) {
    const cue = cueFor(id)
    const drawing = frame(cue, .6, { scene: board([hidden]) })
    assert.ok(drawing.shapes.length, id)
    const inside = point => drawing.clipPaths.some(path => path.some(([x, y], i) => {
      if (i % 4) return false
      return x <= point.x * size && y === point.y * size && path[i + 1][0] > point.x * size
    }))
    assert.ok(inside(target), id)
    assert.equal(inside(hidden), false, id)
    assert.deepEqual(frame(cue, .6, { scene: board([target]) }).shapes, [], id)
    const reduced = progress => frame(cue, progress, { reducedMotion: true }).shapes
    assert.ok(reduced(.2).length, id)
    assert.deepEqual(reduced(.2), reduced(.9), id)
  }
})

test('после прилёта вся огненная волна остаётся в опубликованной части области', () => {
  const cells = [{ x: 5, y: 3 }, { x: 6, y: 3 }, { x: 6, y: 2 }, { x: 7, y: 3 }]
  const cue = cueFor('fireball', { cells, area_shape: 'sphere', radius_feet: 20 })
  const blast = frame(cue, .72, { scene: board([cells[2]]) })
  assert.ok(blast.shapes.length)
  assert.deepEqual(blast.clipPaths[0].filter((_, i) => i % 4 === 0), [[160, 96], [192, 96], [224, 96]])
})

test('форма учитывает материал и смысл каста, а не только урон и список состояний', () => {
  const expected = {
    'protection-from-evil-and-good': 'ward:none', 'cause-fear': 'fear:none', 'fizban-s-platinum-shield': 'ward:none',
    'heat-metal': 'strike:fire', 'alter-self': 'empower:none', 'meld-into-stone': 'empower:none',
    'create-homunculus': 'summon:none', 'ice-knife': 'bolt:cold', 'control-water': 'blast:water',
    'evard-s-black-tentacles': 'blast:shadow', 'spike-growth': 'blast:vine', 'wall-of-thorns': 'line:vine',
    friends: 'charm:none', confusion: 'hex:none', scrying: 'glyph:none',
  }
  for (const [id, key] of Object.entries(expected)) assert.equal(families.spellFamilyOf(cueFor(id)).key, key, id)
  for (const { id, level } of effects.spellVisualAudit()) {
    const motif = motifs.spellMotif(id)
    assert.equal(motif?.power, level, id)
    assert.ok(Number.isInteger(motif.count) && motif.count >= 1 && motif.count <= 8, id)
  }
})

test('родственные заклинания различимы по контурам без цвета, надписей и движения', () => {
  const scene = board()
  for (const group of [
    ['fly', 'levitate', 'feather-fall'], ['summon-beast', 'summon-construct', 'summon-fey'],
    ['detect-magic', 'detect-thoughts', 'identify'], ['prayer-of-healing', 'mass-healing-word', 'mass-cure-wounds'],
    ['goodberry', 'lesser-restoration', 'greater-restoration'], ['mirror-image', 'blur'],
    ['dimension-door', 'teleportation-circle', 'transport-via-plants'], ['dispel-magic', 'dispel-evil-and-good'],
    ['mage-hand', 'prestidigitation', 'borrowed-knowledge'], ['ice-knife', 'ray-of-frost'],
  ]) {
    const frames = []
    for (const id of group) {
      const cue = cueFor(id)
      const still = frame(cue, .13, { scene, reducedMotion: true }).shapes
      assert.ok(still.length, id)
      assert.deepEqual(still, frame(cue, .88, { scene, reducedMotion: true }).shapes, id)
      const moving = [.3, .72, .9].map(time => frame(cue, time, { scene }).shapes)
      assert.notDeepEqual(moving[0], moving.at(-1), id)
      for (const other of frames) {
        assert.notDeepEqual(still, other.still, id + ' и ' + other.id)
        assert.notDeepEqual(moving, other.moving, id + ' и ' + other.id)
      }
      frames.push({ id, still, moving })
    }
  }
})

test('канал отмечает видимых адресатов один раз и в событии, и в журнале', () => {
  const ally = { id: 'ally', x: 9, y: 3 }
  const recipients = [target.id, ally.id, target.id]
  const [live] = animation.combatAnimationCuesFromEvents([{
    event_type: 'SpellCast', event_id: 'aid', actor_id: mage.id, target_ids: recipients, payload: { spell_id: 'aid' },
  }])
  const [saved] = animation.combatAnimationCuesFromBattleLog([{
    type: 'spell', id: 'aid', actorId: mage.id, spellId: 'aid', targetId: target.id, targetIds: recipients,
  }])
  const draw = (cue, scene) => frame(cue, .72, { scene, actors: [...actors, ally] }).shapes
  for (const cue of [live, saved]) {
    assert.deepEqual(effects.spellChannelTargetIds(cue), ['target', 'ally'])
    const visible = draw(cue, board())
    const partial = draw(cue, board([ally]))
    assert.ok(visible.length > partial.length && partial.length > 0)
    assert.deepEqual(draw({ ...cue, targetOutcomes: { ally: 'blocked' } }, board()), partial)
    assert.deepEqual(draw(cue, board([target, ally])), [])
  }
})

test('призыв попадает на указанную клетку, а промах и туман не получают след удара', () => {
  const point = { x: 9, y: 6 }
  const summon = { ...cueFor('summon-beast'), channelType: 'summon', position: point }
  const positions = frame(summon, .72).shapes.flatMap(s => s.points)
  assert.ok(positions.length && positions.every(([x, y]) => x >= 8 * size && y >= 5 * size))
  assert.deepEqual(frame(summon, .72, { scene: board([point]) }).shapes, [])
  for (const id of ['vampiric-touch', 'ray-of-frost', 'witch-bolt']) {
    const cue = cueFor(id)
    assert.ok(frame(cue, .96).shapes.length, id)
    assert.deepEqual(frame(cue, .96, { scene: board([target]) }).shapes, [], id)
    for (const outcome of ['miss', 'blocked']) {
      assert.deepEqual(frame({ ...cue, targetOutcomes: { target: outcome } }, .96).shapes, [], id)
    }
  }
})

test('у независимых лучей один источник, цепная молния сохраняет развилку', () => {
  const other = { id: 'other', x: 8, y: 6 }
  for (const id of ['witch-bolt', 'chain-lightning']) {
    const cue = { ...cueFor(id), points: [target, other], targetIds: [target.id, other.id] }
    const segments = effects.visibleSpellBeamSegments(board(), cue, [...actors, other])
    assert.deepEqual(segments.map(segment => segment.from.actor.id), [mage.id, id === 'chain-lightning' ? target.id : mage.id])
  }
})
