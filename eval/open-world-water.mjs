// С одной стороны фонтана — герой с бурдюком, с другой — без него.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { withBrowser, wait } from '../.agent-tasks/browser.mjs'
import { addPlayer, createCampaign, expectStatus, REPO_ROOT, setupAdmin, startTestServer } from '../test/kit/http.mjs'
import { createCampaignState } from '../test/kit/fixtures.mjs'
import {clickChoice,frame,openParty,press} from './open-world-errands.mjs'

const output=resolve(REPO_ROOT,'tmp/open-world/life/party')
await mkdir(output,{recursive:true})
const code='STORMBERG-WATER',actors=['lada','gleb'],cleanup=[]
const bag={id:'bag',catalog_id:'srd_5_2_1:waterskin',name:'Бурдюк',quantity:1,weight:5}
try{
  const server=await startTestServer({after:fn=>cleanup.push(fn)},{storagePrefix:'skazanie-water-',env:{DND_DATA_DIR:REPO_ROOT}})
  const {client:admin}=await setupAdmin(server)
  const state=await createCampaignState({code,worldTemplateId:'astohan-plains',campaignMode:'adventure',rulesetId:'dnd_5e_2014',
    players:actors.map((id,i)=>({id,character:i?'Глеб':'Лада',characterClass:i?'fighter':'barbarian',level:7,hp:68,maxHp:68,inventory:i?[]:[bag]}))})
  delete state.ares_departure_required
  state.mechanics.positions=Object.fromEntries(actors.map((id,i)=>[id,{x:state.players[i].x??3+i,y:state.players[i].y??3,
    world:{location_id:'astohan-stormberg',x:i?1095.95:1100.45,z:210.48}}]))
  await createCampaign(admin,{code,state})
  const clients=[]
  for(const hero of actors)clients.push((await addPlayer(server,admin,code,{heroIds:[hero]})).client)
  const read=async client=>expectStatus(await client.get('/api/rooms/'+code)).state
  await withBrowser({gpu:true,pageCount:2,timeoutMs:90000,windowSize:{width:1440,height:900}},async browser=>{
    const errors=[]
    for(const [i,actor] of actors.entries()){
      const page=browser.page(i)
      await page.command('Page.bringToFront')
      await openParty(page,i?server.baseUrl:server.baseUrl.replace('127.0.0.1','localhost'),code,actor,clients[i],errors)
      const hint=()=>page.evaluate(frame=>document.querySelector(frame).contentDocument.querySelector('#hint').textContent,frame)
      await wait(900)
      await page.evaluate(frame=>document.querySelector(frame).contentDocument.querySelector('#world').focus(),frame)
      for(let j=0;j<8&&!/фонтан|бурдюк|набрать воду/i.test(await hint());j++){
        await press(page,'Tab','Tab',9);await wait(100)
      }
      console.log(actor,await hint())
      assert.match(await hint(),/фонтан|бурдюк|набрать воду/i)
      await press(page,'e','KeyE',69)
      await page.waitFor(frame=>document.querySelector(frame).contentDocument.querySelector('#more')?.textContent==='Наполнить бурдюк',{args:[frame]})
      await clickChoice(page,'#more',()=>wait(40))
      await page.waitFor((frame,i)=>{
        const w=document.querySelector(frame).contentWindow
        return i?!!w.partyError:w.document.querySelector('#words').textContent.includes('Бурдюк наполнен')
      },{args:[frame,i],label:'Подтверждённое состояние бурдюка'})
      await page.screenshot(resolve(output,actor+'.png'),{fullPage:false})
      const self=(await read(clients[i])).players.find(p=>p.id===actor)
      if(!i)assert.equal(self.inventory.find(item=>item.id==='bag').water_filled,1)
      else assert.ok(!self.inventory.some(item=>item.water_filled))
    }
    assert.deepEqual(errors,[])
  })
}finally{for(const fn of cleanup.reverse())await fn()}
