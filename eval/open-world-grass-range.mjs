// node eval/open-world-grass-range.mjs — изолированный Chrome, образец на 18945.
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait} from '../.agent-tasks/browser.mjs'
import {tour} from './open-world-route.mjs'

const out=resolve('tmp/open-world/grass-range')
await mkdir(out,{recursive:true})
const url='http://127.0.0.1:18945/?view=meadow&time=day'
const log={}
await tour(out,[],async({page,read})=>{
  async function load(){
    await page.navigate(url)
    await page.waitFor(()=>document.querySelector('#world')?.dataset.mode==='walk',{timeoutMs:60000})
    await wait(1400)
    const s=await read()
    assert.deepEqual([+s.x,+s.z,s.light,s.high],[1104,334,'day',false])
    return s.build
  }
  async function open(){
    for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,code:'KeyP',key:'p',windowsVirtualKeyCode:80})
    await page.waitForSelector('#graphics-dialog[open] select[name=grassRange]')
  }
  async function close(){
    await page.click('#graphics-close')
    await page.waitFor(()=>!document.querySelector('#graphics-dialog').open)
  }
  async function check(name,grass,trees){
    const s=await page.evaluate(()=>{
      const a=document.querySelector('select[name=grassRange]')
      const b=document.querySelector('select[name=vegetationRange]')
      return {grass:+a.value,trees:+b.value,grassOptions:[...a.options].map(o=>+o.value),treeOptions:[...b.options].map(o=>+o.value)}
    })
    assert.deepEqual(s.grassOptions,[32,80,160,320,720,1400,2600])
    assert.deepEqual(s.treeOptions,[80,160,320,720,1400,2600])
    assert.deepEqual([s.grass,s.trees],[grass,trees],name)
    log[name]=s
    console.log(name,s.grass,s.trees)
    await writeFile(resolve(out,'settings.json'),JSON.stringify(log,null,2))
  }
  async function select(field,value){
    await page.evaluate((name,value)=>{
      const element=document.querySelector('select[name='+name+']')
      element.value=String(value)
      element.dispatchEvent(new Event('change',{bubbles:true}))
    },field,value)
    await wait(150)
  }
  log.build=await load()
  await open()
  await check('defaults',720,720)
  for(const range of [32,2600]){
    await select('grassRange',range)
    await check('grass-'+range,range,720)
    if(range===2600)await page.screenshot(resolve(out,'panel.png'),{fullPage:false})
    await close()
    await wait(1800)
    const s=await read()
    assert.deepEqual([+s.x,+s.z,s.light,s.high,s.build],[1104,334,'day',false,log.build])
    await page.screenshot(resolve(out,'grass-'+range+'.png'),{fullPage:false})
    await open()
    await check('reopen-'+range,range,720)
  }
  await close()
  assert.equal(await load(),log.build)
  await open()
  await check('reload',2600,720)
  await select('vegetationRange',160)
  await check('trees-only',2600,160)
  await page.click('.world-graphics-actions button')
  await wait(150)
  await check('reset',720,720)
  await close()
})
