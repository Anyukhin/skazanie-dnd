import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'

import { compileClientModules } from './kit/client-ts.mjs'
import { addZone, createTacticalMap, serializeTacticalMap, setCell, setDoor } from '../server/tactical-map.mjs'

const { modules: [walls, mapClient, scenes, styles] } = await compileClientModules(['src/board3d-walls.ts', 'src/tactical-map-client.ts', 'src/board3d-scene.ts', 'src/board3d-style.ts'])

function portalMap({ doorId = 'astohan-forgotten-cliffs:door-5', libraryRevealed = true, state = 'closed' } = {}) {
  const source = createTacticalMap({ width: 3, height: 2, locationId: 'astohan-forgotten-cliffs', theme: 'building', seed: 'library-portal-context' })
  addZone(source, { id: 'library', kind: 'interior', material: 'wood', lightLevel: 'dim' })
  addZone(source, { id: 'courtyard', kind: 'exterior', material: 'stone', lightLevel: 'dim' })
  for (let y = 0; y < 2; y += 1) for (let x = 0; x < 3; x += 1) {
    const library = x === 1 && y === 0
    setCell(source, x, y, { passable: true, material: library ? 'wood' : 'stone', zone: library ? 'library' : 'courtyard', revealed: library ? libraryRevealed : true })
  }
  setDoor(source, { id: doorId, x: 1, y: 0, dir: 's', state })
  return mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(source))))
}

test('портал определяется статическим door id и соседними зонами, а чужая дверь не получает его', () => {
  const edge = (map) => map.edges['1,0,s']
  assert.equal(walls.libraryPortalContext(portalMap(), edge(portalMap())), true)
  const foreign = portalMap({ doorId: 'astohan-forgotten-cliffs:door-6' })
  assert.equal(walls.libraryPortalContext(foreign, edge(foreign)), false)
  const hidden = portalMap({ libraryRevealed: false })
  assert.equal(walls.libraryPortalContext(hidden, edge(hidden)), true, 'видимая сторона двери достаточно открыта')
  const open = portalMap({ state: 'open', libraryRevealed: false })
  assert.equal(walls.libraryPortalContext(open, edge(open)), true, 'состояние открытой створки не меняет фасад')
  const dark = portalMap({ libraryRevealed: false })
  dark.layers.revealed.fill(0)
  assert.equal(walls.libraryPortalContext(dark, edge(dark)), false, 'полностью скрытое ребро не создаёт фасад')
})

test('полотно библиотеки вращается вокруг косяка в обоих наборах графики', () => {
  const pack = styles.validateGraphicsStylePack(JSON.parse(readFileSync(new URL('../public/assets/styles/stylized/manifest.json', import.meta.url), 'utf8')))
  const id = 'astohan-forgotten-cliffs:door-5'
  const options = { liveDoors: new Set([id]), wallHeight: 1.38, thickness: 1 / 6, loadTexture: () => new THREE.Texture() }
  for (const create of [map => scenes.createBoard3DScene(map, options), map => walls.buildStyledEdges(map, pack, options)]) {
    const scene = create(portalMap({ state: 'open' }))
    try {
      const pivot = scene.group.getObjectByName(`door-swing:${id}`)
      const swing = pivot?.getObjectByName('door-swing-leaf')
      assert.ok(swing, 'створка доступна аниматору')
      const center = () => { scene.group.updateMatrixWorld(true); return new THREE.Box3().setFromObject(swing).getCenter(new THREE.Vector3()) }
      assert.ok(center().x < 1.1)
      swing.rotation.y = 0
      assert.ok(Math.abs(center().x - 1.5) < .02)
      swing.rotation.y = swing.userData.openYaw / 2
      assert.ok(center().x > 1.3 && center().z > 1.25)
    } finally { scene.dispose() }
  }
})

test('клинья портала имеют радиальный профиль и компактную раскладку', () => {
  const geometry = walls.createPortalWedgeGeometry()
  assert.equal(geometry.userData.portalWedge, true)
  assert.ok(geometry.index.count >= 72 && geometry.index.count <= 96)
  geometry.dispose()
  const blocks = walls.libraryPortalBlocks(.95)
  const metrics = walls.libraryPortalMetrics(.95)
  assert.equal(blocks.length, 9)
  assert.equal(blocks.filter((block) => block.keystone).length, 1)
  assert.ok(metrics.centerY + metrics.radius - blocks[4].size[1] / 2 >= 1.4, 'внутренний просвет выше головы героя')
  assert.ok(blocks.every((block) => block.position[1] <= metrics.centerY + metrics.radius))
})
