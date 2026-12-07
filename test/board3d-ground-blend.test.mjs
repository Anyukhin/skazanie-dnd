import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

import { createTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'

const { modules: [blendModule, landscape, client] } = await compileClientModules([
  'src/board3d-ground-blend.ts', 'src/board3d-landscape.ts', 'src/tactical-map-client.ts',
])

/** Поляна 8×8 с диагональной тропой-лесенкой шириной в клетку. */
function meadow({ interior = false, theme = 'forest' } = {}) {
  const map = createTacticalMap({ width: 8, height: 8, seed: 'ground-blend', theme, fill: { passable: true, revealed: true, material: 'grass', elevation: 0 } })
  if (interior) map.zones.push({ id: 'room', kind: 'interior', label: 'Комната' })
  for (let step = 0; step < 6; step += 1) {
    setCell(map, 1 + step, 1 + step, { material: 'earth', ...(interior ? { zone: 'room' } : {}) })
    setCell(map, 2 + step, 1 + step, { material: 'earth', ...(interior ? { zone: 'room' } : {}) })
  }
  return client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
}
const keyOf = (cell) => cell.material

function area(geometry) {
  const position = geometry.getAttribute('position'), index = geometry.getIndex()
  let total = 0
  for (let at = 0; at < index.count; at += 3) {
    const a = index.getX(at), b = index.getX(at + 1), c = index.getX(at + 2)
    const cross = (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a)) - (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a))
    // Треугольник лежит лицом вверх: обход тот же, что у верха плитки.
    assert.ok(cross <= 1e-9, 'кромка смотрит вверх')
    total += Math.abs(cross) / 2
  }
  return total
}

test('поле травы: единица на поляне, ноль на тропе, граница гуляет не дальше трети клетки', () => {
  const map = meadow()
  const blend = blendModule.createGroundBlend(map, keyOf)
  assert.equal(blend.grassAt(6.5, .5), 1, 'клетка вдали от тропы — трава целиком')
  assert.equal(blend.touched(6, 0), false)
  assert.equal(blend.touched(1, 1), true)
  assert.ok(blend.grassAt(1.5, 1.5) < .5 || blend.grassAt(2.5, 1.5) < .5, 'середина тропы остаётся землёй')
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
    const grass = keyOf(client.cellAt(map, x, y)) === 'grass'
    // Середина клетки травы, у которой все соседи по стороне — трава, остаётся травой.
    const calm = grass && [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => {
      const next = client.cellAt(map, x + dx, y + dy)
      return !next || keyOf(next) === 'grass'
    })
    if (calm) assert.ok(blend.grassAt(x + .5, y + .5) > .5, `середина травы ${x},${y}`)
  }
  assert.equal(blend.fillKeyAt(1, 2), 'earth', 'на клетку травы у тропы заходит земля')
  assert.equal(blend.fillKeyAt(6, 0), null)
})

test('кромки лежат только на чужих клетках и вместе срезают углы лесенки', () => {
  const map = meadow()
  const blend = blendModule.createGroundBlend(map, keyOf)
  const grass = blendModule.createGroundFringeGeometry(map, blend, { key: 'grass', uvCells: 4 })
  const earth = blendModule.createGroundFringeGeometry(map, blend, { key: 'earth', uvCells: 4 })
  assert.ok(grass && earth, 'у лесенки есть и язык травы, и заход земли')
  for (const [geometry, own] of [[grass, 'grass'], [earth, 'earth']]) {
    const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv'), normal = geometry.getAttribute('normal')
    assert.ok(geometry.getAttribute('uv1') && geometry.getAttribute('color'))
    for (let at = 0; at < position.count; at += 1) {
      const x = position.getX(at), z = position.getZ(at)
      assert.ok(Math.abs(uv.getX(at) - x / 4) < 1e-6 && Math.abs(uv.getY(at) - z / 4) < 1e-6, 'UV мировые, как у пола')
      assert.equal(normal.getY(at), 1)
      assert.ok(Math.abs(position.getY(at) - (landscape.TILE_JITTER + .002 + blendModule.GROUND_BLEND_LIFT)) < 1e-6, 'кромка лежит над ровным ковром')
    }
    // Каждый треугольник целиком в чужой клетке.
    const index = geometry.getIndex()
    for (let at = 0; at < index.count; at += 3) {
      let cx = 0, cz = 0
      for (let corner = 0; corner < 3; corner += 1) { cx += position.getX(index.getX(at + corner)) / 3; cz += position.getZ(index.getX(at + corner)) / 3 }
      assert.notEqual(keyOf(client.cellAt(map, Math.floor(cx), Math.floor(cz))), own, `кромка ${own} не лежит на своей клетке`)
    }
  }
  // Лесенка из 12 клеток: срезанные выпуклые углы и заполненные вогнутые — заметная доля клетки каждая.
  assert.ok(area(grass) > .6 && area(grass) < 5, `площадь языка травы ${area(grass)}`)
  assert.ok(area(earth) > .6 && area(earth) < 5, `площадь захода земли ${area(earth)}`)
})

test('помещение в смешении не участвует, руины — участвуют; перепад высот границу не размывает', () => {
  const house = blendModule.createGroundBlend(meadow({ interior: true }), keyOf)
  assert.equal(house.keyAt(1, 1), null, 'пол помещения не смешивается')
  assert.equal(house.touched(1, 2), false, 'трава у стены дома остаётся по клеткам')
  assert.equal(blendModule.createGroundFringeGeometry(meadow({ interior: true }), house, { key: 'grass', uvCells: 4 }), null)
  const ruins = blendModule.createGroundBlend(meadow({ interior: true, theme: 'ruins' }), keyOf)
  assert.equal(ruins.keyAt(1, 1), 'earth')
  assert.equal(ruins.touched(1, 2), true)

  const source = createTacticalMap({ width: 4, height: 2, seed: 'ledge', theme: 'forest', fill: { passable: true, revealed: true, material: 'grass', elevation: 0 } })
  for (let y = 0; y < 2; y += 1) for (let x = 2; x < 4; x += 1) setCell(source, x, y, { material: 'earth', elevation: 5 })
  const ledge = blendModule.createGroundBlend(client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(source)))), keyOf)
  assert.equal(ledge.touched(1, 0), false, 'уступ — жёсткая граница')
  assert.equal(ledge.grassAt(1.99, .5), 1)
})

test('травинки растут по полю: уходят с захода земли и встают на язык травы', () => {
  const map = meadow()
  const blend = blendModule.createGroundBlend(map, keyOf)
  const plain = landscape.createGrassTufts(map, [], 'full', 'carpet')
  const soft = landscape.createGrassTufts(map, [], 'full', 'carpet', blend)
  const blades = (instances) => instances.group.getObjectByName('landscape-grass-blades')
  const THREE = soft.group.matrix.constructor
  const matrix = new THREE()
  let onEarth = 0
  for (let index = 0; index < blades(soft).count; index += 1) {
    blades(soft).getMatrixAt(index, matrix)
    const x = matrix.elements[12], z = matrix.elements[14]
    assert.ok(blend.grassAt(x, z) >= .5, 'травинка стоит там, где поле — трава')
    if (keyOf(client.cellAt(map, Math.floor(x), Math.floor(z))) !== 'grass') onEarth += 1
  }
  assert.ok(onEarth > 0, 'ковёр продолжается на языке травы')
  assert.notEqual(blades(soft).count, blades(plain).count)
  plain.dispose(); soft.dispose()
})
