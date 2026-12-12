import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { withBrowser, wait } from '../../.agent-tasks/browser.mjs'
import { recorder } from './movie.mjs'

const output = resolve(process.argv[2] || 'tmp/stormberg-walk/tavern')
await mkdir(output, { recursive: true })
const record = process.argv.includes('--movie')
const url = 'http://127.0.0.1:18849/' + (process.argv.includes('--preview') ? 'app/preview.html' : '')
const errors = []
await withBrowser({ gpu: true, pageCount: 1, timeoutMs: 120000 }, async ({ pages: [page] }) => {
  await page.command('Network.enable')
  await page.command('Emulation.setDeviceMetricsOverride', { width:1280, height:800, deviceScaleFactor:1, mobile:false })
  page.on('Runtime.exceptionThrown', event => { errors.push(event.exceptionDetails.exception?.description); console.log(errors.at(-1)) })
  page.on('Runtime.consoleAPICalled', event => {
    if (event.type === 'error') { errors.push(event.args.map(arg => arg.description ?? arg.value).join(' ')); console.log(errors.at(-1)) }
  })
  page.on('Network.responseReceived', ({ response }) => {
    if (response.url.startsWith('http://127.0.0.1:18849/') && response.status !== 200) { errors.push([response.status, response.url]); console.log(errors.at(-1)) }
  })
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    const next = requestAnimationFrame.bind(window)
    let tick, time
    window.requestAnimationFrame = fn => {
      if (!document.querySelector('canvas')?.dataset.state) return next(t => { time = t; fn(t) })
      tick = fn
    }
    window.advance = n => { while (n--) tick(time += 50) }
  ` })
  const tavern = 'stormberg-tavern', gallery = 'astohan-stormberg'
  const state = () => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  const image = async name => {
    const s = await state()
    console.log(name, s.x.toFixed(2), s.z.toFixed(2), s.action, s.tavern?.talking)
    await page.screenshot(join(output, name + '.png'), { fullPage:false })
    await writeFile(join(output, name + '.json'), JSON.stringify(s, null, 2))
  }
  const advance = n => page.evaluate(count => window.advance(count), n)
  const key = (code, down) => page.command('Input.dispatchKeyEvent', {
    type: down ? 'keyDown' : 'keyUp', code, key: code === 'KeyE' ? 'у' : code.replace('Key', ''),
  })
  async function press(code) { await key(code, true); await key(code, false) }
  const video = record ? recorder(output, 'tavern.mp4', page, key, state, advance) : null
  const shot = async (count, codes = [], dx = 0, dy = 0) => {
    if (video) return video.shoot(count, codes, dx, dy)
    if (dx || dy) {
      const mouse = (type, x, y, buttons) => page.command('Input.dispatchMouseEvent', { type, x, y, buttons, button: 'left' })
      await mouse('mouseMoved', 640, 360, 0)
      await mouse('mousePressed', 640, 360, 1)
      await mouse('mouseMoved', 640 + dx, 360 + dy, 1)
      await mouse('mouseReleased', 640 + dx, 360 + dy, 0)
    }
    for (const code of codes) await key(code, true)
    await advance(count)
    for (const code of codes) await key(code, false)
  }
  const ready = async id => {
    await page.waitFor(id => {
      const data = document.querySelector('canvas').dataset.state
      return data && JSON.parse(data).id === id && !!window.advance
    }, { args:[id], label:id, timeoutMs:70000 })
    await wait(300)
  }
  try {
    await page.navigate(url + '#' + tavern)
    await ready(tavern)
    await image('hall')
    const start = (await state()).tavern
    assert.equal(start.people.length, 8)
    await shot(58)
    await image('guests')
    assert.ok((await state()).tavern.people.some((actor, i) => Math.hypot(actor.x - start.people[i].x, actor.z - start.people[i].z) > .05))
    await shot(29, ['KeyA'])
    await shot(15, [], -218, 26)
    await image('table')
    await press('KeyE')
    await shot(33)
    const speaker = (await state()).tavern.talking
    await image('question')
    assert.ok(speaker)
    await press('Digit1')
    await shot(44)
    await image('answer')
    assert.equal((await state()).tavern.people.find(actor => actor.id === speaker).choice, 0)
    await press('Escape')
    await shot(6)
    assert.equal((await state()).tavern.talking, null)
    await press('KeyR')
    await advance(8)
    await shot(27, [], 628)
    await shot(20, ['KeyW'])
    await shot(8)
    await image('exit')
    assert.match((await state()).action, /Выйти/)
    await press('KeyE')
    await ready(gallery)
    await shot(9)
    await image('porch')
    await shot(32, [], 628, -14)
    await image('entrance')
    assert.match((await state()).action, /Войти/)
    await press('KeyE')
    await ready(tavern)
    await shot(37, ['KeyW'])
    await shot(29, [], 92)
    await image('return')
    await page.click('#maps-open')
    await image('selector')
    assert.equal(await page.evaluate(() => document.querySelectorAll('#map-list a').length), 14)
    await page.click('#tavern-link')
    assert.deepEqual(errors, [])
  } finally { await video?.finish() }
})
