#!/usr/bin/env node

/**
 * Съёмка 3D-стенда через Chrome DevTools Protocol.
 *
 * Стенд предоставляет API `window.graphicsLab.setQuery`, `ready` и `stats`,
 * поэтому скрипт не дублирует состояние React и остаётся воспроизводимым.
 * Для проверки аппаратного рендера Chrome запускается в изолированном профиле
 * с ANGLE D3D11. Сравнительный программный прогон требует `--software`.
 */

import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'

import { decodePng, encodePng } from './png-codec.mjs'

const VIEWPORT = Object.freeze({ width: 1920, height: 1080, deviceScaleFactor: 1 })
const DEFAULT_FIGURE_CLIP = Object.freeze({ x: 760, y: 306, width: 400, height: 400 })
const DEFAULT_SPELL_CLIP = Object.freeze({ x: 230, y: 110, width: 1460, height: 840 })
const DEFAULT_FIGURE_POSES = Object.freeze(['idle', 'walk', 'attack', 'hit', 'death', 'cast'])
const DEFAULT_SPELL_PHASES = Object.freeze(['windup', 'flight', 'impact', 'aftermath'])
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render|warp|fallback/iu

function fail(message, code = 1) {
  const error = new Error(message)
  error.exitCode = code
  throw error
}

