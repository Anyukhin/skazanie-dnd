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

test('атлас не раскрывает неизвестные точки и не учитывает ведущие в них дороги', () => {
  const state = { campaign: 'Открытые земли', scene: { location: 'Берег' }, worldMap: {
    width: 1000, height: 640, name: 'Побережье', currentLocationId: 'coast', regions: [],
    backgroundImage: 'https://example.test/hidden-map.webp', backgroundAlt: 'Скрытый путь',
    locations: [
      { id: 'coast', name: 'Берег', kind: 'port', x: 100, y: 120, visited: true },
      { id: 'peak', name: 'Скала', kind: 'landmark', x: 700, y: 500, known: true },
      { id: 'cache', name: 'Тайник', kind: 'ruin', x: 300, y: 200, known: false },
    ],
    routes: [
      { id: 'a', from: 'coast', to: 'cache', kind: 'road', discovered: true },
      { id: 'b', from: 'coast', to: 'peak', kind: 'road', discovered: false },
    ],
  } }
  const markup = renderToStaticMarkup(createElement(WorldMapView, { state, busy: false, onTravel() {} }))
  assert.doesNotMatch(markup, /Тайник|Скрытый путь|hidden-map|world-route route-|рядом/u)
  assert.match(markup, /Скала/u)
  assert.match(markup, /0 путей/u)
  assert.match(markup, /aria-current="location"/u)
})

test('на телефоне названия отряда и цели помещаются рядом с краем карты и не пересекаются', async () => {
  const { mapLabels } = await import(pathToFileURL(join(buildDir, 'world-map-labels.mjs')).href)
  const view = { x: 0, y: 0, width: 370, height: 237, scale: .37 }
  const places = [
    { id: 'a', x: 690, y: 135, name: 'Штормберг' },
    { id: 'b', x: 625, y: 85, name: 'Пепельная застава' },
    { id: 'c', x: 905, y: 480, name: 'Замок Забытых Скал' },
  ]
  const { captions } = mapLabels(view, places, [], 'a', 'b')
  const boxes = places.map(place => {
    const label = captions.get(place.id)
    assert.ok(label, place.name)
    const x = place.x * view.scale + label.x
    const y = place.y * view.scale + label.y
    assert.ok(x >= label.width / 2 && x + label.width / 2 <= view.width)
    assert.ok(y >= label.height / 2 && y + label.height / 2 <= view.height)
    return { ...label, x, y }
  })
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    assert.ok(Math.abs(a.x - b.x) * 2 >= a.width + b.width || Math.abs(a.y - b.y) * 2 >= a.height + b.height)
  }
})


test('авторские карты сохраняют иллюстрацию, открытые места и доступ к плану стартового города', () => {
  const { templates } = JSON.parse(readFileSync(join(root, 'data/campaign-worlds-v1.json'), 'utf8'))
  for (const template of templates) {
    const scene = template.opening.scene
    const worldMap = publicWorldMapFor(createCampaignWorldMap({
      source: template.world_map, campaignName: template.name, startingLocation: scene.location,
    }))
    const state = { campaign: template.name, scene, worldMap }
    const markup = renderToStaticMarkup(createElement(WorldMapView, { state, busy: false, onTravel() {} }))
    assert.ok(markup.includes(`href="${template.world_map.backgroundImage}"`), template.name)
    const known = worldMap.locations.filter(place => place.known || place.visited || place.id === worldMap.currentLocationId)
    assert.equal((markup.match(/class="world-location\b/gu) ?? []).length, known.length, template.name)
    const current = known.find(place => place.id === worldMap.currentLocationId)
    if (current?.cityOverview) assert.match(markup, /Открыть план города/u)
    for (const place of template.world_map.locations.filter(place => !known.some(item => item.id === place.id))) {
      assert.ok(!markup.includes(`aria-label="${place.name}"`), place.name)
    }
  }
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

test('скрытые порт и пролив не меняют видимую карту, план появляется только для известного города', () => {
  const worldMap = {
    width: 1000, height: 640, name: 'Южные земли', regions: [], currentLocationId: 'here',
    locations: [{ id: 'here', name: 'Вольный город', kind: 'city', x: 200, y: 340, visited: true }],
    routes: [],
  }
  const markup = () => renderToStaticMarkup(createElement(WorldMapView, {
    state: { campaign: 'Город', scene: {}, worldMap }, busy: false, onTravel() {},
  }))
  const open = markup()
  assert.match(open, /Панорама «Вольный город»/u)
  worldMap.locations.push({ id: 'hidden', name: 'Тайная гавань', kind: 'port', x: 540, y: 510, known: false })
  worldMap.routes.push({ from: 'here', to: 'hidden', kind: 'sea', discovered: true })
  assert.equal(markup(), open)
  worldMap.locations[0].kind = 'wilds'
  assert.doesNotMatch(markup(), /town-view/u)
})

test('название стартового порта остаётся видно между соседними городами', async () => {
  const { mapLabels } = await import(pathToFileURL(join(buildDir, 'world-map-labels.mjs')).href)
  const places = [
    { id: 'a', x: 525, y: 340, name: 'Порт Соляного моря', kind: 'port' },
    { id: 'b', x: 435, y: 380, name: 'Ратград', kind: 'city' },
    { id: 'c', x: 615, y: 380, name: 'Зоргольм', kind: 'city' },
  ]
  for (const width of [374, 920, 1290]) {
    const scale = width / 1000
    const { captions } = mapLabels({ x: 0, y: 0, width, height: 640 * scale, scale }, places, [], 'a', 'b', undefined, [])
    const port = captions.get('a')
    assert.ok(port)
    assert.equal(port.text, places[0].name)
    if (width >= 600) {
      for (const town of places.slice(1)) {
        const dx = (town.x - places[0].x) * scale - port.x
        const dy = (town.y - 33 - places[0].y) * scale - port.y
        assert.ok(Math.abs(dx) * 2 >= 76 * scale + port.width || Math.abs(dy) * 2 >= 56 * scale + port.height)
      }
    }
  }
})
