import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'
import * as THREE from 'three'

const { modules: [figures] } = await compileClientModules(['src/astohan-raider-figures.ts'])

test('У гнолла без локального GLB укороченная морда, нос и челюсть остаются вместе', () => {
  const model = figures.buildAstohanRaider('gnoll')
  model.updateMatrixWorld(true)
  const head = model.getObjectByName('rig-head')
  const inHead = name => head.worldToLocal(model.getObjectByName('astohan-raider-' + name).getWorldPosition(new THREE.Vector3()))
  const snout = inHead('nose')
  assert.ok(snout.z > .20 && snout.z < .28)
  assert.ok(Math.abs(snout.z - inHead('lower-jaw').z) < .11)
  assert.equal(model.getObjectByName('rig-jaw').parent, head)
})

test('разбойники, ветераны и берсерки носят костюм на костях', () => {
  for (const slug of ['bandit', 'bandit-captain', 'veteran', 'berserker']) {
    const root = new THREE.Group()
    const torso = new THREE.Group(); torso.name = 'spine_03'
    const head = new THREE.Group(); head.name = 'Head'
    root.add(torso, head)
    figures.decorateRaider(root, slug)
    assert.ok(torso.getObjectByName('astohan-raider-belt')?.isMesh, slug + ': пояс следует за туловищем')
    assert.ok(head.getObjectByName('astohan-raider-headwear')?.isMesh, slug + ': головной убор следует за головой')
    root.traverse(node => { if (node.isMesh) assert.equal(node.userData.board3dPickable, false, slug) })
  }
})

test('нелюди отличаются головой и держат оружие в подвижных руках', () => {
  const features = {
    bugbear: ['pointed-ear', 'morningstar-head'],
    orc: ['broad-nose', 'axe-blade'],
    hobgoblin: ['helmet-plume', 'sword-blade'],
    gnoll: ['hyena-muzzle', 'spearhead'],
  }
  for (const [slug, [face, weapon]] of Object.entries(features)) {
    const root = figures.buildAstohanRaider(slug)
    assert.ok(root, slug)
    const bounds = new THREE.Box3().setFromObject(root, true)
    const size = bounds.getSize(new THREE.Vector3())
    assert.ok(size.y > 1 && size.x > .4 && size.z > .3, slug)
    assert.ok(Math.abs(bounds.min.y) < .01, slug + ': ноги у пола')
    const torso = root.getObjectByName('rig-torso')
    const head = torso?.getObjectByName('rig-head')
    assert.ok(head?.isGroup && head.getObjectByName('astohan-raider-' + face)?.isMesh, slug + ': характерное лицо')
    assert.ok(head.getObjectByName('astohan-raider-eye')?.position.z > 0, slug + ': взгляд вперёд')
    const grip = torso.getObjectByName('rig-rightArm')?.getObjectByName('rig-rightForearm')
    assert.ok(grip?.isGroup && grip.getObjectByName('astohan-raider-' + weapon)?.isMesh, slug + ': оружие следует за рукой')
  }
})
