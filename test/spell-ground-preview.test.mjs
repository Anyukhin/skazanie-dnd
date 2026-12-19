import test from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ createSpellGroundPreview, spellAimColor }] } =
  await compileClientModules(['src/spell-ground-preview.ts'])

test('Граница диска движется непрерывно, повторный кадр не опрашивает рельеф', () => {
  const preview = createSpellGroundPreview()
  let reads = 0, visible = true
  const options = {
    center: { x: 40, z: -16 }, radius: 6.096,
    heightAt(x, z) { reads++; return x / 2 - z },
    visibleAt: (x, z) => visible && x + z > 24,
    lift: .04,
  }
  preview.update(options)
  const { position, coverage } = preview.mesh.geometry.attributes
  const uniforms = preview.mesh.material.uniforms
  assert.equal(uniforms.radius.value, options.radius)
  assert.equal(reads, position.count)
  options.center.x += .001
  preview.update(options)
  assert.equal(uniforms.center.value.x, options.center.x)
  assert.equal(reads, position.count)
  for (const [x, z] of [[41, -15], [40, -17], [42, -18], [39, -16]]) {
    reads = 0
    options.center = { x, z }
    preview.update(options)
    assert.ok(reads > 0 && reads < position.count / 3)
    for (let i = 0; i < position.count; i++) {
      const u = position.getX(i), v = position.getZ(i)
      assert.ok(Math.abs(position.getY(i) - (u / 2 - v + options.lift)) < .00001)
      assert.equal(coverage.getX(i), Number(options.visibleAt(u, v)))
    }
  }
  visible = false
  preview.invalidate()
  preview.update(options)
  assert.ok(coverage.array.every(value => !value))
  preview.dispose()
})

test('У линии собственные границы и отдельное место касания, при ошибке старый контур скрыт', () => {
  const preview = createSpellGroundPreview()
  const polygon = [{ x: 1, z: 2 }, { x: 22, z: 2 }, { x: 22, z: 3 }, { x: 1, z: 3 }]
  const center = { x: 3, z: 2.5 }
  preview.update({ center, radius: 0, polygon })
  const { mesh } = preview
  const { center: hit, corners, points } = mesh.material.uniforms
  assert.equal(mesh.visible, true)
  assert.deepEqual(hit.value.toArray(), [3, 2.5])
  assert.equal(corners.value, polygon.length)
  assert.deepEqual(points.value[1].toArray(), [22, 2])
  mesh.geometry.computeBoundingBox()
  assert.ok(mesh.geometry.boundingBox.min.x < 1 && mesh.geometry.boundingBox.max.x > 22)
  preview.update({ center, radius: 1, polygon: [] })
  assert.equal(mesh.visible, false)
  preview.update({ center, radius: 1 })
  assert.equal(corners.value, 0)
  assert.equal(mesh.visible, true)
  preview.dispose()
})

test('Предупреждения, снижение движения и освобождение слоя не требуют браузера', () => {
  const colors = ['fireball', 'shatter', 'circle-of-death'].map(id => spellAimColor(id))
  colors.push(spellAimColor('fireball', undefined, true), spellAimColor('fireball', undefined, false, true))
  assert.equal(new Set(colors).size, colors.length)
  const preview = createSpellGroundPreview()
  const { mesh } = preview
  const options = { center: { x: 0, z: 0 }, radius: 1 }
  const scene = new Group()
  scene.add(mesh)
  assert.equal(mesh.material.depthWrite, false)
  assert.equal(mesh.material.depthTest, true)
  preview.update(options)
  preview.tick(1)
  assert.notEqual(mesh.material.uniforms.breath.value, 0)
  preview.update({ ...options, reducedMotion: true })
  preview.tick(2)
  assert.equal(mesh.material.uniforms.breath.value, 0)
  let disposed = 0
  for (const resource of [mesh.geometry, mesh.material]) resource.addEventListener('dispose', () => disposed++)
  preview.dispose()
  assert.equal(disposed, 2)
  assert.equal(scene.children.length, 0)
})
