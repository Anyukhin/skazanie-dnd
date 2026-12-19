import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {Vector3} from 'three'
import {treeDetail} from './tree-detail.ts'
import {northernMid,northernTrees} from './northern-trees.ts'

const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier.endsWith('.json'))return {...next(specifier,context),importAttributes:{type:'json'}}
  if(specifier.startsWith('.')&&!specifier.split('/').pop().includes('.'))specifier+='.ts'
  return next(specifier,context)
}})
const {queuePlant}=await import('./vegetation-models.ts')
const {landscape}=await import('./vegetation.ts')
hooks.deregister()

test('При приближении к сухостою и соседним посадкам нет пропусков или двойной отрисовки',()=>{
  const trees=landscape().cells.flat().filter(p=>!['bush','shrub','stone','crag'].includes(p.species))
  const batch=keys=>new Map(keys.map(key=>[key,{queue:[]}]))
  const mid=batch(Object.keys(northernMid))
  const full=batch([...Object.keys(northernTrees),'snag','twisted'])
  const lod=treeDetail()
  const species=new Set()
  for(const tree of trees){
    species.add(tree.species)
    for(const distance of [120,30,120]){
      lod.begin()
      assert.ok(lod.add(tree,new Vector3(tree.x+distance,tree.y+tree.height*.52,tree.z),1.2))
      lod.flush(1,p=>queuePlant(p,full,full),()=>assert.fail('Недостижимая дальняя зона'),p=>queuePlant(p,mid,full))
    }
  }
  assert.ok(species.has('snag')&&species.has('twisted'))
  const count=groups=>[...groups.values()].reduce((n,b)=>n+b.queue.length,0)
  assert.equal(count(mid)+count(full),trees.length*3)
  for(const key of ['snag','twisted'])assert.equal(full.get(key).queue.length,trees.filter(p=>p.species===key).length*3)
  assert.ok(count(mid)>0)
})

test('Нет промежуточного пакета — используется исходная модель именно этой породы',()=>{
  const oak={species:'oak',x:0,z:0},original={queue:[]},unrelated={queue:[]}
  const full=new Map([['oak',original],['pine',unrelated]])
  queuePlant(oak,new Map(),full,'oakB')
  assert.deepEqual(original.queue,[oak])
  assert.deepEqual(unrelated.queue,[])
  assert.throws(()=>queuePlant(oak,new Map(),new Map()),/oak/)
})
