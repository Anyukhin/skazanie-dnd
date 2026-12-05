import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [undead] } = await compileClientModules(['src/astohan-undead.ts'])
const profiles = {
  'crawling-claw': [['torso', 'claw-palm'], ['finger-0', 'claw-tip-0']],
  flameskull: [['head', 'flameskull-cranium'], ['flame-0', 'flame-tongue-0']],
  specter: [['tail-tip', 'ghost-tail'], ['head', 'ghost-face']],
  banshee: [['hem-left', 'ghost-tail'], ['head', 'ghost-face']],
  mummy: [['torso', 'mummy-bandage-0'], ['head', 'mummy-veil']],
  ghoul: [['torso', 'ghoul-torso'], ['rightForearm', 'ghoul-claw-1']],
  ghast: [['torso', 'ghast-spine'], ['rightForearm', 'ghoul-claw-1']],
  wight: [['torso', 'wight-cloak'], ['rightForearm', 'wight-blade']],
  'vampire-spawn': [['torso', 'vampire-flared-collar'], ['head', 'vampire-fang']],
  zombie: [['torso', 'zombie-torn-lapels'], ['jaw', 'zombie-slack-jaw']],
  'minotaur-skeleton': [['head', 'minotaur-horn-1'], ['rightForearm', 'minotaur-axe-head']],
}

test('особая нежить получает различимый силуэт в пределах миниатюры', () => {
  for (const [slug, parts] of Object.entries(profiles)) {
    const group = undead.buildAstohanUndead(slug)
    assert.ok(group, slug)
    for (const [joint, part] of parts) {
      const pivot = group.getObjectByName(`rig-${joint}`)
      assert.ok(pivot?.isGroup && pivot.getObjectByName(part)?.isMesh, `${slug}: ${part} следует за ${joint}`)
    }
    const bounds = new THREE.Box3().setFromObject(group, true)
    const size = bounds.getSize(new THREE.Vector3())
    assert.ok(size.x > .1 && size.z > .1 && size.y > .03, slug + ': размеры фигуры')
    assert.ok(Number.isFinite(size.x + size.y + size.z), slug + ': конечные размеры')
    assert.ok(bounds.min.y >= -.02, slug + ': фигура над полом')
    if (slug !== 'crawling-claw') {
      const head = group.getObjectByName('rig-head')
      const eye = head?.getObjectByName(slug === 'zombie' ? 'zombie-clouded-eye' : 'eye-glint')
      assert.ok(eye?.position.z > 0, slug + ': взгляд вперёд')
    }
  }
})

test('обычный skeleton остаётся штатным GLB профилем', () => {
  assert.equal(undead.buildAstohanUndead('skeleton'), null)
})
