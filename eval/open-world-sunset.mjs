// Пример: node eval/open-world-sunset.mjs before [shots run1 run2]
// Площадь и Рыбный ряд. При замере в отдельной загрузке не снимаем экран.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { wait } from '../.agent-tasks/browser.mjs'
import { tour } from './open-world-route.mjs'

const stage=process.argv[2]
assert.ok(['before','day','night','cycle','repeat'].includes(stage))
const life=process.argv.includes('--life-final')?'final':process.argv.includes('--life-before')?'before':process.argv.includes('--life-after')?'after':null
if(life)assert.ok(['day','night'].includes(stage))
const out=process.argv.includes('--life-seven')?resolve('tmp/open-world/seven/fps',stage)
  :life?resolve('tmp/open-world/life',life,'fps',stage):resolve('tmp/open-world/sunset',stage)
const server=life==='before'?'http://127.0.0.1:18957/':'http://127.0.0.1:18945/'
await mkdir(out,{recursive:true})
const builds=new Set()
await tour(out,process.argv.slice(3).filter(a=>!a.startsWith('--life-')),async({page,move,leg,turn,toggle,zoom,read})=>{
  if(stage==='cycle'){
    await leg('cycle',async()=>{
      await move('z',208)
      await turn(0,-17)
      await wait(900)
      const start=await read(), frames={start}
      assert.equal(start.light,'auto')
      assert.ok(Math.hypot(start.x-1104,start.z-208)<.4)
      builds.add(start.build)
      for(const light of ['night','morning','day','evening','auto']){
        for(const type of ['keyDown','keyUp']){
          await page.command('Input.dispatchKeyEvent',{type,code:'KeyT',key:'t',windowsVirtualKeyCode:84})
        }
        await page.waitFor(value=>document.querySelector('#world').dataset.light===value,{args:[light],label:'Свет '+light})
        await wait(3400)
        const s=await read()
        assert.equal(s.light,light)
        assert.deepEqual([s.x,s.z,s.high,s.build],[start.x,start.z,false,start.build])
        frames[light]=s
        if(light!=='auto')await page.screenshot(resolve(out,light+'.png'),{fullPage:false})
        console.log(light,s.night,s.x,s.z)
        await writeFile(resolve(out,'cycle.json'),JSON.stringify(frames,null,2))
      }
      assert.ok(Number(frames.night.night)>.95 && Number(frames.day.night)<.05)
      assert.ok(Number(frames.morning.night)>Number(frames.day.night))
      assert.ok(Number(frames.auto.night)<.05)
    })
    return
  }
  async function ready(){
    if(stage!=='before'){
      await page.navigate(stage==='repeat'?'http://127.0.0.1:18957/':server+'?time='+stage)
      await page.waitFor(stage=>{
        const field=document.querySelector('#world')
        return field?.dataset.mode==='walk' && (stage==='repeat'||field.dataset.light===stage)
      },{args:[stage],timeoutMs:60000})
      await wait(1200)
    }
    await wait(1800)
    const s=await read()
    assert.ok(Math.hypot(s.x-1104,s.z-224)<.2 && !s.high)
    builds.add(s.build)
    return s
  }
  await leg('shots',async()=>{
    const ground=await ready()
    await page.screenshot(resolve(out,'square.png'),{fullPage:false})
    await toggle()
    await wait(1400)
    const high=await read()
    assert.ok(high.high)
    await page.screenshot(resolve(out,'city-G.png'),{fullPage:false})
    await writeFile(resolve(out,'shots.json'),JSON.stringify({ground,high},null,2))
    console.log('Снимки',ground.build)
  })
  if(process.argv.slice(3).includes('fountain'))await leg('fountain',async()=>{
    await ready()
    const shots={}
    async function fountain(name) {
      await wait(1000)
      const state=await read()
      assert.equal(state.light,stage)
      shots[name]=state
      await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
      await writeFile(resolve(out,'fountain.json'),JSON.stringify(shots,null,2))
    }
    await move('z',213.2)
    await move('x',1101.3)
    await turn(-222,48)
    await zoom(-760)
    await fountain('fountain')
    await turn(222,-48)
    await move('z',211.55)
    await turn(-347,64)
    await zoom(-400)
    await fountain('fountain-close')
    await turn(47,64)
    await fountain('fountain-basin')
  })
  for(const name of ['run1','run2'])await leg(name,async()=>{
    const start=await ready()
    const hardware=await page.evaluate(()=>{
      const canvas=document.querySelector('#world'),gl=canvas.getContext('webgl2')
      const ext=gl.getExtension('WEBGL_debug_renderer_info')
      const gpu=gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)
      return {gpu,width:canvas.width,height:canvas.height,dpr:devicePixelRatio,browser:navigator.userAgent}
    })
    await page.evaluate(async()=>{
      await new Promise(resolve=>requestAnimationFrame(resolve))
      const sample=now=>{
        if(!window.sunset)return
        const s=window.sunset
        if(document.hidden)s.hidden++
        s.times.push(now)
        requestAnimationFrame(sample)
      }
      window.sunset={times:[],hidden:0}
      await new Promise(resolve=>requestAnimationFrame(now=>{sample(now);resolve()}))
    })
    await move('z',219)
    await move('x',1149)
    await move('z',219)
    const market=await read()
    await turn(135,45)
    await wait(300)
    await turn(-315,25)
    await wait(300)
    await turn(180,-70)
    await move('x',1104)
    await move('z',224)
    const finish=await read()
    const {times,hidden}=await page.evaluate(()=>{
      const s=window.sunset
      window.sunset=null
      return s
    })
    const deltas=times.slice(1).map((t,i)=>Number((t-times[i]).toFixed(3)))
    const sorted=deltas.slice().sort((a,b)=>a-b)
    const n=sorted.length,duration=times.at(-1)-times[0]
    const stats={n,fps:Number((1000*n/duration).toFixed(1)),p50:sorted[Math.ceil(n*.5)-1],
      p95:sorted[Math.ceil(n*.95)-1],max:sorted.at(-1),over50:deltas.filter(t=>t>50).length}
    console.log(name,stats,market.x,market.z,finish.x,finish.z)
    await writeFile(resolve(out,name+'.json'),JSON.stringify({start,market,finish,hardware,hidden,stats,deltas},null,2))
    assert.equal(hidden,0)
    assert.ok(n>120)
    assert.ok(Math.hypot(market.x-1149,market.z-219)<.6)
    assert.ok(Math.hypot(finish.x-1104,finish.z-224)<.6)
  })
})
assert.equal(builds.size,1)
