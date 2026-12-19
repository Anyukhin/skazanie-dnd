// После запуска изолированного образца на 18945 выполните node eval/open-world-ao.mjs.
// Режимы глобального затемнения переключаются только в настоящем меню графики.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const out = resolve('tmp/open-world/ao')
await mkdir(out, { recursive: true })
const frames = {}
const panel = '#graphics-dialog[open] .world-graphics'

function stats(values) {
  const sorted = values.slice().sort((a,b) => a-b)
  return [0.5, 0.95].map(q => sorted[Math.ceil(sorted.length*q)-1])
}

await tour(out, [], async ({page, leg, move, turn, zoom, toggle, read}) => {
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.drawCount = 0
    const proto = WebGL2RenderingContext.prototype
    for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']) {
      const original = proto[name]
      proto[name] = function() {
        window.drawCount++
        return original.apply(this, arguments)
      }
    }
  ` })
  async function choose(value) {
    for (const type of ['keyDown','keyUp']) {
      await page.command('Input.dispatchKeyEvent', {type, code:'KeyP', key:'p'})
    }
    await page.waitForSelector(panel)
    const result = await page.evaluate((panel,value) => {
      const fields = [...document.querySelectorAll(panel+' select')]
      const field = fields.at(-1)
      const options = [...field.options].map(o => o.value)
      if (options.includes(value)) {
        field.value = value
        field.dispatchEvent(new Event('change', {bubbles:true}))
      }
      return { options, others: fields.slice(0,-1).map(f => f.value) }
    }, panel,value)
    assert.deepEqual(result.options, ['0','0.6','1','1.5'])
    await page.waitFor((panel,value) => [...document.querySelectorAll(panel+' select')].at(-1).value === value,
      {args:[panel,value],label:'Значение глобального затемнения'})
    await page.click('#graphics-close')
    await page.waitFor(() => !document.querySelector('#graphics-dialog').open)
    return result.others
  }
  async function sample() {
    await wait(1200)
    return page.evaluate(async () => {
      const canvas = document.querySelector('#world')
      const gl = canvas.getContext('webgl2')
      const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      const frame = () => new Promise(requestAnimationFrame)
      for (let i=0; i<20; i++) await frame()
      const deltas = [], calls = []
      let then = await frame(), last = window.drawCount
      for (let i=0; i<120; i++) {
        const now = await frame(), n = window.drawCount
        deltas.push(Number((now-then).toFixed(3)))
        calls.push(n-last)
        then = now
        last = n
      }
      return {gpu, width:canvas.width, height:canvas.height, deltas, calls,
        glError:gl.isContextLost() ? 'lost' : gl.getError()}
    })
  }
  async function pair(name, inside = '') {
    const initial = await read()
    assert.equal(initial.high, name === 'city-G')
    assert.equal(initial.inside,inside)
    let otherSettings
    for (const value of ['0','1']) {
      const settings = await choose(value)
      if (otherSettings) assert.deepEqual(settings,otherSettings)
      otherSettings = settings
      const result = await sample()
      assert.equal(result.glError,0)
      assert.deepEqual([result.width,result.height],[1600,900])
      const state = await read()
      for (const k of ['x','z','inside','high','build']) assert.equal(state[k],initial[k])
      const [medianMs,p95Ms] = stats(result.deltas)
      const [drawCalls,p95DrawCalls] = stats(result.calls)
      assert.ok(drawCalls > 0)
      const id = name + '-' + value
      frames[id] = {...state,occlusion:Number(value),settings,medianMs,p95Ms,drawCalls,p95DrawCalls,...result}
      await page.screenshot(resolve(out,id+'.png'), {fullPage:false})
      await writeFile(resolve(out,'frames.json'), JSON.stringify(frames,null,2))
      console.log(id,medianMs,p95Ms,drawCalls,p95DrawCalls,state.x,state.z)
    }
  }
  await leg('city',async () => {
    await pair('square')
    await toggle()
    await pair('city-G')
  })
  await leg('tavern',async () => {
    await move('z',219); await move('x',1114); await move('z',212); await move('x',1122.3)
    await turn(341,78)
    await pair('tavern','astohan-stormberg-tavern-3')
  })
  await leg('alchemy',async () => {
    await move('z',246.2); await move('x',1113); await move('z',237.55)
    await zoom(-730); await turn(148,60)
    await pair('alchemy','astohan-stormberg-shop-38')
  })
  assert.equal(Object.keys(frames).length,8)
  assert.equal(new Set(Object.values(frames).map(f=>f.build)).size,1)
})
