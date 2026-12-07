import assert from 'node:assert/strict'
import test from 'node:test'
import { addProp, createTacticalMap, serializeTacticalMap } from '../server/tactical-map.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [canopy, render, client] } = await compileClientModules([
  'src/tree-canopy.ts', 'src/board-render.ts', 'src/tactical-map-client.ts',
])

const KINDS = ['oak', 'birch', 'pine', 'spruce']
const COLOR = /^#[0-9a-f]{6}$|^rgba\(\d+,\d+,\d+,[\d.]+\)$/

/** Поддельный холст: пишет точки и цвета, следит за конечными числами. */
function fakeContext({ gradients = true } = {}) {
  const log = { points: [], arcs: [], colors: [], fills: 0, strokes: 0, images: 0, rects: 0, rotations: [] }
  const finite = (...values) => values.forEach((value) => assert.ok(Number.isFinite(value), String(value)))
  let fillStyle = ''
  const context = {
    log,
    save() {}, restore() {}, beginPath() {}, closePath() {}, clip() {}, setLineDash() {}, translate() {}, rect() {},
    rotate(angle) { log.rotations.push(angle) },
    fillRect() { log.rects += 1 }, strokeRect() {}, clearRect() {}, fillText() {},
    drawImage() { log.images += 1 },
    moveTo(x, y) { finite(x, y); log.points.push([x, y]) },
    lineTo(x, y) { finite(x, y); log.points.push([x, y]) },
    arc(x, y, radius) { finite(x, y, radius); assert.ok(radius > 0); log.arcs.push([x, y, radius]) },
    fill() { log.fills += 1; if (typeof fillStyle === 'string') log.colors.push(fillStyle) },
    stroke() { log.strokes += 1 },
    set fillStyle(value) { fillStyle = value }, get fillStyle() { return fillStyle },
    strokeStyle: '', font: '', textAlign: 'left', textBaseline: 'top', lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over',
  }
  if (gradients) {
    context.createRadialGradient = (...args) => {
      finite(...args)
      return { addColorStop(at, color) { finite(at); log.colors.push(color) } }
    }
  }
  return context
}

const reachOf = (log) => Math.max(
  ...log.points.map(([x, y]) => Math.hypot(x, y)),
  ...log.arcs.map(([x, y, radius]) => Math.hypot(x, y) + radius),
)

test('крона — рисунок из клубов и лап: ни штампа, ни квадрата, цвета настоящие', () => {
  for (const kind of KINDS) for (const gradients of [true, false]) {
    const context = fakeContext({ gradients })
    canopy.paintTreeCanopy(context, 40, .42, kind)
    const { log } = context
    assert.equal(log.images + log.rects, 0, `${kind}: крона не штамп и не плашка`)
    assert.ok(log.fills >= 20, `${kind}: крона собрана из многих мазков (${log.fills})`)
    // Цвет, который холст не разберёт, молча оставляет прежнюю заливку — крона чернеет.
    for (const color of log.colors) assert.match(color, COLOR, `${kind}: цвет ${color}`)
    assert.equal(context.globalAlpha, 1, `${kind}: прозрачность возвращена`)
  }
})

