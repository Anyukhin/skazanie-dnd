export type Point = {x:number,z:number}
export type Rect = {x:number,z:number,w:number,d:number}

// Одна непрерывная дорожка, площадки заданы от меньшего Z к большему.
export const floors = [
  {x:2,z:-24,w:8,d:4,y:3.2},
  {x:2,z:-12,w:2.8,d:8,y:0},
  {x:0,z:-4,w:12,d:8,y:0},
  {x:0,z:8,w:10,d:4,y:3.2},
  {x:0,z:19,w:10,d:6,y:6.4},
]
export const flights = [
  {x:2,z:-19,w:2.8,d:6,base:0,sign:-1},
  {x:0,z:3,w:2.8,d:6,base:0,sign:1},
  {x:0,z:13,w:2.8,d:6,base:3.2,sign:1},
]
export const cargo = [
  {x:-4.3,z:-5,w:2.4,d:2.2,kind:'barrels'},
  {x:-2.6,z:-1.4,w:2.5,d:1.6,kind:'bolts'},
  {x:4.7,z:-3,w:1.7,d:2,kind:'crates'},
  {x:3.6,z:8,w:2,d:2.5,kind:'bolts'},
  {x:-3.4,z:7.7,w:2.3,d:2,kind:'crates'},
  {x:3.1,z:20,w:2.6,d:2,kind:'crates'},
  {x:-3.2,z:18,w:2.6,d:2,kind:'bolts'},
  {x:4.8,z:-24,w:1.8,d:1.8,kind:'barrels'},
] as const
const ground = [...floors,...flights]
export function height(z:number) {
  if(z < -16) return Math.min(3.2,(-16-z)*3.2/6)
  return Math.min(3.2,Math.max(0,z)*3.2/6)+Math.min(3.2,Math.max(0,z-10)*3.2/6)
}
export function shelf(offset:number) {
  return {x:2-3.6*offset,z:-7.5,w:3.5,d:.8}
}
export function nearShelf({x,z}:Point) {
  return Math.abs(x-2)<1.9 && z>=-6.85 && z< -5.3
}
function contains(r:Rect,x:number,z:number,margin=0) {
  return Math.abs(x-r.x)<=r.w/2+margin && Math.abs(z-r.z)<=r.d/2+margin
}
function clear(x:number,z:number,offset:number) {
  for(const a of [-.3,.3]) for(const b of [-.3,.3])
    if(!ground.some(r=>contains(r,x+a,z+b))) return false
  return !contains(shelf(offset),x,z,.3) && !cargo.some(r=>contains(r,x,z,.3))
}
export function move(p:Point,dx:number,dz:number,offset:number) {
  const count=Math.ceil(Math.hypot(dx,dz)/.1)
  for(let i=0;i<count;i++) {
    if(clear(p.x+dx/count,p.z,offset)) p.x+=dx/count
    if(clear(p.x,p.z+dz/count,offset)) p.z+=dz/count
  }
}
