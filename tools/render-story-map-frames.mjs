#!/usr/bin/env node
/**
 * Снимает тактические карты Rust штатным 2D-клиентом в локальном Chromium.
 * На стороне «до» использует фактуры и атласы из указанного коммита.
 * С --terrain-only меняются только фактуры, а реквизит берётся из рабочей копии.
 *
 * node tools/render-story-map-frames.mjs --before tmp/story-map-survey/before-with-catalog.json --after tmp/story-map-survey/after-verified.json --base HEAD --out tmp/story-map-survey/frames
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = resolve(root, 'tmp/story-map-survey')
const publicRoot = resolve(root, 'public')
const { values } = parseArgs({ options: {
  before: { type: 'string', multiple: true, default: [resolve(scratch, 'before-with-catalog.json')] },
  after: { type: 'string', multiple: true, default: [resolve(scratch, 'after-verified.json')] },
  out: { type: 'string', default: resolve(scratch, 'frames') },
  only: { type: 'string' },
  png: { type: 'string', default: 'crypt,corpus-crypt,preset-crypt,story-desert-obelisk,story-crypt-reliquary' },
  base: { type: 'string', default: 'HEAD' },
  stage: { type: 'string' },
  style: { type: 'string', default: 'stylized' },
  browser: { type: 'string' },
  'terrain-only': { type: 'boolean' },
} })
assert(['classic', 'stylized'].includes(values.style), '--style принимает classic или stylized')
assert(!values.stage || ['before', 'after'].includes(values.stage), '--stage принимает before или after')

const windowsChrome = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
  .filter(Boolean).map((folder) => resolve(folder, 'Google/Chrome/Application/chrome.exe')).find(existsSync)
const browser = values.browser || process.env.CHROME_PATH || windowsChrome || 'chromium'

const jobs = []
const names = new Set()
const controls = new Set(values.png.split(','))
const controlSeeds = new Map()
const stages = ['before', 'after'].filter((stage) => !values.stage || values.stage === stage)
for (const stage of stages) {
  for (const path of values[stage]) {
    const data = JSON.parse(await readFile(path, 'utf8'))
    const rows = Array.isArray(data) ? data : data.results ?? data.rows
    for (const row of rows) {
      const id = row.scene_id ?? row.sceneId ?? row.id
      if (!row.map || (values.only && !values.only.split(',').includes(id))) continue
      const name = `${id}-${row.seed}-${stage}`
      assert.match(name, /^[a-zA-Z0-9_-]+$/u)
      assert(!names.has(name), name)
      if (controls.has(id) && !controlSeeds.has(id)) controlSeeds.set(id, row.seed)
      const png = controlSeeds.get(id) === row.seed || controls.has(`${id}-${row.seed}`)
      jobs.push({ name, stage, raw: row.map, png })
      names.add(name)
    }
  }
}
assert(jobs.length > 0, 'Нет сериализованных карт')

const output = resolve(values.out)
await mkdir(output, { recursive: true })
const bundle = await build({ configFile: false, publicDir: false, logLevel: 'error', build: {
  write: false, lib: { entry: resolve(root, 'tools/render-story-map-browser.mjs'), formats: ['es'] },
} })
const script = bundle[0].output.find((file) => file.type === 'chunk').code
const prefix = `/${randomUUID()}/`
const fileTypes = { '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' }
const baseline = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${values.base}^{commit}`], { cwd: root, encoding: 'utf8' }).trim()
const baselineAssets = new Map()
function readBaselineAsset(subpath) {
  assert(/^\/[a-zA-Z0-9_./-]+$/u.test(subpath) && !subpath.split('/').includes('..'), subpath)
  const buffer = execFileSync('git', ['show', `${baseline}:public/assets${subpath}`], { cwd: root, maxBuffer: 40_000_000 })
  baselineAssets.set('/assets-before' + subpath, buffer)
  return buffer
}
const terrain = JSON.parse(readBaselineAsset('/maps/terrain/terrain-tiles.json'))
if (stages.includes('before')) {
  for (const slot of ['floors', 'surfaces', 'walls']) {
    for (const file of new Set(Object.values(terrain[slot]))) readBaselineAsset('/' + file)
  }
}
for (const part of values['terrain-only'] ? [] : ['props', 'detail-v1']) {
  for (const format of ['json', 'png']) {
    readBaselineAsset(`/maps/${part}/prop-atlas.${format}`)
  }
}
if (!values['terrain-only'] && values.style === 'stylized' && stages.includes('before')) {
  const styleRoot = '/styles/stylized/'
  const pack = JSON.parse(readBaselineAsset(styleRoot + 'manifest.json'))
  const previews = Object.values(pack.props).flat().map((entry) => entry.preview?.image).filter(Boolean)
  for (const image of new Set([pack.atlas.image, ...previews])) readBaselineAsset(styleRoot + image)
}
const pending = new Map(jobs.flatMap(({ name, png }) => (png ? ['png', 'webp'] : ['webp'])
  .map((format) => [`${name}.${format}`, `image/${format}`])))
const done = Promise.withResolvers()

async function receive(req, maxBytes) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > maxBytes) throw new Error('Слишком большое тело запроса')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function route(req, res) {
  const path = new URL(req.url, 'http://127.0.0.1').pathname
  if (req.method === 'GET' && path === prefix) {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    return res.end('<!doctype html><meta charset="utf-8"><title>Рендер карт</title><script type="module" src="./render.js"></script>')
  }
  if (req.method === 'GET' && path === prefix + 'render.js') {
    res.setHeader('content-type', 'text/javascript')
    return res.end(script)
  }
  if (req.method === 'GET' && path === prefix + 'jobs') {
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ jobs, style: values.style, terrainOnly: values['terrain-only'] }))
  }
  if (req.method === 'POST' && path.startsWith(prefix + 'frame/')) {
    const name = path.slice(prefix.length + 'frame/'.length)
    const type = pending.get(name)
    if (type && req.headers['content-type'] === type) {
      const body = await receive(req, 30_000_000)
      assert(type === 'image/png' ? body.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP', name)
      await writeFile(resolve(output, name), body)
      pending.delete(name)
      if (pending.size % 10 === 0) console.log(`${pending.size} кадров осталось`)
      return res.end('ok')
    }
  }
  if (req.method === 'POST' && path === prefix + 'done') {
    const result = JSON.parse(await receive(req, 1_000_000))
    res.end('ok')
    return done.resolve(result)
  }
  if (req.method === 'GET' && baselineAssets.has(path)) {
    const data = baselineAssets.get(path)
    res.writeHead(200, { 'content-type': fileTypes[extname(path)], 'content-length': data.length })
    return res.end(data)
  }
  if (req.method === 'GET' && path.startsWith('/assets/') && !path.includes('\\')) {
    const file = resolve(publicRoot, `.${path}`)
    const type = fileTypes[extname(file)]
    if (type && file.startsWith(resolve(publicRoot, 'assets') + sep)) {
      const details = await stat(file).catch(() => null)
      if (details?.isFile()) {
        res.writeHead(200, { 'content-type': type, 'content-length': details.size })
        return createReadStream(file).pipe(res)
      }
    }
  }
  res.writeHead(404).end()
}

const server = createServer((req, res) => void route(req, res).catch((error) => {
  res.writeHead(500).end()
  done.resolve({ error: error.stack })
}))
await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
console.log(`Рендер ${jobs.length} карт через Chromium на изолированном профиле`)
const profile = resolve(scratch, 'browser-profiles', prefix.slice(1, -1))
const child = spawn(browser, [
  '--headless', '--disable-gpu', '--disable-extensions', '--disable-background-networking',
  '--disable-sync', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
  `http://127.0.0.1:${server.address().port}${prefix}`,
], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
let stderr = ''
child.stderr.on('data', (text) => { stderr = (stderr + text).slice(-6000) })
child.on('error', (error) => done.resolve({ error: error.stack }))
child.on('exit', (code) => done.resolve({ error: `Chromium завершился: ${code}\n${stderr}` }))
const timeout = setTimeout(() => done.resolve({ error: `Таймаут Chromium: ${pending.size} кадров осталось\n${stderr}` }), 300_000)
try {
  const result = await done.promise
  assert(!result.error, result.error)
  assert.equal(pending.size, 0, `Не созданы ${[...pending.keys()].join(', ')}`)
  assert.equal(result.records.length, jobs.length)
  const report = values.stage ? `frames-${values.stage}.json` : 'frames.json'
  await writeFile(resolve(output, report), JSON.stringify(result.records, null, 2) + '\n')
  console.log(`Готово ${result.records.length} карт в ${output}`)
} finally {
  clearTimeout(timeout)
  child.kill()
  child.stderr.destroy()
  child.unref()
  server.closeAllConnections()
  server.close()
}
