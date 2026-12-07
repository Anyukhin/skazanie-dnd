import assert from 'node:assert/strict'
import test from 'node:test'

import { compileClientModules } from './kit/client-ts.mjs'

import { listAssets } from '../server/asset-registry.mjs'
import { addProp, createTacticalMap, serializeTacticalMap } from '../server/tactical-map.mjs'

/**
 * Библиотека рисунков предметов (`docs/tactical-map-plan.md`, этап M2).
 * Клиентский TypeScript проверяется тем же приёмом, что и в
 * `test/board-render.test.mjs`: компиляция во временный каталог и импорт.
 */
const { modules: [render, client] } = await compileClientModules(['src/board-render.ts', 'src/tactical-map-client.ts'])

/**
 * Поддельный контекст, который держит матрицу переноса и поворота и потому
 * знает, какую площадь холста накрыл рисунок. Без матрицы поворот и футпринт
 * проверить нельзя: `translate` и `rotate` сами по себе ничего не рисуют.
 */
function tracingContext() {
  const ops = []
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  let matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
  const stack = []
  const styles = { fillStyle: '', strokeStyle: '' }

  const point = (x, y) => ({
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f,
  })
  const cover = (x, y) => {
    const at = point(x, y)
    if (at.x < box.minX) box.minX = at.x
    if (at.x > box.maxX) box.maxX = at.x
    if (at.y < box.minY) box.minY = at.y
    if (at.y > box.maxY) box.maxY = at.y
  }

  const context = {
    ops,
    box,
    lineWidth: 1,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    save() { stack.push({ ...matrix }) },
    restore() { matrix = stack.pop() ?? matrix },
    translate(tx, ty) {
      matrix = { ...matrix, e: matrix.e + matrix.a * tx + matrix.c * ty, f: matrix.f + matrix.b * tx + matrix.d * ty }
    },
    rotate(angle) {
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      matrix = {
        a: matrix.a * cos + matrix.c * sin,
        b: matrix.b * cos + matrix.d * sin,
        c: matrix.a * -sin + matrix.c * cos,
        d: matrix.b * -sin + matrix.d * cos,
        e: matrix.e,
        f: matrix.f,
      }
    },
    beginPath() {},
    closePath() {},
    moveTo(x, y) { cover(x, y) },
    lineTo(x, y) { cover(x, y) },
    arc(x, y, radius) {
      cover(x - radius, y - radius)
      cover(x + radius, y + radius)
    },
    fill() { ops.push({ op: 'fill', value: styles.fillStyle }) },
    stroke() { ops.push({ op: 'stroke', value: styles.strokeStyle }) },
    fillRect(x, y, width, height) {
      cover(x, y)
      cover(x + width, y + height)
      ops.push({ op: 'fillRect', value: styles.fillStyle, x, y, width, height })
    },
    strokeRect(x, y, width, height) {
      cover(x, y)
      cover(x + width, y + height)
      ops.push({ op: 'strokeRect', value: styles.strokeStyle })
    },
    clearRect() {},
    setLineDash() {},
    drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh) { ops.push({ op: 'drawImage', image, sx, sy, sw, sh, dx, dy, dw, dh }) },
  }
  for (const name of ['fillStyle', 'strokeStyle']) {
    Object.defineProperty(context, name, {
      get: () => styles[name],
      set: (value) => { styles[name] = value },
    })
  }
  return context
}

const drawOps = (context) => context.ops.length
const coveredArea = (context) => {
  const { minX, minY, maxX, maxY } = context.box
  if (!Number.isFinite(minX)) return 0
  return (maxX - minX) * (maxY - minY)
}

function decoded(map) {
  const clientMap = client.decodeTacticalMap(JSON.parse(JSON.stringify(serializeTacticalMap(map))))
  assert.ok(clientMap, 'карта должна декодироваться')
  return clientMap
}

/** Пустая площадка со одним предметом: остальное для рисунка не важно. */
function mapWithProp(prop) {
  const map = createTacticalMap({ width: 12, height: 12, fill: { passable: true, revealed: true, material: 'wood' } })
  addProp(map, { id: 'prop-1', ...prop })
  return decoded(map)
}

function drawSingleProp(prop, cellSize = 48) {
  const context = tracingContext()
  const scene = { map: mapWithProp(prop), palette: render.DEFAULT_BOARD_PALETTE, cellSize }
  render.drawProps(context, scene, { tileX: 0, tileY: 0 })
  return context
}

