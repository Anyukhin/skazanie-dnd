import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addZone, createTacticalMap, serializeTacticalMap, setCell, setDoor, setEdge } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [roads, client, ground, horizon, surroundings, tactics] } = await compileClientModules([
  'src/board3d-roads.ts', 'src/tactical-map-client.ts', 'src/board3d-ground-blend.ts',
  'src/board3d-horizon.ts', 'src/board3d-surroundings.ts', 'src/tactical-ui.ts',
])

function hamlet(seed) {
  const raw = createTacticalMap({ width: 14, height: 12, seed, theme: 'settlement' })
  for (const id of ['street', 'yard', 'inn']) addZone(raw, { id, label: id, kind: id === 'inn' ? 'interior' : 'exterior' })
  for (let y = 0; y < raw.height; y++) for (let x = 0; x < raw.width; x++) {
    const zone = y < 2 ? 'street' : x === 7 && y === 6 ? 'inn' : 'yard'
    setCell(raw, x, y, { zone, passable: true, revealed: true, material: zone === 'yard' ? 'grass' : 'earth' })
  }
  setDoor(raw, { id: 'front', x: 7, y: 5, dir: 's' })
  return client.decodeTacticalMap(serializeTacticalMap(raw))
}

function approaches(map) {
  const keys = Array.from({ length: map.width * map.height }, (_, i) =>
    client.cellAt(map, i % map.width, Math.floor(i / map.width))?.material ?? null)
  return roads.doorApproaches(map, keys)
}

test('к порогу ведёт непрерывная дорожка, она огибает препятствия и не проходит сквозь ограду', () => {
  const map = hamlet('yard')
  const original = structuredClone(map)
  const blend = ground.createGroundBlend(map, cell => cell.material)
  for (let i = 0; i < 50; i++) assert.ok(blend.grassAt(7.5, 1 + i * .1) < .5)
  assert.equal(blend.grassAt(7.5, 6.1), -1)
  assert.deepEqual(map, original)
  map.props.push({ x: 7.5, y: 4.5, footprint: [{ x: 7, y: 4 }], blocksMove: true })
  const detour = approaches(map)
  assert.ok(detour.has(5 * map.width + 7))
  assert.ok(!detour.has(4 * map.width + 7))
  for (let x = 0; x < map.width; x++) setEdge(map, x, 3, x, 4, { kind: 'wall' })
  assert.equal(approaches(map).size, 0)
})

test('скрытые входы и перекрытые выезды не оставляют следов на земле и за краем', () => {
  const map = hamlet('fog')
  setCell(map, 7, 6, { revealed: false })
  assert.equal(approaches(map).size, 0)
  for (const y of [0, 1]) {
    setCell(map, 0, y, { revealed: false })
    map.props.push({ x: 13.5, y: y + .5, footprint: [], blocksMove: true })
  }
  const plan = horizon.planHorizon(map, 'meadow')
  assert.ok(plan.routes.every(r => r.edge.side !== 'w' && r.edge.side !== 'e'))
  const wear = roads.roadWear(map)
  setCell(map, 0, 0, { material: 'grass', passable: false, zone: 'yard' })
  assert.deepEqual(roads.roadWear(map).mask.image.data, wear.mask.image.data)
  assert.equal(wear.streets[13], 0)
})

test('колея повторяется на процедурной улице, у выходов нет каменного бортика', () => {
  for (const seed of ['street-1', 'street-2', 'street-3']) {
    const map = hamlet(seed)
    const wear = roads.roadWear(map)
    const { width, data } = wear.mask.image
    const mark = z => data[Math.floor(z * width / map.width) * width + width / 2]
    assert.ok(mark(.53) > 100 && mark(1.47) > 100 && mark(1) < 10)
    assert.deepEqual(roads.roadWear(hamlet(seed)).mask.image.data, data)
    const scene = surroundings.createSurroundings(map)
    try {
      assert.equal(scene.group.children.filter(m => m.name.startsWith('surroundings-cliff')).length, 0)
      const positions = scene.group.getObjectByName('surroundings-skirt').geometry.attributes.position
      assert.ok(Array.from({ length: positions.count }, (_, i) => positions.getX(i)).some(x => x < -8))
    } finally { scene.dispose() }
  }
})

test('все карты Асстохана сохраняют разметку, а на открытых участках дорожки доходят до дверей', () => {
  const { maps } = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url), 'utf8'))
  const places = maps.filter(map => map.locationId.startsWith('astohan-'))
  assert.equal(places.length, 14)
  for (const raw of places) {
    const map = client.decodeTacticalMap(raw)
    map.layers.revealed.set(map.layers.present)
    const original = structuredClone(map)
    const paths = approaches(map)
    const plan = horizon.planHorizon(map, map.surroundings?.biome ?? 'meadow')
    if (map.locationId === 'astohan-mittlayd') {
      assert.ok(paths.has(12 * map.width + 5) && paths.has(59 * map.width + 74))
      assert.ok(paths.size >= 13)
    }
    if (map.locationId === 'astohan-lomar-tower') assert.ok(paths.has(43 * map.width + 17))
    if (map.locationId === 'astohan-redstone') assert.ok(plan.routes.some(r => r.edge.side === 'n' && r.kind === 'road'))
    for (const i of paths.keys()) {
      const c = client.cellAt(map, i % map.width, Math.floor(i / map.width))
      assert.ok(c.passable && c.surface === 'none' && c.material === 'grass')
    }
    assert.deepEqual(map, original)
  }
})

test('тракт на Митглайд огибает дом и приводит к настоящей двери плотника без удлинения маршрута', () => {
  const { maps } = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url), 'utf8'))
  const map = client.decodeTacticalMap(maps.find(m => m.locationId === 'astohan-redstone'))
  map.layers.revealed.set(map.layers.present)
  const original = structuredClone(map)
  const paint = roads.paintedGround(map)
  const cells = Array.from({ length: map.width * map.height }, (_, i) => {
    const c = client.cellAt(map, i % map.width, Math.floor(i / map.width))
    return { ...c, type: c.passable ? 'floor' : 'wall' }
  })
  const actor = { id: 'hero', hp: 10, x: 83, y: 65 }
  const paths = visible => tactics.buildMovementPaths({ scene: { cells: visible }, players: [actor] }, actor, 5, map)
  const normal = paths(cells)
  const road = paths(cells.filter(({ x, y }) => client.cellAt(paint, x, y).material === 'earth'))
  const target = '42,55'
  assert.equal(road.get(target).costFeet, normal.get(target).costFeet)
  assert.ok(road.get(target).path.some(c => c.y >= 58 && c.y <= 60 && c.x === 46))
  assert.equal(paths(cells.filter(c => c.material === 'earth')).has(target), false, 'исходное полотно у стены обрывалось')
  assert.equal(client.doorsReachableFrom(map, 42, 55)[0].id, 'astohan-redstone:door-43')
  assert.equal(client.movementStepBlocked(map, 42, 55, 43, 55), true)
  assert.ok(!normal.has('43,55'), 'закрытая дверь не пропускает героя')
  assert.deepEqual(map, original)
  setCell(map, 43, 59, { revealed: false })
  assert.equal(client.cellAt(roads.paintedGround(map), 43, 59).material, 'grass')
})
