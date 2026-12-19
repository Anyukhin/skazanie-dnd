import assert from 'node:assert/strict'
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'

const url = process.argv.includes('--mill-luna') ? 'http://127.0.0.1:18862/' : 'http://127.0.0.1:18861/'
await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 90000 }, async ({ pages: [page] }) => {
  const errors = []
  await page.command('Network.enable')
  page.on('Runtime.consoleAPICalled', event => {
    if (event.type === 'error') errors.push(event.args.map(arg => arg.value ?? arg.description).join(' '))
  })
  page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text))
  page.on('Network.requestWillBeSent', ({ request, initiator }) => {
    if (request.url.startsWith(url) && request.method !== 'GET') errors.push([request.method, request.url])
    if (/^https?:/.test(request.url) && !request.url.startsWith(url)
      && initiator.stack?.callFrames.some(frame => frame.url.startsWith(url))) {
      errors.push(['Внешний запрос приложения', new URL(request.url).origin])
    }
  })
  page.on('Network.responseReceived', ({ response }) => {
    if (response.url.startsWith(url) && response.status !== 200) errors.push(response.url)
  })
  await page.command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  const state = () => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  async function press(code, ms = 0) {
    const key = code.replace('Key', '')
    await page.command('Input.dispatchKeyEvent', { type: 'keyDown', key, code })
    if (ms) await wait(ms)
    await page.command('Input.dispatchKeyEvent', { type: 'keyUp', key, code })
  }
  const ready = id => page.waitFor(id => {
    const data = document.querySelector('canvas').dataset.state
    return data && JSON.parse(data).id === id && document.querySelector('#loading').hidden
  }, { args: [id], label: id, timeoutMs: 60000 })
  const mill = 'astohan-mittlayd'
  await page.navigate(url + '#' + mill + '/inn')
  await ready(mill)
  const start = await state()
  console.log('Вход', start.x, start.z, start.action)
  assert.match(start.action, /Фема/)
  for (const name of [/Фема/, /Йост/, /Книга/]) {
    await press('KeyE')
    await page.waitForSelector('#mill-dialog[open]')
    const title = await page.evaluate(() => document.querySelector('#mill-name').textContent)
    assert.match(title, name)
    if (!title.startsWith('Книга')) {
      const field = '#mill-dialog .mill-ask input'
      await page.waitForSelector(field)
      await page.type(field, 'Кто сегодня у переправы?')
      assert.equal(await page.evaluate(selector => document.querySelector(selector).value, field), 'Кто сегодня у переправы?')
    }
    await press('KeyW', 220)
    await press('KeyP')
    assert.equal((await state()).x, start.x)
    assert.equal((await state()).z, start.z)
    assert.equal(await page.evaluate(() => document.querySelector('#walk-plan').open), false)
    await page.click('#mill-dialog button')
    await press('KeyQ')
  }
  await press('F8')
  await page.waitForSelector('.me-close')
  await press('KeyW', 250)
  await press('KeyM')
  await press('KeyP')
  await press('KeyN')
  assert.equal((await state()).z, start.z)
  assert.equal(await page.evaluate(() => document.querySelectorAll('dialog[open]').length), 0)
  await press('F8')
  await press('KeyN')
  await page.waitFor('document.querySelector("#ws-notes").open && !document.querySelector("#ws-text").readOnly')
  await page.type('#ws-text', 'Проверка у стойки')
  await page.click('#ws-save')
  await page.waitForSelector('#ws-list article img')
  await page.click('#ws-close')
  await press('KeyW', 1450)
  const near = await state()
  assert.ok(near.z > start.z && near.z < 14.2, 'Стойка должна остановить героя')
  await press('KeyS', 450)
  assert.ok((await state()).z < near.z)
  await press('KeyA', 250)
  const left = await state()
  await press('KeyD', 250)
  assert.notEqual((await state()).x, left.x)
  await press('KeyR')
  await page.waitFor(z => JSON.parse(document.querySelector('canvas').dataset.state).z === z, { args: [start.z] })
  await press('KeyP')
  await page.waitForSelector('#walk-plan[open]')
  // Южная дверь постоялого двора выходит на улицу.
  await page.evaluate(() => {
    const chart = document.querySelector('#local-map')
    const bounds = chart.getBoundingClientRect()
    chart.dispatchEvent(new MouseEvent('click', {
      clientX: bounds.left + bounds.width * 70.5 / 84, clientY: bounds.top + bounds.height * 17.85 / 70,
    }))
  })
  await page.waitFor('!document.querySelector("#walk-plan").open')
  await wait(160)
  const door = await state()
  console.log('Улица', door.x, door.z, door.action)
  assert.match(door.action, /Открыть дверь/)
  await press('KeyE')
  await wait(700)
  assert.notDeepEqual((await state()).doors, door.doors)
  // Повернуться к проёму и пройти с улицы в зал настоящим шагом.
  await press('ArrowRight', Math.max(0, (Math.PI * 2 - door.yaw) / 2.15 * 1000))
  await press('KeyW', 1450)
  assert.ok((await state()).z < 17, 'Южная дверь должна пропускать героя')
  await press('KeyM')
  await page.click('#map-list a[href="#astohan-mittlayd"]')
  await wait(200)
  assert.notEqual((await state()).z, start.z)
  await press('KeyM')
  await page.click('#mill-link')
  await wait(200)
  assert.equal((await state()).z, start.z)
  await press('KeyM')
  await page.click('#tavern-link')
  await ready('stormberg-tavern')
  assert.equal(await page.evaluate(() => document.querySelectorAll('#mill-dialog,.me-open').length), 0)
  await press('KeyM')
  await page.click('#mill-link')
  await ready(mill)
  assert.equal(await page.evaluate(() => document.querySelectorAll('#mill-dialog,.me-open').length), 2)
  assert.equal((await state()).z, start.z)
  assert.deepEqual(errors, [])
  console.log('Проверены беседы, книга, редактор, заметки, движение, дверь и возврат в Митглайд.')
})
