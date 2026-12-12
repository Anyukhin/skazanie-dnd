import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'

const output = resolve(process.argv[2] || 'tmp/stormberg-walk/all')
const url = 'http://127.0.0.1:18849/' + (process.argv.includes('--preview') ? 'app/preview.html' : '')
await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 120000 }, async ({ pages: [page] }) => {
  await page.command('Emulation.setDeviceMetricsOverride', { width:1280, height:800, deviceScaleFactor:1, mobile:false })
  await page.navigate(url + '#astohan-forgotten-cliffs')
  const state = () => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  await page.waitFor(() => document.querySelector('canvas').dataset.state, { label:'Склон', timeoutMs:90000 })
  assert.equal((await state()).id, 'astohan-forgotten-cliffs')
  await page.click('#plan-open')
  const { x, y } = await page.evaluate(() => {
    const rect = document.querySelector('#local-map').getBoundingClientRect()
    return { x:rect.left + rect.width * 30.5 / 62, y:rect.top + rect.height * 48.5 / 56 }
  })
  for (const type of ['mousePressed', 'mouseReleased']) {
    await page.command('Input.dispatchMouseEvent', {type, x, y, button:'left', clickCount:1})
  }
  await page.waitFor(() => !document.querySelector('#walk-plan').open, { label:'Переход по плану' })
  await wait(180)
  const base = await state()
  console.log('У подножия', base.x, base.y, base.z)
  assert.ok(base.y < .1 && Math.abs(base.x - 30.5) < .25)
  await page.screenshot(join(output, 'steps.png'), {fullPage:false})
  const key = (code, down) => page.command('Input.dispatchKeyEvent', { type:down?'keyDown':'keyUp', code, key:code })
  for (const [code, target] of [['KeyW', 1], ['KeyS', 0]]) {
    await key(code, true)
    try {
      await page.waitFor(y => {
        const s = JSON.parse(document.querySelector('canvas').dataset.state)
        return Math.abs(s.y - y) < .07 && (y ? s.z < 45 : s.z > 48)
      }, { args:[target], timeoutMs:12000, label: code })
    } finally { await key(code, false) }
    const p = await state()
    console.log(code, p.x, p.y, p.z, 'Камера', p.distance)
    assert.ok(p.distance > .57)
    await page.screenshot(join(output, target ? 'uphill.png' : 'downhill.png'), {fullPage:false})
  }
})
