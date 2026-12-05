import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [creatures] } = await compileClientModules(['src/astohan-chimera-family.ts'])
const slugs = ['owlbear', 'harpy', 'manticore', 'displacer-beast', 'basilisk', 'gorgon', 'chimera', 'couatl', 'wyvern']

test('создаёт узнаваемые профили крупных чудовищ', () => {
  for (const slug of slugs) {
    const group = creatures.buildAstohanChimeraFamily(slug)
    assert.ok(group, slug)
    const bounds = new THREE.Box3().setFromObject(group, true)
    assert.ok(bounds.min.y >= -.02 && bounds.max.y > .7, slug)
    assert.ok(bounds.getSize(new THREE.Vector3()).z > .3, slug)
    const head = group.getObjectByName('rig-torso')?.getObjectByName('rig-head')
    assert.ok(head?.isGroup && head.position.z > 0, slug + ': голова впереди')
    group.traverse(node => { if (node.isMesh) assert.equal(node.userData.board3dPickable, false) })
  }
})

test('перепончатые крылья, головы химеры и жало виверны следуют своим шарнирам', () => {
  const chimera = creatures.buildAstohanChimeraFamily('chimera')
  const wyvern = creatures.buildAstohanChimeraFamily('wyvern')
  for (const group of [chimera, wyvern]) {
    const torso = group.getObjectByName('rig-torso')
    for (const side of ['left', 'right']) {
      const wing = torso.getObjectByName(`rig-wing-${side}`)
      assert.ok(wing?.isGroup && wing.getObjectByName('membrane')?.isMesh, group.name + ': ' + side)
    }
  }
  const torso = chimera.getObjectByName('rig-torso')
  assert.ok(torso.getObjectByName('rig-head').getObjectByName('dragon-skull')?.isMesh)
  assert.ok(torso.getObjectByName('rig-head-goat').getObjectByName('goat-horn')?.isMesh)
  assert.ok(torso.getObjectByName('rig-head-lion').getObjectByName('lion-mane')?.isMesh)
  assert.ok(wyvern.getObjectByName('rig-tail').getObjectByName('rig-tail-sting')?.getObjectByName('hooked-stinger')?.isMesh)
})
