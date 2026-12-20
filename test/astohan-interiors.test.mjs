import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'
import { publicTacticalMapFor } from '../server/viewer-projection.mjs'

const { modules: [{ createEnvironmentModels }, { decodeTacticalMap }, { DEFAULT_BOARD_PALETTE, visiblePropsOnBoard }] } =
  await compileClientModules(['src/board3d-props.ts', 'src/tactical-map-client.ts', 'src/board-render.ts'])
const maps = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url))).maps
const box = model => new THREE.Box3().setFromObject(model, true)

function inspect(id, verify, hidden = []) {
  const location = 'astohan-' + id
  const raw = structuredClone(maps.find(m => m.locationId === location))
  raw.layers.revealed = raw.layers.present
  const map = decodeTacticalMap(publicTacticalMapFor(raw, 'astohan-dragon-hunt'))
  for (const [x, y] of hidden) {
    const index = y * map.width + x
    map.layers.revealed[index >> 3] &= ~(1 << (index % 8))
  }
  const visible = visiblePropsOnBoard(map)
  const props = structuredClone(map.props)
  const library = createEnvironmentModels(DEFAULT_BOARD_PALETTE)
  try {
    const models = new Map(visible.map(p => [p.id, library.create(p)]))
    library.furnish(map, visible, models)
    assert.deepEqual(map.props, props)
    verify(name => models.get(location + ':' + name), map)
  } finally { library.dispose() }
}

test('В кухне плотника сидят с двух сторон длинного стола, между дверями свободно', () => {
  inspect('redstone', get => {
    const table = box(get('table_long-194'))
    const left = get('chair-196'), right = get('chair-197')
    for (const seat of [left, right]) {
      const bounds = box(seat)
      assert.ok(bounds.max.y < .74 && bounds.min.y >= -.005)
      assert.ok(!bounds.intersectsBox(table))
      assert.ok(seat.position.z > table.min.z && seat.position.z < table.max.z)
      assert.ok(bounds.max.z < 55.06)
      const facing = seat.getWorldDirection(new THREE.Vector3())
      assert.ok(facing.x * (44.5 - seat.position.x) > .6)
    }
    assert.ok(left.position.x < 44.5 && right.position.x > 44.5)
  })
  inspect('redstone', get => {
    assert.ok(get('chair-197').position.z > 56, 'Не переносим стул в туман')
  }, [[45, 53]])
})

test('У очага в Митглайде кресло обращено к огню, камин развёрнут в комнату', () => {
  inspect('mittlayd', get => {
    const fire = get('fireplace-47'), chair = get('armchair-50')
    assert.ok(fire.getWorldDirection(new THREE.Vector3()).x > .99)
    assert.ok(chair.getWorldDirection(new THREE.Vector3()).x < -.99)
    assert.ok(box(fire).min.x >= 55.08 && box(fire).min.x < 55.14)
    assert.ok(box(get('rug_round-49')).getSize(new THREE.Vector3()).x > 1.45)
    assert.ok(box(get('rain_barrel-801')).min.y >= -.001)
    assert.ok(box(get('flower_bed-804')).max.y < .5)
  })
})

test('Ломар хранит утварь на столе, кристаллы на подставках, у весов нет кузнечного инструмента', () => {
  inspect('lomar-tower', get => {
    const table = get('lab-work-table')
    for (const name of ['single_book-23', 'desk_candlestick-24', 'alchemy_bottles-9', 'ward-calculations']) {
      const bounds = box(get(name))
      assert.ok(Math.abs(bounds.min.y - table.userData.surfaceHeight) < .04, name)
      assert.ok(bounds.min.x > box(table).min.x && bounds.max.x < box(table).max.x, name)
    }
    assert.ok(get('workbench-37').getObjectByName('laboratory/assay-station'))
    for (const name of ['fire-ward-crystal', 'crystal_cluster-39']) {
      const crystal = get(name)
      const sample = box(crystal.children[0]), base = box(crystal.children[1])
      assert.ok(sample.min.y > .47 && sample.min.y < base.max.y)
    }
    assert.ok(box(get('candelabra-3')).max.y < .75)
  })
  inspect('lomar-tower', get => {
    assert.ok(box(get('alchemy_bottles-9')).min.y < .12, 'Без раскрытого стола бутылки не висят в воздухе')
  }, [[31, 20]])
})
