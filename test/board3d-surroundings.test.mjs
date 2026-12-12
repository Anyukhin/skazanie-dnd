// Окрестности 3D-доски (`src/board3d-surroundings.ts`): земля, деревья и
// камни за краем карты вместо пустоты. Только представление — клеток и
// механики в них нет.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Matrix4, Raycaster, Vector3 } from 'three'

import { compileClientModules } from './kit/client-ts.mjs'
import { addZone, createTacticalMap, deserializeTacticalMap, normalizeMapSurroundings, orientTacticalMap, serializeTacticalMap, setCell } from '../server/tactical-map.mjs'

const build = await compileClientModules(['src/board3d-surroundings.ts', 'src/tactical-map-client.ts', 'src/board3d-scene.ts', 'src/board3d-horizon.ts'])
const [surroundings, mapClient, scene3d, horizon] = build.modules

function mapWith({ theme = 'forest', kind = 'exterior', material = 'grass', extra = {} } = {}) {
  const map = createTacticalMap({ width: 12, height: 10, seed: 'surroundings-test', theme })
  addZone(map, { id: 'ground', kind, material, label: 'Поляна' })
  for (let y = 0; y < 10; y += 1) for (let x = 0; x < 12; x += 1) setCell(map, x, y, { passable: true, material, zone: 'ground', revealed: true })
  Object.assign(map, extra)
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
}

test('биом: помещение без окрестностей, лес — лес, пещера — толща камня', () => {
  assert.equal(surroundings.surroundingsBiome(mapWith({ kind: 'interior', material: 'wood', theme: 'building' })), 'indoor')
  assert.equal(surroundings.createSurroundings(mapWith({ kind: 'interior', material: 'wood', theme: 'building' })), null)
  assert.equal(surroundings.surroundingsBiome(mapWith()), 'forest')
  assert.equal(surroundings.surroundingsBiome(mapWith({ theme: 'cave', material: 'stone' })), 'rock')
  assert.equal(surroundings.surroundingsBiome(mapWith({ theme: 'road', material: 'stone' })), 'mountain')
})

function hamlet(seed) {
  const raw = createTacticalMap({ width: 44, height: 38, seed, theme: 'settlement', generator: { id: 'settlement-layout', version: '7' } })
  for (const id of ['field', 'street', 'river']) addZone(raw, { id, kind: 'exterior', material: 'grass', label: id })
  for (let y = 0; y < raw.height; y++) for (let x = 0; x < raw.width; x++) {
    setCell(raw, x, y, { passable: true, material: 'grass', zone: 'field', revealed: true })
  }
  for (let y = 18; y < 21; y++) setCell(raw, 0, y, { zone: 'street', material: 'earth' })
  for (let x = 9; x < 14; x++) setCell(raw, x, 0, { zone: 'river', surface: 'water', passable: false })
  return mapClient.decodeTacticalMap(serializeTacticalMap(raw))
}

test('процедурный горизонт продолжает тракт и реку, повторяется по seed и не добавляет клеток', () => {
  const map = hamlet('village:138')
  const original = structuredClone(map)
  const plan = horizon.planHorizon(map, 'meadow')
  assert.deepEqual(plan, horizon.planHorizon(hamlet('village:138'), 'meadow'))
  assert.notDeepEqual(plan.plots, horizon.planHorizon(hamlet('village:274'), 'meadow').plots)
  assert.ok(plan.plots.some(p => p.use === 'crop') && plan.plots.some(p => p.use === 'farm'))
  assert.equal(plan.routes.length, 2)
  const road = plan.routes.find(r => r.kind === 'road'), river = plan.routes.find(r => r.kind === 'water')
  assert.deepEqual(horizon.routePoint(road, 0), { x: 0, z: 19.5 })
  assert.deepEqual(horizon.routePoint(river, 0), { x: 11.5, z: 0 })
  assert.equal(horizon.routePoint(road, 66).x, -66)
  assert.equal(horizon.routePoint(river, 66).z, -66)
  for (const plot of plan.plots) {
    assert.ok(plot.x + plot.width / 2 < 0 || plot.x - plot.width / 2 > map.width
      || plot.z + plot.depth / 2 < 0 || plot.z - plot.depth / 2 > map.height)
  }
  const built = surroundings.createSurroundings(map)
  try {
    assert.ok(built.group.getObjectByName('surroundings-farms'))
    built.group.updateMatrixWorld(true)
    const ray = new Raycaster(new Vector3(-5, 80, 19.5), new Vector3(0, -1, 0))
    assert.deepEqual(ray.intersectObject(built.group, true), [])
    assert.deepEqual(map, original)
    assert.equal(mapClient.cellAt(map, -5, 19), null)
    const trees = built.group.getObjectByName('surroundings-distant-groves')
    const m = new Matrix4()
    for (let i = 0; i < trees.count; i++) {
      trees.getMatrixAt(i, m)
      const e = m.elements
      assert.ok(Math.abs(e[4]) < .001 && Math.abs(e[6]) < .001, 'дерево не повторяет наклон предыдущего склона')
      assert.ok(!horizon.horizonOccupied(plan, e[12], e[14], .8))
    }
  } finally { built.dispose() }
})

