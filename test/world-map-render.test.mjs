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
