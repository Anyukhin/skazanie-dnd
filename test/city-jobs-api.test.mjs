import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const location_id='astohan-stormberg'
const job=(actor_id,job_id,job_action)=>({ command_type:'AdvanceCityJob', actor_id, job_id, job_action })
const row=(state,id)=>state.city_jobs.find(j=>j.id===id)
const balance=(state,id)=>{
  const {platinum=0,gold=0,silver=0,copper=0}=state.players.find(p=>p.id===id).currency
  return platinum*1000+gold*100+silver*10+copper
}

// От доски через южные ворота к четырём возможным участкам первого уровня.
function pathTo({x,z}){
  const road=[[1110,204],[1108,206],[1105,206]]
  if (x===1106) return [...road,[x,z]]
  road.push([1103,281],[1101,297])
  if (x===1040) road.push([1054,303])
  if (x===1060) road.push([1070,315])
  return [...road,[x,z]]
}

async function setup(t,code,party) {
  const server=await startTestServer(t)
  const {client:admin}=await setupAdmin(server)
  const ids=party?['runa','leif']:['runa']
  const positions=Object.fromEntries(ids.map((id,i)=>[id,{x:2+i,y:3,world:{location_id,x:i?1109.9:1110,z:i?191.5:204}}]))
  await createCampaign(admin,{code,state:{
    sessionCode:code,partyMemberIds:ids,activePlayerId:ids[0],engine_mode:'enforce',
    campaignConcept:{campaign_mode:'adventure',arc:{version:'skazanie:scenario-arc-v1',scenario_id:'astohan-dragon-hunt',scenario_version:1}},
    players:ids.map((id,i)=>({id,name:id,character:id,hp:35,maxHp:35,level:1,armor:18,x:2+i,y:3,inventory:[],currency:{gold:3}})),
    scene:{title:'Площадь',location:'Штормберг',location_id,turn:1,cells:[{x:2,y:3,type:'floor',revealed:true}]},
    mechanics:{positions,combat:{active:false}},
  }})
  const clients=[]
  for(const id of ids)clients.push((await addPlayer(server,admin,code,{heroIds:[id]})).client)
  const room=async(i=0)=>expectStatus(await clients[i].get('/api/rooms/'+code)).state
  const send=(i,key,command)=>sendCommand(i==='admin'?admin:clients[i],code,key,command)
  let number=0
  async function walk(path) {
    for(let i=1;i<path.length;i++){
      const [a,b]=path[i-1],[x,z]=path[i]
      const steps=Math.ceil(Math.hypot(x-a,z-b)/11.9)
      for(let j=1;j<=steps;j++){
        const point={x:a+(x-a)*j/steps,z:b+(z-b)*j/steps}
        const response=await send(0,'walk-'+ ++number,{command_type:'MoveActor',actor_id:ids[0],world_walk:{version:1,path:[point]}})
        assert.equal(response.status,200,JSON.stringify([point,response.body.code]))
      }
    }
  }
  return {server,room,send,walk}
}

