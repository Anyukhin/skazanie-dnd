import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ visibleGuides }, { createCampGuides }, { projectWorldCombat }] } =
  await compileClientModules(['src/combat-guides.ts', 'tools/open-world/camp-guides.ts', 'src/open-world-combat.ts'])

test('Туман и стены ограничивают угрозу, прицел оставляет только видимую тревогу', () => {
  const hidden = { x: 1.53, z: 0 }
  const input = {
    alarm: [hidden], alarmStatus: 'rung',
    threat: [{ x: 1, y: 0 }, { x: 2, y: 0 }],
  }
  const visible = ({ x }) => x !== 1
  assert.deepEqual(visibleGuides(input, visible), {
    threat: [{ x: 2, y: 0 }],
  })
  assert.equal(visibleGuides(input, visible, false, p => p.x !== 2), undefined)
  assert.equal(visibleGuides(input, visible, true), undefined)
  assert.deepEqual(visibleGuides(input, () => true, true), { alarm: [hidden], alarmStatus: 'rung' })
  assert.deepEqual(visibleGuides(input, () => true), input)
  assert.equal(visibleGuides(input, () => false), undefined)
})

test('Угроза без внутренних границ, контур на рельефе не перехватывает выбор, выход освобождает слой', () => {
  const calls = []
  const ctx = new Proxy({}, { get: (_, method) => (...args) => calls.push([method, ...args]) })
  const field = { ownerDocument: { createElement: () => ({ getContext: () => ctx }) }, dataset: {} }
  const scene = new T.Scene()
  const layer = createCampGuides(scene, field, (x, z) => x + z)
  const cells = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]
  const origin = { x: 12, z: 24 }
  layer.sync({ cells, center: origin, guides: { threat: cells } }, origin)
  assert.equal(calls.filter(([method]) => method === 'lineTo').length, 8)
  assert.equal(calls.filter(([method]) => method === 'quadraticCurveTo').length, 4)
  assert.equal(calls.some(([method]) => method === 'fill'), false)
  assert.equal(field.dataset.combatGuides, 'threat')
  const [mesh] = scene.children
  assert.equal(mesh.material.depthTest, true)
  const p = mesh.geometry.attributes.position
  assert.ok(Math.abs(p.getY(0) - p.getX(0) - p.getZ(0) - .074) < 1e-4)
  const ray = new T.Raycaster(new T.Vector3(12, 100, 24), new T.Vector3(0, -1, 0))
  assert.deepEqual(ray.intersectObject(mesh), [])
  layer.sync({ cells, center: origin, guides: { alarm: [{ x: 0, z: 0 }] } }, origin)
  assert.equal(scene.children[0], mesh)
  assert.equal(field.dataset.combatGuides, 'alarm')
  assert.equal(calls.filter(([method]) => method === 'arc').length, 1)
  let disposals = 0
  for (const resource of [mesh.material, mesh.geometry, mesh.material.map]) resource.addEventListener('dispose', () => disposals++)
  layer.sync(null, null)
  assert.equal(disposals, 3)
  assert.equal(scene.children.length, 0)
  assert.deepEqual(field.dataset, {})
})

test('Окно прогулки получает только открытые метки, без полей исходных событий и чужой тревоги', () => {
  const hero = { id: 'hero', character: 'Лада', x: 0, y: 0, hp: 12 }
  const center = { location_id: 'astohan-stormberg', x: 1126, z: 212 }
  const state = {
    scene: { location_id: center.location_id, cells: [0, 1, 2].map(x => ({ x, y: 0, type: 'floor', revealed: x !== 2 })) },
    mechanics: { combat: { active: true, world_origin: { version: 1, center, originCell: { x: 0, y: 0 } } }, positions: { hero: {} } },
  }
  const guides = {
    threat: [{ x: 0, y: 0, actorId: 'private' }, { x: 2, y: 0 }],
    alarm: [{ x: 3.04, z: .2 }], alarmStatus: 'rung',
  }
  const project = () => projectWorldCombat(state, hero, [hero], { reachable: [], guides })
  assert.deepEqual(project().guides, { threat: [{ x: 0, y: 0 }] })
  state.worldBystander = center
  assert.equal(project(), null)
})
