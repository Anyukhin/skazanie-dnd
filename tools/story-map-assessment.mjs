/** Сверка двух выгрузок Rust по одному списку ожиданий, независимому от его словаря. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { cellAt, deserializeTacticalMap } from '../server/tactical-map.mjs'
import { countPlatforms } from '../server/map-quality.mjs'

const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/u, ''))
const [catalogFile, beforeFile, afterFile, outFile] = process.argv.slice(2)
if (!outFile) throw new Error('Параметры: каталог.json до.json после.json результат.json')
const catalog = read(catalogFile).scenes
const corpus = new Map(read(new URL('../test/fixtures/scene-programs/corpus.json', import.meta.url)).scenes.map(scene => [scene.id, scene]))
const baseline = read(beforeFile)
const candidate = read(afterFile)
assert.deepEqual(baseline.seeds, candidate.seeds, 'Списки сидов различаются')

function indexResults(results) {
  const pairs = new Map(results.map(row => [JSON.stringify([row.scene_id, row.seed]), row]))
  assert.equal(pairs.size, results.length, 'Повтор пары сцена/сид')
  assert.equal(pairs.size, catalog.length * baseline.seeds.length, 'Неполная матрица сцен и сидов')
  return pairs
}

function measures(record) {
  const map = deserializeTacticalMap(record.map)
  const props = new Map()
  for (const prop of map.props) props.set(prop.assetId, (props.get(prop.assetId) ?? 0) + 1)
  const terrain = { sand: 0, grass: 0, ice: 0, water: 0, crossing: 0, platform: countPlatforms(map) }
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const cell = cellAt(map, x, y)
      if (!cell) continue
      if (['sand', 'grass', 'ice'].includes(cell.material) && cell.passable) terrain[cell.material]++
      if (cell.surface === 'water') terrain.water++
      if (cell.zone === 'crossing' && cell.passable) terrain.crossing++
    }
  }
  return { props, terrain, tileset: map.tilesetId }
}

function assess(scene, before, after) {
  const old = measures(before), next = measures(after)
  const checks = []
  function add(kind, label, oldCount, nextCount, minimum = 1, absent = false) {
    const pass = count => absent ? count === 0 : count >= minimum
    checks.push({ kind, label, before: pass(oldCount), after: pass(nextCount), oldCount, nextCount, minimum, absent })
  }
  for (const ids of [...(scene.expected ?? []).map(id => [id]), ...(scene.expectedGroups ?? [])]) {
    const count = view => ids.reduce((n, id) => n + (view.props.get(id) ?? 0), 0)
    add('prop', ids.join(' / '), count(old), count(next), scene.expectedCounts?.[ids[0]] ?? 1)
  }
  for (const id of scene.expectedTerrain ?? []) {
    assert.ok(Object.hasOwn(old.terrain, id), 'Неизвестный вид местности ' + id)
    add('terrain', id, old.terrain[id], next.terrain[id])
  }
  if (scene.expectedTilesetId) {
    add('tileset', scene.expectedTilesetId, Number(old.tileset === scene.expectedTilesetId), Number(next.tileset === scene.expectedTilesetId))
  }
  for (const id of scene.absent ?? []) add('prop', id, old.props.get(id) ?? 0, next.props.get(id) ?? 0, 0, true)
  for (const id of scene.absentTerrain ?? []) {
    assert.ok(Object.hasOwn(old.terrain, id), 'Неизвестный вид местности ' + id)
    add('terrain', id, old.terrain[id], next.terrain[id], 0, true)
  }
  return checks
}

const old = indexResults(baseline.results), next = indexResults(candidate.results)
const rows = []
for (const scene of catalog) {
  const source = corpus.get(scene.corpusId) ?? {}
  for (const seed of baseline.seeds) {
    const key = JSON.stringify([scene.id, seed])
    const before = old.get(key), after = next.get(key)
    assert.ok(before && after, 'Отсутствует пара ' + key)
    rows.push({
      id: scene.id, seed, label: scene.label, location: scene.input?.location ?? source.location,
      description: scene.input?.description ?? source.text, checks: assess(scene, before, after),
      beforeProblems: before.problems, afterProblems: after.problems,
      mapChanged: JSON.stringify(before.map) !== JSON.stringify(after.map),
      generator: after.map.generator.id,
    })
  }
}
writeFileSync(outFile, JSON.stringify({ seeds: baseline.seeds, scenes: catalog.length, rows }))
