// После сборки и запуска отдельного образца на 18945 выполните node eval/open-world-graphics.mjs.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const out = resolve('tmp/open-world/graphics')
await mkdir(out, { recursive: true })
const defaults = ['standard', '1', '1', '720', '24', '720', '2048', '1.5', '1', true, false]
const maximum = ['world', '2.5', '2', '2600', '64', '2600', '4096', '2', '1.5', true, true]

await tour(out, [], async ({ page, leg, toggle, read, move }) => {
  await page.command('Log.enable')
  page.on('Log.entryAdded',({entry})=>{if(/INVALID_OPERATION|WebGL:/.test(entry.text))console.log(entry.text.slice(0,200))})
  const panel = '#graphics-dialog[open] .world-graphics'
  const controls = () => page.evaluate(() => [
    ...Array.from(document.querySelectorAll('.world-graphics select'), field => field.value),
    ...Array.from(document.querySelectorAll('.world-graphics input'),field=>field.checked),
  ])
  const position = async () => {
    const { x, z, inside } = await read()
    return { x, z, inside }
  }
  const choose = (index, value) => page.evaluate((index, value) => {
    const field = document.querySelectorAll('.world-graphics select')[index]
    field.value = value
    if (field.value !== value) throw Error('Нет варианта ' + value)
    field.dispatchEvent(new Event('change', { bubbles: true }))
  }, index, value)
  const checkGL = async () => {
    const problem = await page.evaluate(() => {
      const gl = document.querySelector('#world').getContext('webgl2')
      return gl.isContextLost() ? 'Потерян контекст WebGL' : gl.getError()
    })
    assert.equal(problem, 0, 'Ошибка WebGL '+problem+' при настройках '+JSON.stringify(await controls()))
  }

  // Проверяем фактический проход карты теней несколько кадров подряд.
  const shadowPasses = () => page.evaluate(async () => {
    const gl = document.querySelector('#world').getContext('webgl2')
    const viewport = gl.viewport
    const sizes = new Set()
    gl.viewport = function (x, y, w, h) {
      if (w === h) sizes.add(w)
      return viewport.call(this, x, y, w, h)
    }
    try {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame)
      return [...sizes]
    } finally { gl.viewport = viewport }
  })

  await leg('graphics', async () => {
    const start = await position()
    await move('z', Number(start.z) + 1.5)
    await wait(400)
    const walked = await position()
    assert.notEqual(walked.z, start.z)
    for (const type of ['keyDown', 'keyUp']) {
      await page.command('Input.dispatchKeyEvent', { type, code: 'KeyP', key: 'p' })
    }
    await page.waitForSelector(panel)
    assert.deepEqual(await controls(), defaults)
    await checkGL()
    assert.ok((await shadowPasses()).includes(2048))
    for(const range of ['32','80','160','320','720','1400','2600']){
      await choose(3,range)
      await wait(120)
      assert.equal((await controls())[3],range)
      assert.equal((await controls())[4],'24')
      assert.equal((await controls())[5],'720')
      await checkGL()
    }
    await page.click(panel+' input[name=vegetationAA]')
    assert.equal((await controls())[9],false)
    await wait(250);await checkGL()
    for(const blades of ['12','24','40','64']){
      await choose(4,blades)
      await wait(180)
      assert.deepEqual((await controls()).slice(3,6),['2600',blades,'720'])
      await checkGL()
    }
    await choose(6, '0')
    assert.deepEqual(await shadowPasses(), [])
    await checkGL()
    await choose(7, '0.75')
    assert.equal(await page.evaluate(() => document.querySelector('#world').width), 1200)
    await checkGL()
    for (const level of ['0', '0.6', '1']) {
      await choose(8, level)
      await page.evaluate(async () => {
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
      })
      assert.equal((await controls())[8], level)
      await checkGL()
    }
    for (let i = 0; i < maximum.length - 2; i++) await choose(i, maximum[i])
    await page.click(panel+' input[name=vegetationAA]')
    await page.click(panel + ' input[name=fps]')
    await page.waitFor(() => /FPS/.test(document.querySelector('#fps').innerText))
    assert.deepEqual(await controls(), maximum)
    assert.ok((await shadowPasses()).includes(4096))
    assert.deepEqual(await position(), walked)
    await page.screenshot(resolve(out, 'settings.png'), { fullPage: false })
    await page.click('#graphics-close')
    await page.waitFor(() => !document.querySelector('#graphics-dialog').open)
    await checkGL()

    await page.navigate('http://127.0.0.1:18945/', { timeoutMs: 60000 })
    await page.waitFor(() => document.querySelector('#world')?.dataset.mode === 'walk', { timeoutMs: 60000 })
    await page.waitForSelector('#fps')
    await page.click('#graphics')
    await page.waitForSelector(panel)
    assert.deepEqual(await controls(), maximum)
    await page.click('#graphics-close')
    await toggle()
    const state = await read()
    assert.equal(state.high, true)
    const sample = await page.evaluate(async () => {
      const canvas = document.querySelector('#world')
      const gl = canvas.getContext('webgl2')
      const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      const frame = () => new Promise(requestAnimationFrame)
      for (let i = 0; i < 20; i++) await frame()
      const deltas = []
      let last = await frame()
      for (let i = 0; i < 120; i++) {
        const now = await frame()
        deltas.push(Number((now - last).toFixed(3)))
        last = now
      }
      return { gpu, width: canvas.width, height: canvas.height, deltas }
    })
    const sorted = sample.deltas.slice().sort((a, b) => a - b)
    const percentile = q => sorted[Math.ceil(sorted.length * q) - 1]
    const metrics = { medianMs: percentile(.5), p95Ms: percentile(.95) }
    console.log('G', metrics, sample.width, sample.height, sample.gpu)
    await writeFile(resolve(out, 'frames.json'), JSON.stringify({ ...state, ...sample, ...metrics }, null, 2))
    await page.screenshot(resolve(out, 'maximum-G.png'), { fullPage: false })
    await checkGL()
    const beforeReset = await position()
    await page.click('#graphics')
    await page.waitForSelector(panel)
    await page.click(panel + ' button')
    assert.deepEqual(await controls(), defaults)
    assert.equal(await page.evaluate(() => document.querySelector('#fps').hidden), true)
    assert.ok((await shadowPasses()).includes(2048))
    assert.deepEqual(await position(), beforeReset)
    await checkGL()
  })
})
