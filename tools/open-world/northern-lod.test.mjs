import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {Vector3} from 'three'
import {treeDetail} from './tree-detail.ts'
import {northernTrees,northernMid,northernFar} from './northern-trees.ts'

test('Детальность убывает в два этапа, движение около порога не переключает модель каждый кадр',()=>{
  const lod=treeDetail(),oak={species:'oak',x:0,y:0,z:0,height:10,rank:0}
  const level=d=>{
    let result='far'
    lod.begin()
    lod.add(oak,new Vector3(0,5.2,d),1)
    lod.flush(1,()=>{result='near'},()=>{result='far'},()=>{result='mid'})
    return result
  }
  assert.deepEqual([58,65,75,67,48,180,240,220,170].map(level),
    ['near','near','mid','mid','near','mid','far','far','mid'])
})
test('Каждое дерево попадает ровно в один пакет, ближний бюджет ограничен',()=>{
  const lod=treeDetail(),eye=new Vector3(0,4,0)
  const near=[],mid=[],far=[]
  lod.begin()
  for(let i=0;i<500;i++)lod.add({x:i/12,y:0,z:0,height:8,rank:0},eye,1)
  lod.flush(1,p=>near.push(p),p=>far.push(p),p=>mid.push(p))
  assert.equal(near.length,75)
  assert.equal(mid.length,305)
  assert.equal(new Set([...near,...mid,...far]).size,500)
})
test('Варианты дубов, берёз и сосен содержат всё меньше геометрии вдали',async()=>{
  async function triangles(url){
    const b=await readFile(new URL(url))
    const g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)))
    assert.ok((g.images??[]).every(img=>img.bufferView!==undefined&&!img.uri))
    return g.meshes.flatMap(m=>m.primitives).reduce((s,p)=>s+g.accessors[p.indices].count/3,0)
  }
  for(const key of Object.keys(northernMid)){
    const [near,mid,far]=await Promise.all([northernTrees[key],northernMid[key],northernFar[key.replace(/B$/,'')]].map(triangles))
    assert.ok(near>mid&&mid>far&&far>0,key)
  }
})