function parseArgs(argv) {
  const options = {
    url: 'http://127.0.0.1:54380/src/graphics-lab.html',
    out: resolve('tmp', 'graphics-lab-captures'),
    manifest: null, spellsFile: null, recompose: null, figures: [], spells: [], poses: [...DEFAULT_FIGURE_POSES], phases: [...DEFAULT_SPELL_PHASES],
    benchmark: false, software: false, cdp: null, browser: null, port: null,
    timeoutMs: 30_000, warmupMs: 3_000, minFrames: 240, sampleMs: 250, durationMs: 3_000, columns: null, figureColumns: 6, spellColumns: 4,
    figureClip: { ...DEFAULT_FIGURE_CLIP }, spellClip: { ...DEFAULT_SPELL_CLIP }, figureSheetScale: 1, spellSheetScale: .5, sheetGutter: 8,
  }
  const value = (index, name) => {
    const result = argv[index + 1]
    if (!result || result.startsWith('-')) fail(`Для ${name} нужно значение`)
    return result
  }
  const list = (raw) => raw.split(',').map((item) => item.trim()).filter(Boolean)
  const size = (raw, name, defaults) => {
    const match = /^([1-9]\d*)x([1-9]\d*)$/u.exec(raw)
    if (!match) fail(`${name} должен быть в формате WIDTHxHEIGHT`)
    return { x: defaults.x, y: defaults.y, width: Number(match[1]), height: Number(match[2]) }
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--url') options.url = value(index++, arg)
    else if (arg === '--out') options.out = resolve(value(index++, arg))
    else if (arg === '--manifest' || arg === '--input') options.manifest = resolve(value(index++, arg))
    else if (arg === '--spells-file') options.spellsFile = resolve(value(index++, arg))
    else if (arg === '--recompose') options.recompose = resolve(value(index++, arg))
    else if (arg === '--figures' || arg === '--figure') options.figures.push(...list(value(index++, arg)))
    else if (arg === '--spells' || arg === '--spell') options.spells.push(...list(value(index++, arg)))
    else if (arg === '--poses') options.poses = list(value(index++, arg))
    else if (arg === '--phases') options.phases = list(value(index++, arg))
    else if (arg === '--benchmark') options.benchmark = true
    else if (arg === '--software' || arg === '--allow-software') options.software = true
    else if (arg === '--cdp') options.cdp = value(index++, arg)
    else if (arg === '--browser') options.browser = value(index++, arg)
    else if (arg === '--port') options.port = Number(value(index++, arg))
    else if (arg === '--timeout-ms') options.timeoutMs = Number(value(index++, arg))
    else if (arg === '--warmup-ms') options.warmupMs = Number(value(index++, arg))
    else if (arg === '--min-frames') options.minFrames = Number(value(index++, arg))
    else if (arg === '--sample-ms') options.sampleMs = Number(value(index++, arg))
    else if (arg === '--duration-ms') options.durationMs = Number(value(index++, arg))
    else if (arg === '--columns') options.columns = Number(value(index++, arg))
    else if (arg === '--figure-columns') options.figureColumns = Number(value(index++, arg))
    else if (arg === '--spell-columns') options.spellColumns = Number(value(index++, arg))
    else if (arg === '--figure-sheet-scale') options.figureSheetScale = Number(value(index++, arg))
    else if (arg === '--spell-sheet-scale') options.spellSheetScale = Number(value(index++, arg))
    else if (arg === '--sheet-gutter') options.sheetGutter = Number(value(index++, arg))
    else if (arg === '--figure-clip') options.figureClip = size(value(index++, arg), arg, options.figureClip)
    else if (arg === '--spell-clip') options.spellClip = size(value(index++, arg), arg, options.spellClip)
    else if (arg === '--help' || arg === '-h') {
      console.log(`Использование: node tools/capture-graphics-lab.mjs [параметры]

  --url URL              адрес стенда, по умолчанию локальный Vite на 54380
  --manifest FILE        JSON { figures: [], spells: [] }, см. ниже
  --spells-file FILE     JSON-массив приоритетных id заклинаний
  --figures a,b          фигуры; можно повторять --figure
  --spells a,b           заклинания; можно повторять --spell
  --poses a,b            позы, по умолчанию idle,walk,attack,hit,death,cast
  --phases a,b           фазы, по умолчанию windup,flight,impact,aftermath
  --benchmark            снять сцену из 12 фигур и один fireball
  --warmup-ms N          прогрев benchmark, по умолчанию 3000
  --min-frames N         минимум кадров после прогрева, по умолчанию 240
  --out DIR              каталог PNG и JSON
  --cdp URL              существующий CDP endpoint, например http://127.0.0.1:9222
  --browser FILE         Chrome/Edge для отдельного headless процесса
  --software             разрешить SwiftShader для сравнительного прогона
  --figure-clip WxH      размер листа фигуры, по умолчанию 400x400 в x=760,y=306
  --spell-clip WxH       размер листа эффекта, по умолчанию 1460x840 в x=230,y=110
  --figure-columns N     позы в одной строке листа, по умолчанию 6
  --spell-columns N      фазы в одной строке листа, по умолчанию 4
  --figure-sheet-scale N масштаб фигур на листе, по умолчанию 1
  --spell-sheet-scale N  масштаб эффектов на листе, по умолчанию 0.5
  --sheet-gutter N       промежуток между ячейками, по умолчанию 8 пикселей
  --recompose DIR        пересобрать листы из уже снятых PNG без браузера

Фигура в манифесте: { "slug": "wolf", "poses": ["idle", "walk"] }
Заклинание: { "id": "fireball", "phases": ["windup", "impact"] }
`)
      process.exit(0)
    } else fail(`Неизвестный параметр ${arg}`)
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 1) fail('--timeout-ms должен быть положительным')
  if (!Number.isFinite(options.warmupMs) || options.warmupMs < 0) fail('--warmup-ms должен быть неотрицательным')
  if (!Number.isInteger(options.minFrames) || options.minFrames < 0) fail('--min-frames должен быть неотрицательным целым')
  if (!Number.isFinite(options.sampleMs) || options.sampleMs < 1) fail('--sample-ms должен быть положительным')
  if (!Number.isFinite(options.durationMs) || options.durationMs < 1) fail('--duration-ms должен быть положительным')
  if (options.columns != null && (!Number.isInteger(options.columns) || options.columns < 1)) fail('--columns должен быть положительным целым')
  if (!Number.isInteger(options.figureColumns) || options.figureColumns < 1) fail('--figure-columns должен быть положительным целым')
  if (!Number.isInteger(options.spellColumns) || options.spellColumns < 1) fail('--spell-columns должен быть положительным целым')
  if (!Number.isFinite(options.figureSheetScale) || options.figureSheetScale <= 0) fail('--figure-sheet-scale должен быть положительным')
  if (!Number.isFinite(options.spellSheetScale) || options.spellSheetScale <= 0) fail('--spell-sheet-scale должен быть положительным')
  if (!Number.isInteger(options.sheetGutter) || options.sheetGutter < 0) fail('--sheet-gutter должен быть неотрицательным целым')
  if (options.columns != null) options.figureColumns = options.spellColumns = options.columns
  return options
}

