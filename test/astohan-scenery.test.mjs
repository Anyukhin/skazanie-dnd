import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { publicTacticalMapFor } from '../server/viewer-projection.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const build = await compileClientModules(['src/board3d-scene.ts'])
const [{ createBoard3DScene }] = build.modules
const { decodeTacticalMap, cellAt, edgeNeighbor } = await build.load('src/tactical-map-client.ts')
const { sceneryBounds } = await build.load('src/astohan-scenery.ts')
const { SCENERY_KIT } = await build.load('src/scenery-kit.ts')
const { places } = await build.load('src/astohan-scenery/places.ts')
const { WATER_BED_DEPTH } = await build.load('src/board3d-landscape.ts')

const catalog = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url), 'utf8'))
const maps = catalog.maps.filter(raw => raw.locationId.startsWith('astohan-'))
const options = { lighting: false, surroundings: false }

function show(map, x, y) {
  const index = y * map.width + x
  map.layers.revealed[index >> 3] |= 1 << (index & 7)
}

function covers(box, cell) {
  return box.minX < cell.x + 1 && box.maxX > cell.x && box.minZ < cell.y + 1 && box.maxZ > cell.y
}

test('Весь набор представлен на авторских картах Асстохана', () => {
  assert.deepEqual(Object.keys(places).sort(), maps.map(m => m.locationId).sort())
  const kinds = Object.values(places).flat().flatMap(spot => (spot.pieces ?? [spot.piece]).map(p => p.kind))
  assert.deepEqual(new Set(kinds), new Set(Object.keys(SCENERY_KIT)))
})

for (const raw of maps) test(`${raw.locationId} — декор опирается на раскрытые места и не занимает дверей или точек входа`, () => {
  const full = structuredClone(raw)
  full.layers.revealed = full.layers.present
  const map = decodeTacticalMap(publicTacticalMapFor(full, 'astohan-dragon-hunt'))
  const before = structuredClone(map.props)
  const scene = createBoard3DScene(map, options)
  try {
    assert.deepEqual(map.props, before)
    const targets = scene.getPropPickTargets()
    const selectable = map.props.filter(p => p.interactive || p.destructible || p.looseWeightLb)
    assert.deepEqual(new Set(targets.map(t => t.propId)), new Set(selectable.map(p => p.id)))
    const boxes = sceneryBounds(scene.group)
    const reserved = [
      ...map.spawnPoints, ...map.doors.flatMap(door => [door, edgeNeighbor(door)]),
      ...map.props.filter(p => p.transition || p.interaction?.pointOfInterest || p.interaction?.kind === 'container').flatMap(p => p.footprint),
    ]
    let i = 0
    for (const spot of places[map.locationId]) {
      const host = spot.prop && map.props.find(p => p.id === spot.prop || p.id === map.locationId + ':' + spot.prop)
      const cells = host ? host.footprint : [{ x: spot.x, y: spot.z }]
      const floor = cellAt(map, cells[0].x, cells[0].y).elevation / 5
      let surface
      for (const piece of spot.pieces ?? [spot.piece]) {
        const box = boxes[i++], spec = SCENERY_KIT[piece.kind]
        const message = JSON.stringify({ spot, box })
        assert.equal(box?.label, spec.label, message)
        assert.ok(!reserved.some(c => covers(box, c)), message)
        for (let x = Math.floor(box.minX); x < box.maxX; x++) {
          for (let y = Math.floor(box.minZ); y < box.maxZ; y++) {
            assert.ok(cells.some(c => c.x === x && c.y === y), message)
            assert.equal(cellAt(map, x, y).elevation / 5, floor, message)
          }
        }
        if (spot.water) {
          const cell = cellAt(map, spot.x, spot.z)
          assert.ok(!cell.passable && cell.surface === 'water' && box.overhead, message)
          assert.ok(Math.abs(box.low - floor + WATER_BED_DEPTH) < .01, message)
        } else if (spot.side) {
          assert.ok(box.overhead && box.high < floor + 1.38 && box.low > floor, message)
          if (!spot.support) assert.ok(Math.min(box.maxX - box.minX, box.maxZ - box.minZ) < .22, message)
        } else if (spec.anchor === 'surface') {
          const table = scene.group.getObjectByName('prop:' + host.id)
          assert.ok(box.overhead && Math.abs(box.low - (surface ?? floor + table.userData.surfaceHeight * table.scale.y)) < .01, message)
        } else {
          assert.ok(host.blocksMove || (box.overhead && box.high - floor < .36 && ['bedroll_cluster', 'straw_bed'].includes(host.assetId)), message)
          assert.ok(Math.abs(box.low - floor) < .01, message)
          if (piece.kind === 'writingDesk') surface = box.high
          if (piece.kind === 'flowerUrn' && host.interactive) {
            assert.ok(targets.find(t => t.propId === host.id).bounds.min.z > box.maxZ, message)
          }
        }
      }
    }
    assert.equal(i, boxes.length)
  } finally { scene.dispose() }
})

