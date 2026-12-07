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

/** Тот же поддельный контекст с линейным градиентом и путями: так рисует настоящий холст. */
function beamContext() {
  const context = poolContext()
  let shape = []
  context.createLinearGradient = (...args) => {
    const gradient = { args, stops: [], addColorStop(at, color) { gradient.stops.push([at, color]) } }
    context.ops.push({ op: 'linearGradient', gradient })
    return gradient
  }
  const beginPath = context.beginPath
  context.beginPath = () => { beginPath(); shape = [] }
  context.moveTo = (x, y) => { shape.push([x, y]) }
  context.lineTo = (x, y) => { shape.push([x, y]) }
  context.closePath = () => {}
  context.fill = () => { context.ops.push({ op: 'fill', style: context.fillStyle, shape, composite: context.globalCompositeOperation }) }
  return context
}

test('высокие окна храма кладут в зал длинную цветную полосу, окна дома — нет', () => {
  const scale = 10
  const plain = beamContext()
  pools.drawLightPools(plain, house(), scale, .85)
  assert.equal(plain.ops.some((item) => item.op === 'linearGradient'), false, 'у обычного дома полосы нет — дымка не возвращается')

  const temple = house()
  temple.theme = 'temple'
  assert.equal(pools.templeWindows(temple), true)
  const context = beamContext()
  pools.drawLightPools(context, temple, scale, .85)
  const beams = context.ops.filter((item) => item.op === 'fill' && item.style?.stops)
  assert.equal(beams.length, 1, 'одна полоса на окно')
  const [beam] = beams
  assert.equal(beam.composite, 'lighter', 'полоса прибавляет свет')
  const { length } = pools.BOARD3D_LIGHT_POOLS.temple.beam
  // Окно на ребре x = 4, свет идёт внутрь зала (к x = 0) дальше обычного пятна.
  const reach = Math.min(...beam.shape.map(([x]) => x / scale))
  assert.ok(reach <= 4 - length + 1e-6, `полоса уходит в зал на ${length} клетки`)
  assert.ok(length > Math.max(...pools.BOARD3D_LIGHT_POOLS.window.pools.map(([along]) => along)) * 2, 'полоса храма длиннее пятна дома')
  assert.ok(beam.style.stops.at(-1)[1].endsWith(',0)'), 'полоса гаснет к концу без ступеньки')
  assert.notEqual(beam.style.stops[0][1].split(',').slice(0, 3).join(), beam.style.stops[1][1].split(',').slice(0, 3).join(), 'дальше от окна — цвет витража')
  // Маска та же: двор за окном не светлеет.
  for (const mask of context.masks) assert.ok(mask.every(([x]) => x / scale < 4), 'маска полосы не заходит во двор')
  // Луч храмового окна длиннее луча обычного окна.
  const shaftReach = (map) => {
    const position = pools.createWindowShaftGeometry(map, 2).getAttribute('position')
    let min = Infinity
    for (let index = 0; index < position.count; index += 1) min = Math.min(min, position.getX(index))
    return 4 - min
  }
  assert.ok(shaftReach(temple) > shaftReach(house()) + .5, 'луч храма падает дальше в зал')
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

test('контактные тени 3D: сумрак зала, полосы у стен, пятно под мебелью; двор светел', () => {
  const map = house()
  const ops = []
  const gradient = () => ({ addColorStop() {} })
  const context = {
    fillStyle: '',
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, translate() {}, scale() {}, arc() {},
    fill() { ops.push({ op: 'fill', style: context.fillStyle }) },
    fillRect(x, y, width, height) { ops.push({ op: 'fillRect', x, y, width, height, style: context.fillStyle }) },
    createLinearGradient: gradient, createRadialGradient: gradient,
  }
  const scale = 10
  const drawn = pools.drawContactShadows(context, map, scale)
  const dim = ops.filter((item) => item.op === 'fillRect' && item.style === `rgba(0,0,0,${pools.BOARD3D_CONTACT_SHADOWS.interior.dim})`)
  assert.equal(dim.length, 4 * 3, 'сумрак — на каждой клетке пола зала')
  assert.ok(dim.every((item) => item.x / scale < 4), 'двор без сумрака')
  const bands = ops.filter((item) => item.op === 'fillRect' && typeof item.style !== 'string')
  assert.equal(bands.length, 2 * 2, 'полоса по обе стороны каждой глухой стены, у окна — нет')
  assert.equal(ops.filter((item) => item.op === 'fill').length, 1, 'пятно под очагом')
  assert.equal(drawn, dim.length + bands.length + 1)
})

test('лучи окон 3D: лента от проёма внутрь, к полу; без окон — нет', () => {
  const map = house()
  const geometry = pools.createWindowShaftGeometry(map, 2)
  assert.ok(geometry)
  const position = geometry.getAttribute('position')
  assert.equal(position.count, 6, 'одно окно — один четырёхугольник')
  const xs = Array.from({ length: position.count }, (_, index) => position.getX(index))
  const ys = Array.from({ length: position.count }, (_, index) => position.getY(index))
  assert.ok(xs.every((x) => x <= 4 + 1e-6), 'луч уходит в зал, а не во двор')
  assert.ok(Math.max(...ys) > 1 && Math.min(...ys) < .1, 'от верха проёма до пола')
  const color = geometry.getAttribute('color')
  assert.ok(color.getX(0) > color.getX(2), 'у окна луч плотнее, чем у пола')
  geometry.dispose()
  const plain = createTacticalMap({ width: 3, height: 3, seed: 'plain', theme: 'building' })
  for (let y = 0; y < 3; y += 1) for (let x = 0; x < 3; x += 1) setCell(plain, x, y, { passable: true, revealed: true, material: 'wood' })
  assert.equal(pools.createWindowShaftGeometry(decoded(plain), 2), null)
})
