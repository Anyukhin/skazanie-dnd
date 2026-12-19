// После сборки клиента и Rust с test-hooks задайте SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR.
// --route-only проверяет путь и цены по HTTP без Chrome. --video записывает экраны двух игроков через ffmpeg.
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer, sendCommand } from '../test/kit/http.mjs'
import { worldChestState } from '../test/kit/world-chest.mjs'
import { frame, openParty, press, clickChoice, waitForParty } from './open-world-errands.mjs'

const code = 'MARKED-SALE'
const receiptText = 'Паёк × 2, Факел × 2. Получено 5 см 2 мм.'

async function privateReceipt(read) {
  const own = (await read(0)).messages.filter(line => line.text?.endsWith(receiptText))
  assert.equal(own.length, 1)
  assert.ok(!(await read(1)).messages.some(line => line.id === own[0].id || line.text?.includes(receiptText)))
  return own[0].text
}
const merchant = '/api/campaigns/' + code + '/merchants/astohan-stormberg-shop-38'
const panel = '[data-world-chest][role=dialog]'
const chest = state => state.world_chests?.find(c => c.id === 'world-chest-stormberg-square')
const output = resolve(REPO_ROOT, 'tmp/taste26/sale-features', String(Date.now()))
const size = { width: 1440, height: 900 }
const snap = (page, name) => page.screenshot(resolve(output, name + '.png'), { fullPage: false })
const cleanup = []
mkdirSync(output, { recursive: true })
console.log(output)
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-marked-sale-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
  })
  const { client: admin } = await setupAdmin(server)
  const state = worldChestState(code)
  state.mechanics.positions.leif.world.z = 203
  Object.assign(state.players[0], { character: 'Руна', species: 'Эльф', abilityGeneration: { speciesOptionId: 'elf' }, appearanceV1: {
    version: 1, heightCm: 170, face: 'oval', hair: 'long', beard: 'none', build: 'slim',
    skinTone: 'porcelain', hairColor: 'white', eyeColor: 'blue',
  } })
  state.players[1].character = 'Лейф'
  for (const player of state.players) {
    player.currency = { gold: 6 }
    player.inventory = [
      { id: 'food', name: 'Паёк', catalog_id: 'srd_5_2_1:rations-one-day', quantity: 3 },
      { id: 'blade', name: 'Кинжал', catalog_id: 'srd_5_2_1:dagger', type: 'weapon', quantity: 1, equipped: true },
    ]
  }
  await createCampaign(admin, { code, state })
  const seats = await Promise.all(state.players.map(({ id }) => addPlayer(server, admin, code, { heroIds: [id] })))
  const read = async i => expectStatus(await seats[i].client.get('/api/rooms/' + code)).state
  const client = seats[0].client
  const hero = async () => (await read(0)).players.find(p => p.id === 'runa')
  if (process.argv.includes('--route-only')) {
    const container_id = 'world-chest-stormberg-square'
    expectStatus(await sendCommand(client, code, 'open', { command_type: 'OpenWorldChest', actor_id: 'runa', container_id }))
    const {item_instance_id} = chest(await read(0)).items[1]
    expectStatus(await sendCommand(client, code, 'take', { command_type: 'LootContainer', actor_id: 'runa', container_id, lines: [{item_instance_id, quantity: 2}] }))
    await walk(client)
    const view = expectStatus(await client.get(merchant + '?actor_id=runa')).merchant_view
    const torch = view.sell_quotes.find(q => q.catalog_id === 'srd_5_2_1:torch')
    const payout = 2 * (torch.unit_price_cp + view.sell_quotes.find(q => q.item_id === 'food').unit_price_cp)
    const request = { idempotency_key: 'marked-sale-repeat', command: {
      command_type: 'BarterItems', actor_id: 'runa', expected_state_version: view.expected_state_version,
      offer: [{item_id:'food',quantity:2},{item_id:torch.item_id,quantity:2}], request: [], gold_cp: 0, expected_payout_cp: payout,
    }}
    const sell = () => client.post(merchant + '/commands', request)
    expectStatus(await sell())
    const after = await hero()
    assert.equal(balance(after),600+payout)
    assert.deepEqual(after.inventory.map(i=>[i.id,i.quantity]), [['food',1],['blade',1]])
    await privateReceipt(read)
    await server.restart()
    assert.deepEqual(assets(await hero()),assets(after))
    expectStatus(await sell())
    assert.deepEqual(assets(await hero()),assets(after))
    console.log(await privateReceipt(read))
    console.log('Перезапуск и повтор продажи', balance(after), 'мм, без дублей')
  } else await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: size }, async ({ pages }) => {
    const errors = []
    try {
      for (const i of [1, 0]) {
        const page = pages[i]
        await page.command('Page.bringToFront')
        await page.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
        await openParty(page, server.baseUrl, code, state.players[i].id, seats[i].client, errors)
        console.log('В мире', state.players[i].id)
        // Поворачиваем камеру мышью от ратуши к сундуку на площади.
        await turn(page, i ? -535 : -529, 181, -570)
      }
      await checkSale(pages, read, client, server)
      assert.deepEqual(errors, [])
    } catch (error) {
      console.error(errors)
      for (const [i, page] of pages.entries()) {
        await snap(page, 'error-' + i).catch(() => {})
        console.log(await page.evaluate(frame => {
          const w = document.querySelector(frame)?.contentWindow
          return [w?.partyError, w?.document.querySelector('#hint')?.textContent,
            document.querySelector('[data-world-chest]')?.outerHTML, document.body.innerText.slice(-1300)]
        }, frame).catch(() => null))
      }
      throw error
    }
  })
} finally {
  for (const fn of cleanup.reverse()) await fn()
}