test('крона не выходит за свой радиус, тень — за отведённый ей размах', () => {
  const shadow = canopy.TREE_CANOPY_SHADOW
  for (const kind of KINDS) for (const seed of [.05, .31, .64, .97]) {
    const context = fakeContext()
    canopy.paintTreeCanopy(context, 40, seed, kind)
    // Самое дальнее — тень на земле: смещение хвойного в 1.25 раза больше.
    const limit = 40 * (Math.hypot(shadow.dx, shadow.dy) * 1.25 + shadow.reach)
    assert.ok(reachOf(context.log) <= limit + 1e-6, `${kind} ${seed}: размах ${reachOf(context.log)} при пределе ${limit}`)
  }
  for (const kind of ['oak', 'birch']) for (const seed of [.05, .31, .64, .97]) {
    const clumps = canopy.leafCanopyClumps(kind, 40, seed)
    const look = canopy.TREE_CANOPY_LOOKS[kind]
    assert.equal(clumps.length, look.ring + look.core + 1)
    for (const clump of clumps) {
      assert.ok(clump.r > 0 && Math.hypot(clump.x, clump.y) + clump.r <= 40 + 1e-6, `${kind}: клуб в пределах кроны`)
    }
  }
  for (const kind of ['pine', 'spruce']) {
    const look = canopy.TREE_CANOPY_LOOKS[kind]
    const longest = (tier) => Math.max(...canopy.coniferTierBoughs(kind, 40, .31, tier).map((item) => item.length))
    assert.equal(canopy.coniferTierBoughs(kind, 40, .31, 0).length, look.boughs)
    assert.ok(longest(0) <= 40 + 1e-6, `${kind}: лапа не длиннее радиуса`)
    for (let tier = 1; tier < look.tiers; tier += 1) assert.ok(longest(tier) < longest(tier - 1), `${kind}: ярус ${tier} короче нижнего`)
  }
})

test('рисунок кроны выводится из зерна: то же место — тот же рисунок, другое — другой', () => {
  const trace = (kind, seed, detail = true) => {
    const context = fakeContext()
    canopy.paintTreeCanopy(context, 40, seed, kind, detail)
    return [...context.log.points, ...context.log.arcs].flat().map((value) => Math.round(value * 10)).join()
  }
  for (const kind of KINDS) {
    assert.equal(trace(kind, .42), trace(kind, .42), `${kind}: не дрожит между кадрами`)
    assert.notEqual(trace(kind, .42), trace(kind, .43), `${kind}: соседнее дерево выглядит иначе`)
    assert.ok(trace(kind, .42, false).length < trace(kind, .42).length, `${kind}: на общем плане мелочь не рисуется`)
  }
  // Породы различимы: у берёзы клубы мельче и светлее, у ели лап больше.
  const looks = canopy.TREE_CANOPY_LOOKS
  assert.ok(looks.birch.clump < looks.oak.clump && looks.spruce.boughs > looks.pine.boughs && looks.spruce.tiers > looks.pine.tiers)
})

test('живое дерево на доске — крона без поворота, сгоревшее и метка — прежним рисунком', () => {
  const drawTree = ({ state = 'intact', cellSize = 40, assetId = 'tree_oak' } = {}) => {
    const map = createTacticalMap({ width: 6, height: 6, fill: { passable: true, revealed: true, material: 'grass' } })
    addProp(map, { id: 'prop-tree', assetId, x: 3, y: 3, footprint: [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 2, y: 3 }, { x: 3, y: 3 }], blocksMove: true, rotation: 90, state })
    const scene = {
      map: client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map)))),
      palette: render.DEFAULT_BOARD_PALETTE, cellSize,
      propAtlas: { texture: { image: {}, width: 512, height: 512 }, frames: { [assetId]: { x: 0, y: 0, w: 96, h: 96 } }, key: 'stub-atlas' },
    }
    const context = fakeContext()
    render.drawProps(context, scene, { tileX: 0, tileY: 0 })
    return context.log
  }
  for (const assetId of Object.keys(canopy.TREE_CANOPY_PROPS)) {
    const live = drawTree({ assetId })
    assert.equal(live.images, 0, `${assetId}: живое дерево — не штамп`)
    assert.ok(live.arcs.length > 3, `${assetId}: крона нарисована`)
    // Предмет повёрнут на 90°, а свет у доски один: поворот снят перед кроной.
    assert.ok(Math.abs(live.rotations.reduce((sum, angle) => sum + angle, 0)) < 1e-9, `${assetId}: крона не повёрнута`)
  }
  assert.equal(drawTree({ state: 'burned' }).images, 1, 'сгоревшее дерево — прежний рисунок')
  assert.equal(drawTree({ assetId: 'tree_stump' }).images, 1, 'пень — не крона')
  // Ниже порога подробности дерево — метка: крона из десятков мазков там не нужна.
  assert.ok(drawTree({ cellSize: 6 }).fills < drawTree().fills / 4, "на метке кроны нет")
})