function readManifest(options) {
  const entries = options.manifest ? JSON.parse(readFileSync(options.manifest, 'utf8')) : {}
  const figureRows = Array.isArray(entries.figures) ? entries.figures : []
  const spellFileRows = options.spellsFile ? JSON.parse(readFileSync(options.spellsFile, 'utf8')) : []
  const spellRows = Array.isArray(entries.spells) ? entries.spells : Array.isArray(spellFileRows) ? spellFileRows : []
  const row = (value, kind, defaults) => {
    const key = kind === 'figure' ? 'slug' : 'id'
    const phases = kind === 'figure' ? 'poses' : 'phases'
    if (typeof value === 'string') return { [key]: value, [phases]: [...defaults] }
    if (!value || typeof value !== 'object') return null
    return { ...value, [phases]: Array.isArray(value[phases]) ? value[phases] : [...defaults] }
  }
  const figures = [...figureRows, ...options.figures].map((entry) => row(entry, 'figure', options.poses)).filter((entry) => entry?.slug)
  const spells = [...spellRows, ...options.spells].map((entry) => row(entry, 'spell', options.phases)).filter((entry) => entry?.id)
  return { figures, spells }
}

function safeName(value) {
  return String(value).trim().replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^-+|-+$/gu, '') || 'capture'
}

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

async function fetchJson(url, init) {
  const response = await fetch(url, init)
  if (!response.ok) fail(`CDP endpoint ${url} ответил HTTP ${response.status}`)
  return response.json()
}

async function findFreePort() {
  const server = createServer()
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolvePromise)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise((resolvePromise) => server.close(resolvePromise))
  return port
}

async function endpointIsReady(endpoint) {
  try {
    await fetchJson(`${endpoint}/json/version`)
    return true
  } catch {
    return false
  }
}

function browserPath(explicit) {
  if (explicit) return explicit
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean)
  return candidates.find(existsSync) ?? null
}

async function launchBrowser(options) {
  const supplied = options.cdp?.replace(/\/$/u, '')
  if (supplied && await endpointIsReady(supplied)) return { endpoint: supplied, process: null, profile: null }
  if (supplied) fail(`Не удалось подключиться к CDP ${supplied}`)
  const executable = browserPath(options.browser)
  if (!executable) fail('Не найден Chrome или Edge. Передайте --browser FILE или --cdp URL')
  const port = options.port || await findFreePort()
  const profile = mkdtempSync(join(tmpdir(), 'skazanie-graphics-lab-'))
  const args = [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-features=Translate,OptimizationHints', '--enable-gpu',
    '--use-angle=d3d11', '--force-device-scale-factor=1', `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
  ]
  const child = spawn(executable, args, { stdio: 'ignore', windowsHide: true })
  const endpoint = `http://127.0.0.1:${port}`
  const deadline = Date.now() + options.timeoutMs
  let startError
  child.once('error', error => { startError = error })
  try {
    while (Date.now() < deadline) {
      if (startError) throw startError
      if (child.exitCode != null) fail(`Браузер завершился с кодом ${child.exitCode}`)
      if (await endpointIsReady(endpoint)) return { endpoint, process: child, profile }
      await sleep(100)
    }
    fail(`CDP не запустился за ${options.timeoutMs} мс`)
  } catch (error) {
    child.kill()
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
    throw error
  }
}

async function createTarget(endpoint) {
  for (const method of ['PUT', 'GET']) {
    try {
      const response = await fetch(`${endpoint}/json/new?about:blank`, { method })
      if (response.ok) return await response.json()
    } catch {
      // Разные версии Chrome поддерживают разные методы /json/new.
    }
  }
  const pages = await fetchJson(`${endpoint}/json/list`)
  const page = pages.find((target) => target.type === 'page' && target.webSocketDebuggerUrl)
  if (!page) fail('В CDP нет страницы для стенда')
  return page
}

class CdpClient {
  constructor(url) {
    this.url = url
    this.nextId = 1
    this.pending = new Map()
    this.socket = null
  }

  async connect() {
    this.socket = new WebSocket(this.url)
    await new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => reject(new Error('Таймаут WebSocket CDP')), 10_000)
      this.socket.addEventListener('open', () => { clearTimeout(timer); resolvePromise() }, { once: true })
      this.socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Ошибка WebSocket CDP')) }, { once: true })
    })
    this.socket.addEventListener('message', (event) => {
      let message
      try { message = JSON.parse(String(event.data)) } catch { return }
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (message.error) pending.reject(new Error(message.error.message || 'Ошибка CDP'))
        else pending.resolve(message.result)
      }
    })
  }

  command(method, params = {}) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP WebSocket закрыт'))
    const id = this.nextId++
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Ошибка выражения в стенде')
    return result.result?.value
  }

  close() {
    for (const pending of this.pending.values()) pending.reject(new Error('CDP закрыт'))
    this.pending.clear()
    this.socket?.close()
  }
}

