// Одиночная партия с настоящей боевой системой. После подготовки — только ввод игрока.
// Запуск после сборки клиента и задания SKAZANIE_RUST_SERVER_BIN с test-hooks.
// node eval/open-world-bandit-run.mjs
// Действия боя задаёт оператор по кадру next-N.png в input-N.json рядом с ним.
// Например [["melee"],["end"]] или [["point",820,430],["point",820,430]].
// После победы [["finish"]]. Для выхода без сдачи заказа [["quit"]].
// node eval/open-world-bandit-run.mjs --encode <каталог с кадрами>
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState, buildCombatLabState } from '../test/kit/fixtures.mjs'
import { readJournal } from '../test/kit/journal.mjs'
import { clickChoice, frame, openParty, press, walk } from './open-world-errands.mjs'

import { spawn } from 'node:child_process'
import { once } from 'node:events'

if(process.argv[2]==='--encode'){
  await Promise.all([true,false].map(short=>encode(resolve(process.argv[3]),short)))
  process.exit(0)
}

const output=resolve(REPO_ROOT,'tmp/open-world/bandit-run',String(Date.now()))
await mkdir(resolve(output,'frames'),{recursive:true})
const code='STORMBERG-AMBUSH', hero='hero-1', id='city-bandits-1'
const current=state=>state.city_jobs.find(job=>job.id===id)
const balance=state=>{
  const c=state.players.find(p=>p.id===hero).currency
  return (c.platinum??0)*1000+(c.gold??0)*100+(c.silver??0)*10+(c.copper??0)
}
const cleanup=[]
try {
  const server=await startTestServer({after:fn=>cleanup.push(fn)},{storagePrefix:'skazanie-ambush-',env:{DND_DATA_DIR:REPO_ROOT}})
  const {client:admin}=await setupAdmin(server)
  const {players:[fighter]}=await buildCombatLabState({mapId:'forest-clearing',
    party:[{source:'class',classId:'fighter',level:11,x:1,y:4}],
    enemies:[{monsterId:'dnd_5e_2014:monster:bandit',x:3,y:4}]})
  const state=await createCampaignState({code,worldTemplateId:'astohan-plains',campaignMode:'adventure',rulesetId:'dnd_5e_2014',
    players:[{...fighter,name:'Ингвар',character:'Ингвар',currency:{gold:3,silver:0,copper:0,platinum:0}}]})
  delete state.ares_departure_required
  state.mechanics.positions={ [hero]:{x:state.players[0].x??3,y:state.players[0].y??3,
    world:{location_id:'astohan-stormberg',x:1109.9,z:204.3}}}
  await createCampaign(admin,{code,state})
  const {client}=await addPlayer(server,admin,code,{heroIds:[hero]})
  const read=async()=>expectStatus(await client.get('/api/rooms/'+code)).state
  const first=await read(), money=balance(first)
  assert.equal(current(first).stage,'offered')
  const report={before:money,steps:[],arrivals:[]}
  console.log(output,first.players[0].level,first.players[0].hp,first.players[0].inventory.map(i=>i.name))
  await withBrowser({gpu:true,pageCount:1,timeoutMs:100000,windowSize:{width:1600,height:1000}},async browser=>{
    const page=browser.page(0), errors=[]
    await page.command('Emulation.setDeviceMetricsOverride',{width:1600,height:900,deviceScaleFactor:1,mobile:false})
    let count=0,last=0,record=false
    const mark=name=>{
      const row={name,n:count,time:Date.now()}
      console.log(row)
      appendFileSync(resolve(output,'steps.jsonl'),JSON.stringify(row)+'\n')
    }
    page.on('Page.screencastFrame',({data,metadata,sessionId})=>{
      void page.command('Page.screencastFrameAck',{sessionId}).catch(()=>{})
      const t=metadata.timestamp*1000
      if(!record || t-last<40)return
      last=t
      writeFileSync(resolve(output,'frames/'+(++count)+'.jpg'),Buffer.from(data,'base64'))
      appendFileSync(resolve(output,'times.csv'),count+','+t+'\n')
    })
    async function start(){
      record=true
      await page.command('Page.startScreencast',{format:'jpeg',quality:91,everyNthFrame:1})
    }
    async function stop(){
      await page.command('Page.stopScreencast')
      record=false
    }
    const snap=async name=>{
      await wait(340)
      await page.screenshot(resolve(output,name+'.png'),{fullPage:false})
      mark(name)
    }
    const key=k=>press(page,k,'Key'+k.toUpperCase(),k.toUpperCase().charCodeAt(0))
    const button=async selector=>{
      await page.waitFor((frame,q)=>document.querySelector(frame)?.contentDocument?.querySelector(q)?.getClientRects().length,
        {args:[frame,selector],label:selector,timeoutMs:12000})
      await clickChoice(page,selector,()=>wait(140))
      mark(selector)
    }
    async function choose(label){
      for(let i=0;i<15;i++){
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
      await wait(900)
      await key('f')
      mark('Путь к '+target.name)
      await page.waitFor(frame=>document.querySelector(frame).contentDocument.querySelector('#world').dataset.mode==='travel',
        {args:[frame],intervalMs:50,timeoutMs:5000,label:'Начало движения по F к '+target.name})
      await page.waitFor(frame=>{
        const w=document.querySelector(frame).contentWindow,p=w.partyState.hero,d=w.document.querySelector('#world').dataset
        return w.partyError || (d.mode==='walk' && Math.hypot(p.x-Number(d.x),p.z-Number(d.z))<.04)
      },{args:[frame],intervalMs:170,timeoutMs:100000,label:'Поход к '+target.name})
      const pos=(await read()).mechanics.positions[hero].world
      const distance=Math.hypot(pos.x-target.x,pos.z-target.z)
      report.arrivals.push({target:target.name,x:pos.x,z:pos.z,distance})
      assert(distance<=2.55,JSON.stringify({target,pos,distance}))
    }
    async function board(){
      await wait(1400)
      await snap('00-board')
      await choose('Доска объявлений')
      await wait(1050)
      await button('#more')
      await wait(1400)
      await button('#orders')
      await wait(1000)
      await button('[data-job="'+id+'"]')
      await snap('01-order')
      await wait(2800)
      const accepted=await advance('accept','active')
      console.log(accepted)
      await snap('02-route')
      await wait(1900)
      await travel(accepted.site)
      await snap('03-camp')
      await wait(950)
      await choose(accepted.site.name)
      await wait(2300)
      await button('[data-job-action="inspect"]:enabled')
      await page.waitForSelector('dialog.open-world-party[data-combat="true"]',{timeoutMs:15000})
      await wait(3400)
      await snap('04-fight')
    }
    const click=async q=>{
      await page.waitForSelector(q,{timeoutMs:4200})
      await page.click(q)
      mark(q)
    }
    const has=selector=>page.evaluate(q=>!!document.querySelector(q)?.getClientRects().length,selector)
    const point=async(x,y)=>{
      for(const type of ['mouseMoved','mousePressed','mouseReleased']){
        await page.command('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1})
      }
      mark('Клик '+x+','+y)
    }
    async function melee(limit=3){
      const sword='.action-tile.weapon[title^="Длинный меч"]:enabled'
      const targets='.hud-choice-targets button:enabled'
      const cancel='.hud-choice-cancel'
      for(let i=0;i<limit;i++){
        if(!await has('.open-world-party[data-combat="true"]'))break
        if(!await has(sword))break
        if(!await has(sword+'.selected'))await click(sword)
        await wait(560)
        if(!await has(targets)){
          if(await has(cancel))await click(cancel)
          break
        }
        await click(targets)
        await wait(810)
        if(await has(targets+'[aria-pressed=true]'))await click(targets+'[aria-pressed=true]')
        await wait(2150)
      }
    }
    async function end(){
      const confirm='.end-turn-confirm button.confirm'
      if(!await has(confirm))await click('.end-turn-hotbar:enabled')
      await wait(780)
      if(await has(confirm))await click(confirm)
      await wait(3200)
    }
    async function confirm(){
      await click('.world-combat-controls button.confirm:enabled')
      await wait(1900)
    }
    async function step(x,y){
      await point(x,y)
      await wait(900)
      if(await has('.world-combat-controls button.confirm:enabled'))await confirm()
    }
    async function drag(fromX,fromY,toX,toY){
      for(let i=0;i<=12;i++){
        const type=i===0?'mousePressed':i===12?'mouseReleased':'mouseMoved'
        const x=fromX+(toX-fromX)*Math.min(i,11)/11,y=fromY+(toY-fromY)*Math.min(i,11)/11
        await page.command('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:i===12?0:1,clickCount:1})
        await wait(24)
      }
    }
    async function inspect(n){
      const s=await read(),c=s.mechanics.combat
      console.log(current(s),c.round,c.initiative?.[c.active_index]?.actor_id,c.action_economy?.[hero]?.attacks_used,
        s.players.map(p=>[p.character,p.x,p.y,p.hp]),s.enemies.map(p=>[p.name,p.x,p.y,p.alive]),errors.slice(-1))
      const ui=await page.evaluate(frame=>{
        const f=document.querySelector(frame),doc=f?.contentDocument
        const options=d=>Array.from(d?.querySelectorAll('button')??[])
          .filter(b=>b.getClientRects().length).map(b=>({label:b.innerText,title:b.title,css:b.className,actor:b.dataset.campActor,disabled:b.disabled,
            rect:[b.getBoundingClientRect().x,b.getBoundingClientRect().y,b.clientWidth,b.clientHeight]}))
        return {screen:document.body.innerText.slice(-1800),
          world:doc?.body.innerText,buttons:options(document),inner:options(doc),
          error:f?.contentWindow?.partyError}
      },frame)
      await writeFile(resolve(output,'next-'+n+'.json'),JSON.stringify(ui,null,2))
      await page.screenshot(resolve(output,'next-'+n+'.png'),{fullPage:false})
    }
    async function finish(){
      const ready=current(await read())
      assert.equal(ready.stage,'return')
      await page.waitForSelector('.open-world-party[data-combat="false"]')
      report.steps.push({stage:ready.stage,proof:ready.proof?.name,balance:balance(await read())})
      await snap('18-battle')
      await key('j')
      await snap('20-proof')
      await wait(2200)
      await travel({x:1104,z:201.4,name:'Ратуша'})
      await snap('21-town-hall')
      await clerk()
    }
    async function clerk(){
      const [x0,z0,yaw]=await page.evaluate(frame=>{
        const doc=document.querySelector(frame).contentDocument
        const w=doc.querySelector('#world').dataset
        const ticks=Array.from(doc.querySelectorAll('#scale span'))
        const i=ticks.findIndex(node=>node.style.display!=='none')
        const yaw=(i*10-(parseFloat(ticks[i].style.left)-50)/.77)*Math.PI/180
        return [+w.x,+w.z,Math.atan2(Math.sin(yaw),Math.cos(yaw))]
      },frame)
      console.log(x0,z0,yaw)
      if(Math.hypot(x0-1104,z0-201.4)>2.6)throw Error('Не у входа')
      if(Math.abs(yaw)>.003){
        const shift=Math.round(-yaw/.0046)
        for(const [type,x,y] of [['mousePressed',820,350],['mouseMoved',820+shift,409],['mouseReleased',820+shift,409]])
          await page.command('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
        await wait(650)
      }
      await walk(page,[['x',1104],['z',194.15],['x',1109.18],['z',191.9]])
      await snap('22-clerk')
      await choose('Портовый писарь')
      await wait(1900)
      await snap('23-talk')
      await button('.cinematic-dialogue[open] .world-choice:enabled:first-child')
      await snap('24-hand-in')
      await wait(2700)
      const done=await advance('claim','done')
      await wait(1300)
      await snap('25-payment')
      await wait(2750)
      const paid=await read()
      report.after=balance(paid)
      console.log(report,done)
    }
    async function verify(){
      const j=await readJournal(server,code,{useSnapshots:false})
      const records=type=>j.events.filter(e=>e.event_type===type)
      const fighters=records('AttackResolved').map(({payload:p})=>({actor:p.actor_id,target:p.target_id,roll:p.dice,total:p.total,hit:p.hit,critical:p.critical,item:p.item_name}))
      const job=j.state.city_jobs[id]
      const totals={hero:fighters.filter(a=>a.actor===hero).length,enemy:fighters.filter(a=>a.actor!==hero).length,damageEvents:records('DamageApplied').length,foesDown:records('HitPointsReducedToZero').length}
      const route=records('CityJobAdvanced').map(e=>e.payload.stage??e.payload.job?.stage)
      const check={job:job.title,stage:job.stage,after:balance(j.state),hp:j.state.players[0].hp,reward:job.reward_cp,rounds:records('CombatRoundTimeMarked').length,totals,route,entered:records('BanditCampEntered').length,returned:records('BanditCampLeft').length}
      console.log(check)
      if(check.stage!=='done'||check.after!==report.before+check.reward||check.entered!==1||check.returned!==1||!totals.hero||!totals.enemy)throw Error('Не подтверждён результат')
      await writeFile(resolve(output,'report.json'),JSON.stringify({...report,check,fighters},null,2))
    }
    const actions={
      click,point,button,melee,end,wait,finish,clerk,key,confirm,step,drag,
      walk:async(...points)=>walk(page,points),
      wheel:async(x,y,deltaY)=>page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY}),
      escape:async()=>press(page,'Escape','Escape',27),
      hover:async(x,y)=>page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x,y}),
      capture:async()=>snap('frame-'+count)
    }
    await openParty(page,server.baseUrl,code,hero,client,errors)
    await page.waitFor(frame=>document.querySelector(frame)?.contentDocument?.querySelector("#loading")?.hidden,{args:[frame],label:"Мир загружен",timeoutMs:90000})
    await wait(1100)
    await start()
    try{await board()}catch(e){console.error(e)}finally{await stop()}
    for(let n=1;n<=100;n++){
      await inspect(n)
      console.log('Готов к вводу',n)
      const filename=resolve(output,'input-'+n+'.json')
      let raw
      while(!(raw=await readFile(filename,'utf8').catch(()=>'')))await wait(200)
      try{
        const list=JSON.parse(raw.trim())
        await start()
        await wait(250)
        for(const [name,...args] of list){
          if(name==='quit')return
          assert(Object.hasOwn(actions,name),'Неизвестная команда')
          await actions[name](...args)
          await wait(240)
        }
        await wait(620)
      }catch(e){console.error(e)}finally{await stop()}
      if(current(await read()).stage==='done'){
        await verify()
        return
      }
    }
    throw Error('Превышено число шагов')
  })
}finally{for(const fn of cleanup.reverse())await fn()}

