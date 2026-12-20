// Проверка локальной сборки. Запускается при работающем serve.mjs.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'

const output = resolve(process.argv[2] ?? 'tmp/astohan-atlas')
const url = 'http://127.0.0.1:18847/'
const { entries } = await (await fetch(url + 'atlas.json')).json()
const resources = new Set()
const errors = []
const captures = join(output, 'screenshots')
await mkdir(captures, { recursive: true })
await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 60000 }, async ({ pages: [page] }) => {
  await page.command('Network.enable')
  await page.command('Network.setCacheDisabled', { cacheDisabled: true })
  page.on('Runtime.exceptionThrown', event => errors.push(event.exceptionDetails.exception?.description))
  page.on('Runtime.consoleAPICalled', event => { if (event.type === 'error') errors.push(event.args.map(arg => arg.value).join(' ')) })
  page.on('Network.responseReceived', ({ response }) => {
    if (!response.url.startsWith(url)) return
    if (response.status !== 200) errors.push([response.status, response.url])
    else if (response.url.startsWith(url + 'assets/')) resources.add(new URL(response.url).pathname.slice(8))
  })
  await page.command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 940, deviceScaleFactor: 1, mobile: false })
  await page.navigate(url)
  const ready = entry => page.waitFor(id => {
    const { dataset } = document.querySelector('canvas')
    return dataset.ready === 'true' && dataset.locationId === id && Number(dataset.frames) > 0
  }, { args: [entry.map.locationId], label: entry.name, timeoutMs: 60000 })
  const image = name => page.screenshot(join(captures, name + '.png'), { fullPage: false })
  const frame = () => page.evaluate(() => Number(document.querySelector('canvas').dataset.frames))
  async function action(id) {
    const previous = await frame()
    await page.click('#' + id)
    await page.waitFor(n => Number(document.querySelector('canvas').dataset.frames) > n, { args: [previous], label: id, timeoutMs: 30000 })
  }
  for (const [index, entry] of entries.entries()) {
    const start = performance.now()
    if (index) await page.click('nav a[href="#' + entry.id + '"]')
    await ready(entry)
    await wait(250)
    assert.equal(await page.evaluate(() => document.querySelector('h2').textContent), entry.name)
    await image(entry.id)
    console.log(entry.id, Math.round(performance.now() - start), resources.size, errors.length)
    await action('right')
    if (!index) {
      await action('in')
      await image('turn')
      await action('reset')
    }
    await writeFile(join(output, 'resources.json'), JSON.stringify([...resources].sort(), null, 2) + '\n')
  }
  await page.click('#next')
  await ready(entries[0])
  await page.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft' })
  await ready(entries.at(-1))
  await page.click('#next')
  await ready(entries[0])
  await image('return')
  await page.click('#world')
  await image('world')
  await page.click('#plan a[href="#astohan-lomar-tower"]')
  await ready(entries.find(entry => entry.id === 'astohan-lomar-tower'))
  await page.command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await wait(400)
  await image('mobile')
  await page.click('#mobile-world')
  await image('mobile-world')
  await page.click('#close')
  console.log('Ресурсов', resources.size)
  assert.deepEqual(errors, [])
})
