import assert from 'node:assert/strict'
import test from 'node:test'
import spellIds from '../src/graphics-lab-spells.json' with { type: 'json' }
import { Matrix4, Vector3 } from 'three'
import { createTacticalMap, serializeTacticalMap, setCell, setEdge } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [look, animation, board3d, rules, mapClient] } = await compileClientModules([
  'src/astohan-spell-look-3d.ts', 'src/combat-animation.ts', 'src/board3d-spell-effects.ts',
  'src/spell-effects.ts', 'src/tactical-map-client.ts',
], { args: ['--resolveJsonModule'] })

const caster = { id: 'caster', x: 2, y: 5 }
const recipient = { id: 'recipient', x: 8, y: 5 }
const actors = [caster, recipient]
const phases = [.32, .72, .94]
const pairs = [
  ['healing-word', 'cure-wounds'],
  ['counterspell', 'haste'],
  ['banishment', 'invisibility'],
  ['sacred-flame', 'guiding-bolt'],
]

function map(edit = () => {}) {
  const value = createTacticalMap({ width: 12, height: 12, locationId: 'spell-look-3d', fill: { passable: true, revealed: true } })
  edit(value)
  return mapClient.decodeTacticalMap(serializeTacticalMap(value))
}

function cast(id, { target = recipient, outcome, payload = {} } = {}) {
  const healing = ['healing-word', 'cure-wounds'].includes(id)
  const reaction = id === 'counterspell'
  const profile = rules.spellVisualProfile(id)
  const stamp = { event_id: id, command_id: id, actor_id: caster.id, target_ids: [target.id] }
  const base = {
    ...stamp,
    event_type: healing ? 'HealingApplied' : reaction ? 'CombatActionUsed' : 'SpellCast',
    payload: { spell_id: id, school: profile.school, from: caster, to: target,
      ...(healing ? { applied_amount: 8, hp_before: 16, hp_after: 24 } : {}),
      ...(reaction ? { category: 'spell', action_type: 'reaction' } : {}),
      ...payload },
  }
  const events = [base]
  if (outcome) events.push({
    ...stamp, event_id: id + ':outcome', event_type: 'AttackResolved',
    payload: { spell_id: id, hit: outcome === 'hit' || outcome === 'critical', critical: outcome === 'critical', blocked: outcome === 'blocked' },
  })
  const cue = animation.combatAnimationCuesFromEvents(events).find((value) => value.spellId === id)
  assert.ok(cue, id)
  return cue
}

function primary(cue, board = map(), shown = actors, detail = 'full') {
  const family = rules.spellEffectPalette(cue.spellId).family
  return look.createAstohanSpellLook3D(cue, shown, board, detail, family)
}

function locations(mesh) {
  const matrix = new Matrix4()
  return Array.from({ length: mesh.count }, (_, index) => {
    mesh.getMatrixAt(index, matrix)
    return new Vector3().setFromMatrixPosition(matrix)
  })
}

function frame(effect, phase) {
  effect.update(phase)
  return effect.group.children.map((mesh) => ({
    shape: [...mesh.geometry.getAttribute('position').array],
    matrices: [...mesh.instanceMatrix.array.slice(0, mesh.count * 16)],
  }))
}

test('восемь событий дают разные основные объёмные рисунки в ударе и остатке', () => {
  const board = map()
  for (const [left, right] of pairs) {
    const ids = [left, right]
    // Пара с образцовым эффектом (src/spell-showcase-3d.ts) различается уже
    // приёмом: его держит test/spell-showcase-3d.test.mjs.
    // Семейный эффект (src/spell-showcase-families.ts) держит test/spell-showcase-families.test.mjs.
    if (ids.some((id) => {
      const data = board3d.createSpellEffect3D(cast(id), actors, board)?.group.userData
      return data?.showcase || data?.family
    })) continue
    const effects = ids.map((id) => {
      const cue = cast(id, { outcome: id === 'guiding-bolt' ? 'hit' : undefined })
      const family = rules.spellEffectPalette(id).family
      assert.ok(look.usesPrimaryAstohanSpellLook3D(cue, family), id)
      const effect = board3d.createSpellEffect3D(cue, actors, board)
      assert.ok(effect, id)
      assert.ok(effect.group.children.every((mesh) => mesh.isInstancedMesh), id)
      return effect
    })
    for (const phase of phases.slice(1)) {
      const frames = effects.map((effect) => frame(effect, phase))
      assert.ok(frames.every((layers) => layers.some(({ matrices }) => matrices.length)), ids + '@' + phase)
      assert.notDeepEqual(frames[0], frames[1], ids + '@' + phase)
    }
    for (const effect of effects) {
      assert.ok(effect.group.children.length <= 2)
      assert.ok(effect.group.children.every((mesh) => !mesh.frustumCulled
        && mesh.material.type === 'MeshBasicMaterial' && mesh.material.forceSinglePass))
      assert.equal(effect.group.userData.lights.length, 0)
      effect.dispose()
    }
  }
})

