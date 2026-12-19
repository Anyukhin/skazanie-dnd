import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { addProp, createTacticalMap, legacyCellsFromTacticalMap, serializeTacticalMap, setCell, setDoor } from '../server/tactical-map.mjs'
import { publicSceneFor } from '../server/viewer-projection.mjs'

const testRoot = mkdtempSync(join(tmpdir(), 'skazanie-tactical-ui-'))
const buildDir = join(testRoot, 'build')
const runtimeServerDir = join(testRoot, 'server')
mkdirSync(buildDir, { recursive: true })
mkdirSync(runtimeServerDir, { recursive: true })
copyFileSync(new URL('../server/circular-area-geometry.mjs', import.meta.url), join(runtimeServerDir, 'circular-area-geometry.mjs'))
copyFileSync(new URL('../server/actor-footprint.mjs', import.meta.url), join(runtimeServerDir, 'actor-footprint.mjs'))
const compiler = fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url))
const source = fileURLToPath(new URL('../src/tactical-ui.ts', import.meta.url))
// Предпросмотр маршрута спрашивает у карты состояние дверей, поэтому её чтение
// компилируется рядом: без второго модуля импорт из собранного файла не
// разрешится, и тест упадёт ещё до первой проверки.
const mapClientSource = fileURLToPath(new URL('../src/tactical-map-client.ts', import.meta.url))
const areaGeometrySource = fileURLToPath(new URL('../src/area-geometry.ts', import.meta.url))
const compiled = spawnSync(process.execPath, [compiler, '--ignoreConfig', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler', '--skipLibCheck', '--outDir', buildDir, source, mapClientSource, areaGeometrySource], { encoding: 'utf8' })
assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout)
const jsFile = join(buildDir, 'tactical-ui.js')
const moduleFile = join(buildDir, 'tactical-ui.mjs')
// Импорт внутри собранного файла указывает на './tactical-map-client' без
// расширения — Node такой путь не разрешает, поэтому сосед переименовывается в
// точности под него.
renameSync(join(buildDir, 'tactical-map-client.js'), join(buildDir, 'tactical-map-client'))
renameSync(join(buildDir, 'area-geometry.js'), join(buildDir, 'area-geometry'))
renameSync(join(buildDir, 'terrain-marks.js'), join(buildDir, 'terrain-marks'))
renameSync(jsFile, moduleFile)
const tacticalUi = await import(pathToFileURL(moduleFile).href)
const mapClient = await import(pathToFileURL(join(buildDir, 'tactical-map-client')).href)
process.on('exit', () => rmSync(testRoot, { recursive: true, force: true }))

function movementReasons(current, actor, remainingFeet, paths) {
  const occupied = tacticalUi.occupiedBoardPositions(current, actor.id)
  return new Map(current.scene.cells.map((cell) => {
    const key = tacticalUi.boardPositionKey(cell.x, cell.y)
    return [key, tacticalUi.movementCellReason(cell, occupied.has(key), remainingFeet, paths.get(key))]
  }))
}

function state() {
  const cells = Array.from({ length: 15 }, (_, index) => ({
    x: index % 5,
    y: Math.floor(index / 5),
    type: 'floor',
    revealed: true,
  }))
  cells.find((cell) => cell.x === 2 && cell.y === 1).type = 'wall'
  return {
    players: [
      { id: 'hero', x: 0, y: 1, hp: 10 },
      { id: 'ally', x: 1, y: 1, hp: 10 },
    ],
    enemies: [{ id: 'enemy', x: 3, y: 1, alive: true }],
    actors: [],
    scene: { cells },
  }
}

test('страж занимает только своё пространство и освобождает его при исчезновении', () => {
  const current = state()
  current.mechanics = { active_effects: [{
    id: 'guard', spell_id: 'guardian-of-faith', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
    guardian_cells: [{ x: 1, y: 0 }],
  }] }
  const occupied = tacticalUi.occupiedBoardPositions(current)
  assert.equal(occupied.has('1,0'), true)
  assert.equal(occupied.has('0,0'), false)
  current.mechanics.active_effects = []
  assert.equal(tacticalUi.occupiedBoardPositions(current).has('1,0'), false)
})

test('предпросмотр огибает весь размер предмета и не предлагает клетку внутри него', () => {
  const current = state()
  current.players = [current.players[0]]
  current.enemies = []
  current.scene.cells.forEach((cell) => { cell.type = 'floor' })
  const zero = () => new Uint8Array(15)
  const full = () => Uint8Array.from({ length: 15 }, () => 1)
  const map = {
    width: 5, height: 3,
    layers: { present: full(), passable: full(), revealed: full(), moveCost: full(), surface: zero(), material: zero(), variant: zero(), elevation: zero(), zoneId: zero() },
    hazards: {}, edges: {}, doors: [], zones: [],
    props: [{ id: 'painted:long-table', x: 2.5, y: 1.5, blocksMove: true, footprint: [{ x: 2, y: 1 }, { x: 3, y: 1 }] }],
  }
  const paths = tacticalUi.buildMovementPaths(current, current.players[0], 5, map)
  assert.equal(paths.has('2,1'), false)
  assert.equal(paths.has('3,1'), false)
  assert.equal(paths.get('4,1').costFeet, 30)
  assert.ok(paths.get('4,1').path.every((cell) => cell.y !== 1 || ![2, 3].includes(cell.x)))
})

test('площадь актора читается из versioned metadata и центрируется по anchor', () => {
  const actor = { id: 'ogre', x: 2, y: 3, footprint: { version: 1, size: 2 } }
  assert.equal(tacticalUi.actorFootprintSize(actor), 2)
  assert.deepEqual(tacticalUi.actorFootprintCells(actor), [
    { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 2, y: 4 }, { x: 3, y: 4 },
  ])
  assert.deepEqual(tacticalUi.actorFootprintLayout(actor), {
    cells: [
      { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 2, y: 4 }, { x: 3, y: 4 },
    ],
    minX: 2, minY: 3, maxX: 3, maxY: 4,
    width: 2, height: 2, center: { x: 3, y: 4 }, size: 2,
  })
  assert.equal(tacticalUi.actorFootprintSize({ id: 'legacy', x: 0, y: 0, size: 'huge' }), 1)
  assert.deepEqual(tacticalUi.actorFootprintCells({ id: 'legacy', x: 0, y: 0, footprint: { version: 2, size: 4 } }), [{ x: 0, y: 0 }])
})

test('полная площадь актора и видимые клетки не проходят сквозь туман', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true } })
  const actor = { id: 'ogre', x: 1, y: 1, footprint: { version: 1, size: 2 } }
  assert.equal(tacticalUi.actorFootprintFullyRevealed(map, actor), true)
  assert.deepEqual(tacticalUi.actorFootprintVisibleCells(map, actor), tacticalUi.actorFootprintCells(actor))
  setCell(map, 2, 2, { revealed: false })
  assert.equal(tacticalUi.actorFootprintFullyRevealed(map, actor), false)
  assert.deepEqual(tacticalUi.actorFootprintVisibleCells(map, actor), [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }])
})

test('размер и центр презентации уменьшаются до anchor при частичном тумане', () => {
  const map = createTacticalMap({ width: 6, height: 6, fill: { passable: true, revealed: true } })
  const actor = { id: 'giant', x: 1, y: 2, footprint: { version: 1, size: 3 } }
  assert.equal(tacticalUi.actorPresentationSize(map, actor), 3)
  assert.deepEqual(tacticalUi.actorPresentationCenter(map, actor), { x: 2.5, y: 3.5 })
  assert.deepEqual(tacticalUi.actorPresentationCenter(map, actor, { x: 1.25, y: 2.5 }), { x: 2.75, y: 4 })
  setCell(map, 3, 4, { revealed: false })
  assert.equal(tacticalUi.actorPresentationSize(map, actor), 1)
  assert.deepEqual(tacticalUi.actorPresentationCenter(map, actor), { x: 1.5, y: 2.5 })
})

