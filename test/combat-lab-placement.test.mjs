import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ arenaPlacement }] } = await compileClientModules(['src/combat-lab-placement.ts'])

test('элементаль занимает четыре клетки, не пересекает стену, край и гоблина', () => {
  const cells = Array.from({ length: 16 * 10 }, (_, i) => ({ x: i % 16, y: Math.floor(i / 16), type: 'floor' }))
  cells.find(cell => cell.x === 14 && cell.y === 4).type = 'wall'
  const placement = arenaPlacement({ height: 10, cells }, [{ id: 'air', size: 'large' }, { id: 'goblin', size: 'small' }])
  const goblin = { x: 15, y: 5, monsterId: 'goblin' }
  assert.equal(placement.fits({ ...goblin, monsterId: 'air' }, []), false)
  assert.equal(placement.fits({ x: 14, y: 5, monsterId: 'air' }, [goblin]), false)
  assert.equal(placement.fits({ x: 14, y: 3, monsterId: 'air' }, [goblin]), false)
  const free = placement.free('enemy', [goblin], 'air')
  assert.deepEqual(free, { x: 14, y: 6 })
  const elemental = { ...free, monsterId: 'air' }
  assert.equal(placement.fits({ x: 15, y: 7 }, [elemental]), false)
  assert.equal(placement.fits({ x: 15, y: 8 }, [elemental]), true)
  assert.equal(placement.fits(elemental, [goblin]), true)
})

test('авторская расстановка учитывает сторону, занятые точки и габариты, затем ищет свободную клетку', () => {
  const cells = Array.from({ length: 10 * 6 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10), type: 'floor' }))
  const spawnPoints = [
    { role: 'party', x: 2, y: 1 },
    { role: 'enemy', x: 9, y: 1 },
    { role: 'enemy', x: 6, y: 2 },
  ]
  const placement = arenaPlacement({ height: 6, cells, spawnPoints }, [{ id: 'bear', size: 'large' }])
  assert.deepEqual(placement.free('party', []), { x: 2, y: 1 })
  assert.deepEqual(placement.free('enemy', []), { x: 9, y: 1 })
  assert.deepEqual(placement.free('enemy', [], 'bear'), { x: 6, y: 2 })
  assert.deepEqual(placement.free('enemy', [{ x: 7, y: 3 }], 'bear'), { x: 8, y: 3 })
})

test('метрическая расстановка различает точки с общим якорем и проверяет полный габарит', () => {
  const cells = Array.from({ length: 36 }, (_, i) => ({ x: i % 6, y: Math.floor(i / 6), type: i === 9 ? 'wall' : 'floor' }))
  const { fits } = arenaPlacement({ height: 6, cells }, [{ id: 'bear', size: 'large' }])
  const actor = (x, z = 1.524) => ({ x: 1, y: 1, combat_point: { x, z } })
  assert.equal(fits(actor(1.95), [actor(1.1)]), true)
  assert.equal(fits(actor(1.5), [actor(1.1)]), false)
  assert.equal(fits(actor(1.1), [{ x: 1, y: 1 }]), false)
  assert.equal(fits(actor(2.4), []), false, 'якорь не соответствует точке')
  assert.equal(fits(actor(NaN), []), false)
  assert.equal(fits({ ...actor(1.95), monsterId: 'bear' }, []), true)
  assert.equal(fits({ ...actor(2.15), monsterId: 'bear' }, []), false, 'край заходит в стену')
  assert.equal(fits({ x: 0, y: 0, combat_point: { x: -.6, z: 0 } }, []), false)
  assert.equal(fits({ x: 0, y: 0, combat_point: { x: -.4, z: 0 } }, []), true)
})
