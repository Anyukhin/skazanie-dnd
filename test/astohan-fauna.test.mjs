import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, enemies] } = await compileClientModules(['src/actor-models.ts', 'src/astohan-enemy-figures.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const groups = [
  ['scorpion', 'giant-fire-beetle', 'giant-centipede', 'giant-wolf-spider', 'jackal', 'hyena', 'hell-hound'],
  ['giant-spider', 'giant-scorpion', 'tiger', 'brown-bear', 'dire-wolf', 'giant-boar', 'lion',
    'young-brass-dragon', 'young-white-dragon', 'lake-serpent', 'giant-elk'],
  ['mammoth', 'ankylosaurus', 'giant-crocodile', 'sea-serpent'],
]

function build(slug, side) {
  const [label, archetype] = enemies.campaignEnemySpecies[slug]
  const actor = { id: 'opaque', kind: 'enemy', label: label + ' 2', archetype }
  const height = models.actorModelHeight(actor, side, manifest)
  return models.createProceduralActorModel(actor, manifest, height)
}

test('звери двух каталогов имеют отдельные фигуры, опору и соразмерный клеткам шаг', () => {
  for (const [index, slugs] of groups.entries()) for (const slug of slugs) {
    const side = index + 1
    const model = build(slug, side)
    try {
      assert.equal(model.modelKey, 'astohan-figure-' + slug)
      assert.ok(model.getObjectByName('astohan-beast:' + slug), slug)
      for (const pose of ['idle', 'walk', 'attack', 'death', 'prone', 'unconscious']) {
        for (const frame of [.25, .6, 1]) {
          model.setPose(pose, frame)
          const { min, max } = new Box3().setFromObject(model, true)
          assert.ok(Math.abs(min.y) < .002, slug + ' ' + pose + ' ' + frame)
          if (pose === 'idle' || pose === 'walk') {
            const extent = Math.max(-min.x, max.x, -min.z, max.z)
            assert.ok(extent <= side / 2 + .11, slug + ' ' + extent)
          }
        }
      }
    } finally { model.dispose() }
  }
})

test('хобот, жало, крылья, лапы и сегменты двигаются независимо и возвращаются в ту же позу', () => {
  for (const [slug, joint] of [
    ['mammoth', 'trunk-2'], ['giant-scorpion', 'sting'], ['young-white-dragon', 'wing-left'],
    ['giant-centipede', 'segment-6'], ['giant-spider', 'leg-right-1'], ['lion', 'leg-left-front'],
  ]) {
    const model = build(slug, groups.findIndex(g => g.includes(slug)) + 1)
    try {
      const part = model.getObjectByName('rig-' + joint)
      const position = () => part.getWorldPosition(new Vector3())
      model.walk(.25)
      const turn = part.quaternion.clone(), at = position()
      model.walk(.75)
      assert.ok(turn.angleTo(part.quaternion) > .01, slug)
      model.death(1)
      model.walk(.25)
      assert.deepEqual(position(), at)
    } finally { model.dispose() }
  }
})