async function turn(page, dx, dy, zoom) {
  const cmd = data => page.command('Input.dispatchMouseEvent', data)
  const point = { x: 700, y: 380 }
  await cmd({ type: 'mousePressed', ...point, button: 'right', buttons: 2, clickCount: 1 })
  point.x += dx
  point.y += dy
  await cmd({ type: 'mouseMoved', ...point, button: 'right', buttons: 2 })
  await cmd({ type: 'mouseReleased', ...point, button: 'right', clickCount: 1 })
  await cmd({ type: 'mouseWheel', x: 700, y: 380, deltaX: 0, deltaY: zoom })
  await wait(850)
}

async function recorder(pages) {
  if (!process.argv.includes('--video')) return { show: page => page.command('Page.bringToFront'), finish: async () => {} }
  let current = pages[0]
  const frames = []
  for (const page of pages) {
    page.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      void page.command('Page.screencastFrameAck', { sessionId }).catch(() => {})
      if (page !== current || metadata.timestamp <= frames.at(-1)?.time) return
      const file = frames.length + '.jpg'
      writeFileSync(resolve(output, file), Buffer.from(data, 'base64'))
      frames.push({ file, time: metadata.timestamp })
    })
    await page.command('Page.startScreencast', { format: 'jpeg', quality: 92 })
  }
  return {
    async show(page) {
      current = page
      await page.command('Page.bringToFront')
      await wait(1000)
    },
    async finish() {
      for (const page of pages) await page.command('Page.stopScreencast')
      assert.ok(frames.length > 1)
      const timeline = frames.map(({ file, time }, i) => 'file ' + file + '\nduration ' +
        Math.max(.001, (frames[i + 1]?.time ?? time + .1) - time).toFixed(6))
      writeFileSync(resolve(output, 'sale.ffconcat'), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n')
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'concat', '-i', 'sale.ffconcat', '-vf', 'fps=30',
        '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', 'sale.mp4'], { cwd: output, windowsHide: true })
    },
  }
}

async function button(page, title, inside = panel) {
  const point = await page.evaluate((inside, title) => {
    const node = Array.from(document.querySelectorAll(inside + ' button:enabled')).find(b =>
      (b.getAttribute('aria-label') || b.querySelector(':scope > span')?.textContent || b.textContent).trim() === title)
    if (!node) throw Error('Нет кнопки «' + title + '»')
    node.scrollIntoView({ block: 'nearest' })
    const r = node.getBoundingClientRect()
    const x = r.x + r.width / 2, y = r.y + r.height / 2
    if (!node.contains(document.elementFromPoint(x, y))) throw Error('Кнопка «' + title + '» перекрыта')
    return { x, y }
  }, inside, title)
  await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await wait(350)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  }
}

