import { strict as assert } from 'node:assert'
import test from 'node:test'
import { Group } from 'three'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [routes, maps, layer] } = await compileClientModules([
  'src/resident-route.ts', 'src/tactical-map-client.ts', 'src/board3d-residents.ts',
], { args: ['--resolveJsonModule', '--noUncheckedSideEffectImports', 'false'] })

const cell = (x, y = 1) => ({ x, y })
const path = [cell(1), cell(2), cell(2, 2), cell(3, 2), cell(4, 2)]
const post = { id: 'one', kind: 'neutral', label: 'Дозорная', ...cell(1), activity: { kind: 'watch', text: 'У ворот' } }
const citizen = { ...post, ...cell(5), id: 'two', label: 'Купец', activity: { kind: 'trade', text: 'У прилавка' } }
const hero = { ...cell(2, 3), id: 'hero', kind: 'hero' }
const board = () => maps.tacticalMapFromCells(Array.from({ length: 28 }, (_, i) =>
  ({ x: i % 7, y: Math.floor(i / 7), type: 'floor', revealed: true })))
const trip = { ...post, ...path.at(-1), recentPath: path, activity: { kind: 'idle', text: 'Обедает' } }

test('3D проходит только раскрытые шаги из последней известной клетки, без диагонального сокращения', () => {
  const map = board()
  const plan = () => routes.planResidentRoute({ map, from: post, to: trip, path })
  const valid = plan()
  assert.ok(valid)
  const visited = new Set()
  for (let t = 0; t < valid.duration; t += .02) {
    const pose = routes.sampleResidentRoute(valid, t)
    assert.ok(Number.isInteger(pose.x) || Number.isInteger(pose.y))
    visited.add(Math.round(pose.x) + ',' + Math.round(pose.y))
  }
  assert.deepEqual([...visited], path.map(p => p.x + ',' + p.y))
  assert.equal(routes.sampleResidentRoute(valid, valid.duration), undefined)
  for (const bad of [path.slice(1), path.slice(0, -1), [post, trip], [], [...path, ...path, ...path]]) {
    assert.equal(routes.planResidentRoute({ map, from: post, to: trip, path: bad }), null)
  }
  map.edges['2,1,s'] = { kind: 'door', doorId: 'oak' }
  map.doors.push({ id: 'oak', state: 'closed' })
  assert.equal(plan(), null)
  map.doors[0].state = 'open'
  assert.ok(plan())
  map.layers.revealed[2] &= ~1
  assert.equal(plan(), null)
})

test('быстрые снимки продолжают шаг, повтор и повторный вход не проигрывают его заново', () => {
  const map = board(), tracker = routes.createResidentRoutes()
  const at = (actor, t) => tracker.update(map, actor, Math.PI / 2, t)
  const next = { ...post, ...cell(2), recentPath: [cell(1), cell(2)] }
  const last = { ...post, ...cell(3), recentPath: [cell(2), cell(3)] }
  assert.equal(at(post, 0), undefined)
  assert.equal(at(next, 1).pose.x, 1)
  assert.ok(at(last, 1.1).pose.x < 1.2)
  assert.ok(at(last, 2.45).pose.x > 2)
  assert.equal(at(last, 5), undefined)
  tracker.clear()
  assert.equal(at(last, 6), undefined)
  assert.equal(at(trip, 7).pose, undefined)
})

function game() {
  const actors = [post, citizen, hero]
  const props = { map: board(), focusActorId: hero.id, animationActors: actors, campaignId: 'a' }
  const views = new Map(actors.map(a => [a.id, {
    root: new Group(), height: 1, restPose: 'idle', model: { source: 'procedural', setPose() {}, update() {} },
  }]))
  const residents = layer.createResidentLayer(views)
  const hint = { textContent: '', dataset: {}, style: {} }
  const frame = t => residents.frame(props, true, t, .03, p => ({ x: 120 + p.x * 32, y: 110 + p.z * 36, visible: true }), 620, 480, hint)
  const position = () => views.get(post.id).root.position.toArray()
  return { frame, props, hint, position }
}

test('смена занятия не теряет путь, сообщение о работе появляется после остановки', () => {
  const { frame, props, hint, position } = game()
  frame(0)
  props.animationActors = [trip, citizen, hero]
  frame(1)
  assert.deepEqual(position(), [1.5, 0, 1.5])
  frame(2)
  assert.ok(position()[0] > 1.5 && position()[0] < 2.5)
  assert.equal(hint.textContent, '')
  frame(7.5)
  assert.equal(hint.textContent, 'Обедает')
  assert.deepEqual(position(), [4.5, 0, 2.5])
  assert.equal(hint.dataset.speaker, '')
})

