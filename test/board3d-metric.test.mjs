import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ spellAimFlags, canPickFigure, onBoard, toCombatPoint, exactAnchor, metricStep, paintCombatPath }] } =
  await compileClientModules(['src/board3d-metric.ts'])

test('Предупреждение прицела передаёт только риск для союзников, без их имён и координат', () => {
  const friend = {id:'hero',x:3,y:7,label:'Руна'}
  const spell = {id:'fireball',kind:'area-save'}
  const preview = (spec,allies=[friend],selected=[]) => spellAimFlags(spec,allies,new Set(selected))
  assert.deepEqual(preview(spell),{spellId:'fireball',danger:true})
  assert.equal(preview(spell,[]).danger,false)
  assert.equal(preview({id:'cure-wounds',kind:'healing'}).danger,false)
  const selective = {id:'destructive-wave',kind:'area-save',selectTargetsInArea:true}
  assert.equal(preview(selective).danger,false)
  assert.equal(preview(selective,[friend],['hero']).danger,true)
})

test('точки в пределах одной опоры не схлопываются в центр при выборе и после обновления', () => {
  const a = toCombatPoint(2.121, 3.502)
  const b = toCombatPoint(2.2, 3.552)
  assert.notDeepEqual(a, b)
  const origin = { x: 2, y: 3 }
  for (const point of [a, b]) assert.deepEqual(exactAnchor(point, origin), onBoard(point))
  assert.equal(exactAnchor(a, { x: 3, y: 3 }), undefined)
  assert.equal(exactAnchor({ x: NaN, z: 0 }, origin), undefined)
  assert.deepEqual(toCombatPoint(.5, .5), { x: 0, z: 0 })
  assert.ok(Math.abs(onBoard(a).x - 2.121) < 1e-10)
  assert.ok(Math.abs(onBoard(b).y - 3.552) < 1e-10)
})

test('скорость фигуры следует длине маршрута, включая короткий отрезок и повтор точки', () => {
  const path = [toCombatPoint(2.2, 3.14), toCombatPoint(2.3, 3.14), toCombatPoint(2.3, 3.14), toCombatPoint(2.3, 4.04)]
  const middle = metricStep(path, .5)
  assert.ok(Math.abs(middle.x - 2.3) < 1e-10)
  assert.ok(Math.abs(middle.y - 3.54) < 1e-10)
  assert.ok(Math.abs(metricStep(path, 1).y - 4.04) < 1e-10)
  assert.equal(metricStep([path[0], path[0]], 1).heading, null)
})

test('сфера рисуется непрерывным радиусом в метрах и заканчивается ровно под указателем', () => {
  const traces = []
  const ctx = new Proxy({}, { get: (_, method) => (...params) => traces.push([method, ...params]) })
  const point = toCombatPoint(7.23, 8.67)
  paintCombatPath(ctx, 32, { point, path: [toCombatPoint(1.7, 3.9), point], shape: 'sphere', radiusMeters: 6.096, valid: true, label: '' })
  const [, x, y, radius] = traces.find(([kind]) => kind === 'arc')
  assert.ok(Math.abs(x - 7.23) < 1e-10 && Math.abs(y - 8.67) < 1e-10)
  assert.equal(radius, 4)
  assert.equal(traces.some(([kind]) => kind === 'fillRect' || kind === 'strokeRect' || kind === 'rect'), false)
  assert.deepEqual(traces.find(([kind]) => kind === 'lineTo'), ['lineTo', x, y])
})

test('дальность конуса ограничивает также боковые края, линия у цели проходит поперёк направления', () => {
  const traces = []
  const ctx = new Proxy({}, { get: (_, method) => (...params) => traces.push([method, ...params]) })
  const point = toCombatPoint(5, 2)
  const preview = { point, path: [toCombatPoint(1, 2), point], radiusMeters: 6.096, valid: true, label: '' }
  paintCombatPath(ctx, 32, { ...preview, shape: 'cone' })
  assert.deepEqual(traces.find(([method]) => method === 'arc'), ['arc', 1, 2, 4, -Math.atan(.5), Math.atan(.5)])
  traces.length = 0
  paintCombatPath(ctx, 32, { ...preview, shape: 'line', widthMeters: 3.048, directed: false })
  assert.deepEqual(traces.filter(([method]) => method === 'moveTo' || method === 'lineTo').slice(0, 4),
    [['moveTo', 4, 4], ['lineTo', 6, 4], ['lineTo', 6, 0], ['lineTo', 4, 0]])
})

test('своя фигура пропускает выбор земли при шаге, но остаётся целью для заклинания на себя', () => {
  assert.equal(canPickFigure({ movingActorId: 'hero' }, 'hero'), false)
  assert.equal(canPickFigure({ movingActorId: 'hero' }, 'ogre'), true)
  assert.equal(canPickFigure({ pointTarget: true }, 'ogre'), false)
  assert.equal(canPickFigure({ pointTarget: false }, 'hero'), true)
  assert.equal(canPickFigure(undefined, 'hero'), true)
})
