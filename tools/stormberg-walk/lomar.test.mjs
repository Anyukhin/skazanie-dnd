import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { compileClientModules } from '../../test/kit/client-ts.mjs'

const { modules: [{ createLomarTower }, { makeSpace }] } = await compileClientModules([
  'tools/stormberg-walk/lomar.ts', 'tools/stormberg-walk/space.ts',
])

test('башня Ломара — с лестницы можно попасть на оба яруса и вернуться', () => {
  const ground = makeSpace()
  const tower = createLomarTower(new THREE.Scene(), ground)
  const p = new THREE.Vector3(30.3, 0, 34)
  assert.equal(tower.travel(p), undefined)
  const go = to => {
    const stair = tower.stairs().find(s => s.to === to)
    p.set(stair.x - 1.22, tower.height() ?? 0, stair.z)
    assert.ok(tower.space().canStand(p.x, p.z, p.y))
    assert.ok(tower.travel(p))
    assert.equal(tower.level(), to)
    assert.ok(tower.space().canStand(p.x, p.z, p.y))
    assert.equal(p.y, tower.height() ?? 0)
  }
  go(1)
  const gallery = tower.height()
  go(2)
  assert.ok(tower.height() > gallery + 2)
  assert.equal(tower.restore(3), false)
  assert.equal(tower.level(), 2)
  go(1)
  go(0)
  assert.equal(tower.space(), ground)
  assert.equal(tower.restore(2), true)
  assert.equal(tower.restore(), true)
  assert.equal(tower.level(), 0)
})

test('на верхних ярусах нельзя пройти через парапет или восстановить заметку в пустоте', () => {
  const tower = createLomarTower(new THREE.Scene(), makeSpace())
  for (const level of [1, 2]) {
    tower.restore(level)
    assert.equal(tower.free(31, 45), false)
    for (let i = 0; i < 80; i++) {
      const angle = i * Math.PI / 40
      const x = Math.cos(angle), z = Math.sin(angle)
      const p = new THREE.Vector3(30.5 + 2.2 * x, tower.height(), 24.5 + 2.2 * z)
      for (let step = 0; step < 60; step++) tower.space().move(p, x * .2, z * .2)
      assert.ok(tower.free(p.x, p.z), 'герой остался на ярусе ' + level + ', угол ' + angle)
    }
  }
})
