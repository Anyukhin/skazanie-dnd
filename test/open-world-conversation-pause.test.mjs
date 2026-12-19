import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {patrol,patrolStep,residentClocks} from '../tools/open-world/resident-patrol.ts'
import {beginStreetTalk} from '../tools/open-world/street-talk-session.ts'

const people=JSON.parse(readFileSync(new URL('../data/open-world-residents.json',import.meta.url))).residents
const resident=people.find(p=>p.name==='Печатница Хельга')
const id=resident.id
const route=resident.route.map(({x,z},i)=>[x,z,resident.pause_ms[i]/1000,0])
const path=patrol({id:resident.building_id,x:0,z:0,yaw:0},{route},Number(id.split('-').at(-1)))
const base=Date.parse('2026-12-19T13:00:00Z')
const heldAt=base-(base+path.offset)%path.period+path.legs[0].rest+350
const pause={id,heldAt,expiresAt:heldAt+75000}
function distance(stamp){
  const guest={x:0,z:0,yaw:0}
  patrolStep(guest,path,stamp)
  return Math.hypot(guest.x-1107.27,guest.z-203.45)
}

test('Хельга в начале шага остаётся рядом, пока игрок читает. Уход после разговора виден обоим',()=>{
  const clocks=residentClocks()
  clocks.sync([pause],heldAt)
  const now=heldAt+1000
  assert.ok(distance(now)>3)
  assert.ok(distance(clocks.read(id,now))<2.6)
  assert.equal(clocks.read('другой',now),now)
  clocks.sync([],now)
  assert.equal(distance(clocks.read(id,now)),distance(heldAt))
  assert.equal(clocks.read(id,now+700),now+700)
})

test('Нет вечной остановки при потере связи. Боевая пауза имеет приоритет',()=>{
  const clocks=residentClocks()
  clocks.sync([pause],heldAt)
  const fight={held:heldAt+450,fraction:0}
  assert.deepEqual(clocks.read(id,fight),fight)
  assert.equal(clocks.read(id,pause.expiresAt+900),pause.expiresAt+900)
  clocks.sync([pause],heldAt)
  clocks.clear()
  assert.equal(clocks.read(id,heldAt+33),heldAt+33)
})

function setup(request,walk=async()=>{}){
  const calls=[]
  const session=beginStreetTalk({
    campaign:'CITY',actor:'runa',id,now:()=>heldAt,waitForWalk:walk,
    expired:()=>assert.fail('слишком раннее закрытие'),
    request:async(url,init)=>{
      const body=JSON.parse(init.body)
      calls.push({url,body,keepalive:init.keepalive})
      return request(body.action)
    },
  })
  return {calls,session}
}

test('Открываем беседу после подхода, закрываем тем же ключом без второй команды',async()=>{
  const {session,calls}=setup(()=>Response.json(pause))
  await session.ready
  assert.equal(calls.length,1)
  session.close()
  session.close()
  assert.deepEqual(calls.map(c=>c.body.action),['begin','end'])
  assert.equal(calls[0].body.idempotency_key,calls[1].body.idempotency_key)
  assert.equal(calls[1].keepalive,true)
  assert.equal(calls[0].body.resident_id,id)
  assert.equal(calls[0].url,'/api/campaigns/CITY/world-dialogue')
})

test('Отмена во время подхода не начинает беседу. Запоздалое открытие завершается',async()=>{
  const early=setup(()=>assert.fail())
  early.session.close()
  await early.session.ready
  assert.deepEqual(early.calls,[])
  let resolve
  const {session,calls}=setup(()=>new Promise(r=>{resolve=r}))
  await Promise.resolve()
  session.close()
  resolve(Response.json(pause))
  await session.ready
  assert.equal(calls.at(-1).body.action,'end')
})

test('Чужую беседу не открываем и не закрываем',async()=>{
  const {session,calls}=setup(()=>Response.json({error:{code:'NPC_BUSY'}},{status:409}))
  await assert.rejects(session.ready,/занят/)
  session.close()
  assert.equal(calls.length,1)
})

test('Подтверждённая реплика продлевает срок. Закрытая беседа не продлевается',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let expired=0,now=heldAt
  const actions=[]
  const session=beginStreetTalk({
    campaign:'CITY',actor:'runa',id,now:()=>now,waitForWalk:async()=>{},
    expired(){expired++},
    request:async(_,init)=>{actions.push(JSON.parse(init.body).action);return Response.json(pause)},
  })
  await session.ready
  now+=60000
  t.mock.timers.tick(60000)
  session.renew({...pause,expiresAt:now+75000})
  t.mock.timers.tick(15000)
  assert.equal(expired,0)
  t.mock.timers.tick(60001)
  assert.equal(expired,1)
  session.renew({...pause,expiresAt:now+150000})
  t.mock.timers.tick(150000)
  assert.equal(expired,1)
  assert.deepEqual(actions,['begin','end'])
})

test('Прогрев 3D не смещает серверные часы к прошлой остановке Хельги',async()=>{
  const {clockSample}=await import('../tools/open-world/resident-patrol.ts')
  const now=1797690863098
  const stamp=now-4000
  const start=stamp-10
  // Первый ответ уже пришёл, но главный поток был занят прогревом 4 секунды.
  const skew=clockSample(stamp,start,now,{requestStart:1,responseStart:19},start)
  assert.equal(skew,0)
  assert.equal(clockSample(stamp,start,now,undefined,0),undefined)
  const guest={x:0,z:0,yaw:0}
  const distance=at=>{
    patrolStep(guest,path,at)
    return Math.hypot(guest.x-1106.8471747151714,guest.z-202.9517354699243)
  }
  assert.ok(distance(now+stamp-(start+now)/2)<2.6)
  assert.ok(distance(now+skew)>3)
})

test('Ушедшего за время последнего шага не останавливаем устаревшей командой',async()=>{
  const session=beginStreetTalk({campaign:'CITY',actor:'runa',id,now:()=>heldAt,waitForWalk:async()=>{},
    nearby:()=>false,expired:()=>assert.fail(),request:()=>assert.fail('Недоступная цель')})
  await assert.rejects(session.ready,e=>e.code==='NPC_TOO_FAR')
})