test('дальность до цели считается от ближайших краёв площадей', () => {
  const large = { id: 'large', x: 0, y: 0, footprint: { version: 1, size: 2 } }
  const huge = { id: 'huge', x: 2, y: 0, footprint: { version: 1, size: 3 } }
  assert.equal(tacticalUi.actorDistanceFeet(large, { x: 2, y: 0 }), 5)
  assert.equal(tacticalUi.actorDistanceFeet(large, huge), 5)
  assert.equal(tacticalUi.actorDistanceFeet({ id: 'legacy', x: 0, y: 0 }, { x: 1, y: 0 }), 5)
})

test('площадной предпросмотр выпускается из каждой открытой клетки крупного актора', () => {
  const map = createTacticalMap({ width: 8, height: 4, fill: { passable: true, revealed: true } })
  const actor = { id: 'large', x: 0, y: 1, footprint: { version: 1, size: 2 } }
  const preview = tacticalUi.areaCellsForActor({
    shape: 'cube', origin: actor, target: { x: 6, y: 1 }, originMode: 'self', sizeFeet: 10,
    cellFeet: 5, bounds: { minX: 0, minY: 0, maxX: 7, maxY: 3 },
  }, actor, map)
  assert.ok(preview.some((point) => point.x === 3 && point.y === 1), 'вторая клетка 2×2 должна дать свой край области')

  const huge = { id: 'huge', x: 0, y: 1, footprint: { version: 1, size: 3 } }
  const hugePreview = tacticalUi.areaCellsForActor({
    shape: 'cube', origin: huge, target: { x: 7, y: 1 }, originMode: 'self', sizeFeet: 10,
    cellFeet: 5, bounds: { minX: 0, minY: 0, maxX: 7, maxY: 3 },
  }, huge, map)
  assert.ok(hugePreview.some((point) => point.x === 4 && point.y === 1), 'третья клетка 3×3 должна дать свой край области')
})

test('предпросмотр занимает все клетки footprint другого актора', () => {
  const current = state()
  current.scene.cells = Array.from({ length: 20 }, (_, index) => ({
    x: index % 5, y: Math.floor(index / 5), type: 'floor', revealed: true,
  }))
  current.players = [{ id: 'hero', x: 0, y: 0, hp: 10, footprint: { version: 1, size: 1 } }]
  current.enemies = [{ id: 'ogre', x: 2, y: 0, alive: true, footprint: { version: 1, size: 2 } }]
  const paths = tacticalUi.buildMovementPaths(current, current.players[0], 5)
  assert.equal(paths.has('1,0'), true)
  assert.equal(paths.has('2,0'), false)
  assert.equal(paths.has('3,0'), false)
  assert.equal(paths.get('4,0')?.path.some((point) => point.y > 0), true)
})

test('предпросмотр не пересекает стену между клетками пола и пропускает открытую дверь', () => {
  const current = state()
  current.players = [current.players[0]]
  current.enemies = []
  current.scene.cells.forEach((cell) => { cell.type = 'floor' })
  const zero = () => new Uint8Array(15)
  const full = () => Uint8Array.from({ length: 15 }, () => 1)
  const map = {
    width: 5, height: 3,
    layers: { present: new Uint8Array([255, 127]), passable: new Uint8Array([255, 127]), revealed: new Uint8Array([255, 127]), moveCost: full(), surface: zero(), material: zero(), variant: zero(), elevation: zero(), zoneId: zero() },
    hazards: {}, edges: {}, doors: [], zones: [], props: [],
  }
  for (let y = 0; y < 3; y += 1) map.edges[`1,${y},e`] = { x: 1, y, dir: 'e', kind: 'wall', blocksMove: true }
  assert.equal(tacticalUi.buildMovementPaths(current, current.players[0], 5, map).has('4,1'), false)
  map.edges['1,1,e'] = { x: 1, y: 1, dir: 'e', kind: 'door', doorId: 'study' }
  map.doors.push({ id: 'study', state: 'closed' })
  assert.equal(tacticalUi.buildMovementPaths(current, current.players[0], 5, map).has('4,1'), false)
  map.doors[0].state = 'open'
  assert.equal(tacticalUi.buildMovementPaths(current, current.players[0], 5, map).get('4,1').costFeet, 20)
})

test('предпросмотр сохраняет серверную баррикаду при чтении открытой двери', () => {
  const serverMap = createTacticalMap({ width: 4, height: 1, locationId: 'barricade', seed: 'barricade' })
  for (let x = 0; x < 4; x += 1) setCell(serverMap, x, 0, { passable: true, revealed: true })
  setDoor(serverMap, { id: 'study', x: 1, y: 0, dir: 'e', state: 'open', barricade: { material_item_id: 'plank', actor_id: 'hero', previous_state: 'open', side_x: 1, side_y: 0 } })
  const current = { players: [{ id: 'hero', x: 0, y: 0, hp: 10 }], enemies: [], actors: [], scene: { cells: legacyCellsFromTacticalMap(serverMap) } }
  const map = mapClient.decodeTacticalMap(serializeTacticalMap(serverMap))
  assert.equal(tacticalUi.buildMovementPaths(current, current.players[0], 5, map).has('3,0'), false)
})

test('публичная проекция блокирует видимую часть скрытого prop в предпросмотре', () => {
  const source = createTacticalMap({ width: 5, height: 2, fill: { passable: true, revealed: true } })
  addProp(source, {
    id: 'private-table', assetId: 'table_long', x: 2.5, y: 0.5, blocksMove: true,
    footprint: [{ x: 2, y: 0 }, { x: 3, y: 0 }],
  })
  setCell(source, 3, 0, { revealed: false })
  const projected = publicSceneFor({
    cells: legacyCellsFromTacticalMap(source),
    map: serializeTacticalMap(source),
  })
  const visibleCell = projected.cells.find((cell) => cell.x === 2 && cell.y === 0)
  const hiddenCell = projected.cells.find((cell) => cell.x === 3 && cell.y === 0)
  assert.equal(visibleCell?.movementBlocked, true)
  assert.equal(hiddenCell?.movementBlocked, undefined)
  assert.equal(projected.map.props.length, 0, 'неполный footprint не должен выдать prop')
  assert.doesNotMatch(JSON.stringify(projected), /private-table|table_long|footprint/u)

  const map = mapClient.decodeTacticalMap(projected.map)
  assert.ok(map)
  const current = {
    players: [{ id: 'hero', x: 0, y: 0, hp: 10 }], enemies: [], actors: [], scene: projected,
  }
  const paths = tacticalUi.buildMovementPaths(current, current.players[0], 5, map)
  assert.equal(paths.has('2,0'), false, 'путь не должен входить в видимую часть скрытого prop')
  const route = paths.get('4,0')
  assert.ok(route)
  assert.ok(route.path.some((cell) => cell.y === 1), 'серверно разрешённый обход должен остаться в preview')
  assert.ok(route.path.every((cell) => cell.x !== 2 || cell.y !== 0))
})

test('предпросмотр строит кратчайший легальный маршрут и считает стоимость до отправки команды', () => {
  const current = state()
  const paths = tacticalUi.buildMovementPaths(current, current.players[0], 5)
  const route = paths.get('2,0')

  assert.deepEqual(route, {
    path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }],
    baseCostFeet: 15,
    difficultTerrainFeet: 0,
    crawlingFeet: 0,
    costFeet: 15,
  })
  assert.equal(paths.has('1,1'), false, 'занятая союзником клетка не входит в маршруты')
})