test('слово летит к получателю, касание локально, а пламя опускается сверху', () => {
  const board = map()
  const word = primary(cast('healing-word'), board)
  const touch = primary(cast('cure-wounds'), board)
  const flame = primary(cast('sacred-flame'), board)
  for (const effect of [word, touch, flame]) effect.update(.32)
  assert.ok(locations(word.group.children[0]).some(({ x }) => x > caster.x + .7 && x < recipient.x - .5))
  assert.ok(locations(touch.group.children[0]).every(({ x }) => x === recipient.x + .5))
  const top = Math.max(...locations(flame.group.children[0]).map(({ y }) => y))
  flame.update(.72)
  const lower = Math.max(...locations(flame.group.children[0]).map(({ y }) => y))
  assert.ok(top - lower > .65, 'столб опускается более чем на половину клетки')
  for (const effect of [word, touch, flame]) effect.dispose()
})

test('след Направляющего снаряда ставится на получателя только по событию попадания', () => {
  const board = map()
  for (const outcome of [undefined, 'miss', 'blocked', 'hit', 'critical']) {
    const cue = cast('guiding-bolt', { outcome })
    const effect = primary(cue, board)
    effect.update(.94)
    const points = locations(effect.group.children[1])
    if (outcome === 'hit' || outcome === 'critical') {
      assert.deepEqual(points.map(({ x, z }) => [x, z]), [[recipient.x + .5, recipient.y + .5]])
    } else {
      assert.ok(points.length > 0)
      assert.ok(points.every(({ x }) => x < recipient.x))
    }
    effect.dispose()
  }

  const cue = cast('guiding-bolt', { outcome: 'hit' })
  assert.equal(primary(cue, board, [caster]), null)
  assert.equal(primary(cue, map((value) => setCell(value, 5, 5, { revealed: false }))), null)
  assert.equal(primary(cue, map((value) => setEdge(value, 5, 5, 6, 5, { kind: 'wall', blocksSight: true, blocksMove: true }))), null)
})

test('объёмный след покрывает точные раскрытые клетки и соблюдает предел отрисовок', () => {
  const cells = Array.from({ length: 20 }, (_, index) => ({ x: 3 + index % 5, y: 3 + Math.floor(index / 5) }))
  const hidden = cells[8]
  const board = map((value) => {
    setCell(value, hidden.x, hidden.y, { revealed: false })
    setCell(value, 4, 4, { elevation: 10 })
  })
  const exact = new Set(cells.filter((cell) => cell !== hidden).map(({ x, y }) => x + ',' + y))
  const cue = cast('web', { payload: { center: { x: 5, y: 4 }, cells, area_shape: 'cube', area_origin: 'point', radius_feet: 15 } })
  for (const detail of ['full', 'reduced', 'minimal']) {
    const effect = primary(cue, board, actors, detail)
    const touched = new Set()
    for (const step of phases) {
      effect.update(step)
      for (const mesh of effect.group.children) {
        const geometry = mesh.geometry.getAttribute('position')
        const matrix = new Matrix4()
        const point = new Vector3()
        for (let instance = 0; instance < mesh.count; instance++) {
          mesh.getMatrixAt(instance, matrix)
          for (let vertex = 0; vertex < geometry.count; vertex++) {
            point.fromBufferAttribute(geometry, vertex).applyMatrix4(matrix)
            const cell = Math.floor(point.x) + ',' + Math.floor(point.z)
            assert.ok(exact.has(cell), detail + ': ' + cell)
            touched.add(cell)
          }
        }
      }
    }
    assert.deepEqual(touched, exact)
    assert.equal(effect.group.children.length, 2)
    let disposed = 0
    for (const mesh of effect.group.children) {
      for (const resource of [mesh, mesh.geometry, mesh.material]) resource.addEventListener('dispose', () => { disposed++ })
    }
    effect.dispose()
    assert.equal(disposed, 6)
  }
})

