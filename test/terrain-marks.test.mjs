import assert from 'node:assert/strict'
import test from 'node:test'
import { createTacticalMap, serializeTacticalMap } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [marks, burning, mapClient] } = await compileClientModules([
  'src/terrain-marks.ts', 'src/board3d-terrain-marks.ts', 'src/tactical-map-client.ts',
])

const cell = (x, y) => ({ x, y })
const fire = {
  id: 'terrain-mark:fire', kind: 'scorch', location_id: 'meadow', damage_type: 'fire',
  cells: [cell(3, 3), cell(4, 3), cell(5, 3)], burning_cells: [cell(3, 3), cell(4, 3)],
  round: 2, minute: 600, burn_until_round: 4, burn_until_minute: 601,
}
const frost = { id: 'terrain-mark:frost', kind: 'frost', location_id: 'meadow', cells: [cell(5, 3), cell(6, 3)], burning_cells: [], round: null, minute: 600 }
const inCombat = (round, minute = 600) => ({ combatActive: true, round, minute })
const atPeace = (minute) => ({ combatActive: false, round: 0, minute })

test('горение следа: раунды в бою, минута вне боя — то же правило, что на сервере', () => {
  assert.equal(marks.terrainMarkBurning(fire, inCombat(2)), true)
  assert.equal(marks.terrainMarkBurning(fire, inCombat(4)), true, 'последний раунд')
  assert.equal(marks.terrainMarkBurning(fire, inCombat(5)), false)
  assert.equal(marks.terrainMarkBurning(fire, atPeace(600)), true, 'бой кончился раньше — догорает до минуты')
  assert.equal(marks.terrainMarkBurning(fire, atPeace(601)), false)
  assert.equal(marks.terrainMarkBurning(frost, inCombat(1)), false, 'иней не горит')
  // След вне боя раундов не имеет: в бою горит до своей минуты.
  const camp = { ...fire, round: null, burn_until_round: null }
  assert.equal(marks.terrainMarkBurning(camp, inCombat(9)), true)
  assert.equal(marks.terrainMarkBurning(camp, inCombat(9, 601)), false)
})

test('клетки следов: текущая карта, поздний след поверх раннего, горящие отмечены', () => {
  const cells = marks.terrainMarkCells([fire, frost, { ...fire, id: 'elsewhere', location_id: 'cave' }, { id: 'odd', kind: 'slime', cells: [cell(1, 1)] }], inCombat(2), 'meadow')
  const at = (x, y) => cells.find((entry) => entry.x === x && entry.y === y)
  assert.equal(cells.length, 4, 'чужая карта и неизвестный вид не рисуются')
  assert.deepEqual([at(3, 3).kind, at(3, 3).burning], ['scorch', true])
  assert.deepEqual([at(5, 3).kind, at(5, 3).burning], ['frost', false], 'иней лёг позже и перекрыл гарь')
  assert.equal(at(6, 3).kind, 'frost')
  assert.deepEqual(marks.burningGroundCells(cells).map(({ x, y }) => [x, y]), [[3, 3], [4, 3]])
  // Огонь погас — гарь осталась.
  const cold = marks.terrainMarkCells([fire], inCombat(9), 'meadow')
  assert.equal(cold.length, 3)
  assert.equal(marks.burningGroundCells(cold).length, 0)
  assert.deepEqual(marks.terrainMarkCells(undefined, inCombat(1), 'meadow'), [])
  // Зерно клетки постоянно: рисунок не дрожит между кадрами.
  assert.equal(at(3, 3).seed, marks.terrainMarkCells([fire], inCombat(2), 'meadow')[0].seed)
})

/** Поддельный контекст холста: считает вызовы и следит за числами. */
function fakeContext() {
  const calls = { arc: 0, fill: 0, stroke: 0, colors: new Set() }
  const finite = (...values) => values.forEach((value) => assert.ok(Number.isFinite(value), String(value)))
  let fillStyle = ''
  return {
    calls,
    save() {}, restore() {}, beginPath() {}, closePath() {}, clip() {}, setLineDash() {},
    translate() {}, rotate() {}, rect() {}, fillRect() {}, strokeRect() {}, clearRect() {}, drawImage() {}, fillText() {},
    moveTo(x, y) { finite(x, y) }, lineTo(x, y) { finite(x, y) },
    arc(x, y, radius) { finite(x, y, radius); assert.ok(radius > 0); calls.arc += 1 },
    fill() { calls.fill += 1; calls.colors.add(fillStyle) },
    stroke() { calls.stroke += 1 },
    set fillStyle(value) { fillStyle = value }, get fillStyle() { return fillStyle },
    strokeStyle: '', font: '', textAlign: 'left', textBaseline: 'top', lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over',
  }
}

