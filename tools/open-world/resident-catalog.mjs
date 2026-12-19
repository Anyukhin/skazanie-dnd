import {registerHooks} from 'node:module'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
registerHooks({resolve(s,c,n){if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts';return n(s,c)}})
const {buildings,blocked,inside}=await import('./buildings.ts')
const {furnish}=await import('./interiors-layout.ts')
const {streetCast}=await import('./street-life.ts')
const {eveningCast,residentHours}=await import('./resident-schedule.ts')
const {harborCast,harborPost,harborQuestion,harborAnswer}=await import('./harbor-life.ts')
const {harborAt,craneBlocked}=await import('./harbor.ts')
const {streets}=await import('./interiors-streets.ts')
const {passersBy,citadelPost}=await import('./street-residents.ts')
const {citadelRoom,furnishCitadel}=await import('./citadel-room.ts')
const {landscape}=await import('./vegetation.ts')
const {warehouseRooms,furnishWarehouse}=await import('./warehouse-room.ts')
const {patrol,patrolStep}=await import('./resident-patrol.ts')
const {toWorld}=await import('./world-space.ts')
const {Group,Vector3}=await import('three')

// Матрица комнаты задаёт реальное положение модели. Сверяем её с атласом
// в каждой точке остановки и на середине каждого участка, включая обратный.
function checkModel(b,p,i,row) {
 const [x,z]=toWorld(b.x,b.z)
 const room=new Group()
 room.position.set(x,0,z)
 room.rotation.y=b.yaw
 const model={...p}
 const path=patrol(b,p,i)
 function check(a) {
  const pos=room.localToWorld(new Vector3(model.x,.9,model.z))
  const [u,v]=toWorld(a.x,a.z)
  assert.ok(Math.hypot(pos.x-u,pos.z-v)<.0001,row.id+' вне точки атласа')
 }
 check(row)
 if(!path)return
 let ms=path.period*Math.ceil(path.offset/path.period)-path.offset
 for(const [j,a] of row.route.entries()){
  const next=row.route[(j+1)%row.route.length]
  patrolStep(model,path,ms)
  check(a)
  ms+=row.pause_ms[j]
  const duration=Math.round(Math.hypot(next.x-a.x,next.z-a.z)*1000/1.24)
  if(!duration)continue
  const half=Math.floor(duration/2)
  assert.ok(patrolStep(model,path,ms+half),row.id)
  check({x:a.x+(next.x-a.x)*half/duration,z:a.z+(next.z-a.z)*half/duration})
  ms+=duration
 }
}
const residents=[...buildings,harborPost,citadelPost,citadelRoom,...warehouseRooms].flatMap(b=>{
 const cast=warehouseRooms.includes(b)?furnishWarehouse(b).cast:b===citadelRoom?furnishCitadel().cast:b===harborPost?harborCast():b===citadelPost?passersBy(b):furnish(b).cast
 if(!warehouseRooms.includes(b)&&b!==citadelRoom&&'model' in b&&b.placeId==='astohan-stormberg')cast.push(...streetCast(b))
 cast.push(...eveningCast(b,cast))
 const c=Math.cos(b.yaw),s=Math.sin(b.yaw)
 const world=(x,z)=>({x:+(b.x+x*c+z*s).toFixed(4),z:+(b.z-x*s+z*c).toFixed(4)})
 const rows=cast.map((p,i)=>({
  id:b.id+'-resident-'+i,name:p.info.name,role:p.role,location_id:b.placeId,building_id:b.id,building_name:b.name,
  ...world(p.x,p.z),route:(p.route??[]).map(([x,z])=>world(x,z)),greeting:p.info.text,outside:p.outside,
  ...(p.route?.length>1 ? {pause_ms:p.route.map(stop=>Math.round(stop[2]*1000))}:{}),
  ...(p.info.shop&&b.placeId==='astohan-stormberg'?{merchant_id:p.info.shop}:{}),...residentHours(b,p,i)
 }))
 rows.forEach((row,i)=>checkModel(b,cast[i],i,row))
 return rows
})
assert.equal(new Set(residents.map(p=>p.id)).size,residents.length)
// Проверяем весь путь прохожего, в том числе обратный ход и остановки.
// Полосы движения не пересекаются даже при паузе для беседы с игроком.
const city=residents.filter(p=>p.location_id==='astohan-stormberg'&&p.outside)
const newcomers=new Set([...buildings,citadelPost].filter(b=>b.placeId==='astohan-stormberg')
 .flatMap(b=>passersBy(b).map(p=>p.info.name)))
const trees=landscape()
const yards=streets().flatMap((lot,i)=>{
 const b=buildings[i],c=Math.cos(b.yaw),s=Math.sin(b.yaw)
 return lot.map(p=>{
  const [w,d]=(Math.round(b.yaw*2/Math.PI)+p.turn)%2?[p.d,p.w]:[p.w,p.d]
  return {x:b.x+c*p.x+s*p.z,z:b.z-s*p.x+c*p.z,w,d,info:p.info}
 })
})
function free(x,z){
 return !inside(x,z)&&!blocked(x,z,.34)&&!trees.blocked(x,z)&&
  !yards.some(p=>Math.abs(p.x-x)<p.w/2+.34&&Math.abs(p.z-z)<p.d/2+.34)
}
function distance(x,z,a,b){
 const dx=b.x-a.x,dz=b.z-a.z
 const t=Math.min(1,Math.max(0,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1)))
 return Math.hypot(x-a.x-t*dx,z-a.z-t*dz)
}
const segments=city.flatMap(r=>r.route.map((a,i)=>({r,a,b:r.route[(i+1)%r.route.length]})))
// В точке подхода для E прохожий должен быть ближе других интерактивных целей.
function approachable(r,x,z){
 for(let j=0;j<20;j++){
  const u=x+.75*Math.cos(j*Math.PI/10),v=z+.75*Math.sin(j*Math.PI/10)
  if(!free(u,v)||yards.some(p=>p.info&&Math.hypot(u-p.x,v-p.z)<=.75))continue
  if(segments.every(s=>s.r===r||distance(u,v,s.a,s.b)>.75))return true
 }
 return false
}
for(const {r,a,b} of segments){
 if(!newcomers.has(r.name))continue
 const n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.15))
 for(let i=0;i<=n;i++){
  const x=a.x+(b.x-a.x)*i/n,z=a.z+(b.z-a.z)*i/n
  if(i===0||i===Math.floor(n/2))assert(approachable(r,x,z),r.name+' недоступен для разговора')
  assert(free(x,z),r.name+' у препятствия '+x+', '+z)
  for(const other of segments){
   if(other.r!==r)assert(distance(x,z,other.a,other.b)>1,r.name+' пересекает путь '+other.r.name)
  }
 }
}
// Путь между крайними точками тоже должен оставаться на настиле.
// Сверяем в мировых координатах с тем же шагом, которым сервер проверяет видимость.
for(const r of residents.filter(r=>r.building_id===harborPost.id)){
 assert(r.outside && r.route.length>1,r.name)
 assert(harborAnswer(r.id,harborQuestion(r.id)),r.name)
 for(const [i,a] of r.route.entries()){
  const b=r.route[(i+1)%r.route.length]
  const n=Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.z-b.z)/.08))
  for(let j=0;j<=n;j++){
   const x=a.x+(b.x-a.x)*j/n,z=a.z+(b.z-a.z)*j/n
   assert(harborAt(x,z)&&!craneBlocked(x,z,.34),r.name+' вне свободного настила')
  }
 }
}
const {props,cast}=furnishCitadel()
// Проверяем путь от двери до позиции, где E выберет именно нужную цель.
// Шаг сетки меньше радиуса героя. Книги на столе не занимают место на полу.
const targets=new Set([...cast,...props.filter(p=>p.info)])
const floor=props.filter(p=>p.y===0)
const queue=[[0,8]], seen=new Set()
for(const [x,z] of queue){
 const key=x+','+z
 if(seen.has(key)||Math.abs(x)>7||z< -7||z>8)continue
 seen.add(key)
 if(blocked(citadelRoom.x+x,citadelRoom.z+z,.31)||trees.blocked(citadelRoom.x+x,citadelRoom.z+z))continue
 if(cast.some(p=>Math.hypot(x-p.x,z-p.z)<.61))continue
 if(floor.some(p=>{
  const [w,d]=p.turn%2?[p.d,p.w]:[p.w,p.d]
  return Math.hypot(Math.max(0,Math.abs(x-p.x)-w/2),Math.max(0,Math.abs(z-p.z)-d/2))<.29
 }))continue
 let nearest, range=2.6
 for(const p of [...props,...cast]){
  const dist=Math.hypot(x-p.x,z-p.z)
  if(p.info&&dist<range){nearest=p;range=dist}
 }
 if(nearest)targets.delete(nearest)
 queue.push([x+.25,z],[x-.25,z],[x,z+.25],[x,z-.25])
}
assert.deepEqual([...targets].map(p=>p.info.name),[],'Из дверей штаба нет подхода к цели')
const path=new URL('../../data/open-world-residents.json',import.meta.url)
if(process.argv.includes('--write'))writeFileSync(path,JSON.stringify({residents},null,2)+'\n')
else assert.deepEqual(JSON.parse(readFileSync(path,'utf8')).residents,residents)
console.log('Жители',residents.length,'мест',new Set(residents.map(p=>p.location_id)).size)
