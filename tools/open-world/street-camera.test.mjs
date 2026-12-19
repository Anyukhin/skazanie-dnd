import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import * as T from 'three'
import {battleDistance,battleEyeHeight,shieldsHero,streetCamera} from './street-camera.ts'

const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier.endsWith('.css'))return {url:'data:text/javascript,export default {}',shortCircuit:true}
  if(specifier.endsWith('.json'))return {...next(specifier,context),importAttributes:{type:'json'}}
  if(specifier.startsWith('.')&&!specifier.split('/').pop().includes('.'))specifier+='.ts'
  return next(specifier,context)
}})
const {createFieldCasting}=await import('./field-casting.ts')
const {heightAt}=await import('./terrain.ts')
const {landscape}=await import('./vegetation.ts')
const {toWorld,toAtlas}=await import('./world-space.ts')
hooks.deregister()

const from={yaw:0,tilt:.13,range:5},to={yaw:.92,tilt:.45,range:8.5}
const wide=1440/828,narrow=1006/771

for(const id of ['fireball','weapon'])test(id+' · журнал сужает кадр, камера ждёт урон и плавно переходит к противнику',t=>{
  const labels=[]
  globalThis.document={hidden:false,body:{append:node=>labels.push(node)},
    createElement:()=>({dataset:{},style:{},remove(){labels.splice(labels.indexOf(this),1)}})}
  t.after(()=>{delete globalThis.document})
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture())
  const scene=new T.Scene(),hero=new T.Group(),camera=new T.PerspectiveCamera(54,wide,.08,4000)
  const [x,z]=toWorld(1104,216)
  hero.position.set(x,3,z)
  camera.position.set(x,6,z+5)
  camera.lookAt(hero.position)
  camera.updateMatrixWorld()
  const center=new T.Vector3(x-4,3,z-8)
  const initial=center.clone().project(camera)
  camera.aspect=narrow
  const field={dataset:{},addEventListener(){}},view={floor:0,allies:[]}
  const played=[]
  const caster=createFieldCasting({scene,camera,field,hero,actorRoot:()=>hero,onCancel(){},onCue:id=>played.push(id)})
  const impact={x:1100,z:208,floor:0}
  const event={eventId:'a',id,actorId:'self',from:{x:1104,z:216,floor:0},to:impact,radiusFeet:20,
    damage:[{...impact,amount:9}],strike:id==='weapon'?{id:'a:strike',kind:'strike',attackKind:'ranged',hit:true,durationMs:1050}:undefined}
  const pan=streetCamera(from,to,wide)
  assert.equal(pan.update(.06,false,narrow).t,0)
  caster.play(event)
  let number=false,afterFlight=false
  for(let i=0;i<200&&caster.presenting();i++){
    const current=pan.update(.04,caster.presenting(),narrow)
    assert.deepEqual(current.view,from)
    camera.zoom=current.zoom
    camera.updateProjectionMatrix()
    assert.ok(Math.abs(center.clone().project(camera).x-initial.x)<1e-8)
    caster.update(.04,view)
    if(i===5)caster.play(event)
    if(labels.some(node=>node.textContent==='−9')){
      number=true
      if(!scene.getObjectByName(id==='weapon'?'field-strike':'field-spell-effect'))afterFlight=true
    }
  }
  assert.ok(number&&afterFlight)
  assert.deepEqual(played,[id])
  assert.equal(caster.presenting(),false)
  const first=pan.update(.04,false,narrow)
  assert.ok(first.t>0&&first.t<.02)
  const end=pan.update(.8,false,narrow)
  assert.equal(end.zoom,1)
  assert.equal(end.t,1)
  assert.ok(Math.abs(end.view.yaw-to.yaw)<1e-8)
})

test('Управление мышью навсегда отменяет автоматический поворот текущего перехода',()=>{
  const pan=streetCamera(from,to,wide)
  pan.update(.04,true,narrow)
  pan.manual()
  assert.equal(pan.update(.04,true,narrow).view,undefined)
  assert.equal(pan.update(.8,false,narrow).view,undefined)
})

test('Восточный выгон · после входа в бой камера видит Ингвара и дозорных с первого кадра',()=>{
  const forest=landscape()
  const step=1.524
  const hero={x:1190-11.5*step,z:299+2.5*step}
  const [x,z]=toWorld(hero.x,hero.z)
  const yaw=Math.atan2(11,-2),tilt=.45,base=heightAt(hero.x,hero.z)+1
  const at=d=>toAtlas(x-Math.sin(yaw)*d,z+Math.cos(yaw)*d)
  // Прежняя камера упиралась в сосну и скрывала героя на расстоянии 38 см.
  assert.equal(forest.blocked(...at(.63*Math.cos(tilt))),true)
  const distance=battleDistance(8.5,.38,.001,true)
  const eye=battleEyeHeight(base,tilt,distance,d=>heightAt(...at(d)))
  const camera=new T.PerspectiveCamera(54,1148/831,.075,380)
  camera.position.set(x-Math.sin(yaw)*Math.cos(tilt)*distance,eye,z+Math.cos(yaw)*Math.cos(tilt)*distance)
  camera.lookAt(x+Math.sin(yaw)*1.5,base-Math.sin(tilt)*1.5+1.15,z-Math.cos(yaw)*1.5)
  camera.updateMatrixWorld()
  assert.ok(distance>1.12)
  assert.ok(eye-heightAt(...toAtlas(camera.position.x,camera.position.z))>4)
  const trees=forest.cells.flat().filter(p=>p.height>5&&Math.hypot(p.x-hero.x,p.z-hero.z)<10)
  const covered=trees.filter(p=>{
    const [u,v]=toWorld(p.x,p.z)
    return shieldsHero({...p,x:u,z:v},x,z,camera.position)
  })
  assert.ok(covered.some(p=>Math.hypot(p.x-hero.x,p.z-hero.z)<.5))
  assert.ok(covered.length<trees.length/2)
  for(const [dx,dz] of [[0,0],[11,2],[12,-1],[16,2]]){
    const u=x+dx*step,v=z+dz*step
    for(const dy of [0,1.8]){
      const screen=new T.Vector3(u,heightAt(...toAtlas(u,v))+dy,v).project(camera)
      assert.ok(Math.abs(screen.x)<.8&&Math.abs(screen.y)<.64&&Math.abs(screen.z)<1,JSON.stringify(screen))
    }
  }
})

test('Высота растёт на гребне, свободная камера и ограничение стеной сохраняются',()=>{
  const tilt=.45
  assert.equal(battleEyeHeight(1,tilt,8,()=>0),1+8*Math.sin(tilt))
  const y=battleEyeHeight(1,0,8,d=>d===4?3:0)
  assert.ok(1+(y-1)*.5>3)
  assert.ok(battleEyeHeight(1,-.11,8,()=>0)>=1.8)
  assert.equal(battleDistance(1.7,7,.01,true),1.7)
  assert.equal(battleDistance(8.5,4,.02,false),4.13)
})
