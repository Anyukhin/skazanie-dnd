import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models] } = await compileClientModules(['src/actor-models.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url), 'utf8'))
const loader = new GLTFLoader()
loader.register(() => ({ name: 'test-no-textures', loadTexture: () => Promise.resolve(new T.Texture()) }))
const options = {
  manifest, loader,
  fetcher: async url => new Response(readFileSync(new URL('../public' + url, import.meta.url))),
}

function actor(label, kind = 'neutral') {
  return {
    id: 'opaque', label, kind, archetype: 'humanoid',
    appearance: { version: 2, profile: 'warrior', equipment: 'unknown', loadout: {} },
  }
}

const parts = [
  ['Ларс', 'lars-river-vest', 'lars-copper-earring'],
  ['Тобан', 'miller-apron', 'miller-cap'],
  ['Ломар', 'lomar-bronze-robe', 'lomar-long-hair'],
  ['Гедрик Сол', 'steel-cuirass', 'gedrik-grey-hair'],
  ['Хальвар', 'halvar-burnt-cloak', 'halvar-kettle-helm'],
  ['Человек в выцветшем плаще', 'watcher-faded-cloak', 'watcher-hood'],
  ['Мартен Рыжий', 'marten-coat', 'marten-felt-hat'],
  ['Торрен Вяз', 'torren-trail-pack', 'torren-hair'],
  ['Элва Камнеключ', 'elva-ledger', 'elva-spectacles'],
  ['Илара Медный Перст', 'ilara-gown', 'ilara-copper-circlet'],
]

test('именные костюмы следуют за скелетом, без GLB остаются на голове и корпусе', async () => {
  for (const [label, coatName, headName] of parts) {
    for (const source of ['glb', 'procedural']) {
      const input = actor(label)
      const model = source === 'glb' ? await models.createActorModel(input, options) : models.createProceduralActorModel(input, manifest)
      try {
        assert.equal(model.source, source, label)
        const coat = model.getObjectByName('astohan-npc-' + coatName)
        const hat = model.getObjectByName('astohan-npc-' + headName)
        assert.equal(hat?.parent?.name, source === 'glb' ? 'Head' : 'rig-head', label)
        assert.equal(coat?.userData.board3dPickable, false, label)
        if (source === 'glb') {
          const female = label === 'Элва Камнеключ' || label === 'Илара Медный Перст'
          assert.equal(model.modelKey, female ? 'hero-female' : label === 'Ломар' ? 'mage-male' : 'hero-male')
          const base = model.getObjectByName(label === 'Ломар' ? 'Male_Ranger_Body' : 'Body')
          assert.equal(coat.skeleton, base.skeleton)
          assert.equal(base.visible, false)
          if (label === 'Тобан' || label === 'Ломар') {
            const indices = coat.geometry.attributes.skinIndex, weights = coat.geometry.attributes.skinWeight
            const joints = new Set()
            for (let i = 0; i < indices.count; i++) {
              const w = new T.Vector4().fromBufferAttribute(weights, i)
              assert.ok(Math.abs(w.x + w.y + w.z + w.w - 1) < 1e-5)
              for (let j = 0; j < 4; j++) if (w.getComponent(j) > .05) {
                joints.add(coat.skeleton.bones[indices.getComponent(i, j)].name)
              }
            }
            for (const joint of ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']) assert.ok(joints.has(joint), joint)
          }
        } else assert.equal(coat.parent.name, 'rig-torso')
        for (const pose of ['idle', 'walk', 'hit']) {
          model.setPose(pose, .38)
          model.updateMatrixWorld(true)
          const box = new T.Box3().setFromObject(coat, true)
          assert.ok(!box.isEmpty() && box.max.y < 1.8 && box.min.y > -.18, label + ' / ' + source + ' / ' + pose)
        }
      } finally { model.dispose() }
    }
  }
})

test('у Ломара одна основа при разговоре и в бою даже с профилем воина', async () => {
  for (const kind of ['neutral', 'enemy']) {
    const input = actor('Ломар', kind)
    if (kind === 'neutral') input.appearance.profile = 'mage'
    const model = await models.createActorModel(input, options)
    try {
      assert.equal(model.modelKey, 'mage-male')
      assert.equal(model.getObjectByName('Male_Ranger_Head_Hood').visible, false)
      assert.ok(model.getObjectByName('astohan-npc-lomar-focus'))
    } finally { model.dispose() }
  }
})

test('торговые образы не переходят к героям, скрытым именам и ручным моделям', () => {
  for (const override of [{ kind: 'hero' }, { kind: 'enemy' }, { modelKey: 'hero-male' },
    { label: 'Незнакомка' }, { label: 'Илара' }, { label: 'Купец Илара Медный Перст' }]) {
    const model = models.createProceduralActorModel({
      ...actor('Илара Медный Перст'), id: 'guild-factor', archetype: 'Представитель торговой гильдии', ...override,
    }, manifest)
    try {
      assert.equal(model.getObjectByName('astohan-npc-ilara-copper-circlet'), undefined)
      assert.notEqual(model.modelKey, 'hero-female')
    } finally { model.dispose() }
  }
})
