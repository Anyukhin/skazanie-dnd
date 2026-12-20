import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, figures] } = await compileClientModules(['src/actor-models.ts', 'src/astohan-enemy-figures.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const groups = {
  elemental: ['fire-elemental', 'earth-elemental', 'xorn'],
  fiend: ['maw-demon', 'lesser-demon', 'dretch', 'sahuagin-warrior'],
  undead: ['ogre-zombie'],
  humanoid: ['kobold'],
  construct: ['animated-armor', 'helmed-horror'],
  beast: ['hippopotamus'],
  plant: ['awakened-tree', 'violet-fungus'],
  ooze: ['black-pudding', 'gelatinous-cube', 'ochre-jelly'],
  monstrosity: ['mimic'],
}
const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url)))
const names = new Map([
  ...read('../data/compendia/dnd_5e_2014/monsters.json').monsters.map(m => [m.id.split(':').at(-1), m.name_ru]),
  ...Object.entries(read('../rust/crates/sk-encounters/src/srd_5_2_1_monsters.json')).map(([id, m]) => [id.split(':').at(-1), m.name]),
  ['maw-demon', 'Пастный демон'], ['lesser-demon', 'Малый демон'], ['dretch', 'Дретч'],
])

test('новые виды встреч и призывов используют собственную геометрию, анимацию и открытые названия', async () => {
  for (const [archetype, species] of Object.entries(groups)) for (const slug of species) {
    const actor = {
      id: 'opaque', label: names.get(slug) + ' №2', kind: 'enemy', archetype,
      appearance: { version: 2, profile: 'warrior', equipment: 'unknown', loadout: {} },
    }
    const key = 'astohan-figure-' + slug
    assert.equal(models.resolveModelProfile(actor, manifest).key, key, slug)
    const english = { ...actor, label: slug.replaceAll('-', ' ') + ' 4', kind: 'summon' }
    assert.equal(models.resolveModelProfile(english, manifest).key, key, slug)
    assert.equal(figures.campaignEnemySlug({ ...actor, id: slug, label: 'Неизвестный' }), null)
    const model = await models.createActorModel(actor, { manifest })
    try {
      assert.equal(model.source, 'procedural')
      assert.equal(model.getObjectByName('procedural-body'), undefined, slug)
      const joints = []
      model.traverse(node => { if (node.isGroup && node.name.startsWith('rig-')) joints.push(node) })
      const state = () => joints.map(node => node.matrix.toArray())
      const frame = (pose, t) => {
        model.setPose(pose, t)
        model.updateMatrixWorld(true)
        const box = new Box3().setFromObject(model, true)
        assert.ok(box.getSize(new Vector3()).toArray().every(n => Number.isFinite(n) && n > .01), slug)
        return box
      }
      for (const pose of ['idle', 'walk', 'attack', 'hit']) {
        frame(pose, 0)
        const start = state()
        frame(pose, .38)
        assert.notDeepEqual(state(), start, slug + '/' + pose)
      }
      frame('attack', .62)
      const attacking = state()
      assert.ok(Math.abs(frame('death', 1).min.y) < .02, slug + '/death')
      frame('attack', .62)
      assert.deepEqual(state(), attacking, slug + '/replay')
    } finally { model.dispose() }
  }
})

test('одно имя морского змея различается по открытому типу, скрытые данные не меняют выбор', () => {
  const pick = archetype => figures.campaignEnemySlug({ kind: 'enemy', label: 'Морской змей 1', archetype })
  assert.equal(pick('beast'), 'sea-serpent')
  assert.equal(pick('elemental'), 'lake-serpent')
  assert.equal(pick('humanoid'), null)
})
