import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
registerHooks({resolve(s,c,n){if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts';return n(s,c)}})
const {localDestination,cityPath}=await import('./city-guide.ts')
const {blocked,inside}=await import('./buildings.ts')
const {lineClear}=await import('./navigation.ts')
const {obstacles}=JSON.parse(readFileSync(new URL('../../rust/crates/sk-rules/src/geometry/stormberg.json',import.meta.url)))
const nearby=obstacles.filter(o=>Math.abs(o.x-1104)<125&&Math.abs(o.z-216)<90)
function occupied(x,z,ignore){
 if(blocked(x,z,.31))return true
 return nearby.some(o=>{
  if(o===ignore)return false
  const dx=x-o.x,dz=z-o.z
  if(Math.abs(dx)>9||Math.abs(dz)>9)return false
  if(o.radius)return dx*dx+dz*dz<(o.radius+.29)**2
  const c=Math.cos(o.yaw),s=Math.sin(o.yaw)
  const u=Math.max(0,Math.abs(dx*c-dz*s)-o.width/2),v=Math.max(0,Math.abs(dx*s+dz*c)-o.depth/2)
  return u*u+v*v<.29**2
 })
}
const town='astohan-stormberg'
const requests=['Где алхимик?','Как пройти к пристани?','Ищу хлеб','Где суд?','Как пройти к кузнецу?','Подскажите, где цирюльник?','Где храм?','Где поесть?','Где переночевать?','Где ратуша?','Где рыбный рынок?','Где стоят корабли?','Как пройти в крепость?']
assert(!localDestination(requests[0],'astohan-mittlayd'))
assert(!localDestination('Спасибо за зелье!',town))
for(const request of requests){
 const goal=localDestination(request,town)
 assert(goal,request)
 let from=[1104,224]
 const path=cityPath(from,goal,occupied)
 assert(path?.length,request)
 for(const target of path){
  assert(lineClear(from,target,occupied),request+' '+target)
  from=target
 }
 assert.deepEqual(from,[goal.x,goal.z])
 console.log(request,goal.name,path.length)
}

// Проверяем также прямые пути игрока, где подсказчик не подбирает обход.
function walk(from, ...route) {
 for (const to of route) {
  assert(lineClear(from,to,occupied), 'Перекрыт участок '+from+' → '+to)
  from = to
 }
}
walk([1104,224],[1104,209.85],[1109.9,209.85],[1109.9,204.3])
walk([1104,209.85],[1104,197])
walk([1104,224],[1104,219],[1162,219])
walk([1104,224],[1104,246.2],[1113,246.2],[1113,237.6],[1115.45,237.6])
walk([1096,209.5],[1096,213.785],[1102,213.785],[1102,215.65],[1115.51,215.65],[1115.51,226.98])

const {exitsRelocated} = await import('./interiors-streets.ts')
const moved = nearby.filter(p=>p.relocated)
const {residents}=JSON.parse(readFileSync(new URL('../../data/open-world-residents.json',import.meta.url)))
const passers=residents.filter(p=>p.outside&&p.location_id===town)
assert(moved.length>0)
for(const object of moved) {
 const {x,z,width:w,depth:d,yaw}=object
 const c=Math.cos(yaw),s=Math.sin(yaw)
 const world=(u,v)=>[x+u*c+v*s,z-u*s+v*c]
 const outdoor=!inside(x,z)
 // На площади должны оставаться свободными оба выхода через короткую ось.
 // В помещениях выбираем открытую часть грани, не занятую стеной или мебелью.
 let exits=0
 for(const [du,dv] of [[1,0],[-1,0],[0,1],[0,-1]]) {
  const nearest=du ? w<=d : d<=w
  if(outdoor&&!nearest)continue
  const dx=du*(w/2+.31),dz=dv*(d/2+.31)
  if(nearest)assert(exitsRelocated(0,0,dx*.1,dz*.1,w,d))
  assert(!exitsRelocated(dx*.1,dz*.1,0,0,w,d))
  assert(!exitsRelocated(dx,dz,dx*.8,dz*.8,w,d))
  if(outdoor)assert(!occupied(...world(dx,dz)), 'Выход из декора '+x+', '+z)
  for(const t of [0,.5,-.5,1,-1]) {
   const u=dx+t*Math.abs(dv)*w/2,v=dz+t*Math.abs(du)*d/2
   if(occupied(...world(u,v)))continue
   // От стены может выступать лишь часть зоны коллизии. Идём от свободной
   // точки назад до ближайшей стены, соседнего предмета или середины вещи.
   const length=.31+(du?w:d)/2
   let steps=0
   for(let i=1;i<=Math.ceil(length/.05);i++) {
    const distance=Math.min(i*.05,length)
    const a=u-du*distance,b=v-dv*distance
    if(occupied(...world(a,b),object))break
    if(!exitsRelocated(a,b,u,v,w,d))break
    assert(!exitsRelocated(u,v,a,b,w,d))
    steps++
   }
   if(steps>=2){exits++;break}
  }
 }
 assert(exits>0,'Нет доступной грани '+x+', '+z)
 // Зона выхода не должна пересекаться с коллизией остановившегося прохожего.
 const rx=(Math.abs(c)*w+Math.abs(s)*d)/2,rz=(Math.abs(s)*w+Math.abs(c)*d)/2
 for(const person of passers) {
  const path = person.route.length ? person.route : [person]
  for(const [i,a] of path.entries()) {
   const b = path[(i+1)%path.length]
   if (Math.min(a.x,b.x)>x+rx+1 || Math.max(a.x,b.x)<x-rx-1 ||
       Math.min(a.z,b.z)>z+rz+1 || Math.max(a.z,b.z)<z-rz-1) continue
   const n = Math.max(1,Math.ceil(Math.hypot(a.x-b.x,a.z-b.z)/.04))
   for(let j=0;j<=n;j++) {
    const u=a.x+(b.x-a.x)*j/n-x,v=a.z+(b.z-a.z)*j/n-z
    const dx=Math.abs(u*c-v*s)-w/2,dz=Math.abs(u*s+v*c)-d/2
    assert(Math.hypot(Math.max(0,dx),Math.max(0,dz))>.29+.61+.02,person.name+' у выхода из декора '+x+', '+z)
   }
  }
 }
 assert(exitsRelocated(w/2+.1,d/2+.1,w/2+.14,d/2+.14,w,d))
 assert(!exitsRelocated(w/2+.14,d/2+.14,w/2+.1,d/2+.1,w,d))
}
console.log('Площадь, маршруты и выход из переставленных предметов',moved.length)
