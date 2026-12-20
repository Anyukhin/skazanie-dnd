// После сборки клиента и Rust с test-hooks задайте DND_DATA_DIR и SKAZANIE_RUST_SERVER_BIN.
// node eval/open-world-city-features.mjs --video
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { patrol, patrolStep } from '../tools/open-world/resident-patrol.ts'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { city, cityState } from '../test/shared-world-spell-fixture.mjs'
import { frame, clickChoice, openParty, press } from './open-world-errands.mjs'

const code = 'CITY-FEATURES'
const heroes = ['mirta', 'runa']
const hall = city + '-palace-0'
const output = resolve(REPO_ROOT, 'tmp/taste26/city-features', String(Date.now()))
await mkdir(output, { recursive: true })
console.log(output)
const size = { width: 1440, height: 900 }
const cleanup = [], errors = []
const snap = async (page, name) => {
  await page.screenshot(resolve(output, name + '.png'), { fullPage: false })
  console.log(name)
}
const inWorld = (page, selector, text = '') => page.waitFor((frame, selector, text) => {
  const d = document.querySelector(frame).contentDocument
  return [...d.querySelectorAll(selector)].some(b => b.getClientRects().length && b.innerText.includes(text))
}, { args: [frame, selector, text], label: selector + ' ' + text, timeoutMs: 18000 })
const stage = (page, name) => inWorld(page, '#world-inspection[data-stage=' + name + ']')
async function choose(page, selector, text) {
  await inWorld(page, selector, text)
  await clickChoice(page, selector, () => {})
}
const panel = (page, selector, text) => page.waitFor((selector, text) =>
  document.querySelector(selector)?.innerText.includes(text), { args: [selector, text], label: text, timeoutMs: 18000 })
async function button(page, text) {
  const selector = '.world-party-rail button:enabled'
  await page.waitFor((s, t) => [...document.querySelectorAll(s)].some(b => b.innerText.trim() === t),
    { args: [selector, text], label: text, timeoutMs: 15000 })
  const point = await page.evaluate((s, t) => {
    const b = [...document.querySelectorAll(s)].find(b => b.innerText.trim() === t)
    const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
    if (!b.contains(document.elementFromPoint(x, y))) throw Error('Кнопка перекрыта ' + t)
    return { x, y }
  }, selector, text)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  }
}

