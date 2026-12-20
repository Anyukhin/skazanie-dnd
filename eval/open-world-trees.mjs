// Запустите отдельный образец на 18945. До изменения графики — before, после — after.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const stage = process.argv[2]
assert.ok(['before','after'].includes(stage))
const root = resolve('tmp/open-world/trees')
const out = resolve(root,stage)
await mkdir(out,{recursive:true})
const baseline = stage === 'after' ? JSON.parse(await readFile(resolve(root,'before/frames.json'),'utf8')) : null
const selected = process.argv.slice(3)
const report = selected.length ? JSON.parse(await readFile(resolve(out,'frames.json'),'utf8').catch(()=>'{}')) : {}
function stats(values) {
  const sorted = values.slice().sort((a,b)=>a-b)
  return [0.5,0.95].map(q => Number(sorted[Math.ceil(sorted.length*q)-1].toFixed(2)))
}
await tour(out,selected,async ({page,move,leg,turn,zoom,toggle,read}) => {
  // Считаем вызовы WebGL2 со всеми проходами, включая карты теней.
  // Не синхронизируем GPU через finish/readPixels и не снимаем экран в замере.
  await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.drawCount = 0
    const proto = WebGL2RenderingContext.prototype
    for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']) {
      const original = proto[name]
      proto[name] = function() {
        window.drawCount++
        return original.apply(this,arguments)
      }
    }
  `})
  async function measure(name) {
    await wait(1600)
    const s = await read()
    assert.equal(s.high,!['grass','auto-arrival'].includes(name))
    if (baseline) assert.ok(Math.hypot(s.x-baseline[name].x,s.z-baseline[name].z)<.4,name)
    const result = await page.evaluate(async () => {
      const canvas = document.querySelector('#world')
      const gl = canvas.getContext('webgl2')
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      const gpu = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
      const frame = () => new Promise(resolve=>requestAnimationFrame(resolve))
      for(let i=0;i<20;i++) await frame()
      const deltas=[], calls=[]
      let then = await frame(), last = window.drawCount
      for(let i=0;i<120;i++){
        const now = await frame(), n = window.drawCount
        deltas.push(Number((now-then).toFixed(3)))
        calls.push(n-last)
        then=now
        last=n
      }
      return {gpu,width:canvas.width,height:canvas.height,deltas,calls}
    })
    const [medianMs,p95Ms] = stats(result.deltas)
    const [drawCalls,p95DrawCalls] = stats(result.calls)
    assert.ok(drawCalls > 0)
    assert.deepEqual([result.width,result.height],[1600,900])
    if (baseline) assert.equal(result.gpu,baseline[name].gpu)
    report[name] = {...s,medianMs,p95Ms,maxMs:Math.max(...result.deltas),drawCalls,p95DrawCalls,...result}
    console.log(name,medianMs,p95Ms,drawCalls,p95DrawCalls,s.x,s.z,result.gpu)
    await writeFile(resolve(out,'frames.json'),JSON.stringify(report,null,2))
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
  }
  await leg('auto',async()=>{
    await page.navigate('http://127.0.0.1:18945/?route=port')
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    await wait(800)
    for (const type of ['keyDown','keyUp']) {
      await page.command('Input.dispatchKeyEvent',{type,code:'KeyF',key:'f',windowsVirtualKeyCode:70})
    }
    await page.waitFor(()=>document.querySelector('#world').dataset.mode==='travel')
    await page.waitFor(()=>document.querySelector('#world').dataset.mode==='walk',{timeoutMs:90000})
    const finish = await read()
    assert.ok(Math.hypot(finish.x-1202,finish.z-186)<.35,JSON.stringify(finish))
    await wait(2200)
    await measure('auto-arrival')
    await toggle()
    await turn(135,-22)
    await measure('auto-harbor-wide')
    await turn(100,0)
    await measure('auto-slope')
    await turn(-100,0)
    await zoom(-290)
    await measure('auto-harbor-close')
  })
  await leg('city',async()=>{
    await toggle()
    await measure('city-G')
  })
  await leg('avenue',async()=>{
    await move('z',219)
    await move('x',1116)
    await zoom(-1540)
    await turn(625,-17)
    await wait(1800)
    const s = await read()
    assert.equal(s.high,false)
    assert.equal(s.inside,'')
    await page.screenshot(resolve(out,'avenue.png'),{fullPage:false})
    await writeFile(resolve(out,'avenue.json'),JSON.stringify(s,null,2))
    await turn(438,5)
    await wait(1000)
    await page.screenshot(resolve(out,'avenue-square.png'),{fullPage:false})
  })
  await leg('grass',async()=>{
    await move('z',301)
    await move('x',1111)
    await turn(486,123)
    await zoom(-840)
    await measure('grass')
  })
})
const builds = new Set(Object.values(JSON.parse(await readFile(resolve(out,'frames.json'),'utf8').catch(()=>'{}'))).map(s=>s.build))
if (!selected.length || selected.includes('avenue')) builds.add(JSON.parse(await readFile(resolve(out,'avenue.json'),'utf8')).build)
assert.equal(builds.size,1)
