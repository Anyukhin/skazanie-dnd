import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [walk, camera, mapClient] } = await compileClientModules([
  'src/exploration-walk.ts', 'src/board3d-walk.ts', 'src/tactical-map-client.ts',
], { prefix: 'exploration-walk-' })

function controls(move) {
  const cells = Array.from({ length: 64 }, (_, i) => ({ x: i % 8, y: Math.floor(i / 8), type: 'floor', revealed: true }))
  const area = mapClient.sceneTacticalMap({ cells })
  return {
    enabled: true, combat: false, ready: true, paused: false, hero: { id: 'hero', x: 2, y: 3 }, area,
    locationId: 'hall', levelIndex: 0, paths: new Map(cells.map(({ x, y }) => [`${x},${y}`, {}])), move,
  }
}

function confirm(state, route) {
  const x = Math.floor(route.x), y = Math.floor(route.y)
  state.hero = { id: 'hero', x, y }
  state.positions = { hero: { x, y, walk: { x: route.x, y: route.y } } }
}

const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, `${x} ≠ ${y}`)

test('Обе раскладки, произвольный азимут и диагональ без прибавки скорости', () => {
  for (const [key, expected] of [['ц', 'W'], ['Ф', 'A'], ['ы', 'S'], ['в', 'D'], ['у', 'E']]) {
    assert.equal(walk.walkKey({ key, code: '' }), 'Key' + expected)
    assert.equal(walk.walkKey({ key, code: 'Key' + expected }), 'Key' + expected)
  }
  const keys = new Set(['KeyW'])
  const yaw = .227
  const forward = walk.walkDirection(keys, yaw)
  close(forward.x, Math.sin(yaw))
  close(forward.y, -Math.cos(yaw))
  keys.add('KeyA')
  const diagonal = walk.walkDirection(keys, yaw)
  close(Math.hypot(diagonal.x, diagonal.y), 1)
  close(diagonal.x, Math.sin(yaw - Math.PI / 4))
  keys.add('KeyD')
  keys.add('KeyS')
  assert.equal(walk.walkDirection(keys, yaw), null)
})

test('Короткое нажатие заканчивается внутри плитки и сохраняется в проекции без автодоводки', async () => {
  const calls = []
  const state = controls(async (...args) => { calls.push(args); return { ok: true } })
  const steps = walk.createWalkMotion(() => {})
  steps.press('KeyW', 10)
  steps.release('KeyW', 74, state, .3)
  assert.equal(calls.length, 1)
  const [actor, x, y, route] = calls[0]
  assert.deepEqual([actor, x, y], ['hero', 2, 3])
  assert.deepEqual(route.from, { x: 2.5, y: 3.5 })
  close(route.x, 2.5 + walk.WALK_SPEED * .064 * Math.sin(.3))
  close(route.y, 3.5 - walk.WALK_SPEED * .064 * Math.cos(.3))
  await setImmediate()
  confirm(state, route)
  assert.deepEqual(steps.tick(700, state, 0).point, state.positions.hero.walk)
  assert.equal(steps.busy, false)
  assert.deepEqual(walk.walkPosition(state, state.hero), state.positions.hero.walk)
  assert.equal(walk.walkPosition({ ...state, combat: true }, state.hero), undefined)
  assert.equal(walk.walkPosition(state, { ...state.hero, x: 5 }), undefined)
})

