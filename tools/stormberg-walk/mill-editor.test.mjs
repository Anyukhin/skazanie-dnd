import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { compileClientModules } from '../../test/kit/client-ts.mjs'

const { modules: [{ createSettings, itemFields }] } = await compileClientModules([
  'tools/stormberg-walk/mill-editor-state.ts',
])

test('редактор — один жест меняет реальные габариты, отмена возвращает исходный масштаб и угол', () => {
  const object = new THREE.Object3D()
  object.rotation.y = Math.PI
  object.scale.set(2, 1, .9)
  const state = createSettings(itemFields({ id: 'desk', object }), () => true)
  const before = state.values
  assert.ok(state.apply({ ...before, 'desk.scaleX': 110 }))
  assert.ok(state.apply({ ...state.values, 'desk.scaleX': 125, 'desk.yaw': -90 }))
  state.commit(before)
  assert.equal(object.rotation.y, Math.PI / 2)
  assert.deepEqual(object.scale.toArray(), [2.5, 1, .9])
  assert.ok(state.undo())
  assert.equal(state.canUndo, false)
  assert.deepEqual(object.scale.toArray(), [2, 1, .9])
  assert.equal(object.rotation.y, Math.PI)
})

test('редактор — отмена правки мебели не меняет последующий ракурс прогулки', () => {
  const object = new THREE.Object3D()
  let zoom = 1.18
  const state = createSettings([...itemFields({ id: 'chair', object }),
    { key: 'zoom', initial: zoom, min: 1, max: 4, set: value => { zoom = value } }], () => true)
  const before = state.values
  assert.ok(state.apply({ ...before, 'chair.x': 2 }))
  state.commit(before)
  assert.ok(state.apply({ ...state.values, zoom: 2.5 }))
  assert.ok(state.undo())
  assert.equal(zoom, 2.5)
  assert.equal(object.position.x, 0)
})

test('редактор — занятую точку и связанные изменения света откатываем вместе с коллизией', () => {
  const seat = new THREE.Object3D(), lamp = new THREE.PointLight(0xffbb33, 2)
  const fields = [...itemFields({ id: 'seat', object: seat }), ...itemFields({ id: 'lamp', object: lamp })]
  const checked = []
  const state = createSettings(fields, () => { checked.push(seat.position.z); return seat.position.z !== 1 })
  assert.equal(state.apply({ ...state.values, 'seat.z': 1, 'lamp.intensity': 4 }), false)
  assert.deepEqual(checked, [1, 0])
  assert.equal(lamp.intensity, 2)
  assert.equal(seat.position.z, 0)
  assert.deepEqual(state.values, state.defaults)
})

test('редактор — сохранение привязано к месту, неполное или недопустимое состояние не применяется', () => {
  const object = new THREE.Object3D()
  const state = createSettings(itemFields({ id: 'fema', object }), () => true)
  const load = (values, id = 'mill') => state.load(JSON.stringify({ version: 1, id, note: 'Ракурс у окна', values }), 'mill')
  const valid = { ...state.defaults, 'fema.x': 2 }
  assert.equal(load(valid, 'palace'), undefined)
  assert.equal(load({ 'fema.x': 2 }), undefined)
  assert.equal(load({ ...valid, 'fema.scaleY': -2 }), undefined)
  assert.equal(object.position.x, 0)
  assert.deepEqual(load(valid), { note: 'Ракурс у окна' })
  assert.equal(object.position.x, 2)
  assert.ok(state.apply(state.defaults))
  assert.equal(object.position.x, 0)
})
