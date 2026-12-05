// Этап Д3: шаг по клеткам, камера за идущим, створки и крышки, отказ у места
// действия. Чистые правила клиента — расчёт пошагового маршрута и времени;
// доски (`TacticalBoard.tsx`, `TacticalBoard3D.tsx`) рисуют по ним.
import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [steps, swings, refusal, audio], load } = await compileClientModules([
  'src/move-steps.ts', 'src/scene-swings.ts', 'src/action-refusal-rules.ts', 'src/action-audio.ts',
], { prefix: 'move-steps-' })
const { combatAnimationCuesFromEvents } = await load('src/combat-animation.ts')

const {
  MOVE_CELL_FAST_MS, MOVE_CELL_SLOW_MS, MOVE_TOTAL_MAX_MS, MOVE_TOTAL_MIN_MS,
  moveCellMs, moveDurationMs, moveRoutePoints, moveStepFrame, stepEase,
  catchUpDurationMs, cameraFollowAllowed, CAMERA_USER_HOLD_MS, followShift, walkerNearFrameEdge,
} = steps

test('Клетка короткого и среднего пути — 120–180 мс, длинный путь ускоряется и укладывается в 2 с', () => {
  for (let cells = 1; cells <= 16; cells += 1) {
    const cell = moveCellMs(cells)
    assert.ok(cell >= MOVE_CELL_FAST_MS && cell <= MOVE_CELL_SLOW_MS, `${cells} клеток: ${cell} мс на клетку`)
  }
  assert.equal(moveCellMs(3), MOVE_CELL_SLOW_MS)
  for (let cells = 2; cells <= 40; cells += 1) {
    assert.ok(moveCellMs(cells) <= moveCellMs(cells - 1), `клетка ${cells}-го пути не медленнее предыдущего`)
    assert.ok(moveDurationMs(cells) >= moveDurationMs(cells - 1) || moveDurationMs(cells) === MOVE_TOTAL_MAX_MS)
    assert.ok(moveDurationMs(cells) <= MOVE_TOTAL_MAX_MS, `${cells} клеток: ${moveDurationMs(cells)} мс`)
  }
  assert.equal(moveDurationMs(1), MOVE_TOTAL_MIN_MS)
  assert.equal(moveDurationMs(30), MOVE_TOTAL_MAX_MS)
})

test('Реплика хода берёт длительность из маршрута сервера, а не из прямой', () => {
  const [cue] = combatAnimationCuesFromEvents([{
    event_id: 'move-1', event_type: 'ActorMoved', actor_id: 'hero',
    payload: { actor_id: 'hero', from: { x: 1, y: 1 }, to: { x: 4, y: 1 }, path: [{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 1 }] },
  }])
  assert.equal(cue.kind, 'move')
  assert.deepEqual(moveRoutePoints(cue), [{ x: 1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 1 }])
  assert.equal(cue.durationMs, moveDurationMs(5))
})

test('Маршрут не повторяет финиш и соседние дубли', () => {
  assert.deepEqual(moveRoutePoints({ from: { x: 0, y: 0 }, to: { x: 2, y: 0 }, path: [{ x: 1, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] }),
    [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }])
})

test('Фигурка идёт клетка за клеткой: на долях времени клетки стоит ровно на клетках маршрута', () => {
  const route = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }]
  for (let index = 0; index < route.length; index += 1) {
    const frame = moveStepFrame(route, index / (route.length - 1))
    assert.ok(Math.abs(frame.x - route[index].x) < 1e-9 && Math.abs(frame.y - route[index].y) < 1e-9, `клетка ${index}`)
    assert.ok(frame.lift < 1e-9, 'на клетке нога стоит')
  }
  // Поворот по направлению отрезка: сначала вдоль x, затем вдоль y, затем по диагонали.
  assert.equal(moveStepFrame(route, .1).heading, Math.atan2(1, 0))
  assert.equal(moveStepFrame(route, .5).heading, Math.atan2(0, 1))
  assert.equal(moveStepFrame(route, .9).heading, Math.atan2(1, 1))
  // Путь не срезает угол: в середине второго отрезка x уже 1.
  assert.equal(moveStepFrame(route, .5).x, 1)
  // Подъём шага — в середине перехода.
  assert.ok(Math.abs(moveStepFrame(route, 1 / 6).lift - 1) < 1e-9)
})

