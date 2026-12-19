import type {P} from './navigation'

export type ApproachTarget = {
  id:string; kind:'npc'|'door'; name:string; x:number; z:number
  // Положение за порогом и точка перед ним есть только у входа.
  porch?:P; interior?:P
}
type Navigation = {
  delta:(x:number,z:number,u:number,v:number)=>P
  offset:(x:number,z:number,dx:number,dz:number)=>P
  route:(a:P,b:P)=>P[]|null
  available:(p:P)=>boolean
}
export type InspectionContext = {
  floor:number; blocked:boolean; aiming:boolean; combat:boolean
}

export function canInspect(frame:InspectionContext) {
  return !frame.blocked && !frame.aiming && !frame.combat
}

export function sameVisibleTarget(selected:ApproachTarget,floor:number,frame:InspectionContext,visible?:ApproachTarget) {
  return canInspect(frame) && floor===frame.floor && !!visible && visible.kind===selected.kind && visible.id===selected.id
}

export function stillHere(selected:ApproachTarget,floor:number,frame:InspectionContext,visible?:ApproachTarget) {
  return !!visible && sameVisibleTarget(selected,floor,frame,visible) &&
    Math.hypot(visible.x-selected.x,visible.z-selected.z)<=1.25
}

// Для разговора ищем свободное место перед жителем, не саму занятую им точку.
// За дверью новая точка назначения появляется лишь после отдельной команды.
export function planApproach(start:P,target:ApproachTarget,nav:Navigation) {
  if(nav.available(start))return {path:[] as P[],meters:0}
  const [dx,dz]=nav.delta(target.x,target.z,...start)
  const angle=Math.atan2(dz,dx)
  const ends = target.kind==='door' ? (target.porch?[target.porch]:[]) :
    [0,.48,-.48,.95,-.95,1.55,-1.55,Math.PI].map(a=>
      nav.offset(target.x,target.z,1.55*Math.cos(angle+a),1.55*Math.sin(angle+a)))
  for(const end of ends) {
    if(!nav.available(end))continue
    const path=nav.route(start,end)
    if(!path?.length)continue
    let meters=0,from=start
    for(const to of path) {
      meters+=Math.hypot(...nav.delta(...from,...to))
      from=to
    }
    if(Number.isFinite(meters)&&meters>0&&Math.hypot(...nav.delta(...from,...end))<.01)return {path,meters}
  }
  return null
}

type Stage='preview'|'walking'|'ready'|'entering'|'blocked'
export function approachState(){
  let current:{target:ApproachTarget;floor:number;stage:Stage}|undefined
  return {
    selection:()=>current,
    cancel(){current=undefined},
    choose(target:ApproachTarget,floor:number,stage:Stage){
      current={target,floor,stage}
    },
    moving:()=>current?.stage==='walking'||current?.stage==='entering',
    arrive(available:boolean) {
      if(!current)return
      if(current.stage==='entering') current=undefined
      else if(current.stage==='walking')current.stage=available?'ready':'blocked'
    },
    confirm(frame:InspectionContext,visible:ApproachTarget|undefined,available:boolean) {
      if(current?.stage!=='ready'||!available||!stillHere(current.target,current.floor,frame,visible))return
      if(current.target.kind==='npc')return 'talk'
      if(current.target.interior)return 'enter'
    },
  }
}
