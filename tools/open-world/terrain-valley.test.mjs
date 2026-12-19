import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'

const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier.endsWith('.json'))return {...next(specifier,context),importAttributes:{type:'json'}}
  if(specifier.startsWith('.')&&!specifier.split('/').pop().includes('.'))specifier+='.ts'
  return next(specifier,context)
}})
const {heightAt,plantingHeight,waterAt,roadDistance}=await import('./terrain.ts')
hooks.deregister()

test('Перед пристанью и ниже по течению русло сужается без резких углов',()=>{
  const c=Math.cos(.41),s=Math.sin(.41)
  const wet=(u,n)=>waterAt(1037+c*u-s*n,656-s*u-c*n)
  let previous
  for(let u=-128;u<=82;u+=2){
    let shore=0
    while(shore<90&&wet(u,shore))shore+=.25
    assert.ok(shore>=18&&shore<60,'Сечение '+u)
    if(previous!==undefined)assert.ok(Math.abs(shore-previous)<=2,'Уступ берега у '+u)
    previous=shore
  }
  assert.ok(wet(-80,35)&&wet(76,38),'Оба подхода к переправе остаются широкими')
  assert.ok(wet(0,53)&&!wet(0,56),'Сохранена кромка северной пристани')
})

test('Оба притока сохраняют воду, южный берег и тракт остаются на прежней высоте',()=>{
  for(let z=510;z<=716;z+=2)for(let x=866;x<=1150;x+=2){
    const original=plantingHeight(x,z)
    const road=roadDistance(x,z)
    if(road<3)continue
    const actual=heightAt(x,z)
    assert.ok(Number.isFinite(actual)&&actual<=original)
    if(original<=0)assert.ok(waterAt(x,z))
    if(road<=10||(x-1037)*Math.sin(.41)+(z-656)*Math.cos(.41)>=0)assert.equal(actual,original)
  }
})