test('за туманом не продолжаются спрятанные дороги и реки и не меняется цвет откоса', () => {
  const map = hamlet('opaque')
  for (let y = 0; y < map.height; y++) setCell(map, 0, y, { revealed: false })
  for (let x = 0; x < map.width; x++) setCell(map, x, 0, { revealed: false })
  const plan = horizon.planHorizon(map, 'meadow')
  assert.equal(plan.routes.length, 0)
  const before = surroundings.createSurroundings(map, 'minimal')
  for (let y = 0; y < map.height; y++) setCell(map, 0, y, { zone: 'river', surface: 'water', passable: false, elevation: -25 })
  for (let x = 0; x < map.width; x++) setCell(map, x, 0, { zone: 'street', material: 'stone', passable: true, elevation: 25 })
  const after = surroundings.createSurroundings(map, 'minimal')
  try {
    assert.deepEqual(horizon.planHorizon(map, 'meadow'), plan)
    const rim = scene => scene.group.getObjectByName('surroundings-skirt').geometry.attributes
    for (const attribute of ['position', 'color']) assert.deepEqual(rim(before)[attribute].array, rim(after)[attribute].array)
  } finally { before.dispose(); after.dispose() }
})

test('пещера получает скальные гряды и поддерживает смену фона без деревьев', () => {
  const scene = scene3d.createBoard3DScene(mapWith({ theme: 'cave', material: 'stone' }))
  try {
    assert.ok(scene.group.getObjectByName('surroundings-distant-outcrops'))
    assert.ok(!scene.group.getObjectByName('surroundings-distant-groves'))
    scene.setBackdropStyle('classic')
    assert.ok(!scene.group.getObjectByName('surroundings-hills'))
    scene.setBackdropStyle('atlas')
    assert.ok(scene.group.getObjectByName('surroundings-atlas'))
  } finally { scene.dispose() }
})

test('лес вокруг карты: земля и деревья только за её краем', () => {
  const map = mapWith()
  const built = surroundings.createSurroundings(map, 'reduced')
  assert.ok(built)
  const names = built.group.children.map((child) => child.name)
  assert.ok(names.includes('surroundings-ground'))
  const trees = built.group.children.filter((child) => /trees|conifers/u.test(child.name))
  assert.ok(trees.reduce((sum, mesh) => sum + mesh.count, 0) > 50, 'лес вокруг лесной карты')
  const matrix = new (trees[0].matrix.constructor)()
  for (const mesh of trees) {
    for (let index = 0; index < mesh.count; index += 1) {
      mesh.getMatrixAt(index, matrix)
      const x = matrix.elements[12]
      const z = matrix.elements[14]
      assert.ok(x < -.9 || z < -.9 || x > map.width + .9 || z > map.height + .9, `дерево (${x.toFixed(1)}, ${z.toFixed(1)}) стоит на карте`)
    }
  }
  built.dispose()
})

test('откос под краем карты: от бровки до низины, лицом к небу, без щели на углу', () => {
  const built = surroundings.createSurroundings(mapWith(), 'reduced')
  const skirt = built.group.getObjectByName('surroundings-skirt')
  assert.ok(skirt, 'у карты над низиной есть откос — иначе под её край виден фон')
  const position = skirt.geometry.attributes.position
  const index = skirt.geometry.index.array
  let top = 0
  let bottom = 0
  for (let item = 0; item < position.count; item += 1) {
    top = Math.max(top, position.getY(item))
    bottom = Math.min(bottom, position.getY(item))
    const x = position.getX(item)
    const z = position.getZ(item)
    assert.ok(x <= 0 + 1e-6 || z <= 0 + 1e-6 || x >= 12 - 1e-6 || z >= 10 - 1e-6, 'откос не заходит на клетки карты')
  }
  assert.ok(top <= 0 && top > -.05, 'бровка вровень с полом карты')
  assert.ok(bottom < -1, 'подошва уходит под землю низины')
  for (let item = 0; item < index.length; item += 3) {
    const [a, b, c] = [index[item], index[item + 1], index[item + 2]]
    const ux = position.getX(b) - position.getX(a), uz = position.getZ(b) - position.getZ(a)
    const vx = position.getX(c) - position.getX(a), vz = position.getZ(c) - position.getZ(a)
    assert.ok(uz * vx - ux * vz >= -1e-9, 'лицевая сторона треугольника смотрит в небо')
  }
  // Угол карты: веер смыкает откосы двух сторон, подошва обходит угол наружу.
  let corner = false
  for (let item = 0; item < position.count; item += 1) {
    if (position.getX(item) < -.3 && position.getZ(item) < -.3) corner = true
  }
  assert.ok(corner, 'на выпуклом углу откос идёт по диагонали наружу')
  built.dispose()
})

