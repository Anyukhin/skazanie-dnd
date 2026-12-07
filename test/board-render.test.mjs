import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

import {
  addProp, addZone, canonicalEdge, cellAt as serverCellAt, createTacticalMap, edgeBetween as serverEdgeBetween,
  serializeTacticalMap, setCell, setDoor, setEdge,
} from '../server/tactical-map.mjs'

// Клиентский TypeScript проверяется тем же приёмом, что и `tactical-ui`:
// компиляция во временный каталог и импорт. Дополнительно нужны типы DOM —
// отрисовка работает с 2D-контекстом — и дописывание расширений: tsc оставляет
// спецификаторы без `.js`, а Node ESM их не разрешает.
const { modules: [render, client, lighting, ambient] } = await compileClientModules([
  'src/board-render.ts', 'src/tactical-map-client.ts', 'src/board-lighting.ts', 'src/board-ambient.ts',
])

test('общая раскладка 2D/3D разворачивает футпринт в локальные размеры один раз', () => {
  const footprint = [1, 2, 3, 4].map((y) => ({ x: 2, y }))
  const counter = { assetId: 'bar_counter', x: 2.5, y: 1.5, rotation: 90, scale: 1.1, footprint }
  const layout = render.propVisualLayout(counter)
  assert.deepEqual(layout, { x: 2.5, y: 3, width: 4, depth: 1, scale: 1.1, rotation: 90, fromFootprint: true })
  assert.deepEqual(counter.footprint, footprint)
  const mug = render.propVisualLayout({ assetId: 'mug', x: 4.5, y: 5.5, rotation: 0, scale: 1, footprint: [] })
  assert.equal(mug.width, .44)
  assert.equal(mug.depth, .44)
  assert.equal(mug.x, 4.5)
  assert.equal(mug.y, 5.5)
})

/** Поддельный 2D-контекст: записывает присвоения стилей и вызовы по порядку. */
function recordingContext() {
  const ops = []
  const styles = { fillStyle: '', strokeStyle: '' }
  const context = {
    ops,
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    save() { ops.push({ op: 'save' }) },
    restore() { ops.push({ op: 'restore' }) },
    translate(x, y) { ops.push({ op: 'translate', x, y }) },
    rotate(angle) { ops.push({ op: 'rotate', angle }) },
    beginPath() { ops.push({ op: 'beginPath' }) },
    clip() { ops.push({ op: 'clip' }) },
    rect(x, y, width, height) { ops.push({ op: 'rect', x, y, width, height }) },
    closePath() {},
    moveTo(x, y) { ops.push({ op: 'moveTo', x, y }) },
    lineTo(x, y) { ops.push({ op: 'lineTo', x, y }) },
    arc(x, y, radius) { ops.push({ op: 'arc', x, y, radius }) },
    fill() { ops.push({ op: 'fill', value: styles.fillStyle, alpha: context.globalAlpha }) },
    stroke() { ops.push({ op: 'stroke', value: styles.strokeStyle, alpha: context.globalAlpha }) },
    fillRect(x, y, width, height) { ops.push({ op: 'fillRect', value: styles.fillStyle, alpha: context.globalAlpha, x, y, width, height }) },
    strokeRect() { ops.push({ op: 'strokeRect', value: styles.strokeStyle }) },
    fillText(text, x, y) { ops.push({ op: 'fillText', text, x, y, value: styles.fillStyle }) },
    clearRect() { ops.push({ op: 'clearRect' }) },
    setLineDash() {},
    drawImage(...args) { ops.push({ op: 'drawImage', args, alpha: context.globalAlpha, composite: context.globalCompositeOperation }) },
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
  }
  for (const name of ['fillStyle', 'strokeStyle']) {
    Object.defineProperty(context, name, {
      get: () => styles[name],
      set: (value) => { styles[name] = value; ops.push({ op: 'set', prop: name, value }) },
    })
  }
  return context
}

/** Первое место, где заданный цвет попал в контекст. */
function firstUse(context, color) {
  const index = context.ops.findIndex((item) => item.value === color)
  assert.notEqual(index, -1, `цвет ${color} не попал в контекст`)
  return index
}

function decoded(map) {
  const decodedMap = client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
  assert.ok(decodedMap, 'карта должна декодироваться')
  return decodedMap
}

test('готовый рисунок сохраняет координаты неровной карты и меняет кэш при смене режима', () => {
  const source = createTacticalMap({ width: 3, height: 2, locationId: 'painted-floor', seed: 'painted-floor' })
  setCell(source, 0, 0, { passable: true, revealed: true })
  setCell(source, 2, 1, { passable: true, revealed: true })
  const art = { image: {}, width: 1200, height: 800 }
  const scene = {
    map: decoded(source), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40,
    art, artKey: '/assets/maps/locations/skazanie/painted-floor-v1.webp', artMode: 'map',
  }
  const tile = { tileX: 0, tileY: 0 }
  const context = recordingContext()
  render.drawFloorTiles(context, scene, tile)
  const painted = context.ops.filter((op) => op.op === 'drawImage' && op.args[0] === art.image)
  assert.deepEqual(painted.map((op) => op.args.slice(1)), [
    [0, 0, 400, 400, 0, 0, 40, 40],
    [800, 400, 400, 400, 80, 40, 40, 40],
  ], 'иллюстрация нарезается в общей системе координат и не закрашивает отсутствующие клетки')
  assert.ok(painted.every((op) => op.alpha === 1 && op.composite === 'source-over'), 'готовая карта не смешивается с другой планировкой')
  assert.notEqual(render.tileKey(scene, tile), render.tileKey({ ...scene, artMode: 'backdrop' }, tile))
  setCell(source, 2, 1, { surface: 'water', passable: false })
  const flooded = recordingContext()
  render.drawFloorTiles(flooded, { ...scene, map: decoded(source) }, tile)
  assert.equal(flooded.ops.filter((op) => op.op === 'drawImage' && op.args[0] === art.image).length, 2,
    'непроходимая вода также берётся из согласованного рисунка')
})

test('готовый рисунок не прячет действующую стену на ребре клетки', () => {
  const map = createTacticalMap({ width: 2, height: 1, seed: 'painted-wall' })
  setCell(map, 0, 0, { passable: true, revealed: true })
  setCell(map, 1, 0, { passable: true, revealed: true })
  setEdge(map, 0, 0, 1, 0, { kind: 'wall', blocksMove: true, blocksSight: true })
  const context = recordingContext()
  render.drawEdgeSegments(context, {
    map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40,
    art: { image: {}, width: 80, height: 40 }, artMode: 'map',
  }, { tileX: 0, tileY: 0 })
  assert.ok(context.ops.some(op => op.op === 'fillRect' && op.x < 40 && op.x + op.width > 40 && op.height === 40),
    'линия видна на той же границе, что у серверного ребра')
})

function sampleMap() {
  const map = createTacticalMap({ width: 5, height: 4, locationId: 'loc-1', seed: 'seed-1', theme: 'keep' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', lightLevel: 'dim', label: 'Зал' })
  addZone(map, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', label: 'Двор' })
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 5; x += 1) {
      // Клетка 4,3 не существует вовсе: непрямоугольный контур обязан дожить до клиента.
      if (x === 4 && y === 3) continue
      setCell(map, x, y, {
        passable: !(x === 2 && y === 1),
        material: x % 2 ? 'wood' : 'stone',
        variant: (x * 3 + y) % 6,
        revealed: !(x === 0 && y === 3),
        zone: y < 2 ? 'hall' : 'yard',
      })
    }
  }
  setCell(map, 3, 2, { surface: 'water', passable: false, elevation: -3 })
  setCell(map, 1, 0, { elevation: 2, hazardId: 'hazard-fire' })
  setEdge(map, 1, 1, 2, 1, { kind: 'wall', blocksMove: true, blocksSight: true, cover: 'three_quarters' })
  setEdge(map, 0, 0, 0, 1, { kind: 'window', blocksMove: false, blocksSight: false, cover: 'half' })
  setDoor(map, { id: 'door-a', x: 2, y: 2, dir: 'e', state: 'locked', lockDc: 15 })
  addProp(map, { id: 'prop-table', assetId: 'table', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  return map
}

test('декодер читает слои сервера в ту же логическую клетку', () => {
  const map = sampleMap()
  const serialized = serializeTacticalMap(map)
  assert.equal(typeof serialized.layers.moveCost, 'number', 'однородный слой сжимается в число')
  assert.equal(typeof serialized.layers.material, 'string', 'разнородный слой остаётся base64')

  const clientMap = decoded(map)
  assert.equal(clientMap.width, map.width)
  assert.equal(clientMap.height, map.height)
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      assert.deepEqual(client.cellAt(clientMap, x, y), serverCellAt(map, x, y), `клетка ${x},${y}`)
    }
  }
  assert.equal(client.cellAt(clientMap, 4, 3), null, 'несуществующая клетка отличается от непроходимой')
  assert.equal(client.cellAt(clientMap, 2, 1).passable, false)
  assert.equal(client.cellAt(clientMap, 3, 2).elevation, -3, 'знаковая высота')
  assert.equal(client.cellAt(clientMap, 1, 0).elevation, 2)
  assert.equal(client.cellAt(clientMap, 1, 0).hazardId, 'hazard-fire')
  assert.equal(client.cellAt(clientMap, 0, 0).zone, 'hall', 'зона хранится со сдвигом на единицу')
  assert.equal(client.cellAt(clientMap, 0, 2).zone, 'yard')
  assert.equal(client.cellAt(clientMap, 3, 2).surface, 'water')
  assert.equal(client.cellAt(clientMap, 0, 3).revealed, false)

  assert.equal(clientMap.doors.length, 1)
  assert.deepEqual(clientMap.doors[0], { id: 'door-a', x: 2, y: 2, dir: 'e', state: 'locked', lockDc: 15, keyItemId: null })
  assert.equal(clientMap.props.length, 1)
  assert.deepEqual(clientMap.props[0], {
    id: 'prop-table', assetId: 'table', x: 1.5, y: 1.5, rotation: 0, scale: 1,
    footprint: [{ x: 1, y: 1 }], zOrder: 0, blocksMove: false, blocksSight: false,
    cover: 'none', destructible: false, hp: 0, interactive: false, state: '',
  }, 'поля по умолчанию восстанавливаются при чтении')
  assert.deepEqual(clientMap.zones.map((zone) => zone.id), ['hall', 'yard'])
})

test('труднопроходимая клетка и опасность получают разные читаемые слои canvas', () => {
  const map = sampleMap()
  setCell(map, 1, 0, { moveCost: 2 })
  const clientMap = decoded(map)
  const context = recordingContext()
  const scene = { map: clientMap, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }

  render.drawCellFeatures(context, scene, { tileX: 0, tileY: 0 })

  const fire = render.hazardPresentation('hazard-fire')
  assert.equal(fire.kind, 'fire')
  assert.equal(fire.label, 'Огонь')
  assert.ok(context.ops.some((item) => item.op === 'fillRect' && item.value === 'rgba(47,37,29,.10)'),
    'трудная местность получила отдельный тон')
  assert.ok(context.ops.some((item) => item.op === 'stroke' && item.value === 'rgba(227,204,157,.48)'),
    'в углу трудной клетки есть метка')
  assert.ok(context.ops.some((item) => item.op === 'fillRect' && item.value === fire.fill),
    'опасность не получила заливку своего типа')
  assert.ok(context.ops.some((item) => item.op === 'strokeRect' && item.value === fire.stroke),
    'опасность не получила контур')
  assert.ok(context.ops.some((item) => item.op === 'fillText' && item.text === 'ОГОНЬ'),
    'крупная клетка опасности не подписана')
})

test('палитра опасностей различает типы и имеет безопасный общий вариант', () => {
  const fire = render.hazardPresentation('hazard-fire')
  const cold = render.hazardPresentation('ice-field')
  const unknown = render.hazardPresentation('falling-rocks')
  assert.notEqual(fire.fill, cold.fill)
  assert.equal(cold.kind, 'cold')
  assert.equal(unknown.kind, 'physical')
  assert.equal(unknown.label, 'Опасность')
})

test('единая точка эффектов сохраняет порядок и изолирует состояние рендереров', () => {
  const context = recordingContext()
  const calls = []
  render.drawBoardEffects(context, {
    map: decoded(sampleMap()),
    palette: render.DEFAULT_BOARD_PALETTE,
    cellSize: 24,
  }, [
    () => calls.push('area'),
    () => calls.push('animation'),
  ])
  assert.deepEqual(calls, ['area', 'animation'])
  assert.equal(context.ops.filter((item) => item.op === 'save').length, 2)
  assert.equal(context.ops.filter((item) => item.op === 'restore').length, 2)
})

test('активная трудная область штрихуется динамическим слоем и не раскрывает туман', () => {
  const map = decoded(sampleMap())
  const context = recordingContext()
  const scene = { map, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }

  render.drawDifficultTerrainEffects(context, scene, [
    { center: { x: 1, y: 0 }, radiusFeet: 0 },
    { cells: [{ x: 0, y: 0 }, { x: 0, y: 1 }] },
  ])

  const fills = context.ops.filter((item) => item.op === 'fillRect' && item.value === 'rgba(103,73,44,.22)')
  assert.equal(fills.length, 3)
  assert.ok(context.ops.some((item) => item.op === 'strokeRect' && item.value === 'rgba(244,205,132,.62)'))

  setCell(map, 0, 1, { revealed: false })
  const hiddenContext = recordingContext()
  render.drawDifficultTerrainEffects(hiddenContext, scene, [{ cells: [{ x: 0, y: 1 }] }])
  assert.equal(hiddenContext.ops.some((item) => item.op === 'fillRect'), false)
})

test('длящаяся область показывает собственный контур, владельца и концентрацию', () => {
  const map = decoded(sampleMap())
  const context = recordingContext()
  const scene = { map, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }

  render.drawLingeringSpellEffects(context, scene, [{
    id: 'spell:web:hero',
    spellId: 'web',
    center: { x: 1, y: 1 },
    radiusFeet: 5,
    sourceActor: 'hero',
    ownerLabel: 'Ада',
    concentration: true,
    difficultTerrain: true,
  }])

  assert.ok(context.ops.some((item) => item.op === 'fillRect' && item.value === 'rgba(122,106,142,.16)'),
    'паутина не получила собственную спокойную палитру')
  assert.ok(context.ops.some((item) => item.op === 'stroke' && item.value === 'rgba(203,184,221,.78)'),
    'внешний контур области не нарисован')
  assert.ok(context.ops.some((item) => item.op === 'fillText' && item.text === 'ПАУТИНА · К'),
    'концентрация не отмечена рядом с названием зоны')
  assert.ok(context.ops.some((item) => item.op === 'fillText' && item.text === 'Источник: Ада'),
    'владелец эффекта не показан')
  assert.ok(context.ops.some((item) => item.op === 'fillRect' && item.value === 'rgba(103,73,44,.22)'),
    'трудная местность внутри области должна сохранить штриховку')
})

test('геометрия длящейся области берётся из areaCells и ограничивается картой', () => {
  const map = decoded(sampleMap())
  const cells = render.boardAreaEffectCells({
    center: { x: 0, y: 0 },
    radiusFeet: 5,
    areaShape: 'sphere',
  }, map)
  assert.deepEqual(cells, [
    { x: 0, y: 0 }, { x: 1, y: 0 },
    { x: 0, y: 1 }, { x: 1, y: 1 },
  ])
  assert.deepEqual(
    render.boardAreaEffectCells({ cells: [{ x: 3, y: 2 }] }, map),
    [{ x: 3, y: 2 }],
    'явные клетки стены/линии важнее восстановленной геометрии',
  )
})

test('высота на 2D — рельеф без подписей: горизонталь на уступе 5 футов, обрыв на 10', () => {
  // Ровная раскрытая площадка 5×3; угловая клетка 0,2 скрыта туманом.
  const ground = (heights = {}) => {
    const map = createTacticalMap({ width: 5, height: 3, seed: 'relief' })
    for (let y = 0; y < 3; y += 1) for (let x = 0; x < 5; x += 1) {
      setCell(map, x, y, { passable: true, material: 'stone', revealed: !(x === 0 && y === 2), elevation: heights[`${x},${y}`] ?? 0 })
    }
    return { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  }
  const draw = (scene, fn = render.drawElevationRelief) => {
    const context = recordingContext()
    fn(context, scene, { tileX: 0, tileY: 0 })
    return context.ops
  }
  const strokes = (ops, prefix) => ops.filter((item) => item.op === 'stroke' && (!prefix || String(item.value).startsWith(prefix)))

  const ledge = ground({ '2,1': 5 })
  assert.equal(draw(ledge, render.drawCellFeatures).filter((item) => item.op === 'fillText').length, 0, 'в клетке нет надписи «+5 фт»')
  // Уступ в 5 футов: один отрезок у подошвы, без двойного контура.
  const contour = draw(ledge)
  assert.equal(strokes(contour, 'rgba(46,31,19').length, 4, 'по линии у каждого соседа')
  assert.equal(strokes(contour).length, 4, 'это ещё не обрыв')

  // Перепад в 10 футов — обрыв с бровкой и тёмной подошвой.
  const cliff = draw(ground({ '2,1': 10 }))
  assert.equal(strokes(cliff, 'rgba(215,187,131,.27').length, 4, 'бровка обрыва')
  assert.equal(strokes(cliff, 'rgba(34,22,13,.72)').length, 4, 'подошва у каждого нижнего соседа')

  // Шаг внутри одной ступени (2 фута) горизонтали не даёт — только светотень.
  const soft = draw(ground({ '2,1': 2 }))
  assert.equal(strokes(soft).length, 0)
  assert.ok(soft.some((item) => item.op === 'fillRect'), 'склон всё равно оттенён')

  // Нераскрытая клетка не выдаёт своей высоты ни линией, ни тенью.
  assert.equal(draw(ground({ '0,2': 10 })).filter((item) => item.op === 'stroke' || item.op === 'fillRect').length, 0)
  // Ровная карта рельефа не рисует вовсе.
  assert.equal(draw(ground()).filter((item) => item.op === 'stroke' || item.op === 'fillRect').length, 0)
})

test('пологий холм оттенён полем, а не квадратами: тон меняется внутри клетки', () => {
  const map = createTacticalMap({ width: 5, height: 5, seed: 'hill' })
  for (let y = 0; y < 5; y += 1) for (let x = 0; x < 5; x += 1) {
    setCell(map, x, y, { passable: true, material: 'grass', revealed: true, elevation: Math.max(0, 6 - 3 * Math.hypot(x - 2, y - 2)) })
  }
  const context = recordingContext()
  render.drawElevationRelief(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }, { tileX: 0, tileY: 0 })
  const fills = context.ops.filter((item) => item.op === 'fillRect')
  // Клетка склона — несколько полос разного тона, ни одна не во всю клетку.
  const slope = fills.filter(({ x, y }) => x >= 32 && x < 64 && y >= 32 && y < 64)
  assert.ok(slope.length >= 4, `на клетке склона полос ${slope.length}`)
  assert.ok(slope.every(({ width }) => width < 32), 'светотень не ложится квадратом клетки')
  // Соседние клетки сходятся без ступени: на общем ребре тон почти тот же,
  // что у соседней полосы внутри клетки.
  const light = (px, py) => fills
    .filter(({ x, y, width, height }) => px >= x && px < x + width && py >= y && py < y + height)
    .reduce((sum, item) => {
      const alpha = Number(/,([\d.]+)\)$/u.exec(String(item.value))?.[1] ?? 0)
      return sum + (String(item.value).startsWith('rgba(2') && !String(item.value).startsWith('rgba(22') ? alpha : -alpha)
    }, 0)
  const across = Math.abs(light(60, 40) - light(68, 40))
  const inside = Math.abs(light(52, 40) - light(60, 40))
  assert.ok(across <= inside * 1.5 + 0.004, `ступень на ребре ${across.toFixed(4)} против ${inside.toFixed(4)} внутри клетки`)
})

