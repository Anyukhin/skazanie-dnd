import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c), importAttributes:{type:'json'}}
  if (s.startsWith('.') && !s.endsWith('.ts') && !s.endsWith('.js')) s+='.ts'
  return next(s,c)
}})
const {roadInReach,roadPath,roadTarget}=await import('./road-path.ts')
const {worldOffset,worldDelta}=await import('./navigation.ts')
const {places}=await import('./world.ts')
const sites=[[980.36,186.50],[1017.55,343.73],[1229.94,667.74],[999.21,561.57],[806.29,567.15]]

test('Дорожная встреча доступна в трёх метрах, после развязки остаётся только запись',()=>{
  for(const [x,z] of sites){
    const event={id:'a',site:{x,z},stage:'start'}
    assert.equal(roadInReach([event],...worldOffset(x,z,2.999,0)),event)
    assert.equal(roadInReach([event],...worldOffset(x,z,3.001,0)),undefined)
    assert.equal(roadInReach([{...event,stage:'done'}],x,z),undefined)
    assert.equal(roadInReach([],x,z),undefined)
  }
})

test('У каждой открытой встречи маршрут заканчивается на месте, не срезая дорогу через лес',()=>{
  for(const [x,z] of sites){
    const target=roadTarget({id:'s',site:{x,z},title:'Стоянка',text:'Цель'})
    assert.equal(target.id,'road-s')
    for(const place of places){
      let prev=[place.x,place.z]
      const path=roadPath(prev,target)
      assert.deepEqual(path.at(-1),[x,z])
      for(const point of path){
        const dist=Math.hypot(...worldDelta(...prev,...point))
        assert.ok(dist<35,place.name+' → '+[x,z]+' пропуск от '+prev+' до '+point)
        prev=point
      }
    }
  }
})
