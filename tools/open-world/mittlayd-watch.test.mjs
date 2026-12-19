import {registerHooks} from 'node:module'
import {test} from 'node:test'
import assert from 'node:assert/strict'
registerHooks({resolve(s,c,next){
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const {buildings,blocked,inside}=await import('./buildings.ts')
const {furnish}=await import('./interiors-layout.ts')
const {landscape}=await import('./vegetation.ts')
const {roadDistance,waterAt}=await import('./terrain.ts')
const {walkStreet}=await import('./street-life.ts')
const {residentActor}=await import('./resident-actor.ts')
const {residentHours}=await import('./resident-schedule.ts')
const {mittlaydWorking,mittlaydGreetings,mittlaydCall,mittlaydStreetActivity}=await import('./mittlayd-life.ts')
const {isMittlaydWatch}=await import('./mittlayd-watch.ts')

test('Дозорный каждого въезда ходит по свободной обочине и доступен для разговора в обе смены',()=>{
  const trees=landscape()
  const entrances=new Set(),uniforms=new Set(),names=new Set()
  for (const b of buildings.filter(b=>b.placeId==='astohan-mittlayd')) {
    const {cast}=furnish(b)
    cast.forEach((p,i)=>{
      if (!isMittlaydWatch(p.role)) return
      const id=b.id+'-resident-'+i
      assert.equal(residentHours(b,p,i),undefined)
      assert(p.outside && p.info.action==='Говорить')
      const actor=residentActor(id,p.info.name,p.role)
      assert.notEqual(actor.archetype,p.role)
      uniforms.add(actor.archetype)
      names.add(p.info.name)
      const lines=new Set()
      for (const minute of [0,360,780,1160]) {
        assert(mittlaydWorking(p,minute))
        assert.equal(mittlaydStreetActivity(p).kind,'patrol')
        assert.equal(mittlaydCall(b.name,p,minute),undefined)
        mittlaydGreetings(b.name,[p],minute)
        lines.add(p.info.text)
      }
      assert.equal(lines.size,4)
      const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
      const phases=new Set()
      for (let t=0;t<27;t+=.1) {
        phases.add(walkStreet(p,t))
        const x=b.x+p.x*c+p.z*s,z=b.z-p.x*s+p.z*c
        const d=roadDistance(x,z)
        assert(d>3 && d<4, id)
        assert(Math.hypot(x-1064,z-755)<41, id)
        entrances.add(x<1064?'west':z<755?'north-east':'south-east')
        assert(!inside(x,z)&&!blocked(x,z,.65)&&!trees.blocked(x,z)&&!waterAt(x,z),id)
        // Подступ к посту со стороны проезжей части в пределах радиуса E.
        const offsets=[[1,0],[-1,0],[0,1],[0,-1]]
        assert(offsets.some(([u,v])=>roadDistance(x+u,z+v)<d-.5 &&
          !blocked(x+u,z+v,.35)&&!trees.blocked(x+u,z+v)&&!waterAt(x+u,z+v)),id)
      }
      assert.equal(phases.size,2)
    })
  }
  assert.equal(names.size,3)
  assert.equal(uniforms.size,3)
  assert.equal(entrances.size,3)
})
