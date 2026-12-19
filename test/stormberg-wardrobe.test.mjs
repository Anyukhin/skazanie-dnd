import assert from 'node:assert/strict'
import test from 'node:test'
import { Group } from 'three'
import catalog from '../data/open-world-residents.json' with { type: 'json' }
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [wardrobe, { residentActor }, { streetOutfit }] } = await compileClientModules([
  'src/resident-wardrobe.ts', 'tools/open-world/resident-actor.ts', 'tools/open-world/street-residents.ts',
], { args: ['--resolveJsonModule', '--noUncheckedSideEffectImports', 'false'] })

const city = catalog.residents.filter(p => p.location_id === 'astohan-stormberg')
const actor = p => residentActor(p.id, p.name, streetOutfit({ ...p, info: p }))

test('Штормберг сохраняет личности и делит модели между жителями одной профессии', () => {
  const keys = new Map()
  for (const p of city) {
    const input = actor(p)
    assert.equal(input.id, p.id)
    assert.equal(input.label, p.name)
    assert.deepEqual(actor(p), input)
    if (!keys.has(input.archetype)) keys.set(input.archetype, input)
  }
  assert.ok(keys.size < city.length / 4)
  assert.equal(wardrobe.residentModelKey(actor(city.find(p => p.name === 'Водоноска Фрида'))), 'hero-female')
  assert.equal(wardrobe.residentModelKey(actor(city.find(p => p.name === 'Кузнец Бо'))), 'hero-male')
  assert.equal(residentActor('village', 'Лоцман Карл', 'рыбак').archetype, 'рыбак')
  const faces = new Set()
  for (const input of keys.values()) {
    const root = new Group()
    assert.ok(wardrobe.residentModelKey(input), input.archetype)
    assert.ok(wardrobe.dressResident(root, input, true), input.archetype)
    if (['рыбак', 'старший моряк', 'матрос порта'].includes(input.archetype)) {
      root.traverseVisible(mesh => { if (mesh.name.endsWith('-features')) faces.add(mesh.name) })
    }
  }
  assert.equal(faces.size, 3)
})

test('У прохожих устойчивые фазы шага, носильщики идут размереннее гонцов', () => {
  const phases = new Set()
  for (const p of city) {
    const gait = wardrobe.residentGait(p.id, p.role)
    assert.deepEqual(wardrobe.residentGait(p.id, p.role), gait)
    assert.ok(gait.phase >= 0 && gait.phase < 1)
    assert.ok(gait.pace >= .90 && gait.pace <= 1.11)
    phases.add(gait.phase)
  }
  assert.ok(phases.size > .95 * city.length)
  const { id } = city[0]
  assert.ok(wardrobe.residentGait(id, 'носильщик').pace < wardrobe.residentGait(id, 'гонец').pace)
  assert.deepEqual(wardrobe.residentGait('village', 'гонец'), { pace: 1, phase: 0 })
})
