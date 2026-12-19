import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'

registerHooks({resolve(s,c,next){
  if(s.startsWith('.')&&!s.endsWith('.ts')&&!s.endsWith('.js'))s+='.ts'
  return next(s,c)
}})
const {workshop}=await import('./city-workshop.ts')
const {refinedPropUrl}=await import('./city-props.ts')
const {buildings}=await import('./buildings.ts')
const {streets}=await import('./interiors-streets.ts')
const {furnish}=await import('./interiors-layout.ts')
const {citadelYard}=await import('./citadel-yard.ts')
const {furnishCitadel}=await import('./citadel-room.ts')
const {warehouseRooms,furnishWarehouse}=await import('./warehouse-room.ts')
const {heightAt}=await import('./terrain.ts')
const {citadelPost}=await import('./street-residents.ts')
const lots=streets()
const placed=[...buildings.flatMap((b,i)=>b.placeId==='astohan-stormberg'?[...furnish(b).props,...lots[i]]:[]),
  ...citadelYard(citadelPost,heightAt),...furnishCitadel().props,...warehouseRooms.flatMap(b=>furnishWarehouse(b).props)]

test('каждая модель мастерских встречается в городе, реестр ведёт к её локальному экспорту',()=>{
  const keys=new Set(placed.map(p=>p.key))
  assert(keys.size>100)
  for(const [key,url] of Object.entries(workshop)){
    assert(keys.has(key),key)
    assert.equal(refinedPropUrl(key),url)
    assert.equal(url,new URL('./city-props/'+key+'.glb',import.meta.url).href)
  }
})

test('мастерские поставляют GLB с опорой на пол, проверяемыми габаритами и встроенными текстурами',async()=>{
  for(const [key,url] of Object.entries(workshop)){
    const bytes=await readFile(new URL(url))
    assert.equal(bytes.readUInt32LE(0),0x46546c67,key)
    assert.equal(bytes.readUInt32LE(8),bytes.length,key)
    const gltf=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)))
    assert.equal(gltf.meshes.length,1,key)
    assert(gltf.buffers.every(b=>!b.uri),key)
    assert((gltf.images??[]).every(img=>img.bufferView!==undefined&&!img.uri),key)
    const parts=gltf.meshes[0].primitives
    assert(parts.length>0&&parts.length<=3,key)
    const bounds=parts.map(p=>gltf.accessors[p.attributes.POSITION])
    for(const axis of [0,1,2]){
      const min=Math.min(...bounds.map(b=>b.min[axis]))
      const max=Math.max(...bounds.map(b=>b.max[axis]))
      assert(Number.isFinite(max-min)&&max>min,key)
      if(axis===1)assert(Math.abs(min)<.02,key)
    }
    for(const p of parts){
      assert('COLOR_0' in p.attributes&&'TEXCOORD_0' in p.attributes,key)
      assert.equal(gltf.accessors[p.indices].count%3,0,key)
    }
    if(key==='detail_flower_bed'){
      const triangles=parts.reduce((sum,p)=>sum+gltf.accessors[p.indices].count/3,0)
      assert(triangles<=5000,'Многократно повторяемая клумба стала тяжелее')
    }
  }
})
