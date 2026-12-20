import test from 'node:test'
import assert from 'node:assert/strict'
import { compileClientModules } from './kit/client-ts.mjs'

const { modules: [{ minimapView, visibleTerrain, zoomLevels }] } =
  await compileClientModules(['src/board-minimap.ts'])

function scene(width, height) {
  const size = width * height
  const bits = () => new Uint8Array(Math.ceil(size / 8)).fill(255)
  return { width, height, layers: {
    revealed: bits(), present: bits(), passable: bits(),
    surface: new Uint8Array(size), material: new Uint8Array(size),
  } }
}

function roundTrip(view, x, y) {
  const point = view.pick(view.offsetX + x * view.scale, view.offsetY + y * view.scale)
  assert.ok(point)
  assert.ok(Math.abs(point.x + .5 - x) < 1e-10)
  assert.ok(Math.abs(point.y + .5 - y) < 1e-10)
}

test('обзор мини-карты вмещает углы даже при масштабе меньше пикселя на клетку', () => {
  for (const [w, h] of [[16, 16], [18, 220], [340, 24], [512, 512]]) {
    const view = minimapView(scene(w, h), 1, { x: w / 2, y: h / 2 })
    for (const x of [.01, w - .01]) for (const y of [.01, h - .01]) roundTrip(view, x, y)
  }
})

test('на каждом масштабе дробная позиция камеры сохраняется после сдвига', () => {
  const map = scene(28, 17)
  for (const level of zoomLevels.keys()) {
    roundTrip(minimapView(map, level, { x: 4.1, y: 13.05 }), 4.234, 12.765)
  }
})

test('туман, пустоты и обод не допускают выбора, материал скрытых клеток не рисуется', () => {
  const map = scene(16, 16)
  map.layers.revealed[0] &= ~1
  map.layers.present[0] &= ~2
  map.layers.surface.fill(1)
  const { pick, scale } = minimapView(map, 1, { x: .5, y: .5 })
  for (const x of [0, 1]) {
    assert.equal(visibleTerrain(map, x, 0), undefined)
    assert.equal(pick(100 + scale * x, 100), undefined)
  }
  assert.equal(visibleTerrain(map, 2, 0), 'water')
  assert.ok(pick(100 + scale * 2, 100))
  assert.equal(pick(195, 100), undefined)
  assert.equal(pick(90, 100), undefined)
})
