import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next){
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const { buildings }=await import('./buildings.ts')
const { furnish }=await import('./interiors-layout.ts')
const { streetCast }=await import('./interiors-streets.ts')
const { eveningCast, residentHours, onDuty }=await import('./resident-schedule.ts')
const room=buildings.find(b=>b.id==='astohan-stormberg-tavern-3')
const { props,cast }=furnish(room)
cast.push(...streetCast(room))
cast.push(...eveningCast(room,cast))
const floor=props.filter(p=>p.y===0)
const rx=p=>(p.turn%2?p.d:p.w)/2
const rz=p=>(p.turn%2?p.w:p.d)/2

test('«Медный якорь» сохраняет хозяйку, адреса и оба проёма служебных комнат',()=>{
  assert.equal(cast[0].info.shop,room.id)
  assert.deepEqual([cast[0].x,cast[0].z],[-1.35,-3.31])
  assert.deepEqual(cast.slice(6).map(p=>p.info.name),[
    'Скрипачка Мира','Боцман Эгиль','Служанка Лисбет','Картограф Реми','Шкипер Нанна','Костяшник Оттар',
  ])
  const blocked=(x,z)=>floor.some(p=>Math.abs(p.x-x)<rx(p)&&Math.abs(p.z-z)<rz(p))
  for (const [x,z] of [[1.4,-1.35],[2.9,-1.35],[3.98,-3.35],[3.98,-2.03]]) assert(blocked(x,z))
  for (const [x,z] of [[1.6,-1.35],[2.7,-1.35],[3.98,-3.15],[3.98,-2.23]]) assert(!blocked(x,z))
  for (const b of buildings.filter(b=>b.kind==='tavern'&&b!==room)) {
    assert(!furnish(b).props.some(p=>p.key.startsWith('copper_')))
  }
})

test('У мебели есть опора, предметы над проходами оставляют место для головы',()=>{
  for (const [i,p] of props.entries()) {
    if (p.y===0) assert(p.relocated,p.key)
    else if (p.y<2.1) assert(props.some(q=>
      Math.abs(p.x-q.x)<=rx(q) && Math.abs(p.z-q.z)<=rz(q) && Math.abs(q.y+q.h-p.y)<.001
    ),p.key)
    for (const q of props.slice(i+1)) {
      assert(Math.min(rx(p)+rx(q)-Math.abs(p.x-q.x),rz(p)+rz(q)-Math.abs(p.z-q.z),
        Math.min(p.y+p.h,q.y+q.h)-Math.max(p.y,q.y))<.002,p.key+' и '+q.key)
    }
  }
})

for (const minute of [780,1140]) test('От входа доступны лестница, стойка, кухня и кладовая в '+minute+' минут',()=>{
  const people=cast.filter((p,i)=>!p.outside&&onDuty(residentHours(room,p,i),minute))
  const points=new Map([['лестница',[-4.55,3.7]],['за стойкой',[-.35,-3.25]],['подход к Матильде',[-.65,-1.24]],
    ['кухня',[2.28,-2.7]],['кладовая',[4.69,-2.75]],['камин',[3.97,2.77]]])
  const visited=new Set(), queue=[[0,42]]
  for (const [i,j] of queue) {
    const key=i+','+j,x=i/10,z=j/10
    if (visited.has(key)||Math.abs(x)>5.22||Math.abs(z)>4.22) continue
    visited.add(key)
    if (x< -3.44 && z<3.29) continue
    if (floor.some(p=>Math.hypot(Math.max(0,Math.abs(p.x-x)-rx(p)),Math.max(0,Math.abs(p.z-z)-rz(p)))<.29)) continue
    if (people.some(p=>Math.hypot(p.x-x,p.z-z)<.61)) continue
    for (const [label,[u,v]] of points) if (Math.hypot(x-u,z-v)<.18) points.delete(label)
    if (!points.size) break
    queue.push([i-1,j],[i+1,j],[i,j-1],[i,j+1])
  }
  assert.deepEqual([...points.keys()],[])
})
