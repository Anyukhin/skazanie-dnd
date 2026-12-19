#!/usr/bin/env node
/**
 * Стенд «образец | до | после» для сюжетных карт в 2D и 3D.
 *
 *   capture — снимает карты из вывода `story_map_survey` штатной 2D-доской
 *             и штатным `TacticalBoard3D` (Chrome, ANGLE D3D11, туман раскрыт):
 *             общий вид и крупный план сюжетного центра.
 *   sheets  — собирает листы «образец | до | после» по сценам отдельно для 2D и 3D.
 *
 * Клиент берётся из `--root` (по умолчанию дерево, где лежит этот скрипт):
 * так «до» рисуется прежним клиентом, а «после» — новым. В дереве `--root`
 * должны быть `src/`, `public/` и установленные зависимости (`pnpm install`).
 *
 *   node tools/story-map-compare.mjs capture --input before.json --out out/before --scenes preset-cave,preset-temple --seeds s1,s2
 *   node tools/story-map-compare.mjs sheets --before out/before --after out/after --out out/sheets
 *
 * Подробно — `docs/story-map-survey.md`, раздел «Стенд образец | до | после».
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const toolsDir = fileURLToPath(new URL('.', import.meta.url))
const ownRoot = resolve(toolsDir, '..')
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render|warp|fallback/iu
const VIEWPORT = { width: 1400, height: 1100 }
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** Образцы владельца по сценам стенда (docs/evidence/story-maps/references). */
export const REFERENCES = {
  'preset-cave': ['mountain-rebels-hold.webp', 'Образец: убежище в горе (Cropox Battlemaps)'],
  'preset-temple': ['school-of-sorcery.webp', 'Образец: школа магии (Eightfold Paper)'],
  'corpus-ruins': ['ruined-keep.webp', 'Образец: разрушенная крепость (Tavern Tales)'],
  'preset-manor': ['thieves-guild-hideout.webp', 'Образец: укрытие гильдии (Czepeku)'],
}

const command = process.argv[2]
const { values } = parseArgs({ args: process.argv.slice(3), options: {
  input: { type: 'string' },
  out: { type: 'string' },
  root: { type: 'string', default: ownRoot },
  scenes: { type: 'string' },
  seeds: { type: 'string' },
  views: { type: 'string', default: '2d,3d' },
  port: { type: 'string', default: '8791' },
  browser: { type: 'string' },
  quality: { type: 'string', default: 'balanced' },
  'timeout-ms': { type: 'string', default: '90000' },
  'zoom-steps': { type: 'string', default: '4' },
  software: { type: 'boolean' },
  before: { type: 'string' },
  after: { type: 'string' },
  'before-label': { type: 'string', default: 'До' },
  'after-label': { type: 'string', default: 'После' },
  width: { type: 'string', default: '2400' },
  format: { type: 'string', default: 'png' },
  help: { type: 'boolean', short: 'h' },
} })

if (values.help || !['capture', 'sheets'].includes(command)) {
  console.log(`node tools/story-map-compare.mjs capture --input <survey.json> --out <каталог> [--root <дерево>]
    [--scenes a,b] [--seeds s1,s2] [--views 2d,3d] [--port 8791] [--quality balanced] [--software]
node tools/story-map-compare.mjs sheets --before <каталог> [--after <каталог>] --out <каталог>
    [--before-label До] [--after-label После] [--width 2400] [--format png|webp]`)
  process.exit(values.help ? 0 : 1)
}

function browserPath() {
  return [values.browser, process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean).find(existsSync) ?? 'chromium'
}

async function freePort() {
  const server = createNetServer()
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const { port } = server.address()
  await new Promise((ok) => server.close(ok))
  return port
}