test('Городской заказ с доски — маршрут, общий журнал, единственная выплата, повтор и перезапуск',{timeout:runnerTimeout(180_000)},async t=>{
  const code='BOARD-CARGO',id='city-cargo-1'
  const {server,room,send,walk}=await setup(t,code,true)
  const initial=await room()
  assert.equal(initial.city_jobs.length,15)
  assert.equal(initial.city_jobs.filter(j=>j.level===1).length,4)
  assert(initial.city_jobs.every(j=>!j.site&&!j.proof&&!j.next_site))
  const accept=job('runa',id,'accept')
  assert.equal((await send(1,'foreign',accept)).body.code,'ACTOR_FORBIDDEN')
  assert.equal((await send(1,'distant',job('leif',id,'accept'))).body.code,'CITY_JOB_OUT_OF_REACH')
  assert.equal((await send(0,'level',job('runa','city-bandits-12','accept'))).body.code,'CITY_JOB_LEVEL')
  const accepted=expectStatus(await send(0,'order',{...accept,reward_cp:500000,stage:'done'}))
  const first=row(accepted.authoritative_state,id)
  assert.equal(first.stage,'active')
  assert.equal(first.reward_cp,500)
  assert.deepEqual(row(await room(1),id),first)
  assert(!JSON.stringify(accepted).includes('next_site'))
  assert.equal(expectStatus(await send(0,'order',accept)).idempotent_replay,true)
  assert.equal(expectStatus(await send(0,'order',job('runa',id,'inspect')),409).code,'IDEMPOTENCY_CONFLICT')
  assert.equal((await send(0,'skip',job('runa',id,'complete'))).body.code,'CITY_JOB_UNAVAILABLE')
  await walk(pathTo(first.site))
  const next=row(expectStatus(await send(0,'inspect',job('runa',id,'inspect'))).authoritative_state,id)
  assert.equal(next.stage,'investigating')
  assert.notDeepEqual(next.site,first.site)
  const complete=job('runa',id,'complete')
  assert.equal((await send(0,'short',complete)).body.code,'CITY_JOB_OUT_OF_REACH')
  await walk([first.site,next.site].map(p=>[p.x,p.z]))
  const ready=row(expectStatus(await send(0,'finish',complete)).authoritative_state,id)
  assert.equal(ready.stage,'return')
  assert(ready.proof.id.endsWith(id))
  assert(!ready.site)
  assert.equal((await send(0,'far',job('runa',id,'claim'))).body.code,'CITY_JOB_OUT_OF_REACH')
  const claim=job('leif',id,'claim')
  const paid=expectStatus(await send(1,'claim',claim)).authoritative_state
  assert.equal(balance(paid,'leif'),800)
  assert.equal(row(paid,id).stage,'done')
  assert.equal((await send(1,'again',claim)).body.code,'CITY_JOB_UNAVAILABLE')
  await server.restart()
  assert.equal(expectStatus(await send(1,'claim',claim)).idempotent_replay,true)
  assert.deepEqual(row(await room(),id),row(paid,id))
  const replay=await readJournal(server,code,{useSnapshots:false})
  assert.equal(balance(replay.state,'leif'),800)
  assert.equal(replay.events.filter(e=>e.event_type==='CityJobAdvanced').length,4)
  assert.equal(replay.state.city_jobs[id].stage,'done')
})

test('По заказу на шайку начинается тактический бой, победа подтверждается журналом и лагерь исчезает',{timeout:runnerTimeout(180_000)},async t=>{
  const code='BOARD-CAMP',id='city-bandits-1'
  const {server,room,send,walk}=await setup(t,code,false)
  const first=row(expectStatus(await send(0,'order',job('runa',id,'accept'))).authoritative_state,id)
  const path=pathTo(first.site)
  await walk(path)
  const battle=expectStatus(await send(0,'fight',job('runa',id,'inspect')))
  assert.equal(battle.authoritative_state.mechanics.combat.active,true)
  assert(!/bandit_camp_return|BanditCampEntered|BanditCampLeft/.test(JSON.stringify(battle)))
  const combat=await readJournal(server,code)
  const enemies=combat.state.enemies
  assert(enemies.length>0)
  for(const target of enemies){
    expectStatus(await send('admin','hit-'+target.id,{command_type:'ApplyDamage',actor_id:'runa',target_id:target.id,amount:200,damage_type:'bludgeoning'}))
  }
  // Завершение боя выполняет сервер. Дожидаемся его отдельного коммита.
  let restored=await room()
  for(let i=0;restored.mechanics.combat.active && i<50;i++) {
    await new Promise(resolve=>setTimeout(resolve,100))
    restored=await room()
  }
  assert.equal(restored.scene.location_id,location_id)
  assert(!/bandit_camp_return|BanditCampEntered|BanditCampLeft/.test(JSON.stringify(restored)))
  assert.equal(row(restored,id).stage,'return')
  assert(!row(restored,id).site)
  assert.equal((await send(0,'second',job('runa',id,'inspect'))).body.code,'CITY_JOB_UNAVAILABLE')
  await walk([...path.slice(1).reverse(),[1104,206],[1104,194.29],[1109.35,194.29],[1109.35,191.6]])
  const paid=expectStatus(await send(0,'claim',job('runa',id,'claim'))).authoritative_state
  assert.equal(row(paid,id).stage,'done')
  assert.equal(balance(paid,'runa'),300+first.reward_cp)
  const journal=await readJournal(server,code,{useSnapshots:false})
  assert.equal(journal.state.city_jobs[id].stage,'done')
  assert.equal(journal.events.filter(e=>e.event_type==='BanditCampEntered').length,1)
  assert.equal(journal.events.filter(e=>e.event_type==='BanditCampLeft').length,1)
})
