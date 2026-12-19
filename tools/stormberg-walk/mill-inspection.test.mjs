import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as THREE from 'three'
import { compileClientModules } from '../../test/kit/client-ts.mjs'

const { modules: [{ describeMill }, { inspection }, { decodeTacticalMap, cellAt }] } = await compileClientModules([
  'tools/stormberg-walk/mill-inspection.ts', 'tools/stormberg-walk/inspect.ts', 'src/tactical-map-client.ts',
])
const { maps } = JSON.parse(await readFile(new URL('../../data/authored-location-maps-v1.json', import.meta.url), 'utf8'))
const map = decodeTacticalMap(maps.find(m => m.locationId === 'astohan-mittlayd'))

test('осмотры в постоялом дворе заменяют размеры реальных предметов, оставляя наружные подписи', () => {
  const props = map.props.filter(p => {
    const zone = cellAt(map, Math.floor(p.x), Math.floor(p.y))?.zone
    if (!zone?.startsWith('inn-')) return p.id.endsWith(':rain_barrel-801')
    if (zone !== 'inn-hall' && zone !== 'inn-bar') return true
    if (p.assetId === 'barrel_stack' || p.assetId === 'barrel') return p.y <= 13
    if (p.assetId === 'keg') return p.x >= 67
    return !/^(table_round|table_small|table_long|chair|stool|bench|bar_counter|bar_shelf)$/.test(p.assetId)
  })
  const { entries } = inspection({ getPropPickTargets: () => props.map(p => {
    const object = new THREE.Group()
    object.userData.assetId = p.assetId
    const bounds = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(p.x, 0, p.y), new THREE.Vector3(1, 1, 1))
    return { propId: p.id, object, bounds }
  }) }, false)
  const additions = []
  describeMill(entries, additions, props)
  assert.deepEqual(entries.filter(e => e.text.startsWith('Размер модели')).map(e => e.propId), ['astohan-mittlayd:rain_barrel-801'])
  assert.ok(entries.some(e => e.text.includes('последний лист')))
  assert.ok(entries.some(e => e.text.includes('два серебряных')))
  assert.ok(!entries.some(e => e.propId.endsWith('fireplace-47')))
  assert.equal(additions.length, 1)
  assert.equal(additions[0].propId, 'astohan-mittlayd:inn-stairs')
})
