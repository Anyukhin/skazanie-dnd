import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, Group } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

registerHooks({resolve(s,c,next){
  if (s.startsWith('.') && !/\.[a-z]+$/i.test(s)) s+='.ts'
  return next(s,c)
}})
const {arrivals,companions,dockAnimals,placeDockLife}=await import('../dock-life.ts')
const {dockCargo}=await import('../harbor.ts')
const {waterAt}=await import('../terrain.ts')

test('При качке парусники проходят над водой до самой стоянки',()=>{
  for(const {model,x,z,scale,approach} of arrivals){
    const data=readFileSync(new URL('../city-props/merchant-'+model+'.glb',import.meta.url))
    const json=JSON.parse(data.subarray(20,20+data.readUInt32LE(12)))
    const shape=json.accessors[json.meshes[0].primitives[0].attributes.POSITION]
    const beam=Math.ceil((Math.max(-shape.min[2],shape.max[2])+.4)*scale)
    for(let i=Math.floor(x-shape.max[0]*scale);i<=x+approach-shape.min[0]*scale;i++)
      for(let j=z-beam;j<=z+beam;j++)assert(waterAt(i,j),model+' '+i+' '+j)
  }
})

test('Все позы животных помещаются в границы груза и опираются на доски',async()=>{
  const data=readFileSync(new URL(dockAnimals))
  const models=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'')
  const root=new Group()
  const update=placeDockLife(root,models,{dawn:new Group(),tide:new Group()})
  for(let k=0;k<=96;k++){
    update(k/16,20,false)
    companions.forEach(({x,z,name},i)=>{
      const actor=root.children[0].children[i]
      const b=new Box3().setFromObject(actor,true)
      const cargo=dockCargo.find(p=>p.x===x && p.z===z)
      assert(cargo)
      assert(Math.abs(b.min.y-1)<.016,name+' '+b.min.y)
      assert(b.min.x>=x-cargo.width/2 && b.max.x<=x+cargo.width/2,name+' x '+b.max.x)
      assert(b.min.z>=z-cargo.depth/2 && b.max.z<=z+cargo.depth/2,name+' z '+b.max.z)
      if(cargo.key==='coil')assert(b.min.x>x-cargo.width*.035,name+' '+b.min.x)
    })
  }
})
