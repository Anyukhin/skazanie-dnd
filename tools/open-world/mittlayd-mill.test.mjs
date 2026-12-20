import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Group } from 'three'
import { millDrive, millMechanism, startMilling, furnishMill } from './mittlayd-mill.ts'

test('Порыв ускоряет лопасти и помол. Повторная подача не сбрасывает текущую пробу', () => {
  const calm = millDrive(), storm = millDrive()
  const first = calm.feed()
  storm.feed()
  const a = calm.advance(4, 0), b = storm.advance(4, 1)
  assert.ok(b.wind > a.wind && b.progress > a.progress && b.angle < a.angle)
  assert.notEqual(calm.feed(), first)
  assert.equal(calm.advance(4, 0).progress, 1)
  assert.equal(calm.feed(), first)
})

test('Пауза сохраняет пробу, а запуск из поручения не останавливает бегун', () => {
  const drive = millDrive()
  assert.equal(drive.action, 'Подать зерно')
  drive.feed('toggle')
  const half = drive.advance(4, 0)
  assert.equal(drive.action, 'Остановить · Помол 50%')
  drive.feed()
  assert.equal(drive.advance(0, 0).phase, 'running')
  assert.match(drive.feed('toggle'), /остановлен/)
  assert.equal(drive.action, 'Продолжить · Помол 50%')
  const paused = drive.advance(20, 1)
  assert.ok(paused.wind > 0)
  assert.equal(paused.progress, half.progress)
  assert.equal(paused.angle, half.angle)
  assert.match(drive.feed('toggle'), /снова вращается/)
  const ready = drive.advance(4, 0)
  assert.equal(ready.progress, 1)
  assert.equal(drive.advance(10, 1).angle, ready.angle)
  assert.equal(drive.action, 'Повторить помол · Мука готова')
  drive.feed('toggle')
  assert.equal(drive.advance(0, 1).progress, 0)
  assert.equal(drive.action, 'Остановить · Помол 0%')
})

test('В экспортированной мельнице движется бегун, подача сменяется готовой порцией', async () => {
  const bytes = readFileSync(new URL('./city-props/mittlayd-mill.glb', import.meta.url))
  const asset = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
  const root = new Group(), model = new Group()
  for (const { name, mesh } of asset.nodes) {
    assert.ok(asset.meshes[mesh].primitives.length)
    const child = new Group()
    child.name = name
    model.add(child)
  }
  const part = name => root.getObjectByName(name)
  let loads = 0
  const tick = millMechanism(root, async () => { loads++; return model })
  tick(.1, 0, 900)
  assert.equal(loads, 0)
  tick(.1, 0, 400)
  await Promise.resolve()
  const props = [{ key:'detail_millstone' }, { key:'detail_flour_bin' }]
  furnishMill(props)
  const stone = props[0].info
  tick(.1, 0, 9)
  assert.ok(!part('MillFlour').visible && !part('MillGrain').visible)
  assert.equal(stone.action, 'Подать зерно')
  startMilling('toggle')
  tick(.1, 0, 9)
  assert.ok(part('MillFall').visible && !part('MillStream').visible)
  const before = part('MillRunner').rotation.y
  tick(3, 0, 9)
  assert.ok(part('MillRunner').rotation.y < before)
  assert.equal(part('MillBed').rotation.y, 0)
  assert.ok(part('MillStream').visible && part('MillFlour').scale.y < 1)
  const level = part('MillFlour').scale.y
  startMilling('toggle')
  tick(8, 1, 9)
  assert.match(stone.action, /Продолжить/)
  assert.ok(!part('MillStream').visible && !part('MillFall').visible)
  assert.ok(part('MillGrain').visible && part('MillFlour').visible)
  assert.equal(part('MillFlour').scale.y, level)
  startMilling('toggle')
  tick(5, 0, 9)
  assert.match(stone.action, /Мука готова/)
  assert.ok(!part('MillFall').visible && !part('MillStream').visible)
  assert.equal(part('MillFlour').scale.y, 1)
  tick(.1, 0, 400)
  assert.equal(model.visible, false)
  assert.equal(loads, 1)
})

test('Прилавок и жернов сохраняют прежние препятствия на полу', () => {
  const props = [
    { key:'detail_millstone', x:-2.4, z:-2.23, y:0, w:1.8, d:1.8 },
    { key:'detail_flour_bin', x:-2.4, z:2.4, y:0, w:1.52, d:1.4 },
    { key:'detail_shop_counter', x:2.15, z:.48, y:0, w:2.26, d:.95 },
  ]
  const floor = () => props.filter(p => p.y === 0).map(({ info, ...p }) => p)
  const before = floor()
  furnishMill(props)
  assert.deepEqual(floor(), before)
  assert.deepEqual(props.filter(p => p.info?.mill).map(p => p.key), ['detail_millstone'])
})