async function record(page, name = 'walk') {
  if (!process.argv.includes('--video')) return () => {}
  const frames = []
  const dir = resolve(output, name + '-frames')
  await mkdir(dir)
  const off = page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
    writeFileSync(resolve(dir, frames.length + '.jpg'), Buffer.from(data, 'base64'))
    frames.push(metadata.timestamp)
  })
  await page.command('Page.startScreencast', { format: 'jpeg', quality: 92 })
  return async () => {
    await page.command('Page.stopScreencast')
    off()
    assert.ok(frames.length > 1)
    writeFileSync(resolve(dir, 'walk.ffconcat'), 'ffconcat version 1.0\n' + frames.map((t, i) =>
      'file ' + i + '.jpg\nduration ' + Math.max(.001, (frames[i + 1] ?? t + .1) - t).toFixed(6)).join('\n'))
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'concat', '-i', 'walk.ffconcat',
      '-vf', 'fps=30', '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '17',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '../' + name + '.mp4'], { cwd: dir, windowsHide: true })
  }
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-city-features-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await cityState(code)
  state.worldMap = { currentLocationId: city, locations: [{ id: city, name: 'Штормберг', kind: 'city', x: 1104, y: 224 }], routes: [] }
  for (const [i, id] of heroes.entries()) {
    state.players[i].character = i ? 'Руна' : 'Мирта'
    state.mechanics.positions[id].world.z = i ? 217 : 206
  }
  await createCampaign(admin, { code, state })
  const clients = await Promise.all(heroes.map(async id => (await addPlayer(server, admin, code, { heroIds: [id] })).client))
  async function position(i, expected, tolerance = .25) {
    for (let attempt = 0; ; attempt++) {
      const room = expectStatus(await clients[i].get('/api/rooms/' + code)).state
      const p = room.mechanics.positions[heroes[i]].world
      assert.equal(p.location_id, city)
      if (Math.hypot(p.x - 1104, p.z - expected) <= tolerance) {
        console.log(heroes[i], p.x, p.z)
        return p
      }
      assert.ok(attempt < 30, heroes[i] + ' ' + JSON.stringify(p))
      await wait(300)
    }
  }

  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: size }, async ({ pages }) => {
    const [a, b] = pages
    try {
      for (const i of [1, 0]) {
        await pages[i].command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
        await openParty(pages[i], server.baseUrl, code, heroes[i], clients[i], errors)
      }
      await b.command('Page.bringToFront')
      const peer = '.world-party-member[data-own=false]'
      await b.waitForSelector(peer + ':enabled')
      await b.click(peer)
      await b.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 460 })
      await panel(b, '.world-follow-break', 'Догнать')
      await snap(b, '01-gap')
      await button(b, 'Догнать')
      await panel(b, '.world-follow-break', 'Идти следом')
      await snap(b, '02-caught')
      await button(b, 'Идти следом')
      await b.waitForSelector(peer + '[data-linked=true]')
      const stopped = await position(1, 207.65, .5)
      await snap(b, '03-follow')
      await press(b, 'g', 'KeyG', 71)
      await b.waitForSelector(peer + '[data-linked=false]')
      await position(0, 206)
      await a.command('Page.bringToFront')
      const finish = await record(a)
      await choose(a, '#inspect-world')
      await inWorld(a, '[data-filter=all][aria-pressed=true]')
      await wait(600)
      await snap(a, '04-all')
      await choose(a, '[data-filter=npc]')
      await inWorld(a, '[data-highlight=npc][data-id]')
      await wait(750)
      await snap(a, '05-people')
      await choose(a, '[data-filter=door]')
      const entrance = '[data-highlight=door][data-id="' + hall + '"]'
      await inWorld(a, entrance + '[aria-label="Вход · Ратуша Штормберга"]', 'Вход')
      await wait(700)
      await snap(a, '06-entrances')
      await choose(a, entrance)
      await stage(a, 'preview')
      await wait(1000)
      await snap(a, '07-preview')
      await choose(a, '#approach-start', 'Подойти')
      await stage(a, 'walking')
      await a.waitFor(frame => {
        const world = document.querySelector(frame).contentDocument.querySelector('#world')
        return +world.dataset.z < 205.8 && +world.dataset.z > 201.7 && !world.dataset.inside
      }, { args: [frame], timeoutMs: 4000, label: 'Промежуточный шаг' })
      await snap(a, '08-walking')
      await stage(a, 'ready')
      await inWorld(a, '#world[data-inside=""]')
      await position(0, 201.35)
      await wait(800)
      await snap(a, '09-porch')
      await choose(a, '#approach-action', 'Войти')
      await stage(a, 'entering')
      await inWorld(a, '#world[data-inside="' + hall + '"]')
      await position(0, 198.85)
      await wait(1200)
      await snap(a, '10-inside')
      await finish()
      await position(1, stopped.z, .5)

      await a.click('.world-party-rail button[aria-label="Место встречи"]')
      const place = 'select[aria-label="Место встречи"]'
      await a.waitForSelector(place)
      assert.equal(await a.evaluate(s => document.querySelector(s).value, place), hall)
      await snap(a, '11-place')
      await button(a, 'Позвать отряд')
      await panel(a, '.world-meeting', 'Ждём ответа')
      await b.command('Page.bringToFront')
      await panel(b, '.world-meeting', 'Мирта зовёт вас')
      await snap(b, '12-invite')
      await button(b, 'Не сейчас')
      await panel(b, '.world-meeting', 'Ваш ответ · Не сейчас')
      await a.command('Page.bringToFront')
      await panel(a, '.world-meeting', 'Руна · Не сейчас')
      await snap(a, '13-later')
      await b.command('Page.bringToFront')
      await button(b, 'Приду')
      await panel(b, '.world-meeting', 'Ваш ответ · Приду')
      await snap(b, '14-coming')
      await a.command('Page.bringToFront')
      await panel(a, '.world-meeting', 'Руна · Приду')
      await snap(a, '15-confirmed')
      await position(1, stopped.z, .5)
      await b.command('Page.bringToFront')
      await button(b, 'Идти к входу')
      await stage(b, 'walking')
      await stage(b, 'ready')
      await inWorld(b, '#world[data-inside=""]')
      await position(1, 201.35)
      await position(0, 198.85)
      await snap(b, '16-meeting')
      await press(b, 'Escape', 'Escape', 27)
      await inWorld(b, '#inspect-world[aria-pressed=false]')
      const back = { key: 's', code: 'KeyS', windowsVirtualKeyCode: 83 }
      await b.command('Input.dispatchKeyEvent', { type: 'keyDown', ...back })
      try {
        await b.waitFor(frame => +document.querySelector(frame).contentDocument.querySelector('#world').dataset.z > 205.9,
          { args: [frame], timeoutMs: 6000, label: 'Отойти от входа' })
      } finally {
        await b.command('Input.dispatchKeyEvent', { type: 'keyUp', ...back })
      }
      await position(1, 206, .8)
      const npc = hall + '-resident-11'
      const name = 'Печатница Хельга'
      const helga = '[data-highlight=npc][data-id="' + npc + '"]'
      const inspect = async () => {
        await choose(b, '#inspect-world')
        await choose(b, '[data-filter=npc]')
        await inWorld(b, helga, name)
        await inWorld(b, '[data-highlight=npc]:not([data-id="' + npc + '"])')
        await wait(500)
      }
      await inspect()
      await choose(b, helga)
      await stage(b, 'preview')
      await press(b, 'Escape', 'Escape', 27)
      await inWorld(b, '#inspect-world[aria-pressed=false]')
      await position(1, 206, .8)
      await inspect()
      // Выбираем Хельгу во время остановки у ратуши. Пока она идёт по улице,
      // за время подхода она успевает выйти из радиуса разговора.
      const residents = JSON.parse(readFileSync(new URL('../data/open-world-residents.json', import.meta.url))).residents
      const person = residents.find(p => p.id === npc)
      const route = person.route.map(({ x, z }, i) => [x, z, person.pause_ms[i] / 1000, 0])
      const path = patrol({ id: hall, x: 0, z: 0, yaw: 0 }, { route }, Number(npc.split('-').at(-1)))
      const before = Date.now()
      const clock = await fetch(server.baseUrl + '/api/health', { method: 'HEAD' })
      const serverTime = Number(clock.headers.get('x-server-time-ms'))
      assert.ok(clock.ok && serverTime > 0)
      const offset = serverTime - (before + Date.now()) / 2
      const timing = { serverTime, offset, roundTripMs: Date.now() - before, requests: [] }
      timing.browserHealth = await b.evaluate(frame => document.querySelector(frame).contentWindow.performance
        .getEntriesByType('resource').filter(r => new URL(r.name).pathname === '/api/health')
        .map(r => ({ requestStart: r.requestStart, duration: r.responseEnd - r.requestStart })), frame)
      const measure = () => {
        const now = Math.floor(Date.now() + offset)
        const at = { x: 0, z: 0, yaw: 0 }
        patrolStep(at, path, now)
        return { now, phase: (now + path.offset) % path.period, x: at.x, z: at.z }
      }
      const save = () => writeFileSync(resolve(output, 'timing.json'), JSON.stringify(timing, null, 2))
      const phase = measure().phase
      if (phase > 120) await wait(path.period - phase)
      timing.selection = measure()
      save()
      const requests = new Map(), responses = new Map()
      b.on('Network.requestWillBeSent', ({ requestId, request }) => {
        if (!new URL(request.url).pathname.endsWith('/world-dialogue') || request.method !== 'POST') return
        const body = JSON.parse(request.postData)
        if (body.resident_id !== npc) return
        const action = body.action || 'question'
        requests.set(requestId, action)
        timing.requests.push({ action, ...measure() })
        save()
      })
      b.on('Network.loadingFinished', ({ requestId }) => {
        if (!requests.has(requestId)) return
        const action = requests.get(requestId)
        responses.set(action, b.command('Network.getResponseBody', { requestId }).then(r => JSON.parse(r.body || '{}')).catch(() => null))
      })
      b.on('Network.responseReceived', ({ response }) => {
        if (new URL(response.url).pathname.endsWith('/world-dialogue')) console.log('Разговор', response.status)
      })
      const finishTalk = await record(b, 'conversation')
      await snap(b, '17-residents')
      await choose(b, helga)
      await stage(b, 'preview')
      await inWorld(b, '#world-inspection output', name)
      await snap(b, '18-selected')
      timing.approach = measure()
      await choose(b, '#approach-start', 'Подойти')
      await stage(b, 'walking')
      await stage(b, 'ready')
      timing.ready = measure()
      await snap(b, '19-ready')
      await stage(b, 'preview')
      await inWorld(b, '#world-inspection output', name)
      await inWorld(b, '#approach-start', 'Подойти')
      await snap(b, '19b-again')
      const nextStop = path.legs[0].rest + path.legs[0].walk
      const remaining = nextStop - measure().phase
      if (remaining > 0) await wait(remaining)
      assert.deepEqual(timing.requests, [])
      timing.secondApproach = measure()
      save()
      await choose(b, '#approach-start', 'Подойти')
      await stage(b, 'walking')
      await stage(b, 'ready')
      timing.secondReady = measure()
      const readyFrame = snap(b, '19c-returned')
      await choose(b, '#approach-action', 'Говорить')
      await readyFrame
      const startDeadline = Date.now() + 12000
      while (!responses.has('begin') && Date.now() < startDeadline) await wait(60)
      const begin = await responses.get('begin')
      timing.begin = begin
      timing.hero = expectStatus(await clients[1].get('/api/rooms/' + code)).state.mechanics.positions.runa.world
      save()
      console.log('Начало разговора', timing)
      assert.equal(begin?.id, npc)
      await inWorld(b, 'body[data-speaking="' + npc + '"] #world-conversation h2', name)
      await inWorld(b, '.world-choice:enabled')
      const pause = async () => expectStatus(await clients[1].get('/api/rooms/' + code)).state.worldResidentPauses?.find(p => p.id === npc)
      const held = await pause()
      assert.equal(held?.id, npc)
      assert.equal(held.expiresAt - held.heldAt, 75000)
      await wait(2700)
      assert.deepEqual(await pause(), held)
      await snap(b, '20-helga')
      await choose(b, '.world-choice[data-dialogue-option=world-intro]:enabled')
      await inWorld(b, '.world-choice:enabled')
      await b.waitFor((frame, name) => {
        const d = document.querySelector(frame).contentDocument
        return d.querySelector('.cinematic-quote')?.innerText.includes(name) ||
          d.querySelector('.world-say [role=status]')?.innerText.includes('Не удалось')
      }, { args: [frame, name], label: 'Ответ Хельги или причина отказа' })
      const reply = await b.evaluate(frame => document.querySelector(frame).contentDocument.querySelector('.cinematic-quote').innerText, frame)
      await wait(1100)
      await snap(b, reply.includes(name) ? '21-reply' : '21-refused')
      await press(b, 'Escape', 'Escape', 27)
      await b.waitFor(frame => {
        const d = document.querySelector(frame).contentDocument
        return !d.body.dataset.speaking && !d.querySelector('#world-conversation')
      }, { args: [frame], label: 'Закрыть разговор' })
      await b.waitForSelector('.open-world-party[data-combat=false]')
      await wait(500)
      await snap(b, '22-exit')
      assert.equal(await pause(), undefined)
      await choose(b, '#inspect-world')
      await choose(b, '[data-filter=npc]')
      await inWorld(b, helga)
      const marker = await b.evaluate((frame, selector) => {
        const rect = document.querySelector(frame).contentDocument.querySelector(selector).getBoundingClientRect()
        return [rect.x, rect.y]
      }, frame, helga)
      await b.waitFor((frame, selector, start) => {
        const rect = document.querySelector(frame).contentDocument.querySelector(selector)?.getBoundingClientRect()
        return rect && Math.hypot(rect.x - start[0], rect.y - start[1]) > 25
      }, { args: [frame, helga, marker], timeoutMs: 18000, label: 'Хельга вернулась на маршрут' })
      await snap(b, '23-patrol')
      await finishTalk()
      const answer = await responses.get('question')
      console.log('Ответ сервера', answer?.reply, [...responses.keys()])
      assert.deepEqual(await responses.get('begin'), held)
      assert.equal(answer?.reply, reply)
      assert.equal(answer.pause.heldAt, held.heldAt)
      assert.ok(answer.pause.expiresAt > held.expiresAt)
      assert.deepEqual(timing.requests.map(r => r.action), ['begin', 'question', 'end'])
      assert.ok(reply.includes(name), 'Хельга должна представиться в ответ на вопрос')
      await position(0, 198.85)
      assert.deepEqual(errors, [])
    } catch (error) {
      for (const [i, page] of pages.entries()) {
        console.log(await page.evaluate(frame => {
          const d = document.querySelector(frame)?.contentDocument
          return [document.querySelector('.world-party-rail')?.innerText, d?.querySelector('#world')?.dataset,
            d?.querySelector('#world-inspection')?.innerText, d?.querySelector('.world-highlights')?.innerText]
        }, frame).catch(() => null))
        await snap(page, 'error-' + heroes[i]).catch(() => {})
      }
      console.log(errors.slice(0, 2))
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