test('кромка берега лежит в раскрытой воде и не выдаёт сушу под туманом', () => {
  // Берег в шесть клеток длиной: сушу, воду и сушу под туманом.
  const map = createTacticalMap({ width: 3, height: 6, seed: 'shore', fill: { passable: true, material: 'sand', revealed: true } })
  for (let y = 0; y < 6; y += 1) {
    setCell(map, 1, y, { surface: 'water', passable: false })
    setCell(map, 2, y, { revealed: false })
  }
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const context = recordingContext()
  render.drawFloorTiles(context, scene, { tileX: 0, tileY: 0 })
  // Срез берега — линия по кромке у раскрытой суши (ребро x = 32), а не
  // прямая тень по клетке. К суше под туманом (ребро x = 64) кромка не идёт.
  const cut = context.ops.filter((item) => item.op === 'stroke' && item.value === 'rgba(20,30,26,.5)')
  assert.ok(cut.length > 0, 'у раскрытой суши есть срез берега')
  const points = context.ops.filter((item) => item.op === 'moveTo' || item.op === 'lineTo')
  assert.ok(points.length > 0)
  // Вода не вылезает на сушу и суша на воду дальше доли клетки.
  const reach = 32 * (render.SHORE.bias + render.SHORE.amplitude + Math.max(render.SHORE.wet, render.SHORE.shallow)) + 1e-9
  assert.ok(points.every(({ x }) => Math.abs(x - 32) <= reach), 'кромка лежит у раскрытого берега, не дальше доли клетки')
  assert.ok(reach < 32, 'кромка не уходит дальше клетки')
  // Сама вода на суше — не дальше доли клетки от своего ребра.
  const waterColor = render.boardFillColor({ kind: 'floor', cell: client.cellAt(scene.map, 1, 0) }, scene.palette, false)
  let path = []
  const waterPoints = []
  for (const item of context.ops) {
    if (item.op === 'beginPath') path = []
    if (item.op === 'moveTo' || item.op === 'lineTo') path.push(item)
    if (item.op === 'fill' && item.value === waterColor) waterPoints.push(...path)
  }
  assert.ok(waterPoints.length > 0, 'вода заходит на берег неровным краем')
  assert.ok(waterPoints.every(({ x }) => x >= 32 - 32 * (render.SHORE.amplitude - render.SHORE.bias) - 1e-9),
    'вода не вылезает за свою клетку дальше доли клетки')
  // Прямых отрезков длиннее клетки нет: срез берега — ломаная по линии уровня.
  for (let index = 1; index < points.length; index += 1) {
    if (points[index].op !== 'lineTo') continue
    const length = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y)
    assert.ok(length <= 32 + 1e-9, `отрезок кромки ${length.toFixed(1)} px длиннее клетки`)
  }
  assert.equal(context.ops.some((item) => item.op === 'fillRect' && item.width !== item.height), false, 'прямой тени по линии клетки нет')
  const xs = new Set(points.filter(({ x }) => x > 0.5 && x < 63.5 && Math.abs(x - 32) > 0.5).map(({ x }) => x.toFixed(1)))
  assert.ok(xs.size > 3, 'кромка неровная, а не по линейке')
})

test('скальные пласты продолжаются между тайлами и лежат по нужную сторону прохода', () => {
  const map = createTacticalMap({ width: 19, height: 4, theme: 'cave', seed: 'rock-ledges' })
  for (let x = 14; x <= 17; x += 1) {
    setCell(map, x, 1, { passable: false, revealed: true, material: 'earth' })
    setCell(map, x, 2, { passable: true, revealed: true, material: 'earth' })
    setEdge(map, x, 1, x, 2, { kind: 'wall' })
  }
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  function tileShapes(tileX) {
    const context = recordingContext()
    render.drawFloorTiles(context, scene, { tileX, tileY: 0 })
    const groups = []
    let shape = []
    for (const op of context.ops) {
      if (op.op === 'clip') groups.push([])
      if (op.op === 'moveTo') shape = []
      if (op.op === 'moveTo' || op.op === 'lineTo') {
        shape.push([Number((op.x + tileX * render.TILE_CELLS * 32).toFixed(5)), op.y])
      }
      if (op.op === 'fill') groups.at(-1).push(shape)
    }
    return { groups, clips: context.ops.filter((item) => item.op === 'rect') }
  }
  const west = tileShapes(0)
  const east = tileShapes(1)
  assert.deepEqual(west.groups, east.groups, 'тайлы считают общую грань по одним координатам карты')
  // Маски — только клетка пола (y 64) и клетка скалы (y 32) у ребра: тень
  // ложится на пол, пласты и сглаженный срез — на скалу.
  assert.ok(west.clips.length >= 4 && west.clips.every(({ y }) => y === 64 || y === 32), 'тень и порода получают отдельные маски')
  const shapes = west.groups.flat()
  assert.ok(shapes.some((shape) => shape.every(([, y]) => y >= 64 && y < 96)), 'тень у подножия — на полу')
  assert.ok(shapes.some((shape) => shape.every(([, y]) => y <= 64 && y > 32)), 'пласты — на скале')
  // Сглаженный срез заходит на пол неровно, но не дальше клеток у ребра.
  assert.ok(shapes.every((shape) => shape.every(([, y]) => y > 32 && y < 96)), 'рельеф не уходит дальше соседних клеток')
  const edge = recordingContext()
  render.drawEdgeSegments(edge, scene, { tileX: 0, tileY: 0 })
  assert.equal(edge.ops.length, 0, 'прямоугольная кладка больше не накрывает уступ')
  assert.equal(client.edgeBetween(scene.map, 15, 1, 15, 2).blocksMove, true, 'ребро сохраняет правила прохода')
})

test('скальный уступ пропускает туман, воду, проёмы, кладку и готовый рисунок', () => {
  function draw({ theme = 'cave', rock = {}, floor = {}, edge, zone, painted = false } = {}) {
    const map = createTacticalMap({ width: 2, height: 1, theme, seed: 'rock-visibility' })
    if (zone) addZone(map, { id: 'bank', ...zone })
    setCell(map, 0, 0, { passable: false, revealed: true, material: 'stone', zone: zone ? 'bank' : undefined, ...rock })
    setCell(map, 1, 0, { passable: true, revealed: true, material: 'earth', ...floor })
    if (edge) setEdge(map, 0, 0, 1, 0, { kind: edge, ...(edge === 'door' ? { doorId: 'archway' } : {}) })
    const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
    if (painted) Object.assign(scene, { art: { image: {}, width: 64, height: 32 }, artMode: 'map' })
    const tile = { tileX: 0, tileY: 0 }
    const floorContext = recordingContext()
    const edgeContext = recordingContext()
    render.drawFloorTiles(floorContext, scene, tile)
    render.drawEdgeSegments(edgeContext, scene, tile)
    return { clips: floorContext.ops.filter((item) => item.op === 'clip').length, edges: edgeContext.ops }
  }
  // Тень, пласты и сглаженный срез — каждый под своей маской.
  const relief = draw().clips
  assert.ok(relief >= 2)
  assert.equal(draw({ theme: 'forest', zone: { kind: 'exterior' } }).clips, relief, 'открытый скальный срез')
  assert.equal(draw({ floor: { surface: 'rubble' } }).clips, relief, 'щебень на проходимом полу не обрывает стену')
  for (const hiddenOrBuilt of [
    { rock: { revealed: false } }, { floor: { revealed: false } }, { floor: { surface: 'water' } },
    { theme: 'crypt' }, { zone: { kind: 'interior', wall: 'brick' } }, { painted: true },
  ]) assert.equal(draw(hiddenOrBuilt).clips, 0)
  const door = draw({ edge: 'door' })
  assert.equal(door.clips, 0)
  assert.ok(door.edges.some((item) => item.op === 'fillRect' && item.value === render.DEFAULT_BOARD_PALETTE.door))
  assert.ok(draw({ theme: 'crypt', edge: 'wall' }).edges.some((item) => item.op === 'fillRect'))
})

test('канонизация ребра на клиенте совпадает с серверной', () => {
  const pairs = [[1, 1, 2, 1], [2, 1, 1, 1], [1, 1, 1, 2], [1, 2, 1, 1], [0, 0, 0, 1], [3, 3, 4, 3]]
  for (const [ax, ay, bx, by] of pairs) {
    assert.deepEqual(client.canonicalEdge(ax, ay, bx, by), canonicalEdge(ax, ay, bx, by), `${ax},${ay} → ${bx},${by}`)
  }
  assert.equal(client.canonicalEdge(0, 0, 2, 2), null, 'несоседние клетки ребра не образуют')

  const map = sampleMap()
  const clientMap = decoded(map)
  for (const [ax, ay, bx, by] of [[1, 1, 2, 1], [2, 1, 1, 1], [0, 1, 0, 0], [2, 2, 3, 2]]) {
    assert.deepEqual(
      client.edgeBetween(clientMap, ax, ay, bx, by),
      serverEdgeBetween(map, ax, ay, bx, by),
      `ребро ${ax},${ay} → ${bx},${by}`,
    )
  }
  assert.deepEqual(
    client.edgeList(clientMap).map((edge) => `${edge.x},${edge.y},${edge.dir},${edge.kind}`),
    ['0,0,s,window', '1,1,e,wall', '2,2,e,door'],
  )
})

test('слои рисуются снизу вверх: пол раньше стен, стены раньше предметов, сетка раньше тумана', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true, material: 'stone' } })
  setCell(map, 3, 3, { revealed: false })
  setEdge(map, 1, 1, 2, 1, { kind: 'wall', blocksMove: true, blocksSight: true, cover: 'three_quarters' })
  addProp(map, { id: 'prop-barrel', assetId: 'barrel', x: 0.5, y: 0.5, footprint: [{ x: 0, y: 0 }] })
  const clientMap = decoded(map)

  const palette = { ...render.DEFAULT_BOARD_PALETTE, wall: '#ff0000', prop: '#ff00ff', gridLine: '#00ff00', fog: '#0000ff' }
  const scene = { map: clientMap, palette, cellSize: 32 }
  const context = recordingContext()
  render.drawTerrainTile(context, scene, { tileX: 0, tileY: 0 })

  const zone = render.boardFillColor({ kind: 'zone' }, palette, false)
  const floor = render.boardFillColor({ kind: 'floor', cell: client.cellAt(clientMap, 0, 0) }, palette, false)
  const wall = render.boardFillColor({ kind: 'wall', cell: client.cellAt(clientMap, 1, 1) }, palette, false)

  assert.ok(firstUse(context, zone) < firstUse(context, floor), 'фон зоны раньше пола')
  assert.ok(firstUse(context, floor) < firstUse(context, wall), 'пол раньше стен')
  assert.ok(firstUse(context, wall) < firstUse(context, '#ff00ff'), 'стены раньше предметов')
  assert.ok(firstUse(context, '#ff00ff') < firstUse(context, '#00ff00'), 'предметы раньше сетки')
  assert.ok(firstUse(context, '#00ff00') < firstUse(context, '#0000ff'), 'сетка раньше тумана')
})

test('в окно на 10×10 клеток попадает не больше девяти тайлов карты 30×30', () => {
  const map = createTacticalMap({ width: 30, height: 30, fill: { passable: true, revealed: true } })
  const clientMap = decoded(map)
  const tiles = render.visibleTiles(clientMap, { x: 0, y: 0, width: 10, height: 10 })
  assert.ok(tiles.length <= 9, `тайлов ${tiles.length}`)
  const centered = render.visibleTiles(clientMap, { x: 10, y: 10, width: 10, height: 10 })
  assert.ok(centered.length <= 9, `тайлов ${centered.length}`)
  assert.ok(render.visibleTiles(clientMap, { x: 0, y: 0, width: 30, height: 30 }).length <= 9)
})

test('кэш тайлов перерисовывает только то, что изменилось', () => {
  const map = createTacticalMap({ width: 32, height: 32, fill: { passable: true, revealed: true, material: 'stone' } })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 16 }
  const tiles = render.visibleTiles(scene.map, { x: 0, y: 0, width: 32, height: 32 })
  assert.equal(tiles.length, 4)
  const cache = render.createTileCache()
  const createSurface = () => ({ canvas: {}, context: recordingContext() })

  const first = render.syncTileCache(cache, scene, tiles, createSurface)
  assert.equal(first.drawn.length, 4, 'первый кадр рисует все видимые тайлы')

  const second = render.syncTileCache(cache, scene, tiles, createSurface)
  assert.equal(second.drawn.length, 0, 'кадр без изменений не перерисовывает ни одного тайла')
  assert.equal(second.reused.length, 4)

  // Раскрытие меняется в одной клетке тайла 1,1.
  setCell(map, 20, 20, { revealed: false })
  const changed = { ...scene, map: decoded(map) }
  assert.equal(changed.map.terrainHash, scene.map.terrainHash, 'раскрытие не входит в отпечаток местности')
  const third = render.syncTileCache(cache, changed, tiles, createSurface)
  assert.equal(third.drawn.length, 1, 'перерисовывается ровно один тайл')
  assert.equal(third.reused.length, 3)
})