test('авторская подсказка: море к северу — без деревьев, с камнями прибоя у края', () => {
  const map = mapWith({ theme: 'building', extra: { surroundings: { biome: 'meadow', sides: { n: 'sea' } } } })
  assert.equal(surroundings.surroundingsBiome(map), 'meadow')
  const built = surroundings.createSurroundings(map, 'reduced')
  const matrix = new (built.group.children[0].matrix.constructor)()
  for (const mesh of built.group.children.filter((child) => /trees|conifers|bushes/u.test(child.name))) {
    for (let index = 0; index < mesh.count; index += 1) {
      mesh.getMatrixAt(index, matrix)
      const z = matrix.elements[14]
      const x = matrix.elements[12]
      const north = z < 0 && -z > -x && -z > x - map.width
      assert.equal(north, false, 'в море деревья не растут')
    }
  }
  built.dispose()
})

test('море качается волнами: гладь только на стороне моря, у утёса пена, время двигает волны', () => {
  const meadow = surroundings.createSurroundings(mapWith({ theme: 'building', extra: { surroundings: { biome: 'meadow' } } }), 'reduced')
  assert.equal(meadow.group.getObjectByName('surroundings-sea'), undefined, 'у луга моря нет')
  assert.equal(meadow.animated, false)
  meadow.dispose()

  const map = mapWith({ theme: 'building', extra: { surroundings: { biome: 'meadow', sides: { n: 'sea' } } } })
  const built = surroundings.createSurroundings(map, 'reduced')
  const sea = built.group.getObjectByName('surroundings-sea')
  assert.ok(sea, 'гладь моря на северной стороне')
  assert.equal(built.animated, true)
  const position = sea.geometry.getAttribute('position')
  const coast = sea.geometry.getAttribute('coast')
  let nearCliff = false
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index), z = position.getZ(index)
    // Вода только снаружи карты и только с севера (с углами полосы).
    assert.ok(z <= 0 || x <= 0 || x >= map.width, `вода (${x}, ${z}) заходит на карту или на сушу юга`)
    if (z === 0 && x > 2 && x < map.width - 2 && coast.getX(index) === 0) nearCliff = true
  }
  assert.ok(nearCliff, 'у подножия утёса вода касается берега — там пена')
  const time = sea.material.userData.time
  built.animate(12.5)
  assert.equal(time.value, 12.5)
  built.dispose()
})

test('поле окрестностей: проверка, сериализация и поворот вместе с картой', () => {
  assert.equal(normalizeMapSurroundings({ biome: 'lava', sides: { n: 'ocean' } }), null)
  assert.deepEqual(normalizeMapSurroundings({ biome: 'meadow', sides: { n: 'sea', x: 'sea', e: 'forest' } }), { biome: 'meadow', sides: { n: 'sea', e: 'forest' } })
  const map = createTacticalMap({ width: 6, height: 4, seed: 'surroundings-field', theme: 'building' })
  map.surroundings = { biome: 'meadow', sides: { n: 'sea' } }
  const round = deserializeTacticalMap(serializeTacticalMap(map))
  assert.deepEqual(round.surroundings, { biome: 'meadow', sides: { n: 'sea' } })
  const turned = orientTacticalMap(round, 'east')
  assert.deepEqual(turned.surroundings, { biome: 'meadow', sides: { n: 'sea' } }, 'зеркало по востоку оставляет север')
  const north = orientTacticalMap(round, 'north')
  assert.notDeepEqual(north.surroundings?.sides, { n: 'sea' }, 'поворот уводит море к другой стороне')
})

