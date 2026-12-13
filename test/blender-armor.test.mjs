import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { library, sha256 } from '../vite.figures.mjs'
import { checkReplacement } from '../vite.replacements.mjs'
import { compileClientModules, repositoryRoot } from './kit/client-ts.mjs'

const read = path => readFileSync(join(repositoryRoot, path))
const archive = JSON.parse(read('tools/blender-figures/replacements/armor.json')).models
const catalog = JSON.parse(read('public/assets/models/equipment/manifest.json')).models
const bases = JSON.parse(read('public/assets/models/manifest.json')).models
const items = new Set(catalog.map(m => m.key).filter(key => key === 'cloak' || key.startsWith('armor-')))
const installed = archive.filter(m => existsSync(join(library, m.sha256 + '.glb')))

test('Обе выкройки покрывают все доспехи и плащ. Локальные экспорты совпадают с описью', () => {
  const keys = [...items].flatMap(item => ['male', 'female'].map(fit => 'wardrobe:' + item + '-' + fit))
  assert.equal(archive.length, 26)
  assert.deepEqual(new Set(archive.map(m => m.sourceUrl)), new Set(keys))
  assert.equal(new Set(archive.map(m => m.sha256)).size, archive.length)
  for (const entry of archive) {
    assert.match(entry.blendSha256, /^[0-9a-f]{64}$/)
    assert.deepEqual(entry.targets, ['game'])
  }
  for (const m of installed) checkReplacement(readFileSync(join(library, m.sha256 + '.glb')), m.sha256)
})

test('Детали следуют за костями при смене позы, снятие освобождает их. Чужая выкройка оставляет оболочку', async t => {
  const other = read('public' + catalog.find(m => m.key === 'shield').url)
  const wrong = sha256(other)
  const index = Object.fromEntries(installed.map(m => [m.sourceUrl, m.sha256]))
  globalThis.__SKAZANIE_REPLACEMENTS__ = index
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} })
  t.after(() => {
    delete globalThis.__SKAZANIE_REPLACEMENTS__
    delete globalThis.self
    delete globalThis.createImageBitmap
  })
  const { modules: [{ createEquipmentController }] } = await compileClientModules(['src/equipment-models.ts'])
  for (const fit of ['male', 'female']) {
    const equipmentBase = bases.find(b => b.key === 'hero-' + fit).equipmentUrl
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(read('public' + equipmentBase)).buffer, '')
    const calls = []
    const fetcher = async url => {
      calls.push(url)
      const name = url.split('/').pop()
      const bytes = url.startsWith('/assets/models/blender/')
        ? name === wrong + '.glb' ? other : readFileSync(join(library, name))
        : read('public' + url)
      return new Response(bytes)
    }
    const controller = createEquipmentController(scene, { profile: 'warrior', equipmentBase, height: 1.4, fetcher })
    const details = () => {
      const meshes = []
      scene.traverse(o => { if (o.userData.anchor) meshes.push(o) })
      return meshes
    }
    for (const key of items) {
      if (!index['wardrobe:' + key + '-' + fit]) continue
      await controller.setLoadout({ [key === 'cloak' ? 'cloak' : 'body']: { model_key: key, variant: key === 'cloak' ? 'enchanted' : 'default' } })
      assert.equal(controller.status, 'ready', controller.error?.message ?? key)
      const meshes = details()
      assert.ok(meshes.length, key)
      for (const mesh of meshes) {
        assert.equal(mesh.parent.name, mesh.userData.anchor)
        assert.equal(mesh.userData.fit, fit)
        assert.equal(mesh.userData.item, key)
      }
      const chest = meshes.find(o => o.userData.anchor === 'spine_03')
      scene.updateMatrixWorld(true)
      const bind = chest.matrixWorld.clone()
      chest.parent.rotation.y += .2
      scene.updateMatrixWorld(true)
      assert.ok(!chest.matrixWorld.equals(bind))
      chest.parent.rotation.y -= .2
      let disposed = 0
      chest.geometry.addEventListener('dispose', () => { disposed++ })
      await controller.setLoadout({})
      assert.equal(details().length, 0)
      assert.equal(disposed, 1)
    }
    index['wardrobe:armor-plate-' + fit] = wrong
    await controller.setLoadout({ body: { model_key: 'armor-plate' } })
    assert.equal(controller.status, 'ready')
    assert.ok(calls.some(url => url.endsWith(wrong + '.glb')))
    assert.ok(calls.some(url => url.endsWith('/armor-plate.glb')))
    assert.equal(details().length, 0)
    assert.ok(scene.getObjectByProperty('name', 'Body:armor-plate'))
    controller.dispose()
    assert.equal(scene.getObjectByProperty('name', 'Body:armor-plate'), undefined)
  }
})
