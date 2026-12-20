import {buildings,type Building} from './buildings'
import {warehouseRooms} from './warehouse-room'
import {citadelRoom} from './citadel-room'
import {outsideDoor} from './city-guide'
import type {ApproachTarget} from './approach'
import type {P} from './navigation'
const houses=[...buildings,...warehouseRooms,citadelRoom]
export function meetingDoor(id:string) {
  const b=houses.find(b=>b.id===id)
  if(!b)return
  const [x,z]=outsideDoor(b,1.35)
  return {id:b.id,name:b.name,x,z,radius:1,summary:b.name}
}

function entrance(b:Building):ApproachTarget & {y:number} {
  const [x,z]=outsideDoor(b,0)
  return {id:b.id,name:b.name,x,y:b.y+1.22,z,kind:'door',porch:outsideDoor(b,1.35),interior:outsideDoor(b,-1.15)}
}

export function visibleEntrances([x,z]:P,floor:number,inside:(u:number,v:number)=>Building|undefined,wall:(u:number,v:number)=>boolean){

  if(floor||inside(x,z))return []
  const result:ReturnType<typeof entrance>[]=[]
  for(const b of houses){
    if(Math.hypot(b.x-x,b.z-z)>36)continue
    const p=entrance(b),dx=x-p.x,dz=z-p.z,d=Math.hypot(dx,dz)
    if(d>26||dx*Math.sin(b.yaw)+dz*Math.cos(b.yaw)<0)continue
    let clear=true
    for(let t=.15;t<d;t+=.15){
      const u=p.x+dx*t/d,v=p.z+dz*t/d
      if(wall(u,v)||inside(u,v)){clear=false;break}
    }
    if(clear)result.push(p)
  }
  return result
}
