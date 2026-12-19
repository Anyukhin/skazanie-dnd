// Настоящий сервер с test-hooks, отдельное хранилище и обычные действия игры.
// В фикстуре задано только начало прогулки. Координаты заказа выбирает сервер.
import { returnToBoard } from './return-to-board.mjs'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { clickChoice, frame, openParty, press, returnFromJournal, walk } from './open-world-errands.mjs'

const output=resolve(REPO_ROOT,'tmp/open-world/jobs/browser-auto')
const code='OPEN-WORLD-ORDERS', hero='lada', id='city-cargo-1'
const current=state=>state.city_jobs.find(job=>job.id===id)
const balance=state=>{
  const c=state.players.find(p=>p.id===hero).currency
  return (c.platinum??0)*1000+(c.gold??0)*100+(c.silver??0)*10+(c.copper??0)
}

const cleanup=[]
try {
  const server=await startTestServer({after:fn=>cleanup.push(fn)},{storagePrefix:'skazanie-orders-',env:{DND_DATA_DIR:REPO_ROOT}})
  const {client:admin}=await setupAdmin(server)
  const state=await createCampaignState({code,worldTemplateId:'astohan-plains',campaignMode:'adventure',rulesetId:'dnd_5e_2014',
    players:[{id:hero,character:'Лада',characterClass:'barbarian',level:1,hp:14,maxHp:14,inventory:[],
      currency:{gold:3,silver:0,copper:0,platinum:0}}]})
  delete state.ares_departure_required
  state.mechanics.positions={ [hero]:{x:state.players[0].x??3,y:state.players[0].y??3,
    world:{location_id:'astohan-stormberg',x:1109.9,z:204.3}}}
  await createCampaign(admin,{code,state})
  const {client}=await addPlayer(server,admin,code,{heroIds:[hero]})
  const read=async()=>expectStatus(await client.get('/api/rooms/'+code)).state
  const first=await read(), money=balance(first)
  assert.equal(first.city_jobs.length,15)
  assert.equal(current(first).stage,'offered')
  assert(!current(first).site)
  const report={before:money,steps:[],arrivals:[]}
  await withBrowser({gpu:true,pageCount:1,timeoutMs:100000,windowSize:{width:1440,height:900}},async browser=>{
    const page=browser.page(0), errors=[]
    const snap=async name=>{
      await wait(340)
      await page.screenshot(resolve(output,name+'.png'),{fullPage:false})
      console.log(name)
    }
    const key=k=>press(page,k,'Key'+k.toUpperCase(),k.toUpperCase().charCodeAt(0))
    const button=async selector=>{
      await page.waitFor((frame,q)=>document.querySelector(frame)?.contentDocument?.querySelector(q)?.getClientRects().length,
        {args:[frame,selector],label:selector,timeoutMs:20000})
      await clickChoice(page,selector,()=>wait(70))
    }
    async function choose(label){
      for(let i=0;i<12;i++){
        const hint=await page.evaluate(frame=>{
          const el=document.querySelector(frame).contentDocument.querySelector('#hint')
          return el.hidden?'':el.innerText
        },frame)
        if(hint.includes(label)){await key('e');return}
        if(hint.includes('Tab'))await press(page,'Tab','Tab',9)
        await wait(180)
      }
      throw Error('Не найдена цель '+label)
    }
    async function advance(action,stage){
      await button('[data-job-action="'+action+'"]:enabled')
      await page.waitFor((frame,id,stage)=>{
        const w=document.querySelector(frame)?.contentWindow
        return w?.partyError||w?.partyState?.jobs?.find(j=>j.id===id)?.stage===stage
      },{args:[frame,id,stage],label:stage,timeoutMs:15000})
      const state=await read(), job=current(state)
      assert.equal(job.stage,stage)
      assert.equal(balance(state),money+(stage==='done'?job.reward_cp:0))
      report.steps.push({stage,site:job.site,proof:job.proof?.name,balance:balance(state)})
      return job
    }
    async function travel(target){
      await button('.jobs-buttons button:not([data-job-action]):enabled')
      await key('f')
      await page.waitFor(frame=>document.querySelector(frame).contentDocument.querySelector('#world').dataset.mode==='travel',
        {args:[frame],intervalMs:50,timeoutMs:5000,label:'Начало движения по F к '+target.name})
      await page.waitFor(frame=>{
        const w=document.querySelector(frame).contentWindow,p=w.partyState.hero,d=w.document.querySelector('#world').dataset
        return w.partyError || (d.mode==='walk' && Math.hypot(p.x-Number(d.x),p.z-Number(d.z))<.04)
      },{args:[frame],intervalMs:170,timeoutMs:85000,label:'Поход к '+target.name})
      const pos=(await read()).mechanics.positions[hero].world
      const distance=Math.hypot(pos.x-target.x,pos.z-target.z)
      report.arrivals.push({target:target.name,x:pos.x,z:pos.z,distance})
      // Точка прибытия должна оставаться внутри радиуса взаимодействия 2,6 м.
      assert(distance<=2.55,JSON.stringify({target,pos,distance}))
    }
    try{
      await openParty(page,server.baseUrl,code,hero,client,errors)
      await snap('00-board')
      await choose('Доска объявлений')
      await button('#more')
      await snap('01-notices')
      await button('#orders')
      await button('[data-job="city-bandits-12"]')
      assert(await page.evaluate(frame=>!!document.querySelector(frame).contentDocument.querySelector('[data-job-action=accept]:disabled'),frame))
      await button('[data-job="'+id+'"]')
      await snap('02-order')
      const accepted=await advance('accept','active')
      await snap('03-route')
      await travel(accepted.site)
      await snap('04-cart')
      for(const [type,x,y] of [['mousePressed',350,360],['mouseMoved',970,456],['mouseReleased',970,456]]){
        await page.command('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
      }
      await wait(650)
      await snap('04-cart-detail')
      await choose(accepted.site.name)
      const found=await advance('inspect','investigating')
      assert.notDeepEqual(found.site,accepted.site)
      await snap('05-trail')
      await travel(found.site)
      await snap('06-cargo')
      await choose(found.site.name)
      const ready=await advance('complete','return')
      assert(ready.proof?.name&&!ready.site)
      await snap('07-proof')
      await travel({x:1104,z:201.4,name:'Ратуша'})
      await snap('08-town-hall')
      // Проверяем журнал и сохранение при выходе, возвращаем камеру на север.
      await returnToBoard(page)
      await page.waitFor(()=>!document.querySelector('.open-world-party'))
      await page.click('.rail-item[aria-label="Задачи"]')
      await page.waitFor(name=>document.querySelector('.quest-board')?.innerText.includes(name),
        {args:[ready.proof.name],label:'Доказательство в журнале'})
      await snap('09-journal')
      await page.click('.journal-shortcuts .is-primary')
      await returnFromJournal(page,hero)
      // Маршрут по F заканчивается у входа. До стола писаря идём внутри ратуши.
      await walk(page,[['z',194.15],['x',1109.18],['z',191.9]])
      await snap('10-clerk')
      await choose('Портовый писарь')
      await button('.cinematic-dialogue[open] .world-choice:enabled:first-child')
      await snap('11-hand-in')
      const done=await advance('claim','done')
      assert.equal(done.proof.id,ready.proof.id)
      await snap('12-payment')
      const paid=await read()
      report.after=balance(paid)
      assert.equal(report.after-money,500)
      assert.equal(await page.evaluate(frame=>document.querySelector(frame).contentWindow.partyState.gold,frame),report.after/100)
      assert.deepEqual(errors,[])
      await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2))
      console.log(report)
    }catch(error){
      await snap('error').catch(()=>{})
      console.error(await page.evaluate(frame=>{
        const w=document.querySelector(frame)?.contentWindow,doc=w?.document,d=doc?.querySelector('#world')?.dataset
        return {position:w?.partyState?.hero?.x,z:w?.partyState?.hero?.z,error:w?.partyError,
          local:[d?.x,d?.z,d?.mode],hint:doc?.querySelector('#hint')?.textContent,
          toast:doc?.querySelector('#toast')?.innerText,dialog:doc?.querySelector('dialog[open]')?.innerText?.slice(-500)}
      },frame).catch(()=>null),errors.slice(0,3))
      throw error
    }
  })
}finally{for(const fn of cleanup.reverse())await fn()}
