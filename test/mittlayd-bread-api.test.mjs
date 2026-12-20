import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const location_id = 'astohan-mittlayd'
const miller = location_id + '-shop-1-resident-0'
const fema = location_id + '-tavern-0-resident-0'
const errand_id = 'mill-bread'
const heroes = ['runa', 'leif']
const points = [[1063.7,734.85], [1044.4,743.6]]
const cp = ({currency: {platinum=0, gold=0, silver=0, copper=0}}) =>
  platinum*1000 + gold*100 + silver*10 + copper

test('Хлеб для переправы. Общая партия зерна, перезапуск, выдача денег или пайка ровно один раз', {timeout:runnerTimeout(150_000)}, async t => {
  const server = await startTestServer(t)
  const {client:admin} = await setupAdmin(server)
  for (const buy of [false,true]) {
    const code = buy ? 'BREAD-BUY' : 'BREAD-PAY'
    const positions = Object.fromEntries(heroes.map((id,i) => [id, {
      x:i+2,y:3,world:{location_id,x:points[i][0],z:points[i][1]},
    }]))
    await createCampaign(admin, {code,state:{
      sessionCode:code, partyMemberIds:heroes, activePlayerId:heroes[0], engine_mode:'enforce',
      campaignConcept:{campaign_mode:'adventure',arc:{version:'skazanie:scenario-arc-v1',scenario_id:'astohan-dragon-hunt',scenario_version:1}},
      players:heroes.map((id,i)=>({id,character:id,hp:20,maxHp:20,x:i+2,y:3,inventory:[],currency:{silver:buy || i ? 1 : 0}})),
      scene:{title:'Мельница',location:'Митглайд',location_id,turn:1,cells:[]},mechanics:{positions},
    }})
    const kitchen = (await addPlayer(server,admin,code,{heroIds:heroes.slice(0,1)})).client
    const mill = (await addPlayer(server,admin,code,{heroIds:heroes.slice(1)})).client
    const room = async client => expectStatus(await client.get('/api/rooms/'+code)).state.stormberg_errands
    const command = (i,choice_id) => ({command_type:'AdvanceErrand',actor_id:heroes[i],resident_id:i ? miller : fema,errand_id,choice_id})
    const take = command(1,'take-grain')
    const grind = command(1,'grind')
    const bake = command(0,'bake')
    const pay = command(0,'deliver')
    const purchase = command(0,'buy-bread')
    assert.equal((await sendCommand(kitchen,code,'foreign',take)).body.code,'ACTOR_FORBIDDEN')
    assert.equal((await sendCommand(kitchen,code,'skip',bake)).body.code,'ERRAND_STEP_UNAVAILABLE')
    expectStatus(await sendCommand(kitchen,code,'old',{...bake,errand_id:'last-milling',choice_id:'accept'}))
    assert.equal((await room(mill))['last-milling'].resident_id,miller)
    expectStatus(await sendCommand(mill,code,'take',take))
    assert.deepEqual((await room(kitchen))[errand_id].goods,{grain:1,flour:0,bread:0})
    assert.equal((await sendCommand(kitchen,code,'far',{...grind,actor_id:heroes[0]})).body.code,'ERRAND_OUT_OF_REACH')
    if (buy) expectStatus(await sendCommand(mill,code,'walk',{command_type:'MoveActor',actor_id:heroes[1],world_walk:{version:1,path:[{x:1042.732,z:744.379}]}}))
    expectStatus(await sendCommand(mill,code,'grind',grind))
    await server.restart()
    assert.deepEqual((await room(kitchen))[errand_id].goods,{grain:0,flour:1,bread:0})
    assert.equal(expectStatus(await sendCommand(mill,code,'grind',grind)).idempotent_replay,true)
    expectStatus(await sendCommand(kitchen,code,'bake',bake))
    assert.deepEqual((await room(mill))[errand_id].goods,{grain:0,flour:0,bread:1})
    if (!buy) assert.equal((await sendCommand(kitchen,code,'poor',purchase)).body.code,'ERRAND_FUNDS_REQUIRED')
    const final = buy ? purchase : pay
    expectStatus(await sendCommand(kitchen,code,'finish',{...final,price_cp:0,reward_cp:9999,item:{quantity:77}}))
    assert.equal(expectStatus(await sendCommand(kitchen,code,'finish',final)).idempotent_replay,true)
    assert.equal((await sendCommand(kitchen,code,'repeat',buy ? pay : purchase)).body.code,'ERRAND_STEP_UNAVAILABLE')
    const record = (await room(mill))[errand_id]
    assert.equal(record.done,true)
    assert.deepEqual(record.goods,{grain:0,flour:0,bread:0})
    const {state} = await readJournal(server,code,{useSnapshots:false})
    assert.equal(state.stormberg_errands['last-milling'].stage,1)
    assert.deepEqual(state.players.map(cp),[buy ? 0 : 50,10])
    assert.deepEqual(state.players[0].inventory.map(i=>[i.catalog_id,i.quantity]),buy ? [['srd_5_2_1:rations-one-day',1]] : [])
    assert.deepEqual((await readJournal(server,code)).state.players,state.players)
  }
})
