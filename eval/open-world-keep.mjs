// Два обычных игрока, два браузерных сеанса и реальные команды Rust.
// SKAZANIE_RUST_SERVER_BIN указывает на сборку с test-hooks.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import { clickChoice, frame, openParty, press, walk } from './open-world-errands.mjs'

const night=process.argv.includes('--night')
const output=resolve(REPO_ROOT,night?'tmp/open-world/sunset/party':'tmp/open-world/capital/keep')
await mkdir(output,{recursive:true})
const code='OPEN-WORLD-KEEP',id='night-watch'
const actors=['lada','gleb']
const {errands}=JSON.parse(await readFile(new URL('../data/stormberg-errands.json',import.meta.url)))
const quest=errands.find(q=>q.id===id)
const read=async client=>expectStatus(await client.get('/api/rooms/'+code)).state
async function capture(page,name){
  await wait(550)
  await page.screenshot(resolve(output,name+'.png'),{fullPage:false})
}
async function status(page){
  return page.evaluate(frame=>{
    const w=document.querySelector(frame)?.contentWindow,doc=w?.document,canvas=doc?.querySelector('#world')
    return {hero:w?.partyState?.hero?.id,x:canvas?.dataset.x,z:canvas?.dataset.z,inside:canvas?.dataset.inside,
      admitted:w?.partyState?.admitted,error:w?.partyError,hint:doc?.querySelector('#hint')?.textContent,
      dialog:doc?.querySelector('.cinematic-dialogue[open]')?.innerText}
  },frame)
}
async function closed(page,client,hero,name){
  await page.command('Page.bringToFront')
  const before=await status(page)
  assert.equal(before.hero,hero)
  assert.equal(before.admitted,false)
  const initial=await read(client)
  assert.deepEqual(initial.citadel_access,[])
  assert.equal(initial.stormberg_errands?.[id],undefined)
  await page.evaluate(frame=>document.querySelector(frame).contentWindow.focus(),frame)
  const params={key:'w',code:'KeyW',windowsVirtualKeyCode:87}
  await page.command('Input.dispatchKeyEvent',{type:'keyDown',...params})
  try{await wait(2200)}finally{await page.command('Input.dispatchKeyEvent',{type:'keyUp',...params})}
  await capture(page,name)
  const state=await read(client),after=await status(page)
  const world=state.mechanics.positions[hero].world
  assert.equal(after.inside,'')
  assert(Number(after.z)>=120 && Number(after.z)<Number(before.z)-.5,JSON.stringify(after))
  assert(Math.abs(world.z-Number(after.z))<.03,JSON.stringify(world))
  assert(!state.citadel_access?.includes(hero))
  console.log(hero,'остановлен перед входом',world.x,world.z)
  await walk(page,[['z',124.5]])
}
async function dialogue(page,selector,name){
  await page.waitFor((frame,name)=>{
    const hint=document.querySelector(frame).contentDocument.querySelector('#hint')
    return !hint.hidden && hint.textContent.includes(name)
  },{args:[frame,name],label:'Собеседник '+name})
  await press(page,'e','KeyE',69)
  await page.waitFor((frame,selector,name)=>{
    const scene=document.querySelector(frame).contentDocument.querySelector('.cinematic-dialogue[open]')
    return scene?.querySelector('h2')?.textContent.includes(name)&&scene.querySelector(selector)?.getClientRects().length
      && !!scene.querySelector('.cinematic-face[data-portrait="ready"]')
  },{args:[frame,selector,name],label:'Разговор с '+name,timeoutMs:30000})
}
async function admit(page,client){
  const button='.world-entry button[data-reason="duty"]:enabled'
  await page.command('Page.bringToFront')
  await walk(page,[['x',1001.45]])
  await dialogue(page,button,'Берн')
  await clickChoice(page,button,()=>capture(page,'03-bern-choice'))
  await page.waitFor(frame=>document.querySelector(frame).contentWindow.partyState.admitted===true,
    {args:[frame],label:'Личный допуск от Берна'})
  assert.deepEqual((await read(client)).citadel_access,[actors[0]])
  await capture(page,'04-bern-access')
  await press(page,'Escape','Escape',27)
  await page.waitFor(frame=>!document.querySelector(frame).contentDocument.body.dataset.speaking,{args:[frame]})
}
async function captain(page,client,other){
  await page.command('Page.bringToFront')
  await walk(page,[['x',1004],['z',115]])
  assert.equal((await status(page)).inside,'astohan-stormberg-keep')
  await capture(page,'06-inside')
  // Обходим стол с картой со стороны реестра, вдали от лоцмана.
  await walk(page,[['x',1006.8],['z',110.5],['x',1002.4]])
  const row=(await read(client)).stormberg_errands[id]
  const step=quest.steps[0],choice=step.choices[0]
  assert.equal(row.stage,0)
  assert.equal(row.resident_id,step.resident_id)
  const button='.world-errand button[data-errand="'+id+'"][data-choice="'+choice.id+'"]:enabled'
  const {residents}=JSON.parse(await readFile(new URL('../data/open-world-residents.json',import.meta.url)))
  const speaker=residents.find(p=>p.id===row.resident_id)
  await dialogue(page,button,speaker.name)
  const quote=()=>page.evaluate(frame=>document.querySelector(frame).contentDocument.querySelector('.cinematic-quote').textContent.trim(),frame)
  assert.equal(await quote(),row.line)
  await clickChoice(page,button,()=>capture(page,'07-captain-offer'))
  await page.waitFor((frame,reply)=>document.querySelector(frame).contentDocument.querySelector('.cinematic-quote')?.textContent.trim()===reply,
    {args:[frame,choice.reply],label:'Ответ капитана после принятия поручения'})
  const result=await read(client),next=result.stormberg_errands[id]
  assert.equal(next.stage,1)
  assert.equal(next.actor_id,actors[0])
  assert.equal(next.last_reply,await quote())
  assert.equal(next.last_reply,choice.reply)
  const outsider=await read(other)
  assert.equal(outsider.stormberg_errands?.[id],undefined)
  assert.deepEqual(outsider.citadel_access,[])
  await capture(page,'08-captain-reply')
  console.log(speaker.name,quest.title,next.stage,next.last_reply)
}