test('предпросмотр учитывает пост присутствующего NPC и огибает его', () => {
  const current = state()
  current.players = [current.players[0]]
  current.enemies = []
  current.scene_npcs = [{ id: 'marta', x: 1, y: 1, alive: true, stance: 'hostile' }]
  const paths = tacticalUi.buildMovementPaths(current, current.players[0], 5)
  assert.equal(paths.has('1,1'), false, 'клетка NPC не должна становиться конечной точкой')
  assert.equal(paths.get('4,1')?.path.some((cell) => cell.x === 1 && cell.y === 1), false, 'маршрут не должен проходить через NPC')
  assert.equal(movementReasons(current, current.players[0], 30, paths).get('1,1'), 'Клетка занята')
})

test('предпросмотр пропускает мирного NPC транзитом, но полностью закрывает враждебного', () => {
  const current = {
    players: [{ id: 'hero', x: 0, y: 0, hp: 10 }],
    enemies: [],
    actors: [],
    scene_npcs: [{ id: 'marta', x: 2, y: 0, alive: true, stance: 'neutral' }],
    scene: { cells: Array.from({ length: 5 }, (_, x) => ({ x, y: 0, type: 'floor', revealed: true })) },
  }
  let paths = tacticalUi.buildMovementPaths(current, current.players[0], 5)
  assert.equal(paths.has('2,0'), false)
  assert.deepEqual(paths.get('3,0')?.path, [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }])
  current.scene_npcs[0].stance = 'hostile'
  paths = tacticalUi.buildMovementPaths(current, current.players[0], 5)
  assert.equal(paths.has('3,0'), false)
})

test('предпросмотр ведёт сквозь союзника по цене труднопроходимой местности, но не сквозь врага', () => {
  // Узкий проход: жрица стоит между воином и врагом (прогон Асстохана,
  // 2026-10-06). Сервер теперь пропускает сквозь союзника — предпросмотр
  // обязан показать тот же маршрут и ту же цену.
  const current = {
    players: [{ id: 'warrior', x: 0, y: 0, hp: 10 }, { id: 'priest', x: 1, y: 0, hp: 10 }],
    enemies: [{ id: 'wolf', x: 5, y: 0, alive: true }],
    actors: [],
    scene: { cells: Array.from({ length: 7 }, (_, x) => ({ x, y: 0, type: 'floor', revealed: true })) },
  }
  const paths = tacticalUi.buildMovementPaths(current, current.players[0], 5)
  assert.equal(paths.has('1,0'), false, 'на клетке союзника не встать')
  assert.deepEqual(paths.get('3,0')?.path, [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }])
  assert.equal(paths.get('3,0')?.costFeet, 20)
  assert.equal(paths.get('3,0')?.difficultTerrainFeet, 5)
  assert.equal(paths.has('6,0'), false, 'сквозь врага пути нет')
})

test('труднопроходимая область удваивает только затронутые шаги и объясняет стоимость', () => {
  const current = state()
  current.mechanics = {
    active_effects: [{
      id: 'web',
      center: { x: 1, y: 0 },
      radius_feet: 0,
      difficult_terrain: true,
    }],
  }
  const paths = tacticalUi.buildMovementPaths(current, current.players[0], 5)
  const route = paths.get('2,0')

  assert.deepEqual(route, {
    path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }],
    baseCostFeet: 15,
    difficultTerrainFeet: 5,
    crawlingFeet: 0,
    costFeet: 20,
  })
  assert.equal(tacticalUi.movementCostLabel(route), '20 фт (15 фт пути + 5 фт за трудную местность)')
  assert.equal(
    movementReasons(current, current.players[0], 15, paths).get('2,0'),
    'Нужно 20 фт, осталось 15 фт',
  )
})

test('пересечение зарослей и грязи берёт максимальную цену шага с пределом 4', () => {
  const current = state()
  const cells = [{ x: 1, y: 0 }]
  current.mechanics = {
    active_effects: [
      { id: 'mud', cells, difficult_terrain: true },
      { id: 'growth', cells, difficult_terrain: true, movement_cost_multiplier: 4 },
    ],
  }
  const route = () => tacticalUi.buildMovementPaths(current, current.players[0], 5).get('2,0')
  assert.equal(route().costFeet, 30)
  assert.equal(route().difficultTerrainFeet, 15)
  current.mechanics.active_effects[1].movement_cost_multiplier = 9999
  assert.equal(route().costFeet, 30)
  current.mechanics.conditions = { hero: [{ id: 'prone' }] }
  assert.equal(route().costFeet, 45)
  current.mechanics.conditions.hero.push({ id: 'freedom-of-movement' })
  assert.equal(route().costFeet, 30)
})

test('Хождение по воде ведёт на берег, не предлагает остановку на воде или путь через туман', () => {
  const current = state()
  current.players = [current.players[0]]
  current.enemies = []
  current.ruleset_id = 'dnd_5e_2014'
  current.scene.cells.forEach(cell => { cell.type = cell.x === 1 ? 'water' : 'floor' })
  const route = () => tacticalUi.buildMovementPaths(current, current.players[0])
  assert.equal(route().has('2,1'), false)
  current.mechanics = { conditions: { hero: [{ id: 'water-walk' }] } }
  assert.equal(route().has('1,1'), false)
  assert.equal(route().get('2,1')?.costFeet, 10)
  current.scene.cells.forEach(cell => { if (cell.type === 'water') cell.revealed = false })
  assert.equal(route().has('2,1'), false)
})

test('клеточный moveCost карты также считается труднопроходимым без двойной доплаты', () => {
  const current = state()
  current.mechanics = {
    active_effects: [{
      id: 'mud',
      center: { x: 1, y: 0 },
      radius_feet: 0,
      difficult_terrain: true,
    }],
  }
  const map = {
    width: 5,
    height: 3,
    layers: {
      present: Uint8Array.from({ length: 15 }, () => 1),
      passable: Uint8Array.from({ length: 15 }, () => 1),
      revealed: Uint8Array.from({ length: 15 }, () => 1),
      moveCost: Uint8Array.from({ length: 15 }, (_, index) => index === 1 ? 2 : 1),
      surface: new Uint8Array(15),
      material: new Uint8Array(15),
      variant: new Uint8Array(15),
      elevation: new Int8Array(15),
      zoneId: new Uint8Array(15),
    },
    hazards: {}, edges: {}, doors: [], zones: [],
  }
  const route = tacticalUi.buildMovementPaths(current, current.players[0], 5, map).get('2,0')
  assert.equal(route.costFeet, 20, 'одна клетка остаётся x2, даже если оба источника совпали')
  assert.equal(route.difficultTerrainFeet, 5)
})

test('предпросмотр учитывает ползание и Свободу перемещения по серверной формуле', () => {
  const current = state()
  current.mechanics = {
    conditions: { hero: [{ id: 'prone' }] },
    active_effects: [{
      id: 'mud',
      center: { x: 1, y: 0 },
      radius_feet: 0,
      difficult_terrain: true,
    }],
  }
  const crawling = tacticalUi.buildMovementPaths(current, current.players[0], 5).get('2,0')
  assert.deepEqual(crawling, {
    path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }],
    baseCostFeet: 15,
    difficultTerrainFeet: 5,
    crawlingFeet: 15,
    costFeet: 35,
  })
  assert.equal(
    tacticalUi.movementCostLabel(crawling),
    '35 фт (15 фт пути + 5 фт за трудную местность + 15 фт ползком)',
  )

  current.mechanics.conditions.hero.push({ id: 'freedom-of-movement' })
  const free = tacticalUi.buildMovementPaths(current, current.players[0], 5).get('2,0')
  assert.equal(free.difficultTerrainFeet, 0)
  assert.equal(free.crawlingFeet, 15)
  assert.equal(free.costFeet, 30)
  assert.equal(tacticalUi.movementCostLabel(free), '30 фт (15 фт пути + 15 фт ползком)')
})

