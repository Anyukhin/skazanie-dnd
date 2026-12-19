import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
registerHooks({resolve(s,c,next) {
  if(s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s))s+='.ts'
  return next(s,c)
}})
const { buildings }=await import('./buildings.ts')
const { streets }=await import('./interiors-streets.ts')
const { roadDistance }=await import('./terrain.ts')
const { places }=await import('./world.ts')
const { paintMarket }=await import('./mittlayd-paving.ts')

const center=places.find(p=>p.id==='astohan-mittlayd')
const homes=buildings.filter(b=>b.placeId===center.id)
const size=416, span=104, step=span/size
const pixels=new Uint8Array(2*size*size)
paintMarket(pixels,size,span,buildings)
const at=(x,z)=>Math.floor(x/step+size/2)+size*Math.floor(z/step+size/2)
const coord=i=>(i+.5-size/2)*step

test('Торг вытянут к навесам, за ним нет кольца. Камень и переулки остаются в зоне без травы',()=>{
  assert(pixels[2*at(0,-11)]>200)
  assert.equal(pixels[2*at(0,11)],0)
  assert.equal(pixels[2*at(0,27)+1],0)
  for(let k=0;k<size*size;k++)if(pixels[2*k] || pixels[2*k+1])
    assert(Math.hypot(coord(k%size),coord(Math.floor(k/size)))<center.radius)
  for(const b of homes)assert(Math.hypot(b.x-center.x,b.z-center.z)+Math.hypot(b.width,b.depth)/2<center.radius,b.name)
})

test('По камню, трактам и переулкам от торга можно пройти до каждого порога в обход домов и уличных предметов',()=>{
  const lots=streets()
  const obstacles=homes.map(b=>({
    x:b.x-center.x,z:b.z-center.z,c:Math.cos(b.yaw),s:Math.sin(b.yaw),
    boxes:[{x:0,z:0,w:b.width,d:b.depth},...lots[buildings.indexOf(b)]],
  }))
  function obstructed(x,z) {
    for(const b of obstacles) {
      const u=(x-b.x)*b.c-(z-b.z)*b.s,v=(x-b.x)*b.s+(z-b.z)*b.c
      for(const p of b.boxes) {
        const dx=Math.abs(u-p.x)-(p.turn%2?p.d:p.w)/2
        const dz=Math.abs(v-p.z)-(p.turn%2?p.w:p.d)/2
        if(Math.max(dx,dz)<.32)return true
      }
    }
    return false
  }
  const reached=new Uint8Array(size*size)
  const queue=[at(0,0)]
  for(const k of queue)for(const n of [k+1,k-1,k+size,k-size]) {
    if(reached[n])continue
    const x=coord(n%size),z=coord(Math.floor(n/size))
    if(Math.hypot(x,z)>center.radius)continue
    if(Math.max(pixels[2*n],pixels[2*n+1])<155 && roadDistance(center.x+x,center.z+z)>1.65)continue
    if(obstructed(x,z))continue
    reached[n]=1
    queue.push(n)
  }
  // На въездах путь по утоптанному плечу доходит до каждого дозора.
  for(const [x,z] of [[-37,13],[35,-17.2],[30,22.5]])assert(reached[at(x,z)],String([x,z]))
  for(const b of homes) {
    const d=b.depth/2+.8
    assert(reached[at(b.x-center.x+Math.sin(b.yaw)*d,b.z-center.z+Math.cos(b.yaw)*d)],b.name)
  }
})