/** Chrome без окна с отладочным портом; `gpu` — ANGLE D3D11, иначе программный. */
async function launchChrome({ gpu }) {
  const port = await freePort()
  const profile = mkdtempSync(join(tmpdir(), 'skazanie-story-compare-'))
  const args = [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-extensions', '--disable-sync', '--hide-scrollbars', '--mute-audio',
    '--force-device-scale-factor=1', `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    ...(gpu ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : ['--disable-gpu']),
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
  ]
  const child = spawn(browserPath(), args, { stdio: 'ignore', windowsHide: true })
  const endpoint = `http://127.0.0.1:${port}`
  for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
    if (child.exitCode != null) throw new Error(`Chrome завершился с кодом ${child.exitCode}`)
    try {
      const pages = await (await fetch(`${endpoint}/json/list`)).json()
      const page = pages.find((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl)
      if (page) {
        const client = new Cdp(page.webSocketDebuggerUrl)
        await client.connect()
        return {
          client,
          async close() {
            client.close()
            child.kill()
            await sleep(300)
            await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }).catch(() => {})
          },
        }
      }
    } catch { /* Chrome ещё поднимается. */ }
    await sleep(150)
  }
  child.kill()
  throw new Error('CDP не поднялся за 30 с')
}

class Cdp {
  constructor(url) { this.url = url; this.nextId = 1; this.pending = new Map(); this.listeners = new Map() }
  async connect() {
    this.socket = new WebSocket(this.url)
    await new Promise((ok, fail) => {
      this.socket.addEventListener('open', ok, { once: true })
      this.socket.addEventListener('error', () => fail(new Error('Ошибка WebSocket CDP')), { once: true })
    })
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (message.id && this.pending.has(message.id)) {
        const { ok, fail } = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (message.error) fail(new Error(message.error.message)); else ok(message.result)
      } else if (message.method) for (const listener of this.listeners.get(message.method) ?? []) listener(message.params)
    })
  }
  on(method, listener) { this.listeners.set(method, [...(this.listeners.get(method) ?? []), listener]) }
  /** Каждая команда с пределом: зависшая вкладка (сбой GPU) не должна вешать весь прогон. */
  send(method, params = {}, timeoutMs = 30_000) {
    const id = this.nextId++
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => { this.pending.delete(id); fail(new Error(`CDP ${method}: нет ответа за ${timeoutMs} мс`)) }, timeoutMs)
      this.pending.set(id, { ok: (value) => { clearTimeout(timer); ok(value) }, fail: (error) => { clearTimeout(timer); fail(error) } })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'Ошибка выражения')
    return result.result?.value
  }
  close() { this.socket?.close() }
}

/** Сюжетный центр: первый выполненный пункт программы, иначе вход, иначе середина. */
function storyCenter(row) {
  const props = row.map?.props ?? []
  for (const requirement of row.requirements ?? []) {
    const found = props.find((prop) => requirement.asset_ids?.includes(prop.assetId))
    if (found) return { x: Math.floor(found.x), y: Math.floor(found.y), by: found.assetId }
  }
  for (const expected of row.expected_assets ?? []) {
    const found = props.find((prop) => prop.assetId === expected.asset_id)
    if (found) return { x: Math.floor(found.x), y: Math.floor(found.y), by: found.assetId }
  }
  return { x: Math.floor((row.map?.width ?? 2) / 2), y: Math.floor((row.map?.height ?? 2) / 2), by: 'middle' }
}

