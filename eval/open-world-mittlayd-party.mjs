// После сборки dist и сервера с test-hooks задайте SKAZANIE_RUST_SERVER_BIN.
// node eval/open-world-mittlayd-party.mjs [bread|ferry|cargo|willow] [--video] (запись рейса требует ffmpeg)
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { docks, haulDocks } from '../tools/open-world/ferry-trip.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { frame, openParty, clickChoice, press, waitForParty, walk } from './open-world-errands.mjs'

const output = resolve(REPO_ROOT, 'tmp/open-world/mitt/coop', String(Date.now()))
const actors = ['lada', 'gleb'], errors = [], report = [], cleanup = []
const location_id = 'astohan-mittlayd', bread = 'mill-bread', milling = 'last-milling'
const coords = ({ x, z }) => ({ x, z })
const south = coords(docks.south), north = coords(docks.north)
const video = process.argv.includes('--video')
const ferryTimeout = 180000
const front = page => page.command('Page.bringToFront')
const interact = page => press(page, 'e', 'KeyE', 69)
await mkdir(output, { recursive: true })
console.log(output)

async function capture(page, label) {
  await wait(450)
  const row = await page.evaluate(frame => {
    const w = document.querySelector(frame)?.contentWindow, doc = w?.document
    const { hero, heroes, errands } = w?.partyState ?? {}
    const { x, z, inside, ferry } = doc?.querySelector('#world')?.dataset ?? {}
    return { actor: hero?.id, x, z, inside, ferry, heroes: heroes?.map(({ id, x, z }) => ({ id, x, z })),
      errands, hint: doc?.querySelector('#hint')?.innerText, toast: doc?.querySelector('#toast')?.innerText,
      dialogue: doc?.querySelector('.cinematic-dialogue[open]')?.innerText, error: w?.partyError }
  }, frame)
  console.log(label, row.actor, row.x, row.z, row.hint, row.error)
  report.push({ label, ...row })
  await page.screenshot(resolve(output, label + '.png'), { fullPage: false })
  assert.ok(!row.error, row.error)
  return row
}

async function focus(page, target) {
  await front(page)
  const hints = new Set()
  for (let i = 0; i < 12; ++i) {
    await wait(220)
    const hint = await page.evaluate(frame => {
      const node = document.querySelector(frame).contentDocument.querySelector('#hint')
      return node.hidden ? '' : node.textContent
    }, frame)
    if (hint.includes(target)) return
    hints.add(hint)
    await press(page, 'Tab', 'Tab', 9)
  }
  throw Error('Нет цели «' + target + '». Доступны ' + [...hints].join(', '))
}

async function party(server, admin, name, starts, play) {
  const code = 'MITT-' + name.toUpperCase()
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: actors.map((id, i) => ({ id, character: i ? 'Глеб' : 'Лада', characterClass: 'fighter', speed: 30, level: 3, hp: 30, maxHp: 30, inventory: [] })) })
  delete state.ares_departure_required
  Object.assign(state.scene, { location_id, location: 'Митглайд' })
  state.mechanics.positions = Object.fromEntries(actors.map((id, i) => [id, {
    x: state.players[i].x ?? 3 + i, y: state.players[i].y ?? 3, world: { location_id, ...starts[i] },
  }]))
  await createCampaign(admin, { code, state })
  const clients = []
  for (const id of actors) clients.push((await addPlayer(server, admin, code, { heroIds: [id] })).client)
  const room = async i => expectStatus(await clients[i].get('/api/rooms/' + code)).state
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    const pages = actors.map((_, i) => browser.page(i))
    try {
      for (const i of [1, 0]) {
        await front(pages[i])
        if (video && name !== 'bread') await pages[i].command('Emulation.setDeviceMetricsOverride',
          { width: 1440, height: 810, deviceScaleFactor: 1, mobile: false })
        await openParty(pages[i], server.baseUrl, code, actors[i], clients[i], errors)
        await capture(pages[i], name + '-start-' + actors[i])
      }
      await play(pages, room)
      assert.deepEqual(errors, [])
    } catch (error) {
      errors.push(error.message)
      for (const [i, page] of pages.entries()) await capture(page, name + '-failed-' + actors[i]).catch(() => {})
      throw error
    }
  })
}

