import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [geometry] } = await compileClientModules(['src/area-geometry.ts'])

const keys = (cells) => cells.map((cell) => `${cell.x},${cell.y}`)

test('новый круг и цилиндр используют общий растр, legacy сохраняет квадрат', () => {
  const base = { origin: { x: 3, y: 3 }, target: { x: 3, y: 3 }, sizeFeet: 5 }
  const expected = ['2,2', '3,2', '2,3', '3,3']
  for (const shape of ['sphere', 'cylinder']) {
    assert.deepEqual(keys(geometry.areaCells({ ...base, shape, geometryVersion: 'circle-grid-v2' })), expected)
    assert.equal(geometry.areaCells({ ...base, shape }).length, 9)
  }
})

test('сфера и цилиндр используют клеточный радиус и обрезаются границами карты', () => {
  const sphere = geometry.areaCells({
    shape: 'sphere',
    origin: { x: 0, y: 0 },
    target: { x: 1, y: 1 },
    sizeFeet: 5,
    bounds: { minX: 0, minY: 0, maxX: 3, maxY: 3 },
  })
  assert.deepEqual(keys(sphere), [
    '0,0', '1,0', '2,0',
    '0,1', '1,1', '2,1',
    '0,2', '1,2', '2,2',
  ])
  assert.deepEqual(
    geometry.areaCells({ shape: 'cylinder', origin: { x: 2, y: 2 }, sizeFeet: 0 }),
    [],
    'нулевая область не должна подсвечивать клетку и создавать ложную цель',
  )
  assert.deepEqual(
    keys(geometry.areaCells({ shape: 'sphere', origin: { x: 2, y: 2 }, target: { x: 3, y: 3 }, sizeFeet: 2 })),
    ['3,3'],
    'положительная область меньше клетки всё равно задевает выбранную клетку, как сервер',
  )
})

test('конус совпадает с серверным углом и не включает заклинателя', () => {
  const cone = geometry.areaCells({
    shape: 'cone',
    origin: { x: 2, y: 2 },
    target: { x: 5, y: 2 },
    sizeFeet: 15,
  })
  assert.equal(keys(cone).includes('2,2'), false)
  assert.deepEqual(keys(cone), ['4,1', '5,1', '3,2', '4,2', '5,2', '4,3', '5,3'])

  const diagonal = geometry.areaCells({
    shape: 'cone',
    origin: { x: 0, y: 0 },
    target: { x: 2, y: 2 },
    sizeFeet: 10,
  })
  assert.ok(keys(diagonal).includes('1,1'))
  assert.equal(keys(diagonal).includes('-1,1'), false, 'клетка позади направления не входит')
})

test('направленный куб имеет заданное ребро, а self-линия идёт от заклинателя', () => {
  assert.deepEqual(keys(geometry.areaCells({
    shape: 'cube',
    origin: { x: 2, y: 2 },
    target: { x: 6, y: 2 },
    originMode: 'self',
    sizeFeet: 15,
  })), [
    '3,1', '4,1', '5,1',
    '3,2', '4,2', '5,2',
    '3,3', '4,3', '5,3',
  ])
  assert.deepEqual(keys(geometry.areaCells({
    shape: 'line',
    origin: { x: 1, y: 1 },
    target: { x: 5, y: 4 },
    originMode: 'self',
    sizeFeet: 15,
  })), ['2,2', '3,2', '3,3', '4,3'], 'линия «от себя» идёт по оси к цели, а не по ближайшей диагонали')
  assert.deepEqual(
    geometry.areaCells({ shape: 'line', origin: { x: 1, y: 1 }, target: { x: 1, y: 1 }, sizeFeet: 30 }),
    [],
    'линия без направления не должна создавать область',
  )
})

test('point-линия совпадает с серверной стеной поперёк направления и пропускает стены', () => {
  const blocked = new Set(['4,3'])
  assert.deepEqual(keys(geometry.areaCells({
    shape: 'line',
    origin: { x: 1, y: 3 },
    target: { x: 4, y: 3 },
    originMode: 'point',
    sizeFeet: 15,
    isWalkable: (point) => !blocked.has(`${point.x},${point.y}`),
  })), ['4,2', '4,4'])
})

test('self-линия останавливается перед первой непроходимой клеткой', () => {
  assert.deepEqual(keys(geometry.areaCells({
    shape: 'line',
    origin: { x: 1, y: 1 },
    target: { x: 5, y: 1 },
    originMode: 'self',
    sizeFeet: 30,
    isWalkable: (point) => point.x < 4,
  })), ['2,1', '3,1'])
})

