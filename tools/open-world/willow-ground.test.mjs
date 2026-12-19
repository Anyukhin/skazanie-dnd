import { registerHooks } from 'node:module'
import test from 'node:test'
import assert from 'node:assert/strict'
registerHooks({resolve(s,c,next) {
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s += '.ts'
  return next(s,c)
}})
const { buildings, blocked, inside } = await import('./buildings.ts')
const { streets } = await import('./interiors-streets.ts')
const { places } = await import('./world.ts')
const { heightAt, waterAt } = await import('./terrain.ts')
const { landscape } = await import('./vegetation.ts')
const { lineClear } = await import('./navigation.ts')
const { fordId, willowTrail, fordGrassClearing } = await import('./willow-ground.ts')
const { furnish } = await import('./interiors-layout.ts')
const lots=streets(), forest=landscape(), homes=buildings.filter(b=>b.placeId===fordId)
const objects=homes.flatMap(b=>lots[buildings.indexOf(b)].map(p=>{
  const c=Math.cos(b.yaw), s=Math.sin(b.yaw), turned=(Math.round(b.yaw*2/Math.PI)+p.turn)%2
  return {x:b.x+c*p.x+s*p.z,z:b.z-s*p.x+c*p.z,w:turned?p.d:p.w,d:turned?p.w:p.d,p}
}))

test('Ивовый Брод продолжает мир за пределами сюжетных площадок, все четыре порога доступны',()=>{
  assert.equal(places.some(p=>p.id===fordId),false)
  assert.equal(homes.length,4)
  assert.deepEqual(buildings.slice(-4),homes)
  for(const b of homes) {
    const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
    for(const x of [-b.width/2,0,b.width/2]) for(const z of [-b.depth/2,0,b.depth/2]) {
      assert.ok(Math.abs(heightAt(b.x+x*c+z*s,b.z-x*s+z*c)+.045-b.y)<.01,b.name)
    }
    const point=d=>[b.x+(b.depth/2+d)*s,b.z+(b.depth/2+d)*c]
    assert.equal(inside(...point(-.65)),b)
    assert.equal(inside(...point(1.25)),undefined)
    assert.ok(lineClear(point(1.25),point(-.65),occupied),b.name)
    assert.ok(lineClear(point(-.65),point(1.25),occupied),b.name)
  }
})

function occupied(x,z) {
  return blocked(x,z,.32) || forest.blocked(x,z) || objects.some(o=>
    Math.hypot(Math.max(0,Math.abs(o.x-x)-o.w/2),Math.max(0,Math.abs(o.z-z)-o.d/2))<.32)
}

test('Грузы и посадки Брода не занимают зону высадки, рабочие места и соседние дворы',()=>{
  for(const [i,o] of objects.entries()) {
    assert.ok(o.p.relocated && !waterAt(o.x,o.z) && !forest.blocked(o.x,o.z),o.p.key)
    assert.ok(Math.hypot(o.x-631,o.z-998)>5+Math.hypot(o.w,o.d)/2,o.p.key)
    for(const t of objects.slice(i+1)) {
      assert.ok(Math.abs(o.x-t.x)>(o.w+t.w)/2 || Math.abs(o.z-t.z)>(o.d+t.d)/2,o.p.key+' / '+t.p.key)
    }
  }
  for(const b of homes) for(const person of furnish(b).cast.filter(p=>p.outside)) {
    const c=Math.cos(b.yaw), s=Math.sin(b.yaw)
    assert.ok(!occupied(b.x+c*person.x+s*person.z,b.z-s*person.x+c*person.z),person.info.name)
  }
})

test('От пристани к приёмщице, весам и обратно можно пройти по тропе в обе стороны',()=>{
  const routes=[
    [[631,998],[623,995],[612,991],[614,987],[618,986.5]],
    [[612,991],[606.5,990],[607.7,985],[605,985]],
    [[606.5,990],[606.5,991.15],[602,997.5]],
    [[623,995],[618.15,999.7],[618,1003]],
    [[870,752],[837,794]],
  ]
  for(const path of routes) for(const route of [path,path.toReversed()]) {
    for(let i=1;i<route.length;i++) {
      const a=route[i-1],b=route[i]
      assert.ok(lineClear(a,b,(x,z)=>occupied(x,z)||willowTrail(x,z)<=0),a+' → '+b)
    }
  }
  for(const [x,z] of [[834,794],[633,999]]) assert.ok(fordGrassClearing(x,z,.5))
})
