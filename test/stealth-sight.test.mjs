import { strict as assert } from 'node:assert'
import test from 'node:test'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ sightTiles, guardYaw }, { tacticalMapFromCells }, { projectWorldCombat }] } =
  await compileClientModules(['src/stealth-sight.ts', 'src/tactical-map-client.ts', 'src/open-world-combat.ts'])
const eye = { x: 2, y: 3 }
const map = (patch = {}) => tacticalMapFromCells(Array.from({ length: 91 }, (_, i) =>
  ({ x: i % 13, y: Math.floor(i / 13), type: 'floor', revealed: true, ...(i === 43 && patch) })))
const at = (tiles, x, y = 3) => tiles.find(t => t.x === x && t.y === y)

test('Часовой смотрит в центр, сектор ограничен 90 градусами и 40 футами', () => {
  const board = map(), tiles = sightTiles(board, eye)
  assert.equal(guardYaw(board, eye), Math.PI / 2)
  assert.equal(at(tiles, 3).close, true)
  assert.ok(at(tiles, 3, 4))
  assert.ok(!at(tiles, 3, 5))
  assert.ok(!at(tiles, 1))
  assert.ok(at(tiles, 10).border)
  assert.ok(!at(tiles, 11))
  assert.deepEqual(sightTiles(board, eye, [{ id: 'blinded' }]), [])
  assert.deepEqual(sightTiles(board, eye, [{ id: 'hidden' }]), [])
})

test('У стены и тумана войны конус обрывается, неоткрытый источник не рисуется', () => {
  for (const patch of [{ type: 'wall' }, { revealed: false }]) {
    const tiles = sightTiles(map(patch), eye)
    assert.ok(at(tiles, 3).border)
    assert.ok(!at(tiles, 4))
    assert.ok(!at(tiles, 5))
  }
  assert.deepEqual(sightTiles(map({ revealed: false }), { x: 4, y: 3 }), [])
})

test('У патруля игра передаёт только открытые участки конуса при приседании', () => {
  const hero = { id: 'hero', character: 'Лада', x: 3, y: 3, hp: 10 }
  const state = {
    scene: { location_id: 'bandit-camp-a', cells: [] },
    mechanics: { combat: { active: true }, conditions: { hero: [{ id: 'hidden', check_total: 77 }] } },
    city_jobs: [{ kind: 'bandits', stage: 'investigating', site: { x: 1106, z: 321, name: 'Луг' } }],
    enemies: [{ id: 'eye', name: 'Часовой', ...eye, alive: true }, { id: 'secret', x: 4, y: 3, alive: true }],
  }
  const project = () => projectWorldCombat(state, hero, [hero], { reachable: [] },
    { center: state.city_jobs[0].site, originCell: { x: 6, y: 3 } }, map({ revealed: false }))
  const dto = project()
  assert.ok(at(dto.actors.find(a => a.id === 'eye').sight.tiles, 3))
  assert.ok(!at(dto.actors.find(a => a.id === 'eye').sight.tiles, 5))
  assert.doesNotMatch(JSON.stringify(dto), /secret|check_total/)
  state.mechanics.conditions = {}
  assert.equal(project().actors.find(a => a.id === 'eye').sight, undefined)
})
