import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import * as T from 'three'
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier.endsWith('.json'))return {...next(specifier,context),importAttributes:{type:'json'}}
  if(specifier.startsWith('.')&&!specifier.split('/').pop().includes('.'))specifier+='.ts'
  return next(specifier,context)
}})
const {toWorld,toAtlas}=await import('./world-space.ts')
const {heightAt}=await import('./terrain.ts')
const {stepSurface,soundListener}=await import('./city-sound.ts')
const {createMotes}=await import('./motes.ts')
const {createWeather}=await import('./weather.ts')
hooks.deregister()

test('Шаги определяют материал в атласе, слышимость источника зависит от расстояния в метрах',()=>{
  assert.equal(stepSurface(...toWorld(1064,739)),'wood')
  assert.equal(stepSurface(...toWorld(1104,196.3)),'stone')
  for(const [x,z,u,v] of [[1104,216,1149,216],[986,685,1000,690],[660,970,645,980]]){
    const [a,b]=toWorld(x,z),[c,d]=toWorld(u,v)
    assert.equal(soundListener(x,z).distance({x:u,z:v}),Math.hypot(a-c,b-d))
  }
})

test('Пыльца у опушки совпадает с деревом сцены и высотой земли, при входе скрывается',()=>{
  const scene=new T.Scene()
  const trees=new T.InstancedMesh(new T.BufferGeometry(),new T.MeshBasicMaterial(),1)
  trees.name='vegetation/oak'
  scene.add(trees)
  const update=createMotes(scene)
  const cloud=scene.getObjectByName('Пыльца и светлячки')
  for(const [x,z] of [[1026,595],[986,697],[970,723]]){
    const [u,v]=toWorld(x,z)
    trees.setMatrixAt(0,new T.Matrix4().makeTranslation(u,heightAt(x,z),v))
    update(x,z,0,false)
    assert.ok(cloud.visible,JSON.stringify({x,z,base:heightAt(x,z)}))
    const p=cloud.geometry.attributes.position
    for(let i=0;i<cloud.geometry.drawRange.count;i++){
      assert.ok(Math.hypot(p.getX(i)-u,p.getZ(i)-v)<8.01)
      assert.ok(Math.abs(p.getY(i)-heightAt(...toAtlas(p.getX(i),p.getZ(i))))<.001)
    }
    update(x,z,1,true)
    assert.equal(cloud.visible,false)
  }
})

test('Дождь следует за камерой на дальнем причале, при входе исчезает и возвращается снаружи',()=>{
  const scene=new T.Scene()
  const weather=createWeather(scene,new T.ShaderMaterial(),new T.Fog(0xffffff,18,720),new T.DirectionalLight(),new T.HemisphereLight(),true,null)
  for(const [x,z,inside] of [[1035,675,false],[631,998,false],[618,986,true],[631,998,false]]){
    const [u,v]=toWorld(x,z)
    const eye=new T.Vector3(u,2,v)
    weather.update(.2,'rain',eye,inside,0,0)
    assert.equal(scene.children[0].visible,!inside)
    assert.deepEqual(scene.children[0].position.toArray(),eye.toArray())
  }
})