test('предпросмотр выбирает более длинный, но дешёвый путь вокруг трудной местности', () => {
  const current = state()
  current.scene.cells = Array.from({ length: 2 }, (_, y) => (
    Array.from({ length: 5 }, (_, x) => ({ x, y, type: 'floor', revealed: true }))
  )).flat()
  current.players = [current.players[0]]
  current.enemies = []
  current.players[0].x = 0
  current.players[0].y = 1
  current.mechanics = {
    active_effects: [{
      id: 'mud-strip',
      difficult_terrain: true,
      cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }],
    }],
  }

  const route = tacticalUi.buildMovementPaths(current, current.players[0]).get('4,1')
  assert.ok(route)
  assert.equal(route.costFeet, 30)
  assert.equal(route.baseCostFeet, 30)
  assert.equal(route.difficultTerrainFeet, 0)
  assert.equal(route.crawlingFeet, 0)
  assert.ok(route.path.some((cell) => cell.y === 0))
})

test('серверный дедлайн превращается только в отображаемый обратный отсчёт', () => {
  const clock = {
    turn_id: 'event:turn-1',
    actor_ids: ['hero'],
    round: 1,
    active_index: 0,
    started_at: '2026-07-30T12:00:00.000Z',
    deadline_at: '2026-07-30T12:02:00.000Z',
    duration_ms: 120_000,
  }
  assert.deepEqual(tacticalUi.turnClockPresentation(clock, Date.parse('2026-07-30T12:01:45.100Z')), {
    remainingMs: 14_900,
    remainingSeconds: 15,
    label: '0:15',
    remainingRatio: 14_900 / 120_000,
    urgent: true,
    expired: false,
  })
  assert.equal(
    tacticalUi.turnClockPresentation(clock, Date.parse('2026-07-30T12:03:00.000Z')).label,
    '0:00',
  )
  assert.equal(tacticalUi.turnClockPresentation(null), null)
  assert.equal(tacticalUi.turnClockPresentation({ ...clock, duration_ms: 0 }), null)
})

test('недоступные клетки получают конкретную причину', () => {
  const current = state()
  const actor = current.players[0]
  const paths = tacticalUi.buildMovementPaths(current, actor, 5)
  const reasons = movementReasons(current, actor, 15, paths)

  assert.equal(reasons.get('1,1'), 'Клетка занята')
  assert.equal(reasons.get('2,1'), 'Клетка непроходима')
  assert.equal(reasons.get('4,0'), 'Нужно 25 фт, осталось 15 фт')
  assert.equal(reasons.get('2,0'), null)
})

test('подсказки учитывают всю площадь врага и обновляются после его гибели', () => {
  const current = state()
  const actor = current.players[0]
  current.enemies[0].footprint = { version: 1, size: 2 }
  const reasons = () => movementReasons(current, actor, 50, tacticalUi.buildMovementPaths(current, actor))
  const before = reasons()
  current.enemies[0].alive = false
  const after = reasons()
  for (const key of ['3,1', '4,1', '3,2', '4,2']) {
    assert.equal(before.get(key), 'Клетка занята')
    assert.equal(after.get(key), null)
  }
})

test('проверка цели блокирует ошибочную UI-команду и объясняет причину', () => {
  const base = {
    selected: true,
    economyReady: true,
    targetAlive: true,
    targetTeam: 'enemy',
    acceptedTarget: 'enemy',
    distanceFeet: 20,
    rangeFeet: 30,
    clearTrajectory: true,
  }

  assert.deepEqual(tacticalUi.evaluateCombatTarget(base), { allowed: true, reason: null })
  assert.match(tacticalUi.evaluateCombatTarget({ ...base, economyReady: false }).reason, /экономики хода/)
  assert.deepEqual(tacticalUi.evaluateCombatTarget({ ...base, economyReady: false, unavailableReason: 'Нужна свободная рука' }), { allowed: false, reason: 'Нужна свободная рука' })
  assert.equal(tacticalUi.evaluateCombatTarget({ ...base, selected: false, economyReady: false, unavailableReason: 'Нужна свободная рука' }).reason, 'Сейчас этим участником нельзя командовать')
  assert.equal(tacticalUi.evaluateCombatTarget({ ...base, distanceFeet: 35 }).reason, 'Цель в 35 фт: дальность 30 фт')
  assert.equal(tacticalUi.evaluateCombatTarget({ ...base, clearTrajectory: false }).reason, 'Линию до цели перекрывает стена')
  assert.equal(tacticalUi.evaluateCombatTarget({ ...base, targetTeam: 'ally' }).reason, 'Это действие требует противника')
})

test('состояния честно помечаются как работающие, частичные или marker-only', () => {
  const first = tacticalUi.conditionPresentation({ id: 'longstrider', effect_id: 'longstrider-a' })
  const second = tacticalUi.conditionPresentation({ id: 'longstrider', effect_id: 'longstrider-b' })
  assert.equal(first.label, 'Скороход')
  assert.equal(first.status, 'implemented')
  assert.notEqual(first.instanceKey, second.instanceKey, 'два источника должны иметь разные ключи представления')
  assert.notEqual(first.instanceKey, tacticalUi.conditionPresentation({ id: 'blessed', effect_id: 'longstrider-a' }).instanceKey, 'разные условия одного инстанса не конфликтуют')
  assert.equal(tacticalUi.conditionPresentation({ id: 'unconscious' }).status, 'implemented')
  assert.equal(tacticalUi.conditionPresentation({ id: 'prone' }).status, 'partial')
  assert.equal(tacticalUi.conditionPresentation({ id: 'hidden' }).label, 'Скрыт')
  const resistance = tacticalUi.conditionPresentation({ id: 'resistance-d4', duration: 'concentration' })
  assert.equal(resistance.label, 'Бонус спасброска: 1к4')
  assert.match(resistance.explanation, /к одному спасброску.*до или после броска/u)
  const elementalCharge = tacticalUi.conditionPresentation({ id: 'absorbing-element-rider:fire', duration: 'until-next-own-turn-end' })
  assert.equal(elementalCharge.label, 'Стихийный заряд: огня')
  assert.equal(elementalCharge.duration, 'до конца следующего собственного хода')
  assert.match(elementalCharge.explanation, /Следующая собственная ближняя атака.*до конца следующего собственного хода/u)
  assert.doesNotMatch(`${elementalCharge.label} ${elementalCharge.explanation}`, /absorbing-element/u)
  const unknown = tacticalUi.conditionPresentation({ id: 'homebrew-omen', duration: 'rounds:3' })
  assert.equal(unknown.status, 'marker')
  assert.match(unknown.explanation, /пока не применяются/)
  assert.equal(unknown.duration, 'раундов: 3')
  assert.equal(tacticalUi.conditionPresentation('disengaged').label, 'Отход')
})

