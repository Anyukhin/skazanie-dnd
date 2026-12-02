#!/usr/bin/env node

/**
 * Браузерная проверка живой комнаты GFX‑2.
 *
 * Запускает один изолированный Rust-сервер, один Vite и два независимых
 * headless Chrome с разными профилями и cookie. Второй профиль получает
 * prefers-reduced-motion. В отчёт попадают только публичные версии комнаты,
 * actor id и PNG-кадры окна.
 */

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { freePort } from '../test/free-port.mjs'
import {
  createCampaign,
  addPlayer,
  sendCommand,
  setupAdmin,
  startTestServer,
} from '../test/kit/http.mjs'
import { materializeCatalogItem } from '../test/kit/fixtures.mjs'
import { initialState, LIVE_COMMANDS, LIVE_DICE, roomProjection } from './gfx2-live-combat.mjs'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))
const DEFAULT_OUT = join(ROOT, 'tmp', 'gfx2-live-browser')
const CAMPAIGN = 'GFX2-LIVE-BROWSER'
const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

function arg(name, fallback = '') {
  const index = process.argv.indexOf(name)
  return index < 0 ? fallback : String(process.argv[index + 1] ?? fallback)
}

function chromePath(explicit) {
  if (explicit && existsSync(explicit)) return explicit
  return [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean).find(existsSync) ?? null
}

async function waitFor(url, predicate, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok && (!predicate || predicate(await response.json()))) return
    } catch { /* process is still starting */ }
    await sleep(100)
  }
  throw new Error(`Таймаут запуска ${url}`)
}

async function waitHttp(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch { /* Vite is still starting */ }
    await sleep(100)
  }
  throw new Error(`Таймаут HTTP ${url}`)
}

async function launchChrome(executable, reducedMotion) {
  const port = await freePort()
  const profile = mkdtempSync(join(tmpdir(), 'skazanie-gfx2-browser-'))
  const process = spawn(executable, [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update',
    '--disable-features=Translate,OptimizationHints', '--enable-gpu',
    '--use-angle=d3d11', '--force-device-scale-factor=1', '--window-size=1440,900',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true })
  const endpoint = `http://127.0.0.1:${port}`
  await waitFor(`${endpoint}/json/version`, (value) => Boolean(value?.webSocketDebuggerUrl))
  return { endpoint, process, profile, reducedMotion }
}

async function newTarget(endpoint) {
  const response = await fetch(`${endpoint}/json/new?about:blank`, { method: 'PUT' })
  if (response.ok) return response.json()
  const pages = await (await fetch(`${endpoint}/json/list`)).json()
  const page = pages.find((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl)
  if (!page) throw new Error('CDP не вернул страницу')
  return page
}

class CdpClient {
  constructor(url) {
    this.url = url
    this.nextId = 1
    this.pending = new Map()
  }

  async connect() {
    this.socket = new WebSocket(this.url)
    await new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => reject(new Error('Таймаут CDP WebSocket')), 10_000)
      this.socket.addEventListener('open', () => { clearTimeout(timer); resolvePromise() }, { once: true })
      this.socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Ошибка CDP WebSocket')) }, { once: true })
    })
    this.socket.addEventListener('message', (event) => {
      let message
      try { message = JSON.parse(String(event.data)) } catch { return }
      const pending = message.id ? this.pending.get(message.id) : null
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message || 'CDP error'))
      else pending.resolve(message.result)
    })
  }

  command(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.command('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Ошибка JS в браузере')
    return result.result?.value
  }

  close() {
    for (const pending of this.pending.values()) pending.reject(new Error('CDP closed'))
    this.pending.clear()
    this.socket?.close()
  }
}

