// Из корня после сборки клиента и test-hooks с SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR.
// node eval/throw-items-browser.mjs --record
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { expectStatus, registerUser, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { demoBrowser } from './spells-demo-browser.mjs'

const dir = resolve('tmp/taste26/item-actions', String(Date.now()))
mkdirSync(dir, { recursive: true })
console.log(dir)
const cleanup = []
const size = { width: 1600, height: 960 }
const torch = 'srd_5_2_1:torch'
const pickup = '[data-tile-id="pickup"]:enabled'
const bag = battle => battle.view.players.find(p => p.id === 'hero-1').inventory
const count = battle => bag(battle).reduce((sum, item) => sum + (item.catalog_id === torch ? item.quantity : 0), 0)
const containers = battle => battle.view.loot_containers?.containers ?? []
const ground = battle => containers(battle).filter(c => c.kind === 'dropped' && c.status === 'available')
const events = battle => battle.frames.flatMap(frame => frame.gameEvents ?? [])
const save = (name, data) => writeFileSync(resolve(dir, name + '.json'), JSON.stringify(data, null, 2))

async function openRoom(server) {
  const { client: host } = await setupAdmin(server)
  const { client: guest, user } = await registerUser(server)
  const config = {
    mapId: 'ruined-hall',
    party: [{ source: 'class', classId: 'fighter', level: 5, x: 1, y: 2 }],
    enemies: [{ monsterId: 'dnd_5e_2014:monster:ogre', x: 8, y: 3 }],
  }
  const rooms = '/api/combat-lab/rooms'
  const { code } = expectStatus(await host.post(rooms, { config, seed: 1 }))
  const room = rooms + '/' + code
  let lobby = expectStatus(await guest.post(room + '/join', {}))
  config.party.push({ source: 'class', classId: 'cleric', level: 5, x: 1, y: 5, ownerId: user.id })
  lobby = expectStatus(await host.post(room + '/setup', { version: lobby.version, config, seed: 1 }))
  for (const client of [host, guest]) lobby = expectStatus(await client.post(room + '/ready', { version: lobby.version, ready: true }))
  const play = room + '/play'
  expectStatus(await host.post(play, { version: lobby.version }))
  const read = async (client = host) => expectStatus(await client.get(play))
  async function endTurn() {
    const battle = await read()
    const client = battle.canAct ? host : guest
    return expectStatus(await client.post(play + '/step', {
      id: battle.id, version: battle.version, command: { command_type: 'EndTurn', actor_id: battle.actorId },
    }))
  }
  if (!(await read()).canAct) await endTurn()
  assert.equal((await read()).actorId, 'hero-1')
  return { host, guest, read, endTurn, play, url: server.baseUrl + '/?combatLab=1&sandbox=1&labRoom=' + code }
}

async function press(page, key, code) {
  for (const type of ['keyDown', 'keyUp']) await page.command('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: key === 'x' ? 88 : 27 })
}

async function aim(page, actor, offset) {
  const point = await page.evaluate(({ x, y }, offset) => {
    const cell = document.querySelector('[data-board3d-cell="' + x + ',' + y + '"]')
    const box = cell.getBoundingClientRect()
    return { x: box.left + box.width * (.5 + offset), y: box.top + box.height * .58 }
  }, actor, offset)
  await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await wait(350)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  }
  await page.waitForSelector('.throw-picker .confirm')
}

async function exercise([page, other], { host, guest, read, endTurn, play }) {
  const { start, finish, snap } = demoBrowser(page, dir)
  const orders = []
  page.on('Network.requestWillBeSent', ({ request }) => {
    if (request.method === 'POST' && request.url.endsWith(play + '/step')) orders.push(JSON.parse(request.postData).command)
  })
  async function after(previous) {
    for (let i = 0; i < 80; i++) {
      await wait(180)
      const battle = await read()
      if (battle.version === previous.version) continue
      assert.equal(battle.version, previous.version + 1)
      save('journal', { orders, events: events(battle) })
      return battle
    }
    assert.fail('Сервер не подтвердил ход ' + JSON.stringify(orders.at(-1)))
  }
  const initial = await read()
  const original = count(initial)
  const [first] = ground(initial)
  assert.equal(first?.items?.[0]?.catalog_id, torch, JSON.stringify(containers(initial)))
  assert.equal(containers(await read(guest)).find(c => c.id === first.id)?.items, undefined)
  await page.waitForSelector('[data-deck=common]')
  await page.click('[data-deck=common]')
  await page.waitForSelector(pickup)
  await wait(5400)
  await start()
  await snap('01-ground')
  await page.click(pickup)
  const taken = await after(initial)
  assert.equal(count(taken), original + 1)
  assert.equal(ground(taken).length, 0)
  const item = bag(taken).find(item => item.catalog_id === torch && item.quantity > (bag(initial).find(i => i.id === item.id)?.quantity ?? 0))
  assert.equal(item.weight, 1)
  const option = taken.view.mechanics.combat.throw_item_options.find(o => o.item_id === item.id)
  assert.equal(option.range_feet, 30)
  const choice = '.throw-picker button[data-throw-key="item:' + item.id + '"]'
  const actor = taken.frame.actors.find(a => a.id === taken.actorId)
  await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 440 })
  await page.waitForSelector('[data-tile-id=throw]:enabled')
  await wait(1400)
  await press(page, 'x', 'KeyX')
  await wait(450)
  await page.waitForSelector(choice, { timeoutMs: 3000 })
  assert.match(await page.evaluate(selector => document.querySelector(selector).innerText, choice), /0,45\s*кг.*9,14\s*м/s)
  await snap('02-choices')
  await page.click(choice)
  await aim(page, actor, .82)
  await snap('03-cancel')
  await press(page, 'Escape', 'Escape')
  await page.waitFor(() => !document.querySelector('.throw-picker'))
  const cancelled = await read()
  assert.equal(cancelled.version, taken.version)
  assert.equal(count(cancelled), original + 1)
  assert.equal(orders.length, 1)

  const far = await host.post(play + '/step', { id: taken.id, version: taken.version, command: {
    actor_id: taken.actorId, command_type: 'UseCombatAction', action_id: 'throw-item', item_id: item.id,
    to: { x: 9, y: 1 }, combat_point: { x: 13.75, z: 1.54 },
  } })
  assert.ok(far.status >= 400 && far.status < 500)
  assert.match(far.text, /THROW_OUT_OF_RANGE|дальности броска/)
  assert.equal((await read()).version, taken.version)
  await page.click('[data-tile-id="throw"]')
  await wait(450)
  await page.waitForSelector(choice, { timeoutMs: 3000 })
  await page.click(choice)
  await aim(page, actor, .89)
  await snap('04-target')
  await page.click('.throw-picker .confirm')
  const flight = await page.waitFor(() => !!document.querySelector('canvas[data-item-flight=true]'),
    { label: 'Полёт предмета', timeoutMs: 3500, intervalMs: 20 }).catch(() => false)
  if (flight) {
    await wait(580)
    await page.screenshot(resolve(dir, '04-flight.png'), { fullPage: false })
  }
  const thrown = await after(taken)
  const command = orders.at(-1)
  assert.equal(command.action_id, 'throw-item')
  assert.equal(command.item_id, item.id)
  const point = command.combat_point
  assert.ok(Math.hypot(point.x - command.to.x * 1.524, point.z - command.to.y * 1.524) > .01)
  assert.equal(count(thrown), original)
  const [drop] = ground(thrown)
  assert.equal(ground(thrown).length, 1)
  assert.equal(drop.items[0].catalog_id, torch)
  assert.equal(drop.items[0].quantity, 1)
  assert.deepEqual(drop.combat_point, point)
  assert.notEqual(drop.id, first.id)
  await snap('05-landing')
  const witness = await read(guest)
  const seen = ground(witness).find(c => c.id === drop.id)
  assert.deepEqual(seen?.combat_point, point)
  assert.equal(seen.can_inspect, false)
  assert.equal(seen.items, undefined)
  for (const event of events(witness)) {
    assert.equal(event.payload?.thrown_item?.item_id, undefined)
    assert.equal(event.payload?.container?.items, undefined)
  }
  save('landing', { flight, option, weight: item.weight, command, drop, seen, refused: far.status })
  await wait(1500)
  await other.screenshot(resolve(dir, '06-witness.png'), { fullPage: false })

  // Возвращаем герою взаимодействие с предметом на следующем ходу.
  await endTurn()
  if (!(await read()).canAct) await endTurn()
  const next = await read()
  assert.equal(next.actorId, taken.actorId)
  await page.waitForSelector(pickup)
  await page.click(pickup)
  const recovered = await after(next)
  assert.equal(count(recovered), original + 1)
  assert.equal(ground(recovered).length, 0)
  assert.deepEqual(orders.map(c => c.command_type), ['LootContainer', 'UseCombatAction', 'LootContainer'])
  assert.equal(orders.at(-1).container_id, drop.id)
  // Общая запись для зрителей скрывает подробности. Сверяем личный журнал героя.
  const journal = recovered.view.battleLog.filter(e => ['loot-taken', 'loot-container'].includes(e.type))
  save('journal', { orders, journal, events: events(recovered) })
  assert.deepEqual(journal.map(e => e.type), ['loot-taken', 'loot-container', 'loot-taken'])
  assert.deepEqual(journal.map(e => e.containerId), [first.id, drop.id, drop.id])
  assert.deepEqual(journal[1].thrownItem.combat_point, point)
  assert.ok(events(recovered).some(e => e.event_type === 'CombatActionUsed' && e.payload.action_id === 'throw-item'))
  await wait(800)
  await snap('07-recovered')
  await finish('item-actions.mp4')
  assert.ok(flight, 'Не замечена анимация брошенного факела')
}

try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-throw-browser-', env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.') },
  })
  const room = await openRoom(server)
  await withBrowser({ pageCount: 2, gpu: true, timeoutMs: 90000, windowSize: size }, async ({ pages }) => {
    const errors = []
    try {
      for (const i of [1, 0]) {
        const page = pages[i]
        page.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => errors.push(e.exception?.description ?? e.text))
        await page.command('Page.bringToFront')
        await page.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
        await page.command('Network.enable')
        const [name, value] = (i ? room.guest : room.host).cookie.split('=')
        await page.command('Network.setCookie', { name, value, url: server.baseUrl, path: '/' })
        await page.navigate(room.url)
        await page.waitForSelector('.lab-battle canvas')
      }
      await exercise(pages, room)
      assert.deepEqual(errors, [])
    } catch (error) {
      console.error(errors)
      for (const page of pages) {
        await page.screenshot(resolve(dir, 'error-' + page.index + '.png'), { fullPage: false }).catch(() => {})
        console.log(await page.evaluate(() => document.body.innerText.slice(-600)).catch(() => null))
      }
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
