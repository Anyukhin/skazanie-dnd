import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [models] } = await compileClientModules(['src/actor-models.ts'])
const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const actor = {
  id: 'enemy-chuul-1', label: 'Чууль', kind: 'enemy', archetype: 'aberration',
  appearance: { version: 2, profile: 'warrior', equipment: 'unknown', loadout: {} },
}

test('открытый Чууль из Озера получает свою фигуру при общем профиле воина', () => {
  const select = changes => models.resolveModelProfile({ ...actor, ...changes }, manifest).key
  assert.equal(select({}), 'astohan-figure-chuul')
  assert.equal(select({ id: 'opaque', label: 'Чууль 2' }), 'astohan-figure-chuul')
  assert.notEqual(select({ label: 'Путник' }), 'astohan-figure-chuul')
  assert.notEqual(select({ archetype: 'humanoid' }), 'astohan-figure-chuul')
})

test('Чууль остаётся на опоре в пределах 2×2, переступает по диагонали и смыкает клешню в выпаде', async t => {
  const height = models.actorModelHeight(actor, 2, manifest)
  const model = await models.createActorModel(actor, { manifest, height })
  t.after(() => model.dispose())
  assert.equal(model.source, 'procedural')
  assert.equal(model.walkCycle, true)
  const joint = name => model.getObjectByName('rig-' + name)
  const position = name => joint(name).getWorldPosition(new Vector3())
  for (const pose of ['idle', 'walk', 'attack', 'ranged-attack', 'hit', 'cast', 'death', 'prone', 'unconscious', 'surrendered', 'fled', 'spawn']) {
    for (let frame = 0; frame <= 16; frame++) {
      model.setPose(pose, frame / 16)
      const { min, max } = new Box3().setFromObject(model, true)
      assert.ok(Math.abs(min.y) < .001, `${pose} ${frame} — лапы на земле`)
      assert.ok(min.x >= -1 && min.z >= -1 && max.x <= 1 && max.z <= 1, `${pose} ${frame} — в пределах основания`)
    }
  }
  model.walk(.25)
  const left = position('foot-left-front'), right = position('foot-right-front')
  assert.ok(left.y - right.y > .05)
  assert.ok(Math.abs(left.y - position('foot-right-rear').y) < .001)
  model.walk(.75)
  assert.ok(position('foot-left-front').y < position('foot-right-front').y)
  model.attack(.2)
  const raised = position('claw-right')
  const open = joint('thumb-right').rotation.x
  model.attack(.59)
  assert.ok(position('claw-right').z > raised.z + .1)
  assert.ok(joint('thumb-right').rotation.x < open - .35)
  const strike = position('claw-right')
  model.death(1)
  assert.ok(position('head').y < height * .54)
  model.attack(.59)
  assert.deepEqual(position('claw-right'), strike)
  model.setPose('idle')
  const feeler = joint('feeler-1-0').quaternion.clone()
  model.update(.2)
  assert.ok(feeler.angleTo(joint('feeler-1-0').quaternion) > .02)
})