async function browserPage(browser, client, cookie, url) {
  await client.command('Network.enable')
  await client.command('Page.enable')
  await client.command('Runtime.enable')
  await client.command('Network.setCookie', {
    name: cookie.split('=', 1)[0],
    value: cookie.slice(cookie.indexOf('=') + 1),
    url,
    path: '/',
  })
  if (browser.reducedMotion) {
    await client.command('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
  }
  await client.command('Page.addScriptToEvaluateOnNewDocument', {
    source: "localStorage.setItem('skazanie-board-view', '3d')",
  })
  await client.command('Page.navigate', { url })
  await waitForBrowser(client, `fetch('/api/auth/me').then((response) => response.ok)`, 'auth')
  await waitForBrowser(client, `fetch('/api/rooms/${CAMPAIGN}').then((response) => response.ok)`, 'room')
  try {
    await waitForBrowser(client, `Boolean(document.querySelector('canvas.board3d-canvas'))`, '3d-canvas', 120_000)
  } catch (error) {
    await client.command('Page.reload', { ignoreCache: true })
    await waitForBrowser(client, `Boolean(document.querySelector('canvas.board3d-canvas'))`, '3d-canvas-reload', 120_000)
  }
  await waitForBrowser(client, `(() => { const canvas = document.querySelector('canvas.board3d-canvas'); return Boolean(canvas && canvas.width > 0 && canvas.height > 0 && Number(canvas.dataset.frames || 0) > 0) })()`, '3d-ready', 120_000)
  return client.evaluate(`(() => {
    const canvases = [...document.querySelectorAll('canvas')]
    const canvas = canvases.find((entry) => entry.classList.contains('board3d-canvas')) ?? canvases[0]
    return {
      canvas: Boolean(canvas), board3dCanvas: canvases.some((entry) => entry.classList.contains('board3d-canvas')),
      canvases: canvases.map((entry) => ({ className: entry.className, width: entry.width, height: entry.height })),
      width: canvas?.width ?? 0, height: canvas?.height ?? 0,
      gpu: canvas?.dataset?.gpu ?? '',
      frames: Number(canvas?.dataset?.frames ?? 0),
      fps: Number(canvas?.dataset?.fps ?? 0),
      renderMs: Number(canvas?.dataset?.renderMs ?? 0),
      queueLength: Number(canvas?.dataset?.queueLength ?? 0),
      ready: Boolean(canvas && canvas.width > 0 && canvas.height > 0 && Number(canvas.dataset.frames ?? 0) > 0),
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      viewStorage: localStorage.getItem('skazanie-board-view'),
      url: location.href,
      bodyText: document.body.innerText.slice(0, 600),
    }
  })()`)
}

async function waitForBrowser(client, expression, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await client.evaluate(expression)) return
    } catch { /* React and the route are still loading */ }
    await sleep(100)
  }
  throw new Error(`Браузер не достиг состояния «${label}»`)
}

async function capture(client, path) {
  const result = await client.command('Page.captureScreenshot', { format: 'png', fromSurface: true })
  writeFileSync(path, Buffer.from(result.data, 'base64'))
}

