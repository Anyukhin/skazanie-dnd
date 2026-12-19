import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const out=resolve('tmp/open-world/seven/views')
await mkdir(out,{recursive:true})
const selected=process.argv.slice(2)
await tour(out,[],async({page,read,turn,zoom,toggle})=>{
  const shot=async(name,delay=1250)=>{
    await wait(delay)
    const s=await read()
    console.log(name,s.x,s.z,s.area,s.weather,s.build)
    await page.screenshot(resolve(out,name+'.png'),{fullPage:false})
  }
  for(const [name,view,time,weather] of [
    ['inn-old','inn','night','clear'],['inn','inn','night','clear'],
    ['market','market','evening','clear'],['forge','forge','day','clear'],
    ['docks','docks','day','clear'],['wharf','wharf','day','clear'],
    ['rain','square','day','rain'],['storm','market','evening','storm']
  ]){
    if(selected.length&&!selected.includes(name))continue
    const before=name.endsWith('-old')
    await page.navigate('http://127.0.0.1:'+(before?18957:18945)+'/?view='+view+'&time='+time+'&weather='+weather)
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:80000})
    await shot(name,3300)
    const state=await read()
    if(!before)assert.equal(state.weather,weather)
    if(view==='inn'||view==='forge')assert.ok(state.inside)
    if(view==='inn'||view==='forge'||view==='docks'){
      await shot(name+'-pose',860)
      await zoom(-480)
      await turn(view==='forge'?8:-60,37)
      await shot(name+'-close')
    }
    if(view==='wharf'){
      await toggle()
      await shot('ships')
    }
    if(view==='square'){
      for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,key:'y',code:'KeyY',windowsVirtualKeyCode:89})
      await shot('squall',3870)
      assert.equal((await read()).weather,'storm')
    }
  }
})