test('новые spell conditions получают русскую подпись и partial-статус', () => {
  const protectedEnergy = tacticalUi.conditionPresentation({ id: 'protected-from-energy:fire', duration: 'concentration' })
  assert.equal(protectedEnergy.label, 'Защита от энергии: огня')
  assert.equal(protectedEnergy.status, 'partial')
  assert.match(protectedEnergy.explanation, /Сопротивление урону огня/u)

  const borrowed = tacticalUi.conditionPresentation({ id: 'borrowed-knowledge:athletics', duration: 'seconds:3600' })
  assert.equal(borrowed.label, 'Заимствованное знание: Атлетика')
  assert.equal(borrowed.status, 'partial')
  assert.match(borrowed.explanation, /владение навыком «Атлетика»/u)

  const empowered = tacticalUi.conditionPresentation({ id: 'skill-empowerment:arcana', duration: 'concentration' })
  assert.equal(empowered.label, 'Усиление навыка: Магия')
  assert.equal(empowered.status, 'partial')
  assert.match(empowered.explanation, /Бонус мастерства.*«Магия» удвоен/u)

  for (const [id, duration, name, term] of [
    ['mind-whip', 'until-next-target-turn-end', 'Психическая плеть Таши', 'до конца следующего хода цели'],
    ['frozen-statue', 'until-thawed', 'Ледяная статуя', 'до оттаивания'],
  ]) {
    const condition = tacticalUi.conditionPresentation({ id, duration })
    assert.equal(condition.label, name)
    assert.equal(condition.duration, term)
    assert.equal(condition.status, 'implemented')
  }
  assert.equal(tacticalUi.conditionPresentation({ id: 'enervated' }).label, 'Обессиливание')
  assert.equal(tacticalUi.conditionPresentation({ id: 'enervated' }).status, 'partial')
  assert.equal(tacticalUi.conditionPresentation({ id: 'shillelagh' }).label, 'Дубинка')
  assert.equal(tacticalUi.conditionPresentation({ id: 'shillelagh' }).status, 'partial')
  for (const id of ['stoneskin', 'circle-of-power', 'aura-of-vitality', 'aura-of-purity-source', 'protection-from-evil-and-good', 'hit-point-maximum-reduced', 'protected-from-poison', 'aid-hit-point-maximum:10']) {
    const condition = tacticalUi.conditionPresentation(id)
    assert.equal(condition.status, 'partial', id)
    assert.match(condition.label, /[А-Яа-яЁё]/u)
    assert.doesNotMatch(condition.explanation, /только маркер/u)
  }
  for (const [id, label] of [
    ['compelled', 'Принуждение'], ['compulsion-direction', 'Направление задано Принуждением'],
    ['confused', 'Смятение'], ['confusion-turn', 'Ход определён Смятением'], ['staggering-smite', 'Оглушающая кара'],
    ['eyebite-sickened', 'Слабость от Разящего ока'], ['bestow-curse:dex', 'Проклятие Ловкости'],
    ['bestow-curse:waste-action', 'Проклятие потери действия'], ['magical-sleep', 'Магический сон'],
  ]) {
    const condition = tacticalUi.conditionPresentation({ id })
    assert.equal(condition.label, label)
    assert.equal(condition.status, 'partial')
  }
})

test('смазанный клинок читается в обеих формах: и чужой без ключа, и свой с ключом', () => {
  // Проекция обезличивает только карман противника (`publicConditionsFor`,
  // `server/viewer-projection.mjs`), поэтому в клиент приезжают две формы
  // одного состояния. Подписи под непрозрачную форму подходят только
  // противнику: без запасной ветки над своей фишкой вставало
  // «Weapon Coated:hero Blade», собранное общим гуманизатором из ключа вещи.
  const foe = tacticalUi.conditionPresentation({ id: 'weapon-coated' })
  assert.equal(foe.label, 'Клинок смазан чем-то тёмным')
  assert.equal(foe.status, 'implemented')
  const own = tacticalUi.conditionPresentation({ id: 'weapon-coated:hero-blade' })
  assert.equal(own.label, 'Оружие смазано ядом')
  const fire = tacticalUi.conditionPresentation({ id: 'weapon-coated:hero-blade', rider_damage_type: 'fire', duration: 'rounds:3' })
  assert.equal(fire.label, 'Оружие в огне · +1к4')
  assert.match(fire.explanation, /огнём/)
  assert.match(fire.duration, /3/)
  assert.equal(own.status, 'implemented')

  // Знак под фишкой — та же развилка: точный ключ в словаре знаков не стоит и
  // без сведения форм давал бы под своей фишкой первую букву подписи.
  assert.equal(tacticalUi.tokenConditionGlyph(foe.id, foe.label), '☠')
  assert.equal(tacticalUi.tokenConditionGlyph('weapon-coated:hero-blade', own.label), '☠')

})

test('рисунки состояний используют allowlist, суффикс вещи и action reuse', () => {
  assert.equal(tacticalUi.conditionIconAssetId('dead'), 'dead')
  assert.equal(tacticalUi.conditionIconUrl('dead'), '/assets/ui/conditions/dead.png')
  assert.equal(tacticalUi.conditionIconUrl('WEAPON-COATED:item'), '/assets/ui/conditions/weapon-coated.png')
  assert.equal(tacticalUi.conditionIconUrl('weapon-coated:../../secrets'), '/assets/ui/conditions/weapon-coated.png')
  assert.equal(tacticalUi.conditionIconAssetId('disengaged'), 'disengage')
  assert.equal(tacticalUi.conditionIconUrl('disengaged'), '/assets/ui/action-icons/disengage.png')
  assert.equal(tacticalUi.conditionIconUrl('aura-of-protection'), '/assets/ui/action-icons/paladin-aura-of-protection.png')
  assert.equal(tacticalUi.conditionIconUrl('bless-d4'), '/assets/ui/action-icons/bless.png')
  assert.equal(tacticalUi.conditionIconUrl('homebrew-omen'), null)
  assert.equal(tacticalUi.conditionIconAssetId('constructor'), null)
  assert.equal(tacticalUi.conditionIconUrl('__proto__'), null)
})

test('у постоянных состояний свои знаки, а не первые буквы подписей', () => {
  // Значения закреплены поимённо — так же, как череп смазанного клинка выше, и
  // ровно так же, как их держала прежняя регулярка по DungeonMap.tsx.
  // Различимости и длины в один символ здесь мало: запасная ветка
  // `label.slice(0, 1)` даёт для этих подписей «П», «О», «С» и «И»
  // («Парализован», «Опутан», «Сбит с ног», «Испуган») — они тоже различимы и
  // тоже односимвольны, поэтому удаление всех четырёх записей из
  // TOKEN_CONDITION_GLYPHS такую проверку не роняло. Первая буква под фишкой
  // ничего не говорит: «О» одинаково читается и как «Опутан», и как
  // «Отравлен», и как «Ослеплён».
  assert.deepEqual(tacticalUi.TOKEN_CONDITION_PRIORITY, ['paralyzed', 'restrained', 'prone', 'frightened'])
  const glyphs = tacticalUi.TOKEN_CONDITION_PRIORITY.map((id) => tacticalUi.tokenConditionGlyph(id, tacticalUi.conditionPresentation(id).label))
  assert.deepEqual(glyphs, ['✦', '⌁', '▰', '!'])

  // Незнакомому состоянию остаётся первая буква подписи — знак не выдумывается.
  const homebrew = tacticalUi.conditionPresentation('homebrew-omen')
  assert.equal(tacticalUi.tokenConditionGlyph(homebrew.id, homebrew.label), 'H')
})