async function reload(page, actor) {
  await front(page)
  await page.command('Page.reload', { ignoreCache: true })
  await waitForParty(page, actor)
}

async function choose(page, choice, id = bread) {
  const selector = '.world-errand button[data-errand="' + id + '"][data-choice="' + choice + '"]:enabled'
  await page.waitFor((frame, selector) => !!document.querySelector(frame).contentDocument.querySelector(selector),
    { args: [frame, selector], label: choice, timeoutMs: 15000 })
  await clickChoice(page, selector, () => capture(page, choice))
}

async function balance(room) {
  const { platinum, gold, silver, copper } = (await room(1)).players.find(p => p.id === actors[1]).currency
  return platinum * 1000 + gold * 100 + silver * 10 + copper
}

async function bakery([mill, inn], room) {
  async function check(page, stage, label) {
    await front(page)
    await page.waitFor((frame, id, stage) => document.querySelector(frame).contentWindow.partyState.errands[id]?.stage === stage,
      { args: [frame, bread, stage], label, timeoutMs: 20000 })
    const { errands } = await capture(page, label)
    const order = errands[bread]
    assert.equal(order.done, stage === 4)
    if (stage > 0) assert.equal(order.actor_id, actors[stage <= 2 ? 0 : 1])
    if (stage > 0 && stage < 4) assert.equal(order.goods[['', 'grain', 'flour', 'bread'][stage]], 1)
    for (const i of [0, 1]) assert.deepEqual((await room(i)).stormberg_errands[bread], order)
  }
  await focus(mill, 'Герд')
  await interact(mill)
  await choose(mill, 'take-grain')
  await check(mill, 1, '01-grain')
  await press(mill, 'Escape', 'Escape', 27)
  await mill.waitFor(frame => !document.querySelector(frame).contentDocument.body.dataset.speaking, { args: [frame] })
  await walk(mill, [['x', 1042.8], ['z', 744.35]])
  await focus(mill, 'Жернов')
  await capture(mill, '02-stone')
  await interact(mill)
  await check(mill, 2, '03-flour')
  await check(inn, 2, '04-flour-at-inn')
  await focus(inn, 'Фема')
  await interact(inn)
  await choose(inn, 'accept', milling)
  await inn.waitFor((frame, id) => document.querySelector(frame).contentWindow.partyState.errands[id].stage === 1,
    { args: [frame, milling], label: 'Принят «Последний помол»' })
  await check(inn, 2, '04-both-active')
  await choose(inn, 'bake')
  await check(inn, 3, '05-bread')
  const before = await balance(room)
  await choose(inn, 'deliver')
  await check(inn, 4, '06-delivered')
  await reload(mill, actors[0])
  await check(mill, 4, '07-reloaded')
  assert.equal(await balance(room), before + 50)
  const orders = (await room(0)).stormberg_errands
  assert.equal(orders[milling].stage, 1)
  await returnToBoard(mill)
  await mill.waitFor(() => !document.querySelector('.open-world-party'))
  await mill.click('.rail-item[aria-label="Задачи"]')
  await mill.waitFor(rows => rows.every(e => Array.from(document.querySelectorAll('.quest-board .quest-card')).some(card =>
    card.querySelector('h3')?.textContent === e.title && card.querySelector('p')?.textContent === (e.done ? e.last_reply : e.hint)
    && card.querySelector('small')?.textContent === (e.done ? 'Завершено' : 'Этап ' + (e.stage + 1)) && card.getClientRects().length)),
  { args: [[orders[bread], orders[milling]]], label: 'Два поручения в журнале после обновления' })
  await mill.evaluate(title => Array.from(document.querySelectorAll('.quest-board h3')).find(h => h.textContent === title)
    .closest('.quest-column').scrollIntoView({ block: 'center' }), orders[bread].title)
  await wait(850)
  await mill.screenshot(resolve(output, '08-journal.png'), { fullPage: false })
}