async function waitFor(client, expression, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await client.evaluate(expression)) return
    } catch {
      // Страница ещё загружается. Следующая попытка даст ей время.
    }
    await sleep(100)
  }
  fail(`Стенд не достиг состояния «${label}» за ${timeoutMs} мс`)
}

function queryFor(kind, value, phase) {
  return new URLSearchParams(kind === 'figure'
    ? { figure: value, pose: phase, at: '0.42', capture: '1' }
    : { spell: value, phase, capture: '1' }).toString()
}

async function setQuery(client, query, timeoutMs) {
  const literal = JSON.stringify(query)
  await client.evaluate(`window.graphicsLab.setQuery(${literal})`)
  await waitFor(client, `Boolean(window.graphicsLab && window.graphicsLab.ready && window.graphicsLab.ready())`, timeoutMs, query)
  await client.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
}

async function pageStats(client) {
  return client.evaluate(`(() => {
    const value = window.graphicsLab?.stats?.()
    const stats = value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : {}
    const canvas = [...document.querySelectorAll('canvas')].find((node) => node.classList.contains('board3d-canvas')) || document.querySelector('canvas')
    const rect = canvas?.getBoundingClientRect()
    return {
      ...stats,
      canvas: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
      viewport: { width: window.innerWidth, height: window.innerHeight, deviceScaleFactor: window.devicePixelRatio },
    }
  })()`)
}

