import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [figures, summons, models] } = await compileClientModules([
  'src/astohan-actor-figures.ts',
  'src/astohan-summon-figures.ts',
  'src/actor-models.ts',
])

const json = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
const overrides = json('data/dndsu-spell-mechanics-overrides.json').spells
const manifest = json('public/assets/models/manifest.json')
const allies = []
for (const spell of json('data/dndsu-spells-0-6.json').spells) {
  const rules = overrides[spell.id] ?? {}
  if ((rules.kind ?? spell.kind) !== 'summon') continue
  // Враждебные демоны приходят через enemies и проверяются вместе с бестиарием.
  if (rules.mechanics2014?.summonByRoll) continue
  const name = (rules.mechanics2014?.summon ?? rules.summon ?? spell).name
  allies.push({ sourceSpellId: spell.id, name })
}

test('бестиарий и карта выбирают одни и те же фигурки союзных призывов', () => {
  assert.equal(allies.length, 24)
  const keys = new Set()
  for (const card of allies) {
    const key = figures.summonModelKey(card)
    assert.ok(summons.isCampaignSummonKey(key), card.sourceSpellId)
    assert.equal(figures.summonModelKey({ name: card.name + ' 2 · Волк' }), key)
    assert.equal(figures.summonModelKey({ ...card, name: card.name + ' 1 · Магический глаз' }), key)
    assert.equal(figures.summonModelKey({ name: card.sourceSpellId }), key)
    assert.equal(keys.has(key), false, key)
    keys.add(key)
  }
  assert.equal(figures.summonModelKey({ name: 'Неизвестный · Лев', id: 'summon-fey' }), undefined)
  assert.equal(figures.summonModelKey({ name: 'Summon unknown' }), undefined)
  assert.equal(figures.summonModelKey({ name: 'Королева · Лев' }), undefined)
  assert.equal(figures.publicShapeModelKey({ name: 'Медведь-оборотень' }), undefined)
  assert.equal(summons.buildCampaignSummon('astohan-summon-constructor'), null)
  const lesser = summons.buildCampaignSummon('astohan-summon-lesser-demon')
  assert.ok(lesser.getObjectByName('rig-jaw'))
})

test('геометрия призывов различается, суставы движутся, ресурсы освобождаются один раз', async () => {
  const signatures = new Set()
  for (const card of allies) {
    const key = figures.summonModelKey(card)
    const actor = {
      id: 'opaque', label: card.name + ' · Лев', kind: 'summon', modelKey: key,
      appearance: { version: 2, profile: 'beast', equipment: 'unknown', loadout: {} },
    }
    const model = await models.createActorModel(actor, { manifest })
    const resources = new Map()
    const watch = resource => {
      if (!resource || resources.has(resource)) return
      resources.set(resource, 0)
      resource.addEventListener('dispose', () => resources.set(resource, resources.get(resource) + 1))
    }
    try {
      assert.equal(model.modelKey, key)
      assert.equal(model.source, 'procedural')
      assert.equal(model.animatedIdle, true, key)
      const group = model.getObjectByName(key)
      assert.equal(group.userData.board3dPickable, false, key)
      const joints = []
      const hash = createHash('sha256')
      group.traverse(node => {
        if (node.isGroup && node.name.startsWith('rig-')) joints.push(node)
        if (!node.isMesh) return
        assert.equal(node.userData.board3dPickable, false, key)
        hash.update(node.geometry.attributes.position.array)
        watch(node.geometry)
        watch(node.material)
        watch(node.material.map)
      })
      const signature = hash.digest('hex')
      assert.equal(signatures.has(signature), false, key)
      signatures.add(signature)
      assert.ok([...resources.keys()].some(item => item.isTexture), key)
      const frame = (pose, t) => {
        model.setPose(pose, t)
        model.updateMatrixWorld(true)
        const box = new Box3().setFromObject(model, true)
        assert.ok(box.getSize(new Vector3()).toArray().every(n => Number.isFinite(n) && n > .01), key)
        if (t === 1) assert.ok(Math.abs(box.min.y) < .02, key + '/' + pose)
        return joints.map(node => node.matrix.toArray())
      }
      for (const pose of ['idle', 'walk', 'attack', 'cast', 'hit']) {
        assert.notDeepEqual(frame(pose, 0), frame(pose, .38), key + '/' + pose)
      }
      const strike = frame('attack', .62)
      for (const pose of ['prone', 'unconscious', 'death']) frame(pose, 1)
      assert.deepEqual(frame('attack', .62), strike, key)
    } finally {
      model.dispose()
      model.dispose()
    }
    assert.ok([...resources.values()].every(count => count === 1), key)
  }
})
