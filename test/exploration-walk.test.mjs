import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Vector3 } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [walk, camera, mapClient] } = await compileClientModules([
  'src/exploration-walk.ts', 'src/board3d-walk.ts', 'src/tactical-map-client.ts',
], { prefix: 'exploration-walk-' })

function controls(move) {
  return {
    enabled: true, combat: false, ready: true, paused: false, hero: { id: 'hero', x: 2, y: 3 },
    paths: new Map([1, 2].map(y => [`2,${y}`, { path: [{ x: 2, y }] }])),
    move,
  }
}

test('Обе раскладки ведут относительно камеры, диагональ состоит из отдельных шагов', () => {
  for (const [key, expected] of [['ц', 'W'], ['Ф', 'A'], ['ы', 'S'], ['в', 'D'], ['у', 'E']]) {
    assert.equal(walk.walkKey({ key, code: '' }), 'Key' + expected)
    assert.equal(walk.walkKey({ key, code: 'Key' + expected }), 'Key' + expected)
  }
  const keys = new Set(['KeyW'])
  assert.deepEqual(walk.walkDirection(keys, 0), { x: 0, y: -1 })
  assert.deepEqual(walk.walkDirection(keys, Math.PI / 2), { x: 1, y: 0 })
  assert.deepEqual(walk.walkDirection(keys, Math.PI), { x: 0, y: 1 })
  keys.add('KeyA')
  assert.deepEqual(walk.walkDirection(keys, 0, 'y'), { x: -1, y: 0 })
  assert.deepEqual(walk.walkDirection(keys, 0, 'x'), { x: 0, y: -1 })
})

test('Соседняя клетка за стеной с путём в обход не вызывает команду', () => {
  const state = controls(() => assert.fail('команда сквозь стену'))
  state.paths.set('2,2', { path: [{ x: 1, y: 3 }, { x: 1, y: 2 }, { x: 2, y: 2 }] })
  const steps = walk.createWalkSteps()
  steps.press('KeyW')
  steps.tick(0, state, 0, false)
  assert.equal(steps.held, false)
})

test('Удержание ждёт и HTTP, и позицию из проекции, и показ шага', async () => {
  let resolve
  const calls = []
  const state = controls((...args) => { calls.push(args); return new Promise(done => { resolve = done }) })
  const steps = walk.createWalkSteps()
  steps.press('KeyW')
  steps.tick(0, state, 0, false)
  steps.tick(400, { ...state, ready: false }, 0, false)
  steps.tick(600, state, 0, false)
  resolve({ ok: true })
  await setImmediate()
  steps.tick(700, state, 0, false)
  state.hero.y = 2
  steps.tick(800, state, 0, true)
  assert.deepEqual(calls, [['hero', 2, 2]])
  steps.tick(900, state, 0, false)
  assert.deepEqual(calls, [['hero', 2, 2], ['hero', 2, 1]])
  resolve({ ok: false })
  await setImmediate()
  steps.tick(1500, state, 0, false)
  assert.equal(calls.length, 2)
  assert.equal(steps.held, false)
})

test('Переход в бой, окно диалога, отпускание и смена вида не оставляют шага в очереди', async () => {
  for (const change of [{ combat: true }, { paused: true }, { enabled: false }, { hero: undefined }, null]) {
    let count = 0
    const state = controls(async () => { count++; return { ok: true } })
    const steps = walk.createWalkSteps()
    steps.press('KeyW')
    steps.tick(0, state, 0, false)
    if (change) steps.tick(20, { ...state, ...change }, 0, false)
    else steps.release('KeyW')
    await setImmediate()
    state.hero.y = 2
    steps.tick(500, state, 0, false)
    assert.equal(count, 1)
  }
})

test('Ограничение темпа действует и при мгновенном ответе с выключенной анимацией', async () => {
  let calls = 0
  const state = controls(async () => { calls++; return { ok: true } })
  const steps = walk.createWalkSteps()
  steps.press('KeyW')
  steps.tick(0, state, 0, false)
  await setImmediate()
  state.hero.y = 2
  steps.tick(100, state, 0, false)
  assert.equal(calls, 1)
  steps.tick(500, state, 0, false)
  assert.equal(calls, 2)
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

test('Отклик начинается в исходной клетке, подтверждённый шаг продолжает его без отката', async () => {
  const steps = walk.createWalkSteps()
  let resolve
  const state = controls(() => new Promise(done => { resolve = done }))
  steps.press('KeyW')
  steps.tick(100, state, 0, false)
  const pending = steps.request
  steps.release('KeyW')
  const first = walk.walkAnticipation(pending, 116)
  const late = walk.walkAnticipation(pending, 5100)
  assert.ok(first > 0 && first < late && late < .5)
  const shown = { ...pending, progress: late }
  const cue = { actorId: 'hero', from: { x: 2, y: 3 }, to: { x: 2, y: 2 } }
  const continueStep = walk.walkContinuation(shown, cue)
  assert.equal(continueStep(0), late)
  assert.equal(continueStep(1), 1)
  for (const change of [{ actorId: 'other' }, { from: { x: 1, y: 2 } }, { to: { x: 3, y: 3 } }]) {
    assert.equal(walk.walkContinuation(shown, { ...cue, ...change }), undefined)
  }
  resolve({ ok: false })
  await setImmediate()
  assert.equal(steps.request, null)
  assert.deepEqual(state.hero, { id: 'hero', x: 2, y: 3 })
})

test('Удержание берёт новое направление после ответа, смена героя прерывает его', async () => {
  const calls = []
  const state = controls(async (...args) => { calls.push(args); return { ok: true } })
  state.paths.set('3,2', { path: [{ x: 3, y: 2 }] })
  const steps = walk.createWalkSteps()
  steps.press('KeyW')
  steps.tick(0, state, 0, false)
  steps.press('KeyD')
  steps.release('KeyW')
  await setImmediate()
  state.hero.y = 2
  steps.tick(500, state, 0, false)
  assert.deepEqual(calls, [['hero', 2, 2], ['hero', 3, 2]])
  await setImmediate()
  steps.tick(1000, { ...state, hero: { id: 'other', x: 3, y: 2 } }, 0, false)
  assert.equal(steps.held, false)
  assert.equal(steps.request, null)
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
