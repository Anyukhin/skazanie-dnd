import test from 'node:test'
import assert from 'node:assert/strict'
import { citySignal, meetingSnapshot, visibleCompanions } from '../src/party-meeting.ts'

test('Сбор ограничен знакомыми входами своего города и сроком с сервера', () => {
  const active = {id:'a',actor_id:'guest',building_id:'astohan-stormberg-palace-0',expires_in_ms:6000,answers:{hero:'coming'}}
  const list = [active,{...active,expires_in_ms:0},{...active,building_id:'unknown'},{...active,building_id:'astohan-mittlayd-shop-1'}]
  assert.deepEqual(meetingSnapshot(list,'astohan-stormberg',100),[{...active,expires:6100}])
  assert.deepEqual(meetingSnapshot(list,'other',100),[])
})

test('Ответ на приглашение не отправляет движения, координат или идентификатора инициатора',async t=>{
  const requests = []
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    requests.push({url,body:JSON.parse(init.body)})
    return Response.json({invitations:[]})
  })
  await citySignal('ROOM','hero',{action:'reply',id:'a',answer:'coming'},new AbortController().signal)
  assert.equal(requests.length,1)
  assert.equal(requests[0].url,'/api/campaigns/ROOM/presence/coordination')
  const {request_id,...body}=requests[0].body
  assert.ok(request_id)
  assert.deepEqual(body,{actor_id:'hero',action:'reply',id:'a',answer:'coming'})
})

test('Панель и 3D-маршрут не используют скрытую, чужую или устаревшую цель',()=>{
  const players=['self','visible','offline','missing','upstairs','away','visitor','departing','invalid'].map(id=>({id}))
  const world = {x:1,z:2,location_id:'city'}
  const positions = Object.fromEntries(players.map(p=>[p.id,{world}]))
  delete positions.missing
  positions.upstairs.world={...world,floor:1}
  positions.away.world={...world,location_id:'forest'}
  positions.invalid.world={...world,x:NaN}
  players[2].online=false
  const partyMemberIds=players.map(p=>p.id).filter(id=>id!=='visitor')
  const state={players,partyMemberIds,mechanics:{positions},scene:{location_id:'city'},awaiting_departure:['departing']}
  assert.deepEqual(visibleCompanions(state,'self',players),players.slice(1,3))
  delete positions.self
  assert.deepEqual(visibleCompanions(state,'self',players),[])
})
