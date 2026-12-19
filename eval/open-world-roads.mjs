// SKAZANIE_RUST_SERVER_BIN — сервер с test-hooks, DND_DATA_DIR — корень собранной игры.
// Фикстура задаёт только начальные точки. Действия выбираем в настоящем окне прогулки.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {wait,withBrowser} from '../.agent-tasks/browser.mjs'
import {addPlayer,createCampaign,expectStatus,REPO_ROOT,setupAdmin,startTestServer} from '../test/kit/http.mjs'
import {createCampaignState} from '../test/kit/fixtures.mjs'
import {clickChoice,frame,openParty,press,waitForParty} from './open-world-errands.mjs'

const output=resolve(REPO_ROOT,'tmp/open-world/road-check',String(Date.now()))
await mkdir(output,{recursive:true})
console.log(output)
const cleanup=[]
const players=['lada','gleb'].map((id,i)=>({
  id,character:i?'Глеб':'Лада',characterClass:'barbarian',level:3,hp:35,maxHp:35,inventory:[]
}))
async function button(page,action){
  const q='#stock button[data-road-action="'+action+'"]:enabled'
  await page.waitFor((frame,q)=>document.querySelector(frame)?.contentDocument.querySelector(q)?.getClientRects().length,
    {args:[frame,q],label:action,timeoutMs:15000})
  await clickChoice(page,q,()=>wait(140))
}
async function snap(page,name){
  await wait(600)
  await page.screenshot(resolve(output,name+'.png'),{fullPage:false})
}
async function check(server,admin,forest){
  const code=forest?'ROAD-FOREST':'ROAD-CARAVAN'
  const state=await createCampaignState({code,worldTemplateId:'astohan-plains',campaignMode:'adventure',rulesetId:'dnd_5e_2014',players})
  delete state.ares_departure_required
  const [id,x,z]=forest?['snare',999.21,561.57]:['ash',980.36,186.5]
  state.mechanics.positions=Object.fromEntries(state.players.map((p,i)=>[p.id,{x:p.x,y:p.y,
    world:{location_id:state.scene.location_id,x:x+(i?1.1:-1.1),z:z+1}}]))
  await createCampaign(admin,{code,state})
  const seats=await Promise.all(players.map(p=>addPlayer(server,admin,code,{heroIds:[p.id]})))
  const read=async i=>expectStatus(await seats[i].client.get('/api/rooms/'+code)).state
  for(const i of [0,1]){
    const before=await read(i)
    assert.deepEqual(before.road_events?.map(e=>[e.id,e.choices.map(c=>c.id)]),[[id,['examine']]])
  }
  await withBrowser({gpu:true,pageCount:2,timeoutMs:90000,windowSize:{width:1440,height:900}},async browser=>{
    const pages=[browser.page(0),browser.page(1)],errors=[]
    try{
      for(const [i,page] of pages.entries()){
        await page.command('Page.bringToFront')
        const origin=i?server.baseUrl:server.baseUrl.replace('127.0.0.1','localhost')
        await openParty(page,origin,code,players[i].id,seats[i].client,errors)
        await page.waitFor(frame=>{
          const doc=document.querySelector(frame)?.contentDocument
          return doc?.querySelector('#hint')?.hidden===false&&!!doc.querySelector('[data-road]')
        },{args:[frame],label:'Доступна встреча'})
        if(!i)await snap(page,id+'-approach')
        await press(page,'e','KeyE',69)
      }
      await button(pages[1],'examine')
      await pages[0].command('Page.bringToFront')
      const choice=forest?'fight':'expose'
      await pages[0].waitFor((frame,choice)=>!!document.querySelector(frame)?.contentDocument.querySelector('[data-road-action="'+choice+'"]'),
        {args:[frame,choice],label:'Второй игрок видит новые варианты'})
      await snap(pages[0],id+'-choices')
      await button(pages[0],choice)
      for(const [i,page] of pages.entries()){
        await page.command('Page.bringToFront')
        await page.waitFor((frame,forest)=>{
          const w=document.querySelector(frame)?.contentWindow
          return forest?w?.partyState?.combat?.actors.some(a=>a.kind==='enemy')&&!!w.document.querySelector('[data-camp-actor]:not([hidden])')
            :w?.partyState?.roads[0]?.stage==='done'&&!w.document.querySelector('[data-road-action]')
        },{args:[frame,forest],label:'Подтверждённое состояние встречи',timeoutMs:25000})
        await snap(page,id+'-after-'+i)
        const current=await read(i)
        if(forest){
          assert.equal(current.scene.location_id,state.scene.location_id)
          assert.equal(current.mechanics.combat.active,true)
          assert.equal(current.mechanics.combat.world_origin.center.x,x)
        }else{
          assert.equal(current.road_events[0].stage,'done')
          assert.equal(await page.evaluate(frame=>document.querySelector(frame).contentDocument.querySelector('#words').textContent,frame),current.road_events[0].text)
        }
      }
      const page=pages[1]
      await page.command('Page.reload',{ignoreCache:true})
      await waitForParty(page,players[1].id)
      if(!forest){
        await press(page,'m','KeyM',77)
        await wait(1250)
        await clickChoice(page,'[data-road="ash"]',()=>wait(100))
        await page.waitFor(frame=>document.querySelector(frame).contentDocument.querySelector('#role').textContent.includes('Завершено'),{args:[frame]})
      }else await page.waitForSelector('.open-world-party[data-combat="true"]')
      await snap(page,id+'-reload')
      assert.deepEqual(errors,[])
      console.log(code,'OK')
    }catch(error){
      for(const [i,page] of pages.entries())await snap(page,id+'-error-'+i).catch(()=>{})
      console.error(errors)
      throw error
    }
  })
}
try{
  const server=await startTestServer({after:fn=>cleanup.push(fn)},{storagePrefix:'skazanie-roads-',env:{DND_DATA_DIR:process.env.DND_DATA_DIR||(process.env.SKAZANIE_STAGED==='1'?resolve(REPO_ROOT,'tmp/open-world/integration'):REPO_ROOT)}})
  const {client:admin}=await setupAdmin(server)
  if(!process.argv.includes('--forest'))await check(server,admin,false)
  if(!process.argv.includes('--caravan'))await check(server,admin,true)
}finally{for(const fn of cleanup.reverse())await fn()}
