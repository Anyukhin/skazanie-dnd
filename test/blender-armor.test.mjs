import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { AnimationMixer, Vector3 } from 'three'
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
  const { modules: [{ createEquipmentController }, { decorateAstohanHeroFigure }] } =
    await compileClientModules(['src/equipment-models.ts', 'src/astohan-hero-figures.ts'])
  const shield = JSON.parse(read('tools/blender-figures/replacements/equipment.json')).models.find(m => m.file === 'equipment/shield.glb')
  if (existsSync(join(library, shield.sha256 + '.glb'))) index[shield.sourceUrl] = shield.sha256
  for (const fit of ['male', 'female']) {
    const equipmentBase = bases.find(b => b.key === 'hero-' + fit).equipmentUrl
    const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(read('public' + equipmentBase)).buffer, '')
    const mixer = new AnimationMixer(scene)
    mixer.clipAction(animations.find(clip => /idle/i.test(clip.name))).play()
    mixer.update(0)
    const emblem = decorateAstohanHeroFigure(scene, { kind: 'hero', archetype: 'paladin' })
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
    await controller.setLoadout({
      body: { model_key: 'armor-chainmail' }, focus: { model_key: 'holy-amulet' },
      main_hand: { model_key: 'longsword' }, off_hand: { model_key: 'shield' },
    })
    assert.equal(controller.status, 'ready', controller.error?.message)
    scene.updateMatrixWorld(true)
    assert.equal(emblem.visible, false)
    assert.equal(scene.getObjectByName('amulet-chain').visible, false)
    assert.equal(scene.getObjectByName('equipment-focus-holy-amulet-default').parent.name, 'spine_03')
    assert.equal(scene.getObjectByName('equipment-off_hand-shield-default').parent.parent.name, 'lowerarm_l')
    const at = name => scene.getObjectByName(name).getWorldPosition(new Vector3())
    const palm = suffix => at('middle_01_' + suffix).lerp(at('middle_03_' + suffix), .5)
    assert.ok(at('longsword-grip').distanceTo(palm('r')) < .001)
    assert.ok(at('shield-grip-bar').distanceTo(palm('l')) < .05)
    if (index[shield.sourceUrl]) {
      assert.ok(scene.getObjectByName('shield-armband'))
      assert.ok(at('shield-grip-bar').distanceTo(palm('l')) < .001)
    }
    if (index['wardrobe:armor-chainmail-' + fit]) {
      const belt = scene.getObjectByName('armor-chainmail-spine_01')
      for (const suffix of ['l', 'r']) {
        const plate = scene.getObjectByName('armor-chainmail-thigh_' + suffix)
        const hinge = new Vector3(0, plate.geometry.boundingBox.max.y, plate.geometry.boundingBox.max.z)
        const point = () => belt.worldToLocal(plate.localToWorld(hinge.clone()))
        const idle = point()
        plate.parent.rotation.x += .37
        controller.rig.refresh()
        assert.ok(idle.distanceTo(point()) < .0001, 'пластина оторвалась от пояса')
        plate.parent.rotation.x -= .37
      }
    }
    await controller.setLoadout({})
    assert.equal(emblem.visible, true)
    assert.equal(scene.getObjectByName('amulet-medallion'), undefined)
    assert.equal(scene.getObjectByName('shield-grip-bar'), undefined)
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