function numberValue(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function relativeFile(outDir, file) {
  return relative(outDir, file).replaceAll('\\', '/')
}

function compactStats(stats) {
  return {
    gpu: stats?.gpu || '',
    drawCalls: numberValue(stats?.drawCalls),
    triangles: numberValue(stats?.triangles),
    renderMs: numberValue(stats?.renderMs),
    renderP95Ms: numberValue(stats?.renderP95Ms),
    frameP95Ms: numberValue(stats?.frameP95Ms),
    frames: numberValue(stats?.frames),
    fps: numberValue(stats?.fps),
    labActors: numberValue(stats?.labActors),
    labCue: stats?.labCue || '',
    labEffects: stats?.labEffects === true || stats?.labEffects === 'true',
    labErrors: stats?.labErrors || '',
    width: numberValue(stats?.width),
    height: numberValue(stats?.height),
    deviceScaleFactor: numberValue(stats?.viewport?.deviceScaleFactor ?? stats?.pixelRatio),
  }
}

function validateStats(stats, kind, label) {
  const errors = String(stats?.labErrors || '').trim()
  if (errors) fail(`${label}: graphicsLab.labErrors=${errors}`)
  const actors = numberValue(stats?.labActors)
  if (kind !== 'empty' && !(actors > 0)) fail(`${label}: стенд сообщил labActors=${stats?.labActors ?? ''}`)
  if (kind === 'spell') {
    if (!String(stats?.labCue || '').trim()) fail(`${label}: у заклинания нет labCue`)
    if (!(stats?.labEffects === true || stats?.labEffects === 'true')) fail(`${label}: 3D-эффект не создан (labEffects=${stats?.labEffects ?? ''})`)
  }
  return stats
}

function canvasClip(stats, requested) {
  const viewportWidth = numberValue(stats?.viewport?.width) || VIEWPORT.width
  const viewportHeight = numberValue(stats?.viewport?.height) || VIEWPORT.height
  const canvas = stats?.canvas
  const centerX = numberValue(canvas?.x) != null ? Number(canvas.x) + Number(canvas.width || 0) / 2 : viewportWidth / 2
  const centerY = numberValue(canvas?.y) != null ? Number(canvas.y) + Number(canvas.height || 0) / 2 : viewportHeight / 2
  const width = Math.min(requested.width, viewportWidth)
  const height = Math.min(requested.height, viewportHeight)
  const requestedX = numberValue(requested.x)
  const requestedY = numberValue(requested.y)
  return {
    x: Math.max(0, Math.min(viewportWidth - width, requestedX ?? centerX - width / 2)),
    y: Math.max(0, Math.min(viewportHeight - height, requestedY ?? centerY - height / 2)),
    width, height, scale: 1,
  }
}

async function capture(client, requestedClip) {
  const stats = await pageStats(client)
  const clip = canvasClip(stats, requestedClip)
  const result = await client.command('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false, clip })
  return { png: Buffer.from(result.data, 'base64'), stats, clip }
}

function statsSnapshot(stats, query, label, file, clip, outDir) {
  return { query, label, file: relativeFile(outDir, file), clip, stats, capturedAt: new Date().toISOString() }
}

function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null
}

function percentile(values, rank = 0.95) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor((sorted.length - 1) * rank)] : null
}

function softwareRenderer(value) {
  return SOFTWARE_RENDERER.test(String(value || ''))
}

function assertHardware(stats, softwareAllowed) {
  const gpu = stats?.gpu || stats?.renderer || stats?.webglRenderer || ''
  if (!gpu) fail('Стенд не сообщил GPU в graphicsLab.stats()', 2)
  if (softwareRenderer(gpu) && !softwareAllowed) fail(`Обнаружен программный рендерер «${gpu}». Для сравнительного прогона передайте --software`, 2)
  return gpu
}

function composeSheet(groups, columns, cellWidth, cellHeight, gutter = 0) {
  const rows = Math.max(1, groups.length)
  const width = columns * cellWidth + Math.max(0, columns - 1) * gutter
  const height = rows * cellHeight + Math.max(0, rows - 1) * gutter
  const data = new Uint8Array(width * height * 4)
  for (let rowIndex = 0; rowIndex < groups.length; rowIndex += 1) {
    const group = groups[rowIndex]
    for (let columnIndex = 0; columnIndex < Math.min(columns, group.cells.length); columnIndex += 1) {
      const image = decodePng(group.cells[columnIndex].png)
      const tileX = columnIndex * (cellWidth + gutter)
      const tileY = rowIndex * (cellHeight + gutter)
      const scale = Math.min(cellWidth / image.width, cellHeight / image.height)
      const drawWidth = Math.max(1, Math.floor(image.width * scale))
      const drawHeight = Math.max(1, Math.floor(image.height * scale))
      const offsetX = tileX + Math.floor((cellWidth - drawWidth) / 2)
      const offsetY = tileY + Math.floor((cellHeight - drawHeight) / 2)
      for (let y = 0; y < drawHeight; y += 1) {
        const sourceY = Math.min(image.height - 1, Math.floor(y / scale))
        for (let x = 0; x < drawWidth; x += 1) {
          const sourceX = Math.min(image.width - 1, Math.floor(x / scale))
          const source = (sourceY * image.width + sourceX) * 4
          const target = ((offsetY + y) * width + offsetX + x) * 4
          data[target] = image.data[source]
          data[target + 1] = image.data[source + 1]
          data[target + 2] = image.data[source + 2]
          data[target + 3] = image.data[source + 3]
        }
      }
    }
  }
  return encodePng({ width, height, data })
}

