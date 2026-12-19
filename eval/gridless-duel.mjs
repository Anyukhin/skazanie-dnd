// Запуск из корня с SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR (каталог с dist).
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { startTestServer } from '../test/kit/http.mjs'

const dir = resolve('tmp/duel-proof', String(Date.now()))
mkdirSync(dir, { recursive: true })
console.log(dir)
const key = randomBytes(32).toString('hex')
let cleanup
const server = await startTestServer({ after: fn => { cleanup = fn } }, {
  env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.'), DND_FRIENDS_OWNER_KEY: key },
  storagePrefix: 'gridless-duel-',
})
const width = 1440, height = 900
try {
  await withBrowser({ pageCount: 1, gpu: true, windowSize: { width, height } }, async browser => {
    const [page] = browser.pages
    await page.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const requests = new Map(), orders = [], errors = []
    await page.command('Network.enable')
    page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description || exceptionDetails.text))
    page.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (request.method === 'POST' && request.url.includes('/combat-lab/play')) {
        requests.set(requestId, JSON.parse(request.postData))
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
        console.log(JSON.stringify(record))
        writeFileSync(dir + '/orders.json', JSON.stringify(orders, null, 2))
      } catch (error) { errors.push(error.message) }
    })
    const snap = async name => {
      await wait(450)
      await page.screenshot(dir + '/' + name + '.png', { fullPage: false })
      console.log(name)
    }
    const hover = (x, y) => page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    const click = async (x, y) => {
      await hover(x, y)
      await wait(150)
      for (const type of ['mousePressed', 'mouseReleased']) {
        await page.command('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
      }
      await wait(300)
    }
    const button = async name => {
      const locate = text => {
        for (const el of document.querySelectorAll('button')) {
          if (el.disabled || ![el.innerText.trim(), el.ariaLabel, el.title].includes(text)) continue
          el.scrollIntoView({ block: 'center', behavior: 'instant' })
          const box = el.getBoundingClientRect()
          if (box.width && box.height) return [box.x + box.width / 2, box.y + box.height / 2]
        }
      }
      await page.waitFor(locate, { args: [name], label: name })
      await click(...await page.evaluate(locate, name))
    }
    const frames = []
    const capture = process.argv.includes('--record')
    page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      writeFileSync(dir + '/' + frames.length + '.jpg', Buffer.from(data, 'base64'))
      frames.push(metadata.timestamp)
      void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
    })
    const url = server.baseUrl + '/?combatLab=1&sandbox=1'
    await page.navigate(server.baseUrl + '/favicon.ico')
    assert.equal(await page.evaluate(async key => (await fetch('/api/auth/owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, nickname: 'Тест' }),
    })).ok, key), true)
    await page.navigate(url)
    const startDuel = async () => {
      await button('Добавить героя')
      await page.evaluate(() => {
        const select = document.querySelector('.combat-lab-bestiary > label select')
        select.value = 'dnd_5e_2014:monster:ogre'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await button('Добавить')
      await button('Начать бой')
      await page.waitForSelector('.lab-battle canvas')
      await page.waitFor(() => document.fonts.status === 'loaded')
    }
    try {
      await startDuel()
      await wait(4500)
      await snap('start')
      const order = async (version, type) => {
        for (let i = 0; i < 120 && orders.length < version && !errors.length; i++) await wait(100)
        assert.deepEqual(errors, [])
        const row = orders[version - 1]
        assert.equal(row?.version, version, JSON.stringify(row))
        assert.equal(row.command?.command_type, type)
        return row
      }
      const hero = row => row.actors.find(actor => actor.id === 'hero-1').combat_point
      const ogre = row => row.actors.find(actor => actor.id === 'enemy-ogre-1')
      const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
      const offCenter = ({ to, combat_point }) => {
        assert.ok(distance(combat_point, { x: to.x * 1.524, z: to.y * 1.524 }) > 0.01)
      }
      assert.equal(ogre(await order(1)).hp, 59)
      if (capture) await page.command('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: width, maxHeight: height })
      await wait(850)
      // Положение камеры и панели рассчитано на окно 1440 × 900 и карту «Соляная пристань».
      await click(370, 866)
      await wait(700)
      await click(186, 787)
      await hover(888, 414)
      await snap('aim')
      await click(888, 414)
      const bolt = await order(2, 'CastSpell')
      assert.equal(bolt.command.spell_id, 'fire-bolt')
      assert.equal(ogre(bolt).hp, 50)
      await wait(2600)
      let last = hero(bolt), walked = 0
      for (const [i, [x, y]] of [[635, 383], [650, 388], [662, 394], [674, 398]].entries()) {
        await hover(x, y)
        await wait(450)
        await click(x, y)
        if (!i) await snap('route')
        await click(x, y)
        const move = await order(3 + i, 'MoveActor')
        offCenter(move.command)
        const point = hero(move)
        assert.ok(distance(point, move.command.combat_point) < 1e-8)
        const step = distance(point, last)
        assert.ok(i ? step > 0 && step < 1.524 : step > 4)
        walked += step
        last = point
        await wait(i ? 1050 : 1850)
      }
      assert.deepEqual(orders[4].command.to, orders[5].command.to)
      await hover(301, 505)
      await snap('walk')
      const remaining = (9.144 - walked).toFixed(2).replace('.', ',')
      assert.ok(await page.evaluate(text => document.body.innerText.includes(text), remaining))
      await click(1050, 738)
      await button('Завершить')
      assert.match((await order(7, 'EndTurn')).events.join(' '), /Огр.*реакции/)
      await snap('reaction')
      await button('Щит')
      const shield = await order(8, 'UseCombatAction')
      assert.equal(shield.command.action_id, 'cast:shield')
      assert.match(shield.events.join(' '), /Атака не попала/)
      await wait(3200)
      await click(312, 720)
      await hover(826, 445)
      await snap('area')
      await click(826, 445)
      const fire = await order(9, 'CastSpell')
      assert.equal(fire.command.spell_id, 'fireball')
      offCenter(fire.command)
      assert.equal(ogre(fire).hp, 37)
      await wait(2800)
      await snap('impact')
      await button('Повтор')
      await button('Вперёд на запись')
      await page.waitFor(() => document.querySelector('[aria-label="Запись боя"]')?.value === '1')
      await snap('replay')
      await button('Вернуться в бой')
      assert.equal(orders.length, 9)
      await button('Автобой')
      const auto = await order(10)
      assert.match(auto.events.join(' '), /Тактика/)
      await button('Пауза')
      await button('Вручную')
      await snap('manual')
      if (capture) {
        await page.command('Page.stopScreencast')
        const list = frames.map((t, i) => "file '" + i + ".jpg'\nduration " + Math.max(.01, (frames[i + 1] ?? t + 1) - t))
        writeFileSync(dir + '/frames.txt', list.join('\n') + "\nfile '" + (frames.length - 1) + ".jpg'\n")
      }
      await page.navigate(url)
      await page.waitForSelector('.lab-battle canvas')
      await wait(2000)
      const saved = await page.evaluate(async () => (await (await fetch('/api/admin/combat-lab/play')).json()).frame.actors)
      assert.deepEqual(hero({ actors: saved }), last)
      assert.equal(ogre({ actors: saved }).hp, 37)
      await snap('reload')
      await page.navigate('about:blank')
      await server.restart()
      await page.navigate(server.baseUrl + '/?combatLab=1&sandbox=1')
      // Песочница хранит пошаговую дуэль в памяти процесса. Проверяем новый старт с тем же набором бросков.
      await startDuel()
      assert.equal(orders[10]?.version, 1)
      assert.deepEqual(orders[10]?.actors, orders[0].actors)
      await wait(1500)
      await snap('restart')
      assert.deepEqual(errors, [])
      console.log('OK', { walked, remaining, frames: frames.length })
    } catch (error) {
      await snap('failure')
      console.error(errors, await page.evaluate(() => document.body.innerText.slice(0, 900)))
      throw error
    }
  })
} finally {
  await cleanup()
}