async function encode(folder,short){
  const timestamps=readFileSync(resolve(folder,'times.csv'),'utf8').trim().split('\n').map(l=>+l.split(',')[1])
  const marks=readFileSync(resolve(folder,'steps.jsonl'),'utf8').trim().split('\n').map(l=>JSON.parse(l))
  const index=name=>marks.find(m=>m.name===name)?.n
  const walks=marks.filter(m=>m.name.startsWith('Путь к ')).map(m=>m.n)
  const base=short?'bandits-short':'bandits-full'
  const fps=24
  let elapsed=0,frames=0
  const log=[]
  const ff=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe','-vcodec','mjpeg','-framerate',String(fps),'-i','pipe:0','-an','-vcodec','libx264','-preset','veryfast','-threads','6','-pix_fmt','yuv420p','-crf',short?'20':'18','-movflags','+faststart',resolve(folder,base+'.mp4')],{windowsHide:true,stdio:['pipe','ignore','inherit']})
  const done=once(ff,'exit')
  for(let i=1;i<=timestamps.length;i++){
    const traveling=i>=walks[0]&&i<index('03-camp')||i>=walks[1]&&i<index('21-town-hall')
    const combat=i>=index('[data-job-action="inspect"]:enabled')&&i<index('18-battle')
    const final=i>=index('24-hand-in')
    const speed=!short?1:traveling?5:combat?1.8:final?1.1:1.55
    const dt=timestamps[i]-timestamps[i-1]
    const ms=i===timestamps.length?900:Math.min(dt,short?960:1650)/speed
    for(const mark of marks.filter(m=>m.n===i))log.push({t:+(elapsed/1000).toFixed(2),name:mark.name})
    elapsed+=ms
    if(frames>=Math.round(elapsed*fps/1000))continue
    const jpg=readFileSync(resolve(folder,'frames',i+'.jpg'))
    while(frames<Math.round(elapsed*fps/1000)){
      if(!ff.stdin.write(jpg))await once(ff.stdin,'drain')
      frames++
    }
  }
  ff.stdin.end()
  if((await done)[0])throw Error('Ошибка сборки ролика')
  writeFileSync(resolve(folder,base+'.json'),JSON.stringify(log,null,2))
  console.log(base,frames/fps,log.filter(s=>/^\d\d-/.test(s.name)))
}
