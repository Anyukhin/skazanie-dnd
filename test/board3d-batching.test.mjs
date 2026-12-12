import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

import { buildThemedScene } from '../server/scene-themes.mjs'
import { createInteriorModel, disposeInteriorModel, mergeStaticInteriorMeshes } from '../tools/build-interior-models.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(join(root, 'tmp'), { recursive: true })
const buildDir = mkdtempSync(join(root, 'tmp', 'board3d-batching-'))
const outputDir = join(buildDir, 'src')
mkdirSync(outputDir, { recursive: true })
mkdirSync(join(buildDir, 'server'), { recursive: true })
copyFileSync(join(root, 'server', 'circular-area-geometry.mjs'), join(buildDir, 'server', 'circular-area-geometry.mjs'))
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
const sources = ['../src/board3d-batching.ts', '../src/board3d-props.ts', '../src/board-render.ts']
  .map((relative) => fileURLToPath(new URL(relative, import.meta.url)))
const compiled = spawnSync(process.execPath, [
  compiler, '--ignoreConfig', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler',
  '--lib', 'ES2022,DOM', '--strict', '--skipLibCheck', '--rootDir', root, '--outDir', buildDir, ...sources,
], { encoding: 'utf8' })
assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout)
for (const name of readdirSync(outputDir)) {
  const path = join(outputDir, name)
  if (statSync(path).isDirectory() || !name.endsWith('.js')) continue
  const source = readFileSync(path, 'utf8').replace(/(from\s+["'])(\.\/[^"']+)(["'])/g, '$1$2.mjs$3')
  writeFileSync(path, source)
  renameSync(path, path.replace(/\.js$/u, '.mjs'))
}
const batch = await import(pathToFileURL(join(outputDir, 'board3d-batching.mjs')).href)
const props3d = await import(pathToFileURL(join(outputDir, 'board3d-props.mjs')).href)
const render = await import(pathToFileURL(join(outputDir, 'board-render.mjs')).href)
const THREE = await import('three')
process.on('exit', () => rmSync(buildDir, { recursive: true, force: true }))

function visibleIn(rootGroup, object) {
  for (let current = object; current && current !== rootGroup; current = current.parent) if (!current.visible) return false
  return rootGroup.visible
}

function matrixValues(rootGroup, expanded = false) {
  rootGroup.updateMatrixWorld(true)
  const result = []
  rootGroup.traverse((object) => {
    if (!object.visible || !visibleIn(rootGroup, object)) return
    if (expanded && object.isInstancedMesh) {
      const local = new THREE.Matrix4()
      for (let index = 0; index < object.count; index += 1) {
        object.getMatrixAt(index, local)
        result.push(new THREE.Matrix4().multiplyMatrices(object.matrixWorld, local).elements.slice())
      }
    } else if (!expanded && object.isMesh) result.push(object.matrixWorld.elements.slice())
    else if (expanded && object.isMesh && !object.isInstancedMesh) result.push(object.matrixWorld.elements.slice())
  })
  return result.sort((left, right) => left.join(',').localeCompare(right.join(',')))
}

function assertSameMatrices(before, after) {
  assert.equal(after.length, before.length, 'число исходных и итоговых экземпляров совпадает')
  const remaining = after.slice()
  for (let index = 0; index < before.length; index += 1) {
    let match = -1, bestDelta = Number.POSITIVE_INFINITY
    for (let candidate = 0; candidate < remaining.length; candidate += 1) {
      const delta = Math.max(...before[index].map((value, part) => Math.abs(value - remaining[candidate][part])))
      if (delta < bestDelta) { bestDelta = delta; match = candidate }
    }
    assert.ok(bestDelta < 1e-5, `матрица ${index} изменилась (max delta ${bestDelta})`)
    remaining.splice(match, 1)
  }
}

test('batch сохраняет матрицы мира и пропускает небезопасные материалы/меши', () => {
  const rootGroup = new THREE.Group()
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const opaque = new THREE.MeshStandardMaterial({ color: '#ffffff' })
  const make = (name, material = opaque) => { const mesh = new THREE.Mesh(geometry, material); mesh.name = name; rootGroup.add(mesh); return mesh }
  const first = make('eligible-a'); first.position.set(2, 0, 1)
  const second = make('eligible-b'); second.position.set(-1, 0, 3); second.rotation.y = .4
  const transparent = make('transparent', new THREE.MeshStandardMaterial({ transparent: true, opacity: .5 }))
  const array = make('array', [opaque, opaque])
  const hidden = make('hidden'); hidden.visible = false
  const negative = make('negative'); negative.scale.x = -1
  const animated = make('animated'); animated.userData.animated = true
  const animatedParent = new THREE.Group(); animatedParent.name = 'animated-parent'; animatedParent.userData.animated = true
  const animatedChild = make('animated-child'); animatedParent.add(animatedChild); rootGroup.add(animatedParent)
  const skinned = new THREE.SkinnedMesh(geometry, opaque); skinned.name = 'skinned'; rootGroup.add(skinned)
  const before = matrixValues(rootGroup)
  const result = batch.batchEnvironmentMeshes(rootGroup)
  assert.equal(result.batches.length, 1)
  assert.equal(result.batches[0].count, 2)
  assert.ok(result.batchedDrawCalls < result.originalDrawCalls)
  assertSameMatrices(before, matrixValues(rootGroup, true))
  for (const name of ['transparent', 'array', 'hidden', 'negative', 'animated', 'animated-parent', 'animated-child', 'skinned']) assert.ok(rootGroup.getObjectByName(name), `${name} не должен удаляться`)
  assert.equal(rootGroup.getObjectByName('eligible-a'), undefined)
  assert.equal(rootGroup.getObjectByName('eligible-b'), undefined)
  let geometryDisposals = 0, materialDisposals = 0
  geometry.addEventListener('dispose', () => geometryDisposals += 1)
  opaque.addEventListener('dispose', () => materialDisposals += 1)
  result.dispose()
  assert.equal(geometryDisposals, 0, 'batch не владеет общей геометрией')
  assert.equal(materialDisposals, 0, 'batch не владеет общим материалом')
  assert.equal(result.batches[0].parent, null)
})