test('кэш тайлов не растёт без границ', () => {
  const map = createTacticalMap({ width: 100, height: 100, fill: { passable: true, revealed: true } })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 8 }
  const cache = render.createTileCache(4)
  const createSurface = () => ({ canvas: {}, context: recordingContext() })
  for (let tileY = 0; tileY < 7; tileY += 1) {
    render.syncTileCache(cache, scene, [{ tileX: 0, tileY }], createSurface)
  }
  assert.ok(cache.entries.size <= 4, `в кэше ${cache.entries.size} тайлов`)
})

test('при максимальном отдалении предметы остаются видимыми меткой', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true } })
  addProp(map, { id: 'prop-crate', assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const clientMap = decoded(map)
  const tile = { tileX: 0, tileY: 0 }

  assert.equal(render.PROP_MIN_CELL_PIXELS, 12)
  assert.equal(render.propsInTile(clientMap, tile, render.PROP_MIN_CELL_PIXELS - 1).length, 1)
  assert.equal(render.propsInTile(clientMap, tile, render.PROP_MIN_CELL_PIXELS).length, 1)

  const palette = { ...render.DEFAULT_BOARD_PALETTE, prop: '#ff00ff' }
  const context = recordingContext()
  render.drawProps(context, { map: clientMap, palette, cellSize: 8 }, tile)
  assert.ok(context.ops.length > 0, 'на общем плане предмет обязан оставаться меткой, а не исчезать')
})

/** Атлас-пустышка: важны только кадры и размеры, картинка в тестах не рисуется. */
function stubAtlas(frames) {
  return { texture: { image: {}, width: 512, height: 512 }, frames, key: 'stub-atlas' }
}

test('стоящий предмет отбрасывает тень к юго-востоку, наклейка и настенный — нет', () => {
  const map = createTacticalMap({ width: 6, height: 4, fill: { passable: true, revealed: true } })
  addProp(map, { id: 'prop-crate', assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }], blocksMove: true })
  addProp(map, { id: 'prop-rug', assetId: 'rug', x: 4, y: 2, footprint: [] })
  const atlas = stubAtlas({ crate: { x: 0, y: 0, w: 96, h: 96 }, rug: { x: 0, y: 0, w: 96, h: 96 } })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40, propAtlas: atlas }
  const context = recordingContext()
  render.drawProps(context, scene, { tileX: 0, tileY: 0 })
  const images = context.ops.map((item, index) => ({ item, index })).filter(({ item }) => item.op === 'drawImage')
  assert.equal(images.length, 2, 'ящик и ковёр нарисованы штампом')
  const shadows = context.ops.map((item, index) => ({ item, index })).filter(({ item }) => item.op === 'fill' && String(item.value).startsWith('rgba(12,9,6'))
  assert.equal(shadows.length, 2, 'у ящика тень из двух пятен, у ковра — ни одной')
  assert.ok(shadows.every(({ index }) => index < images[0].index), 'тень под предметом, а не поверх')
  // Пятно сдвинуто к юго-востоку от центра предмета.
  const firstMove = context.ops.slice(0, shadows[0].index).filter((item) => item.op === 'moveTo').at(-1)
  assert.ok(firstMove.x > 0 && firstMove.y > 0, 'тень лежит к юго-востоку')
})

test('штамп из атласа заменяет вектор и сохраняет пропорцию рисунка', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true } })
  addProp(map, { id: 'prop-crate', assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const clientMap = decoded(map)
  const tile = { tileX: 0, tileY: 0 }
  const palette = render.DEFAULT_BOARD_PALETTE
  const cellSize = 48

  const context = recordingContext()
  const atlas = stubAtlas({ crate: { x: 10, y: 20, w: 96, h: 48 } })
  render.drawProps(context, { map: clientMap, palette, cellSize, propAtlas: atlas }, tile)
  const stamp = context.ops.find((item) => item.op === 'drawImage')
  assert.ok(stamp, 'при наличии кадра предмет обязан рисоваться штампом')
  const [, sx, sy, sw, sh, , , dw, dh] = stamp.args
  assert.deepEqual([sx, sy, sw, sh], [10, 20, 96, 48], 'окно берётся из кадра атласа')
  assert.ok(Math.abs(dw / dh - 2) < 1e-6, `пропорция рисунка поехала: ${dw}×${dh}`)
  // Габарит клетки 1×1 — растянуть кадр 2:1 на квадрат нельзя.
  const box = cellSize * render.PROP_FOOTPRINT_FILL
  assert.ok(dw <= box + 1e-6 && dh <= box + 1e-6, `штамп вышел за габарит: ${dw}×${dh} при ${box}`)
})

test('без атласа и без своего кадра предмет остаётся векторным', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true } })
  addProp(map, { id: 'prop-crate', assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const clientMap = decoded(map)
  const tile = { tileX: 0, tileY: 0 }
  const palette = render.DEFAULT_BOARD_PALETTE

  // Играбельность без арта — блокирующее требование (решение Р6 плана).
  const withoutAtlas = recordingContext()
  render.drawProps(withoutAtlas, { map: clientMap, palette, cellSize: 48 }, tile)
  assert.equal(withoutAtlas.ops.some((item) => item.op === 'drawImage'), false)
  assert.ok(withoutAtlas.ops.length > 2, 'без атласа предмет обязан быть нарисован вектором')

  // Атлас есть, но кадра этого предмета в нём нет: темы подключаются по одной.
  const foreign = recordingContext()
  render.drawProps(foreign, { map: clientMap, palette, cellSize: 48, propAtlas: stubAtlas({ barrel: { x: 0, y: 0, w: 8, h: 8 } }) }, tile)
  assert.equal(foreign.ops.some((item) => item.op === 'drawImage'), false)
  assert.ok(foreign.ops.length > 2)
})

test('на общем плане штамп остаётся рисунком, метка — только ниже порога, а ключ тайла помнит про атлас', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true } })
  addProp(map, { id: 'prop-crate', assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const clientMap = decoded(map)
  const tile = { tileX: 0, tileY: 0 }
  const palette = render.DEFAULT_BOARD_PALETTE
  const atlas = stubAtlas({ crate: { x: 0, y: 0, w: 96, h: 96 } })

  // Уменьшенный штамп — всё ещё ящик; силуэт заливкой превращал деревню на
  // общем плане в россыпь квадратов.
  const overview = recordingContext()
  render.drawProps(overview, { map: clientMap, palette, cellSize: render.PROP_FULL_DETAIL_CELL_PIXELS - 1, propAtlas: atlas }, tile)
  assert.ok(overview.ops.some((item) => item.op === 'drawImage'), 'на общем плане рисуется штамп')
  const tiny = recordingContext()
  render.drawProps(tiny, { map: clientMap, palette, cellSize: render.PROP_MIN_CELL_PIXELS - 1, propAtlas: atlas }, tile)
  assert.equal(tiny.ops.some((item) => item.op === 'drawImage'), false,
    'ниже порога предмет — метка: там всё равно несколько пикселей')

  // Подгрузка атласа обязана обесценить кэш тайла, иначе местность останется
  // нарисованной вектором до первого изменения карты.
  const withoutAtlas = render.tileKey({ map: clientMap, palette, cellSize: 48 }, tile)
  const withAtlas = render.tileKey({ map: clientMap, palette, cellSize: 48, propAtlas: atlas }, tile)
  assert.notEqual(withoutAtlas, withAtlas)
})

test('факел и лестницы остаются художественными штампами на общем плане', () => {
  const map = createTacticalMap({ width: 4, height: 2, fill: { passable: true, revealed: true } })
  for (const [index, assetId] of ['torch_wall', 'stairs_up', 'stairs_down', 'crate'].entries()) {
    addProp(map, {
      id: `prop-${assetId}`,
      assetId,
      x: index + 0.5,
      y: 0.5,
      footprint: [{ x: index, y: 0 }],
    })
  }
  const frames = {
    torch_wall: { x: 10, y: 0, w: 40, h: 80 },
    stairs_up: { x: 60, y: 0, w: 96, h: 48 },
    stairs_down: { x: 160, y: 0, w: 96, h: 48 },
    crate: { x: 260, y: 0, w: 96, h: 96 },
  }
  const context = recordingContext()
  render.drawProps(context, {
    map: decoded(map),
    palette: render.DEFAULT_BOARD_PALETTE,
    cellSize: render.PROP_MIN_CELL_PIXELS - 1,
    propAtlas: stubAtlas(frames),
  }, { tileX: 0, tileY: 0 })

  const sourceX = context.ops
    .filter((item) => item.op === 'drawImage')
    .map((item) => item.args[1])
  assert.deepEqual(sourceX.sort((left, right) => left - right), [10, 60, 160],
    'факел и лестницы должны брать готовый арт, а обычный предмет на таком масштабе — дешёвую метку')
})

/** Тайлсет-пустышка: плитка на восемь клеток, картинка в тестах не рисуется. */
function stubTerrain(floors = ['wood'], surfaces = [], walls = ['stone']) {
  const texture = { image: {}, width: 512, height: 512 }
  const asMap = (keys) => new Map(keys.map((key) => [key, texture]))
  return { cellsPerTile: 8, floors: asMap(floors), surfaces: asMap(surfaces), walls: asMap(walls), key: 'stub-terrain' }
}

test('фактура пола раскладывается по карте непрерывно, а не повторяется в каждой клетке', () => {
  const map = createTacticalMap({ width: 12, height: 4, fill: { passable: true, revealed: true, material: 'wood' } })
  const clientMap = decoded(map)
  const context = recordingContext()
  const scene = { map: clientMap, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40, terrain: stubTerrain() }
  render.drawFloorTiles(context, scene, { tileX: 0, tileY: 0 })

  const stamps = context.ops.filter((item) => item.op === 'drawImage')
  assert.equal(stamps.length, 48, 'каждая клетка обязана получить свой кусок фактуры')
  // Дерево берёт вдвое больше пикселей исходника на клетку: доски становятся
  // мельче, соседние окна остаются сшитыми, а повтор наступает через 4 клетки.
  const window = (index) => stamps[index].args.slice(1, 5)
  assert.deepEqual(window(0), [0, 0, 128, 128])
  assert.deepEqual(window(1), [128, 0, 128, 128])
  assert.deepEqual(window(4), window(0))
})

test('масштаб уменьшается у досок и каменной кладки, но не у природных фактур', () => {
  assert.equal(render.WOOD_TEXTURE_REPEAT_SCALE, 2)
  assert.equal(render.terrainCellsPerTileFor('wood', 8), 4)
  // Кладка: булыжник пола и блоки стен были размером с полклетки рядом с фишкой.
  for (const material of ['stone', 'marble', 'metal']) {
    assert.equal(render.terrainCellsPerTileFor(material, 8), 4, `${material} обязан стать мельче клетки`)
  }
  // У земли, травы, песка и льда нет заметного модуля — уменьшение дало бы шум.
  for (const material of ['earth', 'grass', 'sand', 'ice']) {
    assert.equal(render.terrainCellsPerTileFor(material, 8), 8, `${material} не должен менять масштаб`)
  }

  const map = createTacticalMap({ width: 2, height: 1, fill: { passable: true, revealed: true, material: 'wood' } })
  setEdge(map, 0, 0, 1, 0, { kind: 'wall' })
  const context = recordingContext()
  render.drawEdgeSegments(context, {
    map: decoded(map),
    palette: render.DEFAULT_BOARD_PALETTE,
    cellSize: 48,
    terrain: stubTerrain(['wood'], [], ['wood']),
  }, { tileX: 0, tileY: 0 })
  const timber = context.ops.find((item) => item.op === 'drawImage')
  assert.ok(timber, 'деревянная стена должна получить растровую фактуру')
  assert.equal(timber.args[4], 128, 'на клетку стены должно приходиться вдвое больше исходника')
})

test('направление настила берётся из зоны и поворачивает только вертикальную зону', () => {
  const map = createTacticalMap({ width: 2, height: 1 })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', floorDirection: 'horizontal' })
  addZone(map, { id: 'store', kind: 'interior', material: 'wood', floorDirection: 'vertical' })
  setCell(map, 0, 0, { passable: true, revealed: true, material: 'wood', zone: 'hall' })
  setCell(map, 1, 0, { passable: true, revealed: true, material: 'wood', zone: 'store' })
  const context = recordingContext()
  render.drawFloorTiles(context, {
    map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40, terrain: stubTerrain(),
  }, { tileX: 0, tileY: 0 })
  const turns = context.ops.filter((item) => item.op === 'rotate').map((item) => item.angle)
  assert.equal(turns.length, 1, 'горизонтальная зона не должна поворачиваться вместе с вертикальной')
  assert.ok(Math.abs(turns[0] - Math.PI / 2) < 1e-9, 'вертикальный настил не повернулся на четверть оборота')
})

test('уровень света заметно различает зоны и не рисуется под туманом', () => {
  const map = createTacticalMap({ width: 3, height: 1 })
  addZone(map, { id: 'sun', kind: 'exterior', material: 'grass', lightLevel: 'bright' })
  addZone(map, { id: 'crypt', kind: 'interior', material: 'stone', lightLevel: 'dark' })
  setCell(map, 0, 0, { passable: true, revealed: true, zone: 'sun' })
  setCell(map, 1, 0, { passable: true, revealed: true, zone: 'crypt' })
  setCell(map, 2, 0, { passable: true, revealed: false, zone: 'crypt' })
  const context = recordingContext()
  render.drawZoneLighting(context, {
    map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40,
  }, { tileX: 0, tileY: 0 })
  const fills = context.ops.filter((item) => item.op === 'fillRect')
  assert.equal(fills.length, 2, 'скрытая тёмная клетка не должна выдавать свою зону световой заливкой')
  assert.ok(fills.some((item) => item.value === render.zoneLightTreatment('bright')), 'солнечная зона не подсвечена')
  assert.ok(fills.some((item) => item.value === render.zoneLightTreatment('dark')), 'тёмная зона не затемнена')
  assert.notEqual(render.zoneLightTreatment('bright'), render.zoneLightTreatment('dark'))
})

test('стена берёт фактуру кладки, а не пола', () => {
  assert.equal(render.wallTextureKeyFor('wood'), 'wood')
  assert.equal(render.wallTextureKeyFor('marble'), 'plaster')
  assert.equal(render.wallTextureKeyFor('grass'), 'cave', 'земля и трава — это порода, а не постройка')

  const map = createTacticalMap({ width: 2, height: 1, fill: { passable: true, revealed: true, material: 'stone' } })
  setCell(map, 1, 0, { passable: false })
  const clientMap = decoded(map)
  const keys = render.terrainKeysFor(clientMap)
  assert.deepEqual(keys.floors, ['stone'])
  assert.deepEqual(keys.walls, ['stone'], 'непроходимой клетке нужна фактура кладки')
})

test('пол помещения рисуется по рисунку зоны, а тонкая стена — материалом и кладкой постройки', () => {
  // Каменная кухня в срубе (`server/room-floors.mjs`): пол каменный с
  // рисунком плит, а стена между кухней и горницей — бревенчатая, фахверк.
  const map = createTacticalMap({ width: 2, height: 1, fill: { passable: true, revealed: true, material: 'wood' } })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', floor: 'planks-dark', wall: 'fachwerk' })
  addZone(map, { id: 'kitchen', kind: 'interior', material: 'wood', floor: 'flagstone', wall: 'fachwerk' })
  setCell(map, 0, 0, { zone: 'hall' })
  setCell(map, 1, 0, { zone: 'kitchen', material: 'stone' })
  setEdge(map, 0, 0, 1, 0, { kind: 'wall', blocksMove: true, blocksSight: true })
  const clientMap = decoded(map)
  assert.equal(clientMap.zones.find((zone) => zone.id === 'kitchen')?.floor, 'flagstone', 'клиент потерял рисунок пола')
  const keys = render.terrainKeysFor(clientMap)
  assert.deepEqual(keys.floors, ['flagstone', 'planks-dark', 'stone', 'wood'])
  assert.ok(keys.walls.includes('fachwerk'), 'кладка постройки не запрошена')
  const side = render.wallSideCell(clientMap, client.cellAt(clientMap, 0, 0), client.cellAt(clientMap, 1, 0))
  assert.equal(side.material, 'wood', 'стену каменной кухни выложило бы камнем')
  assert.equal(render.wallTextureKeyForSide(clientMap, side), 'fachwerk')
  // Карта без рисунков просит прежний набор — сохранённые карты не меняются.
  const plain = createTacticalMap({ width: 1, height: 1, fill: { passable: true, revealed: true, material: 'wood' } })
  addZone(plain, { id: 'hall', kind: 'interior', material: 'wood' })
  setCell(plain, 0, 0, { zone: 'hall' })
  assert.deepEqual(render.terrainKeysFor(decoded(plain)).floors, ['wood'])
  assert.equal('floor' in serializeTacticalMap(plain).zones[0], false)
})

