// Два браузера, обычные команды через HTTP, отдельное хранилище test/kit.
// Запуск из корня с SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR собранного клиента.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, sendCommand, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { materializeCatalogItem } from '../test/kit/fixtures.mjs'
import { readJournal } from '../test/kit/journal.mjs'
import { city, cityState } from '../test/shared-world-spell-fixture.mjs'
import { frame, clickChoice, openParty, press, waitForParty } from './open-world-errands.mjs'

const code = 'CITY-CAPTIVE', vendor = 'astohan-stormberg-shop-38', id = vendor + '-resident-0'
const base = '/api/campaigns/' + code
const output = resolve(REPO_ROOT, 'tmp/taste26/captive-qa', String(Date.now()))
await mkdir(output, { recursive: true })
console.log(output)
const size = { width: 1440, height: 900 }
const snap = (page, name) => page.screenshot(resolve(output, name + '.png'), { fullPage: false })
const cleanup = []
const heroes = ['mirta', 'runa']
const edge = process.argv.includes('--edge')
// --edge воспроизводит исходную точку у стены. --walk проверяет движение обоих героев.
// --table --walk восстанавливает Руну в лавке у края прилавка.
const table = process.argv.includes('--table')
const movement = process.argv.includes('--walk')
const errors = [], failures = []

async function orient(page, i) {
  const offset = i ? -275 : 270
  for (const [type, step, buttons] of [['mousePressed', 0, 1], ['mouseMoved', 1, 1], ['mouseReleased', 1, 0]]) {
    await page.command('Input.dispatchMouseEvent', { type, x: 700 + offset * step, y: 450 + 95 * step, buttons, button: 'left', clickCount: 1 })
  }
}

async function scene(page) {
  return page.evaluate((frame, id) => {
    const w = document.querySelector(frame).contentWindow
    const hint = w.document.querySelector('#hint')
    return {
      hint: hint.hidden ? '' : hint.textContent, speaker: w.document.body.dataset.speaking,
      absent: w.partyState.unavailableResidents?.includes(id) ?? false,
      vendor: !!w.document.querySelector('#stock button:enabled')?.getClientRects().length,
      position: [w.partyState.hero.x, w.partyState.hero.z],
    }
  }, frame, id)
}

