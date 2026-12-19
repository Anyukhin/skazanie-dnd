// SKAZANIE_RUST_SERVER_BIN с test-hooks, DND_DATA_DIR с dist.
// node eval/ribbon-play.mjs --record
import assert from 'node:assert/strict'
import { demoBrowser } from './spells-demo-browser.mjs'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { startTestServer } from '../test/kit/http.mjs'

const root = resolve('tmp/taste26/hud48/battle', String(Date.now()))

console.log(root)
for (const role of ['sorcerer', 'scrolls']) {
  if (process.argv.includes('--scrolls') && role !== 'scrolls') continue
  if (process.argv.includes('--sorcerer') && role !== 'sorcerer') continue
  const caster = role === 'sorcerer'
  const dir = resolve(root, role)
  mkdirSync(dir, { recursive: true })
  const key = randomBytes(32).toString('hex')
  let cleanup
  const server = await startTestServer({ after: fn => { cleanup = fn } }, {
    env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.'), DND_FRIENDS_OWNER_KEY: key },
    storagePrefix: 'ribbon-play-',
  })
  const width = 1920, height = 1080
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
            resources: battle.view?.mechanics?.resources?.[battle.actorId],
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
        party: [{ source: 'class', classId: 'sorcerer', level: 12, ...(caster ? { spellIds: ['fireball','shield','misty-step','magic-missile','ray-of-frost','lightning-bolt','burning-hands','hold-person','counterspell','cone-of-cold','dimension-door','disintegrate'] } : {}), x: 5, y: 5 }],
        enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 11, y: 5 }],
      }
      await page.evaluate(config => sessionStorage.setItem('skazanie-combat-lab-setup-v1-sandbox', JSON.stringify(config)), config)
      await page.navigate(url)
      const save = (name, data) => writeFileSync(resolve(dir, name + '.json'), JSON.stringify(data, null, 2))
      const read = selector => page.evaluate(s => document.querySelector(s)?.innerText, selector)
      const center = selector => page.evaluate(s => {
        const { x, y, width, height } = document.querySelector(s).getBoundingClientRect()
        return [x + width / 2, y + height / 2]
      }, selector)
      const press = async (key, code) => {
        for (const type of ['keyDown', 'keyUp']) await page.command('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code })
        await wait(300)
      }
      const escape = () => press('Escape', 27)
      const inspect = () => page.evaluate(() => ({
        rows: Number(document.querySelector('#hero-ribbon')?.dataset.rows),
        levels: [...document.querySelectorAll('.hud-tray .hud-slot')].map(e => e.ariaLabel),
        preview: document.querySelector('.hud-slot:has(.spend)')?.ariaLabel,
        tiles: [...document.querySelectorAll('[data-tile-id]')].map(e => {
          const {x,y,width,height} = e.getBoundingClientRect()
          return {id:e.dataset.tileId, kind:e.dataset.ribbonKind, name:e.ariaLabel || e.innerText.split('\n')[0],
            box:[x,y,width,height], plus:!!e.querySelector('.tile-upgrade'), disabled:e.disabled, drag:e.draggable,
            ratios:e.innerText.match(/\d+\s*\/\s*\d+/g)}
        }),
      }))
      const clean = async name => {
        await hover(0,0)
        await wait(400)
        await snap(name)
        const state = await inspect()
        save(name,state)
        console.log(name, state.rows, state.tiles.map(t => t.id).join(' '))
        return state
      }
      const resize = async (width,height) => {
        await page.command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
        await wait(800)
      }
      const problems = []
      const check = async (name, run) => {
        try { await run() } catch (error) {
          problems.push(name + ': ' + error.message)
          console.error(name,error.message)
          await snap('failure-' + name)
          await escape()
        }
      }
      if (!caster) {
        const select = 'select[aria-label="Сценарий"]'
        await page.waitForSelector(select + ' option[value="scrolls"]',{visible:false})
        await page.click(select)
        await press('End',35)
        await press('Enter',13)
        assert.equal(await page.evaluate(s => document.querySelector(s).value, select),'scrolls')
      }
      await find('Начать бой')
      await page.waitForSelector('#hero-ribbon')
      await wait(4200)
      const full = await clean('full')
      await resize(1280,720)
      await clean('compact')
      await resize(width,height)
      const ids = state => state.tiles.map(t => t.id)
      if (!caster) {
        await find('Вещи')
        const items = await clean('items')
        await find('Все')
        console.log(items.tiles.map(t => [t.id,t.name]))
        await check('inventory',async () => {
          assert.equal(full.tiles.filter(t => t.kind === 'items').length,3)
          assert.ok(full.tiles.some(t => t.kind === 'special' && t.id.includes('wand')))
        })
        for (const tile of items.tiles.filter(t => !t.disabled)) await check(tile.id,async () => {
          await page.click('[data-tile-id="' + tile.id + '"]')
          await page.waitForSelector('.ribbon-item-choice',{timeoutMs:2500})
          await snap('item-' + tile.id.replaceAll(':','-'))
          await find('Отмена','.ribbon-item-choice button')
          assert.deepEqual(sent,[])
        })
      } else {
        const fire = '[data-tile-id="fireball"]'
        await check('layout',async () => {
          assert.equal(full.rows,4)
          assert.equal(full.levels.length,6)
          assert.equal(full.tiles.at(-1).kind,'special')
          assert.ok(full.tiles.some(t => t.id === 'fireball' && t.plus))
          assert.deepEqual(full.tiles.filter(t => t.kind === 'spell' && t.ratios).map(t => t.id),[])
        })
        await check('filters',async () => {
          await find('Ячейки III круга','.hud-tray button')
          await clean('level-filter')
          await find('Все')
          await find('Заклинания')
          await clean('spell-deck')
          await find('Все')
          assert.deepEqual(ids(await inspect()),ids(full))
        })
        await check('settings', async () => {
          for (let i=0;i<2;i++) await find('Убрать ряд')
          assert.equal((await clean('two-rows')).rows,2)
          for (let i=0;i<2;i++) await find('Добавить ряд')
          assert.deepEqual(ids(await inspect()),ids(full))
          await find('Панель закреплена')
          assert.ok((await inspect()).tiles.every(t => t.drag))
          const source = await center('[data-tile-id="field-jump"]')
          const dest = await center('[data-tile-id="hide"]')
          await hover(...source)
          const mouse = (type,x,y,buttons) => page.command('Input.dispatchMouseEvent',{ type,x,y,buttons,button:'left',clickCount:1 })
          await mouse('mousePressed',...source,1)
          for (let i=1;i<=8;i++) {
            await mouse('mouseMoved',source[0]+(dest[0]-source[0])*i/8,source[1]+(dest[1]-source[1])*i/8,1)
            await wait(80)
          }
          await mouse('mouseReleased',...dest,0)
          await wait(500)
          await find('Панель открыта')
          const moved = await clean('moved')
          assert.deepEqual(ids(moved).sort(),ids(full).sort())
          assert.ok(moved.tiles.every(t => !t.drag))
          await page.navigate(url)
          await page.waitForSelector('#hero-ribbon')
          await wait(2800)
          const restored = await clean('restored')
          assert.equal(restored.rows,4)
          assert.deepEqual(ids(restored),ids(moved))
          assert.notDeepEqual(ids(moved),ids(full))
        })
        await start()
        await check('cancel', async () => {
          await find('Огненный шар',fire)
          await page.waitForSelector('.ribbon-circles')
          await snap('circles')
          console.log(await read('.ribbon-circles'))
          await escape()
          assert.equal(await read('.ribbon-circles'),undefined)
          await escape()
        })
        for (const level of ['III','IV','VI']) await check('circle-' + level,async () => {
          await find('Огненный шар',fire)
          await find('Ячейки ' + level + ' круга','.ribbon-circles button')
          await hover(1120,510)
          await snap('aim-' + level)
          const state = await inspect()
          assert.deepEqual(state.levels,full.levels)
          assert.ok(state.preview?.startsWith('Ячейки ' + level + ' круга'),state.preview)
          assert.deepEqual(sent,[])
          if (level !== 'VI') return escape()
          for (const type of ['mousePressed','mouseReleased']) await page.command('Input.dispatchMouseEvent',{type,x:1120,y:510,button:'left',clickCount:1})
          await wait(2400)
          await snap('impact')
          assert.equal(sent.length,1)
          assert.equal(sent[0].spell_id,'fireball')
          assert.equal(sent[0].slot_level,6)
          assert.equal(orders[1].resources.spell_slots_6.current,orders[0].resources.spell_slots_6.current-1)
          const after = await inspect()
          assert.deepEqual(after.levels.slice(0,5),full.levels.slice(0,5))
          assert.match(after.levels[5],/0 из 1/)
        })
        await finish('ribbon.mp4')
      }
      save('results',{problems,errors})
      if (problems.length || errors.length) process.exitCode = 1
    })
  } finally { await cleanup?.() }
}
