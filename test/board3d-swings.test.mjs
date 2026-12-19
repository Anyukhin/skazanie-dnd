import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { addProp, createTacticalMap, serializeTacticalMap, setCell, setDoor } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [motion, client, scenes, timers, props, styles] } = await compileClientModules([
  'src/board3d-swings.ts', 'src/tactical-map-client.ts', 'src/board3d-scene.ts',
  'src/scene-swings.ts', 'src/board3d-props.ts', 'src/board-render.ts',
])

function snapshot({ door = 'closed', chest = 'closed', hidden = false, seed = 'home' } = {}) {
  const raw = createTacticalMap({ width: 3, height: 2, seed, theme: 'building' })
  for (let x = 0; x < 3; x++) for (let y = 0; y < 2; y++) {
    setCell(raw, x, y, { material: 'stone', passable: true, revealed: !hidden })
  }
  setDoor(raw, { id: 'one', x: 1, y: 0, dir: 's', state: door })
  addProp(raw, { id: 'box', assetId: 'chest', x: .5, y: .5, footprint: [{ x: 0, y: 0 }], interactive: true, state: chest })
  return client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(raw))))
}

test('быстрое закрытие идёт от последнего кадра, а не от распахнутой двери', () => {
  const swings = motion.createBoardSwings()
  const closed = snapshot()
  const open = snapshot({ door: 'open', chest: 'open' })
  swings.observe(closed, true)
  swings.observe(open, true)
  const first = scenes.createBoard3DScene(open, { liveDoors: swings.liveDoors })
  const leaf = first.group.getObjectByName('door-swing-leaf')
  const lid = first.group.getObjectByName('hinge-lid')
  try {
    swings.update(first.group, 1000, true)
    assert.ok(leaf.rotation.y === 0 && lid.rotation.x === 0)
    for (let frame = 1; frame <= 4; frame++) swings.update(first.group, 1000 + timers.DOOR_SWING_MS * frame / 10, true)
    const yaw = leaf.rotation.y
    assert.ok(yaw < -.2 && yaw > -1)
    assert.ok(lid.rotation.x < 0 && lid.rotation.x > -1)
    assert.ok(lid.getObjectByName('chest-latch').rotation.x < -.1)
    const next = snapshot({ door: 'closed', chest: 'taken' })
    swings.observe(next, true)
    const second = scenes.createBoard3DScene(next, { liveDoors: swings.liveDoors })
    try {
      swings.update(second.group, 1160, true)
      const reversed = second.group.getObjectByName('door-swing-leaf')
      assert.equal(reversed.rotation.y, yaw)
      swings.update(second.group, 1210, true)
      assert.ok(reversed.rotation.y > yaw && reversed.rotation.y < 0)
      swings.update(second.group, 1220, false)
      assert.ok(reversed.rotation.y === 0)
      assert.equal(second.group.getObjectByName('hinge-lid').rotation.x, -Math.PI / 2)
      assert.equal(swings.playing, false)
    } finally { second.dispose() }
  } finally { first.dispose() }
})

test('задержка первого кадра не прячет весь поворот', () => {
  const swings = motion.createBoardSwings()
  const open = snapshot({ door: 'open' })
  swings.observe(snapshot(), true)
  swings.observe(open, true)
  const scene = scenes.createBoard3DScene(open, { liveDoors: swings.liveDoors })
  try {
    const leaf = scene.group.getObjectByName('door-swing-leaf')
    swings.update(scene.group, 0, true)
    swings.update(scene.group, 720, true)
    assert.ok(leaf.rotation.y < 0 && leaf.rotation.y > -.5)
    for (let ms = 750; ms <= 1200; ms += 30) swings.update(scene.group, ms, true)
    assert.equal(leaf.rotation.y, leaf.userData.openYaw)
    assert.equal(swings.playing, false)
  } finally { scene.dispose() }
})

