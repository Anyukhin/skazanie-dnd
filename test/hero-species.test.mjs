import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [looks, emblems, models, scene] } = await compileClientModules([
  'src/character-creation/appearance.ts', 'src/character-creation/emblems.tsx',
  'src/actor-models.ts', 'src/character-creation/hero-scene.ts',
], { args: ['--resolveJsonModule'] })
const asset = path => readFileSync(new URL('../public' + path, import.meta.url))
const manifest = JSON.parse(asset('/assets/models/manifest.json'))
const policies = ['character-creation-dnd-5e-2014', 'character-creation-policy-v1']
  .map(name => JSON.parse(readFileSync(new URL('../data/' + name + '.json', import.meta.url))))

test('карточки обеих редакций показывают портрет, локализованная проекция получает ту же анатомию', () => {
  for (const policy of policies) for (const option of policy.species_options) {
    if (option.id === 'custom' || policy.legacy_species_ids?.includes(option.id)) continue
    const id = option.id === 'human-variant' ? option.id : option.race_id ?? option.id
    const url = emblems.speciesPortrait(id)
    assert.match(url, /^\/assets\/(?:species\/|npcs\/roles\/traveler)/, option.id)
    assert.ok(asset(url).length > 500, option.id)
    assert.ok(renderToStaticMarkup(createElement(emblems.SpeciesEmblem, { speciesId: id, label: option.label })).includes(url))
    assert.equal(looks.speciesLayer(option.id), looks.speciesLayer(option.label), option.id)
    assert.equal(looks.ancestryOf(option.id), looks.ancestryOf(option.label), option.id)
  }
})

test('комплекты Blender загружаются на общий скелет, скрытые части не участвуют в броне и шаге', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'self')
  const image = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  globalThis.self = globalThis
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'self', descriptor)
    else delete globalThis.self
    if (image) Object.defineProperty(globalThis, 'createImageBitmap', image)
    else delete globalThis.createImageBitmap
  })
  const fetcher = async url => new Response(asset(url))
  const ids = new Set(policies.flatMap(policy => policy.species_options.map(option => looks.speciesLayer(option.id))).filter(Boolean))
  let i = 0
  for (const id of ids) {
    const look = looks.appearanceChoices(id).presets[0].look
    const hero = ['fighter', 'rogue', 'wizard'][i++ % 3]
    const steed = id === 'centaur' || id === 'bariaur'
    const input = scene.previewInput(hero, id, steed ? ['chain-mail'] : [], look)
    const model = await models.createActorModel(input, { manifest, fetcher })
    try {
      await model.equipmentReady
      assert.equal(model.userData.heroSpecies, id)
      assert.equal(model.getObjectByName('Head_Face').visible, !looks.hasSpeciesHead(id), id)
      if (id !== 'centaur') assert.equal(model.getObjectByName('species-Head').parent.name, 'Head', id)
      if (steed) {
        assert.equal(model.getObjectByName(hero === 'fighter' ? 'Legs' : 'Male_Ranger_Legs').visible, false)
        const angles = new Set()
        for (const phase of [0, .25, .5, .75]) {
          model.setPose('walk', phase)
          model.update(.001)
          for (const leg of ['ForeL', 'ForeR', 'RearL', 'RearR']) {
            const mesh = model.getObjectByName('species-' + leg)
            assert.ok(mesh.visible && Number.isFinite(mesh.rotation.x))
          }
          angles.add(model.getObjectByName('species-ForeL').rotation.x)
        }
        assert.ok(angles.size > 1, 'При шаге копыта двигаются')
      }
    } finally { model.dispose() }
  }
})
