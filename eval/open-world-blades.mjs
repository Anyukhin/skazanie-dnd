// Синхронный проезд двух версий. Кадры берём из игрового WebGL до передачи композитору.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const stage=process.argv[2]
assert.ok(['before','after'].includes(stage))
const root=resolve('tmp/open-world/blades'),out=resolve(root,stage)
await mkdir(out,{recursive:true})
const fps=30, frames=270
const baseline=stage==='after'?JSON.parse(await readFile(resolve(root,'before/route.json'),'utf8')):null
await tour(out,[],async({page,read})=>{
  await page.command('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false})
  await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    const nativeFrame=requestAnimationFrame.bind(window)
    const capture=window.bladesCapture={time:0,queue:[]}
    window.requestAnimationFrame=fn=>{
      if(!capture.time&&document.querySelector('#world')?.dataset.mode!=='walk')return nativeFrame(fn)
      if(!capture.time)capture.time=performance.now()
      return capture.queue.push(fn)
    }
    const buffer=document.createElement('canvas')
    buffer.width=960;buffer.height=1080
    const ctx=buffer.getContext('2d',{alpha:false})
    capture.step=(i,fps)=>{
      const key=(type,code)=>window.dispatchEvent(new KeyboardEvent(type,{code}))
      if(i===12)key('keydown','KeyW')
      if(i===132)key('keyup','KeyW')
      if(i===144)key('keydown','KeyS')
      if(i===264)key('keyup','KeyS')
      capture.time+=1000/fps
      if(!capture.queue.length)throw Error('Нет следующего кадра')
      for(const fn of capture.queue.splice(0))fn(capture.time)
      if(i<0)return
      const canvas=document.querySelector('#world')
      if(canvas.width!==1920||canvas.height!==1080)throw Error('Размер '+canvas.width+'×'+canvas.height)
      ctx.drawImage(canvas,368,0,960,1080,0,0,960,1080)
      return {x:canvas.dataset.x,z:canvas.dataset.z,data:buffer.toDataURL('image/jpeg',.98).split(',')[1]}
    }
  `})
  const port=stage==='before'?18958:18945
  await page.navigate('http://127.0.0.1:'+port+'/?view=meadow&time=day')
  await page.waitFor(()=>window.bladesCapture.queue.length>0&&document.querySelector('#world').dataset.mode==='walk',{timeoutMs:60000})
  const start=await read()
  const route={start,fps,positions:[]}
  console.log(start.build)
  await wait(1000)
  for(let i=-45;i<frames;i++){
    const shot=await page.evaluate((i,fps)=>window.bladesCapture.step(i,fps),i,fps)
    if(i<0)continue
    const {x,z,data}=shot
    assert.ok(data.length>40000,'Пустой кадр '+i)
    if(baseline)assert.deepEqual([x,z],baseline.positions[i],'Расхождение на кадре '+i)
    route.positions.push([x,z])
    await writeFile(resolve(out,String(i).padStart(4,'0')+'.jpg'),Buffer.from(data,'base64'))
    if(i%45===0)console.log(i,x,z)
  }
  assert.ok(+route.positions[135][0]>1117)
  assert.ok(Math.hypot(+route.positions.at(-1)[0]-1104,+route.positions.at(-1)[1]-334)<.35)
  await writeFile(resolve(out,'route.json'),JSON.stringify(route,null,2))
})