/** Клетки прямоугольного футпринта от левого верхнего угла. */
function footprint(x, y, width, height) {
  const cells = []
  for (let dy = 0; dy < height; dy += 1) {
    for (let dx = 0; dx < width; dx += 1) cells.push({ x: x + dx, y: y + dy })
  }
  return cells
}

/** Запись реестра по идентификатору: нужен её футпринт. */
function assetById(id) {
  const asset = listAssets().find((item) => item.id === id)
  assert.ok(asset, `в реестре нет записи ${id}`)
  return asset
}

/** Тот же предмет, но на газоне: цвет двора и проверяется против травы. */
function drawOnGrass(assetId, cellSize = 48) {
  const asset = assetById(assetId)
  const cells = asset.baseFootprint.w
    ? footprint(2, 2, asset.baseFootprint.w, asset.baseFootprint.h)
    : []
  const map = createTacticalMap({
    width: 12, height: 12, fill: { passable: true, revealed: true, material: 'grass' },
  })
  addProp(map, {
    id: 'prop-1',
    assetId,
    x: 2 + (asset.baseFootprint.w || 1) / 2,
    y: 2 + (asset.baseFootprint.h || 1) / 2,
    footprint: cells,
  })
  const context = tracingContext()
  render.drawProps(context, { map: decoded(map), palette: render.DEFAULT_BOARD_PALETTE, cellSize }, { tileX: 0, tileY: 0 })
  return { context, asset }
}

const channels = (color) => {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(color))
  return match ? [1, 2, 3].map((index) => parseInt(match[index], 16)) : null
}

/** Разница цветов по сумме каналов: грубо, зато не зависит от цветовой модели. */
function colorDistance(left, right) {
  const a = channels(left)
  const b = channels(right)
  if (!a || !b) return 0
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
}

/** Цвет клетки газона — то, на фоне чего двор и обязан читаться. */
function grassColor(texturesAvailable) {
  const map = createTacticalMap({ width: 2, height: 2, fill: { passable: true, revealed: true, material: 'grass' } })
  const cell = client.cellAt(decoded(map), 0, 0)
  return render.boardFillColor({ kind: 'floor', cell }, render.DEFAULT_BOARD_PALETTE, texturesAvailable)
}

test('каждый идентификатор реестра ассетов имеет собственный рисунок', () => {
  // Записи проёмов сюда не входят: они живут на ребре, а не на клетке, и
  // запасным путём без атласа им служит не библиотека рисунков предметов, а
  // сборка ребра из заливок в `drawEdgeSegments` (её проверяет
  // `test/board-render.test.mjs`).
  const assets = listAssets().filter((asset) => asset.kind !== 'door_leaf' && asset.kind !== 'wall_segment')
  assert.ok(assets.length >= 60, `в реестре ${assets.length} записей`)
  const missing = assets.filter((asset) => !render.hasPropDrawing(asset.id)).map((asset) => asset.id)
  assert.deepEqual(missing, [], 'записи реестра без собственного рисунка')
  for (const asset of assets) {
    assert.notEqual(
      render.propDrawingFor(asset.id), render.DEFAULT_PROP_DRAWING,
      `${asset.id} падает в запасной рисунок`,
    )
  }
  // Запасной рисунок при этом остаётся: незнакомый предмет обязан быть виден.
  assert.equal(render.propDrawingFor('нет-такого-ассета'), render.DEFAULT_PROP_DRAWING)
  assert.equal(render.hasPropDrawing('нет-такого-ассета'), false)

  // Запись в библиотеке — ещё не рисунок: каждый ассет обязан что-то вывести
  // на своём футпринте и остаться в разумных пределах вокруг своих клеток.
  for (const asset of assets) {
    const cells = asset.baseFootprint.w ? footprint(2, 2, asset.baseFootprint.w, asset.baseFootprint.h) : []
    const context = drawSingleProp({ assetId: asset.id, x: 2.5, y: 2.5, footprint: cells })
    assert.ok(drawOps(context) > 0, `${asset.id} не нарисовал ни одного пятна`)
    const area = coveredArea(context)
    assert.ok(Number.isFinite(area) && area > 0, `${asset.id} дал вырожденный габарит`)
    const reach = Math.max(asset.baseFootprint.w, asset.baseFootprint.h, 3) * 48 * 2
    assert.ok(context.box.maxX - context.box.minX < reach, `${asset.id} вылез за свой футпринт по ширине`)
    assert.ok(context.box.maxY - context.box.minY < reach, `${asset.id} вылез за свой футпринт по высоте`)
  }
})

