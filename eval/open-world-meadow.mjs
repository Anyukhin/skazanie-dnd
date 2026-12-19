// node eval/open-world-meadow.mjs before|after
// Дневная поляна восточнее тракта. Разбег и остановка в кадре со спины.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const stage=process.argv[2]
assert.ok(['before','after'].includes(stage))
const root=resolve('tmp/open-world/life/meadow'),out=resolve(root,stage,process.argv[3]==='view'?'view':'.')
await mkdir(out,{recursive:true})
const baseline=stage==='after'?JSON.parse(await readFile(resolve(root,'before',process.argv[3]==='view'?'view':'.','route.json'),'utf8')):null
const shots={}
await tour(out,[],async({page,move,turn,zoom,read})=>{
  const url='http://127.0.0.1:'+(stage==='before'?18957:18945)+'/?time=day'
  if(process.argv[3]==='fps'){
    assert.equal(stage,'after')
    await page.navigate(url+'&view=meadow')
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    const levels=process.argv.slice(4).map(Number)
    for(const level of levels.length?levels:[0]){
      const folder=level?resolve('tmp/open-world/blades',String(level)):out
      await mkdir(folder,{recursive:true})
      if(level){
        assert.ok([12,24,40,64].includes(level))
        await page.click('#graphics')
        await page.waitForSelector('select[name=bladeRange]')
        const values=await page.evaluate(level=>{
          const field=document.querySelector('select[name=bladeRange]')
          field.value=String(level)
          field.dispatchEvent(new Event('change',{bubbles:true}))
          return ['bladeRange','grassRange','vegetationRange'].map(key=>Number(document.querySelector('select[name='+key+']').value))
        },level)
        assert.deepEqual(values,[level,720,720])
        await page.click('#graphics-close')
      }
      await wait(3500)
      for(const run of [1,2]){
        const start=await read()
        assert.ok(Math.hypot(start.x-1104,start.z-334)<.35)
        const result=await page.evaluate(async()=>{
          const canvas=document.querySelector('#world')
          const gl=canvas.getContext('webgl2')
          const ext=gl.getExtension('WEBGL_debug_renderer_info')
          const gpu=gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)
          const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
          const press=(type,code)=>window.dispatchEvent(new KeyboardEvent(type,{code}))
          const samples=[],points=[]
          let last=await frame(), hidden=0
          for(const [code,limit] of [['KeyW',1117.5],['KeyS',1104.05]]){
            const begin=last
            press('keydown',code)
            try{
              while(code==='KeyW'?Number(canvas.dataset.x)<limit:Number(canvas.dataset.x)>limit){
                const now=await frame()
                if(document.hidden)hidden++
                if(now-begin>5000)throw Error('Маршрут заблокирован у '+canvas.dataset.x+','+canvas.dataset.z)
                samples.push(Number((now-last).toFixed(3)))
                last=now
              }
            }finally{press('keyup',code)}
            points.push([canvas.dataset.x,canvas.dataset.z])
          }
          return {gpu,width:canvas.width,height:canvas.height,dpr:devicePixelRatio,browser:navigator.userAgent,samples,points,hidden}
        })
        const d=result.samples.slice().sort((a,b)=>a-b), duration=d.reduce((a,b)=>a+b,0)
        const stats={n:d.length,duration,fps:+(1000*d.length/duration).toFixed(1),p95:d[Math.ceil(d.length*.95)-1],max:d.at(-1),over50:d.filter(t=>t>50).length}
        console.log(run,stats,result.points,start.build)
        await writeFile(resolve(folder,'fps-'+run+'.json'),JSON.stringify({start,level,...result,stats},null,2))
        assert.ok(!result.hidden&&duration>6000&&duration<10000)
        await wait(800)
      }
    }
    return
  }
  await page.navigate(url)
  await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
  await wait(2300)
  async function shot(name){
    const s=await read()
    assert.equal(s.light,'day')
    assert.ok(!s.high&&!s.inside)
    shots[name]=s
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
    await writeFile(resolve(out,'route.json'),JSON.stringify(shots,null,2))
    console.log(name,s.x,s.z,s.build)
    if(baseline)assert.ok(Math.hypot(s.x-baseline[name].x,s.z-baseline[name].z)<.5,name)
  }
  async function forward(target,name){
    await page.command('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW',windowsVirtualKeyCode:87})
    try{
      await page.waitFor(x=>Number(document.querySelector('#world').dataset.x)>=x,{args:[target],timeoutMs:5500})
      await shot(name)
    }finally{
      await page.command('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW',windowsVirtualKeyCode:87})
    }
  }
  if(process.argv[3]==='view'){
    await move('z',334.18)
    await move('x',1103.35)
    await turn(296,64)
    await zoom(-367)
    await page.command('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW',windowsVirtualKeyCode:87})
    try {await page.waitFor(()=>Number(document.querySelector('#world').dataset.x)>=1103.94)}
    finally {await page.command('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW',windowsVirtualKeyCode:87})}
    await wait(1400)
    await shot('view')
    return
  }
  await move('z',323)
  await move('x',1108)
  await turn(341,58)
  await zoom(-175)
  await forward(1110,'meadow')
  await forward(1113,'walk')
  await turn(0,40)
  await forward(1116,'high')
  await wait(800)
  await shot('rest')
  await turn(0,-45)
  await zoom(-215)
  await forward(1119,'close')
})
