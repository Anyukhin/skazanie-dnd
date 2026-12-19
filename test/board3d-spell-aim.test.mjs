import test from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [aim, { toCombatPoint }, { decodeTacticalMap }] } = await compileClientModules([
  'src/board3d-spell-aim.ts', 'src/board3d-metric.ts', 'src/tactical-map-client.ts',
])
const start = toCombatPoint(.5, 1.5)
const point = toCombatPoint(4.25, 1.5)
const preview = { point, path: [start, point], spellId: 'fireball', valid: true, shape: 'sphere', radiusMeters: 3.048 }
function board(obstacle) {
  const map = createTacticalMap({ width: 7, height: 4, seed: 'aim', fill: { passable: true, revealed: true, material: 'stone' } })
  setCell(map, 4, 1, { elevation: 5 })
  if (obstacle) setCell(map, 2, 1, obstacle)
  return decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
}

test('точная метка на доске, метры радиуса и ширины, направления и поперечная стена', () => {
  const area = aim.boardSpellFootprint(preview)
  assert.deepEqual(area.center, { x: 4.25, z: 1.5 })
  assert.equal(area.radius, 2)
  for (const shape of ['cone', 'cube', 'line', 'square']) {
    const { polygon } = aim.boardSpellFootprint({ ...preview, shape })
    const xs = polygon.map(p => p.x)
    assert.equal(Math.min(...xs), shape === 'square' ? 3.25 : .5)
    assert.equal(Math.max(...xs), shape === 'square' ? 5.25 : 2.5)
  }
  const { polygon } = aim.boardSpellFootprint({ ...preview, shape: 'line', directed: false, widthMeters: 1.524 })
  assert.deepEqual(polygon.map(p => Number(p.x.toFixed(8))), [3.75, 4.75, 4.75, 3.75])
})

test('лента начинается у кисти и заканчивается на поднятом полу, исчезает при отмене и смене на оружие', () => {
  const layer = aim.createBoardSpellAim(), map = board()
  const root = new Group(), model = new Group(), hand = new Group()
  root.position.set(.5, 0, 1.5)
  hand.name = 'hand_r'
  hand.position.set(.125, .75, .25)
  root.add(model)
  model.add(hand)
  layer.update(map, preview, [{ root, model, height: 1 }], true)
  assert.equal(layer.tick(3), false)
  const p = layer.arc.geometry.attributes.position
  assert.deepEqual([p.getX(0), p.getY(0), p.getZ(0)], [.625, .75, 1.75])
  const end = p.count / 2 - 1
  assert.equal(p.getX(end), 4.25)
  assert.ok(Math.abs(p.getY(end) - 1.05) < 1e-5)
  for (const next of [undefined, { ...preview, spellId: undefined }]) {
    layer.update(map, next, [], false)
    assert.equal(layer.tick(4), false)
    assert.ok(!layer.arc.visible && !layer.ground.visible)
  }
  layer.dispose()
})

test('на закрытой точке нет метки, за стеной и туманом нет продолжения запрещённой дуги', () => {
  const layer = aim.createBoardSpellAim()
  for (const cell of [{ passable: false }, { revealed: false, elevation: 50 }]) {
    const map = board(cell)
    layer.update(map, { ...preview, valid: false }, [], false)
    layer.tick(2)
    const p = layer.arc.geometry.attributes.position
    assert.equal(p.getX(p.count / 2 - 1), 2)
    if (cell.revealed === false) {
      layer.update(map, preview, [], false)
      layer.tick(3)
      assert.ok(!layer.arc.visible && layer.ground.visible, 'открытая цель видна, дуга через туман скрыта')
      layer.update(map, { ...preview, point: toCombatPoint(2.3, 1.5) }, [], false)
      assert.ok(!layer.arc.visible && !layer.ground.visible)
    }
  }
  layer.dispose()
})

test('вне боя новая маска поражения обновляет охват без перемещения указателя', () => {
  const layer = aim.createBoardSpellAim(), map = board()
  const { position, coverage } = layer.ground.geometry.attributes
  for (const x of [3, 4]) {
    layer.update(map, preview, [], false, new Set([`${x},1`]))
    assert.ok(layer.tick(3))
    const columns = new Set()
    for (let i = 0; i < position.count; i++) if (coverage.getX(i)) columns.add(Math.floor(position.getX(i)))
    assert.deepEqual([...columns], [x])
  }
  layer.dispose()
})

test('поднятая кисть держит начало дуги, поза снимается до анимации, смена чар не накапливает свет', () => {
  const layer = aim.createBoardSpellAim(), map = board()
  const root = new Group(), model = new Group()
  const upper = new Group(), lower = new Group(), hand = new Group()
  upper.name = 'upperarm_r'
  lower.name = 'lowerarm_r'
  hand.name = 'hand_r'
  root.position.set(.5, 0, 1.5)
  root.add(model)
  model.add(upper)
  upper.add(lower)
  lower.add(hand)
  upper.position.set(-.1, .9, 0)
  lower.position.y = hand.position.y = -.2
  const hero = { root, model, height: 1.2 }
  for (const spellId of ['fireball', 'shatter']) {
    layer.update(map, { ...preview, spellId }, [hero], true, undefined, hero)
    assert.equal(layer.tick(3, .016), false)
    assert.equal(root.rotation.y, Math.PI / 2)
    assert.ok(layer.hand.visible)
    assert.equal(layer.hand.children.length, 1)
    const charge = layer.hand.children[0]
    assert.ok(charge.position.y > upper.position.y)
    assert.ok(Math.abs(layer.arc.geometry.attributes.position.getY(0) - charge.position.y) < 1e-6)
    layer.restore()
    assert.equal(root.rotation.y, 0)
    assert.equal(upper.quaternion.w, 1)
    assert.equal(lower.quaternion.w, 1)
  }
  layer.update(map, preview, [hero], false)
  layer.tick(4, .016)
  assert.ok(!layer.hand.visible, 'без действующего героя жест не применяется к другой фигуре')
  layer.update(map, null, [], false)
  assert.ok(!layer.hand.visible && !layer.arc.visible)
  layer.dispose()
})
