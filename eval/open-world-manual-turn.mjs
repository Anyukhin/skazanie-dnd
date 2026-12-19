// После сборки dist задайте SKAZANIE_RUST_SERVER_BIN с test-hooks.
// node eval/open-world-manual-turn.mjs
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { frame, openParty, press } from './open-world-errands.mjs'

const output = resolve(REPO_ROOT, 'tmp/open-world/manual-turn', String(Date.now()))
const code = 'WORLD-TURNS', actors = ['lada', 'gleb'], errors = [], report = [], cleanup = []
const action = '.field-turn .end-turn-hotbar:enabled'
await mkdir(output, { recursive: true })
console.log(output)

async function observe(page, label, actor, active, moved = false) {
  await page.command('Page.bringToFront')
  await page.waitFor((frame, actor, active, moved) => {
    const w = document.querySelector(frame)?.contentWindow
    const state = w?.partyState, pane = document.querySelector('.field-turn')
    if (!pane?.getClientRects().length || w.document.querySelector('#world-turns') || state?.hero.id !== actor || state.heroes.length !== 2) return false
    const end = pane.querySelector('.end-turn-hotbar'), mode = pane.querySelector('.field-stop')
    if (!end || (state.turns?.actor_id ?? null) !== active) return false
    if (!active) return !mode && !end.disabled && end.textContent.includes('По ходам')
    const mine = actor === active
    if (!mode || mode.disabled || end.disabled === mine || mode.getAttribute('aria-label') !== 'Свободное движение') return false
    if (!mine) return pane.innerText.includes('Ход друга')
    const { remaining_m, speed_m } = state.turns
    if (moved && speed_m - remaining_m < .15) return false
    const d = w.document.querySelector('#world').dataset
    return pane.innerText.includes('Конец хода') && pane.innerText.includes(remaining_m.toLocaleString('ru-RU',{maximumFractionDigits:1}) + ' м')
      && Math.hypot(+d.x-state.hero.x, +d.z-state.hero.z) < .04
  }, { args: [frame, actor, active, moved], timeoutMs: 18000, label })
  await wait(350)
  const row = await inspect(page)
  assert.ok(!row.error, row.error)
  report.push({ label, ...row })
  console.log(label, row.text, row.x, row.z)
  await page.screenshot(resolve(output, label + '.png'), { fullPage: false })
  return row
}

async function inspect(page) {
  return page.evaluate(frame => {
    const w = document.querySelector(frame)?.contentWindow
    const { x, z, id } = w?.partyState?.hero ?? {}
    return { id, x, z, turns: w?.partyState?.turns, text: document.querySelector('.field-turn')?.innerText,
      error: w?.partyError, mode: w?.document.querySelector('#world')?.dataset.mode }
  }, frame)
}

async function ground(page) {
  const pos = await page.evaluate(frame => {
    const f = document.querySelector(frame), box = f.getBoundingClientRect()
    const x = f.clientWidth * .6, y = f.clientHeight * .62
    if (f.contentDocument.elementFromPoint(x, y)?.id !== 'world') throw Error('Точка движения перекрыта')
    return { x: box.x + f.clientLeft + x, y: box.y + f.clientTop + y }
  }, frame)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', { type, ...pos, button: 'left', clickCount: 1 })
  }
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, { storagePrefix: 'skazanie-turns-ui-', env: { DND_DATA_DIR: REPO_ROOT } })
  const { client: admin } = await setupAdmin(server)
  const state = await createCampaignState({ code, worldTemplateId: 'astohan-plains', campaignMode: 'adventure', rulesetId: 'dnd_5e_2014',
    players: actors.map((id, i) => ({ id, character: i ? 'Глеб' : 'Лада', characterClass: 'fighter', speed: 30, level: 3, hp: 30, maxHp: 30, inventory: [] })) })
  delete state.ares_departure_required
  state.mechanics.positions = Object.fromEntries(actors.map((id, i) => [id, {
    x: state.players[i].x ?? 3 + i, y: state.players[i].y ?? 3,
    world: { location_id: 'astohan-stormberg', x: 1104 - 2*i, z: 224 },
  }]))
  await createCampaign(admin, { code, state })
  const clients = []
  for (const hero of actors) clients.push((await addPlayer(server, admin, code, { heroIds: [hero] })).client)
  const read = async i => expectStatus(await clients[i].get('/api/rooms/' + code)).state.mechanics
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: { width: 1440, height: 900 } }, async browser => {
    const pages = actors.map((_, i) => browser.page(i))
    const [page, other] = pages
    try {
      for (const i of [1, 0]) {
        await pages[i].command('Page.bringToFront')
        await openParty(pages[i], i ? server.baseUrl : server.baseUrl.replace('127.0.0.1', 'localhost'), code, actors[i], clients[i], errors)
      }
      const initial = await observe(page, '01-free', 'lada', null)
      await page.click(action)
      const start = await observe(page, '02-start', 'lada', 'lada')
      assert.equal(start.turns.remaining_m, start.turns.speed_m)
      await ground(page)
      const moved = await observe(page, '03-walk', 'lada', 'lada', true)
      const distance = Math.hypot(moved.x - initial.x, moved.z - initial.z)
      assert.ok(distance > .15 && distance <= start.turns.speed_m + .001)
      assert.ok(start.turns.speed_m - moved.turns.remaining_m >= distance - .001)
      assert.deepEqual((await read(1)).world_turns, moved.turns)
      await observe(other, '04-wait', 'gleb', 'lada')
      await page.command('Page.bringToFront')
      await page.click(action)
      await observe(page, '05-passed', 'lada', 'gleb')
      const next = await observe(other, '06-next', 'gleb', 'gleb')
      assert.equal(next.turns.remaining_m, next.turns.speed_m)
      await press(other, 'b', 'KeyB', 66)
      await observe(other, '07-free', 'gleb', null)
      const back = await observe(page, '08-back', 'lada', null)
      assert.equal((await read(0)).world_turns, undefined)
      await page.evaluate(frame => document.querySelector(frame).contentWindow.focus(), frame)
      const key = { code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 }
      await page.command('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
      try {
        await page.waitFor((frame, x, z) => {
          const d = document.querySelector(frame).contentDocument.querySelector('#world').dataset
          return Math.hypot(+d.x - x, +d.z - z) > .5
        }, { args: [frame, back.x, back.z], timeoutMs: 6000, label: 'Движение по W' })
      } finally { await page.command('Input.dispatchKeyEvent', { type: 'keyUp', ...key }) }
      await page.waitFor((frame, x, z) => {
        const p = document.querySelector(frame).contentWindow.partyState.hero
        return Math.hypot(p.x - x, p.z - z) > .5
      }, { args: [frame, back.x, back.z], label: 'Подтверждение WASD сервером' })
      const last = await observe(page, '09-wasd', 'lada', null)
      assert.equal((await read(0)).positions.lada.world.x, last.x)
      assert.equal((await read(0)).positions.lada.world.z, last.z)
      assert.deepEqual(errors, [])
    } catch (error) {
      errors.push(error.message)
      for (const [i, tab] of pages.entries()) {
        console.error(actors[i], await inspect(tab).catch(() => null))
        await tab.screenshot(resolve(output, actors[i] + '-failed.png'), { fullPage: false }).catch(() => {})
      }
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ report, errors }, null, 2))
}
