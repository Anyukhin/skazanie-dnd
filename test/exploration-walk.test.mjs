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