test('2D предпочитает preview выбранной 3D-модели и сохраняет fallback-атлас', () => {
  const catalog = {
    version: 1,
    models: [{
      key: 'barrel-v1', label: 'Бочка', category: 'prop', url: '/assets/models/environment/barrel-v1.glb',
      assetIds: ['barrel'], yaw: 0, preview: { x: 7, y: 11, w: 23, h: 19 },
    }],
  }
  const modelAtlas = { catalog, texture: { image: 'model-preview', width: 128, height: 128 }, key: 'model-atlas-v1' }
  const fallbackAtlas = {
    texture: { image: 'prop-preview', width: 256, height: 256 },
    frames: { barrel: { x: 1, y: 2, w: 30, h: 31 }, crate: { x: 40, y: 2, w: 30, h: 31 } },
    key: 'prop-atlas-v1',
  }
  const modelContext = tracingContext()
  render.drawProps(modelContext, { map: mapWithProp({ assetId: 'barrel', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] }), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 48, propAtlas: fallbackAtlas, modelPropAtlas: modelAtlas }, { tileX: 0, tileY: 0 })
  const modelImage = modelContext.ops.find((operation) => operation.op === 'drawImage')
  assert.equal(modelImage?.image, 'model-preview', 'при наличии mapping 2D должна брать preview-модель')
  assert.deepEqual([modelImage?.sx, modelImage?.sy, modelImage?.sw, modelImage?.sh], [7, 11, 23, 19])

  const fallbackContext = tracingContext()
  render.drawProps(fallbackContext, { map: mapWithProp({ assetId: 'crate', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] }), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 48, propAtlas: fallbackAtlas, modelPropAtlas: modelAtlas }, { tileX: 0, tileY: 0 })
  const fallbackImage = fallbackContext.ops.find((operation) => operation.op === 'drawImage')
  assert.equal(fallbackImage?.image, 'prop-preview', 'для unmapped assetId должен сохраниться старый атлас')
  assert.deepEqual([fallbackImage?.sx, fallbackImage?.sy, fallbackImage?.sw, fallbackImage?.sh], [40, 2, 30, 31])

  const map = mapWithProp({ assetId: 'barrel', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const withModelAtlas = render.tileKey({ map, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 48, propAtlas: fallbackAtlas, modelPropAtlas: modelAtlas }, { tileX: 0, tileY: 0 })
  const withoutModelAtlas = render.tileKey({ map, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 48, propAtlas: fallbackAtlas }, { tileX: 0, tileY: 0 })
  assert.notEqual(withModelAtlas, withoutModelAtlas, 'смена preview-атласа должна обесценить кэш тайла')
})

test('2D: прилавок рисуется штампом с навесом, а вид сверху гриба ужат до размера предмета', () => {
  const catalog = {
    version: 1,
    models: [
      { key: 'stall-v1', label: 'Прилавок', category: 'prop', url: '/s.glb', assetIds: ['market_stall'], yaw: 0, size: [2, 2, 2], preview: { x: 0, y: 0, w: 64, h: 64 } },
      { key: 'fungus-v1', label: 'Гриб', category: 'prop', url: '/f.glb', assetIds: ['giant_fungus'], yaw: 0, size: [2, 1.6, 2], preview: { x: 64, y: 0, w: 64, h: 64 } },
    ],
  }
  const modelAtlas = { catalog, texture: { image: 'model-preview', width: 128, height: 128 }, key: 'model-atlas-v1' }
  const stampAtlas = { texture: { image: 'prop-preview', width: 256, height: 256 }, frames: { market_stall: { x: 1, y: 2, w: 60, h: 64 } }, key: 'prop-atlas-v1' }
  const square = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }]
  const draw = (assetId, propAtlas) => {
    const context = tracingContext()
    render.drawProps(context, { map: mapWithProp({ assetId, x: 2, y: 2, footprint: square }), palette: render.DEFAULT_BOARD_PALETTE, cellSize: 48, propAtlas, modelPropAtlas: modelAtlas }, { tileX: 0, tileY: 0 })
    return context.ops.filter((operation) => operation.op === 'drawImage').at(-1)
  }
  assert.equal(draw('market_stall', stampAtlas)?.image, 'prop-preview', 'прилавок со штампом — полосатый навес, а не плоская крыша модели')
  assert.equal(draw('market_stall', null)?.image, 'model-preview', 'без штампа остаётся вид модели')
  const fungus = draw('giant_fungus', null)
  assert.equal(fungus?.image, 'model-preview')
  assert.ok(render.TOP_DOWN_FRAME_SHARE.giant_fungus < 1 && render.TOP_DOWN_FRAME_SHARE.market_stall < 1)
  // Шляпки гриба на 2×2 не шире полутора клеток: меньше, чем без поправки.
  assert.ok(Math.max(fungus.dw, fungus.dh) <= 48 * 2 * render.PROP_FOOTPRINT_FILL * render.TOP_DOWN_FRAME_SHARE.giant_fungus + 1e-6,
    `гриб ${Math.max(fungus.dw, fungus.dh).toFixed(1)} px`)
})

