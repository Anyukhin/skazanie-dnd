import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c),importAttributes:{type:'json'}}
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const { buildings }=await import('./buildings.ts')
const { furnish }=await import('./interiors-layout.ts')
const { willowActivity, willowGreetings, willowOutfit }=await import('./willow-rooms.ts')
const { residentActor }=await import('./resident-actor.ts')
const { residentModelKey }=await import('../../src/resident-wardrobe.ts')
const { inside, blocked }=await import('./buildings.ts')
const rooms=buildings.filter(b=>b.placeId==='astohan-willow-ford')
const roster=rooms.flatMap(b=>furnish(b).cast.map((p,i)=>({b,p,id:b.id+'-resident-'+i})))

test('У жителей Брода есть костюм, занятие и четыре приветствия на постоянном месте',()=>{
  assert.equal(rooms.length,4)
  assert.equal(roster.length,5)
  const tasks=new Set()
  for(const {b,p,id} of roster){
    const actor=residentActor(id,p.info.name,willowOutfit(p))
    assert.ok(residentModelKey(actor),p.info.name)
    tasks.add(willowActivity(p).kind)
    const words=new Set()
    const original=structuredClone(p)
    for(const minute of [300,660,1080,1320,0]){
      willowGreetings([p],minute)
      words.add(p.info.text)
      assert.deepEqual({...p,info:{...p.info,text:original.info.text}},original)
    }
    assert.equal(words.size,4)
    const x=b.x+p.x*Math.cos(b.yaw)+p.z*Math.sin(b.yaw), z=b.z-p.x*Math.sin(b.yaw)+p.z*Math.cos(b.yaw)
    assert.equal(inside(x,z)?.id,p.outside?undefined:b.id)
    assert(!blocked(x,z,.32))
    if(p.outside){
      assert.equal(id,'astohan-willow-ford-hall-0-resident-0')
      assert.equal(p.info.name,'Рената, приёмщица')
      assert.deepEqual([x,z],[618,984])
    }
  }
  assert.equal(tasks.size,5)
})

test('Улики для перевеса и записи о разливе доступны без начала поручения',()=>{
  const texts=rooms.flatMap(b=>furnish(b).props.map(p=>[p.info?.text,...p.info?.pages??[]].join(' '))).join(' ')
  assert.match(texts,/три одинаковые зарубки.+печать Герда/)
  assert.match(texts,/Две зарубки.+солевар/)
  assert.match(texts,/четырьмя зарубками.+маслобойню/)
  assert.match(texts,/перевозчика размыло кладовую/)
  assert.doesNotMatch(texts,/серебряных|награда/)
})