// Записываем только видимые кадры игры с их исходными интервалами.
// Оба персонажа получают координаты от сервера, камера переключается клавишей G.
async function recordTrip(page, name) {
  const frames = []
  await mkdir(resolve(output, 'frames'))
  page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
    if (frames.length && metadata.timestamp - frames.at(-1).time < .03) return
    const file = 'frames/' + frames.length + '.jpg'
    writeFileSync(resolve(output, file), Buffer.from(data, 'base64'))
    frames.push({ file, time: metadata.timestamp })
  })
  await page.command('Page.startScreencast', { format: 'jpeg', quality: 92 })
  return async () => {
    await wait(1200)
    await page.command('Page.stopScreencast')
    assert.ok(frames.length > 1, 'Нет записи переправы')
    const timeline = frames.map(({ file, time }, i) => 'file ' + file + '\nduration ' +
      (i === frames.length - 1 ? .04 : Math.max(.001, frames[i + 1].time - time)).toFixed(6))
    await writeFile(resolve(output, name + '.ffconcat'), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n')
  }
}

async function encodeTrip(name) {
  await promisify(execFile)('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'concat', '-i', name + '.ffconcat',
    '-an', '-vf', 'fps=30', '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '17',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', name + '.mp4'], { cwd: output, windowsHide: true })
}