async function open(page) {
  await page.waitFor(frame => {
    const hint = document.querySelector(frame).contentDocument.querySelector('#hint')
    return !hint.hidden && hint.innerText.includes('сундук ратуши')
  }, { args: [frame], label: 'Подсказка E у дорожного сундука' })
  await press(page, 'e', 'KeyE', 69)
  await page.waitForSelector(panel)
}

async function contents(page, amounts) {
  await page.waitFor((panel, amounts) => {
    const box = document.querySelector(panel)
    if (!box || !box.getClientRects().length) return false
    if (!amounts.length && !box.innerText.includes('В сундуке ничего не осталось')) return false
    const rows = [...box.querySelectorAll('[data-chest-item]')]
    return rows.length === amounts.length && rows.every((row, i) => Number(row.dataset.quantity) === amounts[i])
  }, { args: [panel, amounts], label: 'Содержимое сундука ' + amounts.join(', ') })
}

async function receipt(page, items) {
  await page.waitFor((panel, names) => {
    const message = document.querySelector(panel + ' [role=status]')?.innerText
    return message?.includes('В рюкзаке') && names.every(name => message.includes(name))
  }, { args: [panel, items.map(item => item.name)], label: 'Подтверждение переноса в рюкзак' })
}

async function selected(page, expected) {
  await page.waitFor(expected => {
    const values = Array.from(document.querySelectorAll('[data-chest-item] output'), node => Number(node.textContent))
    return values.length === expected.length && values.every((n, i) => n === expected[i])
  }, { args: [expected], label: 'Выбрано ' + expected.join(', ') })
  await wait(650)
}

async function quote(client) {
  return expectStatus(await client.get(merchant + '?actor_id=runa')).merchant_view.sell_quotes
}
async function walk(client) {
  const waypoints = [[1104,202.55],[1104,211],[1104,221],[1104,231],[1104,241],[1104,246.2],[1113,246.2],[1113,237.6],[1115.45,237.6]]
  for (const [i, [x,z]] of waypoints.entries()) {
    const result = await sendCommand(client, code, 'sale-walk-' + i, {
      command_type: 'MoveActor', actor_id: 'runa', world_walk: { version: 1, path: [{x,z}] },
    })
    assert.equal(result.status, 200, JSON.stringify([x,z,result.body.code,result.body.error]))
  }
}
function balance({ currency: { copper=0, silver=0, gold=0, platinum=0 } }) {
  return copper + silver*10 + gold*100 + platinum*1000
}

function assets({ inventory, currency }) {
  return { inventory, currency }
}

