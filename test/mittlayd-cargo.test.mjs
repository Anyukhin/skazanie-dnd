import assert from 'node:assert/strict'
import test from 'node:test'
import { addPlayer, createCampaign, expectStatus, sendCommand, setupAdmin, startTestServer } from './kit/http.mjs'
import { readJournal } from './kit/journal.mjs'
import { runnerTimeout } from './shared-runner-timeout.mjs'

const location_id = 'astohan-mittlayd'
const errand_id = 'last-milling'
const code = 'MITT-CARGO'
const heroes = ['mirta', 'leif', 'runa', 'ida']
const pier = { x: 1035, z: 675 }
const lower = { x: 870, z: 752 }
const balance = state => state.players.map(({currency: {platinum=0, gold=0, silver=0, copper=0}}) =>
  platinum*1000 + gold*100 + silver*10 + copper)

test('Дальний рейс. Рожь на Низовую пристань, мука Йосту, награда один раз и возвращение спутника', { timeout: runnerTimeout(120_000) }, async t => {
  const server = await startTestServer(t, { storagePrefix: 'skazanie-grain-' })
  const {client: admin} = await setupAdmin(server)
  const points = [{x:1063.7, z:734.85}, {x:1046.8, z:742.2}, pier, pier]
  const positions = Object.fromEntries(heroes.map((id,i) => [id, { x:2+i, y:3, world:{location_id, ...points[i]} }]))
  await createCampaign(admin, {code, state: {
    sessionCode: code, partyMemberIds: heroes, activePlayerId: heroes[0], engine_mode: 'enforce',
    campaignConcept: {campaign_mode: 'adventure', arc: {version:'skazanie:scenario-arc-v1', scenario_id:'astohan-dragon-hunt', scenario_version:1}},
    players: heroes.map((id,i) => ({id, character:id, hp:20, maxHp:20, speed:30, x:2+i, y:3, inventory:[], currency:{gold:1}})),
    scene:{title:'Таверна', location:'Митглайд', location_id, turn:1, cells:[]},
    mechanics:{positions},
  }})
  const participants = []
  for (const id of heroes) participants.push((await addPlayer(server, admin, code, {heroIds:[id]})).client)
  const [first, miller, second, companion] = participants
  const state = async client => expectStatus(await client.get('/api/rooms/' + code)).state
  const progress = async client => (await state(client)).stormberg_errands[errand_id]
  const ask = (actor_id, resident_id, choice_id) => ({command_type:'AdvanceErrand',actor_id,errand_id,resident_id,choice_id})
  const boat = (actor_id, haul_from) => ({ command_type:'MoveActor',actor_id,world_walk:{version:1,haul_from} })
  const send = async (client,key,command) => expectStatus(await sendCommand(client,code,key,command))
  const fema = location_id+'-tavern-0-resident-0', jost = location_id+'-tavern-0-resident-1'
  const out = boat('runa','upstream'), back = boat('runa','downstream')
  const exchange = ask('runa','mittlayd-lower-wharf','exchange-cargo')
  const collect = ask('mirta',jost,'collect-cargo'), redeem = ask('mirta',fema,'redeem-cargo')
  assert.equal((await sendCommand(second,code,'early',out)).body.code,'HAUL_NOT_BOOKED')
  await send(first,'accept',ask('mirta',fema,'accept'))
  assert.ok((await progress(second)).choices.some(c=>c.id==='cargo'))
  await send(miller,'book',ask('leif',location_id+'-shop-1-resident-0','cargo'))
  assert.equal((await progress(first)).route,'cargo')
  assert.equal((await sendCommand(first,code,'foreign',out)).body.code,'ACTOR_FORBIDDEN')
  assert.equal((await sendCommand(miller,code,'far',boat('leif','upstream'))).body.code,'FERRY_TOO_FAR')
  assert.equal((await sendCommand(second,code,'spoof',{...out,world_walk:{...out.world_walk,x:0,z:0}})).body.code,'INVALID_WORLD_WALK')
  const reached = (await send(second,'out',out)).authoritative_state
  assert.deepEqual(reached.mechanics.positions.runa.world,{location_id,...lower})
  assert.equal(reached.stormberg_errands[errand_id].stage,3)
  await server.restart()
  assert.equal((await send(second,'out',out)).idempotent_replay,true)
  assert.equal(expectStatus(await sendCommand(second,code,'out',back),409).code,'IDEMPOTENCY_CONFLICT')
  await send(second,'empty',back)
  assert.equal((await progress(first)).stage,3)
  assert.equal((await sendCommand(second,code,'remote',exchange)).body.code,'ERRAND_OUT_OF_REACH')
  await send(second,'out-again',out)
  await send(companion,'companion',boat('ida','upstream'))
  assert.equal((await progress(second)).choices[0].id,'exchange-cargo')
  await send(second,'exchange',exchange)
  assert.equal((await progress(first)).stage,4)
  assert.equal((await sendCommand(second,code,'again',exchange)).body.code,'ERRAND_STEP_UNAVAILABLE')
  await send(second,'return',back)
  assert.equal((await progress(first)).stage,5)
  const walk = (x,z) => ({command_type:'MoveActor',actor_id:'mirta',world_walk:{version:1,path:[{x,z}]}})
  await send(first,'to-jost',walk(1065.35,735.3))
  await send(first,'receipt',collect)
  assert.equal((await progress(second)).receipt,'cargo')
  await send(first,'to-fema',walk(1063.7,734.85))
  await send(first,'pay',{...redeem,reward_cp:9999})
  assert.equal((await progress(second)).done,true)
  await server.restart()
  assert.equal((await send(first,'pay',redeem)).idempotent_replay,true)
  assert.equal((await sendCommand(first,code,'duplicate',redeem)).body.code,'ERRAND_STEP_UNAVAILABLE')
  await send(companion,'rescue',boat('ida','downstream'))
  const journal = await readJournal(server, code, {useSnapshots:false})
  assert.deepEqual(balance(journal.state),[180,100,100,100])
  for (const id of ['runa','ida']) assert.deepEqual(journal.state.mechanics.positions[id].world,{location_id,...pier})
  assert.equal(journal.state.scene.location_id,location_id)
  assert.equal(journal.state.stormberg_errands[errand_id].stage,7)
  assert.deepEqual(journal.events.filter(e=>e.payload?.errand_id===errand_id).map(e=>e.payload.stage),[1,2,3,4,5,6,7])
})
