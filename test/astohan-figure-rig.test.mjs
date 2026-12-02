import assert from 'node:assert/strict'
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [rig] } = await compileClientModules(['src/astohan-figure-rig.ts'])

test('склейка частей фигуры сохраняет roughness и metalness разных поверхностей', () => {
  const figure = new Group()
  const torso = new Group()
  torso.name = 'rig-torso'
  figure.add(torso)
  const cloth = new Mesh(new BoxGeometry(.2, .2, .2), new MeshStandardMaterial({ color: '#8b6b55', roughness: .9, metalness: 0 }))
  const steel = new Mesh(new BoxGeometry(.2, .2, .2), new MeshStandardMaterial({ color: '#8b6b55', roughness: .22, metalness: .78 }))
  steel.position.x = .25
  torso.add(cloth, steel)

  rig.prepareAstohanFigureRig(figure, figure)

  const surfaces = torso.children.filter((object) => object.isMesh).map((object) => object.material)
  assert.equal(surfaces.length, 2)
  assert.deepEqual(surfaces.map((surface) => [surface.roughness, surface.metalness]).sort(), [[.22, .78], [.9, 0]])
  figure.traverse((object) => {
    if (!object.isMesh) return
    object.geometry.dispose()
    object.material.dispose()
  })
})
