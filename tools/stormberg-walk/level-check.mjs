import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'
import { testBundle } from './test-bundle.mjs'

const output = resolve(process.argv[2] ?? 'tmp/map-review/levels')
await mkdir(output, { recursive:true })
const tower = 'astohan-lomar-tower'
await withBrowser({ gpu:true, pageCount:1, timeoutMs:120000 }, async ({ pages:[page] }) => {
  if (process.argv[3]) await testBundle(page, process.argv[3])
  await page.command('Emulation.setDeviceMetricsOverride', { width:1280, height:800, deviceScaleFactor:1, mobile:false })
  await page.navigate('http://127.0.0.1:18849/app/preview.html#' + tower)
  const state = () => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  async function ready(id, level) {
    await page.waitFor((id,level) => {
      const current = JSON.parse(document.querySelector('canvas').dataset.state ?? 'null')
      return current?.id === id && (level == null || current.level === level) && !document.querySelector('#ws-notes').open
    }, { args:[id, level ?? null], label:id, timeoutMs:90000 })
    await wait(350)
  }
  const shot = name => page.screenshot(join(output, name + '.png'), { fullPage:false })
  const press = async code => {
    for (const type of ['keyDown','keyUp']) await page.command('Input.dispatchKeyEvent', {type, code, key:code})
    await wait(180)
  }
  async function point(x,z) {
    const level = (await state()).level
    await page.click('#plan-open')
    await shot('plan-' + level)
    const coords = await page.evaluate((x,z,level) => {
      const r = document.querySelector('#local-map').getBoundingClientRect()
      return { x:r.left + r.width * (level ? (x - 20) / 20 : x / 64), y:r.top + r.height * (level ? (z - 14) / 20 : z / 56) }
    }, x,z,level)
    for (const type of ['mousePressed','mouseReleased']) await page.command('Input.dispatchMouseEvent', {type,...coords,button:'left',clickCount:1})
    await page.waitFor(() => !document.querySelector('#walk-plan').open, { label:'Доступность перехода по плану' })
    await wait(200)
  }
  async function journal() {
    await page.click('#notes-open')
    await page.waitFor(() => document.querySelector('#ws-notes').open && !document.querySelector('#ws-text').readOnly)
  }
  const originals = []
  async function note(level) {
    await ready(tower,level)
    const s = await state()
    originals.push(s)
    await shot('before-' + level)
    await journal()
    await page.command('Input.insertText', {text:'Осмотр яруса ' + level})
    await page.click('#ws-save')
    await page.waitFor(n => document.querySelectorAll('#ws-list article').length === n, { args:[level+1] })
    await page.click('#ws-close')
  }
  await note(0)
  // В изолированном профиле есть одна созданная тестом запись.
  // Воспроизводим старый формат до появления поля level.
  await page.evaluate(() => new Promise((resolve,reject) => {
    const request = indexedDB.open('astohan-walk-notes')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('notes','readwrite')
      const store = tx.objectStore('notes')
      const read = store.getAll()
      read.onsuccess = () => {
        if (read.result.length !== 1 || read.result[0].text !== 'Осмотр яруса 0') return tx.abort()
        const item = read.result[0]
        delete item.view.level
        store.put(item)
      }
      tx.oncomplete = () => { db.close(); resolve(true) }
      tx.onabort = () => reject(tx.error)
    }
  }))
  await point(31.3,30.2)
  await press('KeyE')
  await note(1)
  await point(31.65,20.86)
  await press('KeyE')
  await note(2)
  await page.click('#prev')
  await ready('astohan-redstone')
  const results = []
  for (const level of [2,1,0]) {
    await journal()
    await page.click('#ws-search')
    await page.command('Input.insertText', {text:'Осмотр яруса ' + level})
    await page.waitFor(() => document.querySelectorAll('#ws-list article').length === 1)
    await page.click('.ws-go')
    await ready(tower, level)
    const current = await state()
    const before = originals[level]
    for (const key of ['level','room','doors','leaves']) assert.deepEqual(current[key], before[key], key)
    for (const key of ['x','z','yaw','zoom','pitch','distance','y']) assert.ok(Math.abs(current[key] - before[key]) < .001, key)
    await shot('after-' + level)
    results.push({before,current})
    console.log(current.room, current.x, current.y, current.z, current.yaw)
  }
  await writeFile(join(output,'levels.json'), JSON.stringify(results,null,2))
})