test('Толчок шага монотонен, середина клетки — середина её времени', () => {
  assert.equal(stepEase(0), 0)
  assert.equal(stepEase(1), 1)
  assert.ok(Math.abs(stepEase(.5) - .5) < 1e-12)
  let previous = -1
  for (let t = 0; t <= 1.0001; t += .01) {
    const value = stepEase(t)
    assert.ok(value >= previous, `не пятится назад при t=${t.toFixed(2)}`)
    previous = value
  }
  // Внутри клетки скорость меняется: это шаг, а не ровное скольжение.
  assert.ok(stepEase(.1) < .1 && stepEase(.9) > .9)
})

test('Шаг звука совпадает с шагом рисунка: середина перехода к клетке', () => {
  const cue = { kind: 'move', id: 'm', from: { x: 0, y: 0 }, to: { x: 3, y: 1 }, path: [{ x: 1, y: 0 }, { x: 2, y: 1 }, { x: 3, y: 1 }], durationMs: moveDurationMs(3) }
  const plan = audio.moveStepAudioPlan(cue, () => 'step')
  const route = moveRoutePoints(cue)
  assert.equal(plan.length, 3)
  for (const entry of plan) {
    const before = moveStepFrame(route, (entry.atMs - 1) / cue.durationMs)
    const after = moveStepFrame(route, (entry.atMs + 1) / cue.durationMs)
    const from = route[entry.index - 1], to = route[entry.index]
    const share = (frame) => Math.hypot(frame.x - from.x, frame.y - from.y) / Math.hypot(to.x - from.x, to.y - from.y)
    assert.ok(share(before) < .5 && share(after) > .5, `шаг ${entry.index} звучит, когда фигурка переходит середину`)
  }
})

test('Очередь автохода не копится: хвост ускоряет следующую реплику, но не больше чем вдвое', () => {
  assert.equal(catchUpDurationMs(700, 900), 700, 'короткая очередь не трогается')
  const sped = catchUpDurationMs(1_200, 6_000)
  assert.ok(sped < 1_200 && sped >= 600, `${sped}`)
  assert.equal(catchUpDurationMs(80, 10_000), 80, 'короткую реплику не дробим')
})

test('Камера за идущим: ждёт, пока игрок сам двигает камеру, и сдвигает поле только при выходе за край', () => {
  assert.equal(cameraFollowAllowed(10_000, null), true)
  assert.equal(cameraFollowAllowed(10_000, 9_000), false)
  assert.equal(cameraFollowAllowed(10_000, 10_000 - CAMERA_USER_HOLD_MS), true)
  assert.equal(cameraFollowAllowed(10_000, null, true), false, 'пока игрок тянет карту')

  const view = { left: 0, top: 0, width: 1000, height: 600 }
  assert.equal(followShift(view, [{ x: 400, y: 300 }, { x: 600, y: 300 }]), null)
  const shift = followShift(view, [{ x: 900, y: 300 }, { x: 1100, y: 300 }])
  assert.deepEqual(shift, { dx: -200, dy: 0 }, 'поле доводит путь до отступа, а не перецентрирует')
  assert.deepEqual(followShift(view, [{ x: 500, y: 20 }, { x: 500, y: 100 }]), { dx: 0, dy: 40 })
  const far = followShift(view, [{ x: 0, y: 300 }, { x: 3000, y: 300 }])
  assert.deepEqual(far, { dx: -2500, dy: 0 }, 'путь шире поля — по центру финиш')

  assert.equal(walkerNearFrameEdge({ x: .2, y: -.3 }), false)
  assert.equal(walkerNearFrameEdge({ x: .75, y: 0 }), true)
})

