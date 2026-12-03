import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [giants] } = await compileClientModules(['src/astohan-giants.ts'])
const features = {
  ogre: [['head', 'giant-tusk'], ['rightForearm', 'greatclub-heartwood']],
  troll: [['head', 'troll-hooked-nose'], ['rightForearm', 'troll-talon']],
  'hill-giant': [['head', 'giant-beard'], ['rightForearm', 'greatclub-broken-branch']],
  ettin: [['head-left', 'giant-eye'], ['head-right', 'giant-eye'], ['leftForearm', 'ettin-morningstar'], ['rightForearm', 'ettin-axe-head']],
  cyclops: [['head', 'cyclops-brow-band-center'], ['rightForearm', 'greatclub-heartwood']],
  'air-elemental': [['head', 'air-white-eye'], ['swirl-0', 'air-spiral']],
  'water-elemental': [['head', 'water-eye'], ['leftArm', 'water-wave-foam']],
  'awakened-shrub': [['head', 'shrub-crown'], ['leftLeg', 'shrub-root-foot']],
}

test('сюжетные великаны и элементали получают самостоятельные силуэты', () => {
  for (const [slug, parts] of Object.entries(features)) {
    const root = giants.buildAstohanGiant(slug)
    assert.ok(root, slug)
    const bounds = new Box3().setFromObject(root, true)
    const size = bounds.getSize(new Vector3())
    assert.ok(size.y > .65 && bounds.min.y >= -.01, `${slug}: нижняя точка стоит на y=0`)
    const torso = root.getObjectByName('rig-torso')
    assert.ok(torso?.isGroup, `${slug}: туловище`)
    for (const [joint, part] of parts) {
      const pivot = torso.getObjectByName(`rig-${joint}`)
      assert.ok(pivot?.isGroup && pivot.getObjectByName(part)?.isMesh, `${slug}: ${part} следует за ${joint}`)
    }
    root.traverse(object => { if (object.isMesh) assert.equal(object.userData.board3dPickable, false, `${slug}: деталь не должна перехватывать выбор`) })
    if (!slug.endsWith('elemental') && slug !== 'awakened-shrub') {
      const eyes = root.getObjectsByProperty('name', 'giant-eye')
      assert.equal(eyes.length, slug === 'ettin' ? 4 : slug === 'cyclops' ? 1 : 2)
      assert.ok(eyes.every(eye => eye.position.z > 0), `${slug}: глаза обращены вперёд`)
    }
  }
})

test('тяжёлые формы сохраняют порядок размеров', () => {
  const bounds = slug => {
    const root = giants.buildAstohanGiant(slug)
    return new Box3().setFromObject(root, true).getSize(new Vector3())
  }
  assert.ok(bounds('hill-giant').y > bounds('ogre').y)
  assert.ok(bounds('ettin').y > bounds('ogre').y)
  assert.ok(bounds('water-elemental').x > .6)
})
