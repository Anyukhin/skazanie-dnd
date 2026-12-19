import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, Raycaster, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [enemies, summons] } = await compileClientModules([
  'src/astohan-enemy-figures.ts', 'src/astohan-summon-figures.ts',
])
const creature = slug => enemies.buildCampaignEnemy('astohan-figure-' + slug)

test('глаза зверей и фамильяров различаются формой и остаются видимы из своих орбит', () => {
  const proportions = new Set()
  for (const slug of ['tiger', 'giant-elk', 'giant-crocodile', 'familiars', 'ghast', 'wight']) {
    const figure = slug === 'familiars' ? summons.buildCampaignSummon('astohan-summon-familiars') : creature(slug)
    figure.updateMatrixWorld(true)
    const eyes = figure.getObjectsByProperty('name', 'eye-glint')
    assert.equal(eyes.length, slug === 'familiars' ? 6 : 2, slug)
    const eye = eyes[0]
    eye.geometry.computeBoundingBox()
    const size = eye.geometry.boundingBox.getSize(new Vector3())
    proportions.add((size.y / size.x).toFixed(2))
    for (const lens of eyes) {
      // Проверяем лучом через центр. При замене черепа зрачок мог оказаться под кожей.
      const outward = lens.getWorldDirection(new Vector3())
      const front = lens.getWorldPosition(new Vector3()).addScaledVector(outward, .6)
      const ray = new Raycaster(front, outward.negate())
      assert.equal(ray.intersectObject(lens.parent, true)[0]?.object === lens, true, slug)
    }
  }
  assert.equal(proportions.size, 6, 'разные очертания век, включая сову и копытное')
})

test('при укусе крокодила нижние зубы следуют за челюстью, верхние остаются на черепе', () => {
  const model = creature('giant-crocodile')
  const head = model.getObjectByName('rig-head')
  const jaw = head.getObjectByName('rig-jaw')
  const samples = [head, jaw].map(part => part.children.filter(mesh => mesh.name === 'crocodile-tooth'))
  const bounds = mesh => new Box3().setFromObject(mesh, true)
  const tips = samples.map(teeth => {
    assert.ok(teeth.length > 10)
    const nearNose = teeth.sort((a,b) => bounds(b).max.z - bounds(a).max.z)[0]
    return nearNose
  })
  model.updateMatrixWorld(true)
  const [upper, lower] = tips.map(mesh => bounds(mesh).min.y)
  jaw.rotation.x += .46
  model.updateMatrixWorld(true)
  assert.equal(bounds(tips[0]).min.y, upper)
  assert.ok(bounds(tips[1]).min.y < lower - .25)
})

test('у студня и слизи есть прозрачная оболочка без записи в буфер глубины и опора на полу', () => {
  for (const slug of ['ochre-jelly', 'black-pudding']) {
    const root = creature(slug)
    const membrane = root.getObjectByName('ooze-membrane')
    assert.equal(membrane.material.transparent, true)
    assert.equal(membrane.material.depthWrite, false)
    assert.ok(membrane.material.opacity > 0 && membrane.material.opacity < 1)
    assert.ok(Math.abs(new Box3().setFromObject(root, true).min.y) < .002)
  }
})