test('Оформление не выдаёт скрытую часть опоры и не подменяет сломанный или интерактивный предмет', () => {
  const map = decodeTacticalMap(maps.find(raw => raw.locationId === 'astohan-lomar-tower'))
  const prop = map.props.find(p => p.id.endsWith(':study-desk'))
  map.layers.revealed.fill(0)
  const draw = () => createBoard3DScene(map, options)
  function count() {
    const scene = draw()
    try { return sceneryBounds(scene.group).length } finally { scene.dispose() }
  }
  assert.equal(count(), 0)
  show(map, Math.floor(prop.x), Math.floor(prop.y))
  assert.equal(count(), 0)
  for (const cell of prop.footprint) show(map, cell.x, cell.y)
  assert.equal(count(), 3)
  prop.state = 'broken'
  assert.equal(count(), 0)
  prop.state = ''
  prop.interactive = true
  const scene = draw()
  try {
    assert.equal(sceneryBounds(scene.group).length, 0)
    assert.ok(scene.getPropPickTargets().some(target => target.propId === prop.id))
  } finally { scene.dispose() }
  prop.interactive = false
  map.levelIndex = 1
  assert.equal(count(), 0)
  map.levelIndex = 0
  map.seed = 'other'
  assert.equal(count(), 0)
})

test('Прогулка измеряет видимые препятствия без назначения действий или изменения расстановки', () => {
  const map = decodeTacticalMap(maps.find(raw => raw.locationId === 'astohan-stormberg'))
  const bench = map.props.find(p => p.id === 'west-bench')
  map.layers.revealed.fill(0)
  for (const cell of bench.footprint) show(map, cell.x, cell.y)
  // Разрушаемая скамья доступна для атаки. Для прогулки проверяем также неподвижную декорацию.
  const original = createBoard3DScene(map, options)
  try {
    assert.equal(bench.destructible, true)
    assert.deepEqual(original.getPropPickTargets().map(t => t.propId), [bench.id])
  } finally { original.dispose() }
  bench.destructible = false
  delete bench.hp
  const game = createBoard3DScene(map, options)
  const tour = createBoard3DScene(map, { ...options, collectWalkBounds: p => p.blocksMove })
  try {
    assert.equal(bench.interactive, false)
    assert.equal(game.getPropPickTargets().length, 0)
    assert.deepEqual(tour.getPropPickTargets().map(t => t.propId), [bench.id])
    assert.equal(sceneryBounds(tour.group).length, 2)
    assert.deepEqual(sceneryBounds(tour.group), sceneryBounds(game.group))
    tour.setRoofMode('hidden')
    assert.deepEqual(sceneryBounds(tour.group), sceneryBounds(game.group))
  } finally { game.dispose(); tour.dispose() }
})

test('Увеличенный ковёр перед очагом не перехватывает выбор соседних клеток', () => {
  const raw = structuredClone(maps.find(m => m.locationId === 'astohan-mittlayd'))
  raw.layers.revealed = raw.layers.present
  const map = decodeTacticalMap(publicTacticalMapFor(raw, 'astohan-dragon-hunt'))
  const scene = createBoard3DScene(map, options)
  try {
    const target = scene.getPropPickTargets().find(t => t.propId.endsWith(':rug_round-49'))
    assert.ok(target)
    assert.ok(target.object.scale.x > 1.4)
    assert.ok(target.bounds.min.x >= 56 && target.bounds.max.x <= 57)
    assert.ok(target.bounds.min.z >= 14 && target.bounds.max.z <= 15)
  } finally { scene.dispose() }
})

test('Травы не проступают сквозь туман или отсутствующую стену, рогоз не растёт на дороге', () => {
  const map = decodeTacticalMap(maps.find(raw => raw.locationId === 'astohan-mirror-lake'))
  const labels = () => {
    const scene = createBoard3DScene(map, options)
    try { return sceneryBounds(scene.group).map(b => b.label) } finally { scene.dispose() }
  }
  map.layers.revealed.fill(0)
  show(map, 59, 50)
  assert.deepEqual(labels(), [])
  show(map, 59, 51)
  assert.deepEqual(labels(), [SCENERY_KIT.herbRail.label])
  delete map.edges['59,50,s']
  assert.deepEqual(labels(), [])
  show(map, 46, 40)
  assert.deepEqual(labels(), [SCENERY_KIT.reedBed.label])
  const index = 40 * map.width + 46
  map.layers.passable[index >> 3] |= 1 << (index & 7)
  assert.deepEqual(labels(), [])
})
