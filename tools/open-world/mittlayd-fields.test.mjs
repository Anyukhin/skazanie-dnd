import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'

registerHooks({resolve(s,c,next){
  if (s.endsWith('.json')) return {...next(s,c),importAttributes:{type:'json'}}
  if (s.startsWith('.') && !/\.[cm]?[jt]s$/.test(s)) s+='.ts'
  return next(s,c)
}})
import { readFileSync } from 'node:fs'
import { Scene, Vector3 } from 'three'
const { buildings, blocked, inside }=await import('./buildings.ts')
const { streets }=await import('./interiors-streets.ts')
const { ferryPath, farmClearing, farmAtlas, placeMittlaydFields }=await import('./mittlayd-fields.ts')
const { bankAt }=await import('./ferry-trip.ts')
const { heightAt, waterAt, roadDistance }=await import('./terrain.ts')
const { toAtlas }=await import('./world-space.ts')
const { landscape }=await import('./vegetation.ts')

test('От площади до зоны посадки можно пройти по тропе между домами и садами',()=>{
  const trees=landscape(), lots=streets(), {pixels,width}=farmAtlas()
  assert.equal(bankAt(...ferryPath[0]),'south')
  for(let i=1;i<ferryPath.length;i++){
    const [a,b]=ferryPath[i-1],[u,v]=ferryPath[i]
    const count=Math.ceil(Math.hypot(u-a,v-b)*10)
    for(let n=0;n<=count;n++){
      const x=a+(u-a)*n/count,z=b+(v-b)*n/count
      assert(!waterAt(x,z) && !inside(x,z) && !blocked(x,z) && !trees.blocked(x,z),[x,z].join())
      assert(farmClearing(x,z,1.02))
      const k=2*(Math.floor((z-664)*4)*width+Math.floor((x-1032)*4))
      assert(pixels[k]<16 && pixels[k+1]===0)
      for(const [j,house] of buildings.entries()){
        if(house.placeId!=='astohan-mittlayd')continue
        const c=Math.cos(house.yaw), s=Math.sin(house.yaw)
        for(const p of lots[j]){
          const dx=Math.abs((x-house.x)*c-(z-house.z)*s-p.x)-(p.turn%2?p.d:p.w)/2
          const dz=Math.abs((x-house.x)*s+(z-house.z)*c-p.z)-(p.turn%2?p.w:p.d)/2
          assert(Math.hypot(Math.max(0,dx),Math.max(0,dz))>=.32,[x,z,p.key].join())
        }
      }
    }
  }
  assert(!farmClearing(1030,720,1))
  assert(farmClearing(1040,686,8))
})

test('Обе нивы стоят на рельефе вдали от дорог и отсекаются за городом',async t=>{
  const fetch=globalThis.fetch
  t.after(()=>{globalThis.fetch=fetch;delete globalThis.ProgressEvent})
  globalThis.ProgressEvent=class{}
  globalThis.fetch=async req=>new Response(readFileSync(new URL(req.url)))
  const scene=new Scene()
  const update=await placeMittlaydFields(scene)
  assert.equal(scene.children.length,2)
  const p=new Vector3()
  for(const bed of scene.children){
    assert(bed.isInstancedMesh && bed.geometry.attributes.color && bed.count>0)
    for(let i=0;i<bed.count;i++){
      p.fromArray(bed.instanceMatrix.array,16*i+12)
      const [x,z]=toAtlas(p.x,p.z)
      assert(Math.abs(heightAt(x,z)-p.y)<.001)
      assert(roadDistance(x,z)>4 && !blocked(x,z,1) && !inside(x,z))
      assert(farmClearing(x,z,.02))
    }
  }
  update(1104,216)
  assert(scene.children.every(p=>!p.visible))
  update(1054,720)
  assert(scene.children.every(p=>p.visible))
})
