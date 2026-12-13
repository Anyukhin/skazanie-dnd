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
