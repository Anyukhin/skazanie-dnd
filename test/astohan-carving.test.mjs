import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [actors, enemies] } = await compileClientModules(['src/actor-models.ts', 'src/astohan-enemy-figures.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
// Количество видимых сеток в исходных моделях после сборки по суставам.
const batches = {
  banshee: 11, specter: 9, ghost: 9, flameskull: 9, 'crawling-claw': 6,
  ghoul: 10, ghast: 10, zombie: 9, mummy: 9, wight: 9, 'vampire-spawn': 10, 'minotaur-skeleton': 11,
  ogre: 9, 'hill-giant': 8, cyclops: 8, ettin: 9, troll: 9,
  'awakened-shrub': 6, 'air-elemental': 7, 'water-elemental': 5,
  chimera: 10, wyvern: 9, couatl: 6, manticore: 10, harpy: 8,
  basilisk: 10, gorgon: 8, owlbear: 7, 'displacer-beast': 10,
  'barbed-devil': 10, orc: 9, bugbear: 9, hobgoblin: 8, gnoll: 10,
}

test('объёмные детали движутся на штатных суставах и не увеличивают число сеток', async () => {
  for (const [slug, limit] of Object.entries(batches)) {
    const [label, archetype] = enemies.campaignEnemySpecies[slug]
    const actor = await actors.createActorModel({ id: 'public', label, archetype, kind: 'enemy' }, { manifest })
    try {
      assert.equal(actor.modelKey, 'astohan-figure-' + slug)
      const meshes = []
      actor.traverseVisible(node => { if (node.isMesh) meshes.push(node) })
      assert.ok(meshes.length <= limit, slug + ' — число сеток ' + meshes.length)
      assert.ok(meshes.some(mesh => mesh.material.map?.isDataTexture), slug + ' — сохранение фактуры')
      const decorated = meshes.filter(mesh => mesh.userData.partNames?.includes('carved-detail'))
      assert.ok(decorated.length, slug + ' — детали в основной сетке')
      for (const mesh of decorated) {
        assert.match(mesh.parent.name, /^rig-/, slug)
        assert.ok(mesh.geometry.getAttribute('uv'), slug)
      }
      const frame = () => {
        actor.updateMatrixWorld(true)
        return decorated.map(mesh => mesh.matrixWorld.toArray())
      }
      actor.setPose('attack', .59)
      const attack = frame()
      actor.setPose('walk', .26)
      assert.notDeepEqual(frame(), attack, slug)
      actor.setPose('death', 1)
      assert.ok(Math.abs(new Box3().setFromObject(actor, true).min.y) < .02, slug + ' — пол')
      actor.setPose('attack', .59)
      assert.deepEqual(frame(), attack, slug + ' — повтор удара')
    } finally { actor.dispose() }
  }
})