test('срок состояния подписан по-русски, а незнакомый отдаётся как есть', () => {
  // Малое благословение и хмель таверны живут «до продолжительного отдыха», и
  // панель обязана сказать это словами: сырое `until-long-rest` игрок читает
  // как сбой, а не как срок.
  const blessed = tacticalUi.conditionPresentation({ id: 'minor-blessing', duration: 'until-long-rest' })
  assert.equal(blessed.label, 'Малое благословение')
  assert.equal(blessed.status, 'implemented', 'движок действительно двигает бросок атаки')
  assert.equal(blessed.duration, 'до продолжительного отдыха')
  assert.equal(
    tacticalUi.conditionPresentation({ id: 'disengaged', duration: 'until-next-turn' }).duration,
    'до начала следующего хода',
  )
  // Сроки «до хода заклинателя» отсчитываются по источнику, а не по цели.
  assert.equal(tacticalUi.conditionPresentation({ id: 'speed-reduced-10', duration: 'until-source-next-turn' }).duration, 'до начала следующего хода источника')
  assert.equal(tacticalUi.conditionPresentation({ id: 'guiding-bolt-advantage', duration: 'source-turns:2' }).duration, 'до конца следующего хода источника')
  assert.equal(tacticalUi.conditionPresentation({ id: 'guiding-bolt-advantage', duration: 'source-turns:1' }).duration, 'до конца хода источника')
  assert.equal(tacticalUi.conditionPresentation({ id: 'disadvantage-next-attack', duration: 'until-own-turn-end' }).duration, 'до конца своего хода')
  // Незнакомый срок теряться не должен: показать сырым честнее, чем скрыть.
  assert.equal(tacticalUi.conditionPresentation({ id: 'bless', duration: 'until-dawn' }).duration, 'until-dawn')
  assert.equal(tacticalUi.conditionPresentation({ id: 'longstrider', duration: 'seconds:3600' }).duration, '1 ч')
  assert.equal(tacticalUi.conditionPresentation({ id: 'longstrider', duration: 'seconds:120' }).duration, '2 мин')
  assert.equal(tacticalUi.conditionPresentation({ id: 'longstrider', duration: 'seconds:6' }).duration, '6 с')
  assert.equal(tacticalUi.conditionPresentation({ id: 'light', duration: 'minutes:60' }).label, 'Свет')
  assert.equal(tacticalUi.conditionPresentation({ id: 'light', duration: 'minutes:60' }).duration, '1 ч')
  assert.equal(tacticalUi.conditionPresentation({ id: 'antitoxin', duration: 'minutes:15' }).duration, '15 мин')
})

test('клиентская длящаяся point-cube держит явную сторону 20 футов', () => {
  const effect = {
    id: 'entangle',
    center: { x: 4, y: 4 },
    radius_feet: 10,
    area_side_feet: 20,
    area_shape: 'cube',
  }
  assert.equal(tacticalUi.pointInAreaEffect(effect, { x: 3, y: 3 }), true)
  assert.equal(tacticalUi.pointInAreaEffect(effect, { x: 6, y: 6 }), true)
  assert.equal(tacticalUi.pointInAreaEffect(effect, { x: 2, y: 4 }), false)
  assert.equal(tacticalUi.pointInAreaEffect(effect, { x: 7, y: 4 }), false)
})

test('поддержка механики честно блокирует эвристику и ruling-only карточки', () => {
  assert.deepEqual(tacticalUi.mechanicsSupportPresentation('verified'), {
    status: 'verified',
    label: 'Проверенная механика',
    shortLabel: 'ПРОВЕРЕНО',
    explanation: 'Эффект сверён с источником, исполняется сервером и покрыт проверками.',
    blocked: false,
    caveat: false,
    badge: null,
    mark: null,
  })
  assert.equal(tacticalUi.mechanicsSupportPresentation('partial').blocked, false)
  assert.equal(tacticalUi.mechanicsSupportPresentation('heuristic').blocked, true)
  assert.equal(tacticalUi.mechanicsSupportPresentation('ruling-only').blocked, true)
  assert.equal(tacticalUi.mechanicsSupportPresentation(undefined).status, 'ruling-only')
  assert.equal(tacticalUi.mechanicsSupportPresentation('partial', 'Работает только базовый эффект.').explanation, 'Работает только базовый эффект.')
})

test('карточка броска показывает натуральный d20, модификатор и порог D&D', () => {
  assert.deepEqual(tacticalUi.battleRollPresentation({
    id: 'attack', type: 'attack', roll: { die: 14, modifier: 5, total: 19, difficulty: 16, hit: true },
  }), {
    natural: 14, modifier: 5, modifierText: '+5', total: 19, difficulty: 16, difficultyLabel: 'КД', success: true, outcome: 'попадание',
  })
  const save = tacticalUi.battleRollPresentation({
    id: 'save', type: 'spell-save', result: 'failure', roll: { die: 7, modifier: -1, total: 6, difficulty: 13, hit: false },
  })
  assert.equal(save.modifierText, '−1')
  assert.equal(save.difficultyLabel, 'СЛ')
  assert.equal(save.success, false)
  assert.equal(save.outcome, 'неудача')
  assert.deepEqual(tacticalUi.battleRollPresentation({
    id: 'npc', type: 'attack', roll: { total: 21, hit: true },
  }), {
    natural: null, modifier: null, modifierText: 'скрыт', total: 21, difficulty: undefined, difficultyLabel: 'КД', success: true, outcome: 'попадание',
  })
  assert.equal(tacticalUi.battleRollPresentation({ id: 'move', type: 'move' }), null)
})

test('причины преимущества и помехи берутся только из подтверждённого события атаки', () => {
  const shown = {
    id: 'attack', type: 'attack', actorId: 'hero', targetId: 'enemy',
    roll: { die: 17, modifier: 5, total: 22, difficulty: 15, hit: true },
  }
  const advantage = tacticalUi.battleRollContext([{
    event_type: 'AttackResolved',
    actor_id: 'hero',
    target_ids: ['enemy'],
    payload: {
      kept: 17, total: 22, dice: [9, 17], mode: 'advantage',
      condition_advantage: ['target:paralyzed'],
      high_ground: 'higher',
    },
  }], shown)
  assert.deepEqual(advantage, {
    mode: 'advantage',
    dice: [9, 17],
    advantageReasons: ['цель парализована', 'позиция выше цели'],
    disadvantageReasons: [],
  })

  const disadvantage = tacticalUi.battleRollContext([{
    event_type: 'AttackResolved',
    actor_id: 'hero',
    target_ids: ['enemy'],
    payload: {
      kept: 4, total: 9, dice: [13, 4], mode: 'disadvantage',
      condition_disadvantage: ['attacker:poisoned'],
      long_range: true,
    },
  }], { ...shown, roll: { die: 4, modifier: 5, total: 9, difficulty: 15, hit: false } })
  assert.deepEqual(disadvantage.disadvantageReasons, ['атакующий отравлен', 'дальний диапазон'])
  assert.equal(tacticalUi.battleRollContext([], shown), null, 'клиент не должен додумывать причину без server event')

  const durable = tacticalUi.battleRollContext([], {
    ...shown,
    rollMode: 'advantage',
    rollDice: [9, 17],
    advantageReasons: ['цель парализована', 'позиция выше цели'],
    disadvantageReasons: [],
  })
  assert.deepEqual(durable, advantage, 'контекст из журнала обязан работать после SSE и replay без локального visualBatch')
})

test('камера доски помнится по этажу, а этаж входа не меняет прежний ключ', () => {
  assert.equal(tacticalUi.boardCameraKey('taverna'), 'taverna', 'ключ этажа входа обязан совпасть со старым — иначе камера сбросится у всех сохранённых кампаний')
  assert.equal(tacticalUi.boardCameraKey('taverna', 0), 'taverna')
  assert.equal(tacticalUi.boardCameraKey('taverna', 2), 'taverna@L2')
  assert.equal(tacticalUi.boardCameraKey('taverna', -1), 'taverna@L-1')
  assert.notEqual(tacticalUi.boardCameraKey('taverna', 1), tacticalUi.boardCameraKey('taverna', -1), 'спальни и погреб не должны делить камеру')
  assert.equal(tacticalUi.boardCameraKey('', 0), 'нет карты')
  assert.notEqual(tacticalUi.boardCameraKey('palace', 0, 'PARTY-A'), tacticalUi.boardCameraKey('palace', 0, 'PARTY-B'), 'Одинаковая локация разных кампаний не разделяет камеру')
})

