import type { RoadEvent } from '../../src/types'
import { itinerary, worldDelta, type P } from './navigation'
import { roads } from './terrain-grid'
import { places, type Place } from './world'
import { worldDistance } from './world-space'

export function roadDistanceTo(event: RoadEvent, x: number, z: number) {
  return Math.hypot(...worldDelta(x,z,event.site.x,event.site.z))
}

export function roadInReach(events: readonly RoadEvent[], x: number, z: number) {
  return events.find(event => event.stage !== 'done' && roadDistanceTo(event,x,z) <= 3)
}

export function roadTarget(event: RoadEvent): Place {
  return {...event.site,id:'road-'+event.id,name:event.title,summary:event.text,radius:3}
}

// Строим путь от обоих концов дороги к стоянке. Если путь уже пересёк
// нужную точку, не доходим до поселения и не возвращаемся по своим следам.
export function roadPath(start: P, goal: Place): P[] {
  const end:P=[goal.x,goal.z]
  if(Math.hypot(...worldDelta(...start,...end))<5)return [end]
  let road=roads[0], at=0, nearest=Infinity
  for(const candidate of roads)candidate.points.forEach((point,i)=>{
    const d=Math.hypot(...worldDelta(...point,...end))
    if(d<nearest){road=candidate;at=i;nearest=d}
  })
  let best:P[]=[], shortest=Infinity
  for(const id of [road.from,road.to]){
    const approach=itinerary(start,places.find(p=>p.id===id)!)
    const hit=approach.findIndex(p=>p===road.points[at])
    const leg=id===road.from ? road.points.slice(1,at+1) : road.points.slice(at,-1).reverse()
    const path=hit<0 ? [...approach,...leg,end] : [...approach.slice(0,hit),end]
    let length=0, previous=start
    for(const point of path){
      length+=worldDistance(...previous,...point)
      previous=point
    }
    if(length<shortest){best=path;shortest=length}
  }
  return best
}
