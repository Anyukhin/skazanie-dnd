import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sunlight,lightingClock,nightLight,amberLight} from './daylight.ts'

test('Ночь совпадает с часами кампании, солнце меняется плавно даже на границе суток',()=>{
  let prev=sunlight(0)
  for(let m=1;m<=1440;m++){
    const current=sunlight(m/60)
    for(const k of ['night','amber']){
      assert.ok(current[k]>=0&&current[k]<=1)
      assert.ok(Math.abs(current[k]-prev[k])<.02)
    }
    prev=current
  }
  assert.equal(sunlight(22).night,1)
  assert.equal(sunlight(5).night,1)
  assert.equal(sunlight(12).night,0)
  assert.ok(sunlight(19.5).amber>.95)
})
test('Предпросмотр не подменяет часы партии, возврат к авто использует последнее серверное время',()=>{
  const game=lightingClock(true,'night')
  assert.equal(game.mode(),'auto')
  game.advance(0,0,0)
  assert.equal(nightLight.value,0)
  game.advance(10,0,14*60)
  assert.equal(nightLight.value,1)
  game.next();game.next()
  game.advance(10,0,14*60)
  assert.equal(game.minuteOfDay(14*60),1320)
  assert.ok(amberLight.value>.1)
  game.next();game.next();game.next()
  assert.equal(game.mode(),'auto')
  game.advance(10,0,24*60)
  assert.equal(nightLight.value,0)
})
test('В образце есть смена суток и фиксированные ракурсы с одинаковым светом',()=>{
  const clock=lightingClock(false,null)
  clock.advance(0,0,0)
  assert.equal(nightLight.value,0)
  clock.advance(10,600,0)
  assert.equal(clock.minuteOfDay(0),1380)
  assert.equal(nightLight.value,1)
  lightingClock(false,'day').advance(0,600,0)
  assert.equal(nightLight.value,0)
})
