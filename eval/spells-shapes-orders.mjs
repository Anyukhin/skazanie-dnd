// SKAZANIE_RUST_SERVER_BIN с test-hooks, DND_DATA_DIR с dist.
// node eval/spells-shapes-orders.mjs --record
import assert from 'node:assert/strict'
import { demoBrowser } from './spells-demo-browser.mjs'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { startTestServer } from '../test/kit/http.mjs'

const dir = resolve('tmp/shapes-proof', String(Date.now()))
mkdirSync(dir, { recursive: true })
console.log(dir)
const key = randomBytes(32).toString('hex')
let cleanup
const server = await startTestServer({ after: fn => { cleanup = fn } }, {
  env: { DND_DATA_DIR: resolve(process.env.DND_DATA_DIR || '.'), DND_FRIENDS_OWNER_KEY: key },
  storagePrefix: 'skazanie-shapes-',
})
const width = 1600, height = 960
try {
  await withBrowser({ pageCount: 1, timeoutMs: 90000, gpu: true, windowSize: { width, height } }, async browser => {
    const [page] = browser.pages
    await page.command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const requests = new Map(), orders = [], errors = []
    await page.command('Network.enable')
    page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description || exceptionDetails.text))
    page.on('Network.requestWillBeSent', ({ requestId, request }) => {
      if (request.method === 'POST' && request.url.includes('/combat-lab/play')) {
        requests.set(requestId, JSON.parse(request.postData))
      }
    })
    page.on('Network.loadingFinished', async ({ requestId }) => {
      const body = requests.get(requestId)
      if (!body) return
      requests.delete(requestId)
      try {
        const battle = JSON.parse((await page.command('Network.getResponseBody', { requestId })).body)
        const actors = battle.frame?.actors.map(({ id, hp, x, y, combat_point }) => ({ id, hp, x, y, combat_point }))
        const events = battle.frames?.flatMap(frame => frame.events.map(event => event.text))
        const form = battle.view?.mechanics?.shapes
        const record = { form, version: battle.version, command: body.command, actors, events, error: battle.error }
        orders.push(record)
        console.log(record.version, record.command?.spell_id ?? record.command?.command_type ?? 'Начало боя')
        writeFileSync(dir + '/orders.json', JSON.stringify(orders, null, 2))
      } catch (error) { errors.push(error.message) }
    })
    const { hover, find, snap, start, finish } = demoBrowser(page, dir)
    const url = server.baseUrl + '/?combatLab=1&sandbox=1'
    await page.navigate(server.baseUrl + '/favicon.ico')
    assert.equal(await page.evaluate(async key => (await fetch('/api/auth/owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, nickname: 'Тест' }),
    })).ok, key), true)

    const config={mapId:'salt-wharf',party:[{source:'class',classId:'wizard',level:12,spellIds:['polymorph','mass-suggestion','fire-bolt'],x:5,y:5}],enemies:[{monsterId:'dnd_5e_2014:monster:bandit',x:10,y:5},{monsterId:'dnd_5e_2014:monster:bandit',x:10,y:7}]}
    await page.evaluate(config=>sessionStorage.setItem('skazanie-combat-lab-setup-v1-sandbox',JSON.stringify(config)),config)
    await page.navigate(url)
    try{
      await find('Начать бой')
      await page.waitForSelector('.lab-battle canvas')
      await wait(3400)
      const zoom = async()=>{
        const loc=await page.evaluate(()=>{const b=document.querySelector('.hero-token').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})
        await hover(loc[0]+50,loc[1])
        for(let i=0;i<11;i++){
          await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:loc[0]+50,y:loc[1],deltaX:0,deltaY:-125})
          await wait(120)
        }
        await wait(700)
      }
      await zoom()
      await start()
      await snap('start')
      await find('Заклинания')
      await find('Множественное внушение','.action-tile')
      await find('Параметры действия','summary')
      await snap('choose-order')
      await wait(1400)
      await find('На восток','.spell-option-picker button')
      await find('Параметры действия','summary')
      await snap('order')
      await find('Разбойник','.enemy-token')
      await snap('first')
      await page.evaluate(()=>document.querySelectorAll('.enemy-token')[1].click())
      await snap('both')
      await wait(850)
      await page.evaluate(()=>document.querySelectorAll('.enemy-token')[1].focus({preventScroll:true}))
      for (const type of ['keyDown','keyUp']) await page.command('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
      await wait(2300)
      await snap('ordered')
      await find('Завершить ход','.end-turn-hotbar')
      await find('Завершить')
      await wait(4900)
      await snap('walked')
      await find('Превращение','.action-tile')
      await find('Параметры действия','summary')
      await snap('forms')
      await wait(1250)
      await find('Бурый медведь','.spell-option-picker button')
      await wait(900)
      await find('Параметры действия','summary')
      await find('Волшебник 1','.hero-token')
      await wait(2800)
      await page.waitFor(()=>document.querySelector('[role=tab][aria-selected=true]')?.innerText.includes('Все'),{label:'Доступны действия зверя'})
      const heroBox=await page.evaluate(()=>{const b=document.querySelector('.hero-token').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})
      for(let i=0;i<4;i++){
        await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:heroBox[0],y:heroBox[1],deltaX:0,deltaY:-140})
        await wait(120)
      }
      await hover(350,275)
      await wait(1200)
      await snap('bear')
      assert.equal(orders[1].command.spell_option,'east')
      assert.equal(orders[1].command.target_ids.length,2)
      const position=(index,id)=>orders[index].actors.find(a=>a.id===id).x
      assert.equal(position(1,'enemy-bandit-1'),position(2,'enemy-bandit-1'))
      assert.ok(position(1,'enemy-bandit-2')<position(2,'enemy-bandit-2'))
      assert.equal(orders[3].form['hero-1'].form.id,'brown-bear')
      assert.equal(orders[3].actors.find(a=>a.id==='hero-1').hp,34)
      assert.ok(!orders[3].events.some(s=>s.includes('undefined')||s.includes('Превращениеed')))
      assert.deepEqual(errors,[])
      await wait(1400)
      await finish('orders-and-shape.mp4')
    }catch(error){await snap('failure');throw error}
    finally{if(errors.length)console.log(errors)}
  })
} finally { await cleanup?.() }