const cleanup=[]
try{
  const server=await startTestServer({after:fn=>cleanup.push(fn)},{storagePrefix:'skazanie-keep-',env:{DND_DATA_DIR:REPO_ROOT}})
  const {client:admin}=await setupAdmin(server)
  const state=await createCampaignState({code,worldTemplateId:'astohan-plains',campaignMode:'adventure',rulesetId:'dnd_5e_2014',
    players:actors.map((id,i)=>({id,character:i?'Глеб':'Лада',characterClass:i?'fighter':'barbarian',level:7,hp:68,maxHp:68,inventory:[]}))})
  delete state.ares_departure_required
  if(night)state.mechanics.world_time={elapsed_minutes:14*60,second_remainder:0}
  state.mechanics.positions=Object.fromEntries(actors.map((id,i)=>[id,{x:state.players[i].x??3+i,y:state.players[i].y??3,
    world:{location_id:'astohan-stormberg',x:1004,z:124.5}}]))
  await createCampaign(admin,{code,state})
  const clients=[]
  for(const hero of actors)clients.push((await addPlayer(server,admin,code,{heroIds:[hero]})).client)
  await withBrowser({gpu:true,pageCount:2,timeoutMs:90000,windowSize:{width:1440,height:900}},async browser=>{
    const pages=[browser.page(0),browser.page(1)],errors=[]
    try{
      for(const [i,page] of pages.entries()){
        await page.command('Page.bringToFront')
        await openParty(page,i?server.baseUrl:server.baseUrl.replace('127.0.0.1','localhost'),code,actors[i],clients[i],errors)
        if(night){
          await page.waitFor(frame=>{
            const w=document.querySelector(frame).contentWindow
            const d=w.document.querySelector('#world').dataset
            return d.light==='auto'&&Number(d.night)>.99
          },{args:[frame],label:'В 22 часа оба игрока видят ночь по времени партии'})
          if(!i){
            const time=(await read(clients[i])).mechanics.world_time
            for(const phase of ['night','morning','day','evening','auto']){
              await press(page,'t','KeyT',84)
              await page.waitFor((frame,phase)=>document.querySelector(frame).contentDocument.querySelector('#world').dataset.light===phase,{args:[frame,phase]})
            }
            assert.deepEqual((await read(clients[i])).mechanics.world_time,time)
          }
        }
        await closed(page,clients[i],actors[i],'0'+(i+1)+'-closed-'+actors[i])
      }
      await admit(pages[0],clients[0])
      await closed(pages[1],clients[1],actors[1],'05-gleb-still-closed')
      await captain(pages[0],clients[0],clients[1])
      assert.deepEqual(errors,[])
    }catch(error){
      for(const [i,page] of pages.entries()){
        console.error(await status(page).catch(()=>null))
        await capture(page,'error-'+actors[i]).catch(()=>{})
      }
      console.error(errors.slice(0,3))
      throw error
    }
  })
}finally{for(const fn of cleanup.reverse())await fn()}