test('земля за краем берёт рисунок пакета: газон у леса и луга, грунт у гор и камня, у помещения — ничего', () => {
  assert.equal(surroundings.surroundingsGroundFloor(mapWith()), 'grass')
  assert.equal(surroundings.surroundingsGroundFloor(mapWith({ theme: 'building', extra: { surroundings: { biome: 'meadow' } } })), 'grass')
  assert.equal(surroundings.surroundingsGroundFloor(mapWith({ theme: 'cave', material: 'stone' })), 'earth')
  assert.equal(surroundings.surroundingsGroundFloor(mapWith({ theme: 'road', material: 'stone' })), 'earth')
  assert.equal(surroundings.surroundingsGroundFloor(mapWith({ kind: 'interior', material: 'wood', theme: 'building' })), null)
})

test('ландшафт и атлас окружают поле; горизонт со стороны моря остаётся водой', () => {
  const map = mapWith({ extra: { surroundings: { biome: 'forest', sides: { n: 'sea' } } } })
  const landscape = surroundings.createSurroundings(map, 'reduced', {}, 'landscape')
  const atlas = surroundings.createSurroundings(map, 'reduced', {}, 'atlas')
  try {
    const hills = landscape.group.getObjectByName('surroundings-hills')
    const paper = atlas.group.getObjectByName('surroundings-atlas')
    assert.ok(hills && paper)
    for (const obj of [hills, paper]) {
      const pos = obj.geometry.getAttribute('position')
      for (let i=0; i<pos.count; i++) {
        const x=pos.getX(i), z=pos.getZ(i)
        assert.ok(Number.isFinite(pos.getY(i)) && (x < 0 || x > map.width || z < 0 || z > map.height))
      }
      obj.geometry.computeBoundingBox()
    }
    assert.ok(hills.geometry.boundingBox.max.y - hills.geometry.boundingBox.min.y > 1)
    assert.equal(paper.geometry.boundingBox.min.y, paper.geometry.boundingBox.max.y)
    assert.ok(!atlas.group.getObjectByName('surroundings-distant-groves'))
    const trees = hills.getObjectByName('surroundings-distant-groves')
    const matrix = new Matrix4()
    assert.ok(trees.count > 0)
    for (let i=0; i<trees.count; i++) {
      trees.getMatrixAt(i,matrix)
      const x = matrix.elements[12]
      const z = matrix.elements[14]
      assert.ok(!(z < 0 && x > 0 && x < map.width), 'дальняя роща стоит на суше')
    }
  } finally { landscape.dispose(); atlas.dispose() }
})

test('смена вида окрестностей сохраняет игровую геометрию и освобождает предыдущий фон', () => {
  const scene = scene3d.createBoard3DScene(mapWith())
  try {
    const targets = scene.getPropPickTargets()
    const hills = scene.group.getObjectByName('surroundings-hills')
    assert.ok(hills)
    let released = 0
    hills.geometry.addEventListener('dispose', () => released++)
    scene.setBackdropStyle('landscape')
    assert.equal(scene.group.getObjectByName('surroundings-hills'), hills)
    scene.setBackdropStyle('atlas')
    assert.equal(released, 1)
    assert.ok(scene.group.getObjectByName('surroundings-atlas'))
    assert.equal(scene.getPropPickTargets(), targets)
    scene.setBackdropStyle('classic')
    assert.ok(!scene.group.getObjectByName('surroundings-atlas'))
    assert.ok(scene.group.getObjectByName('surroundings-ground'))
  } finally { scene.dispose() }
})

test('скрытый материал не задаёт тип и облик дальнего пейзажа', () => {
  const raw = createTacticalMap({ width:12,height:10,seed:'same-seed',theme:'road' })
  addZone(raw,{id:'yard',kind:'exterior',label:'Двор',material:'grass'})
  for (let y=0;y<10;y++) for(let x=0;x<12;x++) setCell(raw,x,y,{zone:'yard',material:'grass',passable:true,revealed:x===0})
  const build = () => surroundings.createSurroundings(mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(raw)))), 'minimal')
  const before = build()
  for (let y=0;y<10;y++) for(let x=1;x<12;x++) setCell(raw,x,y,{material:'stone'})
  const after = build()
  try {
    assert.equal(before.group.userData.biome, 'meadow')
    assert.equal(after.group.userData.biome, 'meadow')
    const vertices = s => s.group.getObjectByName('surroundings-hills').geometry.attributes.position.array
    assert.deepEqual(vertices(before), vertices(after))
  } finally { before.dispose(); after.dispose() }
})