test('рисунок следа: у гари, инея и кислоты свои краски, жар — только пока горит', () => {
  const scene = { cellSize: 48 }
  const draw = (list, clock, options) => {
    const context = fakeContext()
    marks.createTerrainMarksRenderer(marks.terrainMarkCells(list, clock, 'meadow'), options)(context, scene)
    return context
  }
  const burningNow = draw([fire], inCombat(2), { now: () => 1234 })
  const burnt = draw([fire], inCombat(9))
  assert.ok(burningNow.calls.fill > burnt.calls.fill, 'жар и угли добавляются поверх гари')
  assert.ok(burningNow.calls.colors.has('#ff6a1c') && !burnt.calls.colors.has('#ff6a1c'))
  assert.equal(burningNow.globalAlpha, 1, 'прозрачность возвращена')
  const icy = draw([frost], atPeace(600))
  assert.ok(icy.calls.colors.has('#dff4ff') && icy.calls.stroke > 0, 'иней с кристаллами')
  const acid = draw([{ ...frost, kind: 'acid' }], atPeace(600))
  assert.ok(acid.calls.colors.has('#b6e23a') && !acid.calls.colors.has('#dff4ff'))
  // Пусто — ни одного вызова; уменьшенное движение — тот же рисунок при любом времени.
  assert.equal(draw([], atPeace(600)).calls.fill, 0)
  const still = (now) => draw([fire], inCombat(2), { now: () => now, reducedMotion: true }).calls
  assert.deepEqual(still(0).fill, still(98765).fill)
})

test('осыпь и галька — россыпь камешков без плашки, в пределах размаха', () => {
  for (const assetId of Object.keys(marks.STONE_SCATTER_PROPS)) {
    const points = []
    const context = fakeContext()
    let rects = 0
    context.fillRect = () => { rects += 1 }
    context.drawImage = () => { rects += 1 }
    context.lineTo = (x, y) => { points.push([x, y]) }
    marks.paintStoneScatter(context, 64, .42, 1, assetId)
    assert.equal(rects, 0, `${assetId}: ни квадрата, ни штампа`)
    assert.ok(context.calls.fill >= marks.STONE_SCATTER_PROPS[assetId].count * 3, `${assetId}: тень, камень и блик у каждого камешка`)
    assert.ok(points.every(([x, y]) => Math.hypot(x, y) < 64 * .62), `${assetId}: камешки не уходят дальше размаха`)
    assert.equal(context.globalAlpha, 1, 'прозрачность возвращена')
  }
  // Зерно по месту: другой предмет — другой рисунок.
  const at = (seed) => { const list = []; const context = fakeContext(); context.lineTo = (x, y) => list.push(Math.round(x)); marks.paintStoneScatter(context, 64, seed, 1, 'scree'); return list.join() }
  assert.notEqual(at(.1), at(.7))
})

test('пламя 3D: два слоя на любое число клеток, предел клеток, конечные числа', () => {
  const map = mapClient.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(createTacticalMap({
    width: 24, height: 24, locationId: 'meadow', fill: { passable: true, revealed: true, material: 'grass' },
  })))))
  const cells = Array.from({ length: 150 }, (_, index) => ({ x: index % 24, y: Math.floor(index / 24), seed: marks.terrainNoise(index + 1) }))
  const ground = burning.createBurningGround3D(cells, map)
  assert.equal(ground.group.children.length, 2, 'языки и искры — по одному слою')
  assert.ok(ground.group.children.every((child) => child.isInstancedMesh))
  assert.equal(ground.cellCount, burning.BURNING_GROUND_CELL_LIMIT)
  for (const seconds of [0, .37, 12.5, 4000]) {
    ground.update(seconds)
    for (const child of ground.group.children) assert.ok(child.instanceMatrix.array.every(Number.isFinite), String(seconds))
  }
  // Пламя стоит на своих клетках и не уходит под пол.
  const tongues = ground.group.children[0]
  for (let index = 0; index < tongues.count; index += 1) {
    const [x, y, z] = [tongues.instanceMatrix.array[index * 16 + 12], tongues.instanceMatrix.array[index * 16 + 13], tongues.instanceMatrix.array[index * 16 + 14]]
    assert.ok(x >= 0 && x <= 24 && z >= 0 && z <= 24 && y >= 0)
  }
  ground.dispose()
  assert.equal(ground.group.parent, null)
  const small = burning.createBurningGround3D(cells.slice(0, 2), map)
  assert.equal(small.cellCount, 2)
  small.dispose()
})

test('разряд и лёд исчезают в свой срок, обычная земля сохраняет след', () => {
  const mixed = { ...frost, round: 2, cells: [
    { ...cell(1, 1), surface: 'charged' }, { ...cell(2, 1), surface: 'ice' }, cell(3, 1),
  ] }
  const kinds = clock => marks.terrainMarkCells([mixed], clock).map(c => c.kind)
  assert.deepEqual(kinds(inCombat(3)), ['charged', 'ice', 'frost'])
  assert.deepEqual(kinds(inCombat(4)), ['ice', 'frost'])
  assert.deepEqual(kinds(inCombat(5)), ['frost'])
  assert.deepEqual(kinds(atPeace(601)), ['frost'])
})

test('рисунок масла, льда и разряда различается и остаётся видимым без анимации', () => {
  const tones = new Set()
  for (const kind of ['oil', 'ice', 'charged']) {
    const context = fakeContext()
    marks.createTerrainMarksRenderer([{ kind, x: 2, y: 1, seed: .4, burning: false }], { reducedMotion: true })(context, { cellSize: 44 })
    assert.ok(context.calls.stroke > 0)
    tones.add([...context.calls.colors][0])
  }
  assert.equal(tones.size, 3)
})