test('очевидец зовёт один раз, страж отвечает только по прибытии, без повтора при перезагрузке', () => {
  const key = 'a'.repeat(24)
  const witness = { ...citizen, guardCall: { key, role: 'witness' }, activity: { kind: 'call_guard', text: 'Зовёт стражу' } }
  const guard = { ...trip, guardCall: { key, role: 'guard', arrived: true }, activity: { kind: 'guard_response', text: 'На месте' } }
  const { frame, props, hint, position } = game()
  frame(0)
  props.animationActors = [guard, witness, hero]
  frame(1)
  assert.equal(hint.dataset.speaker, 'Купец')
  assert.equal(hint.textContent, 'Стража! Сюда!')
  assert.deepEqual(position(), [1.5, 0, 1.5])
  frame(3)
  assert.notDeepEqual(position(), [4.5, 0, 2.5])
  frame(6)
  assert.equal(hint.dataset.speaker, 'Дозорная')
  assert.equal(hint.textContent, 'Я здесь!')
  assert.ok(parseFloat(hint.style.top) < 110 + 1.5 * 36, 'подсказка не закрывает лицо очевидца')
  assert.deepEqual(position(), [4.5, 0, 2.5])
  props.animationActors = structuredClone(props.animationActors)
  frame(11)
  assert.equal(hint.textContent, '')
  const resumed = game()
  resumed.props.animationActors = props.animationActors
  resumed.frame(0)
  assert.equal(resumed.hint.textContent, '')
  assert.deepEqual(resumed.position(), [4.5, 0, 2.5])
})

test('смена героя, бой или туман прерывают оставшийся путь без повтора', () => {
  for (const stop of [
    p => { p.focusActorId = 'another' },
    p => { p.walk = { combat: true } },
    p => { p.map.layers.revealed[2] &= ~1 },
  ]) {
    const { frame, props, position } = game()
    frame(0)
    props.animationActors = [trip, citizen, hero]
    frame(1)
    stop(props)
    frame(1.2)
    assert.deepEqual(position(), [4.5, 0, 2.5])
    frame(1.8)
    assert.deepEqual(position(), [4.5, 0, 2.5])
  }
})

test('уже стоящий рядом страж дожидается конца зова, без второго шага', () => {
  const { frame, props, hint, position } = game()
  const key = 'f'.repeat(24)
  const nearby = { ...citizen, ...cell(2) }
  props.animationActors = [post, nearby, hero]
  frame(0)
  props.animationActors = [{ ...post, guardCall: { key, role: 'guard', arrived: true } },
    { ...nearby, guardCall: { key, role: 'witness' } }, hero]
  frame(1)
  assert.equal(hint.dataset.action, 'call')
  frame(4.5)
  assert.equal(hint.dataset.action, 'arrival')
  assert.deepEqual(position(), [1.5, 0, 1.5])
  frame(8)
  assert.equal(hint.textContent, '')
})

test('обходит полотно открытой двери в обе стороны и при остановке на пороге', () => {
  for (const dir of ['s', 'e']) {
    const at = (x, y) => dir === 's' ? { x, y } : { x: y, y: x }
    const map = maps.tacticalMapFromCells(Array.from({ length: 49 }, (_, i) =>
      ({ x: i % 7, y: Math.floor(i / 7), type: 'floor', revealed: true })))
    const door = { ...at(4, 2), dir, id: 'leaf', state: 'open' }
    map.edges[maps.edgeKey(door.x, door.y, dir)] = { ...door, kind: 'door', doorId: door.id }
    map.doors.push(door)
    const route = [at(1, 3), at(2, 3), at(3, 3), at(4, 3), at(4, 2), at(4, 1)]
    for (const path of [route, route.slice(0, 4), route.slice(2, 4)]) {
      for (const points of [path, [...path].reverse()]) {
        const original = structuredClone(points)
        const plan = routes.planResidentRoute({ map, from: points[0], to: points.at(-1), path: points })
        let prev = points[0], clearance = Infinity
        for (let t = 0; t < plan.duration; t += .008) {
          const pose = routes.sampleResidentRoute(plan, t)
          assert.ok(Math.hypot(pose.x - prev.x, pose.y - prev.y) < .02)
          const { x, y } = at(pose.x, pose.y)
          const gap = Math.hypot(x - 3.75, y - Math.max(2.5, Math.min(3, y)))
          clearance = Math.min(clearance, gap)
          assert.ok(points.some(p => p.x === Math.round(pose.x) && p.y === Math.round(pose.y)))
          prev = pose
        }
        assert.ok(clearance >= .249, String(clearance))
        assert.ok(Math.hypot(prev.x - points.at(-1).x, prev.y - points.at(-1).y) < .01)
        assert.deepEqual(plan.path, original)
      }
    }
    door.state = 'broken'
    const plan = routes.planResidentRoute({ map, from: route[0], to: route.at(-1), path: route })
    assert.ok(plan.legs.every(leg => Number.isInteger(leg.to.x) && Number.isInteger(leg.to.y)))
  }
})

test('личный опрос ждёт последнего шага стража, при переподключении доступен сразу', () => {
  const key = 'b'.repeat(24)
  const guard = { ...trip, guardCall: { key, role: 'guard', arrived: true } }
  const victim = { ...citizen, guardCall: { key, role: 'witness' } }
  const { frame, props } = game()
  frame(0)
  const ready = []
  props.pendingGuardArrival = { key, onReady: id => ready.push(id) }
  props.animationActors = [guard, victim, hero]
  frame(1)
  frame(2)
  assert.deepEqual(ready, [])
  frame(6)
  assert.deepEqual(ready, [key])
  const reconnect = game()
  reconnect.props.pendingGuardArrival = props.pendingGuardArrival
  reconnect.props.animationActors = props.animationActors
  reconnect.frame(0)
  assert.deepEqual(ready, [key, key])
})
