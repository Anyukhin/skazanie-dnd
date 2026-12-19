import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ arenaScenery }, { tacticalMapFromCells, passableAt, edgeBetween }] } = await compileClientModules([
  'src/combat-lab-scenery.ts', 'src/tactical-map-client.ts',
])

test('модель заменяет только собственные стены на 3D-копии, коллизии оригинала и другие стены сохраняются', () => {
  const map = tacticalMapFromCells(['floor', 'wall', 'floor', 'wall', 'floor'].map((type, x) => ({ type, x, y: 0, revealed: true })))
  map.props = [{ assetId: 'pillar', x: 1.5, y: .5, blocksMove: true }]
  assert.equal(arenaScenery(map), map)
  map.generator.id = 'combat-lab-library'
  const view = arenaScenery(map)
  assert.equal(passableAt(view, 1, 0), true)
  assert.equal(passableAt(map, 1, 0), false)
  assert.equal(passableAt(view, 3, 0), false)
  assert.equal(edgeBetween(view, 0, 0, 1, 0), null)
  assert.equal(edgeBetween(view, 1, 0, 2, 0), null)
  assert.equal(edgeBetween(map, 0, 0, 1, 0).blocksSight, true)
  assert.equal(edgeBetween(view, 2, 0, 3, 0).blocksSight, true)
})
