import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ charge, palm }] } = await compileClientModules(['src/spell-hand.ts'])
const light = effect => effect.group.children.find(node => node.isPointLight)

test('Обычный заряд принимает цвет подсказки, тёмное ядро остаётся только у Круга смерти', () => {
  const ordinary = charge('light')
  const tinted = charge('cure-wounds', '#39d69d')
  const shadow = charge('circle-of-death')
  assert.notEqual(light(ordinary).color.getHex(), light(shadow).color.getHex())
  assert.equal(light(tinted).color.getHex(), 0x39d69d)
  assert.equal(ordinary.group.children[0].material.blending, T.AdditiveBlending)
  assert.equal(shadow.group.children[0].material.blending, T.NormalBlending)
  for (const effect of [ordinary, tinted, shadow]) effect.dispose()
})

test('Масштаб доски сохраняет смещение от кисти, радиус и освещённость заряда', () => {
  const root = new T.Group(), wrist = new T.Bone()
  wrist.name = 'hand_r'
  root.add(wrist)
  wrist.position.set(.35, 1, .2)
  const scale = 1 / 1.524
  const world = charge('fireball')
  const board = charge('fireball', undefined, scale)
  world.update(.7)
  board.update(.7)
  const position = palm(root, new T.Vector3())
  root.scale.setScalar(scale)
  const target = palm(root, new T.Vector3(), scale)
  assert.ok(target.distanceTo(position.multiplyScalar(scale)) < 1e-8)
  assert.equal(board.group.scale.x, scale)
  assert.equal(light(board).distance, light(world).distance * scale)
  assert.ok(Math.abs(light(board).intensity - light(world).intensity * scale ** 2) < 1e-8)
  board.dispose()
  world.dispose()
})
