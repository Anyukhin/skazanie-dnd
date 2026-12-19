import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(specifier,context,next) {
  if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) specifier += '.ts'
  return next(specifier,context)
}})
const {citadelBlocked}=await import('./citadel.ts')
const {heightAt}=await import('./terrain.ts')
const {lineClear}=await import('./navigation.ts')
const {buildings,blocked}=await import('./buildings.ts')
const {landscape}=await import('./vegetation.ts')
const {furnish}=await import('./interiors-layout.ts')
const {stormbergPaving}=await import('./terrain-paving.ts')
const forest=landscape()
const occupied=(x,z)=>blocked(x,z,.31)||forest.blocked(x,z)

test('Из Каменной слободы можно подняться через арку до двора стражи',()=>{
  const path=[[1045,216],[1045,183],[1004,183],[1004,128]]
  for (let i=1;i<path.length;i++) assert(lineClear(path[i-1],path[i],occupied))
  for (let z=182;z>=128;z--) {
    const rise=heightAt(1004,z)-heightAt(1004,z+1)
    assert(rise>=0 && rise<.5)
    assert(stormbergPaving(-100,z-216)>0)
  }
  assert(heightAt(1004,128)>heightAt(1045,216)+10)
  assert(occupied(1004,100))
  assert(!occupied(1004,118))
})

test('У всех ворот открыта середина и непроходимы обе опоры',()=>{
  for (const [x,z,dx,dz] of [[1004,138,1,0],[1024,215,0,1],[1104,292,1,0]]) {
    for (const side of [-1,1]) {
      assert(citadelBlocked(x+6*side*dx,z+6*side*dz,.31))
      assert(!occupied(x+3.4*side*dx,z+3.4*side*dz))
    }
  }
})

test('Дома слободы стоят на ровных площадках с доступными дверями и записями',()=>{
  const city=buildings.filter(b=>b.placeId==='astohan-stormberg')
  assert.equal(city[46].name,'Дом проводника')
  const houses=city.slice(47,56)
  assert.equal(houses.length,9)
  for (const b of houses) {
    for (const i of [-1,1]) for (const j of [-1,1]) {
      const dx=i*b.width/2,dz=j*b.depth/2
      const x=b.x+dx*Math.cos(b.yaw)+dz*Math.sin(b.yaw)
      const z=b.z-dx*Math.sin(b.yaw)+dz*Math.cos(b.yaw)
      assert(Math.abs(heightAt(x,z)-b.y)<.06,b.name)
      assert(!citadelBlocked(x,z,.31),b.name)
    }
    const front=b.depth/2+1.4
    assert(!occupied(b.x+front*Math.sin(b.yaw),b.z+front*Math.cos(b.yaw)),b.name)
    assert(furnish(b).props.some(p=>p.info?.action==='Читать'),b.name)
  }
})