async function cargo([boat, inn], room) {
  const willow = process.argv.includes('willow'), route = willow ? 'willow' : 'cargo', end = willow ? 13 : 7
  const before = await balance(room)
  async function stage(page, n) {
    await page.waitFor((frame, id, n) => document.querySelector(frame).contentWindow.partyState.errands[id]?.stage === n,
      { args: [frame, milling, n], label: 'Дальний рейс, этап ' + n, timeoutMs: 20000 })
    const { errands } = await capture(page, route + '-' + n)
    const row = errands[milling]
    if (n >= 2) assert.equal(row.route, route)
    assert.equal(row.done, n === end)
    if (n === end - 1) assert.equal(row.receipt, route)
    for (const i of [0, 1]) assert.deepEqual((await room(i)).stormberg_errands[milling], row)
  }
  async function talk(page, name, choice, n) {
    await focus(page, name)
    await interact(page)
    await choose(page, choice, milling)
    await stage(page, n)
    await press(page, 'Escape', 'Escape', 27)
    await page.waitFor(frame => !document.querySelector(frame).contentDocument.body.dataset.speaking, { args: [frame] })
  }
  async function more(text, label) {
    await boat.waitFor((frame, text) => {
      const b = document.querySelector(frame).contentDocument.querySelector('#more:enabled')
      return b?.getClientRects().length && b.textContent.includes(text)
    }, { args: [frame, text], label: text, timeoutMs: 20000 })
    await clickChoice(boat, '#more', () => capture(boat, label))
  }
  async function sail(bank, n) {
    const target = coords(haulDocks[bank])
    await more({ downstream: 'Отправиться на Низовую пристань', upstream: 'Вернуться в Митглайд', willow: 'Отправиться в Ивовый Брод', portage: 'Вернуться к волоку' }[bank], bank + '-offer')
    await boat.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#world').dataset.ferry === 'sailing',
      { args: [frame], label: 'Грузовая лодка в пути', timeoutMs: ferryTimeout })
    await capture(boat, bank + '-sailing')
    await boat.waitFor((frame, { x, z }) => {
      const d = document.querySelector(frame).contentDocument.querySelector('#world').dataset
      return !d.ferry && Math.hypot(+d.x - x, +d.z - z) < .04
    }, { args: [frame, target], label: 'Высадка с грузовой лодки', timeoutMs: ferryTimeout })
    await stage(boat, n)
    assert.deepEqual((await room(1)).mechanics.positions.lada.world, { location_id, ...target })
  }

  await talk(inn, 'Фема', 'accept', 1)
  await talk(boat, 'Герд', route, 2)
  await press(boat, 'f', 'KeyF', 70)
  await boat.waitFor((frame, { x, z }) => {
    const d = document.querySelector(frame).contentDocument.querySelector('#world').dataset
    return d.mode === 'walk' && Math.hypot(+d.x - x, +d.z - z) <= 4.5
  }, { args: [frame, haulDocks.upstream], label: 'Дорога к грузовой пристани', timeoutMs: ferryTimeout })
  const stop = video ? await recordTrip(boat, route) : null
  await focus(boat, 'Грузовая пристань')
  await interact(boat)
  await sail('downstream', 3)
  await focus(boat, 'Низовая пристань')
  await interact(boat)
  if (willow) {
    async function select(text, label) {
      const selector = await boat.evaluate((frame, text) => {
        const doc = document.querySelector(frame).contentDocument
        const buttons = [...doc.querySelectorAll('#stock button')]
        const b = [doc.querySelector('#more'), ...buttons].find(b => b && !b.disabled && b.getClientRects().length &&
          (b.dataset.choice === text || b.textContent.includes(text)))
        if (!b) throw Error(text + ' — ' + doc.querySelector('#read').innerText)
        return b.id === 'more' ? '#more' : '#stock button:nth-of-type(' + (buttons.indexOf(b) + 1) + ')'
      }, frame, text)
      await clickChoice(boat, selector, () => capture(boat, label))
    }
    async function advance(choice, n) {
      await select('willow-' + choice, choice)
      await stage(boat, n)
    }
    async function follow(name, label, guide = true) {
      if (guide) await select('Показать путь', label + '-guide')
      await press(boat, 'f', 'KeyF', 70)
      await boat.waitFor((frame, name) => {
        const doc = document.querySelector(frame).contentDocument
        const hint = doc.querySelector('#hint')
        return doc.querySelector('#world').dataset.mode === 'walk' && !hint.hidden && hint.textContent.includes(name)
      }, { args: [frame, name], label: name, timeoutMs: 65000 })
      await capture(boat, label)
      await interact(boat)
      await wait(600)
    }
    await advance('waybill', 4)
    await follow('Волок', 'bridge')
    await sail('willow', 5)
    await follow('Стол Ренаты', 'renata', false)
    await advance('contest', 6)
    await follow('Весы', 'scales')
    await select('Свериться с накладной', 'weights')
    await wait(400)
    assert.match(await boat.evaluate(frame => document.querySelector(frame).contentDocument.querySelector('#words').innerText, frame), /три зарубки/)
    await advance('three', 7)
    await follow('Стол Ренаты', 'renata-back')
    await advance('load', 8)
    await follow('Ивовый Брод', 'willow-pier')
    await sail('portage', 9)
    await follow('Низовая пристань', 'bridge-back', false)
    await advance('transfer', 10)
  } else {
    await more('Передать рожь', 'exchange')
    await stage(boat, 4)
  }
  await sail('upstream', end - 2)
  await stop?.()
  await front(inn)
  await walk(inn, [['x', 1065.35], ['z', 735.3]])
  await talk(inn, 'Йост', willow ? 'willow-receipt' : 'collect-cargo', end - 1)
  await walk(inn, [['x', 1063.7], ['z', 734.85]])
  await talk(inn, 'Фема', willow ? 'willow-redeem' : 'redeem-cargo', end)
  await reload(boat, actors[0])
  assert.equal(await balance(room), before + (willow ? 150 : 80))
  assert.equal((await capture(boat, route + '-reload')).errands[milling].done, true)
}