test('карте запрашиваются только те фактуры, которые на ней есть', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true, material: 'grass' } })
  setCell(map, 1, 1, { material: 'wood' })
  setCell(map, 2, 2, { surface: 'water' })
  const keys = render.terrainKeysFor(decoded(map))
  assert.deepEqual(keys.floors, ['grass', 'wood'])
  assert.deepEqual(keys.surfaces, ['water'])
  assert.equal(keys.floors.includes('marble'), false, 'мрамор на этой карте не нужен и грузиться не должен')
})

test('дверь, окно, ограда, бойница и решётка рисуются своими штампами и имеют fallback', () => {
  const map = createTacticalMap({ width: 4, height: 4, fill: { passable: true, revealed: true } })
  setEdge(map, 1, 1, 2, 1, { kind: 'door', doorId: 'door-1' })
  setDoor(map, { id: 'door-1', x: 1, y: 1, dir: 'e', state: 'locked' })
  setEdge(map, 2, 2, 2, 3, { kind: 'window' })
  setEdge(map, 0, 0, 0, 1, { kind: 'rail' })
  setEdge(map, 0, 2, 1, 2, { kind: 'loophole' })
  setEdge(map, 2, 0, 3, 0, { kind: 'grate' })
  const clientMap = decoded(map)
  const tile = { tileX: 0, tileY: 0 }
  const palette = render.DEFAULT_BOARD_PALETTE
  const frames = {
    door_iron: { x: 0, y: 0, w: 96, h: 36 },
    window_glazed: { x: 96, y: 0, w: 96, h: 40 },
    rail_fence: { x: 192, y: 0, w: 96, h: 35 },
    arrow_slit: { x: 288, y: 0, w: 96, h: 37 },
    portcullis_gate: { x: 384, y: 0, w: 96, h: 36 },
  }

  const withStamps = recordingContext()
  render.drawEdgeSegments(withStamps, { map: clientMap, palette, cellSize: 48, propAtlas: stubAtlas(frames) }, tile)
  const drawn = withStamps.ops.filter((item) => item.op === 'drawImage').map((item) => item.args.slice(1, 5))
  assert.equal(drawn.length, 5, 'каждый из пяти видов проёма обязан взять свой штамп')
  // Запертая дверь показывается окованной: состояние обязано читаться с карты.
  assert.ok(drawn.some((window) => window[0] === 0 && window[2] === 96), 'запертая дверь взяла не тот кадр')
  assert.ok(drawn.some((window) => window[0] === 288), 'бойница не взяла arrow_slit')
  assert.ok(drawn.some((window) => window[0] === 384), 'решётка не взяла portcullis_gate')

  const withoutStamps = recordingContext()
  render.drawEdgeSegments(withoutStamps, { map: clientMap, palette, cellSize: 48 }, tile)
  assert.equal(withoutStamps.ops.some((item) => item.op === 'drawImage'), false)
  assert.ok(withoutStamps.ops.length > 3, 'без атласа дверь и окно обязаны рисоваться заливками')
})

test('без арта каждая клетка получает непрозрачный цвет, а пол, стена и дверь различаются', () => {
  const map = createTacticalMap({ width: 6, height: 6, fill: { passable: true, revealed: true } })
  for (let index = 0; index < 6; index += 1) {
    setCell(map, index, 0, { material: ['stone', 'wood', 'earth', 'grass', 'sand', 'marble'][index], variant: index })
  }
  setCell(map, 0, 1, { surface: 'water', passable: false })
  const clientMap = decoded(map)
  const palette = render.DEFAULT_BOARD_PALETTE

  const seen = new Set()
  for (let y = 0; y < 6; y += 1) {
    for (let x = 0; x < 6; x += 1) {
      const cell = client.cellAt(clientMap, x, y)
      const color = render.boardFillColor({ kind: 'floor', cell }, palette, false)
      assert.match(color, /^#[0-9a-f]{6}$/, `клетка ${x},${y} получила ${color}`)
      seen.add(color)
    }
  }
  assert.ok(seen.size > 1, 'разные материалы дают разные цвета')
  // Непроходимая клетка без поверхности читается глуше проходимой того же материала.
  assert.notEqual(
    render.boardFillColor({ kind: 'floor', cell: client.cellAt(clientMap, 0, 1) }, palette, false),
    render.boardFillColor({ kind: 'floor', cell: client.cellAt(clientMap, 0, 2) }, palette, false),
  )

  const floor = render.boardFillColor({ kind: 'floor', cell: client.cellAt(clientMap, 0, 2) }, palette, false)
  const wall = render.boardFillColor({ kind: 'wall' }, palette, false)
  const door = render.boardFillColor({ kind: 'door', state: 'closed' }, palette, false)
  const window = render.boardFillColor({ kind: 'window' }, palette, false)
  assert.notEqual(wall, floor, 'стена отличается от пола')
  assert.notEqual(door, wall, 'дверь отличается от стены')
  assert.notEqual(door, floor, 'дверь отличается от пола')
  assert.notEqual(window, door, 'окно отличается от двери')
  for (const color of [wall, door, window]) assert.match(color, /^#[0-9a-f]{6}$/)

  // Состояния двери различимы: запертая и выбитая не сливаются с закрытой.
  const states = ['open', 'closed', 'locked', 'broken'].map((state) => render.boardFillColor({ kind: 'door', state }, palette, false))
  assert.equal(new Set(states).size >= 3, true)
})

test('палитра темы не отменяет собственных тонов листвы', () => {
  // Тема задаёт пол, стены и сетку; тон листвы из них не выводится — цвет
  // земли и цвет кроны лежат в одном оливковом диапазоне, и выведенная крона
  // тонула в газоне. Поэтому листва обязана пережить чтение темы как есть.
  const themed = render.boardPaletteFrom((name) => ({
    '--map-floor': '#c9b48a',
    '--map-floor-alt': '#d2bd93',
    '--map-wall': '#2f2a24',
    '--map-grid-line': 'rgba(0,0,0,.2)',
  }[name] ?? ''))
  assert.equal(themed.floor, '#c9b48a', 'тема задаёт пол')
  assert.equal(themed.foliage, render.DEFAULT_BOARD_PALETTE.foliage, 'тон кроны потерян')
  assert.equal(themed.foliageLight, render.DEFAULT_BOARD_PALETTE.foliageLight, 'тон просвета потерян')

  // И без единой переменной темы палитра всё равно полная.
  const bare = render.boardPaletteFrom(() => '')
  for (const key of Object.keys(render.DEFAULT_BOARD_PALETTE)) {
    assert.ok(bare[key], `в палитре без темы нет поля ${key}`)
  }
})

test('доска без поля map собирается из старых клеток', () => {
  const cells = []
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 3; x += 1) {
      cells.push({ x, y, type: x === 1 && y === 1 ? 'wall' : 'floor', revealed: true, material: 'stone', variant: 0 })
    }
  }
  cells.push({ x: 3, y: 1, type: 'door', revealed: true })
  const map = client.sceneTacticalMap({ cells })
  assert.ok(map)
  assert.equal(client.cellAt(map, 1, 1).passable, false)
  assert.equal(client.cellAt(map, 0, 0).passable, true)
  assert.equal(client.edgeBetween(map, 1, 1, 1, 0).kind, 'wall', 'клетка-стена даёт рёбра к проходимым соседям')
  assert.equal(map.doors.length, 1)
  assert.ok(map.terrainHash)
  assert.equal(client.sceneTacticalMap({ cells: [] }), null)
})

test('печатные оверлеи не рисуют координаты, но сохраняют компас, масштаб и раскрытые подписи комнат', () => {
  const map = createTacticalMap({ width: 28, height: 4 })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', lightLevel: 'dim', label: 'Общий зал' })
  addZone(map, { id: 'secret', kind: 'interior', material: 'stone', lightLevel: 'dark', label: 'Тайник' })
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 28; x += 1) setCell(map, x, y, { passable: true, revealed: true, zone: 'hall' })
  }
  setCell(map, 27, 3, { zone: 'secret', revealed: false })
  map.overlays = {
    compass: true,
    scaleBar: true,
    roomLabels: [
      { zoneId: 'hall', label: 'Общий зал' },
      { zoneId: 'secret', label: 'Тайник' },
    ],
  }
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  assert.deepEqual(
    render.revealedRoomLabelPlacements(scene.map).map((entry) => entry.label),
    ['Общий зал'],
    'подпись скрытой зоны не должна выходить сквозь туман',
  )

  const context = recordingContext()
  render.drawMapDecorations(context, scene)
  const labels = context.ops.filter((item) => item.op === 'fillText').map((item) => item.text)
  for (const expected of ['Общий зал', 'С', '20 футов']) {
    assert.ok(labels.includes(expected), `на печатной карте нет «${expected}»`)
  }
  for (const hidden of ['A', 'Z', 'AA', '1']) {
    assert.equal(labels.includes(hidden), false, `шахматная координата «${hidden}» не должна рисоваться`)
  }
  assert.equal(labels.includes('Тайник'), false, 'туман не скрывает подпись тайной комнаты')
})

test('подпись двора-кольца стоит во дворе, а не на доме посередине', () => {
  // Двор окружает дом со всех сторон: центр его рамки приходится на дом, и
  // прежде «Участок» печатался поверх кладовой.
  const map = createTacticalMap({ width: 20, height: 20 })
  addZone(map, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', label: 'Участок' })
  addZone(map, { id: 'store', kind: 'interior', material: 'wood', lightLevel: 'dim', label: 'Кладовая' })
  for (let y = 0; y < 20; y += 1) for (let x = 0; x < 20; x += 1) {
    const inside = x >= 6 && x <= 13 && y >= 6 && y <= 13
    setCell(map, x, y, { passable: true, revealed: true, zone: inside ? 'store' : 'yard' })
  }
  map.overlays = { compass: false, scaleBar: false, roomLabels: [{ zoneId: 'yard', label: 'Участок' }, { zoneId: 'store', label: 'Кладовая' }] }
  const placements = render.revealedRoomLabelPlacements(decoded(map))
  const yard = placements.find((entry) => entry.zoneId === 'yard')
  const store = placements.find((entry) => entry.zoneId === 'store')
  assert.equal(serverCellAt(map, Math.floor(yard.x), Math.floor(yard.y))?.zone, 'yard', 'подпись двора легла на дом')
  assert.deepEqual([store.x, store.y], [10, 10], 'прямоугольная комната подписывается по центру, как раньше')
})

test('настенный факел у шва тайлов рисуется и в соседнем тайле', () => {
  // Факел на клетке 15 сдвинут к восточной стене на 0.4 клетки и заходит
  // рисунком в тайл справа. Охват прежде считался от центра клетки.
  const map = createTacticalMap({ width: 32, height: 32, fill: { passable: true, revealed: true, material: 'wood' } })
  addProp(map, {
    id: 'torch', assetId: 'torch_wall', x: 15.5, y: 8.5, rotation: 270, scale: 1,
    footprint: [], zOrder: 1, mount: { kind: 'wall', side: 'e' },
  })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  assert.ok(render.propsInTile(scene.map, { tileX: 1, tileY: 0 }, scene.cellSize).some((prop) => prop.id === 'torch'),
    'половина факела у шва обрезалась')
})

test('предмет на шве тайлов не остаётся половиной после смены раскрытия', () => {
  const map = createTacticalMap({ width: 32, height: 32, fill: { passable: true, revealed: true, material: 'wood' } })
  // Стойка 4×1 стоит якорем в тайле 0,0 и заходит рисунком в тайл 1,0.
  addProp(map, {
    id: 'counter', assetId: 'bar_counter', x: 15.5, y: 8.5, rotation: 0, scale: 1,
    footprint: [{ x: 14, y: 8 }, { x: 15, y: 8 }, { x: 16, y: 8 }, { x: 17, y: 8 }], zOrder: 0,
  })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const left = { tileX: 0, tileY: 0 }
  const right = { tileX: 1, tileY: 0 }

  assert.ok(render.propsInTile(scene.map, left, scene.cellSize).some((prop) => prop.id === 'counter'))
  assert.ok(render.propsInTile(scene.map, right, scene.cellSize).some((prop) => prop.id === 'counter'),
    'рисунок стойки обязан заходить в соседний тайл')

  const before = { left: render.tileKey(scene, left), right: render.tileKey(scene, right) }
  // Якорная клетка предмета лежит в левом тайле: именно она решает видимость.
  setCell(map, 15, 8, { revealed: false })
  const after = { map: decoded(map), palette: scene.palette, cellSize: scene.cellSize }

  assert.notEqual(render.tileKey(after, left), before.left, 'левый тайл обязан перерисоваться')
  assert.notEqual(render.tileKey(after, right), before.right,
    'правый тайл рисует ту же стойку и обязан перерисоваться вместе с ней')
})

test('свет запекается в тайл: тьма по сетке, тень у стены и тёплый ореол у огня', () => {
  const map = createTacticalMap({ width: 16, height: 16, locationId: 'loc', seed: 'light', theme: 'crypt' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'stone', lightLevel: 'dim', label: 'Палата' })
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone', zone: 'hall' })
  }
  setCell(map, 15, 15, { revealed: false })
  setEdge(map, 4, 4, 5, 4, { kind: 'wall', blocksMove: true, blocksSight: true, cover: 'three_quarters' })
  addProp(map, { id: 'torch', assetId: 'torch_wall', x: 2.5, y: 2.5, footprint: [{ x: 2, y: 2 }] })

  const palette = { ...render.DEFAULT_BOARD_PALETTE, lightShadow: '#111827', lightWarm: '#ffa500' }
  const scene = { map: decoded(map), palette, cellSize: 32 }
  const context = recordingContext()
  render.drawLightShading(context, scene, { tileX: 0, tileY: 0 })

  const shadows = context.ops.filter((item) => item.op === 'fillRect' && item.value === '#111827')
  const halo = context.ops.filter((item) => item.op === 'fill' && item.value === '#ffa500')
  // Тьма каждой раскрытой клетки покрывает её ровно один раз — целиком или
  // полосами сглаживания; нераскрытая клетка не залита. Последние две
  // заливки — полосы тени у единственной стены.
  const cellShadows = shadows.slice(0, -2)
  const covered = new Map()
  for (const rect of cellShadows) {
    const key = `${Math.floor(rect.x / 32)},${Math.floor(rect.y / 32)}`
    assert.equal(`${Math.floor((rect.x + rect.width - 1) / 32)},${Math.floor((rect.y + rect.height - 1) / 32)}`, key, 'заливка не выходит за свою клетку')
    covered.set(key, (covered.get(key) ?? 0) + rect.width * rect.height)
  }
  assert.equal(covered.size, 255, 'залиты все раскрытые клетки тайла')
  assert.equal(covered.has('15,15'), false, 'нераскрытая клетка не залита')
  assert.ok([...covered.values()].every((area) => area === 32 * 32), 'клетка залита ровно один раз, без щелей и наложений')
  assert.ok(shadows.slice(-2).every((rect) => Math.min(rect.width, rect.height) < 32), 'две полосы тени у стены')
  assert.equal(halo.length, 3, 'ореол факела рисуется тремя кольцами')
  assert.equal(context.globalAlpha, 1, 'прозрачность обязана вернуться к единице')

  // Освещённость обязана доходить до рисования: у факела темнее не становится.
  const grid = lighting.computeLightGrid(scene.map)
  const atTorch = render.lightShadowAlpha(grid[2 * 16 + 2])
  const far = render.lightShadowAlpha(grid[14 * 16 + 14])
  assert.ok(atTorch < far, `у факела альфа тьмы ${atTorch} обязана быть меньше дальней ${far}`)
})

