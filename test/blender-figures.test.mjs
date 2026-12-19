import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Group, Mesh } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { blenderFigures, sha256 } from '../vite.figures.mjs'
import { inspectGlb } from '../tools/blender-figures/library.mjs'
import { compileClientModules } from './kit/client-ts.mjs'

const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/manifest.json', import.meta.url)))
const actor = { id: 'enemy-1', label: 'Лютый волк', kind: 'enemy', archetype: 'beast' }
const bytes = readFileSync(new URL('../public/assets/models/kaykit/knight.glb', import.meta.url))
const hash = sha256(bytes)
globalThis.__SKAZANIE_FIGURES__ = { 'dire-wolf': [hash, bytes.length] }
const { modules: [actors, enemies] } = await compileClientModules(['src/actor-models.ts', 'src/astohan-enemy-figures.ts'])
delete globalThis.__SKAZANIE_FIGURES__

test('Vite разделяет варианты, пропускает отсутствующие файлы и сверяет именно выдаваемые байты', t => {
  const dir = mkdtempSync(join(tmpdir(), 'skazanie-figures-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'approved.json')
  const display = sha256('выставка')
  writeFileSync(path, JSON.stringify({ models: [{ id: 'dire-wolf', combat: hash, display }] }))
  const plugin = tier => blenderFigures(tier, dir, path)
  const index = tier => JSON.parse(plugin(tier).config().define.__SKAZANIE_FIGURES__)
  assert.deepEqual(index('combat'), {})
  writeFileSync(join(dir, hash + '.glb'), bytes)
  assert.deepEqual(index('combat'), { 'dire-wolf': [hash, bytes.length] })
  assert.deepEqual(index('display'), {})
  const build = plugin('combat')
  const files = []
  const emit = () => build.generateBundle.call({ emitFile: f => files.push(f) })
  emit()
  assert.deepEqual(files.map(f => f.fileName), ['assets/models/blender/' + hash + '.glb'])
  writeFileSync(join(dir, hash + '.glb'), 'подмена')
  assert.throws(emit, /Повреждён/u)
})

test('импорт и загрузчик не допускают внешние URI, включая ссылки в расширениях', () => {
  const altered = Buffer.from(bytes)
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, extensions: { test: { uri: 'https://example.invalid/a' } } }))
  altered.fill(32, 20, 20 + altered.readUInt32LE(12))
  json.copy(altered, 20)
  assert.throws(() => inspectGlb(altered, 'display'), /ссылка/u)
  assert.throws(() => actors.validateGlbContainer(altered), /внешние ресурсы/u)
})

// Подменяем только разбор: в Git нет локальных экспортов Blender. Кинематика,
// загрузка, хеш и публичный выбор облика проходят обычный путь игры.
function parsedWolf() {
  const scene = new Group()
  scene.add(enemies.buildCampaignEnemy('astohan-figure-dire-wolf'))
  return { scene }
}

test('замена во время шага сохраняет узел, фазу и общий запрос, отмена затрагивает одного игрока', async t => {
  t.mock.method(GLTFLoader.prototype, 'parseAsync', async () => parsedWolf())
  let requests = 0
  const fetcher = async url => {
    requests++
    assert.equal(url, '/assets/models/blender/' + hash + '.glb')
    return new Response(bytes)
  }
  const model = actors.createProceduralActorModel(actor, manifest)
  const joint = model.getObjectByName('rig-head')
  model.walk(.25)
  const rotation = joint.rotation.clone()
  const controller = new AbortController()
  const cancelled = actors.createActorModel(actor, { manifest, fetcher, signal: controller.signal })
  const active = model.loadBlenderFigure({ fetcher })
  controller.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  await active
  assert.equal(model.blenderFigure, 'dire-wolf')
  assert.equal(model.getObjectByName('rig-head'), joint)
  assert.ok(joint.rotation.equals(rotation))
  model.attack(.55)
  assert.ok(!joint.rotation.equals(rotation))
  const repeated = await actors.createActorModel(actor, { manifest, fetcher })
  assert.equal(repeated.blenderFigure, 'dire-wolf')
  assert.equal(requests, 1)
  model.dispose()
  repeated.dispose()
})

test('при ошибке привязки исходные сетки живы, а отклонённая геометрия освобождается', async t => {
  let released = 0
  t.mock.method(GLTFLoader.prototype, 'parseAsync', async () => {
    const parsed = parsedWolf()
    parsed.scene.getObjectByName('rig-head').position.y += 1
    parsed.scene.traverse(n => { if (n instanceof Mesh) n.geometry.addEventListener('dispose', () => released++) })
    return parsed
  })
  const model = actors.createProceduralActorModel(actor, manifest)
  const original = model.getObjectByProperty('isMesh', true)
  await model.loadBlenderFigure({ fetcher: async () => new Response(bytes) })
  assert.equal(model.blenderFigure, undefined)
  assert.equal(model.getObjectByProperty('isMesh', true), original)
  assert.ok(released > 0)
  model.dispose()
})

test('без согласованной сетки, с отключённой заменой и при маскировке нет запроса уточнения', async () => {
  let requests = 0
  const fetcher = async () => { requests++; return new Response(bytes) }
  for (const [input, blender] of [[actor, false], [{ ...actor, id: 'dire-wolf', label: 'Вурдалак', archetype: 'undead' }, true]]) {
    const model = await actors.createActorModel(input, { manifest, fetcher, blender })
    assert.equal(model.blenderFigure, undefined)
    model.dispose()
  }
  assert.equal(requests, 0)
})