test('кнопка перехода называет направление и подпись этажа, а отказ объясняет причину', () => {
  const levels = [{ index: 0, label: 'Общий зал' }, { index: 1, label: 'Спальни' }, { index: -1, label: 'Винный погреб' }]
  const up = tacticalUi.levelTransitionPresentation({
    transition: { toLevel: 1, label: 'Спальни' }, currentLevel: 0, levels, atHand: true, combatActive: false,
  })
  assert.deepEqual(up, { label: 'Подняться: Спальни', direction: 'up', disabled: false, title: 'Подняться: Спальни' })

  const down = tacticalUi.levelTransitionPresentation({
    transition: { toLevel: -1 }, currentLevel: 0, levels, atHand: true, combatActive: false,
  })
  assert.equal(down.label, 'Спуститься: Винный погреб', 'пустая подпись перехода обязана подхватываться из известных этажей')
  assert.equal(down.direction, 'down')
  const passage = tacticalUi.levelTransitionPresentation({
    transition: { toLevel: -1, label: 'Южный двор и порт' }, currentLevel: 0, passage: true, atHand: true, combatActive: false,
  })
  assert.equal(passage.label, 'Перейти · Южный двор и порт')

  const unknown = tacticalUi.levelTransitionPresentation({
    transition: { toLevel: 2 }, currentLevel: 1, levels: [], atHand: true, combatActive: false,
  })
  assert.equal(unknown.label, 'Подняться: этаж 2', 'без подписи кнопка всё равно обязана называть цель')

  const far = tacticalUi.levelTransitionPresentation({
    transition: { toLevel: 1, label: 'Спальни' }, currentLevel: 0, levels, atHand: false, combatActive: false,
  })
  assert.equal(far.disabled, true)
  assert.equal(far.title, 'Подойдите вплотную')

  const inCombat = tacticalUi.levelTransitionPresentation({
    transition: { toLevel: 1, label: 'Спальни' }, currentLevel: 0, levels, atHand: true, combatActive: true,
  })
  assert.equal(inCombat.disabled, true)
  assert.equal(inCombat.title, 'Сначала завершите бой', 'бой важнее расстояния: сервер откажет именно по нему')
})

// Плейтест 2026-10-04, SE-13: подсказка звала «осмотреть длинный стол», а
// карточка стола отвечала только «подойдите на соседнюю клетку». Теперь рядом
// с просьбой стоит расстояние — той же мерой, что решает «под рукой».
test('карточка объекта называет расстояние до ближайшей клетки объекта рядом с просьбой подойти', () => {
  const hero = { id: 'hero', x: 0, y: 0 }
  const table = [{ x: 6, y: 2 }, { x: 7, y: 2 }, { x: 8, y: 2 }]
  assert.equal(tacticalUi.sceneObjectDistanceFeet(hero, table), 30, 'ближайшая клетка длинного стола, а не его центр')
  assert.equal(tacticalUi.sceneObjectApproachHint(30), 'До объекта 30 фт. Подойдите к объекту на соседнюю клетку')
  // Та же мера, что у проверки «под рукой»: соседняя клетка по диагонали — 5 футов.
  assert.equal(tacticalUi.sceneObjectDistanceFeet({ id: 'hero', x: 5, y: 1 }, table), 5)
  assert.equal(tacticalUi.sceneObjectApproachHint(5), 'Подойдите к объекту на соседнюю клетку')
  // Крупный герой меряется от края своей площади, а не от верхней левой клетки.
  assert.equal(tacticalUi.sceneObjectDistanceFeet({ id: 'ogre', x: 4, y: 1, footprint: { version: 1, size: 2 } }, table), 5)
  assert.equal(tacticalUi.sceneObjectDistanceFeet({ id: 'hero', x: 4, y: 1 }, table), 10)
  // Измерить нечем — просьба без выдуманного числа.
  assert.equal(tacticalUi.sceneObjectDistanceFeet(null, table), null)
  assert.equal(tacticalUi.sceneObjectDistanceFeet(hero, []), null)
  assert.equal(tacticalUi.sceneObjectApproachHint(null), 'Подойдите к объекту на соседнюю клетку')

  const board = readFileSync(new URL('../src/DungeonMap.tsx', import.meta.url), 'utf8')
  assert.match(board, /sceneObjectApproachHint\(selectedSceneObject \? sceneObjectDistanceFeet\(active, sceneObjectCells\(selectedSceneObject\)\) : null\)/u)
  assert.match(board, /selectedSceneObjectAtHand \? 'Выберите действие' : selectedSceneObjectApproach/u)
  assert.match(board, /const title = unavailable\s*\n\s*\? selectedSceneObjectApproach/u)
})

test('тултип лестницы называет этаж и молчит на обычном предмете', () => {
  const levels = [{ index: 0, label: 'Общий зал' }, { index: -1, label: 'Винный погреб' }]
  assert.equal(tacticalUi.levelTransitionHint({ toLevel: 1, label: 'Спальни' }, levels), 'Ведёт: Спальни')
  assert.equal(tacticalUi.levelTransitionHint({ toLevel: -1 }, levels), 'Ведёт: Винный погреб',
    'подпись обязана подхватываться из известных этажей — та же лестница подписей, что у кнопки')
  assert.equal(tacticalUi.levelTransitionHint({ toLevel: 2 }, []), 'Ведёт: этаж 2')
  // Подсказка живёт до кнопки: она нужна и в бою, и с другого конца зала.
  assert.equal(tacticalUi.levelTransitionHint(null), null)
  assert.equal(tacticalUi.levelTransitionHint(undefined), null)
  assert.equal(tacticalUi.levelTransitionHint({ toLevel: 'подвал' }), null, 'мусор не должен превращаться в подсказку')
})

test('индикатор этажей строится сверху вниз и молчит на одноэтажной локации', () => {
  const rows = tacticalUi.levelIndicatorRows([
    { index: 0, label: 'Общий зал' },
    { index: -1, label: 'Винный погреб' },
    { index: 1, label: 'Спальни' },
  ], -1)
  assert.deepEqual(rows.map((row) => row.index), [1, 0, -1], 'верхний этаж обязан стоять сверху')
  assert.deepEqual(rows.filter((row) => row.active).map((row) => row.label), ['Винный погреб'])

  assert.deepEqual(tacticalUi.levelIndicatorRows([{ index: 0, label: 'Общий зал' }], 0), [], 'один этаж — не выбор, индикатор не рисуется')
  assert.deepEqual(tacticalUi.levelIndicatorRows(undefined, 0), [], 'старая проекция без этажей не должна ломать доску')

  const noisy = tacticalUi.levelIndicatorRows([
    { index: 0, label: 'Общий зал' },
    { index: 0, label: 'Дубль' },
    { index: 'подвал' },
    { index: 1, label: '' },
  ], 0)
  assert.deepEqual(noisy.map((row) => row.label), ['этаж 1', 'Общий зал'], 'дубли и мусор отбрасываются, пустая подпись заменяется номером')
})

test('линия крупного заклинателя идёт только от anchor — как wallCells сервера', () => {
  const map = createTacticalMap({ width: 10, height: 6, fill: { passable: true, revealed: true } })
  const large = { id: 'large', x: 1, y: 1, footprint: { version: 1, size: 2 } }
  const bounds = { minX: 0, minY: 0, maxX: 9, maxY: 5 }
  const bolt = tacticalUi.areaCellsForActor({
    shape: 'line', origin: large, target: { x: 7, y: 1 }, originMode: 'self', sizeFeet: 20, cellFeet: 5, bounds,
  }, large, map)
  assert.deepEqual(bolt, [{ x: 2, y: 1 }, { x: 3, y: 1 }, { x: 4, y: 1 }, { x: 5, y: 1 }], 'один луч от (1,1), без второго ряда площади')
  const diagonal = tacticalUi.areaCellsForActor({
    shape: 'line', origin: large, target: { x: 5, y: 5 }, originMode: 'self', sizeFeet: 15, cellFeet: 5, bounds,
  }, large, map)
  assert.deepEqual(diagonal, [{ x: 2, y: 2 }, { x: 3, y: 3 }, { x: 4, y: 4 }], 'ровная диагональ — по клетке на шаг')
  const slanted = tacticalUi.areaCellsForActor({
    shape: 'line', origin: large, target: { x: 7, y: 3 }, originMode: 'self', sizeFeet: 15, cellFeet: 5, bounds,
  }, large, map)
  assert.deepEqual(slanted, [{ x: 2, y: 1 }, { x: 3, y: 2 }, { x: 4, y: 2 }], 'под иным углом — по оси от anchor к цели')
  const wall = tacticalUi.areaCellsForActor({
    shape: 'line', origin: large, target: { x: 6, y: 1 }, originMode: 'point', sizeFeet: 15, cellFeet: 5, bounds,
  }, large, map)
  assert.deepEqual(wall, [{ x: 6, y: 0 }, { x: 6, y: 1 }, { x: 6, y: 2 }], 'стена одна, поперёк направления от anchor')
})