test('тьма спадает плавно внутри комнаты и не перетекает через стену', () => {
  const map = createTacticalMap({ width: 9, height: 3, locationId: 'smooth-light', seed: 'smooth', theme: 'crypt' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'stone', label: 'Зал' })
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 9; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone', zone: 'hall' })
    setEdge(map, 5, y, 6, y, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  addProp(map, { id: 'torch', assetId: 'torch_wall', x: 0.5, y: 1.5, footprint: [{ x: 0, y: 1 }] })
  const palette = { ...render.DEFAULT_BOARD_PALETTE, lightShadow: '#111827' }
  const scene = { map: decoded(map), palette, cellSize: 36 }
  const context = recordingContext()
  render.drawLightShading(context, scene, { tileX: 0, tileY: 0 })
  // Средний ряд: тьма по горизонтали, от факела к стене и за неё. Полосы
  // тени у стены (узкие во всю высоту клетки) в выборку не входят.
  const row = context.ops
    .filter((item) => item.op === 'fillRect' && item.value === '#111827' && item.y >= 36 && item.y + item.height <= 72)
    .filter((item) => !(item.height === 36 && item.width < 36))
    .sort((left, right) => left.x - right.x)
  const alphaAt = (px) => row.filter((item) => item.x <= px && px < item.x + item.width).at(-1)?.alpha ?? 0
  // Внутри комнаты соседние полосы отличаются едва заметно — ступеньки на
  // границе клеток больше нет.
  const grid = lighting.computeLightGrid(scene.map)
  const cellJump = Math.abs(render.lightShadowAlpha(grid[9 + 2]) - render.lightShadowAlpha(grid[9 + 3]))
  const seam = Math.abs(alphaAt(3 * 36 - 1) - alphaAt(3 * 36))
  assert.ok(cellJump > 0.02, `на сетке между клетками есть перепад ${cellJump}`)
  assert.ok(seam < cellJump / 3, `на шве клеток перепад ${seam} вместо ${cellJump}`)
  // Через стену связи нет: тёмная сторона не подтягивается к светлой и
  // перепад на стене остаётся почти целиком.
  const cellAlpha = (x, y) => render.lightShadowAlpha(grid[y * 9 + x])
  const darkSide = Math.min(...[0, 1, 2].flatMap((y) => [cellAlpha(6, y), cellAlpha(7, y)]))
  const wallJump = cellAlpha(6, 1) - cellAlpha(5, 1)
  assert.ok(alphaAt(6 * 36) >= darkSide - 1e-9, 'тьма за стеной не светлеет от соседней комнаты')
  assert.ok(alphaAt(6 * 36) - alphaAt(6 * 36 - 1) > wallJump * 0.6, 'граница света на стене остаётся резкой')
})

test('свет не выдаёт факелы или проход через нераскрытую клетку; раскрытие обновляет соседний тайл', () => {
  const map = createTacticalMap({ width: 24, height: 1, theme: 'crypt', fill: { passable: true, revealed: true } })
  setCell(map, 21, 0, { revealed: false })
  addProp(map, { id: 'hidden-fire', assetId: 'campfire', x: 21.5, y: 0.5, footprint: [{ x: 21, y: 0 }] })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const tile = { tileX: 0, tileY: 0 }
  const before = render.tileKey(scene, tile)
  assert.equal(lighting.lightSourcesOf(scene.map).length, 0)
  assert.equal(render.visiblePropsOnBoard(scene.map).length, 0)

  setCell(map, 21, 0, { revealed: true })
  const uncovered = decoded(map)
  assert.notEqual(render.tileKey({ ...scene, map: uncovered }, tile), before, 'источник в радиусе света за границей тайла')
  assert.equal(lighting.lightSourcesOf(uncovered).length, 1)
  assert.ok(lighting.computeLightGrid(uncovered)[15] > lighting.computeLightGrid(scene.map)[15])

  setCell(map, 18, 0, { revealed: false })
  assert.equal(lighting.computeLightGrid(decoded(map))[15], lighting.computeLightGrid(scene.map)[15], 'свет не проходит через туман')
})

test('луч из окна падает в помещение и обрывается у стены или тумана', () => {
  const map = createTacticalMap({ width: 7, height: 1, theme: 'crypt', fill: { passable: true, revealed: true } })
  addZone(map, { id: 'hall', kind: 'interior', lightLevel: 'dim' })
  addZone(map, { id: 'yard', kind: 'exterior', lightLevel: 'bright' })
  for (let x = 0; x < 7; x += 1) setCell(map, x, 0, { zone: x < 2 ? 'yard' : 'hall' })
  const ambient = lighting.computeLightGrid(decoded(map))
  setEdge(map, 1, 0, 2, 0, { kind: 'window' })
  setEdge(map, 4, 0, 5, 0, { kind: 'wall' })
  const visible = decoded(map)
  const lit = lighting.computeLightGrid(visible)
  assert.deepEqual(lighting.lightSourcesOf(visible).map(({ inward }) => inward), [[1, 0]])
  assert.equal(lit[1], ambient[1], 'окно не подсвечивает двор')
  assert.ok(lit[4] > ambient[4], 'луч доходит до стены')
  assert.equal(lit[5], ambient[5], 'луч не проходит через стену')

  setCell(map, 3, 0, { revealed: false })
  assert.equal(lighting.computeLightGrid(decoded(map))[4], ambient[4], 'луч не проходит через туман')
})

test('ореол источника не пересекает стену и проходит через открытую дверь', () => {
  const sceneFor = (doorState) => {
    const map = createTacticalMap({ width: 7, height: 3, locationId: 'light-occlusion', seed: doorState, theme: 'crypt' })
    for (let y = 0; y < 3; y += 1) {
      for (let x = 0; x < 7; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone' })
      setEdge(map, 2, y, 3, y, { kind: 'wall', blocksMove: true, blocksSight: true })
    }
    setDoor(map, { id: 'door', x: 2, y: 1, dir: 'e', state: doorState })
    addProp(map, { id: 'torch', assetId: 'torch_wall', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
    return { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 20 }
  }
  const pathCells = (context, size) => {
    const clipIndex = context.ops.findIndex((item) => item.op === 'clip')
    assert.notEqual(clipIndex, -1, 'ореол обязан рисоваться в маске видимости')
    return context.ops.slice(0, clipIndex)
      .filter((item) => item.op === 'rect')
      .map((item) => [item.x / size, item.y / size])
  }

  const closed = recordingContext()
  const closedScene = sceneFor('closed')
  render.drawLightShading(closed, closedScene, { tileX: 0, tileY: 0 })
  assert.equal(pathCells(closed, closedScene.cellSize).some(([x]) => x >= 4), false,
    'закрытая дверь не должна давать ореолу в дальней комнате')

  const open = recordingContext()
  const openScene = sceneFor('open')
  render.drawLightShading(open, openScene, { tileX: 0, tileY: 0 })
  assert.ok(pathCells(open, openScene.cellSize).some(([x]) => x >= 4),
    'через открытую дверь ореол должен доходить до дальней комнаты')

  const edgeMap = createTacticalMap({ width: 7, height: 3, locationId: 'light-boundary', seed: 'boundary', theme: 'crypt' })
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 7; x += 1) setCell(edgeMap, x, y, { passable: true, revealed: true, material: 'stone' })
  }
  setCell(edgeMap, 3, 2, { passable: false, revealed: true })
  addProp(edgeMap, { id: 'edge-torch', assetId: 'torch_wall', x: 3.5, y: 1.5, footprint: [{ x: 3, y: 1 }] })
  const edgeScene = { map: decoded(edgeMap), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 20 }
  const edge = recordingContext()
  render.drawLightShading(edge, edgeScene, { tileX: 0, tileY: 0 })
  assert.equal(pathCells(edge, edgeScene.cellSize).some(([x, y]) => x === 3 && y === 2), false,
    'непроходимая клетка стены не должна получать декоративный ореол')

  const live = recordingContext()
  ambient.drawAmbientEffects(live, closedScene, { timeMs: 1_000 })
  assert.ok(live.ops.some((item) => item.op === 'clip'), 'живое мерцание обязано использовать ту же окклюзию')
})

test('тайл со светом рисуется целиком и в отсутствие арта', () => {
  const map = createTacticalMap({ width: 16, height: 16, fill: { passable: true, revealed: true, material: 'wood' } })
  addProp(map, { id: 'fire', assetId: 'campfire', x: 8.5, y: 8.5, footprint: [{ x: 8, y: 8 }] })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 24 }
  const context = recordingContext()
  assert.doesNotThrow(() => render.drawTerrainTile(context, scene, { tileX: 0, tileY: 0 }))
  assert.ok(context.ops.some((item) => item.op === 'fill' && item.value === render.DEFAULT_BOARD_PALETTE.lightWarm),
    'тёплый ореол костра обязан попасть в тайл')
})

test('ключ тайла меняется от источника света и этажа, но не от панорамы', () => {
  const map = createTacticalMap({ width: 32, height: 32, fill: { passable: true, revealed: true }, theme: 'crypt' })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 16 }
  const tile = { tileX: 0, tileY: 0 }
  const before = render.tileKey(scene, tile)

  // Панорама и зум окна: тайл тот же, ключ обязан совпасть до символа.
  const near = render.visibleTiles(scene.map, { x: 0, y: 0, width: 16, height: 16 })
  const shifted = render.visibleTiles(scene.map, { x: 8, y: 4, width: 16, height: 16 })
  assert.ok(near.some((item) => item.tileX === 0 && item.tileY === 0))
  assert.ok(shifted.some((item) => item.tileX === 0 && item.tileY === 0))
  assert.equal(render.tileKey(scene, tile), before, 'панорама ключ тайла не трогает')

  addProp(map, { id: 'torch', assetId: 'torch_wall', x: 3.5, y: 3.5, footprint: [{ x: 3, y: 3 }] })
  const lit = { ...scene, map: decoded(map) }
  assert.notEqual(render.tileKey(lit, tile), before, 'новый факел обязан обесценить тайл')

  // Этаж в отпечаток местности не входит, а амбиент подвала другой.
  const cellar = createTacticalMap({ width: 32, height: 32, fill: { passable: true, revealed: true }, theme: 'crypt', levelIndex: -1 })
  const cellarScene = { ...scene, map: decoded(cellar) }
  assert.equal(cellarScene.map.terrainHash, scene.map.terrainHash, 'этажи различаются только номером')
  assert.notEqual(render.tileKey(cellarScene, tile), before, 'у подвала обязан быть свой ключ тайла')

  // Свет запечён в тайл, поэтому настройка зрителя обязана обесценить кэш:
  // без этого тумблер не менял бы уже нарисованные тайлы вовсе.
  assert.notEqual(render.tileKey({ ...scene, lighting: false }, tile), before, 'выключенный свет — свой ключ тайла')
  assert.equal(render.tileKey({ ...scene, lighting: true }, tile), before, 'включённый свет — умолчание, ключ прежний')
})

test('выключенный свет доски убирает тьму, тени и ореолы, но не туман войны', () => {
  const map = createTacticalMap({ width: 16, height: 16, locationId: 'loc', seed: 'light-off', theme: 'crypt' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'stone', lightLevel: 'dim', label: 'Палата' })
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone', zone: 'hall' })
  }
  // Нераскрытая клетка — та самая, которую туман войны обязан закрасить и при
  // выключенном свете: это правило видимости, а не украшение.
  setCell(map, 15, 15, { revealed: false })
  setEdge(map, 4, 4, 5, 4, { kind: 'wall', blocksMove: true, blocksSight: true, cover: 'three_quarters' })
  addProp(map, { id: 'torch', assetId: 'torch_wall', x: 2.5, y: 2.5, footprint: [{ x: 2, y: 2 }] })

  const palette = { ...render.DEFAULT_BOARD_PALETTE, lightShadow: '#111827', lightWarm: '#ffa500', fog: '#010203' }
  const base = { map: decoded(map), palette, cellSize: 32 }
  const tile = { tileX: 0, tileY: 0 }

  const lit = recordingContext()
  render.drawTerrainTile(lit, base, tile)
  const dark = recordingContext()
  render.drawTerrainTile(dark, { ...base, lighting: false }, tile)

  const shadows = (context) => context.ops.filter((item) => item.op === 'fillRect' && item.value === '#111827').length
  const halos = (context) => context.ops.filter((item) => item.op === 'fill' && item.value === '#ffa500').length
  const fog = (context) => context.ops.filter((item) => item.op === 'fillRect' && item.value === '#010203').length

  assert.ok(shadows(lit) > 0 && halos(lit) > 0, 'со светом слой обязан рисоваться')
  assert.equal(shadows(dark), 0, 'ни одной заливки тьмы и тени')
  assert.equal(halos(dark), 0, 'ни одного кольца ореола')
  assert.equal(fog(dark), fog(lit), 'туман войны от настройки не зависит')
  assert.equal(fog(dark), 1, 'нераскрытая клетка тайла закрашена ровно один раз')
})

/** Ровное поле одного материала: вход для проверок декалей и вариантов. */
function plainMap({ width = 64, height = 64, material = 'stone', theme = 'dungeon' } = {}) {
  return createTacticalMap({
    width, height, locationId: 'loc-decal', seed: 'decal-seed', theme,
    fill: { passable: true, revealed: true, material },
  })
}

test('процедурные декали детерминированы: два вызова дают тот же рисунок', () => {
  const scene = {
    map: decoded(plainMap({ width: 16, height: 16 })),
    palette: render.DEFAULT_BOARD_PALETTE,
    cellSize: 32,
  }
  const first = recordingContext()
  const second = recordingContext()
  render.drawDecals(first, scene, { tileX: 0, tileY: 0 })
  render.drawDecals(second, scene, { tileX: 0, tileY: 0 })
  assert.deepEqual(second.ops, first.ops, 'декаль обязана быть функцией от клетки, а не от вызова')
  assert.ok(first.ops.some((item) => item.op === 'stroke'), 'на каменном полу 16×16 обязана быть хотя бы одна трещина')

  // Тот же тайл на карте с другим сидом рисуется иначе: иначе «шум» не шум.
  const other = recordingContext()
  const otherMap = createTacticalMap({
    width: 16, height: 16, locationId: 'loc-decal', seed: 'другой-сид', theme: 'dungeon',
    fill: { passable: true, revealed: true, material: 'stone' },
  })
  render.drawDecals(other, { ...scene, map: decoded(otherMap) }, { tileX: 0, tileY: 0 })
  assert.notDeepEqual(other.ops, first.ops, 'сид карты обязан менять раскладку декалей')
})

test('плотность декалей держится в диапазоне «одна на 15–25 клеток»', () => {
  const map = decoded(plainMap())
  const scene = { map, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 24 }
  let decals = 0
  for (let tileY = 0; tileY < 4; tileY += 1) {
    for (let tileX = 0; tileX < 4; tileX += 1) {
      const context = recordingContext()
      render.drawDecals(context, scene, { tileX, tileY })
      // Поверхности на карте нет, поэтому штриховка ряби не рисуется вовсе и
      // каждый штрих — это декаль.
      decals += context.ops.filter((item) => item.op === 'stroke').length
    }
  }
  const cells = map.width * map.height
  console.log(`  декалей: ${decals} на ${cells} клеток — одна на ${(cells / decals).toFixed(1)}`)
  assert.ok(decals * 25 >= cells, `декалей ${decals} на ${cells} клеток — реже одной на 25`)
  assert.ok(decals * 15 <= cells, `декалей ${decals} на ${cells} клеток — чаще одной на 15`)

  // Нераскрытая клетка декали не получает: туман полупрозрачный, и рисунок под
  // ним выдал бы покрытие неразведанного пола.
  const hidden = plainMap({ width: 16, height: 16 })
  for (let y = 0; y < 16; y += 1) for (let x = 0; x < 16; x += 1) setCell(hidden, x, y, { revealed: false })
  const dark = recordingContext()
  render.drawDecals(dark, { ...scene, map: decoded(hidden) }, { tileX: 0, tileY: 0 })
  assert.equal(dark.ops.some((item) => item.op === 'stroke'), false)
})