function writeSheetPages(groups, prefix, columns, clip, outDir, displayScale, gutter) {
  if (groups.some(group => group.cells.length > columns)) fail(`Для ${prefix} нужно больше колонок`)
  const maxRows = 8
  const cellWidth = Math.max(1, Math.round(clip.width * displayScale))
  const cellHeight = Math.max(1, Math.round(clip.height * displayScale))
  const pages = []
  const pageCount = Math.max(1, Math.ceil(groups.length / maxRows))
  for (let start = 0; start < groups.length; start += maxRows) {
    const pageGroups = groups.slice(start, start + maxRows)
    const pageIndex = pages.length
    const file = pageCount === 1 ? `${prefix}.png` : `${prefix}-${String(pageIndex + 1).padStart(2, '0')}.png`
    writeFileSync(join(outDir, file), composeSheet(pageGroups, columns, cellWidth, cellHeight, gutter))
    pages.push({
      file,
      bytes: statSync(join(outDir, file)).size,
      displayScale, gutter, cell: { width: cellWidth, height: cellHeight },
      rows: pageGroups.map((group) => ({ id: group.id, ...(group.label ? { label: group.label } : {}), columns: group.cells.map((cell) => cell.label.split(':').at(-1)) })),
    })
  }
  return { columns, clip, displayScale, gutter, maxRows, pages }
}

async function captureEntry(client, options, kind, id, phase, outDir, rows) {
  const query = queryFor(kind, id, phase)
  await setQuery(client, query, options.timeoutMs)
  const result = await capture(client, kind === 'figure' ? options.figureClip : options.spellClip)
  const file = join(outDir, `${safeName(kind)}-${safeName(id)}-${safeName(phase)}.png`)
  writeFileSync(file, result.png)
  validateStats(result.stats, kind, `${kind}:${id}:${phase}`)
  rows.push(statsSnapshot(result.stats, query, `${kind}:${id}:${phase}`, file, result.clip, outDir))
  return { png: result.png, label: `${kind}:${id}:${phase}`, file }
}

