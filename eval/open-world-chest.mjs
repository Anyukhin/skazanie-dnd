// После сборки клиента и Rust с test-hooks задайте SKAZANIE_RUST_SERVER_BIN и DND_DATA_DIR.
// --double проверяет перенос одной вещи двойным щелчком по названию в стопке.
// --video сохраняет запись действий двух игроков в MP4 через ffmpeg.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { wait, withBrowser } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { worldChestState } from '../test/kit/world-chest.mjs'
import { frame, openParty, press } from './open-world-errands.mjs'

const code = 'CITY-CHEST'
const double = process.argv.includes('--double')
const panel = '[data-world-chest][role=dialog]'
const chest = state => state.world_chests?.find(c => c.id === 'world-chest-stormberg-square')
const output = resolve(REPO_ROOT, 'tmp/taste26/chest-qa', String(Date.now()))
const size = { width: 1440, height: 900 }
const snap = (page, name) => page.screenshot(resolve(output, name + '.png'), { fullPage: false })
const cleanup = []
mkdirSync(output, { recursive: true })
console.log(output)
try {
  const server = await startTestServer({ after: fn => cleanup.push(fn) }, {
    storagePrefix: 'skazanie-chest-', env: { DND_DATA_DIR: process.env.DND_DATA_DIR || REPO_ROOT },
  })
  const { client: admin } = await setupAdmin(server)
  const state = worldChestState(code)
  state.mechanics.positions.leif.world.z = 203
  Object.assign(state.players[0], { character: 'Руна', species: 'Эльф', abilityGeneration: { speciesOptionId: 'elf' }, appearanceV1: {
    version: 1, heightCm: 170, face: 'oval', hair: 'long', beard: 'none', build: 'slim',
    skinTone: 'porcelain', hairColor: 'white', eyeColor: 'blue',
  } })
  state.players[1].character = 'Лейф'
  await createCampaign(admin, { code, state })
  const seats = await Promise.all(state.players.map(({ id }) => addPlayer(server, admin, code, { heroIds: [id] })))
  const read = async i => expectStatus(await seats[i].client.get('/api/rooms/' + code)).state
  await withBrowser({ gpu: true, pageCount: 2, timeoutMs: 90000, windowSize: size }, async ({ pages }) => {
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
      await checkChest(pages, read)
      assert.deepEqual(errors, [])
    } catch (error) {
      console.error(errors)
      for (const [i, page] of pages.entries()) {
        await snap(page, 'error-' + i).catch(() => {})
        console.log(await page.evaluate(frame => {
          const w = document.querySelector(frame)?.contentWindow
          return [w?.partyError, w?.document.querySelector('#hint')?.textContent,
            document.querySelector('[data-world-chest]')?.outerHTML, document.body.innerText.slice(0, 170)]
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
      writeFileSync(resolve(output, 'chest.ffconcat'), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n')
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'concat', '-i', 'chest.ffconcat', '-vf', 'fps=30',
        '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', 'chest.mp4'], { cwd: output, windowsHide: true })
    },
  }
}

async function button(page, title, inside = panel) {
  const point = await page.evaluate((inside, title) => {
    const node = Array.from(document.querySelectorAll(inside + ' button:enabled')).find(b =>
      (b.getAttribute('aria-label') || b.textContent).trim() === title)
    if (!node) throw Error('Нет кнопки «' + title + '»')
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

async function checkChest([me, friend], read) {
  assert.equal(chest(await read(0)), undefined)
  const video = await recorder([me, friend])
  await video.show(me)
  await snap(me, '01-square')
  await open(me)
  await contents(me, [2, 2])
  await wait(1200)
  await snap(me, '02-open')
  const items = chest(await read(0)).items
  assert.deepEqual(items.map(i => i.quantity), [2, 2])
  await open(friend)
  await contents(friend, [2, 2])
  const commands = []
  if (double) {
    me.on('Network.requestWillBeSent', ({ request }) => {
      if (!request.postData?.includes('LootContainer')) return
      const data = JSON.parse(request.postData)
      const command = data.command || data
      if (command.command_type === 'LootContainer') commands.push(command.lines)
    })
    await clickName(me, 'Факел', 1)
    await selected(me, [0, 2])
    const torch = panel + ' [data-chest-item]:last-child'
    await button(me, 'Уменьшить', torch)
    await selected(me, [0, 1])
    await button(me, 'Увеличить', torch)
    await selected(me, [0, 2])
    assert.deepEqual(commands, [])
    await snap(me, '03-selected')
    await clickName(me, 'Сухой паёк', 2)
    await me.waitFor(() => window.chestDouble === 1, { label: 'Двойной щелчок ЛКМ на названии пайка' })
    await receipt(me, [items[0]])
    await selected(me, [0, 2])
    assert.deepEqual(commands, [[{ item_instance_id: items[0].item_instance_id, quantity: 1 }]])
  } else {
    await button(me, 'Увеличить', panel + ' [data-chest-item]')
    await selected(me, [1, 0])
    await snap(me, '03-selected')
    await button(me, 'Забрать выбранное')
    await receipt(me, [items[0]])
  }
  await Promise.all([me, friend].map(page => contents(page, [1, 2])))
  await wait(1300)
  await snap(me, '04-partial')
  await video.show(friend)
  await snap(friend, '05-synced')
  await button(friend, 'Забрать всё')
  await Promise.all([me, friend].map(page => contents(page, [])))
  await receipt(friend, items)
  await wait(1100)
  await snap(friend, '06-empty')
  await video.show(me)
  await button(me, 'Закрыть сундук')
  await me.waitFor(panel => !document.querySelector(panel), { args: [panel] })
  await wait(950)
  await open(me)
  await contents(me, [])
  await wait(1100)
  await snap(me, '07-reopened')
  for (const [i, page] of [me, friend].entries()) {
    const state = await read(i)
    assert.equal(chest(state).status, 'emptied')
    const player = state.players.find(p => p.id === (i ? 'leif' : 'runa'))
    assert.deepEqual(items.map(item => player.inventory.filter(entry => entry.catalog_id === item.catalog_id)
      .reduce((n, entry) => n + entry.quantity, 0)), i ? [1, 2] : [1, 0])
    if (i) await video.show(page)
    await button(page, 'Закрыть сундук')
    await page.click('.rail-item[aria-label="Инвентарь"]')
    await page.waitFor(items => items.every(({ name, quantity }) => Array.from(document.querySelectorAll('.inv-tile'))
      .some(tile => tile.getClientRects().length && tile.querySelector('.inv-tile-name')?.textContent === name
        && (tile.querySelector('.inv-tile-qty')?.textContent ?? '×1') === '×' + quantity)),
    { args: [player.inventory.map(({ name, quantity }) => ({ name, quantity }))], label: 'Полученные вещи в инвентаре' })
    await wait(1400)
    await snap(page, '08-inventory-' + player.id)
  }
  if (double) assert.equal(commands.length, 1)
  await video.finish()
  console.log('Руна взяла одну вещь, Лейф забрал оставшиеся три. Сундук пуст у обоих.')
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

async function clickName(page, name, count) {
  const point = await page.evaluate((name, video) => {
    const node = Array.from(document.querySelectorAll('[data-chest-item] b')).find(b => b.textContent.startsWith(name))
    const target = node.closest('button')
    const range = document.createRange()
    range.setStart(node.firstChild, 0)
    range.setEnd(node.firstChild, name.length)
    const rect = range.getBoundingClientRect()
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    if (!target.contains(document.elementFromPoint(x, y))) throw Error('Название закрыто: ' + name)
    const dialog = node.closest('dialog')
    window.chestDouble = 0
    dialog.addEventListener('dblclick', e => {
      if (e.isTrusted && e.button === 0 && target.contains(e.target)) window.chestDouble++
    }, { once: true })
    // В записи помечаем только реальные нажатия. Метка не перехватывает мышь.
    if (video && !dialog.dataset.recording) {
      dialog.dataset.recording = 'true'
      dialog.addEventListener('mousedown', e => {
        if (!e.isTrusted || e.button !== 0) return
        const ring = document.createElement('span')
        ring.style.cssText = 'pointer-events:none;position:fixed;z-index:10000;width:36px;height:36px;border:3px solid #ffdf78;border-radius:100%;margin:-18px;box-shadow:0 0 5px #341c00'
        ring.style.left = e.clientX + 'px'
        ring.style.top = e.clientY + 'px'
        if (e.detail === 2) {
          ring.textContent = '×2'
          ring.style.cssText += ';font:bold 20px/42px sans-serif;text-indent:45px;color:#ffe9ac;text-shadow:0 1px 3px black'
        }
        dialog.append(ring)
        ring.animate([{ transform: 'scale(.72)' }, { transform: 'scale(1)', offset: .25 },
          { opacity: 0, transform: 'scale(1.3)' }], e.detail === 2 ? 1100 : 550).finished.then(() => ring.remove())
      })
    }
    return { x, y }
  }, name, process.argv.includes('--video'))
  await page.command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await wait(400)
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    if (clickCount > 1) await wait(90)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await page.command('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount })
    }
  }
}