test('площадь заклинателя для предпросмотра берётся из geometry.origin, а не из текущей позиции', () => {
  const map = createTacticalMap({ width: 10, height: 6, fill: { passable: true, revealed: true } })
  const large = { id: 'large', x: 6, y: 3, footprint: { version: 1, size: 2 } }
  const cube = tacticalUi.areaCellsForActor({
    shape: 'cube', origin: { x: 0, y: 1 }, target: { x: 6, y: 1 }, originMode: 'self', sizeFeet: 10,
    cellFeet: 5, bounds: { minX: 0, minY: 0, maxX: 9, maxY: 5 },
  }, large, map)
  assert.ok(cube.length > 0)
  assert.ok(cube.every((point) => point.x >= 1 && point.x <= 3), 'куб от клетки каста (0,1) и её площади 2×2')
  assert.ok(cube.some((point) => point.x === 3 && point.y === 1), 'вторая клетка площади в точке каста продлевает куб')
})

test('реакция-заклинание предлагает усиление только кругами с оставшейся ячейкой', () => {
  const absorb = { id: 'cast:absorb-elements', slot_level: 1 }
  assert.deepEqual(tacticalUi.reactionSlotChoices(absorb, [1, 3, 5]), [1, 3, 5])
  assert.deepEqual(tacticalUi.reactionSlotChoices({ ...absorb, slot_level: 3 }, [1, 3]), [3], 'ниже предложенной — нельзя')
  assert.deepEqual(tacticalUi.reactionSlotChoices({ id: 'opportunity-attack' }, [1, 2]), [], 'не заклинание — без выбора')
  assert.deepEqual(tacticalUi.reactionSlotChoices({ id: 'cast:shield', slot_level: 1 }, []), [1])
})

test('«Горит» от горящей травы: подпись, действующее правило, ходы урона и знак', () => {
  const entered = tacticalUi.conditionPresentation({ id: 'ablaze', duration: 'rounds:4' })
  assert.equal(entered.label, 'Горит')
  assert.equal(entered.status, 'implemented')
  assert.match(entered.explanation, /1к4 урона огнём/u)
  // Раунд вычитается в начале хода до урона: rounds:4 — впереди три хода урона.
  assert.equal(entered.duration, 'урон ещё 3 хода')
  assert.equal(tacticalUi.conditionPresentation({ id: 'ablaze', duration: 'rounds:2' }).duration, 'урон ещё 1 ход')
  assert.equal(tacticalUi.conditionPresentation({ id: 'ablaze', duration: 'rounds:1' }).duration, 'догорает')
  assert.equal(tacticalUi.conditionIconUrl('ablaze'), '/assets/ui/action-icons/extinguish-self.png')
  assert.equal(tacticalUi.tokenConditionGlyph('ablaze', entered.label), '♨')
})

test('«частично» без своей оговорки не метится, со своей — показывает её текст', async () => {
  const { readFile } = await import('node:fs/promises')
  // Общие примечания сервер подставляет сам: клиент узнаёт их дословно.
  const rust = (await readFile(new URL('../rust/crates/sk-combat-content/src/combat_spells.rs', import.meta.url), 'utf8'))
    + (await readFile(new URL('../rust/crates/sk-combat-content/src/combat_actions.rs', import.meta.url), 'utf8'))
  for (const note of tacticalUi.GENERIC_SUPPORT_NOTES) assert.ok(rust.includes(`"${note}"`), `нет в сервере: ${note}`)
  for (const note of [undefined, '', ...tacticalUi.GENERIC_SUPPORT_NOTES]) {
    const quiet = tacticalUi.mechanicsSupportPresentation('partial', note)
    assert.equal(quiet.badge, null)
    assert.equal(quiet.mark, null)
    assert.equal(quiet.blocked, false)
    assert.equal(quiet.label, 'Исполняется сервером')
    assert.doesNotMatch(quiet.explanation, /формализованную/u)
  }
  const caveat = tacticalUi.mechanicsSupportPresentation('partial', 'Повтор касания действием не исполняется.')
  assert.equal(caveat.badge, 'ОГОВОРКА')
  assert.equal(caveat.mark, 'i')
  assert.equal(caveat.explanation, 'Повтор касания действием не исполняется.')
  assert.equal(caveat.blocked, false)
  // Закрытые карточки по-прежнему метятся громко и остаются закрытыми.
  assert.equal(tacticalUi.mechanicsSupportPresentation('ruling-only').badge, 'НУЖНО РЕШЕНИЕ')
  assert.equal(tacticalUi.mechanicsSupportPresentation('heuristic').badge, 'НЕ ПРОВЕРЕНО')
  assert.equal(tacticalUi.mechanicsSupportPresentation('verified', 'D&D 2014: подсказка.').badge, null)
})
test('закрытые двойники каталога не показываются, исполнимые карточки остаются', async () => {
  const { readFile } = await import('node:fs/promises')
  const catalog = JSON.parse(await readFile(new URL('../data/dndsu-class-actions-1-12.json', import.meta.url), 'utf8'))
  const rust = await readFile(new URL('../rust/crates/sk-combat-content/src/combat_actions.rs', import.meta.url), 'utf8')
  const generated = new Set(catalog.classes.flatMap((entry) => entry.actions.map((action) => action.id)))
  for (const [duplicate, owner] of Object.entries(tacticalUi.CATALOG_DUPLICATE_ACTIONS)) {
    assert.ok(generated.has(duplicate), `нет в каталоге: ${duplicate}`)
    assert.ok(rust.includes(`action("${owner}"`), `нет ручной карточки: ${owner}`)
  }
  const tiles = [
    { id: 'font-of-magic', mechanicsSupport: 'partial' },
    { id: 'sorcerer-svobodnoe-zaklinatelstvo', mechanicsSupport: 'ruling-only' },
    { id: 'sorcerer-uskorennoe-zaklinanie', mechanicsSupport: 'ruling-only' },
    { id: 'use-item', mechanicsSupport: 'ruling-only' },
    { id: 'druid-oblik-zverya', mechanicsSupport: 'heuristic' },
  ]
  assert.deepEqual(tacticalUi.withoutCatalogDuplicates(tiles).map((tile) => tile.id), ['font-of-magic', 'use-item'])
  // Если сервер однажды сделает запись исполнимой, клиент её не спрячет.
  assert.deepEqual(tacticalUi.withoutCatalogDuplicates([{ id: 'rogue-hitroe-deystvie', mechanicsSupport: 'verified' }]).length, 1)
})

test('цена льда не складывается с другой трудной местностью и уходит при оттепели', () => {
  const point = { x: 2, y: 1 }
  const current = { mechanics: {
    combat: { active: true, round: 4 },
    terrain_marks: [{ kind: 'frost', round: 2, minute: 0, cells: [{ ...point, surface: 'ice' }] }],
    active_effects: [{ difficult_terrain: true, cells: [point] }],
  } }
  const price = () => tacticalUi.terrainMultiplierAt(current, null, false)(point)
  assert.equal(price(), 2)
  current.mechanics.active_effects = []
  assert.equal(price(), 2)
  current.mechanics.combat.round++
  assert.equal(price(), 1)
})
