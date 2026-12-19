import { roads } from './terrain-grid'
import type { Point } from './terrain-paths'
import { toAtlas, toWorld } from './world-space'

type Station = { x:number, z:number, meters:number }
type Node = { worldX:number, worldZ:number, meters:number }
export type CaravanRoute = {
  id:string
  from:string
  to:string
  length:number
  stops:Station[]
  path:Node[]
}

function measure(points:Point[]):Node[] {
  let meters=0
  return points.map(([worldX,worldZ],i)=>{
    if(i) meters+=Math.hypot(worldX-points[i-1][0],worldZ-points[i-1][1])
    return {worldX,worldZ,meters}
  })
}

function position(path:Node[],meters:number):Point {
  let lo=0, hi=path.length-1
  while(hi-lo>1) {
    const mid=(lo+hi)>>1
    if(path[mid].meters<meters)lo=mid
    else hi=mid
  }
  const a=path[lo], b=path[hi]
  const t=Math.max(0,Math.min(1,(meters-a.meters)/(b.meters-a.meters)))
  return [a.worldX+t*(b.worldX-a.worldX),a.worldZ+t*(b.worldZ-a.worldZ)]
}

// В переходе между площадкой и трактом даже прямой отрезок атласа
// изгибается. Скругляем повороты в метрах сцены, после растяжения.
function track(points:Point[]) {
  const dense:Point[]=[toWorld(...points[0])]
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1], dx=points[i][0]-x,dz=points[i][1]-z
    const n=Math.ceil(Math.hypot(dx,dz)*4)
    for(let k=1;k<=n;k++)dense.push(toWorld(x+dx*k/n,z+dz*k/n))
  }
  const line=measure(dense)
  const count=Math.ceil(line[line.length-1].meters*4)
  let path=Array.from({length:count+1},(_,i)=>position(line,i*.25))
  // Два прохода по окну ±4 м гасят изломы у стыков дорожных отрезков.
  for(let pass=0;pass<2;pass++){
    path=path.map((point,i):Point=>{
      const r=Math.min(16,i,path.length-1-i)
      if(!r)return point
      let x=0,z=0
      for(let j=i-r;j<=i+r;j++){x+=path[j][0];z+=path[j][1]}
      return [x/(2*r+1),z/(2*r+1)]
    })
  }
  return measure(path)
}

function route(id:string,anchors:Point[]):CaravanRoute {
  const road=roads.find(r=>r.from.slice(8)+'/'+r.to.slice(8)===id)!
  const points=road.points.map(([x,z]):Point=>{
    // Юго-западная кромка башни западных ворот у (1009,195)
    // задевает габарит телеги на оси тракта.
    if(id==='stormberg/ash-watch')z+=2.1*Math.exp(-(((x-1005)/6)**2))+.72*Math.exp(-(((x-1019)/4)**2))
    return [x,z]
  })
  const path=track(points)
  const stations=anchors.map(([x,z])=>{
    const [u,v]=toWorld(x,z)
    const distance2=(p:Node)=>(p.worldX-u)**2+(p.worldZ-v)**2
    return path.reduce((a,b)=>distance2(a)<distance2(b)?a:b)
  })
  const offset=stations[0].meters
  for(const p of path)p.meters-=offset
  const stops=stations.map(({worldX,worldZ,meters})=>{
    const [x,z]=toAtlas(worldX,worldZ)
    return {x,z,meters}
  })
  return {id,from:road.from,to:road.to,length:stops[stops.length-1].meters,stops,path}
}

// Сохраняем продолжение тракта за обеими стоянками для упряжки и охраны.
export const caravanRoutes:CaravanRoute[]=[
  route('stormberg/ash-watch',[[1043,216],[980.36,186.50],[955,176]]),
  route('stormberg/mirror-lake',[[1104,267],[1017.55,343.73],[1095,526]]),
  route('mirror-lake/mittlayd',[[1122,537],[1229.94,667.74],[1097,735]]),
]

export function sampleCaravan(route:CaravanRoute,meters:number) {
  const [worldX,worldZ]=position(route.path,meters)
  const [a,b]=position(route.path,meters-.5)
  const [c,d]=position(route.path,meters+.5)
  const [x,z]=toAtlas(worldX,worldZ)
  return {x,z,worldX,worldZ,yaw:Math.atan2(c-a,d-b)}
}
