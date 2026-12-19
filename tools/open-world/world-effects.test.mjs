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
const {buildings}=await import('./buildings.ts')
const {createCitySound,stepSurface,soundListener}=await import('./city-sound.ts')
const {createMotes}=await import('./motes.ts')
const {createWeather,precipitation}=await import('./weather.ts')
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

test('Город загружает только слышимые места и гасит записи при уходе, диалоге и скрытии',async t=>{
  const rain=precipitation.value
  precipitation.value=0
  t.after(()=>{precipitation.value=rain})
  const requests=[],players=[],gains=[]
  const param=()=>({value:0,setTargetAtTime(v){this.value=v},setValueAtTime(){},linearRampToValueAtTime(){}})
  const node=()=>({connect(next){this.next=next;return next},disconnect(){}})
  let ctx
  class Context {
    currentTime=0
    constructor(){ctx=this}
    createGain(){const gain={...node(),gain:param()};gains.push(gain);return gain}
    createStereoPanner(){return {...node(),pan:param()}}
    createBufferSource(){return {...node(),playbackRate:param(),start(){players.push(this)},stop(){this.stopped=true}}}
    async decodeAudioData(key){return {key,duration:7}}
    async resume(){}
    async suspend(){this.suspended=true}
    async close(){this.closed=true}
  }
  const doc=new EventTarget(),win=new EventTarget()
  win.clearTimeout=()=>{}
  win.setTimeout=callback=>{win.pause=callback}
  for(const [key,value] of Object.entries({document:doc,window:win,AudioContext:Context,fetch:async(url,{signal})=>{
    requests.push({url,signal})
    return {ok:!url.endsWith('shore.ogg'),arrayBuffer:async()=>url}
  }})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
  }
  const sound=createCitySound()
  const at=async (x,z,room,scene={},quiet=false)=>{
    for(let i=0;i<2;i++){
      ctx.currentTime+=.1
      sound.update(x,z,0,room,quiet,scene)
      await new Promise(resolve=>setImmediate(resolve))
    }
  }
  const local=key=>players.find(p=>p.buffer.key.endsWith('/places/'+key+'.ogg'))
  const gain=key=>local(key).next.next
  const world=(x,z)=>{const [u,v]=toWorld(x,z);return {x:u,z:v}}
  assert.equal(requests.length,0)
  sound.setSound(true)
  await at(1104,216)
  assert.ok(requests.every(r=>!r.url.includes('/places/')))
  await at(1210,216)
  assert.ok(local('lake')&&!local('shore'))
  assert.ok(gain('lake').next.pan.value>0)
  await at(1220,216)
  assert.ok(gain('lake').next.pan.value<0)
  assert.equal(requests.filter(r=>r.url.endsWith('shore.ogg')).length,1)
  const forge=buildings.find(b=>b.kind==='forge'),mill=buildings.find(b=>b.model==='Mill')
  await at(forge.x,forge.z,forge)
  assert.ok(local('hammer'))
  assert.equal(gain('lake').gain.value,0)
  await at(mill.x,mill.z,mill)
  assert.ok(local('347628')&&local('156653'))
  const inn=buildings.find(b=>b.kind==='tavern'),fire=world(inn.x+2,inn.z)
  await at(inn.x,inn.z,inn,{fire,upstairs:true})
  assert.ok(!local('539811')&&!local('707262'))
  await at(inn.x,inn.z,inn,{fire},true)
  assert.ok(local('539811')&&local('707262'))
  assert.equal(gains[0].gain.value,.15)
  await at(inn.x,inn.z,{...inn,kind:'hall'},{fire})
  assert.ok(local('717579'))
  assert.equal(gains[0].gain.value,1)
  await at(1104,216,undefined,{fire:world(1105,216),caravan:{cart:world(1113,216),horse:world(1110,216)}})
  assert.ok(local('220786')&&local('437092')&&local('479797')&&local('549882'))
  await at(1104,216)
  assert.equal(gain('437092').gain.value,0)
  await at(600,600,undefined,{caravan:{cart:world(602,600),horse:world(605,600)}})
  assert.ok(local('479730'))
  doc.hidden=true
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.ok(local('479730').stopped)
  win.pause()
  assert.ok(ctx.suspended)
  assert.ok(requests.filter(r=>r.url.includes('/places/')).every(r=>r.signal.aborted))
  doc.hidden=false
  doc.dispatchEvent(new Event('visibilitychange'))
  sound.setSound(false)
  const count=requests.length
  await at(1210,216)
  assert.equal(requests.length,count)
  sound.dispose()
  assert.ok(ctx.closed&&requests.every(r=>r.signal.aborted))
})
