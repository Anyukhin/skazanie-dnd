// После запуска изолированного образца на 18945: node eval/open-world-city-video.mjs
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const before=process.argv.includes('--before')
const out=resolve('tmp/open-world/capital/video-check',before?'before':'.')
await mkdir(out,{recursive:true})
const report={}
await tour(out,before?['hall']:process.argv.slice(2),async({page,move,leg,turn,read})=>{
  const key=(type,code,key,windowsVirtualKeyCode)=>page.command('Input.dispatchKeyEvent',{
    type,code,key,windowsVirtualKeyCode,modifiers:code==='AltLeft'&&type==='keyDown'?1:0,
  })
  async function press(...args) {
    await key('keyDown',...args)
    await key('keyUp',...args)
  }
  async function shot(name,delay=600) {
    if(delay)await wait(delay)
    const s=await read()
    const labels=await page.evaluate(()=>[...document.querySelectorAll('[data-highlight]')]
      .filter(el=>el.getClientRects().length).map(el=>el.textContent))
    report[name]={...s,labels}
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    await writeFile(resolve(out,'route.json'),JSON.stringify(report,null,2))
    console.log(name,s.x,s.z,s.area,labels.length)
    return report[name]
  }
  async function reveal(name) {
    await key('keyDown','AltLeft','Alt',18)
    try {
      const s=await shot(name)
      assert.ok(s.labels.length>0,'Нет меток по Alt '+name)
    } finally {await key('keyUp','AltLeft','Alt',18)}
    await page.waitFor(()=>![...document.querySelectorAll('[data-highlight]')].some(el=>el.getClientRects().length))
  }
  await leg('hall',async()=>{
    // Снимки экрана исключены из замера движения от площади к ратуше.
    await page.evaluate(()=>{
      const sample=now=>{
        if(!window.routeFrames)return
        window.routeFrames.push(now)
        requestAnimationFrame(sample)
      }
      window.routeFrames=[]
      requestAnimationFrame(sample)
    })
    await move('z',209.85)
    await move('x',1109.9)
    await move('z',204.3)
    const times=await page.evaluate(()=>{
      const frames=window.routeFrames
      window.routeFrames=null
      return frames.slice(1).map((t,i)=>Number((t-frames[i]).toFixed(2)))
    })
    const sorted=times.slice().sort((a,b)=>a-b)
    const stats={n:times.length,median:sorted[Math.ceil(times.length*.5)-1],
      p95:sorted[Math.ceil(times.length*.95)-1],max:sorted.at(-1),over50:times.filter(t=>t>50).length}
    console.log('Ратуша, интервалы rAF',stats)
    await writeFile(resolve(out,'movement.json'),JSON.stringify({...stats,times}))
    await turn(146,72)
    await shot('board')
    if(!before)await reveal('hall-alt')
    await page.waitFor(()=>document.querySelector('#hint').textContent.includes('Доска объявлений'))
    await press('KeyE','e',69)
    await page.waitFor(()=>!document.querySelector('#read').hidden&&document.querySelector('#who').textContent==='Доска объявлений')
    await shot('board-E')
    await press('Escape','Escape',27)
    await turn(-146,-72)
    await move('z',209.85)
    await move('x',1104)
    await turn(342,65)
    await shot('bell')
    await turn(-342,-65)
    await move('z',202)
    await shot('doors')
    await move('z',197)
    await turn(-156,66)
    assert.equal((await shot('interior')).inside,'astohan-stormberg-palace-0')
  })
  await leg('jump',async()=>{
    await press('Space',' ',32)
    await page.waitFor(()=>document.querySelector('#world').dataset.airborne==='true',{timeoutMs:2500})
    assert.equal((await shot('jump',65)).airborne,'true')
    await page.waitFor(()=>document.querySelector('#world').dataset.airborne==='false',{timeoutMs:2500})
    await shot('land')
  })
  await leg('harbor',async()=>{
    await move('z',219)
    await move('x',1162)
    await move('z',216)
    await move('x',1216)
    await move('z',205)
    await turn(0,116)
    await shot('bridge-start')
    await move('z',201)
    await shot('bridge-middle')
    await move('z',198)
    const end=await shot('bridge-end')
    assert.ok(Math.hypot(end.x-1216,end.z-198)<.45)
    await turn(0,-116)
    await move('x',1202)
    await move('z',158)
    await move('x',1190)
    await shot('store-door')
    await move('z',151.7)
    await turn(-184,82)
    await shot('store')
    assert.equal(report.store.inside,'astohan-stormberg-warehouse-0')
    await reveal('store-alt')
    assert.ok(report['store-alt'].labels.includes('Весовщица Хельга'))
    await press('KeyE','e',69)
    await page.waitFor(()=>document.querySelector('.cinematic-dialogue[open] h2')?.textContent.includes('Весовщица Хельга')
      && !!document.querySelector('.cinematic-face[data-portrait="ready"]'),{timeoutMs:30000})
    await shot('store-E')
    await press('Escape','Escape',27)
  })
})
assert.equal(new Set(Object.values(report).map(s=>s.build)).size,1)