test('вид декали следует материалу и теме', () => {
  const stone = decoded(plainMap({ width: 4, height: 4, material: 'stone' }))
  const cave = decoded(plainMap({ width: 4, height: 4, material: 'stone', theme: 'cave' }))
  const kinds = (map) => {
    const seen = new Set()
    for (let y = 0; y < map.height; y += 1) {
      for (let x = 0; x < map.width; x += 1) {
        const cell = client.cellAt(map, x, y)
        const kind = render.floorDecalKindFor(map, cell, render.decalNoiseAt(map.seed, x, y))
        if (kind) seen.add(kind)
      }
    }
    return seen
  }
  assert.deepEqual([...kinds(stone)], ['crack'], 'на камне подземелья бывают только трещины')
  assert.ok(kinds(cave).has('moss'), 'в пещере пол обязан зарастать мхом')

  const wooden = decoded(plainMap({ width: 8, height: 8, material: 'wood' }))
  const wood = kinds(wooden)
  assert.ok(wood.has('straw') || wood.has('stain'), 'на досках бывают солома и пятна')
  assert.equal(wood.has('crack'), false, 'доски не трескаются каменной трещиной')

  // Трава, песок и металл декалей не получают: там декаль читается мусором.
  for (const material of ['grass', 'sand', 'metal', 'ice']) {
    assert.equal(kinds(decoded(plainMap({ width: 4, height: 4, material }))).size, 0, material)
  }

  // Под водой декалей нет — там рисуется своя рябь.
  const flooded = plainMap({ width: 4, height: 4 })
  setCell(flooded, 1, 1, { surface: 'water' })
  const map = decoded(flooded)
  assert.equal(render.floorDecalKindFor(map, client.cellAt(map, 1, 1), 0), null)
})

test('вариант тайла меняет тон пола и поверх растровой фактуры', () => {
  const map = createTacticalMap({ width: 8, height: 1 })
  for (let x = 0; x < 8; x += 1) {
    setCell(map, x, 0, { passable: true, revealed: true, material: 'wood', variant: x % 6 })
  }
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40, terrain: stubTerrain() }
  const context = recordingContext()
  render.drawFloorTiles(context, scene, { tileX: 0, tileY: 0 })

  // Накладка варианта — единственный полупрозрачный слой этого прохода: у
  // заливки пола прозрачность единичная.
  const tints = context.ops.filter((item) => item.op === 'fillRect' && item.alpha < 1)
  assert.ok(tints.length >= 4, `накладок варианта ${tints.length}: фактура закрыла весь разброс тонов`)
  const tones = new Set(tints.map((item) => `${item.value}:${item.alpha.toFixed(3)}`))
  assert.ok(tones.size > 1, 'все клетки получили один и тот же тон — вариант не дошёл до рисования')

  // Без фактур разброс живёт в самой заливке, как и раньше.
  const flat = new Set(Array.from({ length: 6 }, (_, variant) => render.boardFillColor(
    { kind: 'floor', cell: { ...client.cellAt(scene.map, 0, 0), variant } },
    render.DEFAULT_BOARD_PALETTE,
    false,
  )))
  assert.ok(flat.size > 1, 'на плоской заливке вариант обязан различать клетки')
})

test('стык материалов размывается шахматным дизерингом, а однородный пол — нет', () => {
  const map = createTacticalMap({ width: 8, height: 4 })
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      setCell(map, x, y, { passable: true, revealed: true, material: x < 4 ? 'wood' : 'stone' })
    }
  }
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const context = recordingContext()
  render.drawFloorTiles(context, scene, { tileX: 0, tileY: 0 })

  const dither = context.ops.filter((item) => item.op === 'fillRect' && item.alpha > 0 && item.alpha < 1 && item.width !== item.height)
  assert.ok(dither.length > 0, 'на стыке дерева и камня обязана появиться полоса смешения')
  // Полоса лежит вплотную к шву: клетки 3 и 4 по горизонтали.
  const seam = 4 * scene.cellSize
  assert.ok(dither.every((item) => Math.abs(item.x + item.width - seam) < 1 || Math.abs(item.x - seam) < 1),
    'полоса смешения обязана лежать у самого стыка')
  // Шахматность: полосу получает только клетка чётной суммы координат, поэтому
  // вдоль шва стороны чередуются и ни один ряд не мажется с обеих сторон сразу.
  const rows = new Map()
  for (const item of dither) {
    const row = Math.round(item.y / scene.cellSize)
    const side = Math.abs(item.x - seam) < 1 ? 'right' : 'left'
    assert.equal(rows.has(row), false, `ряд ${row} получил смешение с обеих сторон — шахматность потеряна`)
    rows.set(row, side)
  }
  assert.deepEqual([...rows.entries()].sort(), [[0, 'right'], [1, 'left'], [2, 'right'], [3, 'left']])

  const plain = recordingContext()
  render.drawFloorTiles(plain, {
    map: decoded(plainMap({ width: 8, height: 4, material: 'wood' })),
    palette: render.DEFAULT_BOARD_PALETTE,
    cellSize: 32,
  }, { tileX: 0, tileY: 0 })
  assert.equal(plain.ops.some((item) => item.op === 'fillRect' && item.width !== item.height), false,
    'вдали от стыка материалов полос смешения быть не должно')
})

test('стена не даёт полу перетечь через себя дизерингом', () => {
  const map = createTacticalMap({ width: 4, height: 2 })
  for (let y = 0; y < 2; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      setCell(map, x, y, { passable: true, revealed: true, material: x < 2 ? 'wood' : 'stone' })
    }
  }
  setEdge(map, 1, 0, 2, 0, { kind: 'wall', blocksMove: true, blocksSight: true })
  setEdge(map, 1, 1, 2, 1, { kind: 'wall', blocksMove: true, blocksSight: true })
  const context = recordingContext()
  render.drawFloorTiles(context, {
    map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32,
  }, { tileX: 0, tileY: 0 })
  assert.equal(context.ops.some((item) => item.op === 'fillRect' && item.width !== item.height), false,
    'за стеной другое помещение, а не продолжение пола')
})

test('запас отпечатка не делает соседние тайлы зависимыми без нужды', () => {
  const map = createTacticalMap({ width: 64, height: 64, fill: { passable: true, revealed: true } })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 16 }
  const far = { tileX: 3, tileY: 3 }
  const before = render.tileKey(scene, far)
  // Клетка далеко за пределами запаса: 48 - 4 = 44, меняем 20,20.
  setCell(map, 20, 20, { revealed: false })
  const after = { ...scene, map: decoded(map) }
  assert.equal(render.tileKey(after, far), before, 'далёкий тайл не должен зависеть от чужого раскрытия')
})

test('подписи зон появляются на дальнем плане и только у раскрытых зон', () => {
  const map = createTacticalMap({ width: 12, height: 6 })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', lightLevel: 'dim', label: 'Общий зал' })
  addZone(map, { id: 'cellar', kind: 'interior', material: 'stone', lightLevel: 'dark', label: 'Погреб' })
  for (let y = 0; y < 6; y += 1) {
    for (let x = 0; x < 12; x += 1) {
      setCell(map, x, y, { passable: true, revealed: true, zone: x < 6 ? 'hall' : 'cellar' })
    }
  }
  // Погреб разведан с порога: раскрыто меньше половины его клеток.
  for (let y = 0; y < 6; y += 1) {
    for (let x = 7; x < 12; x += 1) setCell(map, x, y, { revealed: false })
  }
  const clientMap = decoded(map)
  assert.deepEqual(
    render.revealedZoneLabelPlacements(clientMap).map((entry) => entry.label),
    ['Общий зал'],
    'подпись зоны не должна выходить сквозь туман раньше половины разведки',
  )
  const placement = render.revealedZoneLabelPlacements(clientMap)[0]
  assert.ok(Math.abs(placement.x - 3) < 1e-9 && Math.abs(placement.y - 3) < 1e-9,
    `центр масс раскрытой зоны поехал: ${placement.x},${placement.y}`)

  const far = recordingContext()
  render.drawMapDecorations(far, { map: clientMap, palette: render.DEFAULT_BOARD_PALETTE, cellSize: render.ZONE_LABEL_MAX_CELL_PIXELS - 1 })
  assert.ok(far.ops.some((item) => item.op === 'fillText' && item.text === 'Общий зал'), 'на дальнем плане подпись обязана быть')

  const near = recordingContext()
  render.drawMapDecorations(near, { map: clientMap, palette: render.DEFAULT_BOARD_PALETTE, cellSize: render.ZONE_LABEL_MAX_CELL_PIXELS })
  assert.equal(near.ops.some((item) => item.op === 'fillText'), false,
    'при крупном зуме подпись обязана уйти: помещение читается своей обстановкой')
})

test('печатная подпись комнаты отменяет подпись той же зоны', () => {
  const map = createTacticalMap({ width: 6, height: 4 })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', lightLevel: 'dim', label: 'Общий зал' })
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 6; x += 1) setCell(map, x, y, { passable: true, revealed: true, zone: 'hall' })
  }
  map.overlays = { compass: false, scaleBar: false, roomLabels: [{ zoneId: 'hall', label: 'Общий зал' }] }
  const clientMap = decoded(map)
  assert.deepEqual(render.revealedZoneLabelPlacements(clientMap), [],
    'два названия одного помещения друг на друге — это не читаемость')

  const context = recordingContext()
  render.drawMapDecorations(context, { map: clientMap, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 12 })
  assert.equal(context.ops.filter((item) => item.op === 'fillText' && item.text === 'Общий зал').length, 1)
})

// --- живой слой доски: огонь, вода, дверь (этап L7) -----------------------

