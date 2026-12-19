import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,next){
  if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts'
  return next(s,c)
}})
const {nearestSeat}=await import('./city-interactions.ts')
const {buildings,blocked,inside}=await import('./buildings.ts')
const {streets}=await import('./interiors-streets.ts')
const {furnish}=await import('./interiors-layout.ts')
const lots=streets()
const benches=lots.flat().filter(p=>p.info?.seat).map(p=>p.info.seat)
const hall=buildings.findIndex(b=>b.model==='Crown')

test('К каждой уличной скамье можно подойти, сесть и встать с той же стороны',()=>{
  assert(benches.length>1)
  for(const seat of benches){
    const c=Math.cos(seat.yaw),s=Math.sin(seat.yaw)
    assert([-1,1].some(sign=>{
      const x=seat.x+sign*s*.7,z=seat.z+sign*c*.7
      if(blocked(x,z)||inside(x,z))return false
      const pose=nearestSeat(seat,x,z)
      return pose && Math.hypot(pose.x-seat.x,pose.z-seat.z)<.001 &&
        Math.abs(Math.cos(pose.yaw-seat.yaw)-sign)<.001
    }),JSON.stringify(seat))
    assert.equal(nearestSeat(seat,seat.x+s*2,seat.z+c*2),null)
  }
})

test('Посадка следует за точкой подхода и не переносит героя через препятствие',()=>{
  const seat=lots[hall].find(p=>p.info?.seat).info.seat
  const pose=nearestSeat(seat,seat.x+.6,seat.z+.7)
  assert.equal(pose.x,seat.x+.6)
  assert.equal(pose.z,seat.z)
  const obstacle={x:seat.x+.6,z:seat.z+.47,rx:.5,rz:.15}
  assert.equal(nearestSeat({...seat,nearby:[obstacle]},seat.x+.6,seat.z+1),null)
})

test('У городской чаши доступен набор воды, у доски и журнала — разные страницы',()=>{
  const fountains=lots.flat().filter(p=>p.info?.fountain)
  assert.equal(fountains.length,1)
  const b=buildings[hall],p=fountains[0]
  assert.deepEqual([b.x+p.x,b.z+p.z],[1098.2,210.48])
  const entries=[lots[hall].find(p=>p.key==='detail_notice_board'),furnish(b).props.find(p=>p.info?.name==='Журнал прибытий')]
  for(const {info} of entries){
    assert.equal(info.action,'Читать')
    assert(info.pages.length>0)
    assert.equal(new Set([info.text,...info.pages]).size,info.pages.length+1)
  }
  assert(lots.flat().some(p=>p.key==='detail_sawhorse'&&p.info?.action==='Осмотреть'))
})
