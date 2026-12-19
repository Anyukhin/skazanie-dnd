import { roads, heightAt, waterAt, bridgeAt } from './terrain'
import { places, type Place } from './world'
import { toAtlas, toWorld, worldDistance } from './world-space'

export type P = [number, number]
export const distance = (a:P,b:P)=>Math.hypot(a[0]-b[0],a[1]-b[1])
// Проверки проходимости и сохранённые пути остаются в сетке атласа.
// Направление движения и цена пути измеряются в метрах сцены.
export function worldOffset(x:number,z:number,dx:number,dz:number):P {
  const [u,v]=toWorld(x,z)
  return toAtlas(u+dx,v+dz)
}
export function worldDelta(x:number,z:number,u:number,v:number):P {
  const a=toWorld(x,z), b=toWorld(u,v)
  return [b[0]-a[0],b[1]-a[1]]
}
// В переходной полосе длинный прямой участок атласа изгибается на местности.
export function pathHeading(x:number,z:number,[u,v]:P):P {
  const t=Math.min(1,.75/Math.hypot(u-x,v-z))
  return worldDelta(x,z,x+(u-x)*t,z+(v-z)*t)
}
export function traversable(a:P,b:P) {
  const [x,z]=b
  if(x<3||x>1597||z<3||z>1021||waterAt(x,z))return false
  return Math.abs(heightAt(...a)-heightAt(x,z)) <= distance(a,b)*1.12+.05 || (bridgeAt(...a)&&bridgeAt(x,z))
}
function length(points:P[]) {
  let total=0
  for(let i=1;i<points.length;i++)total+=worldDistance(...points[i-1],...points[i])
  return total
}
const costs=roads.map(r=>length(r.points))
// Поиск пути по настоящим изгибам тракта. Стартовать можно между поселениями.
export function itinerary(start:P,goal:Place):P[] {
  const costsTo=new Map<string,number>([[goal.id,0]])
  const pending=new Set(places.map(p=>p.id))
  const step=new Map<string,{next:string,points:P[]}>()
  while(pending.size) {
    const id=[...pending].sort((a,b)=>(costsTo.get(a)??Infinity)-(costsTo.get(b)??Infinity))[0]
    pending.delete(id)
    roads.forEach((r,i)=>{
      if(id!==r.from && id!==r.to)return
      const next=id===r.from?r.to:r.from
      const price=costs[i]+(costsTo.get(id)??Infinity)
      if(price<(costsTo.get(next)??Infinity)){
        costsTo.set(next,price)
        step.set(next,{next:id,points:id===r.from?r.points.slice().reverse():r.points})
      }
    })
  }
  let nearest=Infinity,at=0
  let road=roads[0]
  for(const r of roads)r.points.forEach((p,i)=>{
    const d=Math.hypot(...worldDelta(...start,...p))
    if(d<nearest){nearest=d;road=r;at=i}
  })
  const a=road.points.slice(0,at+1).reverse(),b=road.points.slice(at)
  const reverse=length(a)+costsTo.get(road.from)! < length(b)+costsTo.get(road.to)!
  const path=reverse?a:b
  let cur=reverse?road.from:road.to
  while(step.has(cur)){
    const s=step.get(cur)!
    path.push(...s.points.slice(1));cur=s.next
  }
  if(Math.hypot(...worldDelta(...start,goal.x,goal.z))<Math.max(28,goal.radius+4))return [[goal.x,goal.z]]
  return path
}

export function lineClear(a:P,b:P,blocked:(x:number,z:number)=>boolean) {
  const n=Math.ceil(distance(a,b)/.28)
  let prev=a
  for(let i=1;i<=n;i++){
    const p:P=[a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n]
    if(blocked(...p)||!traversable(prev,p))return false
    prev=p
  }
  return true
}

// При обходе предметов не срезаем углы стен. Короткие пути в домах точнее наружных.
export function detour(start:P,end:P,blocked:(x:number,z:number)=>boolean):P[]|null {
  if(lineClear(start,end,blocked))return [end]
  const step=distance(start,end)>40?1.2:.49
  const queue=[0], w=4096, pos=(k:number):P=>[start[0]+(k-Math.round(k/w)*w)*step,start[1]+Math.round(k/w)*step]
  const paths=new Map<number,number>([[0,0]]),cost=new Map([[0,0]]),score=new Map([[0,0]])
  const visited=new Set<number>()
  while(queue.length && visited.size<14000){
    let idx=0
    for(let i=1;i<queue.length;i++)if(score.get(queue[i])!<score.get(queue[idx])!)idx=i
    const id=queue[idx];queue[idx]=queue[queue.length-1];queue.pop()
    if(visited.has(id))continue
    visited.add(id)
    const p=pos(id)
    if(distance(p,end)<1.9*step&&lineClear(p,end,blocked)){
      const result=[end]
      for(let k=id;k!==0;k=paths.get(k)!)result.push(pos(k))
      return result.reverse()
    }
    for(const n of [id-1,id+1,id+w,id-w,id-w+1,id-w-1,id+w+1,id+w-1]){
      if(visited.has(n))continue
      const q=pos(n),price=cost.get(id)!+worldDistance(...p,...q)
      if((cost.get(n)??Infinity)<=price||!lineClear(p,q,blocked))continue
      paths.set(n,id);cost.set(n,price);score.set(n,price+Math.hypot(...worldDelta(...q,...end))*1.12);queue.push(n)
    }
  }
  return null
}