test('Дверь поворачивается по смене проекции, а не по нажатию; отпирание и выбитая дверь — без поворота', () => {
  const before = swings.stateSnapshot([{ id: 'a', state: 'closed' }, { id: 'b', state: 'open' }, { id: 'c', state: 'locked' }, { id: 'd', state: 'closed' }])
  const changes = swings.doorSwingChanges(before, [
    { id: 'a', state: 'open' }, { id: 'b', state: 'closed' }, { id: 'c', state: 'closed' }, { id: 'd', state: 'broken' }, { id: 'e', state: 'open' },
  ])
  assert.deepEqual(changes, [{ id: 'a', from: 'closed', to: 'open' }, { id: 'b', from: 'open', to: 'closed' }])
  assert.deepEqual(swings.doorSwingChanges(null, [{ id: 'a', state: 'open' }]), [], 'первый снимок ничего не двигает')
})

test('Крышка сундука откидывается при открытии; «взято» после «открыто» крышку не трогает', () => {
  const props = (state) => [
    { id: 'chest', assetId: 'chest', state },
    { id: 'urn', assetId: 'urn', state, interaction: { kind: 'container' } },
    { id: 'barrel', assetId: 'barrel', state },
  ]
  const closed = swings.stateSnapshot(props('closed'))
  assert.deepEqual(swings.lidSwingChanges(closed, props('open')).map((change) => change.id), ['chest', 'urn'])
  assert.deepEqual(swings.lidSwingChanges(swings.stateSnapshot(props('open')), props('taken')), [])
})

test('Кривая створки: от закрытого к открытому с лёгким отыгрышем и точным концом', () => {
  assert.equal(swings.swingOpenness({ to: 'open' }, 0), 0)
  assert.ok(Math.abs(swings.swingOpenness({ to: 'open' }, 1) - 1) < 1e-12)
  assert.equal(swings.swingOpenness({ to: 'closed' }, 0), 1)
  assert.ok(Math.abs(swings.swingOpenness({ to: 'closed' }, 1)) < 1e-12)
  const peak = Math.max(...Array.from({ length: 101 }, (_, index) => swings.swingEase(index / 100)))
  assert.ok(peak > 1 && peak < 1.12, `отыгрыш ${peak}`)
  // Поворот виден весь: к трети времени створка не открыта и наполовину,
  // середина хода — около середины времени.
  assert.ok(swings.swingEase(1 / 3) < .5 && Math.abs(swings.swingEase(.5) - .5) < .15)
  const live = swings.liveSwings([
    { kind: 'door', id: 'a', from: 'closed', to: 'open', startedAt: 0 },
    { kind: 'lid', id: 'b', from: 'closed', to: 'open', startedAt: 0 },
  ], swings.DOOR_SWING_MS + 1)
  assert.deepEqual(live.map((swing) => swing.id), ['b'], 'крышка дольше створки')
  const pending = swings.liveSwings([{ kind: 'door', id: 'c', from: 'closed', to: 'open', startedAt: Number.NaN }], 1e9)
  assert.equal(pending.length, 1, 'поворот, ждущий кадра после пересборки, не выбрасывается')
})

test('Отказ встаёт у места нажатия, не выходит за окно и забывает старое нажатие', () => {
  const now = 50_000
  assert.equal(refusal.refusalAnchorFresh({ x: 1, y: 1, at: now - 500 }, now), true)
  assert.equal(refusal.refusalAnchorFresh({ x: 1, y: 1, at: now - refusal.REFUSAL_ANCHOR_MAX_AGE_MS - 1 }, now), false)
  assert.equal(refusal.refusalAnchorFresh(null, now), false)
  const viewport = { width: 1440, height: 900 }
  assert.deepEqual(refusal.refusalBubblePosition({ x: 700, y: 500 }, viewport), { left: 700, top: 486, below: false })
  const edge = refusal.refusalBubblePosition({ x: 5, y: 20 }, viewport)
  assert.ok(edge.left >= 160 && edge.below && edge.top > 20, JSON.stringify(edge))
  assert.ok(refusal.refusalBubblePosition({ x: 1439, y: 400 }, viewport).left <= 1440 - 160)
})