test('загрузка, отказ, туман, смена карты и запрет движения не проигрывают открытие', () => {
  const open = snapshot({ door: 'open', chest: 'open' })
  const swings = motion.createBoardSwings()
  swings.observe(open, true)
  assert.equal(swings.playing, false)
  swings.observe(snapshot({ door: 'open', chest: 'taken' }), true)
  assert.equal(swings.playing, false)
  swings.observe(snapshot({ hidden: true }), true)
  swings.observe(open, true)
  assert.equal(swings.playing, false)
  swings.observe(snapshot(), false)
  swings.observe(snapshot(), true)
  assert.equal(swings.playing, false)
  swings.observe(open, true)
  assert.equal(swings.playing, true)
  swings.observe(snapshot({ seed: 'elsewhere' }), true)
  assert.equal(swings.playing, false)
  swings.observe(snapshot({ seed: 'elsewhere', door: 'open' }), true)
  swings.observe(snapshot({ seed: 'elsewhere', door: 'broken' }), true)
  assert.equal(swings.playing, false)
})

test('у шкафа две неподвижные оси, наружу поворачиваются только дверцы', () => {
  const library = props.createEnvironmentModels(styles.DEFAULT_BOARD_PALETTE)
  try {
    for (const assetId of ['wardrobe', 'cupboard']) {
      const object = library.create({ ...snapshot().props[0], assetId, rotation: 90 })
      const pair = props.containerLidOf(object)
      const left = pair.getObjectByName('wardrobe-door-left')
      const right = pair.getObjectByName('wardrobe-door-right')
      const origin = left.getWorldPosition(new THREE.Vector3())
      props.poseContainer(pair, .4)
      assert.ok(-left.rotation.y > right.rotation.y && right.rotation.y > 0)
      props.poseContainer(pair, 1)
      assert.equal(left.rotation.y, -right.rotation.y)
      assert.ok(origin.distanceTo(left.getWorldPosition(new THREE.Vector3())) < 1e-6)
      assert.deepEqual(pair.rotation.toArray().slice(0, 3), [0, 0, 0])
    }
  } finally { library.dispose() }
})
test('Опрокидывание меняет позу и границу выбора только после подтверждения видимого предмета', () => {
  const swings = motion.createBoardSwings()
  const toppled = snapshot({ chest: 'toppled' })
  // Оставляем осмотр доступным после падения, как у обстановки галереи.
  toppled.props[0].interactive = true
  swings.observe(snapshot(), true)
  swings.observe(toppled, true)
  assert.deepEqual([...swings.fallingProps], ['box'])
  const scene = scenes.createBoard3DScene(toppled, { fallingProps: swings.fallingProps })
  const box = scene.group.getObjectByName('prop:box')
  const target = scene.getPropPickTargets().find(item => item.propId === 'box')
  const angle = () => Math.hypot(box.rotation.x, box.rotation.z)
  try {
    swings.update(scene.group, 0, true)
    assert.equal(angle(), 0)
    swings.update(scene.group, 1900, true)
    assert.ok(angle() > 0 && angle() < .1, 'задержка сборки не прячет движение')
    for (let ms = 1960; ms <= 2800; ms += 60) {
      swings.update(scene.group, ms, true)
      const bounds = new THREE.Box3().setFromObject(box)
      assert.ok(bounds.equals(target.bounds), 'наведение следует за положением модели')
      assert.ok(bounds.min.y > -.001, 'предмет не ушёл под пол')
    }
    assert.equal(angle(), Math.PI / 2)
    assert.equal(swings.playing, false)
    swings.observe(toppled, true)
    assert.equal(swings.playing, false, 'повтор проекции')
    for (const before of [snapshot({ hidden: true }), snapshot({ seed: 'other' })]) {
      swings.observe(before, true)
      swings.observe(toppled, true)
      assert.equal(swings.playing, false, 'первый видимый снимок')
    }
    swings.observe(snapshot(), true)
    swings.observe(toppled, false)
    assert.equal(swings.playing, false, 'движение отключено')
  } finally { scene.dispose() }
})
