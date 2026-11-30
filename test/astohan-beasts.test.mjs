import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [beasts] } = await compileClientModules(['src/astohan-beasts.ts'])

const slugs = ['brown-bear', 'giant-boar', 'lion', 'hyena', 'jackal', 'dire-wolf', 'hell-hound']

test('кампания получает отдельные звериные силуэты для семи нужных статблоков', () => {
  for (const slug of slugs) {
    const model = beasts.buildAstohanBeast(slug)
    assert.ok(model, slug)
    assert.equal(model.userData.astohanBeastSlug, slug)
    const bounds = new THREE.Box3().setFromObject(model, true)
    const size = bounds.getSize(new THREE.Vector3())
    assert.ok(size.x > .35 && size.z > .55 && size.y > .5, slug)
    assert.ok(bounds.min.y >= -.001, slug + ': лапы не должны проваливаться')
    const torso = model.getObjectByName('rig-torso')
    assert.ok(torso?.isGroup, slug + ': туловище')
    const head = torso.getObjectByName('rig-head')
    assert.ok(head?.isGroup && head.position.z > 0, slug + ': голова впереди')
    assert.ok(head.getObjectByName('rig-jaw')?.isGroup, slug + ': подвижная челюсть')
    for (const side of ['left', 'right']) {
      const front = torso.getObjectByName(`rig-leg-${side}-front`)
      const rear = torso.getObjectByName(`rig-leg-${side}-rear`)
      assert.ok(front?.isGroup && rear?.isGroup && front.position.z > rear.position.z, slug + ': передняя и задняя лапы')
    }
  }
})

test('особые признаки животных следуют подвижным частям тела', () => {
  const bear = beasts.buildAstohanBeast('brown-bear')
  const boar = beasts.buildAstohanBeast('giant-boar')
  const lion = beasts.buildAstohanBeast('lion')
  const hell = beasts.buildAstohanBeast('hell-hound')
  assert.equal(bear.getObjectByName('rig-head').getObjectsByProperty('name', 'rounded-ear').length, 2)
  assert.ok(bear.getObjectByName('rig-tail')?.isGroup)
  assert.equal(boar.getObjectByName('rig-jaw').getObjectsByProperty('name', 'tusk').length, 2)
  assert.ok(lion.getObjectByName('rig-head').getObjectByName('mane')?.isMesh)
  assert.ok(hell.getObjectByName('rig-torso').getObjectByName('ember-spine')?.isMesh)
  assert.equal(beasts.buildAstohanBeast('wolf'), null)
})
