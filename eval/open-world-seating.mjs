import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {mkdir} from 'node:fs/promises'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const out=resolve('tmp/open-world/life/interaction')
await mkdir(out,{recursive:true})
await tour(out,process.argv.slice(2),async({page,move,leg,read})=>{
  async function press(key,code,windowsVirtualKeyCode){
    for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode})
    await wait(100)
  }
  async function action(name){
    for(let i=0;i<9;i++){
      const hint=await page.evaluate(()=>document.querySelector('#hint').textContent)
      if(hint.toLowerCase().includes(name)){await press('e','KeyE',69);return}
      await press('Tab','Tab',9)
    }
    throw Error('Нет цели '+name+' '+JSON.stringify(await read()))
  }
  const shot=async name=>{await wait(850);await page.screenshot(resolve(out,name+'.png'),{fullPage:false})}
  await leg('seat',async()=>{
    await move('z',208.05)
    await move('x',1098.2)
    await move('z',207.65)
    const start=await read()
    console.log(start)
    await action('скамья')
    assert.equal((await read()).seated,'true')
    await wait(900)
    await shot('sitting')
    await press('e','KeyE',69)
    const end=await read()
    assert.ok(!end.seated)
    assert.deepEqual([end.x,end.z],[start.x,start.z])
    await shot('standing')
  })
  await leg('pages',async()=>{
    await move('z',209.85)
    await move('x',1109.9)
    await move('z',204.3)
    await action('доска')
    const text=()=>page.evaluate(()=>document.querySelector('#words').textContent)
    const first=await text()
    await shot('notice')
    await page.click('#more')
    assert.notEqual(await text(),first)
    await shot('next')
    await press('Escape','Escape',27)
    assert.ok(await page.evaluate(()=>document.querySelector('#read').hidden))
  })
})
