import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [board, effects, client] } = await compileClientModules([
  'src/board3d-spell-effects.ts', 'src/spell-effects.ts', 'src/tactical-map-client.ts',
], { args: ['--resolveJsonModule'] })
const actors = [{ id: 'mage', x: 3, y: 7 }, { id: 'foe', x: 8, y: 7 }]
function scene(hiddenX) {
  const map = createTacticalMap({ width: 18, height: 16, locationId: 'fx', fill: { passable: true, revealed: true, material: 'stone' } })
  if (hiddenX) setCell(map, hiddenX, 7, { revealed: false })
  return client.decodeTacticalMap(serializeTacticalMap(map))
}
const open = scene()
function cast(spellId, extra = {}, map = open) {
  const p = effects.spellVisualProfile(spellId)
  const cue = { kind: p.kind, spellId, id: 'fx', actorId: 'mage', school: p.school, durationMs: 700,
    targetIds: ['foe'], targetOutcomes: { foe: 'hit' } }
  if (p.kind === 'burst') Object.assign(cue, { center: { x: 8, y: 7 }, origin: actors[0], shape: p.areaShape ?? 'sphere', sizeFeet: 10 })
  if (p.kind === 'aura') Object.assign(cue, { radiusFeet: 10, active: true, auraType: 'spell' })
  if (p.kind === 'projectile') cue.projectileCount = 1
  if (p.kind === 'beam') cue.chain = p.chain === true
  if (p.kind === 'channel') Object.assign(cue, p.family === 'teleport'
    ? { channelType: 'teleport', from: actors[0], position: actors[1] }
    : { channelType: 'cast', targetId: 'foe' })
  return board.createSpellEffect3D({ ...cue, ...extra }, actors, map)
}
const gesture = fx => fx?.group.children.find(mesh => mesh.name.startsWith('gesture:'))
function points(fx, time) {
  fx.update(time)
  const a = gesture(fx).instanceMatrix.array
  const result = []
  for (let j = 0; j < a.length; j += 16) {
    if (Math.hypot(a[j], a[j + 1], a[j + 2]) > 0) result.push([a[j + 12], a[j + 13], a[j + 14]])
  }
  return result
}

test('Жест удержания стягивается к цели, у чудовища прутья тянутся вверх и вниз', () => {
  const person = cast('hold-person'), monster = cast('hold-monster')
  const radius = pts => Math.max(...pts.map(([x, , z]) => Math.hypot(x - 8.5, z - 7.5)))
  const height = pts => Math.max(...pts.map(p => p[1])) - Math.min(...pts.map(p => p[1]))
  assert.ok(radius(points(person, .34)) > radius(points(person, .87)) + .3)
  assert.ok(height(points(monster, .79)) > height(points(person, .79)) + .6)
  const saved = points(monster, .64)
  points(monster, .97)
  assert.deepEqual(points(monster, .64), saved)
  person.dispose()
  monster.dispose()
})

test('Нет жеста на скрытой, пропущенной или отбившей удар цели. Рядом с туманом след остаётся в видимой части', () => {
  for (const outcome of ['miss', 'blocked']) {
    const fx = cast('hold-person', { targetOutcomes: { foe: outcome } })
    assert.equal(gesture(fx), undefined)
    fx?.dispose()
  }
  assert.equal(cast('hold-person', {}, scene(8)), null)
  const fx = cast('detect-magic', {}, scene(9))
  const path = [.3, .52, .74, .83].flatMap(t => points(fx, t))
  assert.ok(path.length && path.every(([x]) => x < 9))
  fx.dispose()
})

test('Брызги летят навесом, ледяной луч идёт прямо, мёртвая рука стелется ниже', () => {
  const height = id => {
    const fx = cast(id)
    fx.update(.4)
    const y = fx.group.userData.lights[0].y
    fx.dispose()
    return y
  }
  assert.ok(height('acid-splash') > height('ray-of-frost') + .65)
  assert.ok(height('chill-touch') < height('ray-of-frost') - .25)
})

test('Каталог 0–VI в обоих режимах движения, без пустых эффектов и превышения бюджета жестов', t => {
  const profiles = effects.spellVisualAudit('dnd_5e_2014')
  const gestures = new Set(), ids = new Set()
  let max = 0
  for (const { id } of profiles) for (const motion of ['full', 'reduced']) {
    const fx = cast(id, { motion })
    assert.ok(fx, id)
    const stroke = gesture(fx)
    if (motion === 'reduced') assert.equal(stroke, undefined, id)
    let drawn = false
    for (const frame of [.19, .45, .73, .84, .93]) {
      fx.update(frame)
      if (stroke) {
        assert.ok(stroke.instanceMatrix.array.every(Number.isFinite), id)
        if (stroke.visible) drawn = true
      }
    }
    if (stroke) {
      assert.ok(drawn, id)
      gestures.add(stroke.name)
      ids.add(id)
      max = Math.max(max, stroke.count)
      assert.ok(fx.group.children.length <= 16 && stroke.count <= 320, id)
    }
    fx.dispose()
  }
  t.diagnostic(JSON.stringify({ catalog: profiles.length, gestures: gestures.size, ids: ids.size, max }))
  assert.ok(gestures.size >= 45 && ids.size >= 360)
})