test('Сетевые ответы не останавливают движение. Один запрос в полёте, изгиб и остановка передаются следующим пакетом', async () => {
  const calls = []
  let resolve
  const state = controls((id, x, y, route) => new Promise(done => { calls.push(route); resolve = done }))
  const steps = walk.createWalkMotion(() => {})
  steps.press('KeyW', 10)
  for (let t = 30; t <= 410; t += 20) {
    const { point } = steps.tick(t, state, .27)
    close(point.x, 2.5 + Math.sin(.27) * walk.WALK_SPEED * (t - 10) / 1000)
    close(point.y, 3.5 - Math.cos(.27) * walk.WALK_SPEED * (t - 10) / 1000)
  }
  assert.equal(calls.length, 1)
  state.ready = false
  steps.press('KeyD', 410)
  const last = steps.tick(460, state, .27)
  steps.release('KeyW', 460, state, .27)
  steps.release('KeyD', 460, state, .27)
  resolve({ ok: true })
  await setImmediate()
  assert.deepEqual(steps.tick(900, state, 0).point, last.point)
  assert.equal(calls.length, 1, 'ждём и ответ HTTP, и позицию из проекции')
  confirm(state, calls[0])
  state.ready = true
  assert.deepEqual(steps.tick(950, state, 0).point, last.point)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].from, state.positions.hero.walk)
  assert.equal(calls[1].via.length, 1)
  assert.equal(calls[1].x, last.point.x)
  assert.equal(calls[1].y, last.point.y)
  resolve({ ok: false })
  await setImmediate()
  assert.deepEqual(steps.tick(1000, state, 0).point, state.positions.hero.walk, 'отказ возвращает к подтверждению')
  assert.equal(steps.held, false)
})

test('Возвращение в исходную точку сохраняет промежуточный путь для сервера', () => {
  const calls = []
  const state = controls(async (...args) => { calls.push(args); return { ok: true } })
  const steps = walk.createWalkMotion(() => {})
  steps.press('KeyW', 10)
  steps.tick(100, state, 0)
  steps.tick(190, state, Math.PI)
  steps.release('KeyW', 190, state, Math.PI)
  const route = calls[0][3]
  close(route.y, route.from.y)
  assert.ok(route.via[0].y < route.y)
})

test('Поворот, обрыв сети и смена управления не оставляют отложенных команд', async () => {
  for (const change of [{ combat: true }, { paused: true }, { enabled: false }, { hero: undefined }, { hero: { x: 1, y: 2, id: 'other' } }]) {
    let count = 0
    const state = controls(async () => { count++; return { ok: true } })
    const steps = walk.createWalkMotion(() => {})
    steps.press('KeyW', 10)
    steps.tick(60, state, .4)
    steps.tick(80, { ...state, ...change }, 0)
    await setImmediate()
    steps.tick(1100, state, 0)
    assert.equal(count, 0)
    assert.equal(steps.held, false)
  }
  const state = controls(async () => { throw new Error('сеть') })
  const steps = walk.createWalkMotion(() => {})
  steps.press('KeyW', 10)
  steps.tick(380, state, .4)
  await setImmediate()
  assert.equal(steps.busy, false)
  assert.equal(steps.held, false)
})

test('Туман, занятая клетка и стена с обходом задерживают край фигуры, вдоль стены можно идти', () => {
  const state = controls(() => assert.fail('без отправки'))
  state.paths.delete('3,3')
  assert.equal(walk.walkFits(state, 2.85, 3.5), false)
  assert.equal(walk.walkFits(state, 2.72, 3.5), true)
  assert.equal(walk.walkFits(state, 2.84, 2.91), false, 'упёрлись углом')
  state.paths.set('3,3', {})
  state.area.edges[mapClient.edgeKey(2, 3, 'e')] = { x: 2, y: 3, dir: 'e', kind: 'wall', blocksMove: true }
  assert.equal(walk.walkFits(state, 2.87, 3.5), false)
  const steps = walk.createWalkMotion(() => {})
  steps.press('KeyD', 10)
  steps.press('KeyW', 10)
  for (let i = 1; i <= 6; i++) steps.tick(10 + i * 50, state, 0)
  const { point } = steps.tick(325, state, 0)
  assert.ok(point.x > 2.76 && point.x < 2.8 && point.y < 3.16)
  const cells = Array.from({ length: 64 }, (_, i) => ({ x: i % 8, y: Math.floor(i / 8), type: 'floor', revealed: i !== 27 }))
  state.area = mapClient.sceneTacticalMap({ cells })
  assert.equal(walk.walkFits(state, 2.87, 3.5), false)
})

