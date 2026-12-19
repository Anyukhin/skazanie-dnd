import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
registerHooks({resolve(s,c,n){if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts';return n(s,c)}})
const {landscape}=await import('./vegetation.ts')
const {treeDetail}=await import('./tree-detail.ts')
const {heightAt,waterAt,bridgeAt,roadDistance}=await import('./terrain.ts')
const {inside}=await import('./buildings.ts')
const {stormbergPaving}=await import('./terrain-paving.ts')
const {places}=await import('./world.ts')
const town=places.find(p=>p.id==='astohan-stormberg')
const forest=landscape()
const trees=forest.cells.flat().filter(p=>['oak','crown','pine'].includes(p.species))
const residents=JSON.parse(readFileSync(new URL('../../data/open-world-residents.json',import.meta.url))).residents
const paths=residents.filter(p=>p.location_id===town.id).map(p=>[p,...p.route,p])
const city=trees.filter(p=>Math.hypot(p.x-town.x,p.z-town.z)<town.radius)
const slope=trees.filter(p=>p.x>1167&&p.x<1250&&p.z>=226&&p.z<278)
assert(city.length>=90 && slope.length>=45,'Потеряны городские аллеи или роща к югу от гавани')
for(const p of [...city,...slope]){
  assert(!inside(p.x,p.z)&&!waterAt(p.x,p.z)&&!bridgeAt(p.x,p.z))
  assert(roadDistance(p.x,p.z)>2.8)
  assert(stormbergPaving(p.x-town.x,p.z-town.z)<0)
  for(const path of paths)for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],x=b.x-a.x,z=b.z-a.z
    const t=Math.max(0,Math.min(1,((p.x-a.x)*x+(p.z-a.z)*z)/(x*x+z*z||1)))
    // Проверяем ближайшую к стволу точку отрезка той же функцией,
    // которая ограничивает шаг персонажа и учитывает его радиус.
    assert(!forest.blocked(a.x+t*x,a.z+t*z),'Ствол на пути жителя '+path[0].name)
  }
}
const eye=new Vector3(1202,heightAt(1202,186)+1.6,186)
const model=treeDetail()
const pick=(plants,at,q=1)=>{
 const full=[],far=[]
 for(const p of plants)if(!model.add(p,at,q))far.push(p)
 model.flush(q,p=>full.push(p),p=>far.push(p))
 assert.equal(full.length+far.length,plants.length)
 return full
}
const visible=pick(trees,eye)
assert(visible.some(p=>slope.includes(p)))
const p={...trees[0],x:0,y:0,z:0,height:8,rank:0}
const camera=d=>new Vector3(0,4,d)
assert.equal(pick([p],camera(180)).length,1)
assert.equal(pick([p],camera(200)).length,1,'Мелкие движения камеры не должны менять модель')
assert.equal(pick([p],camera(220)).length,0)
assert.equal(pick([p],camera(200)).length,0)
assert.equal(pick([p],camera(220),1.6).length,1)
console.log('Деревья в городе',city.length,'на склоне',slope.length,'объёмных у причала',visible.length)
