import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { Box3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [kit, { resources }] } = await compileClientModules([
  'src/scenery-kit.ts', 'src/board3d-prop-resources.ts',
])
const { createScenery, disposeScenery, SCENERY_KIT } = kit
const tolerance = .00001

test('обе отделки помещаются в габариты, не уходят за стену и стоят нижней точкой на опоре', () => {
  const pool = resources()
  try {
    for (const [kind, { anchor, width, depth, height, variants }] of Object.entries(SCENERY_KIT)) {
      for (let variant = 0; variant < variants; variant++) {
        const prop = createScenery(pool, kind, variant)
        const { min, max } = new Box3().setFromObject(prop, true)
        const back = anchor === 'wall' ? 0 : -depth / 2
        const title = kind + ' / ' + variant
        assert.ok(Math.abs(min.y) < tolerance && max.y > 0 && max.y <= height + tolerance, title)
        assert.ok(min.x >= -width / 2 - tolerance && max.x <= width / 2 + tolerance, title)
        assert.ok(min.z >= back - tolerance && max.z <= back + depth + tolerance, title)
        if (anchor === 'wall') assert.ok(Math.abs(min.z) < tolerance, title + ' не касается стены')
        assert.equal(prop.userData.sceneryKind, kind)
        assert.equal(prop.userData.sceneryVariant, variant)
        prop.traverse(node => assert.equal(node.userData.board3dPickable, false, title))
      }
    }
  } finally { disposeScenery(pool) }
})

test('на столе писца остаётся место для прибора и сферы без пересечения', () => {
  const pool = resources()
  try {
    const desk = createScenery(pool, 'writingDesk')
    const support = new Box3().setFromObject(desk, true)
    const station = createScenery(pool, 'writingSet')
    const sphere = createScenery(pool, 'starGlobe', 1)
    station.position.set(-.23, desk.userData.surfaceHeight, 0)
    sphere.position.set(.298, desk.userData.surfaceHeight, 0)
    const a = new Box3().setFromObject(station, true)
    const b = new Box3().setFromObject(sphere, true)
    assert.ok(!a.intersectsBox(b))
    for (const box of [a, b]) {
      assert.ok(Math.abs(box.min.y - support.max.y) < tolerance)
      assert.ok(box.min.x >= support.min.x && box.max.x <= support.max.x)
      assert.ok(box.min.z >= support.min.z && box.max.z <= support.max.z)
    }
  } finally { disposeScenery(pool) }
})

function signature(group) {
  const hash = createHash('sha256')
  for (const mesh of group.children) {
    for (const field of ['position', 'color', 'normal', 'uv']) {
      const values = mesh.geometry.getAttribute(field).array
      assert.ok(values.every(Number.isFinite), mesh.name + ' / ' + field)
      hash.update(values)
    }
    hash.update(mesh.geometry.index.array)
  }
  return hash.digest('hex')
}

test('варианты различимы и повторяемы, число проходов ограничено отделкой', () => {
  const pool = resources(), next = resources()
  try {
    const seen = new Set()
    for (const [kind, { variants }] of Object.entries(SCENERY_KIT)) {
      for (let i = 0; i < variants; i++) {
        const group = createScenery(pool, kind, i)
        const code = signature(group)
        assert.ok(!seen.has(code), group.name + ' совпадает с другой моделью')
        seen.add(code)
        assert.equal(signature(createScenery(next, kind, i)), code)
        assert.ok(group.children.length > 0 && group.children.length <= 3, group.name)
        const triangles = group.children.reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0)
        assert.ok(triangles <= 9000, group.name + ' — ' + triangles)
        for (const mesh of group.children) {
          assert.ok(mesh.material.isMeshStandardMaterial && mesh.material.vertexColors)
          assert.ok(pool.materials.has(mesh.material) && pool.geometries.has(mesh.geometry))
          if (mesh.material.map) assert.ok(pool.textures.has(mesh.material.map))
        }
      }
    }
    assert.equal(pool.textures.size, 1)
    assert.equal(pool.materials.size, 3)
  } finally {
    disposeScenery(pool)
    disposeScenery(next)
  }
})

test('экземпляры независимы, повторный запрос не создаёт ресурсов, освобождение однократное', () => {
  const pool = resources()
  const a = createScenery(pool, 'lanternBracket', 1)
  const shared = [...pool.textures, ...pool.materials, ...pool.geometries]
  const b = createScenery(pool, 'lanternBracket', -3)
  assert.notEqual(a, b)
  a.position.x = 2
  assert.equal(b.position.x, 0)
  assert.deepEqual([...pool.textures, ...pool.materials, ...pool.geometries], shared)
  for (const [i, mesh] of a.children.entries()) {
    assert.notEqual(mesh, b.children[i])
    assert.equal(mesh.geometry, b.children[i].geometry)
    assert.equal(mesh.material, b.children[i].material)
  }
  const disposed = new Map()
  for (const item of shared) item.addEventListener('dispose', () => {
    disposed.set(item, (disposed.get(item) ?? 0) + 1)
  })
  disposeScenery(pool)
  disposeScenery(pool)
  for (const item of shared) assert.equal(disposed.get(item), 1)
  for (const store of Object.values(pool)) assert.equal(store.size, 0)
})
