import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

registerHooks({resolve(s,c,next){
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
const { buildings }=await import('./buildings.ts')
const { furnish }=await import('./interiors-layout.ts')
const { refinedPropUrl }=await import('./city-props.ts')
const room=buildings.find(b=>b.id==='astohan-stormberg-palace-0')
const { props,cast }=furnish(room)
const floor=props.filter(p=>p.y===0)
const additions=floor.filter(p=>p.key.startsWith('hall_'))
const halfX=p=>(p.turn%2?p.d:p.w)/2
const halfZ=p=>(p.turn%2?p.w:p.d)/2

test('От двери до карты и вдоль маршрута архивистки остаётся проход',()=>{
  assert.equal(additions.filter(p=>p.key==='hall_column').length,8)
  const clear=(x,z,items)=>items.every(p=>Math.hypot(
    Math.max(0,Math.abs(x-p.x)-halfX(p)),Math.max(0,Math.abs(z-p.z)-halfZ(p))
  )>.32)
  for(let z=6;z>=-2.1;z-=.05) assert(clear(0,z,floor))
  for(const p of additions){
    for(const q of floor) if(q!==p) assert(
      Math.abs(p.x-q.x)>=halfX(p)+halfX(q) || Math.abs(p.z-q.z)>=halfZ(p)+halfZ(q),
      p.key+' и '+q.key
    )
  }
  for(const person of cast){
    const stops=[[person.x,person.z],...person.route??[]]
    for(const [i,[x,z]] of stops.entries()){
      const [u,v]=stops[(i+1)%stops.length]
      for(let j=0;j<=100;j++) assert(clear(x+(u-x)*j/100,z+(v-z)*j/100,additions),person.info.name)
    }
  }
})

test('У колонн, кафедры и подиума совпадают опора и габариты, люстры помещаются под крышей',async()=>{
  async function load(url){
    const bytes=await readFile(url)
    return (await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'')).scene
  }
  for(const [key,p] of new Map(additions.map(p=>[p.key,p]))){
    const bounds=new Box3().setFromObject(await load(new URL(refinedPropUrl(key))))
    const {x,y,z}=bounds.getSize(new Vector3())
    assert(Math.abs(bounds.min.y)<.001 && x>0 && y>0 && z>0,key)
    if(key==='hall_council'){
      // Помост уменьшен по месту. За картой должен пройти герой радиусом 32 см.
      const table=floor.find(t=>t.key==='map_table')
      assert(table.z-halfZ(table)-(p.z+halfZ(p))>.64)
    }else assert(Math.abs(x-p.w)<.01 && Math.abs(z-p.d)<.01 && Math.abs(y-p.h)<.03,key)
  }
  const hall=await load(new URL('./town-hall/hall.glb',import.meta.url))
  const ceiling=hall.children.find(o=>o.name.startsWith('HallCeiling'))
  const bounds=new Box3().setFromObject(ceiling)
  assert(bounds.min.y>4.5 && bounds.max.y<7.6)
})