async function captureBenchmark(client, options, outDir, rows) {
  const baselines = []
  for (const baseline of [
    { name: 'empty', query: new URLSearchParams({ empty: '1', capture: '1' }).toString(), clip: VIEWPORT },
    { name: 'hero', query: new URLSearchParams({ figure: 'model:hero-male', capture: '1' }).toString(), clip: options.figureClip },
  ]) {
    await setQuery(client, baseline.query, options.timeoutMs)
    const result = await capture(client, baseline.clip)
    const file = join(outDir, `baseline-${baseline.name}.png`)
    writeFileSync(file, result.png)
    validateStats(result.stats, baseline.name === 'empty' ? 'empty' : 'figure', `baseline:${baseline.name}`)
    rows.push(statsSnapshot(result.stats, baseline.query, `baseline:${baseline.name}`, file, result.clip, outDir))
    baselines.push({ ...baseline, file, stats: result.stats })
  }
  const query = new URLSearchParams({ benchmark: '1', capture: '1' }).toString()
  await setQuery(client, query, options.timeoutMs)
  const warmupBefore = await pageStats(client)
  const warmupFrameStart = numberValue(warmupBefore?.frames) || 0
  const warmupDeadline = Date.now() + options.timeoutMs + options.warmupMs
  const warmupStarted = Date.now()
  let warmupStats = await pageStats(client)
  while (Date.now() < warmupDeadline && (Date.now() - warmupStarted < options.warmupMs || (numberValue(warmupStats?.frames) || 0) - warmupFrameStart < options.minFrames)) {
    await sleep(options.sampleMs)
    warmupStats = await pageStats(client)
  }
  const warmupCompletedMs = Date.now() - warmupStarted
  const warmupFrames = (numberValue(warmupStats?.frames) || 0) - warmupFrameStart
  if (warmupCompletedMs < options.warmupMs || warmupFrames < options.minFrames) {
    fail(`benchmark не прогрелся: ${warmupFrames} кадров за ${warmupCompletedMs} мс`)
  }
  const samples = []
  const deadline = Date.now() + options.durationMs
  while (Date.now() < deadline) {
    samples.push(await pageStats(client))
    await sleep(options.sampleMs)
  }
  const result = await capture(client, VIEWPORT)
  const file = join(outDir, 'benchmark.png')
  writeFileSync(file, result.png)
  const last = samples.at(-1) || result.stats
  const gpu = assertHardware(last, false)
  const numeric = (key) => samples.map((sample) => numberValue(sample?.[key])).filter((value) => value != null)
  validateStats(last, 'benchmark', 'benchmark')
  if (numberValue(last?.labActors) !== 12) fail(`benchmark ожидал 12 фигур, получил ${last?.labActors ?? ''}`)
  if (String(last?.labCue || '') !== 'burst') fail(`benchmark ожидал labCue=burst, получил ${last?.labCue ?? ''}`)
  if (!(last?.labEffects === true || last?.labEffects === 'true')) fail('benchmark не создал 3D-эффект')
  const benchmark = {
    query, file: relativeFile(outDir, file), gpu, softwareRenderer: softwareRenderer(gpu), viewport: last.viewport,
    warmupMs: warmupCompletedMs, warmupFrames, minFrames: options.minFrames,
    baseline: baselines.map(({ name, query: baselineQuery, file: baselineFile, stats }) => ({ name, query: baselineQuery, file: relativeFile(outDir, baselineFile), stats: compactStats(stats) })),
    sampleMs: options.sampleMs, durationMs: options.durationMs, sampleCount: samples.length,
    drawCalls: { median: median(numeric('drawCalls')), p95: percentile(numeric('drawCalls')) },
    triangles: { median: median(numeric('triangles')), p95: percentile(numeric('triangles')) },
    renderMs: { median: median(numeric('renderMs')), p95: percentile(numeric('renderMs')) },
    frameP95Ms: { median: median(numeric('frameP95Ms')), p95: percentile(numeric('frameP95Ms')) },
    samples: samples.map((sample) => compactStats(sample)),
  }
  writeFileSync(join(outDir, 'benchmark.json'), `${JSON.stringify(benchmark, null, 2)}\n`)
  rows.push(statsSnapshot(result.stats, query, 'benchmark', file, result.clip, outDir))
  return { png: result.png, label: 'benchmark', file }
}

function recompose(outDir, options) {
  const capturesPath = join(outDir, 'captures.json')
  const captures = JSON.parse(readFileSync(capturesPath, 'utf8'))
  const rows = Array.isArray(captures.captures) ? captures.captures : []
  const captureMap = new Map(rows.map((row) => [row.label, row]))
  const groups = (entries, kind, phaseKey) => (Array.isArray(entries) ? entries : []).map((entry) => {
    const id = kind === 'figure' ? entry.slug : entry.id
    const phases = Array.isArray(entry[phaseKey]) ? entry[phaseKey] : []
    return {
      id, label: entry.label, cells: phases.map((phase) => {
        const label = `${kind}:${id}:${phase}`
        const row = captureMap.get(label)
        if (!row) fail(`В captures.json нет кадра ${label}`)
        return { label, png: readFileSync(join(outDir, row.file)) }
      }),
    }
  })
  const figureGroups = groups(captures.figures, 'figure', 'poses')
  const spellGroups = groups(captures.spells, 'spell', 'phases')
  const sheets = {
    figures: figureGroups.length ? writeSheetPages(figureGroups, 'figures-sheet', options.figureColumns, captures.sheets?.figures?.clip ?? DEFAULT_FIGURE_CLIP, outDir, options.figureSheetScale, options.sheetGutter) : null,
    spells: spellGroups.length ? writeSheetPages(spellGroups, 'spells-sheet', options.spellColumns, captures.sheets?.spells?.clip ?? DEFAULT_SPELL_CLIP, outDir, options.spellSheetScale, options.sheetGutter) : null,
  }
  writeFileSync(join(outDir, 'contact-index.json'), `${JSON.stringify({ viewport: captures.viewport || VIEWPORT, sheets }, null, 2)}\n`)
  writeFileSync(capturesPath, `${JSON.stringify({ ...captures, sheets }, null, 2)}\n`)
  console.log(`Пересобраны листы в ${outDir}`)
}

