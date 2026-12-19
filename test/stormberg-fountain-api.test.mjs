import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const {vendors}=JSON.parse(readFileSync(new URL('../data/stormberg-shops.json',import.meta.url)))
const store=vendors.find(v=>v.name==='Соляная лавка')
const location_id='astohan-stormberg'
const fill={command_type:'FillWaterskin',actor_id:'runa'}
const player=state=>state.players.find(p=>p.id==='runa')
const inventory=state=>player(state).inventory
const skin={catalog_id:'srd_5_2_1:waterskin',name:'Бурдюк',quantity:1,weight:5}

async function setup(t,code,items,position=[1100.45,210.48]){
  const server=await startTestServer(t,{storagePrefix:'skazanie-fountain-'})
  const {client:admin}=await setupAdmin(server)
  const heroes=['runa','leif']
  const positions=Object.fromEntries(heroes.map((id,i)=>{
    const [x,z]=i?[1095.95,210.48]:position
    return [id,{x:2+i,y:3,world:{location_id,x,z}}]
  }))
  await createCampaign(admin,{code,state:{
    sessionCode:code,partyMemberIds:heroes,activePlayerId:heroes[0],engine_mode:'enforce',
    campaignConcept:{campaign_mode:'adventure',arc:{version:'skazanie:scenario-arc-v1',scenario_id:'astohan-dragon-hunt',scenario_version:1}},
    players:heroes.map((id,i)=>({id,character:id,hp:15,maxHp:20,x:2+i,y:3,inventory:i?[]:items,currency:{gold:8}})),
    scene:{title:'Площадь',location:'Штормберг',location_id,turn:1,cells:[]},mechanics:{positions},
  }})
  const {client}=await addPlayer(server,admin,code,{heroIds:['runa']})
  const {client:other}=await addPlayer(server,admin,code,{heroIds:['leif']})
  const room=async()=>expectStatus(await client.get('/api/rooms/'+code)).state
  const send=(key,command=fill)=>sendCommand(client,code,key,command)
  return {server,room,send,other}
}

test('Соляная лавка и фонтан. Одна порция на бурдюк, права, повтор и replay',{timeout:runnerTimeout(120000)},async t=>{
  const code='FOUNTAIN-SHOP'
  const {server,room,send,other}=await setup(t,code,[],[1142.1,228.4])
  const buy=expectStatus(await send('buy',{command_type:'BuyItem',actor_id:'runa',merchant_id:store.id,
    stock_id:'waterskin',quantity:2,expected_state_version:(await room()).state_version}))
  const bought=inventory(buy.authoritative_state).find(p=>p.catalog_id===skin.catalog_id)
  assert.equal(bought.quantity,2)
  assert.equal(bought.weight,5)
  assert.equal(bought.capabilities.mechanics_status,'partial')
  assert.match(bought.capabilities.limitation,/фонтан.*наполнить.*5 фунтов/iu)
  assert.equal((await send('far')).body.code,'FOUNTAIN_OUT_OF_REACH')
  assert.equal((await sendCommand(other,code,'foreign',fill)).body.code,'ACTOR_FORBIDDEN')
  assert.equal((await sendCommand(other,code,'without',{...fill,actor_id:'leif',item_id:bought.id})).body.code,'NO_WATERSKIN')
  // От прилавка через дверной проём и вдоль южной стены таверны.
  const path=[[1143,228.4],[1143,219],[1133,219],[1123,219],[1113,219],[1104,219],[1104,210.48],[1100.45,210.48]]
  for(const [i,[x,z]] of path.entries())expectStatus(await send('step-'+i,{
    command_type:'MoveActor',actor_id:'runa',world_walk:{version:1,path:[{x,z}]},
  }))
  const before=player(await room())
  const first=expectStatus(await send('water',{...fill,item_id:'foreign',water_filled:999})).authoritative_state
  assert.deepEqual(inventory(first).map(p=>p.water_filled??0).sort(),[0,1])
  assert.equal(expectStatus(await send('water')).idempotent_replay,true)
  assert.equal(expectStatus(await send('water',{command_type:'MoveActor',actor_id:'runa',
    world_walk:{version:1,path:[{x:1100.6,z:210.48}]}}),409).code,'IDEMPOTENCY_CONFLICT')
  const next=expectStatus(await send('second')).authoritative_state
  assert.equal((await send('third')).body.code,'WATERSKIN_FULL')
  assert.equal(player(next).hp,before.hp)
  assert.deepEqual(player(next).currency,before.currency)
  await server.restart()
  assert.equal(expectStatus(await send('second')).idempotent_replay,true)
  const replay=await readJournal(server,code,{useSnapshots:false})
  for(const state of [next,await room(),replay.state]){
    const rows=inventory(state)
    assert.equal(rows.length,2)
    assert.equal(new Set(rows.map(p=>p.id)).size,2)
    assert(rows.every(p=>p.catalog_id===skin.catalog_id&&p.quantity===1&&p.water_filled===1))
    assert.equal(rows.reduce((sum,p)=>sum+p.quantity*p.weight,0),10)
  }
  assert.equal(replay.events.filter(e=>e.event_type==='WaterskinFilled').length,2)
})

