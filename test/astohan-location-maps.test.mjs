// Сетка сборщика: только реальные проходы, без прыжков через мебель или окна.
// Игровую проверку с движением, закрытой дверью и осмотром см. в astohan-cave-route-api.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { cellAt, deserializeTacticalMap, edgeBetween, reachableCells } from '../server/tactical-map.mjs'

const read = (file) => JSON.parse(readFileSync(new URL('../data/' + file + '.json', import.meta.url), 'utf8'))
const scenario = read('campaign-scenarios-v1').scenarios.find((s) => s.world_template_id === 'astohan-plains')
const maps = new Map(read('authored-location-maps-v1').maps.filter((m) => m.locationId.startsWith('astohan-'))
  .map((raw) => [raw.locationId, deserializeTacticalMap(raw)]))

function walk(map, { throughDoors = true, skip = [], blocked = () => false } = {}) {
  const blockedCells = new Set(map.props.filter((p) => p.blocksMove).flatMap((p) => p.footprint.map(({ x, y }) => x + ',' + y)))
  const floor = []
  for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
    const cell = cellAt(map, x, y)
    if (!cell?.passable || blockedCells.has(x + ',' + y)) continue
    if (cell.surface === 'water' || cell.hazardId || skip.includes(cell.zone) || blocked(cell)) blockedCells.add(x + ',' + y)
    else floor.push(x + ',' + y)
  }
  const start = map.spawnPoints.find((s) => s.role === 'party')
  const reached = reachableCells(map, start.x, start.y, { throughDoors, blockedCells })
  return { floor, reached }
}

function approach(map, reached, prop) {
  return prop.footprint.some(({ x, y }) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) =>
    reached.has((x + dx) + ',' + (y + dy)) && !edgeBetween(map, x, y, x + dx, y + dy)?.blocksMove))
}

test('на четырнадцати картах Асстохана можно подойти к постам, уликам, тайникам и местам появления', () => {
  assert.equal(scenario.locations.length, 14)
  for (const scene of scenario.locations) {
    const id = scene.location_id
    const map = maps.get(id)
    assert.ok(map, id)
    const { floor, reached } = walk(map)
    const props = new Map(map.props.map((p) => [p.id, p]))
    const targets = new Set([
      ...(scene.secrets ?? []).flatMap((clue) => clue.inspect_prop_ids ?? []),
      ...(scene.npcs ?? []).flatMap((npc) => npc.tags.filter((tag) => tag.startsWith('anchor:')).map((tag) => tag.slice(7))),
      ...map.props.filter((p) => ['strongbox', 'chest', 'footlocker'].includes(p.assetId)).map((p) => p.id),
    ])
    if (id === 'astohan-stormberg') targets.add('war-table')
    else for (const prop of read('authored-maps/' + id).props) if (prop.id) targets.add(id + ':' + prop.id)
    for (const target of targets) {
      assert.ok(props.has(target), target)
      assert.ok(approach(map, reached, props.get(target)), target + ' — нет подхода со свободной стороны')
    }
    for (const spawn of map.spawnPoints) assert.ok(reached.has(spawn.x + ',' + spawn.y), id + ' — отрезан пост ' + spawn.role)
    assert.deepEqual(floor.filter((key) => !reached.has(key)), [], id + ' — отрезанные сухие клетки')
  }
})

test('верхняя галерея и настил над осыпью выводят в лагерь в обход главного штрека, но не открывают тайник', () => {
  const map = maps.get('astohan-smugglers-cave')
  const letter = map.props.find((p) => p.id.endsWith(':letter-for-the-dragon'))
  const fire = map.props.find((p) => p.id.endsWith(':camp-campfire'))
  assert.ok(map.doors.some((door) => door.state === 'locked'))
  for (const skip of [['north-drift', 'upper-drift'], ['north-drift', 'mine-walk', 'collapsed-adit']]) {
    const { reached } = walk(map, { skip, throughDoors: false })
    assert.ok(approach(map, reached, fire), 'обход до костра при закрытых проходах ' + skip)
    assert.ok(!approach(map, reached, letter), 'письмо за запертой дверью')
  }
})

test('на скалу ведут два переката, береговой обход остаётся свободен', () => {
  const map = maps.get('astohan-mirror-lake')
  const rock = map.props.find((p) => p.id.endsWith(':mirror-rock-crown'))
  const fire = map.props.find((p) => p.id.endsWith(':fishers-campfire'))
  const { reached } = walk(map, { skip: ['stone-spit'] })
  assert.ok(approach(map, reached, fire))
  assert.ok(!approach(map, reached, rock))
  for (const north of [true, false]) {
    const crossing = walk(map, { blocked: (cell) => cell.zone === 'stone-spit' && (cell.y < 25) === north })
    assert.ok(approach(map, crossing.reached, rock), north ? 'подход с востока' : 'подход с севера')
  }
  assert.ok(rock.footprint.every(({ x, y }) => cellAt(map, x, y).elevation === 10))
})
