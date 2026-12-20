// SKAZANIE_RUST_SERVER_BIN с test-hooks, DND_DATA_DIR с dist.
// node eval/combat-choices.mjs --record
import assert from 'node:assert/strict'
import { demoBrowser } from './spells-demo-browser.mjs'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { startTestServer } from '../test/kit/http.mjs'

const root = resolve('tmp/taste26/tactics-qa', String(Date.now()))

console.log(root)
for (const role of ['wizard', 'rogue']) {
  if (process.argv.includes('--rogue') && role !== 'rogue') continue
  if (process.argv.includes('--wizard') && role !== 'wizard') continue
  const wizard = role === 'wizard'
  const dir = resolve(root, role)
  mkdirSync(dir, { recursive: true })
  const key = randomBytes(32).toString('hex')
  let cleanup
  const server = await startTestServer({ after: fn => { cleanup = fn } }, {
    env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.'), DND_FRIENDS_OWNER_KEY: key },
    storagePrefix: 'tactics-qa-',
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

          const record = {
            version: battle.version, command: body.command, actors, events, error: battle.error,
            log: battle.view?.battleLog, opponent: battle.view?.enemies?.[0],
            movement: battle.view?.mechanics?.movement?.['hero-1'],
            conditions: battle.view?.mechanics?.conditions?.['hero-1'],
          }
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
        party: [{ source: 'class', classId: role, level: 12, ...(wizard ? { spellIds: ['burning-hands', 'fireball', 'grease'] } : {}), x: 5, y: 5 }],
        enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 11, y: 5 }],
      }
      await page.evaluate(config => sessionStorage.setItem('skazanie-combat-lab-setup-v1-sandbox', JSON.stringify(config)), config)
      await page.navigate(url)
      const order = async (version, type) => {
        for (let i = 0; i < 100 && orders.length < version; i++) await wait(100)
        const row = orders[version - 1]
        assert.equal(row?.version, version, row?.error?.message)
        assert.equal(row.command?.command_type, type)
        return row
      }
      async function point(x, y) {
        await hover(x, y)
        await wait(250)
        for (const type of ['mousePressed', 'mouseReleased']) {
          await page.command('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
        }
        await wait(450)
      }
      const hero = row => row.actors.find(a => a.id === 'hero-1').combat_point
      const hint = '.combat-threat-hint'
      const overlay = 'canvas[data-combat-guides~="threat"]'
      const hide = '.action-tile.hide-action'
      const jump = '[data-tile-id="field-jump"]'
      const shown = selector => page.evaluate(s => !!document.querySelector(s), selector)
      const read = selector => page.evaluate(s => document.querySelector(s)?.innerText, selector)
      const metres = feet => (feet * .3048).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' м'
      const keyEvent = (type, key, code, windowsVirtualKeyCode) => page.command('Input.dispatchKeyEvent', {
        type, key, code, windowsVirtualKeyCode, modifiers: key === 'Alt' && type === 'keyDown' ? 1 : 0,
      })
      async function press(key) {
        const shortcut = key === 'Escape' ? ['Escape', 'Escape', 27] : [key.toLowerCase(), 'Key' + key, key.charCodeAt(0)]
        for (const type of ['keyDown', 'keyUp']) await keyEvent(type, ...shortcut)
        await wait(400)
      }
      const alt = down => keyEvent(down ? 'keyDown' : 'keyUp', 'Alt', 'AltLeft', 18)
      async function noThreat() {
        await wait(450)
        assert.equal(await shown(hint + ',' + overlay), false)
      }
      function noCommands() {
        assert.deepEqual(sent, [])
        assert.equal(orders.length, 1)
        assert.equal(requests.size, 0)
      }
      try {
        await find('Начать бой')
        await page.waitForSelector('.lab-battle canvas')
        await wait(3800)
        const initial = await order(1)
        assert.equal(await shown('.combat-tactics, .ambush-panel'), false)
        await noThreat()
        // При переключении вкладки Chrome может не прислать keyup.
        if (wizard) {
          await alt(true)
          await page.waitForSelector(overlay)
          const { targetId } = await page.connection.send('Target.createTarget', {
            url: 'about:blank', browserContextId: page.browserContextId,
          })
          await page.waitFor(() => document.hidden, { label: 'Переключение вкладки' })
          await page.command('Page.bringToFront')
          await page.connection.send('Target.closeTarget', { targetId })
          await noThreat()
          await alt(false)
          await find('Заклинания')
          await find('Огненный шар', '.action-tile')
          await hover(600, 385)
          await page.waitForSelector('.move-preview-label')
          await alt(true)
          await noThreat()
          await snap('aim-no-threat')
          await alt(false)
          await press('Escape')
          if (await shown('.move-preview-label')) await press('Escape')
          await find('Общие')
          noCommands()
          await find('Спрятаться', hide)
        } else {
          await start()
          await hover(950, 346)
          await snap('01-hover')
          await alt(true)
          await page.waitForSelector(hint)
          await page.waitForSelector(overlay)
          const threat = await read(hint)
          console.log(threat)
          assert.match(threat, /Угроза · Огр/)
          const { speed, melee_reach_ft, ranged_range_ft } = initial.opponent
          assert.deepEqual([speed, melee_reach_ft, ranged_range_ft], [40, 5, 120])
          for (const range of [speed, melee_reach_ft, ranged_range_ft]) assert.ok(threat.includes(metres(range)))
          for (const field of ['action_profiles', 'attack_profile', 'hp', 'target_id', 'path']) {
            assert.equal(Object.hasOwn(initial.opponent, field), false, field)
          }
          await snap('02-threat')
          await wait(900)
          await alt(false)
          await noThreat()
          await snap('03-release')
          noCommands()
          await find('Прыжок', jump)
          await point(600, 385)
          await snap('04-too-far')
          assert.equal(await shown('.world-combat-controls .confirm'), false)
          assert.ok((await read('.world-combat-controls')).includes(metres(6)))
          await press('Escape')
          assert.equal(await shown(jump + '.selected'), false)
          noCommands()
          await press('Z')
          await page.waitForSelector(jump + '.selected')
          await point(510, 338)
          const confirm = '.world-combat-controls .confirm'
          await page.waitForSelector(confirm)
          const label = await read('.world-combat-controls strong')
          console.log(label)
          await snap('05-landing')
          assert.match(label, /Прыжок · \d+([,.]\d+)? м/)
          noCommands()
          await find('Прыгнуть', confirm)
          const moved = await order(2, 'MoveActor')
          assert.equal(moved.command.jump, true)
          const at = hero(moved)
          assert.deepEqual(moved.command.combat_point, at)
          const distance = Math.hypot(at.x - hero(initial).x, at.z - hero(initial).z)
          assert.ok(distance > 0 && distance <= 6 * .3048)
          assert.ok(label.includes(metres(distance / .3048)))
          await wait(1250)
          await snap('06-jumped')
          assert.ok(moved.movement.movement_remaining < initial.movement.movement_remaining)
          assert.equal(sent.length, 1)
          await page.waitForSelector(hide + '[data-hidden="false"]')
          await hover(670, 400)
          await press('C')
        }
        const hidden = await order(wizard ? 2 : 3, 'UseCombatAction')
        assert.equal(hidden.command.action_id, 'hide')
        assert.ok(hidden.conditions?.some(c => c.id === 'hidden'))
        await page.waitForSelector(hide + '[data-hidden="true"][aria-label="Скрыт"]:disabled')
        await wait(1400)
        await snap('07-hidden')
        await press('C')
        assert.equal(sent.length, wizard ? 1 : 2)
        assert.deepEqual(errors, [])
        if (!wizard) await finish('tactics.mp4')
      } catch (error) {
        console.log(await read(hint), await read('.world-combat-controls'), (await snap('failure')).slice(-800), errors)
        throw error
      }
    })
  } finally { await cleanup?.() }
}
