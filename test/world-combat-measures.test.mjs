import assert from 'node:assert/strict'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ combatCell, combatDistanceFeet, inCombatArea, hudMeasurements, meters, jumpLimitFeet, worldRoute }] } = await compileClientModules(['src/world-combat-measures.ts'])
const hero = { x: 0, y: 0 }
const fits = () => true
const plain = () => 1

test('боевые расстояния и две дальности оружия показаны в метрах', () => {
  const world = hudMeasurements(true)
  assert.equal(world.describeDistances('На себя (15-футовый куб)'), 'На себя (4,57-метровый куб)')
  assert.equal(world.describeDistances('На 10 футов, слышно за 300 футов.'), 'На 3,05 м, слышно за 91,44 м.')
  assert.equal(hudMeasurements(false).describeDistances('15-футовый куб'), '15-футовый куб')
  assert.equal(world.describeDistances('Клетка в 2,5 футах от двери.'), 'Клетка в 0,76 м от двери.')
  assert.equal(world.distance(30), '9,14 м')
  assert.equal(world.describe('Дальность 30/120 фт. Выберите клетку в пределах 5 футов.'), 'Дальность 9,14/36,58 м. Выберите точку в пределах 1,52 м.')
  assert.equal(hudMeasurements(false).describe('Дальность 30/120 фт.'), 'Дальность 30/120 фт.')
  assert.equal(hudMeasurements(false).distance(5), '5 фт')
})

test('движение возможно внутри исходной позиции и учитывает уже сделанный неполный шаг', () => {
  const end = { x: 0.6, z: 0 }
  const start = { x: 0.4, z: 0 }
  const cost = (a, b) => worldRoute(hero, a, b, undefined, fits, plain).costFeet
  const whole = cost(undefined, end)
  assert.ok(Math.abs(meters(whole) - 0.6) < 1e-9)
  let split = 0
  for (let i = 0; i < 10; i++) split += cost({ x: i * 0.06, z: 0 }, { x: (i + 1) * 0.06, z: 0 })
  assert.ok(Math.abs(split - whole) < 1e-9)
  assert.ok(Math.abs(meters(cost(start, end)) - 0.2) < 1e-9)
  assert.equal(worldRoute(hero, end, end, undefined, fits, plain), null)
})

test('диагональ до предела скорости проходит напрямую, цена учитывает точную длину пути', () => {
  const direct = (x, z) => worldRoute(hero, undefined, { x: meters(x), z: meters(z) }, undefined, fits, plain)
  assert.equal(direct(18, 24).costFeet, 30)
  assert.ok(Math.abs(direct(18, 24.01).costFeet - Math.hypot(18, 24.01)) < 1e-9)
  assert.deepEqual(direct(18, 24).drawing, [{ x: 4, y: 5 }])
  const rough = worldRoute(hero, undefined, { x: meters(5), z: 0 }, undefined, fits, cell => cell.x === 1 ? 2 : 1)
  assert.equal(rough.costFeet, 7.5)
  assert.equal(rough.difficultTerrainFeet, 2.5)
})

test('преграда требует проверенного обхода, закрытое назначение нельзя подтвердить', () => {
  const end = { x: meters(10), z: 0 }
  const detour = [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 0 }]
  const blocked = (x, y) => y >= 1.2 || x < 0.8 || x > 2.2
  assert.equal(worldRoute(hero, undefined, end, undefined, blocked, plain), null)
  assert.equal(worldRoute(hero, undefined, end, detour, () => false, plain), null)
  const around = worldRoute(hero, undefined, end, detour, blocked, plain)
  assert.equal(around.costFeet, 20)
  assert.deepEqual(around.drawing, [detour[0], detour[2], detour[3]])
})

test('атаки учитывают точное положение, диагональ и размеры обеих фигур', () => {
  const size = actor => actor.size ?? 1
  const caster = { ...hero, id: 'hero' }
  const enemy = { x: 1, y: 1, id: 'enemy' }
  const positions = { hero: { x: 0.4, z: 0.4 }, enemy: { x: 1.4, z: 1.4 } }
  assert.ok(combatDistanceFeet(caster, enemy, {}, size) > 5)
  assert.ok(combatDistanceFeet(caster, enemy, positions, size) < 5)
  assert.equal(combatDistanceFeet(caster, { x: 1, y: 0, combatPoint: { x: 1.924, z: 0.4 } }, positions, size), 5)
  const large = { ...hero, size: 2 }
  assert.equal(combatDistanceFeet(large, { x: 2, y: 0, size: 2 }, {}, size), 5)
  assert.equal(combatDistanceFeet(caster, { ...enemy, x: 3, y: 4 }, { enemy: positions.enemy }, size), 25)
})

test('отрезок внутри одной опоры сохраняет обе точки в метрах', () => {
  const a = { x: -0.5, z: 0.1 }, b = { x: 0.5, z: 0.3 }
  assert.deepEqual(combatCell(a), combatCell(b))
  assert.deepEqual(worldRoute(hero, a, b, undefined, fits, plain).points, [a, b])
})

test('пересечение проверяется вдоль всего отрезка, не по совпадению индексов', () => {
  const block = [{ point: { x: 0.65, z: 0 }, size: 1 }]
  const step = (x, z) => worldRoute(hero, { x: -0.5, z: 0 }, { x, z }, undefined, fits, plain, false, 1, block)
  assert.ok(step(0, 0))
  assert.equal(step(1.6, 0), null)
  assert.ok(step(0.7, 1.8))
})

test('край области следует за точкой без перехода к следующему индексу', () => {
  const area = { source: { x: 0, z: 0 }, aim: { x: 3, z: 0 }, radius: 3, shape: 'sphere', directed: false }
  assert.ok(inCombatArea(area, { x: 6, z: 0 }))
  assert.ok(!inCombatArea(area, { x: 6.01, z: 0 }))
  assert.ok(inCombatArea(area, { x: 6.01, z: 0 }, 2))
  assert.ok(inCombatArea({ ...area, aim: { x: 3.02, z: 0 } }, { x: 6.01, z: 0 }))
  const cone = { ...area, shape: 'cone', directed: true }
  assert.ok(inCombatArea(cone, { x: 2, z: 1 }))
  assert.ok(!inCombatArea(cone, { x: 2, z: 1.01 }))
  assert.ok(!inCombatArea({ ...cone, shape: 'line' }, { x: 2, z: 1 }))
  assert.ok(inCombatArea({ ...cone, shape: 'line', width: meters(10) }, { x: 2, z: 1 }))
  assert.ok(!inCombatArea({ ...cone, shape: 'line', width: meters(10) }, { x: 2, z: 1.53 }))
  assert.ok(inCombatArea({ ...cone, shape: 'cube' }, { x: 2, z: 1 }))
})

test('прыжок с места, с разбега и под действием заклинания учитывает направление и округление', () => {
  const start = { x: 2, z: 1 }, end = { x: 2, z: 2 }
  const run = { x: 0, z: 1, feet: 10, end: start }
  assert.equal(jumpLimitFeet(13, false, start), 6)
  assert.equal(jumpLimitFeet(13, true, start, end), 19)
  assert.equal(jumpLimitFeet(13, true, start, end, run), 39)
  assert.equal(jumpLimitFeet(13, false, start, end, { ...run, feet: 9.99 }), 6)
  assert.equal(jumpLimitFeet(13, false, start, end, { ...run, end }), 6)
  assert.equal(jumpLimitFeet(13, false, start, { ...end, x: 2.001 }, run), 6)
  assert.equal(jumpLimitFeet(13, false, start, { ...end, z: 0 }, run), 6)
})