async function stopBrowser(browser) {
  if (browser.process.exitCode == null) {
    browser.process.kill()
    await Promise.race([
      new Promise((resolvePromise) => browser.process.once('exit', resolvePromise)),
      sleep(2_000),
    ])
  }
  try {
    rmSync(browser.profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  } catch { /* Chrome may still release one cache file after the report */ }
}

async function publicBrowserIdentity(client) {
  return client.evaluate(`fetch('/api/auth/me').then((response) => response.json()).then((body) => ({
    authenticated: Boolean(body?.user?.id), userId: body?.user?.id ?? null,
  }))`)
}

function publicRoom(client) {
  return client.evaluate(`fetch('/api/rooms/${CAMPAIGN}').then((response) => response.json()).then((body) => ({
    version: body?.version ?? null,
    activeActor: body?.state?.mechanics?.combat?.initiative?.[body?.state?.mechanics?.combat?.active_index]?.actor_id ?? null,
    activeEffects: Array.isArray(body?.state?.mechanics?.active_effects) ? body.state.mechanics.active_effects.length : 0,
    conditionActors: Object.keys(body?.state?.mechanics?.conditions ?? {}),
  }))`)
}

async function main() {
  const binary = resolve(arg('--server-bin', process.env.SKAZANIE_RUST_SERVER_BIN ?? ''))
  if (!existsSync(binary)) throw new Error(`Не найден Rust-бинарь: ${binary}`)
  process.env.SKAZANIE_RUST_SERVER_BIN = binary
  const out = resolve(arg('--out', DEFAULT_OUT))
  if (process.argv.includes('--dry-run')) {
    console.log(JSON.stringify({
      status: 'ready', binary, out, campaign: CAMPAIGN,
      sessions: ['player-a', 'player-b-reduced-motion'],
      reducedMotion: 'Emulation.setEmulatedMedia(prefers-reduced-motion=reduce)',
      screenshots: 'initial plus three public command states per session',
    }, null, 2))
    return
  }
  mkdirSync(out, { recursive: true })
  const cleanups = []
  const context = { after(callback) { cleanups.push(callback) } }
  const server = await startTestServer(context, {
    storagePrefix: 'skazanie-gfx2-browser-', setupToken: 'gfx2-browser-setup', dice: LIVE_DICE,
    env: { DND_COMBAT_TURN_TIMEOUT_MS: '3600000' },
  })
  let vite
  let viteOutput = ''
  const browsers = []
  const clients = []
  try {
    const admin = await setupAdmin(server, { name: 'GFX‑2 browser master', email: 'gfx2-browser-admin@example.test', password: 'gfx2-browser-admin-password' })
    const state = initialState()
    state.sessionCode = CAMPAIGN
    state.campaign = 'GFX‑2 браузерный бой'
    state.players.find((actor) => actor.id === 'hero-b').inventory = [
      await materializeCatalogItem('srd_5_2_1:component-pouch', { id: 'component-pouch', quantity: 1 }),
    ]
    await createCampaign(admin.client, { code: CAMPAIGN, name: state.campaign, state })
    const playerA = await addPlayer(server, admin.client, CAMPAIGN, {
      heroIds: ['hero-a'], name: 'GFX‑2 browser A', email: 'gfx2-browser-a@example.test', password: 'gfx2-browser-a-password',
    })
    const playerB = await addPlayer(server, admin.client, CAMPAIGN, {
      heroIds: ['hero-b'], name: 'GFX‑2 browser B', email: 'gfx2-browser-b@example.test', password: 'gfx2-browser-b-password',
    })
    const httpOnly = process.argv.includes('--http-only')
    const httpReport = {
      schema: 'skazanie-gfx2-live-browser-http/v1',
      publicOnly: true,
      server: { port: server.port, storageIsolated: true, modelProvider: 'none' },
      sessions: ['player-a', 'player-b-reduced-motion'],
      steps: [],
    }
    if (httpOnly) {
      const clientsByActor = { 'hero-a': playerA.client, 'hero-b': playerB.client }
      for (const [index, [name, actorId, command]] of LIVE_COMMANDS.entries()) {
        const response = await sendCommand(clientsByActor[actorId], CAMPAIGN, `gfx2-browser-http-${index + 1}`, command, { message: `GFX‑2 browser HTTP: ${name}` })
        const projections = await Promise.all([playerA.client, playerB.client].map(async (client) => roomProjection(await client.get(`/api/rooms/${CAMPAIGN}`))))
        httpReport.steps.push({ name, actorId, status: response.status, code: response.body?.code, error: response.body?.error, projections })
      }
      writeFileSync(join(out, 'report.json'), JSON.stringify(httpReport, null, 2) + '\n', 'utf8')
      console.log(JSON.stringify({ status: 'passed', out: join(out, 'report.json'), steps: httpReport.steps.length }, null, 2))
      return
    }

    const vitePort = Number(arg('--vite-port', await freePort()))
    vite = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
      cwd: ROOT,
      env: { ...process.env, AGENT_PORT: String(server.port) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    vite.stdout?.on('data', (chunk) => { viteOutput += String(chunk) })
    vite.stderr?.on('data', (chunk) => { viteOutput += String(chunk) })
    try {
      await waitHttp(`http://127.0.0.1:${vitePort}/`)
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : error}\n${viteOutput.slice(-4_000)}`)
    }
    const baseUrl = `http://127.0.0.1:${vitePort}`
    const browserExecutable = chromePath(arg('--browser', ''))
    if (!browserExecutable) throw new Error('Chrome/Edge не найден. Передайте --browser')
    browsers.push(await launchChrome(browserExecutable, false), await launchChrome(browserExecutable, true))
    for (const browser of browsers) {
      const target = await newTarget(browser.endpoint)
      const client = new CdpClient(target.webSocketDebuggerUrl)
      await client.connect()
      clients.push(client)
      browser.page = await browserPage(browser, client, browser.reducedMotion ? playerB.client.cookie : playerA.client.cookie, `${baseUrl}/?room=${CAMPAIGN}`)
    }
    const report = {
      schema: 'skazanie-gfx2-live-browser/v1',
      publicOnly: true,
      server: { port: server.port, storageIsolated: true, modelProvider: 'none' },
      vite: { port: vitePort },
      sessions: [],
      steps: [],
      skippedSetupCommands: [],
    }
    for (const [index, client] of clients.entries()) {
      report.sessions.push({
        label: index === 0 ? 'player-a' : 'player-b-reduced-motion',
        reducedMotion: index === 1,
        page: browsers[index].page,
        identity: await publicBrowserIdentity(client),
      })
      await capture(client, join(out, `${index === 0 ? 'player-a' : 'player-b-reduced-motion'}-initial.png`))
    }
    const initialRooms = await Promise.all(clients.map((browserClient) => publicRoom(browserClient)))
    const initialActor = initialRooms[0]?.activeActor
    const firstCommandIndex = LIVE_COMMANDS.findIndex(([, actorId]) => actorId === initialActor)
    if (firstCommandIndex < 0) throw new Error('Неожиданный activeActor перед браузерным сценарием: ' + initialActor)
    report.initialActiveActor = initialActor
    report.skippedSetupCommands = LIVE_COMMANDS.slice(0, firstCommandIndex).map(([name, actorId]) => ({ name, actorId }))
    const commands = LIVE_COMMANDS.slice(firstCommandIndex).map(([name, actorId, command]) => [
      name, actorId === 'hero-a' ? playerA.client : playerB.client, actorId, command,
    ])
    for (const [index, [name, client, actorId, command]] of commands.entries()) {
      const response = await sendCommand(client, CAMPAIGN, `gfx2-browser-${index + 1}`, command, { message: `GFX‑2 browser: ${name}` })
      if (response.status !== 200) throw new Error(name + ': HTTP ' + response.status + ' ' + (response.body?.code ?? ''))
      await sleep(700)
      const projections = await Promise.all(clients.map((browserClient) => publicRoom(browserClient)))
      if (new Set(projections.map((projection) => projection.version)).size !== 1
        || new Set(projections.map((projection) => projection.activeActor)).size !== 1) {
        throw new Error(name + ': проекции игроков расходятся')
      }
      for (const [index, browserClient] of clients.entries()) await capture(browserClient, join(out, `${name}-${index === 0 ? 'a' : 'b-reduced'}\.png`.replace('\\.', '.')))
      report.steps.push({ name, actorId, status: response.status, code: response.body?.code, error: response.body?.error, projections })
    }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
    console.log(JSON.stringify({ status: 'passed', out: join(out, 'report.json'), steps: report.steps.length, sessions: report.sessions.length }, null, 2))
  } finally {
    clients.forEach((client) => client.close())
    for (const browser of browsers) await stopBrowser(browser)
    vite?.kill()
    for (const callback of cleanups.reverse()) await callback()
  }
}

await main()
