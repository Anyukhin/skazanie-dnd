import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'
import { testBundle } from './test-bundle.mjs'

const output = resolve(process.argv[2] ?? 'tmp/map-review/switch')
const folder = process.argv[3]
const standard = ['mittlayd','redstone','lomar-tower','stormberg','vulkanis-brazier','stormberg','lomar-tower','redstone']
const memory = process.argv.includes('--memory')
const route = memory ? Array.from({length:3}, () => standard.slice(0,5)).flat() : standard
await mkdir(output, { recursive:true })
const log = []
const errors = []
await withBrowser({ gpu:true, pageCount:1, timeoutMs:120000 }, async ({ pages:[page] }) => {
  await page.command('Emulation.setDeviceMetricsOverride', { width:1280, height:800, deviceScaleFactor:1, mobile:false })
  if (folder && folder !== 'live') await testBundle(page, folder)
  page.on('Runtime.exceptionThrown', event => { errors.push(event.exceptionDetails.exception?.description); console.log(errors.at(-1)) })
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    performance.setResourceTimingBufferSize(8000)
    window.samples = {}
    window.addEventListener('click', e => {
      if (e.target.closest('#map-list a')) window.start = performance.now()
    }, true)
    addEventListener('DOMContentLoaded', () => {
      const canvas = document.querySelector('body > canvas')
      let previous = ''
      new MutationObserver(() => {
        if (!canvas.dataset.state) return
        const {id} = JSON.parse(canvas.dataset.state)
        if (previous === id) return
        previous = id
        const click = window.start ?? 0, submitted = performance.now()
        requestAnimationFrame(() => {
          const now = performance.now()
          const times = performance.getEntriesByType('resource').filter(e => e.name.startsWith(location.origin+'/assets/') && e.startTime >= click)
          const stages = {}
          for (const mark of performance.getEntriesByType('mark')) {
            if (mark.startTime >= click && mark.name.startsWith('walk:')) stages[mark.name.slice(5)] = Math.round(mark.startTime - click)
          }
          window.samples[id] = {id, frameMs:Math.round(now-click), submitMs:Math.round(submitted-click), stages, requests:times.length,
            bytes:times.reduce((n,t)=>n+t.transferSize,0), lastAsset:Math.round(Math.max(0,...times.map(t=>t.responseEnd-click)))}
        })
      }).observe(canvas, { attributes:true, attributeFilter:['data-state'] })
    })
  ` })
  await page.navigate('http://127.0.0.1:18849/app/preview.html#astohan-' + route[0])
  for (const [index, slug] of route.entries()) {
    const id = 'astohan-' + slug
    if (index) {
      await page.evaluate(id => { delete window.samples[id] }, id)
      await page.click('#maps-open')
      await page.click('#map-list a[href="#' + id + '"]')
    }
    await page.waitFor(id => !!window.samples[id], { args:[id], label:id, timeoutMs:90000 })
    const record = await page.evaluate(id => window.samples[id], id)
    if (process.argv.includes('--movement')) {
      await page.command('Input.dispatchKeyEvent', { type:'keyDown', key:'ц', code:'KeyW' })
      const movement = await page.evaluate(async () => {
        const sample = []
        let last = performance.now()
        while (sample.length < 36) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          const t = performance.now()
          sample.push(t - last)
          last = t
        }
        const sorted = sample.slice(2).sort((a,b) => a - b)
        return { median: +sorted[17].toFixed(2), p95: +sorted[32].toFixed(2) }
      })
      await page.command('Input.dispatchKeyEvent', { type:'keyUp', key:'ц', code:'KeyW' })
      record.movementMs = movement
    }
    if (memory) {
      await page.command('HeapProfiler.collectGarbage')
      const heap = await page.command('Runtime.getHeapUsage')
      record.resources = await page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.resources))
      record.heapMB = Math.round(heap.usedSize / 1048576)
      record.buffersMB = Math.round(heap.backingStorageSize / 1048576)
    }
    log.push(record)
    console.log(JSON.stringify(record))
    await writeFile(join(output,'times.json'), JSON.stringify(log, null, 2))
    await wait(230)
    if (!memory && !process.argv.includes('--movement')) await page.screenshot(join(output, (index + 1) + '-' + slug + '.png'), {fullPage:false})
  }
  assert.deepEqual(errors, [])
})
