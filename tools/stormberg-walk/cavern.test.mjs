import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { compileClientModules } from '../../test/kit/client-ts.mjs'
import catalog from '../../data/authored-location-maps-v1.json' with { type: 'json' }

const build = await compileClientModules(['tools/stormberg-walk/navigation.ts', 'tools/stormberg-walk/space.ts',
  'src/board3d-props.ts', 'src/board3d-fire.ts'])
const [{ landscape }, { makeSpace }, { createEnvironmentModels }, { flameAnchor }] = build.modules
const { decodeTacticalMap } = await build.load('src/tactical-map-client.ts')
const { DEFAULT_BOARD_PALETTE } = await build.load('src/board-render.ts')
function cave(name) {
  const map = decodeTacticalMap(catalog.maps.find(m => m.locationId === 'astohan-' + name))
  map.layers.revealed.set(map.layers.present)
  return map
}

test('подземные проходы замкнуты сверху, камера остаётся под сводом, выходы открыты', t => {
  t.mock.method(THREE.TextureLoader.prototype, 'load', () => new THREE.Texture())
  for (const [id, outside, halls] of [
    ['vulkanis-brazier', [60, 55], [[60, 50], [54, 41], [67, 42], [36, 20], [37, 9], [34, 30]]],
    ['smugglers-cave', [60, 28], [[52, 28], [50, 32], [26, 10], [39, 39], [8, 24]]],
  ]) {
    const map = cave(id), scene = new THREE.Scene(), space = makeSpace()
    const board = { group: new THREE.Group(), getPropPickTargets: () => [] }
    const floor = landscape(map, board, space, scene)
    const shell = scene.getObjectByName('cavern-shell')
    const up = new THREE.Vector3(0, 1, 0)
    const view = ([x, z]) => new THREE.Vector3(x + .5, floor(x + .5, z + .5) + .93, z + .5)
    assert.equal(new THREE.Raycaster(view(outside), up).intersectObject(shell).length, 0, id)
    for (const point of halls) {
      const eye = view(point)
      const roof = new THREE.Raycaster(eye, up).intersectObject(shell)[0]
      assert.ok(roof?.distance > 1, id + ' ' + point)
      assert.ok(space.clearance(eye, up, 10) < roof.distance, id + ' ' + point)
    }
    const path = id === 'vulkanis-brazier' ? [[60.5, 52.3], [60.5, 50.5], [63, 45.5]] : [[57.77, 28.5], [54.23, 28.5]]
    for (const [x, z] of path) assert.ok(space.canStand(x, z, floor(x, z)), id + ' ' + x + ',' + z)
    if (id === 'vulkanis-brazier') {
      assert.equal(space.canStand(54.5, 40.5, 0), false, 'стойка фонаря')
      for (let i = 0; i < 8; i++) assert.equal(floor(35.5, 20.75 - (i + .5) * .75 / 8), (i + 1) / 8)
    }
  }
})

test('светильники шахты стоят на полу, свет в фонаре, вкрапления руды соприкасаются с породой', () => {
  const library = createEnvironmentModels(DEFAULT_BOARD_PALETTE)
  const map = cave('vulkanis-brazier')
  const prop = asset => library.create(map.props.find(p => p.assetId === asset))
  const bounds = node => new THREE.Box3().setFromObject(node, true)
  try {
    const lamp = prop('lantern_wall')
    assert.ok(Math.abs(bounds(lamp).min.y) < .001)
    assert.ok(bounds(lamp.getObjectByName('lamp-glass')).containsPoint(flameAnchor(lamp)))
    const ore = prop('ore_vein')
    assert.ok(bounds(ore).min.y <= 0)
    const bed = bounds(ore.getObjectByName('ore-bed'))
    const chunks = ore.getObjectsByProperty('name', 'ore-chunk')
    assert.ok(chunks.length > 1)
    for (const chunk of chunks) assert.ok(bed.intersectsBox(bounds(chunk)))
    const web = prop('cobweb')
    web.updateMatrixWorld(true)
    const rocks = web.getObjectsByProperty('name', 'web-anchor').map(bounds)
    const strands = web.getObjectsByProperty('name', 'cobweb-thread')
    assert.ok(rocks.length >= 3)
    for (const anchor of rocks) {
      assert.ok(anchor.min.y <= 0)
      assert.ok(strands.some(thread => anchor.containsPoint(thread.localToWorld(new THREE.Vector3(0, 0, .5)))),
        'конец нити закреплён в камне')
    }
  } finally { library.dispose() }
})
