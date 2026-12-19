import type { Building } from './buildings'
import { places } from './world'

const market = places.find(p => p.id === 'astohan-mittlayd')!
type Point = [number, number]

// Старый торг тянется от западного тракта к навесам постоялого двора.
// Южный край захватывает колодец, восточный сужается перед кузницей.
const outline: Point[] = [
  [-15.2,2], [-10,-.6], [-6.6,-4.1], [-6.1,-10.7], [-3.6,-12.9],
  [4.1,-12.4], [5.4,-8.2], [12.4,-8.9], [14.2,-6.5], [8.2,-1.7],
  [7.6,2.4], [10,7.2], [7,9], [2,8.5], [-2.7,10.1], [-5.6,7.5],
  [-6,5.3], [-13.3,7.6],
]

function segment([x,z]:Point,[u,v]:Point) {
  const dx=u-x, dz=v-z, length2=dx*dx+dz*dz
  function along(a:number,b:number) {
    if(!length2)return 0
    return Math.max(0,Math.min(1,((a-x)*dx+(b-z)*dz)/length2))
  }
  function distance2(a:number,b:number) {
    const t=along(a,b)
    return (a-x-t*dx)**2+(b-z-t*dz)**2
  }
  return {x,z,dx,dz,along,distance2}
}

const sides=outline.map((p,i)=>segment(p,outline[(i+1)%outline.length]))
function stoneEdge(x:number,z:number) {
  let inside=false, nearest=Infinity
  for(const s of sides) {
    if((s.z>z)!==(s.z+s.dz>z) && x<s.x+s.dx*(z-s.z)/s.dz) inside=!inside
    nearest=Math.min(nearest,s.distance2(x,z))
  }
  return (inside?1:-1)*Math.sqrt(nearest)
}

// От фасада сначала идём прямо, затем сворачиваем к ближайшему переулку.
// На севере проулок совпадает с уже протоптанной дорогой к парому.
function alleys(buildings:Building[]) {
  const lanes: (ReturnType<typeof segment> & {radius:number})[]=[]
  function lane(radius:number,...points:Point[]) {
    for(let i=1;i<points.length;i++) lanes.push({...segment(points[i-1],points[i]),radius})
  }
  lane(1.65,[-12,3],[-10,-2],[-11.26,-9],[-11.26,-17],[-10.9,-24],[-10.24,-31])
  lane(1.31,[-10,-1],[-17,-.2],[-26,-3],[-32,-2])
  lane(1.27,[0,-6],[0,-12])
  lane(1.18,[8,-7],[9,-14],[10.5,-19],[14,-22])
  lane(1.52,[11,-6.6],[19,-7.55],[27,-6],[30,3],[35,3])
  lane(1.14,[30,3],[27,11],[24.8,14.4],[20,17])
  lane(1.46,[-7,3],[-7,12],[-9,20],[-10,28])
  const streets=lanes.slice()
  for(const b of buildings) {
    if(b.placeId!==market.id)continue
    const s=Math.sin(b.yaw),c=Math.cos(b.yaw)
    const x=b.x-market.x+s*b.depth/2, z=b.z-market.z+c*b.depth/2
    const a=x+2*s, h=z+2*c
    const street=streets.reduce((l,r)=>l.distance2(a,h)<r.distance2(a,h)?l:r)
    const t=street.along(a,h)
    lane(b.kind==='house'?1.09:1.42,[x,z],[a,h],[street.x+street.dx*t,street.z+street.dz*t])
  }
  // Утоптанные обочины на трёх въездах соединяются с колеёй.
  lane(1.47,[-37,13],[-33,11.5],[-31,13.8])
  lane(1.52,[35,-17.2],[31,-14.7],[29,-17.1])
  lane(1.48,[30,22.5],[26,19],[24,21])
  return lanes
}

// В строке Митглайда два расстояния — к краю камня и утоптанной земли.
// У каждого отрезка заполняем только окрестность с запасом на растушёвку.
export function paintMarket(pixels:Uint8Array,size:number,span:number,buildings:Building[]) {
  const step=span/size
  const coord=(i:number)=>(i+.5-size/2)*step
  const index=(x:number)=>Math.max(0,Math.min(size,Math.round(x/step+size/2)))
  const encode=(d:number)=>Math.max(0,Math.min(255,128+d*90))
  for(let i=index(-16);i<index(16);i++)for(let j=index(-18);j<index(18);j++){
    pixels[2*(i*size+j)]=encode(stoneEdge(coord(j),coord(i)))
  }
  for(const l of alleys(buildings)){
    const pad=l.radius+1.6
    const right=index(l.x+Math.max(0,l.dx)+pad),bottom=index(l.z+Math.max(0,l.dz)+pad)
    for(let i=index(l.z+Math.min(0,l.dz)-pad);i<bottom;i++)
      for(let j=index(l.x+Math.min(0,l.dx)-pad);j<right;j++){
        const at=2*(i*size+j)+1
        pixels[at]=Math.max(pixels[at],encode(l.radius-Math.sqrt(l.distance2(coord(j),coord(i)))))
      }
  }
}
