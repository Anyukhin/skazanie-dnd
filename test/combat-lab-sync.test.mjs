import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ labControls, labFrameUpdate }] } = await compileClientModules(['src/combat-lab-sync.ts'])

test('общий стенд разделяет управление героем и разрешение автохода', () => {
  assert.deepEqual(labControls(true, {}), { manual: false, auto: false })
  assert.deepEqual(labControls(true, { canAuto: true }), { manual: false, auto: true })
  assert.deepEqual(labControls(true, { canAct: true, canAuto: false }), { manual: true, auto: false })
  assert.deepEqual(labControls(false, {}), { manual: true, auto: true })
  assert.deepEqual(labControls(false, null), { manual: false, auto: false })
})

test('опрос общей арены игнорирует запоздалый кадр и восстанавливает запись при смене боя или разрыве', () => {
  const current = { id: 'a', version: 5, frame: { index: 8 } }
  const next = { id: 'a', version: 6, frames: [{ index: 8 }, { index: 9 }] }
  assert.equal(labFrameUpdate(current, next), 'append')
  assert.equal(labFrameUpdate(current, { ...next, version: 4 }), 'ignore')
  assert.equal(labFrameUpdate(current, { ...next, frames: [{ index: 10 }] }), 'reload')
  assert.equal(labFrameUpdate(current, { ...next, id: 'b', version: 1, frames: [] }), 'reload')
})
