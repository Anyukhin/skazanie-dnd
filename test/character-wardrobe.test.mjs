import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'
import { library, sha256 } from '../vite.figures.mjs'

const read = file => readFileSync(new URL('../' + file, import.meta.url))
const manifest = JSON.parse(read('public/assets/models/manifest.json'))
const { models } = JSON.parse(read('tools/blender-figures/replacements/characters.json'))
const herb = models.find(row => row.sourceUrl === 'wardrobe:resident-herbalist')
const local = join(library, herb.sha256 + '.glb')
const mismatched = read('public/assets/models/kaykit/knight.glb')
globalThis.__SKAZANIE_REPLACEMENTS__ = {
  'wardrobe:resident-herbalist': herb.sha256,
  'wardrobe:npc-ares': sha256(mismatched),
}
const { modules: [actors] } = await compileClientModules(['src/actor-models.ts'])
delete globalThis.__SKAZANIE_REPLACEMENTS__

const villager = { id: 'guest', kind: 'neutral', label: 'Элли', archetype: 'травница' }

test.beforeEach(t => {
  const previous = { self: globalThis.self, createImageBitmap: globalThis.createImageBitmap }
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name]
      else globalThis[name] = value
    }
  })
})

async function load(t, actor, costume) {
  const requests = []
  const model = await actors.createActorModel(actor, { manifest, fetcher: async url => {
    requests.push(url)
    if (url.startsWith('/assets/models/blender/')) return costume ? new Response(costume) : new Response(null, { status: 404 })
    return new Response(read('public' + url))
  } })
  t.after(() => model.dispose())
  assert.equal(model.source, 'glb')
  return { model, requests }
}

test('без записи в библиотеке и при ручном выборе нет запроса костюма', async t => {
  for (const actor of [{ ...villager, archetype: 'садовница' }, { ...villager, modelKey: 'hero-female' }]) {
    const { model, requests } = await load(t, actor)
    assert.deepEqual(requests, [manifest.models.find(m => m.key === 'hero-female').url])
    assert.equal(model.userData.blenderWardrobe, undefined)
  }
})

test('при ошибке HTTP или несовместимой сетке остаются исходная одежда и скелет', async t => {
  const { model, requests } = await load(t, villager)
  assert.equal(requests[1], '/assets/models/blender/' + herb.sha256 + '.glb')
  assert.equal(model.userData.blenderWardrobe, undefined)
  assert.equal(model.getObjectByName('astohan-npc-elva-gown').skeleton, model.getObjectByName('Body').skeleton)
  const king = await load(t, { ...villager, label: 'Король Арес' }, mismatched)
  assert.equal(king.requests.length, 2)
  assert.equal(king.model.userData.blenderWardrobe, undefined)
  assert.ok(king.model.getObjectByName('astohan-npc-royal-breastplate').visible)
})

test('отделка движется на скелете выбранной выкройки', { skip: !existsSync(local) && 'Нет локального экспорта Blender' }, async t => {
  const { model } = await load(t, villager, readFileSync(local))
  assert.equal(model.userData.blenderWardrobe, 'resident-herbalist')
  const trim = model.getObjectByName('embroidery-astohan-npc-elva-gown')
  assert.equal(trim.parent, model.getObjectByName('astohan-npc-elva-gown'))
  assert.equal(trim.skeleton, trim.parent.skeleton)
  assert.ok(trim.bindMatrix.equals(trim.parent.bindMatrix))
  model.setPose('walk', .25)
  model.updateMatrixWorld(true)
  assert.ok(trim.skeleton.bones.every(b => b.matrixWorld.elements.every(Number.isFinite)))
})
