import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Box3, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models, figures] } = await compileClientModules(['src/actor-models.ts', 'src/astohan-enemy-figures.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const roster = [
  ['minotaur', 'Минотавр', 'monstrosity'],
  ['minotaur-of-baphomet', 'Минотавр Бафомета', 'monstrosity'],
  ['homunculus', 'Гомункул', 'construct'],
  ['lemure', 'Лемур', 'fiend'],
  ['imp', 'Бес', 'fiend'],
  ['wererat', 'Веркрыса', 'humanoid'],
  ['werewolf', 'Вервольф', 'humanoid'],
  ['succubus', 'Суккуб / Инкуб', 'fiend'],
  ['flesh-golem', 'Мясной голем', 'construct'],
  ['medusa', 'Медуза', 'monstrosity'],
  ['vrock', 'Врок', 'fiend'],
  ['drider', 'Драук', 'monstrosity'],
  ['goblin-minion', 'Гоблин-налётчик', 'humanoid'],
  ['goblin-warrior', 'Гоблин-воин', 'humanoid'],
  ['gnoll-warrior', 'Гнолл-воин', 'fiend'],
]

test('вид чудовища определяется по открытым данным, а скрытый идентификатор не снимает маскировку', () => {
  for (const [slug, label, archetype] of roster) {
    const actor = { kind: 'enemy', label: label + ' № 2', archetype, id: 'enemy-' + slug }
    assert.equal(figures.campaignEnemySlug(actor), slug)
    assert.equal(figures.campaignEnemySlug({ ...actor, label: 'Существо' }), null)
    assert.equal(figures.campaignEnemySlug({ ...actor, archetype: 'celestial' }), null)
  }
})

test('у чудовищ собственные сетки, воспроизводимые позы и опора при падении', async () => {
  const forms = new Set()
  for (const [slug, label, archetype] of roster) {
    const input = { kind: 'enemy', id: 'opaque', label, archetype }
    const model = await models.createActorModel(input, { manifest })
    try {
      assert.equal(model.modelKey, 'astohan-figure-' + slug)
      assert.ok(model.getObjectByName(slug), label)
      const joints = []
      const shape = []
      model.traverseVisible(node => {
        if (node.isGroup && node.name.startsWith('rig-')) joints.push(node)
        if (node.isMesh) shape.push(node.geometry.attributes.position.count)
      })
      assert.ok(shape.length && shape.length < 32, label)
      forms.add(shape.sort((a, b) => a - b).join(','))
      if (slug === 'drider') assert.equal(joints.filter(j => j.name.startsWith('rig-leg-')).length, 8)
      const rotations = () => joints.map(j => j.quaternion.toArray())
      const bounds = () => new Box3().setFromObject(model, true)
      for (const pose of ['idle', 'walk', 'attack', 'cast', 'hit', 'death']) {
        model.setPose(pose, 0)
        const start = rotations()
        model.setPose(pose, .31)
        assert.notDeepEqual(rotations(), start, label + ' ' + pose)
        const size = bounds().getSize(new Vector3())
        assert.ok(size.toArray().every(v => v > .02 && v < 5), label + ' ' + pose + ' ' + size.toArray())
      }
      model.setPose('attack', .53)
      const strike = rotations()
      model.setPose('death', 1)
      assert.ok(Math.abs(bounds().min.y) < .02, label)
      model.setPose('attack', .53)
      assert.deepEqual(rotations(), strike, label)
    } finally { model.dispose() }
  }
  assert.equal(forms.size, roster.length)
})