test('линия «от себя» совпадает с серверной формулой на эталоне free-line-cases', async () => {
  // Эталон пишет и сверяет `rust/crates/sk-rules/tests/free_line.rs`
  // (`self_line_cells`): все направления в квадрате 15×15, пологие углы и обрыв.
  const { readFile } = await import('node:fs/promises')
  const fixture = JSON.parse(await readFile(new URL('./fixtures/free-line-cases.json', import.meta.url), 'utf8'))
  assert.ok(fixture.cases.length > 200)
  for (const entry of fixture.cases) {
    const [ox, oy] = entry.origin
    const [tx, ty] = entry.toward
    const blocked = new Set(entry.blocked.map(([x, y]) => `${x},${y}`))
    const cells = geometry.selfLineCells({ x: ox, y: oy }, { x: tx, y: ty }, entry.length, (_previous, next) => !blocked.has(`${next.x},${next.y}`))
    assert.deepEqual(cells.map((cell) => [cell.x, cell.y]), entry.cells, `${entry.origin} → ${entry.toward}, длина ${entry.length}`)
    const area = geometry.areaCells({
      shape: 'line', origin: { x: ox, y: oy }, target: { x: tx, y: ty }, originMode: 'self', sizeFeet: entry.length * 5,
      isWalkable: (point) => !blocked.has(`${point.x},${point.y}`),
    })
    assert.deepEqual(new Set(keys(area)), new Set(entry.cells.map(([x, y]) => `${x},${y}`)))
  }
})

test('линию «от себя» обрывает закрытая кромка, как серверный sight_edge_blocked', () => {
  const cells = geometry.areaCells({
    shape: 'line', origin: { x: 0, y: 0 }, target: { x: 2, y: 1 }, originMode: 'self', sizeFeet: 40,
    isBlockedStep: (from, to) => from.x === 2 && to.x === 3,
  })
  assert.deepEqual(keys(cells), ['1,0', '1,1', '2,1'])
})

test('предпросмотр стены чётной длины не добавляет лишние пять футов', () => {
  for (const lengthFeet of [30, 50, 60]) {
    const cells = geometry.areaCells({
      shape: 'line', origin: { x: 2, y: 10 }, target: { x: 10, y: 10 },
      originMode: 'point', sizeFeet: lengthFeet,
    })
    assert.equal(cells.length, lengthFeet / 5)
    assert.equal(new Set(keys(cells)).size, cells.length)
  }
})

test('point-cube трактует размер как половину стороны и даёт ровное число клеток', () => {
  assert.deepEqual(keys(geometry.areaCells({
    shape: 'cube',
    origin: { x: 0, y: 0 },
    target: { x: 4, y: 4 },
    originMode: 'point',
    sizeFeet: 5,
  })), [
    '4,4', '5,4',
    '4,5', '5,5',
  ])
  assert.deepEqual(keys(geometry.areaCells({
    shape: 'cube',
    origin: { x: 0, y: 0 },
    target: { x: 4, y: 4 },
    originMode: 'point',
    sizeFeet: 10,
  })), [
    '3,3', '4,3', '5,3', '6,3',
    '3,4', '4,4', '5,4', '6,4',
    '3,5', '4,5', '5,5', '6,5',
    '3,6', '4,6', '5,6', '6,6',
  ], '20-футовый point-cube должен занимать 4×4, а не включительный 5×5')
})

test('self-cube трактует размер как направленное ребро', () => {
  assert.deepEqual(keys(geometry.areaCells({
    shape: 'cube',
    origin: { x: 2, y: 2 },
    target: { x: 6, y: 2 },
    originMode: 'self',
    sizeFeet: 15,
  })), [
    '3,1', '4,1', '5,1',
    '3,2', '4,2', '5,2',
    '3,3', '4,3', '5,3',
  ])
  assert.deepEqual(
    geometry.areaCells({ shape: 'cube', origin: { x: 2, y: 2 }, originMode: 'self', sizeFeet: 15 }),
    [],
    'self-cube без направления не должен подсвечивать область',
  )
})

test('предпросмотр возвращает и врагов, и союзников, но не выбывших', () => {
  const cells = geometry.areaCells({
    shape: 'sphere',
    origin: { x: 2, y: 2 },
    sizeFeet: 5,
  })
  const affected = geometry.affectedAreaActors(cells, [
    { id: 'caster', team: 'ally', x: 2, y: 2 },
    { id: 'friend', team: 'ally', x: 3, y: 2 },
    { id: 'enemy', team: 'enemy', x: 2, y: 3 },
    { id: 'fallen', team: 'enemy', x: 1, y: 2, alive: false },
    { id: 'far', team: 'enemy', x: 7, y: 7 },
  ])
  assert.deepEqual(affected.map((actor) => actor.id), ['caster', 'friend', 'enemy'])
})
