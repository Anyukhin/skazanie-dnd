import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Group, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, { previewInput, measurePreviewModel }] } = await compileClientModules([
  'src/actor-models.ts', 'src/character-creation/hero-scene.ts',
])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const look = {
  version: 1, heightCm: 138, face: 'broad', build: 'sturdy', hair: 'braid', beard: 'braided',
  skinTone: 'honey', hairColor: 'copper', eyeColor: 'green',
}
const hero = previewInput('barbarian', 'dwarf-hill', [], look)

test('рост учитывается один раз, с сохранением открытой площади и ручного выбора модели', () => {
  const height = manifest.models.find(item => item.key === 'mage-male').height
  const input = previewInput('wizard', 'gnome-forest', [], { ...look, heightCm: 105 })
  input.appearance.stature = 'small'
  assert.equal(models.actorModelHeight(input, 1, manifest), height*105/175)
  assert.equal(models.actorModelHeight(input, 2, manifest), height*1.7)
  const manual = { ...input, modelKey: 'mage-male' }
  assert.equal(models.actorModelHeight(manual, 1, manifest), height*.65)
  const invalid = { ...input, appearance: { ...input.appearance, customization: { ...look, heightCm: Infinity } } }
  assert.equal(models.normalizeActorInput(invalid).appearance.customization, undefined)
  assert.equal(models.actorModelHeight(invalid, 1, manifest), height*.65)
})

function fixture(t) {
  const previousSelf = globalThis.self
  const previousImage = globalThis.createImageBitmap
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  t.after(() => {
    if (previousSelf === undefined) delete globalThis.self
    else globalThis.self = previousSelf
    if (previousImage === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previousImage
  })
  return async input => {
    const model = await models.createActorModel(input, {
      manifest, height: models.actorModelHeight(input, 1, manifest),
      fetcher: async url => new Response(readFileSync(new URL('../public' + url, import.meta.url))),
    })
    t.after(() => model.dispose())
    assert.equal(model.source, 'glb')
    return model
  }
}

test('черты и тона меняются на экземпляре, отдельные материалы, кости и ресурсы не затрагивают соседей', async t => {
  const make = fixture(t)
  const second = await make(previewInput('fighter', 'dwarf-hill', [], {
    ...look, face: 'round', build: 'slim', hair: 'bald', beard: 'none', hairColor: 'black', skinTone: 'umber',
  }))
  const face = second.getObjectByName('Head_Face')
  const original = face.geometry.getAttribute('position').array.slice()
  const tint = face.material.color.clone()
  const first = await make(hero)
  const other = first.getObjectByName('Head_Face')
  assert.notDeepEqual(original, other.geometry.getAttribute('position').array)
  assert.notEqual(tint.getHex(), other.material.color.getHex())
  assert.ok(first.getObjectByName('spine_03').scale.x > second.getObjectByName('spine_03').scale.x)
  assert.equal(second.getObjectByName('hero-hair'), undefined)
  assert.equal(second.getObjectByName('Hair_Beard').visible, false)
  const plate = second.getObjectByName('fighter-shoulder')
  const casual = second.appearance
  second.setAppearance({ ...casual, loadout: { body: { model_key: 'armor-chainmail' } } })
  assert.equal(plate.visible, false)
  second.setAppearance(casual)
  assert.equal(plate.visible, true)
  const head = first.getObjectByName('Head')
  const hair = first.getObjectByName('hero-hair')
  const beard = first.getObjectByName('hero-beard')
  assert.equal(hair.parent, head)
  assert.equal(beard.parent, head)
  const helmet = new Group()
  helmet.name = 'helmet-crown'
  head.add(helmet)
  assert.equal(hair.visible, false)
  head.remove(helmet)
  assert.equal(hair.visible, true)
  const scale = head.scale.clone()
  for (const pose of ['idle', 'attack', 'walk', 'cast', 'death']) {
    first.setPose(pose, .65)
    first.update(.01)
    assert.ok(head.scale.distanceTo(scale) < .001)
    assert.ok(beard.getWorldPosition(new Vector3()).toArray().every(Number.isFinite))
  }
  let released = 0
  for (const resource of [hair.geometry, hair.material, beard.geometry, beard.material]) {
    resource.addEventListener('dispose', () => released++)
  }
  first.dispose()
  assert.equal(released, 4)
  assert.deepEqual(original, face.geometry.getAttribute('position').array)
  assert.deepEqual(tint, face.material.color)
})

test('мастер и доска применяют тот же облик ко всем трём основам, следят за нормалями и сохраняют старые модели', async t => {
  const make = fixture(t)
  for (const [archetype, species, localized] of [
    ['fighter', 'tiefling', 'Тифлинг'], ['rogue', 'elf-wood', 'Лесной эльф'], ['wizard', 'dragonborn', 'Драконорождённый'],
  ]) {
    const input = previewInput(archetype, species, [], { ...look, heightCm: 180, hair: 'braid', beard: 'long' })
    const preview = await make(input)
    const board = await make({ ...input, species: localized })
    assert.deepEqual(preview.getObjectByName('Head_Face').geometry.attributes.position.array,
      board.getObjectByName('Head_Face').geometry.attributes.position.array)
    assert.equal(board.getObjectByName('Male_Ranger_Head_Hood')?.visible ?? false, false)
    for (const name of ['Head_Face', 'Head_Eyebrows', 'Head_Eyes', 'Hair_Beard', 'hero-features', 'hero-hair']) {
      const normal = board.getObjectByName(name).geometry.attributes.normal
      assert.ok(normal.array.every(Number.isFinite), name)
      assert.ok(normal.array.some(value => value > .75), name)
    }
  }
  for (const input of [previewInput('fighter', 'human', []), { ...hero, modelKey: 'hero-male' }, { ...hero, kind: 'neutral', modelKey: 'hero-male' }]) {
    const model = await make(input)
    assert.equal(model.getObjectByName('hero-hair'), undefined)
    assert.equal(model.getObjectByName('Hair_SimpleParted').visible, true)
  }
})


test('камера измеряет видимые сетки другого экземпляра Three и не принимает пустую геометрию', () => {
  const model = Object.assign(new Group(), { setPose() {}, update() {} })
  assert.throws(() => measurePreviewModel(model), /видимых вершин/)
  // Сетка загрузчика имеет API Mesh, но другой прототип, как при двух сборках Three.
  const part = Object.assign(new Group(), {
    isMesh: true, geometry: { getAttribute: () => ({ count: 3 }) },
    getVertexPosition: (index, point) => point.set(.1, [0, 1.25, NaN][index], -.2),
  })
  model.add(part)
  const result = measurePreviewModel(model)
  assert.equal(result.low, 0)
  assert.equal(result.high, 1.25)
  assert.ok(Number.isFinite(result.width))
  part.visible = false
  assert.throws(() => measurePreviewModel(model), /видимых вершин/)
})