test('ревизия каталога обесценивает тайл отдельно от общего PNG-атласа', () => {
  const map = mapWithProp({ assetId: 'barrel', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const texture = { image: 'shared-preview', width: 128, height: 128 }
  const atlas = (revision, modelKey) => ({
    catalog: {
      version: 1, revision,
      models: [{ key: modelKey, label: modelKey, category: 'prop', url: `/assets/models/environment/${modelKey}.glb`, assetIds: ['barrel'], yaw: 0 }],
    },
    texture,
    key: 'same-atlas-image',
  })
  const keyFor = (revision, modelKey) => render.tileKey({
    map: { ...map, catalogRevision: revision }, palette: render.DEFAULT_BOARD_PALETTE, cellSize: 48,
    modelPropAtlas: atlas(revision, modelKey),
  }, { tileX: 0, tileY: 0 })

  const v1 = keyFor('release-v1', 'barrel-v1')
  const v2 = keyFor('release-v2', 'barrel-v2')
  assert.notEqual(v1, v2, 'разные mapping каталога обязаны обесценить тайл при том же PNG')
  assert.equal(keyFor('release-v1', 'barrel-v1'), v1, 'возврат к уже загруженной ревизии должен вернуть тот же ключ')
})

test('старые значения feature продолжают рисоваться по таблице соответствия', () => {
  // Список повторяет объединение `MapCell['feature']` в `src/types.ts` без
  // 'enemy': сущности в карту не входят и предметом не становятся.
  const legacy = [
    'chest', 'altar', 'torch', 'rune', 'stairs', 'table', 'chair', 'bed', 'bookshelf',
    'fireplace', 'barrel', 'crate', 'tree', 'bush', 'rock', 'mushroom', 'bones', 'grave',
    'pillar', 'statue', 'campfire', 'wagon', 'well', 'console',
  ]
  for (const feature of legacy) {
    assert.ok(render.LEGACY_PROP_ASSETS[feature], `в таблице нет значения ${feature}`)
    assert.ok(render.hasPropDrawing(feature), `старое значение ${feature} потеряло рисунок`)
  }
  assert.equal(Object.keys(render.LEGACY_PROP_ASSETS).length, legacy.length, 'таблица не обросла лишним')
  assert.equal(render.resolvePropAssetId('table'), 'table_round')
  assert.equal(render.resolvePropAssetId('tree'), 'tree_oak')
  assert.equal(render.resolvePropAssetId('table_round'), 'table_round', 'нынешний идентификатор остаётся собой')

  // Старая карта доходит до отрисовки целиком: предмет попадает в контекст.
  const context = drawSingleProp({ assetId: 'table', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  assert.ok(drawOps(context) > 0, 'предмет со старым feature ничего не нарисовал')
})

test('крупный предмет занимает свой футпринт, а не одну клетку', () => {
  const table = drawSingleProp({ assetId: 'table_round', x: 1.5, y: 1.5, footprint: footprint(1, 1, 2, 2) })
  const chair = drawSingleProp({ assetId: 'chair', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const ratio = coveredArea(table) / coveredArea(chair)
  assert.ok(ratio > 2.5, `стол 2×2 накрыл всего в ${ratio.toFixed(2)} раза больше стула 1×1`)

  // Стойка 4×1: рисунок вытянут поперёк карты и вдоль своего футпринта.
  const counter = drawSingleProp({ assetId: 'bar_counter', x: 1.5, y: 1.5, footprint: footprint(1, 1, 4, 1) })
  const wide = counter.box.maxX - counter.box.minX
  const tall = counter.box.maxY - counter.box.minY
  assert.ok(wide > tall * 2, `стойка 4×1 вышла ${wide.toFixed(1)}×${tall.toFixed(1)}`)

  // Та же стойка, повёрнутая на 90°: занимаемые клетки уже развёрнуты, и
  // рисунок обязан развернуться вместе с ними, а не лечь поперёк себя.
  const turned = drawSingleProp({ assetId: 'bar_counter', x: 1.5, y: 1.5, rotation: 90, footprint: footprint(1, 1, 1, 4) })
  assert.ok(
    turned.box.maxY - turned.box.minY > (turned.box.maxX - turned.box.minX) * 2,
    'повёрнутая стойка не встала вдоль своего футпринта',
  )

  // Предмет на шве тайлов рисуется в обоих: иначе стойку срезало бы ровно по
  // границе кэша, а склеить половины уже нечем.
  const seamMap = createTacticalMap({ width: 32, height: 32, fill: { passable: true, revealed: true } })
  addProp(seamMap, { id: 'prop-counter', assetId: 'bar_counter', x: 14.5, y: 5.5, footprint: footprint(14, 5, 4, 1) })
  const seam = decoded(seamMap)
  assert.equal(render.propsInTile(seam, { tileX: 0, tileY: 0 }, 48).length, 1, 'стойка пропала из левого тайла')
  assert.equal(render.propsInTile(seam, { tileX: 1, tileY: 0 }, 48).length, 1, 'стойка пропала из правого тайла')
  assert.equal(render.propsInTile(seam, { tileX: 0, tileY: 1 }, 48).length, 0, 'стойка попала в чужой тайл')

  // Мелкая утварь с пустым футпринтом рисуется мельче клетки.
  const mug = drawSingleProp({ assetId: 'mug', x: 1.5, y: 1.5, footprint: [], zOrder: 1 })
  assert.ok(coveredArea(mug) < coveredArea(chair), 'кружка нарисована не мельче стула')
  // Ковёр с тем же пустым футпринтом — наоборот, на несколько клеток.
  const rug = drawSingleProp({ assetId: 'rug', x: 2, y: 2, footprint: [] })
  assert.ok(coveredArea(rug) > coveredArea(chair) * 3, 'ковёр нарисован не крупнее стула')
})

test('три уровня детализации: полный рисунок, силуэт и метка', () => {
  assert.equal(render.PROP_MIN_CELL_PIXELS, 12)
  assert.ok(render.PROP_FULL_DETAIL_CELL_PIXELS > render.PROP_MIN_CELL_PIXELS)
  assert.equal(render.propDetailLevel(render.PROP_FULL_DETAIL_CELL_PIXELS), 'full')
  assert.equal(render.propDetailLevel(render.PROP_FULL_DETAIL_CELL_PIXELS - 1), 'simple')
  assert.equal(render.propDetailLevel(render.PROP_MIN_CELL_PIXELS), 'simple')
  assert.equal(render.propDetailLevel(render.PROP_MIN_CELL_PIXELS - 1), 'mark')

  const prop = { assetId: 'table_round', x: 1.5, y: 1.5, footprint: footprint(1, 1, 2, 2) }
  const full = drawSingleProp(prop, 48)
  const simple = drawSingleProp(prop, render.PROP_FULL_DETAIL_CELL_PIXELS - 1)
  const mark = drawSingleProp(prop, render.PROP_MIN_CELL_PIXELS - 1)

  assert.ok(drawOps(full) > drawOps(simple), `полный рисунок ${drawOps(full)} вызовов, силуэт ${drawOps(simple)}`)
  assert.equal(drawOps(simple), 1, 'силуэт — ровно одна заливка')
  assert.equal(drawOps(mark), 1, 'метка — ровно одна заливка')
  assert.ok(coveredArea(mark) > 0, 'при максимальном отдалении предмет не должен исчезать')

  // Силуэт всё же занимает место предмета, а не схлопывается в точку.
  assert.ok(coveredArea(simple) > 0)
})

test('поворот и масштаб дают разную картинку', () => {
  const base = { assetId: 'tree_pine', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] }
  const geometry = (context) => JSON.stringify({
    ops: context.ops.map((item) => [item.op, item.value]),
    box: [context.box.minX, context.box.minY, context.box.maxX, context.box.maxY],
  })

  // Сухое дерево поворачивается вместе с предметом. Живая крона — нет: свет у
  // доски один, и разнообразие ей даёт зерно по месту (`tree-canopy`).
  const dead = { ...base, assetId: 'tree_dead' }
  const straight = drawSingleProp({ ...dead, rotation: 0 })
  const turned = drawSingleProp({ ...dead, rotation: 37 })
  assert.notEqual(geometry(straight), geometry(turned), 'поворот не изменил ни одного вызова')
  assert.equal(geometry(drawSingleProp({ ...base, rotation: 0 })), geometry(drawSingleProp({ ...base, rotation: 37 })), 'крона повернулась вместе с предметом')
  assert.notEqual(geometry(drawSingleProp(base)), geometry(drawSingleProp({ ...base, x: 2.5, footprint: [{ x: 2, y: 1 }] })), 'соседние сосны нарисованы одинаково')

  const small = drawSingleProp({ ...base, scale: 0.8 })
  const large = drawSingleProp({ ...base, scale: 1.4 })
  assert.ok(coveredArea(large) > coveredArea(small) * 1.5, 'масштаб не изменил размер рисунка')

  // Разные породы одного семейства тоже расходятся: библиотека не штампует.
  const pine = drawSingleProp({ assetId: 'tree_pine', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  const birch = drawSingleProp({ assetId: 'tree_birch', x: 1.5, y: 1.5, footprint: [{ x: 1, y: 1 }] })
  assert.notEqual(geometry(pine), geometry(birch), 'сосна и берёза нарисованы одинаково')
})

test('зелень двора не сливается с газоном', () => {
  // Крона выводилась смешением с цветом внешней зоны, а зона — это цвет земли:
  // дерево получалось оливково-серым и на газоне читалось камнем. Отдельные
  // тона листвы в палитре и стерегутся здесь.
  assert.ok(render.DEFAULT_BOARD_PALETTE.foliage, 'в палитре нет тона листвы')
  assert.ok(render.DEFAULT_BOARD_PALETTE.foliageLight, 'в палитре нет тона просвета')
  for (const textures of [true, false]) {
    const lawn = grassColor(textures)
    assert.ok(
      colorDistance(render.DEFAULT_BOARD_PALETTE.foliage, lawn) > 100,
      `крона ${render.DEFAULT_BOARD_PALETTE.foliage} и газон ${lawn} слишком близки`,
    )
  }

  // И сам рисунок обязан этим тоном пользоваться: запись в палитре, до которой
  // не доходит ни одна заливка, ничего не чинит.
  const lawn = grassColor(true)
  for (const id of ['tree_oak', 'tree_pine', 'tree_birch', 'bush', 'shrub']) {
    const { context } = drawOnGrass(id)
    const far = context.ops
      .map((item) => colorDistance(item.value, lawn))
      .reduce((best, value) => Math.max(best, value), 0)
    assert.ok(far > 100, `${id} нарисован в тон газона: лучшая разница ${far}`)
  }
})

test('рисунок двора занимает свой габарит, а не пятнышко посреди клетки', () => {
  // Кроны и сиденья рисовались вдвое мельче своих клеток, и на общем плане от
  // предмета оставалась точка. `PROP_FOOTPRINT_FILL` оставляет 0.84 футпринта
  // под рисунок — значит, занять он обязан почти всё это поле.
  const share = 0.7
  const filling = [
    'tree_oak', 'tree_pine', 'tree_birch', 'tree_dead', 'tree_stump', 'bush', 'shrub',
    'boulder', 'haystack', 'woodpile', 'cart', 'wagon_wheel', 'well', 'hitching_post',
    'chair', 'stool', 'bench',
  ]
  const cellSize = 48
  for (const id of filling) {
    const { context, asset } = drawOnGrass(id, cellSize)
    const width = context.box.maxX - context.box.minX
    const height = context.box.maxY - context.box.minY
    assert.ok(
      width >= asset.baseFootprint.w * cellSize * share,
      `${id} занял по ширине ${width.toFixed(1)} из ${asset.baseFootprint.w * cellSize}`,
    )
    assert.ok(
      height >= asset.baseFootprint.h * cellSize * share,
      `${id} занял по высоте ${height.toFixed(1)} из ${asset.baseFootprint.h * cellSize}`,
    )
  }
})

test('сиденья различаются между собой и с ящиком', () => {
  // Стул, табурет и скамья рисовались одним блоком с полоской и на общем плане
  // не отличались ни друг от друга, ни от ящика.
  const shape = (id) => {
    const { context } = drawOnGrass(id)
    return JSON.stringify(context.ops.map((item) => [item.op, item.value, item.width, item.height]))
  }
  const seats = ['chair', 'stool', 'bench', 'crate']
  assert.equal(new Set(seats.map(shape)).size, seats.length, 'сиденья и ящик нарисованы одинаково')

  // У скамьи ножки торчат за сиденье, у табурета — за круг: по ним сиденье и
  // отличается от глухого ящика.
  for (const id of ['stool', 'bench']) {
    const { context, asset } = drawOnGrass(id)
    const height = context.box.maxY - context.box.minY
    assert.ok(height > asset.baseFootprint.h * 48 * 0.75, `${id} потерял ножки: высота ${height.toFixed(1)}`)
  }
})

test('на отдалении зелень остаётся зеленью, а камень камнем', () => {
  // Силуэт и метка красились одним `palette.prop`, и при отдалении двор
  // превращался в бурую сыпь: лес переставал отличаться от бочек и от камней.
  const lawn = grassColor(true)
  // «Зеленее» — перевес зелёного канала над средним из красного и синего:
  // разница в тоне, а не в яркости, и есть то, чем крона держится на газоне.
  const greenness = (color) => {
    const rgb = channels(color)
    return rgb ? rgb[1] - (rgb[0] + rgb[2]) / 2 : 0
  }
  for (const level of [render.PROP_FULL_DETAIL_CELL_PIXELS - 1, render.PROP_MIN_CELL_PIXELS - 1]) {
    // Крона дерева на общем плане остаётся кроной (`tree-canopy`), только без
    // мелкой листвы: все её мазки — зелёные, от испода до света.
    if (level >= render.PROP_MIN_CELL_PIXELS) {
      const { context } = drawOnGrass('tree_oak', level)
      assert.ok(context.ops.length > 1, 'крона на общем плане — не одна заливка')
      assert.ok(context.ops.every((item) => greenness(item.value) > 0), 'крона на общем плане не зелёная')
    }
    for (const id of level >= render.PROP_MIN_CELL_PIXELS ? ['bush'] : ['tree_oak', 'bush']) {
      const { context } = drawOnGrass(id, level)
      assert.equal(context.ops.length, 1, `${id} на уровне ${level} рисуется не одной заливкой`)
      assert.equal(
        context.ops[0].value, render.DEFAULT_BOARD_PALETTE.foliage,
        `${id} на уровне ${level} красится не тоном листвы`,
      )
    }
    // Камень отличается от газона не яркостью, а тем, что он не зелёный.
    const { context } = drawOnGrass('boulder', level)
    assert.equal(context.ops.length, 1, `валун на уровне ${level} рисуется не одной заливкой`)
    assert.notEqual(
      context.ops[0].value, render.DEFAULT_BOARD_PALETTE.prop,
      `валун на уровне ${level} остался цветом мебели`,
    )
    assert.ok(
      greenness(lawn) - greenness(context.ops[0].value) > 12,
      `валун на уровне ${level} вышел таким же зелёным, как газон (${context.ops[0].value})`,
    )
  }
})

test('декали рисуются плоско, без объёма', () => {
  const decals = listAssets().filter((asset) => asset.kind === 'decal')
  assert.ok(decals.length >= 10, `декалей в реестре ${decals.length}`)
  for (const asset of decals) {
    const drawing = render.propDrawingFor(asset.id)
    assert.equal(drawing.flat, true, `декаль ${asset.id} рисуется как объёмный предмет`)
  }
  // Прозрачность возвращается после предмета: следующий предмет не бледнеет.
  const context = drawSingleProp({ assetId: 'rug', x: 2, y: 2, footprint: [] })
  assert.equal(context.globalAlpha, 1)
})