async function checkSale([me, friend], read, client, server) {
  const commands = []
  me.on('Network.requestWillBeSent', ({ request }) => {
    if (!request.postData?.includes('BarterItems')) return
    const {command} = JSON.parse(request.postData)
    if (command?.command_type === 'BarterItems') commands.push(command)
  })
  const inventory = '.rail-item[aria-label="Инвентарь"]'
  const food = '.inv-tile[aria-label^="Паёк"]'
  const mark = '.inv-detail-body button[aria-pressed]'
  const hero = async () => (await read(0)).players.find(p => p.id === 'runa')
  const capture = async name => {
    await wait(800)
    await snap(me, name)
    console.log(name)
  }
  const lines = async expected => {
    await me.waitFor(expected => {
      const inputs = document.querySelectorAll('.merchant-sale-line input[aria-label^="Продать ·"]')
      return inputs.length === Object.keys(expected).length && [...inputs].every(input =>
        input.valueAsNumber === expected[input.getAttribute('aria-label').split(' · ')[1]])
    }, { args: [expected], label: 'Состав предложения ' + JSON.stringify(expected) })
  }
  const propose = async () => {
    await button(me, 'Предложить отмеченное', '.merchant-address')
    await lines({ 'Паёк': 3, 'Факел': 2 })
  }
  const video = await recorder([me,friend])
  await video.show(me)
  await open(me)
  await contents(me, [2,2])
  await me.click('[data-chest-item]:nth-child(2) .world-chest-select')
  await selected(me, [0,2])
  const items = chest(await read(0)).items
  assert.equal(items[1].catalog_id, 'srd_5_2_1:torch')
  await capture('01-chest')
  await button(me, 'Взять на продажу')
  await contents(me, [2])
  await receipt(me, [items[1]])
  await capture('02-picked')
  await button(me, 'Закрыть сундук')
  await me.click(inventory)
  await me.waitForSelector('.inv-tile[aria-label^="Факел"][aria-label$="на продажу"]')
  await me.click('.inv-tile[aria-label^="Кинжал"]')
  await me.waitFor(() => document.querySelector('.inv-detail .item-card-name')?.textContent === 'Кинжал')
  assert.equal(await me.evaluate(mark => !!document.querySelector(mark), mark), false)
  await me.click(food)
  await me.waitForSelector(mark)
  await capture('03-inventory')
  await button(me, 'На продажу', '.inv-detail-body')
  await capture('04-marked')
  await button(me, 'Снять метку «На продажу» · ×3', '.inv-detail-body')
  await wait(450)
  await button(me, 'На продажу', '.inv-detail-body')
  await me.waitForSelector('.inv-tile[aria-label^="Паёк"][aria-label$="на продажу"]')
  await button(me, 'На продажу', '.inventory-categories')
  await me.waitFor(() => document.querySelectorAll('.inv-tile').length === 2)
  await capture('05-filter')
  await video.show(friend)
  await open(friend)
  await contents(friend,[2])
  await button(friend, 'Закрыть сундук')
  await friend.click(inventory)
  await friend.waitForSelector(food)
  assert.equal(await friend.evaluate(() => !!document.querySelector('.inv-tile [title="На продажу"]') ||
    document.querySelector('.inventory-categories').textContent.includes('На продажу')), false)
  await wait(750)
  await snap(friend, '06-leif')
  await walk(client)
  await video.show(me)
  await me.navigate(server.baseUrl + '/?room=' + code)
  await waitForParty(me,'runa')
  await me.waitFor(frame => {
    const hint = document.querySelector(frame).contentDocument.querySelector('#hint')
    return !hint.hidden && hint.innerText.includes('Теодор')
  }, { args:[frame], label: 'Подсказка лавки' })
  await press(me,'e','KeyE',69)
  await me.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#stock button:enabled')?.textContent.includes('Торговать'), {args:[frame]})
  await capture('07-theodore')
  await clickChoice(me, '#stock button:enabled', async () => {})
  await me.waitForSelector('.city-trade .merchant-customer')
  await capture('08-shop')
  const before = await hero()
  const quotes = await quote(client)
  const torch = quotes.find(q => q.catalog_id === 'srd_5_2_1:torch')
  const payout = 2 * (torch.unit_price_cp + quotes.find(q => q.item_id === 'food').unit_price_cp)
  assert.equal(quotes.find(q => q.item_id === 'blade').can_sell,false)
  await propose()
  await capture('09-draft')
  await me.click('button[aria-label="Убрать из предложения · Факел"]')
  await lines({ 'Паёк':3 })
  await capture('10-remove')
  await button(me, 'Отменить предложение', '.merchant-sale')
  await me.waitForSelector('.merchant-sell-panel')
  await propose()
  await me.waitForSelector('#merchant-trade-tab[aria-pressed=true]')
  await me.click('.merchant-sale-line input')
  await key(me,'Escape',27)
  await me.waitForSelector('.merchant-sell-panel')
  await capture('10a-escape')
  await propose()
  await button(me, 'К разговору', '.merchant-location')
  await me.waitFor(() => !document.querySelector('.city-trade'))
  await me.waitFor(frame => document.querySelector(frame).contentDocument.querySelector('#stock button:enabled')?.getClientRects().length, {args:[frame]})
  await clickChoice(me, '#stock button:enabled', async () => {})
  await me.waitForSelector('.city-trade .merchant-customer')
  await wait(750)
  assert.deepEqual(await hero(), before)
  assert.equal(commands.length,0)
  await propose()
  await me.click('.merchant-sale-line button[aria-label="Уменьшить · Паёк"]')
  await lines({ 'Паёк':2, 'Факел':2 })
  await capture('11-payout')
  await button(me, 'Продать отмеченное', '.merchant-sale')
  await me.waitFor(() => !document.querySelector('.merchant-sale'), {label:'Принята сделка'})
  await capture('12-sold')
  assert.equal(commands.length,1)
  const [sale] = commands
  assert.deepEqual(sale.request,[])
  assert.equal(sale.gold_cp,0)
  assert.equal(sale.expected_payout_cp,payout)
  assert.deepEqual(Object.fromEntries(sale.offer.map(line => [line.item_id,line.quantity])), {food:2,[torch.item_id]:2})
  const after = await hero()
  assert.equal(balance(after), balance(before) + payout)
  assert.deepEqual(Object.fromEntries(after.inventory.map(i => [i.id,i.quantity])), {food:1,blade:1})
  await button(me, 'Предложить отмеченное', '.merchant-address')
  await lines({ 'Паёк':1 })
  await capture('13-remainder')
  assert.equal(commands.length, 1)
  console.log(await privateReceipt(read))
  await me.click('.city-trade .merchant-close')
  await me.waitFor(() => !document.querySelector('.city-trade'))
  await press(me,'Escape','Escape',27)
  await wait(600)
  await returnToBoard(me)
  await me.waitFor(() => !document.querySelector('.open-world-party'))
  await me.waitForSelector('.chronicle-open')
  await me.click('.chronicle-open')
  await me.waitFor(text => document.querySelector('.chronicle-history[open]')?.innerText.replace(/\s+/gu,' ').includes(text), {
    args: [receiptText], label: 'Вся продажа в одной записи хроники',
  })
  assert.doesNotMatch(await me.evaluate(() => document.querySelector('.chronicle-history').innerText), /Тактика|Засада/u)
  await capture('14-receipt')
  await wait(1100)
  await me.click('[aria-label="Закрыть ленту"]')
  await checkJournal(me, read, capture)
  await video.finish()
  await server.restart()
  assert.deepEqual(assets(await hero()), assets(after))
  await privateReceipt(read)
  console.log('Сделка сохранена', sale, balance(before), balance(after))
}
async function key(page, key, windowsVirtualKeyCode) {
  for (const type of ['keyDown','keyUp']) {
    await page.command('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode })
  }
}

async function checkJournal(page, read, capture) {
  const sources = '.aj-rail select[aria-label="Источник записи"]'
  const note = 'Вернуться за травами к Теодору'
  async function type(selector, text) {
    await page.waitForSelector(selector)
    await page.click(selector)
    await page.command('Input.insertText', {text})
  }
  await page.click('.rail-item[aria-label="Задачи"]')
  await page.waitForSelector('.journal-sections')
  await button(page, 'Журнал', '.journal-sections')
  await page.waitForSelector(sources)
  assert.deepEqual(await page.evaluate(selector => Array.from(document.querySelector(selector).options, o => o.value), sources),
    ['all','narrator','player','system','roll'])
  await page.click(sources)
  await key(page,'ArrowDown',40)
  await key(page,'Enter',13)
  await type('.aj-rail input[aria-label="Поиск по репликам"]','Факел')
  await page.waitFor(() => document.querySelector('.journal-feed')?.innerText.includes('Факел'))
  await button(page,'Мой дневник','.aj-rail')
  await type('.aj-notes textarea',note)
  await button(page,'Записать','.aj-notes')
  await type('.aj-rail input[aria-label="Поиск по дневнику"]','травами')
  await page.waitFor(note => document.querySelector('.aj-notes article')?.innerText.includes(note), { args:[note] })
  assert.equal(await page.evaluate(() => !!document.querySelector('.aj-rail select, .journal-feed')),false)
  await capture('15-diary')
  await button(page,'К репликам','.aj-rail')
  await page.waitForSelector(sources)
  assert.deepEqual(await page.evaluate(selector => [document.querySelector(selector).value,
    document.querySelector('.aj-rail input').value, !!document.querySelector('.aj-notes')],sources),['narrator','Факел',false])
  await capture('16-messages')
  await button(page,'Мой дневник','.aj-rail')
  await page.waitFor(() => document.querySelector('.aj-rail input')?.value === 'травами')
  for (const i of [0,1]) assert.ok(!JSON.stringify(await read(i)).includes(note))
}
