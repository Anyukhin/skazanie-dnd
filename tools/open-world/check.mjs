import {registerHooks} from 'node:module'
registerHooks({resolve(s,c,n){if (s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts';return n(s,c)}})
const {toWorld,toAtlas}=await import('./world-space.ts')
const {buildings,blocked,inside}=await import('./buildings.ts')
const {facadeName}=await import('./facades.ts')
const {places}=await import('./world.ts')
import {readFileSync} from 'node:fs'
import {Scene, Vector3} from 'three'
import assert from 'node:assert/strict'
// Геометрию проверяем без браузера. Текстуры и освещение проверяет визуальный маршрут.
globalThis.self=globalThis
globalThis.createImageBitmap=async()=>({width:4,height:4,close(){}})
globalThis.ProgressEvent=class{}
const nativeFetch=globalThis.fetch
globalThis.fetch=async req=>{
 const url=new URL(req.url??req)
 if(url.protocol==='blob:')return nativeFetch(req)
 assert.equal(url.protocol,'file:')
 return new Response(readFileSync(url))
}
const {streets}=await import('./interiors-streets.ts')
const {furnish}=await import('./interiors-layout.ts')
const yards=streets()
const {createBuildings}=await import('./buildings.ts')
const scene=new Scene()
console.time('load')
const arch=await createBuildings(scene)
console.timeEnd('load')
for (const b of buildings){
 const [wx,wz]=toWorld(b.x,b.z)
 const r=scene.getObjectByName(b.name)
 assert(r)
 assert.deepEqual(r.position.toArray(),[wx,b.y,wz])
 // Порог, мебель и маршруты жителей сохраняют все локальные расстояния.
 const {props,cast}=furnish(b)
 const route=cast.flatMap(p=>p.route?.map(([x,z])=>({x,z}))??[])
 const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
 for(const p of [{x:0,z:b.depth/2},...yards[buildings.indexOf(b)],...props,...cast,...route]){
   const u=p.x*c+p.z*s,v=p.z*c-p.x*s
   const [px,pz]=toWorld(b.x+u,b.z+v)
   assert(Math.hypot(px-r.position.x-u,pz-r.position.z-v)<1e-6,b.name+' · '+(p.key??p.info?.name??'вход'))
 }
 // Вдали остаётся упрощённый силуэт в том же месте. Порог детализации — в метрах сцены.
 const far=scene.children.find(o=>o.name==='Realm_'+b.model+'Far'&&o.position.x===wx&&o.position.z===wz)
 assert.ok(far,b.name)
 arch.update(...toAtlas(wx+104,wz),0)
 assert(r.visible&&!far.visible,b.name)
 arch.update(...toAtlas(wx+106,wz),0)
 assert(!r.visible&&far.visible,b.name)
 const roof=r.getObjectByName('Realm_'+b.model+'Roof')
 arch.update(b.x,b.z,.2,new Vector3(wx,b.y+roof.position.y+7,wz+10))
 assert(!roof.visible)
 arch.update(b.x,b.z,.2,new Vector3(wx,b.y+2.6,wz))
 assert(roof.visible && !roof.castShadow)
 arch.update(b.x,b.z,.2,new Vector3(wx,b.y+roof.position.y+6,wz))
 assert(!roof.visible)
 for(let z=0;z<b.depth/2+3.1;z+=.1)assert(!arch.blocked(b.x+z*Math.sin(b.yaw),b.z+z*Math.cos(b.yaw)),b.name)
 for (const a of [1,2,3])assert(arch.blocked(b.x+Math.sin(b.yaw+a*Math.PI/2)*(a===2?b.depth:b.width)/2,b.z+Math.cos(b.yaw+a*Math.PI/2)*(a===2?b.depth:b.width)/2))
}
console.log(buildings.length,scene.children.length)
arch.update(1104,216,.01,undefined,true)
assert.equal(scene.children.filter(o=>o.visible&&o.name.endsWith('Far')).length,buildings.length)
const city=buildings.filter(b=>b.placeId==='astohan-stormberg')
assert(city.length>=40)
assert.equal(new Set(city.map(b=>b.name)).size,city.length)
assert(!city.some(b=>/Арес|дворец/i.test(b.name)))
assert(city.some(b=>/ратуша/i.test(b.name)))
assert(city.some(b=>b.kind==='court')&&city.some(b=>b.kind==='prison'))
const {stormbergPaving}=await import('./terrain-paving.ts')
const capital=places.find(p=>p.id==='astohan-stormberg')
const cells=[[0,0]],paved=new Set(['0,0'])
for(const [x,z] of cells){
 for(const [u,v] of [[x+1,z],[x-1,z],[x,z+1],[x,z-1]]){
  const key=u+','+v
  if(paved.has(key)||stormbergPaving(u,v)<=.35||blocked(capital.x+u,capital.z+v,.31))continue
  cells.push([u,v])
  paved.add(key)
 }
}
for(const b of city){
 const at=b.depth/2+1
 const u=Math.round(b.x-capital.x+Math.sin(b.yaw)*at), v=Math.round(b.z-capital.z+Math.cos(b.yaw)*at)
 assert(paved.has(u+','+v),'Нет мощёного пути к двери · '+b.name)
}
assert(!buildings.some(b=>b.model==='Crown'&&b.placeId!==capital.id))
console.log('Доступные с площади входы Штормберга',city.length)

const {roads}=await import('./terrain.ts')
const {itinerary,lineClear}=await import('./navigation.ts')
const book=JSON.parse(readFileSync(new URL('../../data/campaign-worlds-v1.json',import.meta.url),'utf8'))
const atlas=book.templates.find(t=>t.id==='astohan-plains').world_map
assert.deepEqual(places.map(p=>p.id),atlas.locations.map(p=>p.id))
assert.deepEqual(roads.map(r=>[r.from,r.to]),atlas.routes.map(r=>[r.from,r.to]))
let pairs=0
for(const a of places)for(const b of places)if(a!==b){
 const path=itinerary([a.x,a.z],b)
 const [endX,endZ]=path.at(-1)
 assert(Math.hypot(endX-b.x,endZ-b.z)<1e-6)
 let prev=[a.x,a.z]
 for(const point of path){
   assert(lineClear(prev,point,blocked),a.name+' → '+b.name+' '+point)
   prev=point
 }
 pairs++
}
console.log('Маршруты между местами',pairs)
let count=0
for(const {points,from,to} of roads)for(let i=0;i<points.length;i++){
 const [u,v]=points[Math.max(0,i-1)], [x,z]=points[i]
 for(let j=1;j<=20;j++){
   assert(!blocked(u+(x-u)*j/20,v+(z-v)*j/20,.31),from+' '+to)
   count++
 }
}
console.log(roads.length,count,roads.reduce((a,b)=>a+b.points.length,0))

for(const b of buildings)for(const dt of [.08,1/60]){
 const a=Math.sin(b.yaw),c=Math.cos(b.yaw)
 const world=(d)=>[b.x+a*(b.depth/2+d),b.z+c*(b.depth/2+d)]
 arch.update(...world(6),2)
 assert(arch.doorBlocked(...world(-.16)),b.name+' closed')
 for(let z=5;z>=-2;z-=7.8*dt) {
   arch.update(...world(z),dt)
   assert(!arch.doorBlocked(...world(z-7.8*dt)),b.name+' run '+z)
 }
}
console.log(buildings.length*2,'подходов на бегу')

import {Raycaster} from 'three'
const seen=new Set()
for (const b of buildings) {
 const [wx,wz]=toWorld(b.x,b.z)
 const r=scene.getObjectByName(b.name)
 r.updateMatrixWorld(true)
 const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
 const world=(x,y,z)=>new Vector3(wx+c*x+s*z,b.y+y,wz+c*z-s*x)
 for(let i=0;i<4;i++) {
   const mesh=r.getObjectByName('Realm_'+(i===0 ? facadeName(b) : b.model+'Wall'+i))
   mesh.geometry.computeBoundingBox()
   const box=mesh.geometry.boundingBox
   const len=(i%2?b.depth:b.width)/2, dist=(i%2?b.width:b.depth)/2
   const axis=i%2?'x':'z', across=i%2?'z':'x'
   assert(box.min[across]<=-len && box.max[across]>=len,b.name+' incomplete wall '+i)
   assert(Math.abs(box.min[axis]-(i<2?dist:-dist))<1.1 && Math.abs(box.max[axis]-(i<2?dist:-dist))<1.1,b.name+' off-axis '+i)
   for(let m=-len+.3;m<len;m+=.31){
     const x=i%2?0:m,z=i%2?m:0, v=new Vector3(Math.sin(b.yaw+i*Math.PI/2),0,Math.cos(b.yaw+i*Math.PI/2))
     const hits=new Raycaster(world(x,1.35,z),v).intersectObject(mesh)
     if(!i && Math.abs(m)<.85)assert.equal(hits.length,0)
     else if(i || Math.abs(m)>1.05)assert(hits[0]&&Math.abs(hits[0].distance-dist)<.7,b.name+' ray '+i)
   }
 }
 const roof=r.getObjectByName('Realm_'+b.model+'Roof')
 for(let x=-b.width/2+.24;x<b.width/2;x+=.82)for(let z=-b.depth/2+.24;z<b.depth/2;z+=.82){
   const hits=new Raycaster(world(x,2+roof.position.y,z),new Vector3(0,1,0)).intersectObject(roof)
   assert(hits[0]&&hits[0].distance<2.1,b.name+' ceiling')
 }
 if(!seen.has(b.model))console.log(b.model,r.children.filter(o=>o.name.includes('Wall')).map(o=>[o.geometry.boundingBox.min.x.toFixed(2),o.geometry.boundingBox.max.x.toFixed(2)]))
 seen.add(b.model)
}
console.log('Геометрия всех стен и потолков проверена')