async function crossing([page, other], room) {
  await front(page)
  assert.deepEqual((await room(0)).mechanics.positions.lada.world, { location_id, ...south })
  const stop = video ? await recordTrip(page, 'north') : null
  await press(page, 'g', 'KeyG', 71)
  await page.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#high').getAttribute('aria-pressed') === 'true',
    { args: [frame], label: 'Общий план реки' })
  await wait(1400)
  await capture(page, 'river-overview')
  await press(page, 'g', 'KeyG', 71)
  await wait(1100)
  const observer = (await room(1)).mechanics.positions.gleb.world
  for (const [bank, target] of [['north', north], ['south', south]]) {
    await focus(page, 'Паром')
    await interact(page)
    await page.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#world').dataset.ferry === 'sailing',
      { args: [frame], label: 'Паром в пути', timeoutMs: ferryTimeout })
    await capture(page, bank + '-sailing')
    await page.waitFor((frame, from, to) => {
      const d = document.querySelector(frame).contentDocument.querySelector('#world').dataset
      const length = Math.hypot(to.x - from.x, to.z - from.z)
      return d.ferry === 'sailing' && Math.hypot(+d.x - from.x, +d.z - from.z) > length * .45
        && Math.hypot(+d.x - to.x, +d.z - to.z) > length * .35
    }, { args: [frame, bank === 'north' ? south : north, target], label: 'В середине реки', timeoutMs: ferryTimeout })
    await capture(page, bank + '-midstream')
    await page.waitFor((frame, { x, z }) => {
      const d = document.querySelector(frame).contentDocument.querySelector('#world').dataset
      return !d.ferry && Math.hypot(+d.x - x, +d.z - z) < .04
    }, { args: [frame, target], label: 'Высадка', timeoutMs: ferryTimeout })
    await capture(page, bank + '-landed')
    if (bank === 'north') await stop?.()
    await reload(page, actors[0])
    for (const [i, tab] of [page, other].entries()) {
      await front(tab)
      await tab.waitFor((frame, actor, { x, z }) => {
        const w = document.querySelector(frame).contentWindow
        const hero = w.partyState.heroes.find(h => h.id === actor)
        const d = w.document.querySelector('#world').dataset
        return hero?.x === x && hero.z === z && (w.partyState.hero.id !== actor || Math.hypot(+d.x - x, +d.z - z) < .04)
      }, { args: [frame, actors[0], target], label: 'Координаты после переправы', timeoutMs: 20000 })
      const { positions } = (await room(i)).mechanics
      assert.deepEqual(positions.lada.world, { location_id, ...target })
      assert.deepEqual(positions.gleb.world, observer)
      await capture(tab, bank + '-' + actors[i])
    }
  }
}

try {
  const dataDir = process.env.SKAZANIE_STAGED === '1' ? resolve(REPO_ROOT, 'tmp/open-world/integration') : REPO_ROOT
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, { storagePrefix: 'skazanie-mitt-ui-', env: { DND_DATA_DIR: dataDir } })
  const { client: admin } = await setupAdmin(server)
  const only = process.argv.slice(2).find(arg => arg !== '--video')
  assert.ok(!only || ['bread', 'ferry', 'cargo', 'willow'].includes(only))
  const town = [{ x: 1044, z: 743.1 }, { x: 1063.7, z: 734.85 }]
  if (!only || only === 'bread') await party(server, admin, 'bread', town, bakery)
  if (only === 'cargo' || only === 'willow') await party(server, admin, only, town, cargo)
  if (!only || only === 'ferry') await party(server, admin, 'ferry', [south, { x: 1045.4, z: 672.7 }], crossing)
} finally {
  for (const fn of cleanup.reverse()) await fn()
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ report, errors }, null, 2))
}
if (video && report.some(r => r.label === 'north-landed')) await encodeTrip('north')
if (video && report.some(r => r.label === 'cargo-5')) await encodeTrip('cargo')
if (video && report.some(r => r.label === 'willow-11')) await encodeTrip('willow')
