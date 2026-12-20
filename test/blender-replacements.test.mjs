import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { sha256 } from '../vite.figures.mjs'
import { blenderReplacements, checkedPath, checkReplacement } from '../vite.replacements.mjs'
import { importReplacements } from '../tools/blender-figures/import-replacements.mjs'
import { compileClientModules, repositoryRoot } from './kit/client-ts.mjs'

const sourceUrl = '/assets/models/equipment/sample.glb'
function fixture(collection, key) {
  const { models } = JSON.parse(readFileSync(join(repositoryRoot, 'public/assets/models', collection, 'manifest.json')))
  return readFileSync(join(repositoryRoot, 'public', models.find(item => item.key === key).url))
}
const bytes = fixture('environment', 'kk-pillar')
const hash = sha256(bytes)
const url = '/assets/models/blender/' + hash + '.glb'
const original = fixture('equipment', 'shield')

function setup(t) {
  const temp = join(repositoryRoot, 'tmp')
  mkdirSync(temp, { recursive: true })
  const root = mkdtempSync(join(temp, 'blender-replacements-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const options = { directory: join(root, 'library'), manifest: join(root, 'approved'), sources: join(root, 'public') }
  mkdirSync(join(options.sources, 'assets/models/equipment'), { recursive: true })
  mkdirSync(options.manifest)
  writeFileSync(join(options.sources, sourceUrl), original)
  writeFileSync(join(root, 'item.glb'), bytes)
  const record = { sourceUrl, sourceSha256: sha256(original), file: 'item.glb', sha256: hash, targets: ['game'] }
  writeFileSync(join(options.manifest, 'items.json'), JSON.stringify({ models: [record] }))
  return { root, options, record }
}

function index(plugin) { return JSON.parse(plugin.config().define.__SKAZANIE_REPLACEMENTS__) }

test('Замены GLB подключаются по описи только к нужной сборке, в чистой копии индекс пуст', t => {
  const { root, options } = setup(t)
  assert.deepEqual(index(blenderReplacements('game', options)), {})
  assert.equal(importReplacements(root, { manifest: options.manifest, output: options.directory }), 1)
  assert.deepEqual(index(blenderReplacements('walk', options)), {})
  const plugin = blenderReplacements('game', options)
  assert.deepEqual(index(plugin), { [sourceUrl]: hash })
  const files = []
  plugin.generateBundle.call({ emitFile: f => files.push(f) })
  assert.equal(files.length, 1)
  assert.equal(files[0].fileName, url.slice(1))
  assert.deepEqual(files[0].source, bytes)
  writeFileSync(join(options.directory, hash + '.glb'), original)
  assert.throws(() => plugin.generateBundle.call({ emitFile() {} }))
  assert.throws(() => blenderReplacements('game', options), /SHA-256/)
})

test('Подмена исходника, битый контейнер и выход за каталог блокируются до упаковки', t => {
  const { root, options } = setup(t)
  importReplacements(root, { manifest: options.manifest, output: options.directory })
  writeFileSync(join(options.sources, sourceUrl), bytes)
  assert.throws(() => blenderReplacements('game', options), /исходник/)
  const broken = Buffer.from(bytes)
  broken.writeUInt32LE(1, 8)
  assert.throws(() => checkReplacement(broken, sha256(broken)), /контейнер/)
  for (const file of ['../item.glb', 'C:/item.glb', '/item.glb', 'dir\\item.glb', 'a/%2e%2e/item.glb']) {
    assert.throws(() => checkedPath(root, file), /путь/)
  }
})

test('Экипировка использует общий кэш GLB, при ошибке хеша загружается исходник', async () => {
  globalThis.__SKAZANIE_REPLACEMENTS__ = { [sourceUrl]: hash }
  try {
    const { modules: [assets] } = await compileClientModules(['src/model-assets.ts'])
    assert.equal(assets.getBlenderReplacement(sourceUrl), url)
    assert.equal(assets.getBlenderReplacement('/assets/missing.glb'), undefined)
    const calls = []
    let broken = false
    const fetcher = async address => {
      calls.push(address)
      const body = address === url && !broken ? bytes : original
      return new Response(body)
    }
    const options = { fetcher, maxBytes: 16 * 1024 ** 2, timeoutMs: 2000 }
    const fetchModel = () => assets.loadSharedModelBuffer(sourceUrl, options)
    const [a, b] = await Promise.all([fetchModel(), fetchModel()])
    assert.equal(a, b)
    assert.equal(sha256(new Uint8Array(a)), hash)
    assert.equal(a, await fetchModel())
    assert.deepEqual(calls, [url])
    assets.clearSharedModelBufferCache(sourceUrl)
    broken = true
    assert.equal(sha256(new Uint8Array(await fetchModel())), sha256(original))
    assert.deepEqual(calls, [url, url, sourceUrl])
    assets.clearSharedModelBufferCache()
    const pending = assets.loadSharedModelBuffer(sourceUrl, {
      ...options,
      fetcher: (address, { signal }) => new Promise((resolve, reject) => {
        calls.push(address)
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
    })
    await Promise.resolve()
    assets.clearSharedModelBufferCache(sourceUrl)
    await assert.rejects(pending, /Кэш моделей очищен/)
    assert.deepEqual(calls, [url, url, sourceUrl, url])
  } finally {
    delete globalThis.__SKAZANIE_REPLACEMENTS__
  }
})
