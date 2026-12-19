import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ createSpellAimArc }] } = await compileClientModules(['src/spell-aim-arc.ts'])
const from = { x: 1, y: 2, z: 3 }
const to = new THREE.Vector3(11, 0, -9)
const point = (mesh, t) => {
  const pos = mesh.geometry.getAttribute('position')
  return new THREE.Vector3().fromBufferAttribute(pos, t * (pos.count / 2 - 1))
}

test('Дуга соединяет руку с полом, следует за движением и не перехватывает выбор цели', () => {
  const arc = createSpellAimArc()
  const geometry = arc.geometry
  arc.update({ from, to })
  assert.deepEqual(point(arc, 0).toArray(), [1, 2, 3])
  assert.deepEqual(point(arc, 1), to)
  assert.ok(point(arc, .5).y > from.y)
  assert.deepEqual(new THREE.Raycaster().intersectObject(arc), [])
  arc.update({ from: to, to: from })
  assert.equal(arc.geometry, geometry)
  assert.deepEqual(point(arc, 0), to)
  assert.deepEqual(point(arc, 1).toArray(), [1, 2, 3])
  arc.update({ from, to: from })
  assert.equal(arc.visible, false)
  arc.dispose()
})

test('Нет вершин за стеной, а без точки преграды подсказка остаётся возле руки', () => {
  const arc = createSpellAimArc()
  arc.update({ from, to, blocked: true, blockedAt: .25 })
  assert.equal(point(arc, 1).x, 3.5)
  assert.equal(point(arc, 1).z, 0)
  const pos = arc.geometry.getAttribute('position')
  for (let i = 0; i < pos.count; i++) assert.ok(pos.getX(i) <= 3.5)
  arc.update({ from, to, blocked: true })
  assert.ok(point(arc, 1).x < 1.45)
  arc.update({ from, to, blockedAt: 0 })
  assert.equal(arc.visible, false)
  arc.update({ from, to })
  assert.equal(arc.visible, true)
  assert.deepEqual(point(arc, 1), to)
  arc.dispose()
})

test('Искра движется к цели только при свободном пути и разрешённой анимации', () => {
  const arc = createSpellAimArc()
  const phase = arc.material.uniforms.phase
  arc.update({ from, to, time: .2 })
  const start = phase.value
  arc.update({ from, to, time: .6 })
  assert.ok(phase.value > start)
  for (const options of [{ blocked: true }, { reducedMotion: true }]) {
    arc.update({ from, to, time: .1, ...options })
    const still = phase.value
    arc.update({ from, to, time: 1, ...options })
    assert.equal(phase.value, still)
  }
  arc.dispose()
})
