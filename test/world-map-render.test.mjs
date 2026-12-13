import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createCampaignWorldMap } from '../server/world-map.mjs'
import { publicWorldMapFor } from '../server/viewer-projection.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const temporaryRoot = join(root, 'tmp')
mkdirSync(temporaryRoot, { recursive: true })
const buildDir = mkdtempSync(join(temporaryRoot, 'world-map-render-'))
assert.ok(buildDir.startsWith(temporaryRoot + sep))
process.on('exit', () => rmSync(buildDir, { recursive: true, force: true }))
const compiled = spawnSync(process.execPath, [
  join(root, 'node_modules/typescript/bin/tsc'), '--ignoreConfig', '--target', 'ES2022',
  '--module', 'ESNext', '--moduleResolution', 'Bundler', '--jsx', 'react-jsx',
  '--lib', 'ES2022,DOM', '--types', 'vite/client', '--strict', '--skipLibCheck', '--outDir', buildDir,
  join(root, 'src/WorldMapView.tsx'),
], { encoding: 'utf8' })
assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout)
for (const name of readdirSync(buildDir).filter((name) => name.endsWith('.js'))) {
  const path = join(buildDir, name)
  const code = readFileSync(path, 'utf8')
    .replace(/^import ['"][^'"]+\.css['"];?\s*$/gmu, '')
    .replace(/(from\s+['"])(\.\.?\/[^'"]+)(['"])/gu, (match, before, specifier, after) => /\.(?:mjs|js)$/u.test(specifier) ? match : `${before}${specifier}.mjs${after}`)
  writeFileSync(path, code)
  renameSync(path, path.replace(/\.js$/u, '.mjs'))
}
const { WorldMapView } = await import(pathToFileURL(join(buildDir, 'WorldMapView.mjs')).href)

test('глобальная карта отображает настоящую проекцию игрока без внутреннего seed', () => {
  const privateMap = createCampaignWorldMap({ seed: 'private-world-seed', campaignName: 'Проверка карты', startingLocation: 'Норвин' })
  const worldMap = publicWorldMapFor(privateMap)
  assert.equal(worldMap.seed, undefined, 'внутренний seed остаётся закрытым')
  const state = { campaign: 'Проверка карты', scene: { location: 'Норвин' }, worldMap }
  const markup = renderToStaticMarkup(createElement(WorldMapView, { state, busy: false, onTravel() {} }))
  assert.match(markup, /class="world-map-canvas\b/u)
  assert.match(markup, /Норвин/u)
  assert.doesNotMatch(markup, /private-world-seed|NaN/u)
  assert.equal(renderToStaticMarkup(createElement(WorldMapView, { state, busy: false, onTravel() {} })), markup, 'декоративная карта стабильна при повторном открытии')
})

test('боковая панель карты перечисляет известные места словами, а легенда — их виды', () => {
  const worldMap = publicWorldMapFor(createCampaignWorldMap({ seed: 'places-list', campaignName: 'Проверка карты', startingLocation: 'Норвин' }))
  const state = { campaign: 'Проверка карты', scene: { location: 'Норвин' }, worldMap }
  const markup = renderToStaticMarkup(createElement(WorldMapView, { state, busy: false, onTravel() {} }))
  assert.match(markup, /Известные места/u)
  assert.match(markup, /отряд здесь/u, 'текущая точка отряда отмечена в списке')
  for (const label of ['Отряд', 'Посещено', 'Известно', 'Дорога', 'Маршрут']) assert.match(markup, new RegExp(label, 'u'))
  const known = worldMap.locations.filter((location) => location.known || location.visited || location.id === worldMap.currentLocationId)
  assert.equal((markup.match(/class="place-marker"/gu) ?? []).length, known.length, 'в списке ровно известные места')
})

test('положение портов и характер путей определяют берег, русло и просеки', async () => {
  const { relief, roadPoints } = await import(pathToFileURL(join(buildDir, 'world-map-landscape.mjs')).href)
  const from = { x: 120, y: 180 }, to = { x: 480, y: 220 }
  const route = { id: 'дорога', kind: 'road' }
  const points = roadPoints(route, from, to)
  assert.deepEqual(points[0], from)
  assert.deepEqual(points.at(-1), to)
  assert.deepEqual(points, roadPoints(route, from, to))
  const world = { name: 'Побережье', width: 600, height: 400, places: [], regions: [], roads: [] }
  const land = relief(world)
  const river = relief({ ...world, roads: [{ kind: 'river', points }] })
  const middle = points[Math.floor(points.length / 2)]
  assert.ok(land(middle.x, middle.y).shore < 0)
  assert.ok(river(middle.x, middle.y).shore > 0)
  const bay = relief({ ...world, places: [{ ...from, name: 'Солёный остров', kind: 'port' }] })
  assert.ok(bay(0, from.y).shore > 0, 'у порта вода выходит к краю карты')
  assert.ok(bay(from.x, from.y).shore < 0, 'метка порта на суше')
  const road = relief({ ...world, regions: [{ ...middle, biome: 'coast', radius: 210 }], roads: [{ kind: 'road', points }] })
  assert.ok(points.every(p => road(p.x, p.y).shore < 0), 'тракт не тонет в заливе')
})

test('рельеф строится для открытых мест только на карте без авторского фона', () => {
  const worldMap = {
    width: 1000, height: 640, name: 'Южные земли', regions: [], currentLocationId: 'here',
    locations: [{ id: 'here', name: 'Вольный город', kind: 'city', x: 200, y: 340, visited: true }],
    routes: [],
  }
  const markup = () => renderToStaticMarkup(createElement(WorldMapView, {
    state: { campaign: 'Город', scene: {}, worldMap }, busy: false, onTravel() {},
  }))
  const open = markup()
  assert.match(open, /<canvas /u)
  worldMap.locations.push({ id: 'hidden', name: 'Тайная гавань', kind: 'port', x: 540, y: 510, known: false })
  worldMap.routes.push({ from: 'here', to: 'hidden', kind: 'sea', discovered: true })
  assert.equal(markup(), open)
  worldMap.backgroundImage = '/assets/maps/world/skazanie/astohan-plains-v1.webp'
  assert.ok(markup().includes(worldMap.backgroundImage))
  assert.doesNotMatch(markup(), /<canvas /u)
})

test('подписи плана города обходят точки, соседние названия и края карты при увеличении', async () => {
  const { labelOffset } = await import(pathToFileURL(join(buildDir, 'map-labels.mjs')).href)
  for (const zoom of [.6, 1, 1.8]) {
    const rect = (x, y, w, h) => ({ left: x * zoom, top: y * zoom, right: (x + w) * zoom, bottom: (y + h) * zoom })
    const bounds = rect(0, 0, 600, 400)
    const marker = rect(290, 190, 20, 20)
    const place = labelOffset(rect(255, 215, 90, 14), bounds, [marker], false)
    const district = labelOffset(rect(210, 192, 180, 20), bounds, [marker, place.rect], true)
    assert.ok(district.rect.bottom < marker.top)
    assert.ok(district.rect.bottom < place.rect.top)
    const edge = labelOffset(rect(565, 60, 70, 18), bounds, [marker], false)
    assert.ok(edge.rect.right < bounds.right)
    assert.equal(labelOffset(rect(110, 150, 100, 18), bounds, [bounds], false), null)
  }
})