test('У фонтана сохраняется состав стартового набора и не меняются чужие предметы',{timeout:runnerTimeout(90000)},async t=>{
  const {room,send}=await setup(t,'FOUNTAIN-PACK',[
    {id:'fake',name:'Бурдюк',catalog_id:'srd_5_2_1:torch',quantity:1},
    {id:'pack',name:'Набор путешественника',catalog_id:'srd_5_2_1:explorers-pack',quantity:1,weight:59,
      contents:[{name:'Рюкзак',quantity:1,weight:5},{name:'Бурдюк',quantity:1,weight:5}]},
  ])
  const before=inventory(await room())
  expectStatus(await send('pack'))
  assert.equal((await send('full')).body.code,'WATERSKIN_FULL')
  const after=inventory(await room())
  assert.deepEqual(after[0],before[0])
  assert.equal(after[1].weight,before[1].weight)
  assert.deepEqual(after[1].contents,[before[1].contents[0],{...before[1].contents[1],water_filled:1}])
})
test('При передаче заполненной тары вода уходит вместе с ней, пустая остаётся у владельца',{timeout:runnerTimeout(90000)},async t=>{
  const code='FOUNTAIN-GIVE'
  const {room,send,other}=await setup(t,code,[{...skin,id:'pair',quantity:2}])
  const first=expectStatus(await send('fill')).authoritative_state
  const full=inventory(first).find(p=>p.water_filled===1)
  assert.notEqual(full.id,'pair')
  assert.equal(inventory(first).find(p=>p.id==='pair').quantity,1)
  expectStatus(await send('give',{command_type:'TransferItem',actor_id:'runa',item_id:full.id,recipient_id:'leif',quantity:1}))
  const left=inventory(await room())
  assert.equal(left.length,1)
  assert.equal(left[0].water_filled,undefined)
  const received=expectStatus(await other.get('/api/rooms/'+code)).state.players.find(p=>p.id==='leif').inventory
  assert.equal(received.length,1)
  assert.equal(received[0].water_filled,1)
  assert.equal((await sendCommand(other,code,'again',{...fill,actor_id:'leif'})).body.code,'WATERSKIN_FULL')
  assert.equal(expectStatus(await send('refill')).authoritative_state.players.find(p=>p.id==='runa').inventory[0].water_filled,1)
})

test('При нехватке места разбиение стопки не уничтожает предметы',{timeout:runnerTimeout(90000)},async t=>{
  const items=Array.from({length:199},(_,i)=>({id:'token-'+i,name:'Белый камешек',weight:0,quantity:1}))
  const {room,send}=await setup(t,'FOUNTAIN-LOAD',[...items,{...skin,id:'pair',quantity:2}])
  const before=await room()
  assert.equal(inventory(before).length,200)
  assert.equal((await send('no-slot')).body.code,'INVENTORY_FULL')
  const after=await room()
  assert.equal(after.state_version,before.state_version)
  assert.deepEqual(inventory(after),inventory(before))
})
