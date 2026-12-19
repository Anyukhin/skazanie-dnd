import {withBrowser,wait} from '../../.agent-tasks/browser.mjs'
import {mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
const dir='tmp/cellar-review'
await mkdir(dir,{recursive:true})
await withBrowser({gpu:true,pageCount:1,timeoutMs:80000},async({pages:[page]})=>{
  await page.command('Emulation.setDeviceMetricsOverride',{width:1200,height:800,deviceScaleFactor:1,mobile:false})
  await page.navigate(process.argv[2]??'http://127.0.0.1:18945/cellar.html')
  await page.waitFor(()=>document.querySelector('canvas')?.dataset.state||document.querySelector('p')?.textContent.startsWith('Не удалось'),{timeoutMs:45000})
  const state=()=>page.evaluate(()=>JSON.parse(document.querySelector('canvas').dataset.state))
  const shot=async name=>{
    console.log(name,await state())
    await page.screenshot(dir+'/'+name+'.png',{fullPage:false})
  }
  async function walk(code,axis,goal,sign){
    await page.command('Input.dispatchKeyEvent',{type:'keyDown',code,key:code})
    await page.waitFor((axis,goal,sign)=>JSON.parse(document.querySelector('canvas').dataset.state)[axis]*sign>=goal*sign,{args:[axis,goal,sign],timeoutMs:16000})
    await page.command('Input.dispatchKeyEvent',{type:'keyUp',code,key:code})
    await wait(120)
  }
  await shot('warehouse')
  await walk('KeyS','z',17,1)
  await shot('upper')
  await walk('KeyW','z',3,-1)
  await shot('stairs')
  await walk('KeyW','z',-4,-1)
  await walk('KeyD','x',1.8,1)
  await walk('KeyW','z',-6.2,-1)
  await shot('cellar')
  await walk('KeyE','offset',1,1)
  await shot('passage')
  await walk('KeyW','z',-12,-1)
  await shot('canal')
  await walk('KeyW','z',-23,-1)
  await shot('pier')
  await walk('KeyS','z',-3,1)
  await walk('KeyA','x',.15,-1)
  await walk('KeyS','z',7,1)
  assert.equal((await state()).y,3.2)
  await shot('return')
})
