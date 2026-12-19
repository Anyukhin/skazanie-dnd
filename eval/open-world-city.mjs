// Запустите отдельный образец на 18945. До изменения графики — before, после — after.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const stage = process.argv[2]
assert.ok(['before','after'].includes(stage))
const root = resolve('tmp/open-world/capital')
const out = resolve(root,stage==='after' && process.argv.includes('--room') ? 'room' : stage)
await mkdir(out,{recursive:true})
const baseline = stage === 'after' ? JSON.parse(await readFile(resolve(root,'before/frames.json'),'utf8')) : null
const selected = process.argv.includes('--room') ? ['citadel'] : process.argv.slice(3)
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
    assert.equal(s.high,name.endsWith('-G'))
    if (baseline?.[name]) assert.ok(Math.hypot(s.x-baseline[name].x,s.z-baseline[name].z)<.4,name)
    if (stage==='after') {
      assert.ok(Number(s.crowd)>=0 && Number(s.walking)>=0 && Number(s.walking)<=Number(s.crowd),name)
      console.log(name,'В кадре',s.crowd,'в движении',s.walking)
    }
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
    if (baseline?.[name]) assert.equal(result.gpu,baseline[name].gpu)
    report[name] = {...s,medianMs,p95Ms,maxMs:Math.max(...result.deltas),drawCalls,p95DrawCalls,...result}
    console.log(name,medianMs,p95Ms,drawCalls,p95DrawCalls,s.x,s.z,result.gpu)
    await writeFile(resolve(out,'frames.json'),JSON.stringify(report,null,2))
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
  }
  await leg('square',async()=>{
    await measure('square')
    await toggle()
    await measure('city-G')
  })
  await leg('fish',async()=>{
    await move('z',219)
    await move('x',1149)
    await move('z',219)
    await turn(135,45)
    await measure('fish')
  })
  await leg('west',async()=>{
    await move('z',218)
    await move('x',1080)
    await move('z',217.25)
    await move('x',1059)
    await move('z',219)
    await turn(-135,45)
    await measure('cloth')
    await turn(135,-45)
    await move('x',1045)
    await move('z',216)
    await move('x',1045)
    await turn(-180,12)
    await measure('suburb')
    await turn(180,-12)
    await move('z',183)
    await move('x',1045)
    await turn(-140,15)
    await measure('approach')
    await toggle()
    await turn(-210,-20)
    await measure('approach-G')
  })
  if (stage==='after') await leg('citadel',async()=>{
    await page.navigate('http://127.0.0.1:18945/?route=citadel')
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    const start=await read()
    assert.ok(Math.hypot(start.x-1104,start.z-224)<.1)
    for (const type of ['keyDown','keyUp']) {
      await page.command('Input.dispatchKeyEvent',{type,code:'KeyF',key:'f',windowsVirtualKeyCode:70})
    }
    await page.waitFor(()=>document.querySelector('#world').dataset.mode==='travel')
    const route=[start]
    for (const [x,z,r,name] of [[1045,216,4,'west-turn'],[1045,183,4,'north-turn'],[1004,128,43,'gate-wide'],[1004,128,26,'gate']]) {
      await page.waitFor((x,z,r)=>{
        const s=document.querySelector('#world').dataset
        return s.mode==='walk'||Math.hypot(s.x-x,s.z-z)<r
      },{args:[x,z,r],timeoutMs:90000,label:name})
      const sample=await read()
      route.push(sample)
      await writeFile(resolve(out,'route.json'),JSON.stringify(route,null,2))
      assert.ok(Math.hypot(sample.x-x,sample.z-z)<r+1,name+' '+JSON.stringify(sample))
      await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    }
    await page.waitFor(()=>document.querySelector('#world').dataset.mode==='walk',{timeoutMs:90000})
    const finish=await read()
    assert.ok(Math.hypot(finish.x-1004,finish.z-128)<.4,JSON.stringify(finish))
    await writeFile(resolve(out,'route.json'),JSON.stringify([...route,finish],null,2))
    await measure('courtyard')
    assert.ok(Number(report.courtyard.crowd)>=2,'Не видны оба караульных у двери')
    await toggle()
    await measure('citadel-G')
    await toggle()
    await move('x',1000)
    await move('z',125.5)
    async function key(code,key,windowsVirtualKeyCode) {
      for (const type of ['keyDown','keyUp']) {
        await page.command('Input.dispatchKeyEvent',{type,code,key,windowsVirtualKeyCode})
      }
    }
    async function inspect(name,file,speaker) {
      await page.waitFor(name=>document.querySelector('#hint')?.textContent.includes(name),{args:[name],label:name})
      await key('KeyE','e',69)
      if (speaker) {
        await page.waitFor(id=>document.body.dataset.speaking===id
          && !!document.querySelector('.cinematic-dialogue[open] .cinematic-face[data-portrait="ready"]'),
          {args:[speaker],label:name,timeoutMs:30000})
      } else {
        await page.waitFor(name=>!document.querySelector('#read').hidden && document.querySelector('#who').textContent===name,
          {args:[name],label:name})
      }
      await wait(550)
      await page.screenshot(resolve(out,file+'.png'),{fullPage:false})
      if (file==='guard') {
        await page.click(".world-entry button[data-reason='duty']")
        await page.waitFor(()=>document.querySelector('#world').dataset.admitted==='true')
      }
      await key('Escape','Escape',27)
      await page.waitFor(()=>!document.body.dataset.speaking && document.querySelector('#read').hidden)
    }
    await inspect('Караульный Берн','guard','astohan-stormberg-citadel-resident-0')
    await move('x',1004)
    await move('z',118)
    await turn(0,82)
    await wait(1300)
    await page.screenshot(resolve(out,'headquarters.png'),{fullPage:false})
    await turn(0,-82)
    await move('z',115)
    await inspect('Карта ночной вахты','map')
    await move('x',1007.8)
    await move('z',110.5)
    await inspect('Судовой реестр','ledger')
    await move('z',115.35)
    await move('x',1000.45)
    await move('z',110.5)
    await move('x',1001.5)
    await inspect('Капитан порта Альрик','captain','astohan-stormberg-keep-resident-0')
    await move('x',1000.45)
    await move('z',115.35)
    await move('x',1004)
    await move('z',128)
    assert.equal((await read()).inside,'')
  })
})
assert.equal(new Set(Object.values(report).map(s=>s.build)).size,1)
