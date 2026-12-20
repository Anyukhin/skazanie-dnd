import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'

const output = resolve(process.argv[2] || 'tmp/stormberg-walk/all')
const url = 'http://127.0.0.1:18849/'
const maps = await (await fetch(url + 'app/maps.json')).json()
assert.equal(maps.length, 14)
const resources = new Set(), errors = []
const record = process.argv.includes('--movie')
await mkdir(output, { recursive: true })
await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 120000 }, async ({ pages: [page] }) => {
  await page.command('Network.enable')
  page.on('Runtime.exceptionThrown', event => { errors.push(event.exceptionDetails.exception?.description); console.log(errors.at(-1)) })
  page.on('Runtime.consoleAPICalled', event => { if (event.type === 'error') {errors.push(event.args.map(arg => arg.description ?? arg.value).join(' ')); console.log(errors.at(-1))} })
  page.on('Network.responseReceived', ({ response }) => {
    if (!response.url.startsWith(url)) return
    if (response.status !== 200) { errors.push([response.status, response.url]); console.log(errors.at(-1)) }
    if (response.url.startsWith(url + 'assets/')) resources.add(new URL(response.url).pathname.slice(8))
  })
  await page.command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  const image = name => page.screenshot(join(output, name + '.png'), { fullPage: false })
  const state = () => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  const key = (code, down) => page.command('Input.dispatchKeyEvent', {
    type: down ? 'keyDown' : 'keyUp', code, key: code === 'KeyW' ? 'ц' : code.replace('Key', ''),
  })
  const tap = async code => { await key(code, true); await key(code, false) }
  const ready = id => page.waitFor(id => {
    const data = document.querySelector('canvas').dataset.state
    return data && JSON.parse(data).id === id && document.querySelector('#loading').hidden
  }, { args: [id], label: id, timeoutMs: 90000 })
  if (record) await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    const next = requestAnimationFrame.bind(window)
    let tick, time
    window.requestAnimationFrame = fn => {
      if (!document.querySelector('canvas')?.dataset.state) return next(t => { time = t; fn(t) })
      tick = fn
    }
    window.advance = () => { tick(time += 50) }
  ` })
  await page.navigate(url + (process.argv.includes('--preview') ? 'app/preview.html' : ''))
  const encoder = record ? spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-framerate', '20', '-vcodec', 'mjpeg', '-i', 'pipe:0', '-an',
    '-c:v', 'libx264', '-crf', '18', '-preset', 'fast', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', join(output, 'tour.mp4')], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] }) : null
  const exit = encoder && once(encoder, 'exit')
  async function clip(count, still = false) {
    if (!encoder) return
    let frame
    for (let i = 0; i < count; i++) {
      if (!still) await page.evaluate(() => window.advance())
      if (!frame || !still) {
        const { data } = await page.command('Page.captureScreenshot', { format: 'jpeg', quality: 94, fromSurface: true })
        frame = Buffer.from(data, 'base64')
      }
      if (!encoder.stdin.write(frame)) await once(encoder.stdin, 'drain')
    }
  }
  try {
    const results = []
    for (const [i, {id}] of maps.entries()) {
      const t = performance.now()
      if (i) await tap('PageDown')
      await ready(id)
      await wait(300)
      const start = await state()
      if (!(start.scenery > 0)) errors.push([id, 'Декор не подключён'])
      await image(id)
      await clip(4)
      if (!i) {
        await page.click('#maps-open')
        await image('list')
        await clip(27, true)
        await page.click('#walk-maps button')
      }
      if (i === 5 || i === 12) {
        await page.click('#plan-open')
        await image(id + '-plan')
        await clip(15, true)
        await page.click('#walk-plan button')
      }
      await key('KeyW', true)
      if (record) await clip(26)
      else {
        await page.waitFor(() => JSON.parse(document.querySelector('canvas').dataset.state).walking, { label:'Движение ' + id, timeoutMs: 9000 })
        await wait(500)
      }
      await key('KeyW', false)
      if (record) await clip(5)
      else await wait(200)
      const finish = await state()
      if (i === 5) {
        await tap('KeyN')
        await page.waitFor(() => document.querySelector('#ws-notes').open && !document.querySelector('#ws-text').readOnly,
          { label: 'Заметки' })
        const paused = await state()
        await page.command('Input.insertText', { text: 'У поворота тропы стоит добавить указатель к мосту.' })
        await key('KeyW', true)
        await clip(3)
        await key('KeyW', false)
        assert.equal((await state()).x, paused.x)
        assert.equal((await state()).z, paused.z)
        await image('note-new')
        await clip(19, true)
        await page.click('#ws-save')
        await page.waitFor(() => document.querySelector('#ws-list article img')?.naturalWidth > 0, { label: 'Снимок в заметках' })
        await image('note-saved')
        await clip(22, true)
        await page.click('#ws-close')
      }
      const delta = Math.hypot(finish.x - start.x, finish.z - start.z)
      console.log(id, Math.round(performance.now()-t), start.room, start.distance.toFixed(2), delta.toFixed(2), errors.length)
      results.push({ id, start, finish, delta })
      await writeFile(join(output, 'results.json'), JSON.stringify(results, null, 2))
      await writeFile(join(output, 'resources.json'), JSON.stringify([...resources].sort(), null, 2) + '\n')
    }
    await page.click('#next')
    await ready(maps[0].id)
    await page.click('#prev')
    await ready(maps.at(-1).id)
    await page.click('#maps-open')
    await page.click('#walk-maps button')
    await page.click('#notes-open')
    await page.waitFor(() => document.querySelector('.ws-go') !== null, { label: 'Вернуться к точке' })
    await page.click('.ws-go')
    await ready('astohan-wild-forest')
    await image('return')
    const restored = await state()
    for (const k of ['x', 'z', 'yaw', 'zoom']) assert.ok(Math.abs(restored[k] - results[5].finish[k]) < .02, k)
    await clip(12)
    assert.deepEqual(errors, [])
    assert.ok(results.every(item => item.delta > .08))
  } finally {
    if (encoder) {
      encoder.stdin.end()
      assert.equal((await exit)[0], 0)
    }
  }
})