test('Диагональ мимо угла стола не срезает закрытую клетку между двумя свободными точками', () => {
  const state = controls(() => assert.fail('без отправки'))
  state.paths.delete('3,3')
  confirm(state, { x: 2.79, y: 2.814 })
  const steps = walk.createWalkMotion(() => {})
  steps.press('KeyD', 10)
  steps.press('KeyW', 10)
  const { point } = steps.tick(30, state, 0)
  assert.ok(point.y < 2.8, 'продолжаем вдоль стола')
  assert.ok(point.x <= 2.8, 'не проходим через угол по диагонали')
  assert.ok(steps.tick(50, state, 0).point.x > 2.8, 'за углом диагональ свободна')
})

test('Подход к королевскому столу и спинкам стульев завершается на их фактической границе', () => {
  for (const [y, limit] of [[8.5, 11.35], [7.55, 10.81]]) {
    const cells = Array.from({ length: 24 * 18 }, (_, i) => ({ x: i % 24, y: Math.floor(i / 24), type: 'floor', revealed: true }))
    const state = controls(async () => ({ ok: true }))
    state.area = mapClient.sceneTacticalMap({ cells })
    state.paths = new Map(cells.map(({ x, y }) => [`${x},${y}`, {}]))
    state.council = true
    confirm(state, { x: 10.5, y })
    const steps = walk.createWalkMotion(() => {})
    steps.press('KeyD', 10)
    let frame
    for (let t = 20; t < 900; t += 16) frame = steps.tick(t, state, 0)
    assert.ok(frame.point.x <= limit && frame.point.x > limit - .04, JSON.stringify(frame))
    assert.equal(frame.moving, false)
  }
})

test('Плечо камеры укорачивается перед непрозрачным краем и туманом', () => {
  for (const obstacle of ['wall', 'fog', 'clear']) {
    const map = mapClient.sceneTacticalMap({ cells: [0, 1, 2, 3].map(x => ({
      x, y: 0, revealed: x !== 2 || obstacle !== 'fog', type: x === 2 && obstacle === 'wall' ? 'wall' : 'floor',
    })) })
    const d = camera.cameraClearance(map, new Vector3(.5, 1, .5), new Vector3(1, 0, 0), 2.5)
    if (obstacle === 'clear') assert.equal(d, 2.5)
    else assert.ok(d > 1 && d < 1.5, `${obstacle}: ${d}`)
  }
})

test('Клавиша поворота плавно ведёт камеру без скачка и добирается до заданного угла', () => {
  const goal = Math.PI / 2
  let angle = camera.walkCameraAngle(0, goal, .016)
  assert.ok(angle > 0 && angle < goal / 2)
  for (let i = 0; i < 40; i++) angle = camera.walkCameraAngle(angle, goal, .016)
  assert.equal(angle, goal)
  assert.equal(camera.walkCameraAngle(0, goal, .016, false), goal)
})

test('Удержание стрелки крутит камеру без автоповтора, потеря фокуса останавливает поворот', t => {
  const saved = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement }
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { querySelector: () => null })
  globalThis.HTMLElement = class {}
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  })
  const state = controls(() => assert.fail('обзор не двигает героя'))
  const board = camera.createBoardWalk(new EventTarget(), () => state, () => false, () => {}, () => {})
  t.after(() => board.dispose())
  const map = mapClient.sceneTacticalMap({ cells: Array.from({ length: 64 }, (_, i) =>
    ({ x: i % 8, y: Math.floor(i / 8), type: 'floor', revealed: true })) })
  const hero = new Vector3(3.5, 0, 3.5)
  let time = performance.now()
  const update = () => board.update(map, hero, 1, 1, time += 20, .02, false)
  const press = repeat => window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'ArrowRight', key: 'ArrowRight', repeat }))
  press(false)
  update()
  const first = board.camera.position.clone()
  press(true)
  update()
  assert.ok(first.equals(board.camera.position), 'автоповтор не дублирует короткое нажатие')
  for (let i = 0; i < 20; i++) update()
  const turned = board.camera.position.clone()
  assert.ok(first.distanceTo(turned) > .3)
  window.dispatchEvent(new Event('blur'))
  update()
  assert.ok(turned.equals(board.camera.position))
})