async function capture() {
  assert(values.input && values.out, 'capture требует --input и --out')
  const root = resolve(values.root)
  assert(existsSync(join(root, 'src/TacticalBoard3D.tsx')), `${root}: нет src/TacticalBoard3D.tsx`)
  assert(existsSync(join(root, 'node_modules/react')), `${root}: нет node_modules — выполните pnpm install в этом дереве`)
  const out = resolve(values.out)
  const views = values.views.split(',').filter(Boolean)
  for (const view of views) await mkdir(join(out, view), { recursive: true })
  const data = JSON.parse(await readFile(values.input, 'utf8'))
  const scenes = values.scenes?.split(',').filter(Boolean)
  const seeds = values.seeds?.split(',').filter(Boolean)
  const jobs = new Map()
  for (const row of data.results ?? data) {
    if (!row.map || (scenes && !scenes.includes(row.scene_id)) || (seeds && !seeds.includes(row.seed))) continue
    const name = `${row.scene_id}-${row.seed}`
    assert.match(name, /^[a-zA-Z0-9_-]+$/u)
    jobs.set(name, { name, raw: row.map, center: storyCenter(row), theme: row.map.theme ?? '' })
  }
  assert(jobs.size > 0, 'Во входе нет подходящих карт')

  // Vite берётся из дерева стенда, а клиентские модули — из --root.
  const { createServer } = await import('vite')
  const { default: react } = await import('@vitejs/plugin-react')
  const page = join(toolsDir, 'story-map-compare-page.tsx').replaceAll('\\', '/')
  let current = { dir: out }
  const standPlugin = {
    name: 'story-map-compare',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://127.0.0.1')
        try {
          if (req.method === 'GET' && url.pathname === '/__stand/index.html') {
            const html = await server.transformIndexHtml(req.url, `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Стенд карт</title></head><body><div id="root"></div><script type="module" src="/@fs/${page.replace(/^\//u, '')}"></script></body></html>`)
            res.setHeader('content-type', 'text/html; charset=utf-8')
            return res.end(html)
          }
          if (req.method === 'GET' && url.pathname.startsWith('/__stand/job/')) {
            const job = jobs.get(decodeURIComponent(url.pathname.slice('/__stand/job/'.length)))
            if (!job) return res.writeHead(404).end()
            res.setHeader('content-type', 'application/json')
            return res.end(JSON.stringify(job))
          }
          if (req.method === 'POST' && url.pathname.startsWith('/__stand/frame/')) {
            const name = decodeURIComponent(url.pathname.slice('/__stand/frame/'.length))
            assert.match(name, /^[a-zA-Z0-9_-]+\.png$/u)
            const chunks = []
            for await (const chunk of req) chunks.push(chunk)
            const body = Buffer.concat(chunks)
            assert.equal(body.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${name}: не PNG`)
            await writeFile(join(current.dir, name), body)
            return res.end('ok')
          }
        } catch (error) {
          res.writeHead(500).end(String(error?.message ?? error))
          return
        }
        next()
      })
    },
  }
  const port = Number(values.port)
  const server = await createServer({
    root, configFile: false, logLevel: 'warn', clearScreen: false, publicDir: join(root, 'public'),
    plugins: [react(), standPlugin],
    resolve: { dedupe: ['react', 'react-dom', 'three'] },
    // Без поиска зависимостей на лету: иначе Vite перезагружает страницу посреди кадра.
    optimizeDeps: { noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client'] },
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false, fs: { strict: false, allow: [root, ownRoot] } },
  })
  await server.listen()
  const origin = `http://127.0.0.1:${port}`
  console.log(`Vite стенда: ${origin}, клиент из ${root}`)

  const records = []
  let browser = null
  let client = null
  const inflight = new Set()
  const pageErrors = []
  let lastWait = null
  let lastNetwork = Date.now()
  const recentUrls = []
  // Сессия Chrome пересоздаётся после сбоя: зависшая вкладка (сбой GPU) не
  // переносит состояние на следующую карту.
  const openBrowser = async () => {
    if (browser) await browser.close()
    inflight.clear()
    browser = await launchChrome({ gpu: !values.software || views.includes('3d') })
    client = browser.client
    client.on('Runtime.exceptionThrown', ({ exceptionDetails }) => pageErrors.push(exceptionDetails?.exception?.description ?? exceptionDetails?.text))
    client.on('Runtime.consoleAPICalled', ({ type, args }) => {
      if (type === 'error') pageErrors.push(args.map((arg) => arg.value ?? arg.description ?? '').join(' '))
    })
    client.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') pageErrors.push(entry.text + ' ' + (entry.url ?? '')) })
    // Тишина сети считается только по запросам к Vite стенда: антивирус может
    // встраивать в страницу свой скрипт, который опрашивает сервер каждые 2 с.
    client.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (!request?.url?.startsWith(origin)) return
      inflight.add(requestId); lastNetwork = Date.now()
      recentUrls.push(request?.url?.slice(-80)); if (recentUrls.length > 6) recentUrls.shift()
    })
    for (const event of ['Network.loadingFinished', 'Network.loadingFailed']) {
      client.on(event, ({ requestId }) => { if (inflight.delete(requestId)) lastNetwork = Date.now() })
    }
    await client.send('Page.enable')
    await client.send('Network.enable')
    await client.send('Runtime.enable')
    await client.send('Log.enable')
    await client.send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 1, mobile: false })
    await client.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try { localStorage.setItem('skazanie-3d-quality', ${JSON.stringify(values.quality)}) } catch {}`,
    })
  }
  try {
    await openBrowser()
    const timeout = Number(values['timeout-ms'])
    let patienceNow = 1
    const waitFor = async (predicate, label) => {
      for (const deadline = Date.now() + timeout * patienceNow; Date.now() < deadline;) {
        const state = await client.evaluate('JSON.parse(JSON.stringify(window.__stand ?? null))').catch(() => null)
        if (state?.phase === 'error') throw new Error(`${label}: ${state.error}`)
        if (await Promise.resolve().then(() => predicate(state)).catch(() => false)) return state
        await sleep(200)
      }
      throw new Error(`${label}: таймаут ${timeout * patienceNow} мс ${JSON.stringify(lastWait)}\n${pageErrors.slice(-8).join('\n')}`)
    }
    // Запрос, о конце которого Chrome не сообщил, не держит кадр вечно: после
    // 8 с полной тишины сети он считается брошенным.
    const networkIdle = (ms) => Date.now() - lastNetwork >= (inflight.size === 0 ? ms : Math.max(ms, 8000))
    const canvasInfo = () => client.evaluate(`(() => { const c = document.querySelector('.board3d-canvas'); return c ? { ...c.dataset } : null })()`)
    const shoot = async (file) => {
      const { data } = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
      await writeFile(file, Buffer.from(data, 'base64'))
    }
    const shootJob = async (job, view, patience) => {
        const started = Date.now()
        patienceNow = patience
        current = { dir: join(out, view) }
        await client.send('Page.navigate', { url: `${origin}/__stand/index.html?view=${view}&job=${encodeURIComponent(job.name)}` })
        await sleep(300)
        if (view === '2d') {
          const state = await waitFor((state) => state?.phase === 'done', `${job.name} 2D`)
          records.push({ name: job.name, view, ms: Date.now() - started, center: job.center, ...state.info })
        } else {
          await waitFor(async (state) => {
            if (state?.phase !== 'mounted') return false
            const info = await canvasInfo()
            lastWait = { frames: info?.frames, modelPending: info?.modelPending, inflight: inflight.size, quiet: Date.now() - lastNetwork, recentUrls }
            // modelPending в DOM обновляется только при непрерывной отрисовке и в простое
            // застывает, поэтому готовность — по тишине сети (модели и фактуры — запросы).
            return Number(info?.frames) > 0 && networkIdle(2000) && Date.now() - started > 4000
          }, `${job.name} 3D`)
          const info = await canvasInfo()
          if (SOFTWARE_RENDERER.test(info?.gpu ?? '') && !values.software) {
            throw new Error(`Программный рендер «${info.gpu}». Для сравнительного прогона — --software`)
          }
          await client.evaluate('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))')
          await sleep(400)
          await shoot(join(out, view, `${job.name}.png`))
          await client.evaluate(`(() => {
            window.__stand.closeUp()
            const canvas = document.querySelector('.board3d-canvas')
            const legacyZoom = document.querySelector('button[aria-label="Приблизить карту"]')
            for (let step = 0; step < ${Number(values['zoom-steps'])}; step++) {
              if (legacyZoom) legacyZoom.click()
              else canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }))
            }
          })()`)
          await sleep(500)
          await waitFor(async () => networkIdle(1200), `${job.name} 3D крупно`)
          await client.evaluate('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))')
          await sleep(400)
          await shoot(join(out, view, `${job.name}-close.png`))
          records.push({ name: job.name, view, ms: Date.now() - started, center: job.center, gpu: info.gpu, quality: info.quality,
            darkness: info.darkness, drawCalls: Number(info.drawCalls), triangles: Number(info.triangles) })
        }
        console.log(`${job.name} ${view}: ${((Date.now() - started) / 1000).toFixed(1)} с`)
    }
    // Первая карта ждёт дольше: Vite в это время впервые собирает модули клиента.
    let first = true
    for (const job of jobs.values()) {
      for (const view of views) {
        try {
          await shootJob(job, view, first ? 3 : 1)
        } catch (error) {
          if (/Программный рендер/u.test(error.message)) throw error
          console.warn(`${job.name} ${view}: повтор в новом Chrome — ${error.message.split('\n').slice(0, 4).join(' | ')}`)
          await openBrowser()
          try {
            await shootJob(job, view, 2)
          } catch (retryError) {
            // Одна упавшая карта не отменяет остальные: она — в отчёте.
            const lines = retryError.message.split(/\r?\n/u)
            console.warn(`${job.name} ${view}: ОТКАЗ — ${lines.slice(0, 4).join(' | ')}`)
            records.push({ name: job.name, view, failed: lines[0] })
            await openBrowser()
          }
        }
        first = false
      }
    }
  } finally {
    await browser?.close()
    await server.close()
  }
  // Досъёмка части сцен дополняет прежний отчёт, а не затирает его.
  const reportPath = join(out, 'capture.json')
  const previous = existsSync(reportPath) ? JSON.parse(await readFile(reportPath, 'utf8')).records ?? [] : []
  const fresh = new Set(records.map((record) => `${record.name}:${record.view}`))
  const merged = [...previous.filter((record) => !fresh.has(`${record.name}:${record.view}`)), ...records]
  await writeFile(reportPath, JSON.stringify({ input: resolve(values.input), root, records: merged }, null, 2) + '\n')
  const failed = records.filter((record) => record.failed).length
  console.log(`Готово: ${records.length - failed} кадров в ${out}${failed ? `, отказов: ${failed}` : ''}`)
}

// ---------------------------------------------------------------- листы

const SHEET_PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#1b1a17"><script type="module">
const job = await (await fetch('./job')).json()
const load = (src) => new Promise((ok, fail) => { const image = new Image(); image.onload = () => ok(image); image.onerror = () => fail(new Error(src)); image.src = src })
const cells = await Promise.all(job.cells.map(async (cell) => ({ ...cell, images: await Promise.all(cell.files.map(load)) })))
const gap = 16, pad = 24, title = 44, caption = 34
const width = job.width
const columnWidth = Math.floor((width - pad * 2 - gap * (cells.length - 1)) / cells.length)
// Высота ряда: самый высокий кадр колонки, вписанный по ширине; ряды друг под другом.
const rows = Math.max(...cells.map((cell) => cell.images.length))
const rowHeights = Array.from({ length: rows }, (_, row) => Math.max(...cells.map((cell) => {
  const image = cell.images[row] ?? cell.images[0]
  return Math.round(image.naturalHeight * Math.min(1, columnWidth / image.naturalWidth, 1100 / image.naturalHeight))
})))
const height = pad + title + caption + rowHeights.reduce((a, b) => a + b, 0) + gap * (rows - 1) + pad
const canvas = document.createElement('canvas')
canvas.width = width; canvas.height = height
const context = canvas.getContext('2d')
context.fillStyle = '#1b1a17'; context.fillRect(0, 0, width, height)
context.fillStyle = '#efe4cf'; context.font = '600 30px system-ui, sans-serif'; context.textBaseline = 'top'
context.fillText(job.title, pad, pad)
cells.forEach((cell, index) => {
  const x = pad + index * (columnWidth + gap)
  context.fillStyle = '#d9c9a8'; context.font = '500 22px system-ui, sans-serif'
  context.fillText(cell.label, x, pad + title)
  let y = pad + title + caption
  cell.images.forEach((image, row) => {
    const scale = Math.min(1, columnWidth / image.naturalWidth, rowHeights[row] / image.naturalHeight)
    const w = Math.round(image.naturalWidth * scale), h = Math.round(image.naturalHeight * scale)
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, x + Math.floor((columnWidth - w) / 2), y, w, h)
    y += rowHeights[row] + gap
  })
})
const blob = await new Promise((ok) => canvas.toBlob(ok, job.type, .92))
await fetch('./sheet', { method: 'POST', body: blob })
</script>`

