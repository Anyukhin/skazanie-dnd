import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [landscape, props, { decodeTacticalMap, cellAt }, { DEFAULT_BOARD_PALETTE, propVisualLayout }] } =
  await compileClientModules(['src/board3d-landscape.ts', 'src/board3d-props.ts', 'src/tactical-map-client.ts', 'src/board-render.ts'])
const maps = JSON.parse(readFileSync(new URL('../data/authored-location-maps-v1.json', import.meta.url))).maps
function open(id) {
  const map = decodeTacticalMap(maps.find(raw => raw.locationId === 'astohan-' + id))
  map.layers.revealed.set(map.layers.present)
  return map
}

test('Вариации деревьев воспроизводимы, стволы стоят на своих местах, Великое Древо не меняется', () => {
  const map = open('eldrin-heart')
  const library = props.createEnvironmentModels(DEFAULT_BOARD_PALETTE)
  try {
    const birches = map.props.filter(p => p.assetId === 'tree_birch').slice(0, 12)
    const scales = new Set()
    for (const tree of birches) {
      const first = library.create(tree), second = library.create(tree)
      assert.deepEqual(first.scale, second.scale)
      assert.equal(first.rotation.y, second.rotation.y)
      assert.equal(first.position.x, propVisualLayout(tree).x)
      assert.equal(first.position.z, propVisualLayout(tree).y)
      scales.add(first.scale.y.toFixed(2))
    }
    assert.ok(scales.size > 5)
    const original = map.props.find(p => p.id.endsWith(':great-tree-eldrin'))
    const oak = library.create(original)
    assert.equal(oak.scale.y, original.scale)
    assert.equal(oak.userData.modelKind, 'story-eldrin')
  } finally { library.dispose() }
})

test('У мелкой травы и цветов общий край, в тумане и на тракте корней нет', () => {
  const map = open('redstone')
  for (let i = 0; i < map.layers.revealed.length / 2; i++) map.layers.revealed[i] = 0
  const blend = { touched: () => false, grassAt: x => (x % 1) < .41 ? .2 : .8 }
  const grass = landscape.createGrassTufts(map, map.props, 'reduced', 'tufts', blend)
  try {
    assert.ok(grass.group.getObjectByName('landscape-flowers')?.count > 5)
    const m = new THREE.Matrix4()
    for (const part of grass.group.children) {
      for (let i = 0; i < part.count; i++) {
        part.getMatrixAt(i, m)
        const x = m.elements[12], z = m.elements[14]
        const cell = cellAt(map, Math.floor(x), Math.floor(z))
        assert.ok(cell?.revealed && cell.material === 'grass' && blend.grassAt(x) >= .5)
      }
    }
  } finally { grass.dispose() }
})
