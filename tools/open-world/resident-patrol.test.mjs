import test from 'node:test'
import assert from 'node:assert/strict'
import { patrol, patrolClock, patrolStep } from './resident-patrol.ts'
import catalog from '../../data/open-world-residents.json' with {type:'json'}

test('Патруль стоит на моменте заявки и возвращается на маршрут после ответа',()=>{
  const b={id:'house',x:0,z:0,yaw:0}
  const p={route:[[0,0,0,0],[12,0,0,0]]}
  const path=patrol(b,p,0)
  const start=path.period*1000000-path.offset+2000
  const end=start+path.period*20+1000
  const clock=patrolClock()
  assert.equal(patrolStep(p,path,start),true)
  const x=p.x
  clock.sync(start,start+40)
  for(const now of [start+100,end-20]){
    clock.sync(start,now)
    assert.equal(patrolStep(p,path,clock.read(now)),false)
    assert.equal(p.x,x)
  }
  clock.sync(undefined,end)
  patrolStep(p,path,clock.read(end))
  assert.equal(p.x,x)
  clock.sync(undefined,end+120)
  patrolStep(p,path,clock.read(end+325))
  const next={...p}
  patrolStep(next,path,end+325)
  assert.ok(p.x>x&&p.x<next.x)
  assert.equal(clock.read(end+700),end+700)
  clock.sync(end+800,end+850)
  assert.equal(patrolStep(p,path,clock.read(end+1000)),false)
})

test('Сервер и прогулка видят один и тот же участок маршрута в обе стороны',()=>{
  const b={id:'astohan-stormberg-house-54',x:0,z:0,yaw:0}
  const record=catalog.residents.find(p=>p.id===b.id+'-resident-0')
  const p={route:record.route.map(({x,z},i)=>[x,z,record.pause_ms[i]/1000,0])}
  const path=patrol(b,p,0)
  for(const [t,z] of [[1800000003000,167.4165547173711],[1800000009000,162.16368709310737]]) {
    assert.equal(patrolStep(p,path,t),true)
    assert.ok(Math.abs(p.z-z)<1e-8)
    assert.equal(p.x,1002)
  }
  assert.equal(patrolStep(p,path,path.period*1000000-path.offset),false)
  assert.equal(p.z,174)
})
