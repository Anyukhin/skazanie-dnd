// SKAZANIE_RUST_SERVER_BIN с test-hooks, DND_DATA_DIR с dist.
// node eval/arena-aim.mjs --record
import assert from 'node:assert/strict'
import { demoBrowser } from './spells-demo-browser.mjs'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { startTestServer } from '../test/kit/http.mjs'

const dir = resolve('tmp/taste26/aim-board', String(Date.now()))
mkdirSync(dir, { recursive: true })
console.log(dir)
const key = randomBytes(32).toString('hex')
let cleanup
const server = await startTestServer({ after: fn => { cleanup = fn } }, {
  env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.'), DND_FRIENDS_OWNER_KEY: key },
  storagePrefix: 'aim-board-',
})
const width = 1600, height = 960
try {
  await withBrowser({ pageCount: 1, timeoutMs: 90000, gpu: true, windowSize: { width, height } }, async browser => {
    const [page] = browser.pages
    await page.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const requests = new Map(), orders = [], errors = [], sent = []
    await page.command('Network.enable')
    page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description || exceptionDetails.text))
    page.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (request.method === 'POST' && request.url.includes('/combat-lab/play')) {
        const body = JSON.parse(request.postData)
        requests.set(requestId, body)
        if (body.command) sent.push(body.command)
      }
    })
    page.on('Network.loadingFinished', async ({ requestId }) => {
      const body = requests.get(requestId)
      if (!body) return
      requests.delete(requestId)
      try {
        const battle = JSON.parse((await page.command('Network.getResponseBody', { requestId })).body)
        const actors = battle.frame?.actors.map(({ id, hp, x, y, combat_point }) => ({ id, hp, x, y, combat_point }))
        const events = battle.frames?.flatMap(frame => frame.events.map(event => event.text))

        const record = { version: battle.version, command: body.command, actors, events, error: battle.error }
        orders.push(record)
        console.log(record.version, record.command?.spell_id ?? record.command?.command_type ?? 'Начало боя')
        writeFileSync(dir + '/orders.json', JSON.stringify(orders, null, 2))
      } catch (error) { errors.push(error.message) }
    })
    const { hover, find, snap, start, finish } = demoBrowser(page, dir)
    const url = server.baseUrl + '/?combatLab=1&sandbox=1'
    await page.navigate(server.baseUrl + '/favicon.ico')
    assert.equal(await page.evaluate(async key => (await fetch('/api/auth/owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, nickname: 'Тест' }),
    })).ok, key), true)
    const config = {
      mapId: 'salt-wharf',
      party: [{ source: 'class', classId: 'wizard', level: 12, spellIds: ['burning-hands', 'lightning-bolt', 'fireball', 'grease'], x: 5, y: 5 }],
      enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 11, y: 5 }],
    }
    await page.evaluate(config => sessionStorage.setItem('skazanie-combat-lab-setup-v1-sandbox', JSON.stringify(config)), config)
    await page.navigate(url)
    const preview = () => page.evaluate(() => document.querySelector('.move-preview-label')?.innerText)
    const click = async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased']) await page.command('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
      await wait(300)
    }
    const escape = async () => {
      for (const type of ['keyDown', 'keyUp']) await page.command('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await wait(350)
    }
    try {
      await find('Начать бой')
      await page.waitForSelector('.lab-battle canvas')
      await wait(4200)
      await find('Заклинания')
      await snap('book')
      const aiming = () => page.evaluate(() => Boolean(document.querySelector('.hud-choice-cancel')))
      const choose = async spell => {
        if (!await page.evaluate(() => document.querySelector('.action-tile[aria-label^="Огненный шар"]')?.offsetWidth)) await find('Заклинания')
        await find(spell, '.action-tile')
      }
      // Камера «Соляной пристани» в окне 1600 × 960. Клик по доскам рядом с огром.
      const near = [600, 385], far = [939, 461]
      const aim = async (position, name) => {
        await hover(...position)
        await snap(name)
        const label = await preview()
        console.log(name, label)
        assert.match(label ?? '', /\d+([,.]\d+)? м/)
        return label
      }
      await start()
      for (const [spell, name] of [['Огненные ладони', 'cone'], ['Молния', 'line'], ['Огненный шар', 'disk']]) {
        await choose(spell)
        assert.doesNotMatch(await aim(near, name + '-near'), /Вне дальности/)
        const label = await aim(far, name + '-far')
        if (name === 'cone') {
          assert.match(label, /Вне дальности/)
          await click(...far)
          assert.deepEqual(sent, [])
        } else assert.doesNotMatch(label, /Вне дальности/)
        await escape()
        // Всплывающий выбор круга может перехватить первое нажатие Esc.
        if (await aiming()) await escape()
        await snap(name + '-cancel')
        assert.equal(await aiming(), false)
        assert.deepEqual(sent, [])
      }
      await choose('Огненный шар')
      const label = await aim(far, 'cast')
      await click(...far)
      await wait(2400)
      await snap('impact')
      await finish('aim.mp4')
      assert.equal(sent.length, 1)
      assert.equal(orders.length, 2)
      const { command, actors, version } = orders[1]
      assert.equal(version, 2)
      assert.equal(command.command_type, 'CastSpell')
      assert.equal(command.spell_id, 'fireball')
      const { x, z } = command.combat_point
      const origin = orders[0].actors.find(a => a.id === 'hero-1').combat_point
      const distance = Math.hypot(x - origin.x, z - origin.z)
      assert.ok(Math.abs(parseFloat(label.replace(',', '.')) - distance) < .0051)
      assert.deepEqual(command.to, { x: Math.round(x / 1.524), y: Math.round(z / 1.524) })
      assert.ok(Math.hypot(x - command.to.x * 1.524, z - command.to.y * 1.524) > .01)
      const hp = (rows, id) => rows.find(a => a.id === id).hp
      assert.equal(hp(actors, 'hero-1'), hp(orders[0].actors, 'hero-1'))
      assert.ok(hp(actors, 'enemy-ogre-1') < hp(orders[0].actors, 'enemy-ogre-1'))
      assert.deepEqual(errors, [])
    } catch (error) {
      console.log((await snap('failure')).slice(-800), errors)
      throw error
    }
  })
} finally { await cleanup?.() }