async function sheets() {
  assert(values.before && values.out, 'sheets требует --before и --out')
  const before = resolve(values.before)
  const after = values.after ? resolve(values.after) : null
  const out = resolve(values.out)
  await mkdir(out, { recursive: true })
  const type = values.format === 'webp' ? 'image/webp' : 'image/png'
  const references = join(ownRoot, 'docs/evidence/story-maps/references')
  const sheetJobs = []
  for (const view of ['2d', '3d']) {
    const dir = join(before, view)
    if (!existsSync(dir)) continue
    for (const file of (await readdir(dir)).filter((name) => /\.png$/u.test(name) && !name.endsWith('-close.png')).sort()) {
      const name = basename(file, '.png')
      const scene = name.replace(/-[^-]+$/u, '')
      const seed = name.slice(scene.length + 1)
      const cells = []
      const reference = REFERENCES[scene]
      if (reference) cells.push({ label: reference[1], files: [join(references, reference[0])] })
      const side = (root, label) => {
        const full = join(root, view, `${name}.png`), close = join(root, view, `${name}-close.png`)
        if (existsSync(full)) cells.push({ label, files: [full, ...(existsSync(close) ? [close] : [])] })
      }
      side(before, values['before-label'])
      if (after) side(after, values['after-label'])
      sheetJobs.push({ out: join(out, `${name}-${view}.${values.format === 'webp' ? 'webp' : 'png'}`),
        job: { title: `${scene} · сид ${seed} · ${view.toUpperCase()}`, width: Number(values.width), type, cells } })
    }
  }
  assert(sheetJobs.length, `В ${before} нет кадров 2d/ или 3d/`)
  let current = null
  const files = new Map()
  const done = new Map()
  const server = createHttpServer(async (req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    if (path === '/sheet.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(SHEET_PAGE) }
    if (path === '/job') {
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ ...current.job, cells: current.job.cells.map((cell) => ({ ...cell, files: cell.files.map((file) => {
        const key = `/file/${files.size}${extname(file)}`
        files.set(key, file)
        return key
      }) })) }))
    }
    if (path.startsWith('/file/') && files.has(path)) {
      res.setHeader('content-type', path.endsWith('.webp') ? 'image/webp' : 'image/png')
      return res.end(readFileSync(files.get(path)))
    }
    if (path === '/sheet' && req.method === 'POST') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      await writeFile(current.out, Buffer.concat(chunks))
      res.end('ok')
      return done.get(current.out)?.()
    }
    res.writeHead(404).end()
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const browser = await launchChrome({ gpu: false })
  try {
    await browser.client.send('Page.enable')
    for (const sheet of sheetJobs) {
      current = sheet
      const finished = new Promise((ok, fail) => { done.set(sheet.out, ok); setTimeout(() => fail(new Error(`Лист ${sheet.out}: таймаут`)), 60_000) })
      await browser.client.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/sheet.html?${Date.now()}` })
      await finished
      console.log(sheet.out)
    }
  } finally {
    await browser.close()
    server.close()
  }
}

if (command === 'capture') await capture()
else await sheets()