/** Сцена с огнём и водой: два источника в раскрытой части и лужа рядом. */
function ambientScene({ revealed = true } = {}) {
  const map = createTacticalMap({
    width: 24, height: 12, locationId: 'loc-fire', seed: 'ambient', theme: 'crypt',
    fill: { passable: true, revealed, material: 'stone' },
  })
  setCell(map, 5, 5, { surface: 'water' })
  setCell(map, 6, 5, { surface: 'water' })
  addProp(map, { id: 'torch-a', assetId: 'torch_wall', x: 2.5, y: 2.5, footprint: [{ x: 2, y: 2 }] })
  addProp(map, { id: 'torch-b', assetId: 'campfire', x: 8.5, y: 3.5, footprint: [{ x: 8, y: 3 }] })
  addProp(map, { id: 'crate', assetId: 'crate', x: 1.5, y: 8.5, footprint: [{ x: 1, y: 8 }] })
  return { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
}

test('фазы мерцания детерминированы идентификатором предмета и различаются между огнями', () => {
  assert.equal(ambient.ambientPhase('torch-a'), ambient.ambientPhase('torch-a'), 'фаза обязана быть функцией id')
  assert.notEqual(ambient.ambientPhase('torch-a'), ambient.ambientPhase('torch-b'),
    'два факела в одной комнате обязаны мерцать вразнобой')
  for (const id of ['torch-a', 'campfire-17', '']) {
    const phase = ambient.ambientPhase(id)
    assert.ok(phase >= 0 && phase < 1, `фаза ${phase} вне [0, 1)`)
  }

  // Колебание — чистая функция времени и фазы, размах в пределах единицы:
  // свеча, а не стробоскоп.
  let extreme = 0
  for (let timeMs = 0; timeMs < 8_000; timeMs += 37) {
    const value = ambient.fireFlicker(timeMs, 0.25)
    assert.equal(value, ambient.fireFlicker(timeMs, 0.25))
    extreme = Math.max(extreme, Math.abs(value))
  }
  assert.ok(extreme <= 1.0001, `размах ${extreme} вышел за единицу`)
  assert.ok(extreme > 0.5, 'колебание обязано быть заметным глазу')
  assert.ok(ambient.FIRE_FLICKER_AMPLITUDE <= 0.1, 'размах радиуса ореола обязан остаться малым')
  assert.ok(ambient.FIRE_FLICKER_PERIOD_MS >= 1_500, 'частота мерцания обязана остаться низкой')
})

test('живой слой рисует только видимый огонь и видимую воду', () => {
  const scene = ambientScene()
  const context = recordingContext()
  ambient.drawAmbientEffects(context, scene, { timeMs: 1_000 })
  assert.ok(context.ops.some((item) => item.op === 'fill' && item.value === scene.palette.lightWarm),
    'ореол огня не нарисован')
  assert.ok(context.ops.some((item) => item.op === 'stroke'), 'блик воды не нарисован')
  assert.equal(context.globalAlpha, 1, 'прозрачность обязана вернуться к единице')

  // Окно просмотра режет обе стороны: огонь и вода за краем экрана не стоят
  // ни одной команды рисования.
  const narrow = recordingContext()
  ambient.drawAmbientEffects(narrow, scene, { timeMs: 1_000, view: { x: 18, y: 8, width: 4, height: 3 } })
  assert.deepEqual(narrow.ops, [], 'за пределами окна живой слой не рисует ничего')
  assert.equal(ambient.hasAmbientMotion(scene.map, { x: 18, y: 8, width: 4, height: 3 }), false,
    'без движения в окне цикл обязан иметь право заснуть')
  assert.equal(ambient.hasAmbientMotion(scene.map), true)

  // Нераскрытая карта не выдаёт ни очага, ни лужи: слой эффектов лежит поверх
  // тумана, и мерцание сквозь него читалось бы разведкой.
  const hidden = ambientScene({ revealed: false })
  const dark = recordingContext()
  ambient.drawAmbientEffects(dark, hidden, { timeMs: 1_000 })
  assert.deepEqual(dark.ops, [])
  assert.equal(ambient.hasAmbientMotion(hidden.map), false)
})

test('пустая сцена не даёт ни одной команды, и цикл засыпает', () => {
  const map = createTacticalMap({ width: 8, height: 8, fill: { passable: true, revealed: true } })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const context = recordingContext()
  ambient.drawAmbientEffects(context, scene, { timeMs: 500 })
  assert.deepEqual(context.ops, [], 'без огня, воды и дверей рисовать нечего')
  assert.equal(ambient.ambientFrameWanted(scene.map, { timeMs: 500 }), false)
  assert.equal(ambient.hasAmbientMotion(null), false, 'карты нет — движения нет')
})

test('prefers-reduced-motion выключает и мерцание, и блики, и створку', () => {
  const scene = ambientScene()
  const context = recordingContext()
  ambient.drawAmbientEffects(context, scene, {
    timeMs: 1_000,
    reducedMotion: true,
    doorSwings: [{ doorId: 'door-a', state: 'open', startedAt: 990 }],
  })
  assert.deepEqual(context.ops, [], 'просили не двигать картинку — не двигаем ничего')
  assert.equal(ambient.hasAmbientMotion(scene.map, undefined, true), false)
  assert.equal(ambient.ambientFrameWanted(scene.map, { timeMs: 1_000, reducedMotion: true }), false,
    'при reduced-motion цикл не должен заводиться вовсе')
})

test('створка двери поворачивается DOOR_SWING_MS и после этого цикл не нужен', () => {
  const map = createTacticalMap({ width: 8, height: 8, fill: { passable: true, revealed: true } })
  setEdge(map, 2, 2, 3, 2, { kind: 'door', doorId: 'door-a' })
  setDoor(map, { id: 'door-a', x: 2, y: 2, dir: 'e', state: 'open' })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const swing = { doorId: 'door-a', state: 'open', startedAt: 1_000 }

  const middle = recordingContext()
  ambient.drawAmbientEffects(middle, scene, { timeMs: 1_075, doorSwings: [swing] })
  const leaf = middle.ops.filter((item) => item.op === 'fillRect' && item.value === scene.palette.door)
  assert.equal(leaf.length, 1, 'створка обязана быть нарисована ровно одним полотном')
  const turns = middle.ops.filter((item) => item.op === 'rotate').map((item) => item.angle)
  assert.equal(turns.length, 1)
  assert.ok(turns[0] > 0 && turns[0] < Math.PI / 2, `угол ${turns[0]} вне четверти оборота`)
  assert.ok(ambient.ambientFrameWanted(scene.map, { timeMs: 1_075, doorSwings: [swing] }))

  // Открытие идёт от косяка, закрытие — к нему.
  const started = recordingContext()
  ambient.drawAmbientEffects(started, scene, { timeMs: 1_000, doorSwings: [swing] })
  assert.equal(started.ops.filter((item) => item.op === 'rotate')[0].angle, 0, 'открытие начинается от косяка')
  const closing = recordingContext()
  ambient.drawAmbientEffects(closing, scene, {
    timeMs: 1_000, doorSwings: [{ doorId: 'door-a', state: 'closed', startedAt: 1_000 }],
  })
  assert.ok(Math.abs(closing.ops.filter((item) => item.op === 'rotate')[0].angle - Math.PI / 2) < 1e-9,
    'закрытие начинается с раскрытого положения')

  // Поворот заметен глазу (Д3), но не тормозит ход: от трети до половины секунды.
  assert.ok(ambient.DOOR_SWING_MS >= 300 && ambient.DOOR_SWING_MS <= 500, String(ambient.DOOR_SWING_MS))
  // Через DOOR_SWING_MS анимация кончилась: дальше дверь дорисовывает тайловый кэш.
  const done = recordingContext()
  ambient.drawAmbientEffects(done, scene, { timeMs: 1_000 + ambient.DOOR_SWING_MS, doorSwings: [swing] })
  assert.deepEqual(done.ops, [])
  assert.equal(ambient.ambientFrameWanted(scene.map, { timeMs: 1_000 + ambient.DOOR_SWING_MS, doorSwings: [swing] }), false,
    'догоревшая створка не должна держать цикл живым')
})

test('крышка сундука откидывается к петле и растворяется к концу; цикл живёт, пока она движется', () => {
  const map = createTacticalMap({ width: 6, height: 6, fill: { passable: true, revealed: true } })
  addProp(map, { id: 'chest-a', assetId: 'chest', x: 2.5, y: 2.5, footprint: [{ x: 2, y: 2 }], state: 'open' })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const swing = { propId: 'chest-a', state: 'open', startedAt: 1_000 }
  const lidHeights = (timeMs) => {
    const context = recordingContext()
    ambient.drawAmbientEffects(context, scene, { timeMs, lidSwings: [swing] })
    return context.ops.filter((item) => item.op === 'fillRect' && item.value === scene.palette.prop).map((item) => item.height)
  }
  const start = lidHeights(1_000)
  const late = lidHeights(1_000 + ambient.BOARD_LID_SWING_MS * .75)
  assert.equal(start.length, 1, 'крышка — одно полотно')
  assert.ok(late[0] < start[0] * .3, `открываясь, крышка сжимается к петле: ${start[0]} → ${late[0]}`)
  assert.ok(ambient.ambientFrameWanted(scene.map, { timeMs: 1_100, lidSwings: [swing] }))
  const done = recordingContext()
  ambient.drawAmbientEffects(done, scene, { timeMs: 1_000 + ambient.BOARD_LID_SWING_MS, lidSwings: [swing] })
  assert.deepEqual(done.ops, [])
  assert.equal(ambient.ambientFrameWanted(scene.map, { timeMs: 1_000 + ambient.BOARD_LID_SWING_MS, lidSwings: [swing] }), false)
  // Под туманом крышка не рисуется.
  const hidden = createTacticalMap({ width: 6, height: 6, fill: { passable: true, revealed: false } })
  addProp(hidden, { id: 'chest-a', assetId: 'chest', x: 2.5, y: 2.5, footprint: [{ x: 2, y: 2 }], state: 'open' })
  const fogged = recordingContext()
  ambient.drawAmbientEffects(fogged, { ...scene, map: decoded(hidden) }, { timeMs: 1_100, lidSwings: [swing] })
  assert.equal(fogged.ops.filter((item) => item.op === 'fillRect').length, 0)
  // Сундук без футпринта доска рисует вокруг точки x/y — крышка там же.
  const bare = createTacticalMap({ width: 6, height: 6, fill: { passable: true, revealed: true } })
  addProp(bare, { id: 'chest-a', assetId: 'chest', x: 3, y: 2, state: 'open' })
  const bareScene = { ...scene, map: decoded(bare) }
  const bareOps = recordingContext()
  ambient.drawAmbientEffects(bareOps, bareScene, { timeMs: 1_100, lidSwings: [swing] })
  const moved = bareOps.ops.find((item) => item.op === 'translate')
  assert.ok(bareOps.ops.some((item) => item.op === 'fillRect' && item.value === scene.palette.prop), 'крышка без футпринта рисуется')
  assert.deepEqual([moved?.x, moved?.y], [3 * 32, 2 * 32])
})

test('кадр живого слоя воспроизводим: одно и то же время даёт тот же рисунок', () => {
  const scene = ambientScene()
  const first = recordingContext()
  const second = recordingContext()
  ambient.drawAmbientEffects(first, scene, { timeMs: 4_321 })
  ambient.drawAmbientEffects(second, scene, { timeMs: 4_321 })
  assert.deepEqual(second.ops, first.ops)

  const later = recordingContext()
  ambient.drawAmbientEffects(later, scene, { timeMs: 4_321 + ambient.FIRE_FLICKER_PERIOD_MS / 4 })
  assert.notDeepEqual(later.ops, first.ops, 'через четверть периода картинка обязана измениться')
})

// --- Д4: приёмы нарисованной боевой карты ----------------------------------

/**
 * Поддельный контекст с градиентами и тенью холста. Настоящий холст их имеет,
 * и доска тогда рисует мягкие тени, свечение и контуры; без них — прежний путь
 * из заливок, его стерегут тесты выше.
 */
function paintingContext() {
  const context = recordingContext()
  const gradient = (op, args) => {
    const made = { op, args, stops: [], addColorStop(at, color) { made.stops.push([at, color]) } }
    context.ops.push({ op, args, gradient: made })
    return made
  }
  context.createLinearGradient = (...args) => gradient('linearGradient', args)
  context.createRadialGradient = (...args) => gradient('radialGradient', args)
  context.shadowColor = 'rgba(0,0,0,0)'
  context.shadowBlur = 0
  context.shadowOffsetX = 0
  context.shadowOffsetY = 0
  const drawImage = context.drawImage
  context.drawImage = (...args) => {
    drawImage(...args)
    context.ops.at(-1).shadow = { color: context.shadowColor, blur: context.shadowBlur, x: context.shadowOffsetX, y: context.shadowOffsetY }
  }
  return context
}

test('трава и тропа сходятся неровной кромкой, а не по линейке клетки', () => {
  const build = ({ withWall = false, zone = null } = {}) => {
    const map = createTacticalMap({ width: 6, height: 4, locationId: 'blend', seed: 'blend' })
    if (zone) addZone(map, { id: 'room', kind: zone, material: 'grass' })
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 6; x += 1) {
        setCell(map, x, y, { passable: true, revealed: true, material: x < 3 ? 'grass' : 'earth', ...(zone ? { zone: 'room' } : {}) })
      }
      if (withWall) setEdge(map, 2, y, 3, y, { kind: 'wall', blocksMove: true, blocksSight: true })
    }
    return { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  }
  const scene = build()
  const context = recordingContext()
  render.drawFloorTiles(context, scene, { tileX: 0, tileY: 0 })
  const colorOf = (x, y) => render.boardFillColor({ kind: 'floor', cell: client.cellAt(scene.map, x, y) }, scene.palette, false)
  const grassColors = new Set([0, 1, 2, 3].map((y) => colorOf(2, y)))
  const earthColors = new Set([0, 1, 2, 3].map((y) => colorOf(3, y)))
  const overlays = context.ops.filter((item) => item.op === 'fill')
  assert.ok(overlays.length > 0, 'на стыке травы и тропы есть кромка')
  assert.ok(overlays.every((item) => grassColors.has(item.value) || earthColors.has(item.value)), 'кромка закрашена покрытием соседа')
  // Кромка гуляет в обе стороны ребра: трава заходит на тропу, тропа — на траву.
  assert.ok(overlays.some((item) => grassColors.has(item.value)) && overlays.some((item) => earthColors.has(item.value)),
    'кромка заходит в клетки обеих сторон')
  const seam = 3 * scene.cellSize
  const points = context.ops.filter((item) => item.op === 'lineTo' || item.op === 'moveTo')
  const reach = scene.cellSize * render.GROUND_BLEND_DEPTH + 1e-9
  assert.ok(render.GROUND_BLEND_DEPTH < 0.5, 'кромка не уходит дальше середины клетки')
  assert.ok(points.every((item) => Math.abs(item.x - seam) <= reach), 'кромка лежит у самого стыка и не дальше своей доли')
  const depths = new Set(points.filter((item) => Math.abs(item.x - seam) > 0.5).map((item) => item.x.toFixed(2)))
  assert.ok(depths.size > 4, 'кромка неровная: глубина меняется вдоль стыка')
  assert.equal(context.ops.some((item) => item.op === 'fillRect' && item.width !== item.height), false,
    'на стыке с травой нет шахматных полос дизеринга')
  const again = recordingContext()
  render.drawFloorTiles(again, scene, { tileX: 0, tileY: 0 })
  assert.deepEqual(again.ops, context.ops, 'кромка детерминирована и не меняется от перерисовки')

  const walled = recordingContext()
  render.drawFloorTiles(walled, build({ withWall: true }), { tileX: 0, tileY: 0 })
  assert.equal(walled.ops.some((item) => item.op === 'fill'), false, 'через стену покрытие не заходит')

  // В помещении с ровными стенами граница покрытий остаётся по клетке.
  const indoors = recordingContext()
  render.drawFloorTiles(indoors, build({ zone: 'interior' }), { tileX: 0, tileY: 0 })
  assert.equal(indoors.ops.some((item) => item.op === 'fill'), false, 'внутри здания кромка не размывается')
})

test('островок покрытия скругляется: кромка заходит и в диагональных соседей', () => {
  const map = createTacticalMap({ width: 5, height: 5, locationId: 'blob', seed: 'blob' })
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 5; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: x === 2 && y === 2 ? 'grass' : 'sand' })
  }
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const context = recordingContext()
  render.drawFloorTiles(context, scene, { tileX: 0, tileY: 0 })
  const points = context.ops.filter((item) => item.op === 'lineTo' || item.op === 'moveTo')
  // Острый угол клетки срезан: у угла (64, 64) нет вершины ровно в углу при
  // ровных сторонах — кромка проходит дугой, часть её — в клетках по диагонали.
  const diagonal = points.filter(({ x, y }) => (x < 64 && y < 64) || (x > 96 && y > 96) || (x < 64 && y > 96) || (x > 96 && y < 64))
  const inside = points.filter(({ x, y }) => x > 64 && x < 96 && y > 64 && y < 96)
  assert.ok(diagonal.length + inside.length > 0, 'кромка островка отходит от линий сетки')
  assert.ok(points.every(({ x, y }) => x >= 64 - 32 * render.GROUND_BLEND_DEPTH - 1e-9 && x <= 96 + 32 * render.GROUND_BLEND_DEPTH + 1e-9
    && y >= 64 - 32 * render.GROUND_BLEND_DEPTH - 1e-9 && y <= 96 + 32 * render.GROUND_BLEND_DEPTH + 1e-9), 'островок не расползается дальше доли клетки')
})

test('стена отбрасывает мягкую тень: к юго-востоку шире, у основания с другой стороны уже', () => {
  const map = createTacticalMap({ width: 4, height: 4, locationId: 'soft-wall', seed: 'soft-wall', theme: 'crypt' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'stone' })
  for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone', zone: 'hall' })
  setEdge(map, 1, 1, 1, 2, { kind: 'wall', blocksMove: true, blocksSight: true })
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40 }
  const context = paintingContext()
  render.drawLightShading(context, scene, { tileX: 0, tileY: 0 })
  const bands = context.ops.filter((item) => item.op === 'fillRect' && item.value?.op === 'linearGradient')
  assert.equal(bands.length, 2, 'две полосы у единственной стены')
  const below = bands.find((item) => item.y === 2 * 40)
  const above = bands.find((item) => item.y + item.height === 2 * 40)
  assert.ok(below && above, 'полосы прижаты к стене с обеих сторон')
  assert.ok(Math.abs(below.height - 40 * render.WALL_CAST_SHADOW_CELLS) < 1e-6, 'падающая тень к югу шире')
  assert.ok(Math.abs(above.height - 40 * render.WALL_AO_CELLS) < 1e-6, 'с северной стороны — узкое затемнение основания')
  assert.ok(below.value.stops.at(-1)[1].endsWith(',0)'), 'тень спадает до нуля, без ступеньки')
})

test('огонь светит плавным пятном без колец', () => {
  const map = createTacticalMap({ width: 8, height: 8, locationId: 'glow', seed: 'glow', theme: 'crypt' })
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone' })
  addProp(map, { id: 'torch', assetId: 'torch_wall', x: 3.5, y: 3.5, footprint: [{ x: 3, y: 3 }] })
  const palette = { ...render.DEFAULT_BOARD_PALETTE, lightWarm: '#ffa500' }
  const context = paintingContext()
  render.drawLightShading(context, { map: decoded(map), palette, cellSize: 32 }, { tileX: 0, tileY: 0 })
  assert.equal(context.ops.filter((item) => item.op === 'fill' && item.value === '#ffa500').length, 0, 'колец ореола нет')
  const glow = context.ops.find((item) => item.op === 'radialGradient')
  assert.ok(glow, 'свечение — радиальный градиент')
  assert.equal(glow.gradient.stops.length, render.WARM_GLOW_STOPS.length)
  assert.ok(context.ops.some((item) => item.op === 'fillRect' && item.value === glow.gradient), 'пятно залито градиентом')
  assert.equal(context.globalCompositeOperation, 'source-over', 'режим наложения возвращён')
})

test('предмет получает тень по силуэту и тёмный контур, наклейка — нет', () => {
  const map = createTacticalMap({ width: 6, height: 4, fill: { passable: true, revealed: true } })
  addProp(map, { id: 'prop-crate', assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }], blocksMove: true })
  addProp(map, { id: 'prop-rug', assetId: 'rug', x: 4, y: 2, footprint: [] })
  const atlas = stubAtlas({ crate: { x: 0, y: 0, w: 96, h: 96 }, rug: { x: 0, y: 0, w: 96, h: 96 } })
  const context = paintingContext()
  render.drawProps(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40, propAtlas: atlas }, { tileX: 0, tileY: 0 })
  const images = context.ops.filter((item) => item.op === 'drawImage')
  assert.equal(images.length, 3, 'ящик рисуется дважды (тень и контур), ковёр — один раз')
  const [cast, outline, rug] = images
  assert.ok(cast.shadow.x > 0 && cast.shadow.y > 0 && cast.shadow.blur > 0, 'тень ящика падает к юго-востоку')
  assert.equal(cast.shadow.color, render.PROP_SHADOW_COLOR)
  assert.ok(outline.shadow.x === 0 && outline.shadow.y === 0 && outline.shadow.blur > 0, 'контур — тень без сдвига')
  assert.equal(outline.shadow.color, render.PROP_OUTLINE_COLOR)
  assert.equal(rug.shadow.blur, 0, 'наклейка на полу без тени и контура')
  assert.equal(context.ops.some((item) => item.op === 'fill' && String(item.value).startsWith('rgba(12,9,6')), false,
    'овальное пятно под предметом не нужно, когда есть тень по силуэту')
  assert.equal(context.shadowBlur, 0, 'тень холста выключена после предмета')
})

test('сетка лежит только на проходимых клетках, глубь массива темнеет', () => {
  const map = createTacticalMap({ width: 5, height: 5, locationId: 'grid', seed: 'grid' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'stone' })
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 5; x += 1) setCell(map, x, y, { passable: x === 0, revealed: true, material: 'stone', zone: 'hall' })
  }
  const scene = { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }
  const grid = recordingContext()
  render.drawGrid(grid, scene, { tileX: 0, tileY: 0 })
  const lines = grid.ops.filter((item) => item.op === 'lineTo')
  assert.equal(lines.length, 16, 'общая сторона клеток рисуется один раз')
  assert.ok(lines.every((item) => item.x <= 32), 'сетка только в столбце пола')
  const overview = recordingContext()
  const farScene = { ...scene, screenCellSize: 14 }
  render.drawGrid(overview, farScene, { tileX: 0, tileY: 0 })
  assert.ok(overview.ops.find((item) => item.op === 'stroke').alpha < grid.ops.find((item) => item.op === 'stroke').alpha)
  assert.notEqual(render.tileKey(farScene, { tileX: 0, tileY: 0 }), render.tileKey(scene, { tileX: 0, tileY: 0 }))
  const terrain = { cellsPerTile: 8, floors: new Map([['stone', { image: {}, width: 64, height: 64 }]]), surfaces: new Map(), walls: new Map([['stone', { image: {}, width: 64, height: 64 }]]), key: 'stub' }
  const floors = recordingContext()
  render.drawFloorTiles(floors, { ...scene, terrain }, { tileX: 0, tileY: 0 })
  const deepColor = render.shade(scene.palette.wall, -0.85)
  const deepFills = floors.ops.filter((item) => item.op === 'fillRect' && item.value === deepColor)
  const whole = deepFills.filter((item) => item.width === 32 && item.height === 32 && Math.abs(item.alpha - render.MASS_DEPTH_ALPHA) < 1e-9)
  // Клетки x = 3..4 со всех углов окружены толщей: 2 × 5 = 10 сплошных заливок.
  assert.equal(whole.length, 10, 'глубь массива затемнена целиком')
  assert.ok(deepFills.some((item) => item.alpha < render.MASS_DEPTH_ALPHA - 1e-9), 'к полу чернота спадает плавно')
  assert.ok(deepFills.every((item) => item.x >= 32), 'на клетку пола чернота не ложится')
})