async function run(options) {
  const manifest = readManifest(options)
  if (!manifest.figures.length && !manifest.spells.length && !options.benchmark) fail('Нужен --manifest, --figures, --spells или --benchmark')
  mkdirSync(options.out, { recursive: true })
  const { endpoint, process: browser, profile } = await launchBrowser(options)
  let target = null
  let client = null
  const rows = []
  const figureGroups = []
  const spellGroups = []
  try {
    target = await createTarget(endpoint)
    client = new CdpClient(target.webSocketDebuggerUrl)
    await client.connect()
    await client.command('Page.enable')
    await client.command('Runtime.enable')
    await client.command('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, mobile: false })
    await client.command('Page.navigate', { url: options.url })
    await waitFor(client, 'document.readyState === "complete" && Boolean(window.graphicsLab)', options.timeoutMs, 'graphicsLab API')
    const hardware = await client.evaluate(`(() => {
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
      const ext = gl?.getExtension('WEBGL_debug_renderer_info')
      return gl ? String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL || gl.RENDERER)) : ''
    })()`)
    if (softwareRenderer(hardware) && (!options.software || options.benchmark)) fail(`Обнаружен программный WebGL рендерер «${hardware}». Benchmark требует аппаратный GPU, а для сравнительной картинки передайте --software`, 2)
    for (const figure of manifest.figures) {
      const group = { id: figure.slug, label: figure.label, cells: [] }
      for (const pose of figure.poses) group.cells.push(await captureEntry(client, options, 'figure', figure.slug, pose, options.out, rows))
      figureGroups.push(group)
    }
    for (const spell of manifest.spells) {
      const group = { id: spell.id, label: spell.label, cells: [] }
      for (const phase of spell.phases) group.cells.push(await captureEntry(client, options, 'spell', spell.id, phase, options.out, rows))
      spellGroups.push(group)
    }
    if (options.benchmark) await captureBenchmark(client, options, options.out, rows)
    const sheets = {
      figures: figureGroups.length ? writeSheetPages(figureGroups, 'figures-sheet', options.figureColumns, options.figureClip, options.out, options.figureSheetScale, options.sheetGutter) : null,
      spells: spellGroups.length ? writeSheetPages(spellGroups, 'spells-sheet', options.spellColumns, options.spellClip, options.out, options.spellSheetScale, options.sheetGutter) : null,
    }
    writeFileSync(join(options.out, 'contact-index.json'), `${JSON.stringify({ viewport: VIEWPORT, sheets }, null, 2)}\n`)
    writeFileSync(join(options.out, 'captures.json'), `${JSON.stringify({ url: options.url, viewport: VIEWPORT, hardware, softwareAllowed: options.software, figures: manifest.figures, spells: manifest.spells, sheets, captures: rows }, null, 2)}\n`)
    console.log(`Снято ${rows.length} кадров в ${options.out}`)
  } finally {
    if (browser && client) {
      await Promise.race([client.command('Browser.close').catch(() => {}), sleep(1000)])
    }
    client?.close()
    if (!browser && target?.id) {
      try { await fetch(`${endpoint}/json/close/${target.id}`) } catch { /* браузер мог завершиться */ }
    }
    if (browser && browser.exitCode == null && browser.signalCode == null) {
      browser.kill()
    }
    if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
}

try {
  const options = parseArgs(process.argv.slice(2))
  if (options.recompose) recompose(options.recompose, options)
  else await run(options)
} catch (error) {
  console.error(`Ошибка съёмки: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = error?.exitCode || 1
}
