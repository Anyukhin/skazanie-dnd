import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { startFakeProvider, chatCompletion } from './kit/llm.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const location_id = 'astohan-mittlayd'
const errand_id = 'last-milling'
const code = 'MITT-WILLOW'
const fema = location_id+'-tavern-0-resident-0'
const miller = location_id+'-shop-1-resident-0'
const jost = location_id+'-tavern-0-resident-1'
const lower = 'mittlayd-lower-wharf'
const receiver = 'willow-receiver'
const scales = 'willow-scales'
const renata = 'astohan-willow-ford-hall-0-resident-0'
const balance = state => state.players.map(({currency: {platinum=0, gold=0, silver=0, copper=0}}) =>
  platinum*1000 + gold*100 + silver*10 + copper)

test('Ивовый Брод. Накладная, волок, разговор на месте, перевес, обратный рейс и одна выплата', {timeout:runnerTimeout(180_000)}, async t => {
  const calls = []
  const reply = 'Проверь печать на накладной, а за гирями ступай в Весовую.'
  const fake = await startFakeProvider(t, ({path,body}) => {
    if (path !== '/chat/completions') return null
    if (!body.messages[0]?.content?.includes('PROMPT_ID: npc_controller/world-v1')) return chatCompletion({ok:true})
    calls.push(body)
    return chatCompletion({reply},{model:body.model})
  })
  const server = await startTestServer(t, {storagePrefix:'skazanie-willow-',env:fake.env})
  const {client:admin} = await setupAdmin(server)
  const heroes = ['mirta','leif','runa','ida']
  const points = [[1063.7,734.85],[1046.8,742.2],[1035,675],[618,982]]
  const positions = Object.fromEntries(heroes.map((id,i)=>[id,{x:2+i,y:3,world:{location_id,x:points[i][0],z:points[i][1]}}]))
  await createCampaign(admin,{code,state:{
    sessionCode:code,partyMemberIds:heroes,activePlayerId:heroes[0],engine_mode:'enforce',
    campaignConcept:{campaign_mode:'adventure',arc:{version:'skazanie:scenario-arc-v1',scenario_id:'astohan-dragon-hunt',scenario_version:1}},
    players:heroes.map((id,i)=>({id,character:id,hp:20,maxHp:20,speed:30,x:2+i,y:3,inventory:[],currency:{gold:1}})),
    scene:{title:'Таверна',location:'Митглайд',location_id,turn:1,cells:[]},
    mechanics:{positions},
  }})
  const players = {}
  for(const id of heroes) players[id] = (await addPlayer(server,admin,code,{heroIds:[id]})).client
  const talk = id => players[id].post('/api/campaigns/'+code+'/world-dialogue',{
    actor_id:id,resident_id:renata,message:'Чем проверить вес зерна?',idempotency_key:'ask-'+id,
  })
  const progress = async id => expectStatus(await players[id].get('/api/rooms/'+code)).state.stormberg_errands[errand_id]
  const ask = (resident_id,choice_id) => ({command_type:'AdvanceErrand',errand_id,resident_id,choice_id})
  const boat = haul_from => ({command_type:'MoveActor',world_walk:{version:1,haul_from}})
  const post = (actor_id,key,command) => sendCommand(players[actor_id],code,key,{actor_id,...command})
  const send = async (...args) => expectStatus(await post(...args))
  const act = async (resident,choice,id='runa') => (await send(id,choice,ask(resident,choice))).authoritative_state.stormberg_errands[errand_id]
  let n = 0
  const walk = (x,z,id='runa') => send(id,'step-'+(++n),{command_type:'MoveActor',world_walk:{version:1,path:[{x,z}]}})
  const portage = async reverse => {
    for(let i=1;i<=5;i++) {
      const t=reverse ? 1-i/5 : i/5
      await walk(870-33*t,752+42*t)
    }
  }
  for(const id of ['ida','runa'])assert.equal(expectStatus(await talk(id),409).code,'NPC_TOO_FAR')
  assert.equal(calls.length,0)
  await act(fema,'accept','mirta')
  assert.ok((await progress('leif')).choices.some(c=>c.id==='willow'))
  await act(miller,'willow','leif')
  await send('runa','leg-1',boat('upstream'))
  assert.equal((await post('runa','short',ask(lower,'exchange-cargo'))).body.code,'ERRAND_STEP_UNAVAILABLE')
  assert.equal((await post('runa','no-bill',boat('portage'))).body.code,'WAYBILL_REQUIRED')
  const bill=await act(lower,'willow-waybill')
  assert.deepEqual(bill.waybill,{measures:12,marks:3})
  assert.equal((await post('runa','no-walk',boat('portage'))).body.code,'FERRY_TOO_FAR')
  await portage(false)
  const arrival=(await send('runa','leg-2',boat('portage'))).authoritative_state
  assert.deepEqual(arrival.mechanics.positions.runa.world,{location_id,x:631,z:998})
  await server.restart()
  assert.equal((await send('runa','leg-2',boat('portage'))).idempotent_replay,true)
  assert.equal(expectStatus(await post('runa','leg-2',boat('willow')),409).code,'IDEMPOTENCY_CONFLICT')
  assert.equal((await post('ida','wall',ask(receiver,'willow-share'))).body.code,'ERRAND_OUT_OF_REACH')
  await walk(623,995)
  await walk(618,986.5)
  assert.deepEqual(expectStatus(await talk('runa')),{status:'ok',reply})
  assert.equal(calls.length,1)
  assert.match(calls[0].messages[1].content,/Рената/u)
  await act(receiver,'willow-contest')
  assert.equal((await post('runa','remote',ask(scales,'willow-three'))).body.code,'ERRAND_OUT_OF_REACH')
  await walk(612,991)
  await walk(606.5,990)
  const load=await act(scales,'willow-three')
  assert.equal(load.measures,12)
  assert.equal(load.outcome,'full')
  assert.equal((await post('runa','retry',ask(scales,'willow-two'))).body.code,'ERRAND_STEP_UNAVAILABLE')
  await walk(612,991)
  await walk(618,986.5)
  await act(receiver,'willow-load')
  await walk(623,995)
  await walk(631,998)
  await send('runa','leg-3',boat('willow'))
  await portage(true)
  await act(lower,'willow-transfer')
  await send('runa','leg-4',boat('downstream'))
  await walk(1065.35,735.3,'mirta')
  const receipt=await act(jost,'willow-receipt','mirta')
  assert.equal(receipt.receipt,'willow')
  await walk(1063.7,734.85,'mirta')
  const pay = ask(fema,'willow-redeem')
  await send('mirta','pay',{...pay,reward_cp:9999})
  await server.restart()
  assert.equal((await send('mirta','pay',pay)).idempotent_replay,true)
  assert.equal((await post('mirta','twice',pay)).body.code,'ERRAND_STEP_UNAVAILABLE')
  const done=await progress('runa')
  assert.equal(done.stage,13)
  assert.equal(done.done,true)
  const replay=await readJournal(server,code,{useSnapshots:false})
  assert.deepEqual(balance(replay.state),[250,100,100,100])
  assert.equal(replay.state.scene.location_id,location_id)
  assert.deepEqual(replay.events.filter(e=>e.payload?.errand_id===errand_id).map(e=>e.payload.stage),Array.from({length:13},(_,i)=>i+1))
})
