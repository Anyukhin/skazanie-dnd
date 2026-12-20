import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const out=resolve('tmp/open-world/life/locations')
await mkdir(out,{recursive:true})
const views={meadow:['day'],grove:['evening','morning','day','night'],inn:['night'],square:['morning']}
await tour(out,[],async({page,read})=>{
  for(const [view,times] of Object.entries(views)){
    if(process.argv.length>2&&!process.argv.slice(2).includes(view))continue
    await page.navigate('http://127.0.0.1:18945/?view='+view+'&time='+times[0])
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    for(const time of times){
      for(let i=0;i<5&&(await read()).light!==time;i++){
        for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,code:'KeyT',key:'t',windowsVirtualKeyCode:84})
      }
      await wait(3400)
      const s=await read()
      assert.equal(s.light,time)
      if(view==='inn')assert.equal(s.inside,'astohan-stormberg-tavern-3')
      console.log(view,time,s.area,s.build)
      await page.screenshot(resolve(out,view+'-'+time+'.png'),{fullPage:false})
    }
  }
})