// --- образцы владельца: пещера, окно, развалины -------------------------------

test('глубина тьмы: пещера и склеп темнее вдали от огня, светлое помещение — как прежде', () => {
  const depth = (theme, levelIndex = 0) => render.lightShadowDepth({ theme, levelIndex })
  assert.equal(depth('cave'), 1)
  assert.ok(depth('crypt') > .9)
  assert.equal(depth('building'), 0)
  assert.equal(depth('temple'), 0)
  assert.ok(depth('building', -1) > 0, 'подвал дома темнее первого этажа')
  assert.ok(render.lightShadowAlpha(90, 1) > render.lightShadowAlpha(90, 0) + .1, 'в пещере пол вдали от огня глубже в тени')
  assert.equal(render.lightShadowAlpha(90), render.lightShadowAlpha(90, 0), 'без глубины затемнение прежнее')
  assert.equal(render.lightShadowAlpha(255, 1), 0, 'у самого огня тени нет и в пещере')
})

function houseWithWindow() {
  const map = createTacticalMap({ width: 7, height: 3, locationId: 'house', seed: 'house', theme: 'building' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'wood', lightLevel: 'dim', label: 'Зал' })
  addZone(map, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright', label: 'Двор' })
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 7; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: x < 4 ? 'wood' : 'grass', zone: x < 4 ? 'hall' : 'yard' })
    setEdge(map, 3, y, 4, y, y === 1 ? { kind: 'window' } : { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  addProp(map, { id: 'hearth', assetId: 'fireplace', x: 2.5, y: 1.5, footprint: [{ x: 2, y: 1 }] })
  return decoded(map)
}

test('огонь в доме и окно не светят на улицу: пятна только внутри', () => {
  const map = houseWithWindow()
  const [fire, window] = lighting.lightSourcesOf(map)
  assert.ok(fire.warm && window.inward, 'очаг и окно — источники')
  const fireCells = render.indoorLightCells(map, fire)
  assert.equal(fireCells(1, 1), true)
  assert.equal(fireCells(5, 1), false, 'очаг не светит во двор сквозь окно')
  const windowCells = render.indoorLightCells(map, window)
  assert.equal(windowCells(1, 1), true)
  assert.equal(windowCells(4, 1), false, 'окно не светит наружу')
  const yardFire = { x: 5, y: 1 }
  assert.equal(render.indoorLightCells(map, yardFire), null, 'у костра на улице фильтра нет')

  // Пятна обоих источников рисуются в маске без клеток двора.
  const context = paintingContext()
  render.drawLightShading(context, { map, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 20 }, { tileX: 0, tileY: 0 })
  let path = []
  const masks = []
  for (const item of context.ops) {
    if (item.op === 'beginPath') path = []
    if (item.op === 'rect') path.push(item.x / 20)
    if (item.op === 'clip') masks.push(path)
  }
  assert.ok(masks.length >= 2, 'у огня и у окна своя маска')
  assert.ok(masks.every((cells) => cells.every((x) => x < 4)), 'ни одна маска не заходит во двор')
  const pools = context.ops.filter((item) => item.op === 'radialGradient')
  assert.ok(pools.length >= 1 + render.WINDOW_LIGHT_POOL.pools.length, 'окно светит мягкими пятнами, огонь — своим')
  assert.equal(context.globalCompositeOperation, 'source-over', 'режим наложения возвращён')
})

test('край светового пятна круглый: тьма на равном расстоянии от огня одинакова по оси и по диагонали', () => {
  const map = createTacticalMap({ width: 16, height: 16, locationId: 'round-light', seed: 'round', theme: 'crypt' })
  addZone(map, { id: 'hall', kind: 'interior', material: 'stone', lightLevel: 'dim' })
  for (let y = 0; y < 16; y += 1) for (let x = 0; x < 16; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone', zone: 'hall' })
  addProp(map, { id: 'brazier', assetId: 'brazier', x: 8.5, y: 8.5, footprint: [{ x: 8, y: 8 }] })
  const size = 36
  const context = recordingContext()
  render.drawLightShading(context, { map: decoded(map), palette: { ...render.DEFAULT_BOARD_PALETTE, lightShadow: '#111827' }, cellSize: size }, { tileX: 0, tileY: 0 })
  const fills = context.ops.filter((item) => item.op === 'fillRect' && item.value === '#111827')
  const alphaAt = (px, py) => fills.filter((item) => item.x <= px && px < item.x + item.width && item.y <= py && py < item.y + item.height).at(-1)?.alpha ?? 0
  const centre = 8.5 * size
  const reach = 4 * size
  const axis = alphaAt(centre + reach, centre)
  const diagonal = alphaAt(centre + reach / Math.SQRT2, centre + reach / Math.SQRT2)
  // По сетке клеток диагональ на том же расстоянии попадала в другую клетку и
  // темнела ступенькой; у точного спада разница — только шаг полосы.
  assert.ok(axis > 0.01, 'на расстоянии четырёх клеток уже есть тень')
  assert.ok(Math.abs(axis - diagonal) < 0.03, `по оси ${axis}, по диагонали ${diagonal}`)
})

test('ореол огня обрезан отрезком стены: за торцом стены — клин тени, а не квадраты клеток', () => {
  const map = createTacticalMap({ width: 8, height: 8, locationId: 'wedge', seed: 'wedge', theme: 'crypt' })
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone' })
  // Короткая стена к востоку от огня: ряды 2–3 закрыты, остальные открыты.
  for (const y of [2, 3]) setEdge(map, 4, y, 5, y, { kind: 'wall', blocksMove: true, blocksSight: true })
  addProp(map, { id: 'torch', assetId: 'torch_wall', x: 2.5, y: 2.5, footprint: [{ x: 2, y: 2 }] })
  const context = recordingContext()
  render.drawLightShading(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 20 }, { tileX: 0, tileY: 0 })
  const clips = context.ops.map((item, index) => [item, index]).filter(([item]) => item.op === 'clip').map(([, index]) => index)
  assert.ok(clips.length >= 2, 'маска клеток и многоугольник видимости')
  const polygon = context.ops.slice(clips[0] + 1, clips[1]).filter((item) => item.op === 'moveTo' || item.op === 'lineTo')
  assert.ok(polygon.length > 8, 'многоугольник видимости из лучей')
  const offGrid = polygon.filter(({ x, y }) => Math.abs(x / 20 - Math.round(x / 20)) > 0.05 && Math.abs(y / 20 - Math.round(y / 20)) > 0.05)
  assert.ok(offGrid.length > 0, 'край маски идёт не по линиям сетки')
  // Точки за стеной (x > 5) лежат в тени: многоугольник туда не заходит
  // в рядах, закрытых стеной от огня.
  assert.ok(polygon.every(({ x, y }) => !(x / 20 > 5.05 && y / 20 > 2.6 && y / 20 < 3.4)), 'за стеной в её рядах света нет')
})

test('тон соседних зон под одной крышей меняется плавно, у стены — резко', () => {
  const build = (withWall) => {
    const map = createTacticalMap({ width: 4, height: 1, locationId: 'zones', seed: 'zones', theme: 'cave' })
    addZone(map, { id: 'gallery', kind: 'interior', material: 'earth', lightLevel: 'dim' })
    addZone(map, { id: 'deep', kind: 'interior', material: 'earth', lightLevel: 'dark' })
    for (let x = 0; x < 4; x += 1) setCell(map, x, 0, { passable: true, revealed: true, material: 'earth', zone: x < 2 ? 'gallery' : 'deep' })
    if (withWall) setEdge(map, 1, 0, 2, 0, { kind: 'wall', blocksMove: true, blocksSight: true })
    const context = recordingContext()
    render.drawZoneLighting(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 36 }, { tileX: 0, tileY: 0 })
    return context.ops.filter((item) => item.op === 'fillRect')
  }
  const open = build(false)
  const alphaOf = (value) => Number(String(value).match(/,([\d.]+)\)$/u)[1])
  const near = open.filter((item) => item.x >= 36 && item.x + item.width <= 108)
  assert.ok(near.length > 2, 'стык зон раскладывается полосами')
  const values = [...new Set(near.map((item) => alphaOf(item.value)))].sort((a, b) => a - b)
  assert.ok(values.length > 3, 'между тусклой и тёмной зоной — промежуточные тона')
  assert.ok(values[0] >= alphaOf(render.zoneLightTreatment('dim')) - 1e-9 && values.at(-1) <= alphaOf(render.zoneLightTreatment('dark')) + 1e-9)
  const walled = build(true)
  assert.equal(walled.length, 4, 'через стену тон не смешивается: по заливке на клетку')
})

test('дом кладёт на двор плотную тень к юго-востоку, в дом тень не заходит', () => {
  const map = createTacticalMap({ width: 8, height: 8, locationId: 'cast', seed: 'cast', theme: 'village' })
  addZone(map, { id: 'house', kind: 'interior', material: 'wood', lightLevel: 'dim' })
  addZone(map, { id: 'yard', kind: 'exterior', material: 'grass', lightLevel: 'bright' })
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const inside = x >= 2 && x <= 4 && y >= 2 && y <= 4
      setCell(map, x, y, { passable: true, revealed: true, material: inside ? 'wood' : 'grass', zone: inside ? 'house' : 'yard' })
    }
  }
  for (let i = 2; i <= 4; i += 1) {
    setEdge(map, 1, i, 2, i, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(map, 4, i, 5, i, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(map, i, 1, i, 2, { kind: 'wall', blocksMove: true, blocksSight: true })
    setEdge(map, i, 4, i, 5, { kind: 'wall', blocksMove: true, blocksSight: true })
  }
  const size = 20
  const context = recordingContext()
  render.drawFloorTiles(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: size }, { tileX: 0, tileY: 0 })
  const clip = context.ops.findIndex((item) => item.op === 'clip')
  assert.notEqual(clip, -1, 'тень ложится в маске двора')
  const start = context.ops.slice(0, clip).map((item) => item.op).lastIndexOf('beginPath')
  const mask = context.ops.slice(start, clip).filter((item) => item.op === 'rect').map(({ x, y }) => [x / size, y / size])
  assert.equal(mask.some(([x, y]) => x >= 2 && x <= 4 && y >= 2 && y <= 4), false, 'в дом тень не ложится')
  const layers = context.ops.slice(clip).filter((item) => item.op === 'fill')
  assert.equal(layers.length, render.EXTERIOR_CAST_SHADOW.layers, 'тень собрана слоями, гаснет к концу')
  const shadowRects = context.ops.slice(clip).filter((item) => item.op === 'rect')
  const [dx, dy] = render.EXTERIOR_CAST_SHADOW.direction
  assert.ok(dx > 0 && dy > 0, 'свет с северо-запада, тень — к юго-востоку')
  const farthest = Math.max(...shadowRects.map(({ y, height }) => (y + height) / size))
  assert.ok(Math.abs(farthest - (5 + dy * render.EXTERIOR_CAST_SHADOW.building)) < 1e-6, 'длина тени — по высоте дома')
  const near = 1 - (1 - render.EXTERIOR_CAST_SHADOW.layerAlpha) ** render.EXTERIOR_CAST_SHADOW.layers
  assert.ok(near > 0.5, `у стены тень плотная: ${near}`)
})

test('предмет двора отбрасывает тень длиннее, чем в комнате', () => {
  const reachFor = (kind) => {
    const map = createTacticalMap({ width: 4, height: 4, locationId: 'prop-cast', seed: kind })
    addZone(map, { id: 'area', kind, material: 'grass' })
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'grass', zone: 'area' })
    addProp(map, { id: 'prop-crate', assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }], blocksMove: true })
    const atlas = stubAtlas({ crate: { x: 0, y: 0, w: 96, h: 96 } })
    const context = paintingContext()
    render.drawProps(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40, propAtlas: atlas }, { tileX: 0, tileY: 0 })
    return context.ops.find((item) => item.op === 'drawImage').shadow.y
  }
  const outdoor = reachFor('exterior')
  const indoor = reachFor('interior')
  assert.ok(outdoor > indoor * 1.3, `во дворе ${outdoor}, в комнате ${indoor}`)
  assert.ok(outdoor <= 40 * render.PROP_OUTDOOR_SHADOW.cap + 1e-9)
})

test('край леса — массив крон с неровным срезом, а не тёмные квадраты', () => {
  const build = (kind) => {
    const map = createTacticalMap({ width: 6, height: 4, locationId: 'forest-edge', seed: 'edge', theme: 'forest' })
    addZone(map, { id: 'glade', kind, material: 'grass', lightLevel: 'bright' })
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 6; x += 1) setCell(map, x, y, { passable: x > 1, revealed: true, material: 'grass', zone: 'glade' })
    const context = paintingContext()
    render.drawFloorTiles(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 32 }, { tileX: 0, tileY: 0 })
    return context
  }
  const outdoor = build('exterior')
  const crowns = outdoor.ops.filter((item) => item.op === 'radialGradient')
  assert.ok(crowns.length >= 2 * 4 * render.THICKET.forest.crowns, 'на каждой клетке чащи — кроны')
  const strokeAt = outdoor.ops.findIndex((item) => item.op === 'stroke')
  assert.notEqual(strokeAt, -1, 'у массива есть срез')
  const start = outdoor.ops.slice(0, strokeAt).map((item) => item.op).lastIndexOf('beginPath')
  const rim = outdoor.ops.slice(start, strokeAt).filter((item) => item.op === 'lineTo')
  assert.ok(rim.some(({ x }) => Math.abs(x / 32 - 2) > 0.05), 'срез гуляет около ребра клетки, а не по линейке')
  assert.ok(rim.every(({ x }) => x / 32 > 2 - 0.5 && x / 32 < 2 + 0.5), 'кромка не уходит от края чащи дальше полуклетки')
  const indoor = build('interior')
  assert.equal(indoor.ops.some((item) => item.op === 'radialGradient'), false, 'в помещении крон нет')
})

test('стена развалин лежит в осыпи, стена целого дома — ровный массив', () => {
  const build = (theme) => {
    const map = createTacticalMap({ width: 6, height: 3, locationId: 'walls', seed: 'walls', theme })
    for (let y = 0; y < 3; y += 1) for (let x = 0; x < 6; x += 1) setCell(map, x, y, { passable: true, revealed: true, material: 'stone' })
    for (let x = 0; x < 6; x += 1) setEdge(map, x, 0, x, 1, { kind: 'wall', blocksMove: true, blocksSight: true })
    return { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 40 }
  }
  const tile = { tileX: 0, tileY: 0 }
  // Массивы стен и осыпь рисуются поверх света (`drawRuinWalls`).
  const masses = (theme) => {
    const context = recordingContext()
    render.drawRuinWalls(context, build(theme), tile)
    return context.ops
  }
  const strokes = (theme) => masses(theme).filter((item) => item.op === 'stroke').length
  assert.ok(strokes('ruins') >= 6, 'осевшие участки лежат в осыпи')
  assert.equal(strokes('building'), 0, 'целая стена камней не получает')
  assert.equal(strokes('ruins'), strokes('ruins'), 'осыпь детерминирована')
  assert.ok(masses('building').some((item) => item.op === 'fill'), 'стена дома — массив поверх света')
  const thin = (theme) => {
    const context = recordingContext()
    render.drawEdgeSegments(context, build(theme), tile)
    return context.ops.filter((item) => item.op === 'fillRect').length
  }
  assert.ok(thin('building') > 0, 'тонкая стена дома остаётся под массивом')
  assert.equal(thin('ruins'), 0, 'стену развалин рисует только массив')
})