async function shop(page, stage) {
  await press(page, 'e', 'KeyE', 69)
  await page.waitFor((frame, id) => {
    const doc = document.querySelector(frame).contentDocument
    return doc.body.dataset.speaking === id && doc.querySelector('#stock button:enabled')?.textContent.includes('Торговать')
  }, { args: [frame, id], label: 'Теодор открывает торговлю' })
  await wait(1000)
  await snap(page, stage + '-talk')
  await clickChoice(page, '#stock button:enabled', async () => {})
  await page.waitForSelector('.city-trade .merchant-customer')
  await wait(500)
  await snap(page, stage + '-shop')
  await page.click('.city-trade .merchant-close')
  await page.waitFor(() => !document.querySelector('.city-trade'))
  await press(page, 'Escape', 'Escape', 27)
  await wait(700)
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-captive-',
    env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
    dice: { rules: [
      { actor: '^runa$', purpose: '^attack$', sides: 20, value: 'max' },
      { actor: '^runa$', sides: 6, value: 'max' },
      { sides: 20, value: 'min' }, { sides: 6, value: 'min' },
    ] },
  })
  const { client: admin } = await setupAdmin(server)
  const state = await cityState(code)
  state.worldMap = { currentLocationId: city, locations: [{ id: city, name: 'Штормберг', kind: 'city', x: 1104, y: 224 }], routes: [] }
  for (const [i, name] of heroes.entries()) {
    const sword = await materializeCatalogItem('srd_5_2_1:shortsword', { id: 'blade-' + name, quantity: 1 })
    state.players[i].inventory.push({ ...sword, equipped: true })
    state.players[i].character = i ? 'Руна' : 'Мирта'
    state.players[i].currency = { gold: 80 }
    Object.assign(state.mechanics.positions[name].world, i && table ? { x: 1115.65, z: 236.84 } : i && !edge
      ? { x: 1116.65, z: 235.44 }
      : { x: 1115.65 + (i ? 1.4 : -1.4), z: 235.44 })
  }
  await createCampaign(admin, { code, state })
  const clients = await Promise.all(heroes.map(async name => (await addPlayer(server, admin, code, { heroIds: [name] })).client))
  const room = async i => expectStatus(await clients[i].get('/api/rooms/' + code)).state
  const send = async (i, key, command, status = 200) =>
    expectStatus(await sendCommand(clients[i], code, key, { actor_id: heroes[i], ...command }), status)

  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: size }, async ({ pages }) => {
    const both = fn => Promise.all(pages.map(fn))
    async function check(stage, held) {
      await wait(1000)
      for (const [i, page] of pages.entries()) {
        let view = await scene(page)
        const seen = new Set()
        while (!view.hint.includes('Теодор') && view.hint.includes('сменить цель') && !seen.has(view.hint)) {
          seen.add(view.hint)
          await press(page, 'q', 'KeyQ', 81)
          await wait(180)
          view = await scene(page)
        }
        console.log(stage, heroes[i], view)
        await snap(page, stage + '-' + heroes[i])
        const serverView = await room(i)
        const absent = !!serverView.worldUnavailableResidents?.includes(id)
        console.log('Проекция', heroes[i], absent, serverView.mechanics.positions[heroes[i]].world, serverView.worldResidents?.find(r => r.id === id))
        if (absent !== held || view.absent !== held || view.hint.includes('Теодор') === held) {
          failures.push([stage, heroes[i], absent, view])
        }
        assert.ok(!view.speaker && !view.vendor)
        const actor_id = heroes[i]
        const path = base + '/merchants/' + vendor + '?actor_id=' + actor_id
        const response = expectStatus(await clients[i].get(path), held ? 409 : 200)
        if (!held) assert.equal(response.merchant_view.merchant.id, vendor)
        expectStatus(await clients[i].post(base + '/world-dialogue', {
          actor_id, resident_id: id, message: 'Вы здесь?', idempotency_key: stage + '-' + actor_id,
        }), held ? 409 : 200)
        if (held) {
          const version = (await room(i)).state_version
          const blocked = await send(i, stage + '-buy-' + actor_id, {
            command_type: 'BuyItem', merchant_id: vendor, stock_id: 'herbalism-kit', quantity: 1, expected_state_version: version,
          }, 400)
          console.log('Покупка при отсутствии', actor_id, blocked.code)
          assert.ok(['NPC_UNAVAILABLE', 'MERCHANT_NOT_PRESENT'].includes(blocked.code))
          assert.equal((await room(i)).state_version, version)
        }
      }
    }
    try {
      for (const i of [1, 0]) {
        const page = pages[i]
        await page.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
        await openParty(page, server.baseUrl, code, heroes[i], clients[i], errors)
        if (movement) {
          await wait(600)
          const start = await scene(page)
          await snap(page, 'walk-start-' + heroes[i])
          if (table && i) assert.ok(start.position[1] > 237.245 && start.position[1] < 237.34)
          if (edge && i) assert.ok(Math.abs(start.position[0] - 1116.68) < 1e-8)
          if (start.hint.includes('Теодор')) await shop(page, 'walk-' + heroes[i])
          await page.evaluate(frame => document.querySelector(frame).contentWindow.focus(), frame)
          const south = table && i
          const key = south ? { code: 'KeyS', key: 's', windowsVirtualKeyCode: 83 } : { code: 'KeyA', key: 'a', windowsVirtualKeyCode: 65 }
          await page.command('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
          await wait(320)
          await page.command('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
          await wait(2400)
          const end = await scene(page)
          const saved = (await room(i)).mechanics.positions[heroes[i]].world
          await snap(page, 'walk-end-' + heroes[i])
          const feedback = await page.evaluate(frame => {
            const w = document.querySelector(frame).contentWindow
            return [w.partyError, w.document.querySelector('#area').textContent, w.document.querySelector('#world').dataset.x]
          }, frame)
          console.log('Движение', heroes[i], key.code, start, end, saved, feedback)
          assert.ok(south ? saved.z > start.position[1] + .1 : saved.x < start.position[0] - .1)
          assert.ok(Math.hypot(saved.x - end.position[0], saved.z - end.position[1]) < .03)
          assert.ok(!feedback[0])
          assert.equal(saved.location_id, city)
          assert.match(feedback[1], /Вереск/)
          if (!i) return
          continue
        }
        await orient(page, i)
      }
      await check('before', false)
      await shop(pages[0], 'before')
      const proposal = await send(0, 'open', { command_type: 'MakeAttack', resident_id: id, item_id: 'blade-mirta' })
      assert.equal(proposal.authoritative_state.agentInteraction.requiredVotes, 2)
      const accept = '.travel-vote[data-world-assault=true] [data-vote=accept]:enabled'
      await pages[1].waitForSelector(accept)
      await snap(pages[1], 'vote')
      await pages[1].click(accept)
      await both(page => page.waitForSelector('.open-world-party[data-combat=true]'))
      await wait(3200)
      await both((page, i) => snap(page, 'combat-' + heroes[i]))
      await send(0, 'end', { command_type: 'EndTurn' })
      await send(1, 'ko', { command_type: 'MakeAttack', target_id: id, item_id: 'blade-runa', knock_out: true })
      const held = await readJournal(server, code, { useSnapshots: false })
      const captive = held.state.captives.captives.find(row => row.npc_id === id)
      assert.equal(captive.status, 'held')
      assert.equal(held.state.mechanics.combat.active, false)
      await both(page => page.waitForSelector('.open-world-party[data-combat=false]'))
      await check('held', true)
      for (const [i, page] of pages.entries()) {
        await page.command('Page.reload', { ignoreCache: true })
        await waitForParty(page, heroes[i])
        await orient(page, i)
      }
      await check('reconnected', true)
      await send(0, 'release', { command_type: 'ReleaseCaptive', captive_id: captive.id })
      await check('released', false)
      await shop(pages[0], 'released')
      await shop(pages[1], 'released-runa')
      const before = await room(0)
      const bought = await send(0, 'buy-back', { command_type: 'BuyItem', merchant_id: vendor, stock_id: 'herbalism-kit',
        quantity: 1, expected_state_version: before.state_version })
      assert.ok(bought.mechanics.some(e => e.event_type === 'MerchantPurchaseCompleted'))
      const { events } = await readJournal(server, code, { useSnapshots: false })
      for (const type of ['CreatureKnockedOut', 'CaptiveTaken', 'CombatStarted', 'CombatEnded', 'CaptiveReleased', 'MerchantPurchaseCompleted']) {
        assert.equal(events.filter(e => e.event_type === type).length, 1, type)
      }
      assert.equal(events.find(e => e.event_type === 'AttackResolved' && e.actor_id === 'mirta').payload.hit, false)
      assert.deepEqual(errors, [])
      assert.deepEqual(failures, [])
      console.log('Теодор снова за прилавком. Одна покупка после освобождения.')
    } catch (error) {
      console.log('Состояние экранов', await both(page => scene(page).catch(() => null)), errors.slice(0, 2))
      await both((page, i) => snap(page, 'error-' + heroes[i]).catch(() => {}))
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
