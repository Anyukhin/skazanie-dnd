import {registerHooks} from 'node:module'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
registerHooks({resolve(s,c,n){if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts';return n(s,c)}})
const {buildings}=await import('./buildings.ts')
const {places}=await import('./world.ts')
const {worldScale,worldZones}=await import('./world-space.ts')
const {citadelRoom:keep,furnishCitadel}=await import('./citadel-room.ts')
const {waterAt,heightAt,bridgeAt}=await import('./terrain.ts')
const {landscape}=await import('./vegetation.ts')
const {streets}=await import('./interiors-streets.ts')
const {furnish}=await import('./interiors-layout.ts')
const lots=streets(),city=[],obstacles=[],water=[]
const {vendors}=JSON.parse(readFileSync(new URL('../../data/stormberg-shops.json',import.meta.url)))
const rect=(x,z,width,depth,yaw=0,jumpable=false,relocated=false,partition=false)=>obstacles.push({x,z,width,depth,yaw,...(jumpable?{jumpable:true}:{}),...(relocated?{relocated:true}:{}),...(partition?{partition:true}:{})})
const circle=(x,z,radius)=>obstacles.push({x,z,width:0,depth:0,yaw:0,radius})
const {innGeometry,stairObstacles}=await import('./inn-floor.ts')
for(const p of stairObstacles)rect(p.x,p.z,p.width,p.depth,p.yaw,false,true)
const shops=[]
for(const [i,b] of buildings.entries()){

 const {x,z,yaw,width,depth}=b
 city.push({x,z,yaw,width,depth})
 const {props,cast}=furnish(b),c=Math.cos(yaw),s=Math.sin(yaw)
 for(const p of [...props.filter(p=>p.y<=0),...lots[i]]){
  const [w,d]=p.turn%2?[p.d,p.w]:[p.w,p.d]
  rect(x+p.x*c+p.z*s,z-p.x*s+p.z*c,w,d,yaw,p.h<=.45,p.relocated,p.key==='copper_wall')
 }
 for(const p of cast)if(p.info.shop&&b.placeId==='astohan-stormberg'){
  const v=vendors.find(a=>a.id===b.id)
  assert(v&&Math.hypot(v.x-x-p.x*c-p.z*s,v.z-z+p.x*s-p.z*c)<.01,b.name)
  shops.push(b.id)
 }
}
for(const p of furnishCitadel().props.filter(p=>p.y<=0)){
 const [w,d]=p.turn%2?[p.d,p.w]:[p.w,p.d]
 rect(keep.x+p.x,keep.z+p.z,w,d,0,p.h<=.45)
}
assert.equal(shops.length,vendors.length)
for(const sign of [-1,1]){
 rect(1104+sign*8.5,175,11,2.72)
 circle(1104+sign*14,175,2.9)
}
rect(1216,228.4,2.8,2.8)
for(const {x,z,width,depth} of (await import('./harbor.ts')).dockCargo)rect(x,z,width,depth)
landscape((x,z,r)=>{circle(x,z,r+.05)})
const bridge=[]
for(const [rows,test] of [[water,waterAt],[bridge,bridgeAt]])for(let z=3;z<=1021;z+=.5){
 let start
 for(let x=3;x<=1597.5;x+=.5){
  if(x<=1597&&test(x,z)){start??=x;continue}
  if(start!==undefined){rows.push({z,minX:start,maxX:x-.5});start=undefined}
 }
}
const dir=new URL('../../rust/crates/sk-rules/src/geometry/',import.meta.url)
const path=new URL('stormberg.json',dir)
const h=Buffer.alloc(801*513*2)
for(let z=0;z<=512;z++)for(let x=0;x<=800;x++)h.writeInt16LE(Math.round(heightAt(x*2,z*2)*100),2*(z*801+x))
const heights=new URL('asstohan-height.bin',dir)
const {deckRects:piers}=await import('./harbor.ts')
assert(piers.length>=2)
const {citadelObstacles:fortifications}=await import('./citadel.ts')
const {warehouseRooms}=await import('./warehouse-room.ts')
const warehouses=warehouseRooms.map(({x,z,yaw,width,depth})=>({x,z,yaw,width,depth}))
const data=JSON.stringify({space:{scale:worldScale,zones:worldZones},piers,fortifications,warehouses,upperFloors:[innGeometry],keep:{x:keep.x,z:keep.z,width:keep.width,depth:keep.depth},places:places.map(({id,x,z,radius})=>({id,x,z,radius})),buildings:city,obstacles,water,bridge},(_,v)=>typeof v==='number'?+v.toFixed(6):v)+'\n'
if(process.argv.includes('--write')){mkdirSync(dir,{recursive:true});writeFileSync(path,data);writeFileSync(heights,h)}
else {assert(readFileSync(heights).equals(h));assert.equal(readFileSync(path,'utf8').trim(),data.trim(),'Обновите геометрию города с --write')}
console.log({lots:city.length,obstacles:obstacles.length,water:water.length,shops:shops.length})
