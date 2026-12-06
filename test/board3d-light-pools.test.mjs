import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

import { addProp, addZone, createTacticalMap, serializeTacticalMap, setCell, setEdge } from '../server/tactical-map.mjs'

const { modules: [pools, client, graphics, ruins] } = await compileClientModules([
  'src/board3d-light-pools.ts', 'src/tactical-map-client.ts', 'src/board3d-graphics.ts', 'src/ruined-walls.ts',
])

const decoded = (map) => client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))

/** Дом с очагом и окном во двор: x 0–3 — зал, 4–6 — двор. */
function house({ lightLevel = 'dim' } = {}) {
  const map = createTacticalMap({ width: 7, height: 3, locationId: 'house', seed: 'house', theme: 'building' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', lightLevel, label: 'Зал' })
  addZone(map, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', label: 'Двор' })
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 7; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: x < 4 ? 'wood' : 'grass', zone: x < 4 ? 'hall' : 'yard' })
    setEdge(map, 3, y, 4, y, y === 1 ? { kind: 'window' } : { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  addProp(map, { id: 'hearth', assetId: 'fireplace', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  return decoded(map)
}

function poolContext() {
  const ops = []
  let path = []
  const context = {
    ops, masks: [], fillStyle: '', globalCompositeOperation: 'source-over',
    save() {}, restore() {},
    beginPath() { path = [] },
    rect(x, y) { path.push([x, y]) },
    clip() { context.masks.push(path) },
    fillRect(x, y, width, height) { ops.push({ op: 'fillRect', style: context.fillStyle, composite: context.globalCompositeOperation }) },
    createRadialGradient(...args) {
      const gradient = { args, stops: [], addColorStop(at, color) { gradient.stops.push([at, color]) } }
      ops.push({ op: 'radialGradient', gradient })
      return gradient
    },
  }
  return context
}

test('световые пятна 3D: огонь и окно светят на пол внутри дома, двор не трогают', () => {
  const map = house()
  const context = poolContext()
  const scale = 10
  assert.equal(pools.drawLightPools(context, map, scale, .85), 2, 'пятно у очага и у окна')
  assert.equal(context.masks.length, 2)
  for (const mask of context.masks) assert.ok(mask.every(([x]) => x / scale < 4), 'маска пятна не заходит во двор')
  const radial = context.ops.filter((item) => item.op === 'radialGradient')
  assert.equal(radial.length, 1 + pools.BOARD3D_LIGHT_POOLS.window.pools.length)
  assert.ok(radial.every(({ gradient }) => gradient.stops.at(-1)[1].endsWith(',0)')), 'пятна гаснут к краю без кольца')
  assert.ok(context.ops.filter((item) => item.op === 'fillRect').every((item) => item.composite === 'lighter'), 'пятна прибавляют свет, а не закрашивают')
  assert.equal(context.globalCompositeOperation, 'source-over')
})

test('световые пятна 3D: в тёмном зале огонь ярче, чем в светлом', () => {
  const centre = (lightLevel) => {
    const context = poolContext()
    pools.drawLightPools(context, house({ lightLevel }), 10)
    const [, color] = context.ops.find((item) => item.op === 'radialGradient').gradient.stops[0]
    return Number(color.match(/,([\d.]+)\)$/u)[1])
  }
  assert.ok(centre('dark') > centre('bright') * 1.3, 'в тёмном зале огонь — главный свет')
})

test('tilt-shift: общий план почти резкий, крупный — полное размытие', () => {
  const { wideShare } = graphics.BOARD3D_TILT_SHIFT
  assert.equal(graphics.tiltShiftStrength(1), wideShare)
  assert.equal(graphics.tiltShiftStrength(.5), wideShare, 'отъезд дальше «всей карты» резкость не портит')
  assert.equal(graphics.tiltShiftStrength(4), 1)
  assert.ok(graphics.tiltShiftStrength(1.8) > wideShare && graphics.tiltShiftStrength(1.8) < 1)
  assert.equal(graphics.tiltShiftStrength(Number.NaN), 1)
})

test('пещера: холодная заливка и экспозиция поднимают тьму, день не меняется', () => {
  const day = graphics.lightingForDarkness(0), cave = graphics.lightingForDarkness(1)
  assert.equal(day.exposure, graphics.BOARD3D_LIGHTING.exposure)
  assert.ok(cave.exposure > day.exposure * 1.3, 'в полной тьме экспозиция выше: камень читается')
  assert.ok(cave.hemisphere > graphics.BOARD3D_LIGHTING.hemisphere.intensity * .2 * 3, 'заливка подземелья втрое сильнее прежней')
})

test('обломок стены развалин: детерминирован, не ниже порога, гуляет вдоль стены', () => {
  const shares = Array.from({ length: 60 }, (_, index) => ruins.ruinedWallShare(index / 3, 7.5, index % 3))
  assert.ok(shares.every((share) => share >= ruins.RUINED_WALL.min && share <= 1), 'стена не ниже порога: правила видят стену')
  assert.ok(Math.max(...shares) - Math.min(...shares) > .25, 'высота обломка заметно меняется')
  assert.equal(ruins.ruinedWallShare(4.2, 7.5, 1), ruins.ruinedWallShare(4.2, 7.5, 1))
  assert.deepEqual(ruins.ruinedWallLine({ x: 3, y: 5, dir: 's' }), { along: 3, line: 5.5 })
  assert.deepEqual(ruins.ruinedWallLine({ x: 3, y: 5, dir: 'e' }), { along: 5, line: 1003.5 })
  assert.ok(ruins.RUIN_CONTEXT.test('ruins') && ruins.RUIN_CONTEXT.test('остов башни, развалины') && !ruins.RUIN_CONTEXT.test('building'))
})