test('плоские разряды остаются над рельефом и внутри каждой открытой клетки', () => {
  const cells = [{ x: 6, y: 5 }, { x: 7, y: 5 }]
  const board = map((value) => {
    setCell(value, 6, 5, { elevation: 10 })
    setCell(value, 7, 5, { elevation: 5 })
  })
  const cue = cast('lightning-bolt', { payload: { center: cells[0], area_shape: 'line', cells } })
  const effect = primary(cue, board)
  assert.ok(effect)
  effect.update(.72)
  const [body] = effect.group.children
  assert.equal(body.count, 2)
  const matrix = new Matrix4()
  const vertex = new Vector3()
  const positions = body.geometry.getAttribute('position')
  for (let index = 0; index < body.count; ++index) {
    body.getMatrixAt(index, matrix)
    const { x, y, z } = new Vector3().setFromMatrixPosition(matrix)
    const column = Math.floor(x), row = Math.floor(z)
    assert.equal(row, 5)
    assert.ok(Math.abs(y - (column === 6 ? 2.1 : 1.1)) < .001, 'печать лежит на высоте своей клетки')
    assert.ok(Math.abs(matrix.elements[2]) < .001 && Math.abs(matrix.elements[8]) < .001, 'печать не разворачивается')
    for (let part = 0; part < positions.count; ++part) {
      vertex.fromBufferAttribute(positions, part).applyMatrix4(matrix)
      assert.equal(Math.floor(vertex.x), column)
      assert.equal(Math.floor(vertex.z), row)
    }
  }
  effect.dispose()
})

test('неподвижный вариант сохраняет форму, а Огненный шар остаётся штатным', () => {
  const board = map()
  const cue = { ...cast('banishment'), motion: 'reduced' }
  const effect = primary(cue, board, actors, 'minimal')
  const a = frame(effect, .1)
  assert.ok(a[0].matrices.length > 0)
  assert.deepEqual(frame(effect, .9), a)
  effect.dispose()

  const fireball = cast('fireball', { payload: { center: recipient, area_shape: 'sphere', radius_feet: 20 } })
  assert.equal(primary(fireball, board), null)
  assert.equal(look.usesPrimaryAstohanSpellLook3D(fireball, 'fire'), false)
  const native = board3d.createSpellEffect3D(fireball, actors, board)
  assert.ok(native)
  assert.ok(native.group.children.some((mesh) => mesh.geometry?.type === 'SphereGeometry'))
  native.dispose()
})

test('все сорок каталожных событий доходят до штатного 3D-показа', () => {
  const board = map()
  const signatures = new Set()
  let familyShown = 0
  const cells = [{ x: 8, y: 5 }, { x: 8, y: 6 }, { x: 9, y: 5 }, { x: 9, y: 6 }]
  for (const spellId of spellIds) {
    const profile = rules.spellVisualProfile(spellId)
    const cue = cast(spellId, {
      outcome: profile.kind === 'projectile' || profile.kind === 'beam' ? 'hit' : undefined,
      payload: profile.kind === 'burst'
        ? { center: recipient, area_shape: profile.areaShape, area_origin: profile.areaOrigin, radius_feet: profile.sizeFeet, cells }
        : {},
    })
    const effect = board3d.createSpellEffect3D(cue, actors, board)
    assert.ok(effect, spellId)
    // Без своего эффекта заклинание из сорока показывается семейным (форма × стихия):
    // соседи по семейству совпадают формой, их различие — долг этапа Г1.
    if (effect.group.userData.family) familyShown += 1
    else if (spellId !== 'fireball') {
      const captured = []
      for (const progress of phases) {
        effect.update(progress)
        effect.group.traverseVisible((object) => {
          if (object.isInstancedMesh && object.count) captured.push([...object.geometry.getAttribute('position').array])
        })
      }
      assert.ok(captured.length >= 2, spellId + ': volume visible in two phases')
      const signature = JSON.stringify(captured)
      assert.ok(!signatures.has(signature), spellId + ': distinct volume')
      signatures.add(signature)
    }
    effect.dispose()
  }
  assert.equal(signatures.size + familyShown, 39)
})
