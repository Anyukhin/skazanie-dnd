import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, enemies] } = await compileClientModules(['src/actor-models.ts', 'src/astohan-enemy-figures.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const actor = label => ({
  id: 'opaque', label, kind: 'enemy', archetype: 'humanoid',
  appearance: { version: 2, profile: 'warrior', equipment: 'unknown', loadout: {} },
})
const names = ['Бандит', 'Атаман бандитов', 'Босс громил', 'Разбойник', 'Капитан разбойников', 'Ветеран', 'Берсерк',
  'Стражник', 'Культист', 'Фанатик культа', 'Прислужник', 'Маг', 'Обыватель', 'Разведчик', 'Шпион',
  'Воитель-ветеран', 'Капитан стражи', 'Рыцарь', 'Гладиатор', 'Громила', 'Пират', 'Послушник священника', 'Священник']

test('образ выбирается по открытой подписи, скрытая роль и ручной выбор не меняют одежду', () => {
  const unknown = { ...actor('Существо'), id: 'srd_5_2_1:bandit-captain' }
  assert.equal(enemies.campaignEnemySlug(unknown), null)
  assert.equal(enemies.campaignEnemySlug({ ...actor('Стражник'), archetype: 'giant' }), null)
  assert.equal(enemies.campaignEnemySlug({ ...actor('Маг'), kind: 'hero' }), null)
  const manual = { ...actor('Босс громил'), modelKey: 'traveler' }
  const model = models.createProceduralActorModel(manual, manifest)
  try {
    assert.equal(model.modelKey, 'traveler')
    assert.equal(model.userData.astohanRaiderStyle, undefined)
  } finally { model.dispose() }
})

test('люди из обоих каталогов различаются сетками, костюмы следуют за костями при атаке', async t => {
  const saved = { self: globalThis.self, createImageBitmap: globalThis.createImageBitmap }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  const fetcher = async url => new Response(readFileSync(new URL('../public' + url, import.meta.url)))
  const shapes = new Set()
  for (const label of names) {
    const input = actor(label + ' 2')
    const model = await models.createActorModel(input, { manifest, fetcher })
    try {
      assert.equal(model.source, 'glb', label)
      assert.ok(model.userData.astohanRaiderStyle, label)
      assert.equal(model.userData.astohanRaiderStyle, enemies.campaignEnemySlug(input))
      for (const part of ['Body', 'Legs', 'Feet', 'Arms_1']) {
        assert.equal(model.getObjectByName('Male_Peasant_' + part)?.visible, false, label + ': прежняя одежда')
      }
      const hash = createHash('sha256')
      const mesh = name => model.getObjectByName('astohan-raider-' + name)
      for (const name of ['coat', 'sleeves', 'headwear', 'left-boot', 'right-boot']) {
        const part = mesh(name)
        assert.ok(part?.isSkinnedMesh, label + ': ' + name)
        const { position, skinIndex } = part.geometry.attributes
        assert.ok(position.array.every(Number.isFinite), label)
        hash.update(position.array)
        if (!name.endsWith('boot')) continue
        const opposite = name === 'left-boot' ? '_r' : '_l'
        for (const id of new Set(skinIndex.array)) {
          assert.equal(part.skeleton.bones[id].name.endsWith(opposite), false, label + ': ' + name)
        }
      }
      shapes.add(hash.digest('hex'))
      const hand = model.getObjectByName('hand_r')
      const frame = progress => {
        model.setPose('attack', progress)
        model.update(.001)
        return hand.getWorldPosition(new Vector3())
      }
      assert.ok(frame(0).distanceTo(frame(.46)) > .04, label + ': движение руки')
    } finally { model.dispose() }
  }
  assert.equal(shapes.size, names.length)
})