test('камера отсекает только целиком скрытые экземпляры, сохраняя все тени и исходный порядок', () => {
  const root = new THREE.Group()
  root.position.x = 8
  const geometry = new THREE.BoxGeometry(1, 1, 1)
  const material = new THREE.MeshStandardMaterial()
  for (const x of [-10, 0, 10, 1.4]) {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.castShadow = true
    mesh.position.x = x
    root.add(mesh)
  }
  const built = batch.batchEnvironmentMeshes(root)
  const [mesh] = built.batches
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 100)
  const positions = () => Array.from({ length: mesh.count }, (_, index) => {
    const matrix = new THREE.Matrix4()
    mesh.getMatrixAt(index, matrix)
    return Number(matrix.elements[12].toFixed(2))
  })
  const frame = x => {
    camera.position.set(x, 0, 10)
    built.updateVisibility(camera)
    assert.deepEqual(positions().sort((a, b) => a - b), [-10, 0, 1.4, 10], 'полный набор в проходе света')
    mesh.onBeforeRender()
    const visible = positions()
    mesh.onAfterRender()
    assert.equal(mesh.count, 4)
    return visible
  }
  try {
    assert.deepEqual(frame(8), [0, 1.4], 'центр за границей, край в кадре')
    const version = mesh.instanceMatrix.version
    assert.deepEqual(frame(8.1), [0, 1.4])
    assert.equal(mesh.instanceMatrix.version, version, 'состав не менялся, повторной загрузки нет')
    assert.deepEqual(frame(-2), [-10])
    assert.deepEqual(frame(50), [])
    assert.deepEqual(frame(18), [10])
    root.position.x = 18
    assert.deepEqual(frame(18), [0, 1.4], 'положение партии учитывается даже при неподвижной камере')
    camera.zoom = .05
    camera.updateProjectionMatrix()
    assert.deepEqual(frame(18), [-10, 0, 10, 1.4])
  } finally {
    built.dispose()
    geometry.dispose()
    material.dispose()
  }
})

test('batch не извлекает дочерние meshes из animated GLB hinge-группы', () => {
  const parsed = createInteriorModel('sarcophagus')
  mergeStaticInteriorMeshes(parsed)
  const hinge = parsed.getObjectByName('hinge-lid')
  assert.ok(hinge)
  assert.equal(hinge.userData.animated, true)
  assert.equal(hinge.userData.pivotRole, 'rear-hinge')
  const children = hinge.children.map((child) => child.name)
  const rootGroup = new THREE.Group()
  rootGroup.add(parsed)
  const result = batch.batchEnvironmentMeshes(rootGroup)
  assert.deepEqual(hinge.children.map((child) => child.name), children)
  assert.equal(hinge.parent, parsed)
  result.dispose()
  disposeInteriorModel(parsed)
})

test('лесная сцена получает существенное сокращение draw calls', () => {
  const environment = props3d.createEnvironmentModels(render.DEFAULT_BOARD_PALETTE)
  try {
    const scene = buildThemedScene({ themeId: 'forest', seed: 'realforest26x26', locationId: 'board3d-batching', width: 26, height: 26 })
    const rootGroup = new THREE.Group()
    for (const prop of scene.map.props) rootGroup.add(environment.create(prop))
    const before = matrixValues(rootGroup)
    const result = batch.batchEnvironmentMeshes(rootGroup)
    assert.ok(scene.map.props.length >= 80, `лесная сцена должна быть достаточно плотной: ${scene.map.props.length}`)
    assert.ok(result.batches.length > 0)
    assert.ok(result.batchedDrawCalls <= result.originalDrawCalls / 4, `${result.originalDrawCalls} → ${result.batchedDrawCalls} draw calls`)
    assertSameMatrices(before, matrixValues(rootGroup, true))
    result.dispose()
  } finally {
    environment.dispose()
  }
})

test('вырезанная листва и наклейки пола объединяются, обычная прозрачность — нет', () => {
  // Большая нарисованная карта (Митглайд 84×70) несла ~400 отдельных
  // наклеек и сотни кустов и цветов вне пачек: правило «никакой альфы»
  // отсекало и вырезанную листву, которая рисуется в непрозрачном проходе.
  const group = new THREE.Group()
  const plane = new THREE.PlaneGeometry(1, 1)
  const foliage = new THREE.MeshStandardMaterial({ alphaTest: .2 })
  const stamp = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false })
  const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: .5 })
  const add = (material, name, x) => {
    const mesh = new THREE.Mesh(plane, material)
    mesh.name = name
    mesh.position.x = x
    group.add(mesh)
    return mesh
  }
  for (let index = 0; index < 3; index += 1) add(foliage, 'bush', index)
  for (let index = 0; index < 3; index += 1) add(stamp, 'floor-stamp', index)
  for (let index = 0; index < 3; index += 1) add(glass, 'window-pane', index)
  const result = batch.batchEnvironmentMeshes(group)
  const batched = new Set(result.batches.map((entry) => entry.material))
  assert.ok(batched.has(foliage), 'листва с alphaTest объединена')
  assert.ok(batched.has(stamp), 'наклейки пола объединены')
  assert.equal(batched.has(glass), false, 'полупрозрачное стекло не объединяется: порядок смешивания важен')
  assert.equal(result.batchedDrawCalls, 2 + 3)
  result.dispose()
})
