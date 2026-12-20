import {strict as assert} from 'node:assert'
import {registerHooks} from 'node:module'
import test from 'node:test'
import * as T from 'three'

// Реальные камера и луч Three. Изолируем только загрузку GLB и построение
// всего материка, оставив под ногами небольшой склон с известным уклоном.
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier.endsWith('.css'))return {url:'data:text/javascript,export default {}',shortCircuit:true}
  if(specifier==='./world-space'||specifier==='./world')return next(specifier+'.ts',context)
  if(specifier==='./interiors-streets')return {url:'data:text/javascript,export const exitsRelocated=()=>false',shortCircuit:true}
  const stub=specifier==='./terrain'
    ? 'export const waterAt=()=>false,heightAt=(x,z)=>2+.12*(x-100)-.23*(z-200)'
    : specifier==='../../src/actor-models'&&context.parentURL.endsWith('/camp-battle.ts')
      ? 'export const pointBoneAt=()=>{},actorFigureHeight=()=>1.75,createActorModel=()=>new Promise(()=>{}),DEFAULT_ACTOR_MODEL_MANIFEST={},loadActorModelManifest=async()=>({}),resolveModelProfile=()=>{}'
      : ''
  if(stub)return {url:'data:text/javascript,'+encodeURIComponent(stub),shortCircuit:true}
  if(specifier.endsWith('.json'))return {...next(specifier,context),importAttributes:{type:'json'}}
  if(specifier.startsWith('.')&&!/\.\w+$/.test(specifier))return next(specifier+'.ts',context)
  return next(specifier,context)
}})
const {createCampBattle,campPosition}=await import('./camp-battle.ts')
const {toWorld}=await import('./world-space.ts')
const {palm}=await import('./field-magic.ts')
const {createGroundItems,mountGroundItem}=await import('../../src/ground-item-visuals.ts')
const {publicWorldEffects,projectWorldCombat}=await import('../../src/open-world-combat.ts')
hooks.deregister()

function setup(residentModel){
  const starts=[],picks=[],nodes=new Set(),handlers={},hovers=[]
  function element(){
    return {
      append(item){nodes.add(item)},setAttribute(){},style:{},dataset:{},
      remove(){nodes.delete(this)},classList:{toggle(){}},
    }
  }
  const field={
    ownerDocument:{createElement:element,body:element()},addEventListener(name,fn){handlers[name]=fn},style:{},dataset:{},
    clientWidth:1000,clientHeight:800,getBoundingClientRect:()=>({width:1000,height:800,left:0,top:0}),
  }
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(54,1.25,.08,4000),local=new T.Group()
  const [cx,cz]=toWorld(100,200)
  camera.position.set(cx-1,8,cz+7)
  camera.lookAt(cx,2,cz)
  camera.updateMatrixWorld()
  const battle=createCampBattle(scene,camera,field,o=>picks.push(o),local,id=>starts.push(id),pick=>hovers.push(pick),residentModel)
  const hero={id:'p',actor:{label:'Игрок'},kind:'hero',x:3,y:4,alive:true}
  const enemy={id:'e',actor:{label:'Враг'},kind:'enemy',x:5,y:2,alive:true}
  const state={
    center:{x:100,z:200},originCell:{x:3.5,y:3.5},heroId:'p',locationId:'camp',actors:[hero,enemy],
    cells:[{x:3,y:3,blocked:false},{x:4,y:3,blocked:true}],battleLog:[],
  }
  function click(world){
    const v=world.clone().project(camera)
    battle.pick((1+v.x)*500,(1-v.y)*400)
  }
  battle.sync(state)
  battle.update(.01)
  return {battle,scene,local,hero,enemy,state,click,picks,nodes,starts,field,handlers,hovers}
}

test('На склоне выбирается точная точка в метрах и видимая фигура, закрытые места недоступны',()=>{
  const {battle,scene,state,enemy,click,picks}=setup()
  assert.equal(scene.children.find(n=>n.isLineSegments).geometry.attributes.position.count,0)
  const point={x:3*1.524+.41,z:3*1.524-.21}
  click(campPosition(state,{x:3,y:3,point}))
  assert.deepEqual(picks[0].cell,{x:3,y:3})
  assert(Math.hypot(picks[0].point.x-point.x,picks[0].point.z-point.z)<.01)
  click(campPosition(state,{x:4,y:3}))
  click(campPosition(state,{x:8,y:5}))
  assert.equal(picks.length,1)
  assert.deepEqual(battle.focus(),campPosition(state,enemy))
  click(battle.focus().clone().add(new T.Vector3(0,1,0)))
  assert.deepEqual(picks[1],{actorId:'e'})
  battle.sync(null)
})

test('Маршрут заканчивается в точке клика, скрытая фигура уходит, повторный вход сохраняет позицию',()=>{
  const {battle,scene,state,hero,nodes,local}=setup()
  const point={x:3*1.524+.41,z:3*1.524-.21}
  const end=campPosition(state,{x:3,y:3,point})
  battle.sync({...state,selectedCell:{x:3,y:3},selectedPoint:point,path:[{x:3,y:3}]})
  const route=scene.children.find(n=>n.isLineSegments).geometry.attributes.position
  assert(route.count>0)
  assert(Math.hypot(route.getX(route.count-3)-end.x,route.getZ(route.count-3)-end.z)<.001)
  const next={...state,actors:[{...hero,y:3,point}]}
  battle.sync(next)
  battle.update(.04)
  assert(!local.position.equals(end))
  assert.equal(battle.focus(),undefined)
  assert(![...nodes].some(node=>node.dataset.campActor))
  for(let i=0;i<60;i++)battle.update(.03)
  assert(local.position.equals(end))
  battle.sync(null)
  assert.equal(scene.children.length,0)
  battle.sync(next)
  battle.update(.03)
  assert(local.position.equals(end))
  battle.sync(null)
})

test('Перенос лагеря сохраняет пять футов между клетками и исходную высоту центра',()=>{
  for(const center of [{x:1104,z:216},{x:100,z:200}]) {
    const state={center,originCell:{x:3,y:4}}
    const start=campPosition(state,state.originCell)
    const [x,z]=toWorld(center.x,center.z)
    assert.deepEqual(start,new T.Vector3(x,2+.12*(center.x-100)-.23*(center.z-200),z))
    const end=campPosition(state,{x:4,y:4})
    assert(Math.abs(end.x-start.x-1.524)<1e-9)
    assert.equal(end.z,start.z)
  }
})
test('Прямая в метрах не сворачивает к центрам опор из журнала, обход сохраняет точный поворот',()=>{
  const {battle,scene,state,local,hero}=setup()
  const start={x:hero.x*1.524,z:hero.y*1.524}
  const end={x:start.x+2.94,z:start.z-.36}
  const dest={...hero,x:5,point:end}
  const path=[{x:4,y:3},{x:5,y:4}]
  battle.sync({...state,selectedCell:{x:5,y:4},selectedPoint:end,path,movementMode:true,
    preview:{point:end,path:[start,end],valid:true,label:'2,96 м'}})
  const line=scene.children.find(n=>n.isLineSegments).geometry.attributes.position
  const p=local.position.clone()
  for(let i=192;i<line.count;i++)assert(Math.abs(line.getZ(i)-p.z+.36*(line.getX(i)-p.x)/2.94)<.021)
  battle.sync({...state,actors:[dest],battleLog:[{id:'m',type:'move',actorId:hero.id,path,combatPath:[start,end]}]})
  battle.update(.1)
  assert(Math.abs(local.position.z-p.z+.36*(local.position.x-p.x)/2.94)<1e-8)
  for(let i=0;i<60;i++)battle.update(.02)
  assert(local.position.equals(campPosition(state,dest)))
  const turn={x:end.x-.2,z:end.z},target={x:turn.x,z:end.z+.27}
  battle.sync({...state,actors:[{...dest,point:target}],battleLog:[{id:'next',type:'move',actorId:hero.id,combatPath:[end,turn,target]}]})
  battle.update(.02)
  assert.equal(local.position.z,campPosition(state,dest).z)
  for(let i=0;i<15;i++)battle.update(.02)
  assert(local.position.equals(campPosition(state,{...dest,point:target})))
  battle.sync(null)
})

test('У крупной фигуры центр клика и опора разнесены на половину шага',()=>{
  const {battle,state,hero,local,click,picks}=setup()
  const actor={...hero,side:2}
  battle.sync({...state,actors:[actor],movementMode:true})
  const base=campPosition(state,hero)
  assert(Math.abs(local.position.x-base.x-.762)<1e-8)
  assert(Math.abs(local.position.z-base.z-.762)<1e-8)
  const point={x:3*1.524+.2,z:3*1.524-.1}
  click(campPosition(state,{...actor,point}))
  assert(Math.hypot(picks[0].point.x-point.x,picks[0].point.z-point.z)<.01)
  battle.sync(null)
})

test('Два заклинания создают живые эффекты над тем же склоном, звук срабатывает один раз, возврат молчит',()=>{
  const {battle,scene,state,starts}=setup()
  const cells=Array.from({length:64},(_,i)=>({x:i%8,y:Math.floor(i/8),blocked:false}))
  const cast=(id,spell,target='e')=>({
    event_type:'SpellCast',event_id:id,actor_id:'p',target_ids:[target],
    payload:{spell_id:spell,from:{x:3,y:4},to:{x:5,y:2}},
  })
  const events=[cast('arrow','magic-missile'),cast('heal','cure-wounds','p'),cast('secret','magic-missile','hidden')]
  const journal=[{id:'arrow',type:'spell',actorId:'p',spellId:'magic-missile',targetId:'e'}]
  const effects=publicWorldEffects({id:'turn',events},journal,new Set(['p','e']),()=>true)
  assert.deepEqual(effects.map(c=>c.spellId),['magic-missile','cure-wounds'])
  const next={...state,cells,effects}
  const played=new Set()
  battle.sync(next)
  for(let i=0;i<180;i++){
    battle.update(.025)
    if(i===5)battle.sync(structuredClone(next))
    const frame=scene.getObjectByName('world-combat-effect')
    if(!frame?.visible)continue
    frame.updateWorldMatrix(true,true)
    const box=new T.Box3().setFromObject(frame)
    if(box.isEmpty())continue
    assert(box.getCenter(new T.Vector3()).distanceTo(campPosition(state,state.actors[0]))<10)
    played.add(frame.userData.cueId)
  }
  assert.deepEqual([...played],effects.map(c=>c.id))
  assert.deepEqual(starts,[...played])
  assert.equal(scene.getObjectByName('world-combat-effect'),undefined)
  battle.sync(null)
  battle.sync(next)
  battle.update(.1)
  assert.deepEqual(starts,[...played])
  assert.equal(scene.getObjectByName('world-combat-effect'),undefined)
})

test('повтор журнала после скрытого хода не создаёт эффект, отозванная цель гасит уже запущенный',()=>{
  const {battle,scene,state,starts}=setup()
  const cells=Array.from({length:64},(_,i)=>({x:i%8,y:Math.floor(i/8),blocked:false}))
  const log=[{id:'fire',type:'spell',actorId:'p',spellId:'magic-missile',targetId:'e',from:{x:3,y:4},to:{x:5,y:2}}]
  const actors=new Set(['p','e'])
  const effects=publicWorldEffects(null,log,actors,()=>true)
  assert.equal(effects.length,1)
  assert.deepEqual(publicWorldEffects(null,log,actors,cell=>cell.x!==5),[])
  battle.sync({...state,cells,effects})
  battle.update(.1)
  assert.ok(scene.getObjectByName('world-combat-effect'))
  battle.sync({...state,cells,effects:[]})
  assert.equal(scene.getObjectByName('world-combat-effect'),undefined)
  battle.sync({...state,cells,effects})
  battle.update(.1)
  assert.deepEqual(starts,[effects[0].id])
})

test('В бою житель сохраняет модель и этаж, при смене места пересчитываются координаты и луч',()=>{
  const models=[]
  const {battle,hero,enemy,state,local,click,picks,scene}=setup(id=>{models.push(id);return {id,label:'Кузнец',kind:'npc'}})
  const street={...state,center:{...state.center,floor:1},actors:[hero,{...enemy,residentId:'e'}]}
  battle.sync(street)
  battle.update(.01)
  assert.deepEqual(models,['e'])
  assert.equal(scene.children.filter(child=>child.name==='Враг').length,1)
  assert.equal(battle.actorRoot('p'),local)
  assert.equal(local.position.y,campPosition(state,hero).y+4)
  assert.ok(battle.actorRoot('e').position.equals(campPosition(street,enemy)))
  click(campPosition(street,{x:3,y:3}))
  assert.deepEqual(picks[0].cell,{x:3,y:3})
  assert.ok(Math.abs(picks[0].point.x-3*1.524)<.01)
  battle.sync(null)
  assert.equal(battle.actorRoot('e'),undefined)
  assert.equal(scene.children.length,0)
})

test('Уличное открытие боя не проигрывается второй раз вместе с ответом противника',()=>{
  const cast=(id,extra)=>({event_type:'SpellCast',event_id:id,command_id:id,actor_id:'p',target_ids:['e'],
    payload:{spell_id:'magic-missile',from:{x:3,y:4},to:{x:5,y:2},...extra}})
  const events=[cast('street',{world_cast:true}),cast('combat',{})]
  const journal=[{id:'spell',type:'spell',actorId:'p',spellId:'magic-missile',targetId:'e',worldCast:true},
    {id:'arrow',type:'attack',actorId:'p',targetId:'e',worldWeapon:true,roll:{hit:false}}]
  const cues=publicWorldEffects({id:'turn',events},journal,new Set(['p','e']),()=>true)
  assert.deepEqual(cues.map(cue=>cue.id),['combat:projectile'])
})

test('Бой на улице берёт этаж и точные позиции с сервера, скрытый житель не передаётся в окно',()=>{
  const hero={id:'p',character:'Лада',x:0,y:0,hp:12}
  const center={location_id:'astohan-stormberg',x:1126,z:212,floor:1}
  const state={
    scene:{location_id:center.location_id,cells:[0,1,2].map(x=>({x,y:0,type:'floor',revealed:x!==2}))},
    enemies:[1,2].map(x=>({id:'resident-'+x,name:'Кузнец',alive:true,x,y:0,world_resident:true})),
    mechanics:{combat:{active:true,world_origin:{version:1,center,originCell:{x:0,y:0}}},
      positions:{p:{combat_point:{x:.16,z:.02}},'resident-1':{combat_point:{x:1.55,z:.02}}}},
  }
  const remote={...hero,id:'remote'}
  const battle=projectWorldCombat(state,hero,[hero,remote],{reachable:[],activeId:'p',selectedId:'resident-1'})
  assert.equal(projectWorldCombat({...state,worldBystander:center},remote,[hero,remote],{reachable:[]}),null)
  assert.equal(battle.center.floor,1)
  assert.equal(battle.street,true)
  const point={x:1.55,z:.02}
  const preview={point,path:[{x:.16,z:.02},point],spellId:'fireball',danger:true,valid:false,note:'Преграда',label:'1,4 м'}
  const project=()=>projectWorldCombat(state,hero,[hero],{reachable:[],preview})
  assert.equal(project().preview.note,'Преграда')
  assert.equal(project().preview.danger,true)
  preview.path.unshift({x:3,z:0})
  assert.equal(project().preview,undefined)
  assert.deepEqual(battle.actors.map(actor=>actor.residentId),[undefined,'resident-1'])
  assert.equal(battle.selectedId,'resident-1')
  const [a,b]=battle.actors.map(actor=>campPosition(battle,actor))
  assert.ok(Math.abs(b.x-a.x-1.39)<1e-8)
  state.mechanics.combat.active=false
  assert.equal(projectWorldCombat(state,hero,[hero],{reachable:[]}),null)
})

test('После первого удара герой возвращается в стойку, после выхода сохраняет высоту прогулки',()=>{
  const {battle,local}=setup()
  const actor=new T.Group(),poses=[]
  actor.setPose=pose=>poses.push(pose)
  local.add(actor)
  battle.update(.01)
  actor.setPose('attack')
  local.userData.fieldStrikeEnded=true
  battle.update(.01)
  battle.update(.01)
  assert.deepEqual(poses,['idle','attack','idle'])
  assert.equal(local.userData.fieldStrikeEnded,undefined)
  local.position.y=6
  battle.sync(null)
  assert.equal(local.position.y,6)
  assert.equal(actor.parent,local)
})
test('Боевой прицел даёт одну заливку на склоне и одну дугу в точную отметку. Стена не пропускает их',()=>{
  const {battle,scene,state,hero,nodes}=setup()
  const start={x:hero.x*1.524,z:hero.y*1.524},end={x:start.x+2.55,z:start.z-.18}
  const cells=Array.from({length:100},(_,i)=>({x:i%10,y:Math.floor(i/10),blocked:false}))
  const preview={spellId:'fireball',point:end,path:[start,end],radiusMeters:3.048,danger:true,valid:true,label:'2,6 м'}
  const data={...state,cells,edges:[],preview}
  battle.sync(data)
  battle.update(.02)
  const area=scene.getObjectByName('spell-ground-preview'),arc=scene.getObjectByName('spell-aim-arc')
  assert.ok(area.visible&&arc.visible)
  assert.equal(area.material.uniforms.radius.value,3.048)
  assert.equal(area.material.uniforms.warning.value,1)
  assert.ok([...nodes].some(n=>n.textContent?.includes('союзник')))
  assert.equal(scene.children.find(n=>n.isLineSegments).geometry.attributes.position.count,0)
  const exact=campPosition(data,{x:0,y:0,point:end})
  const position=arc.geometry.attributes.position
  assert.ok(new T.Vector3().fromBufferAttribute(position,position.count-1).distanceTo(exact.clone().add(new T.Vector3(0,.045,0)))<.001)
  const wall={x:4,y:4,dir:'e',kind:'door',blocksSight:true}
  battle.sync({...data,edges:[wall]})
  battle.update(.02)
  assert.equal(area.visible,false)
  assert.ok(position.getX(position.count-1)<exact.x)
  assert.ok([...nodes].some(n=>n.textContent?.includes('Преграда')))
  battle.sync({...data,edges:[{...wall,x:5}]})
  const floor=area.geometry.attributes.position,visible=area.geometry.attributes.coverage
  let lit=0,shadow=0
  for(let i=0;i<floor.count;i++){
    const dx=floor.getX(i)-exact.x,dz=floor.getZ(i)-exact.z
    if(Math.abs(dz)>.25)continue
    if(dx>1.5&&dx<2.5){assert.equal(visible.getX(i),0);shadow++}
    if(Math.abs(dx)<.3){assert.equal(visible.getX(i),1);lit++}
  }
  assert.ok(lit&&shadow)
  for(const [shape,corners] of [['square',4],['line',4],['cube',4],['cone',42],['sphere',0],['cylinder',0]]){
    battle.sync({...data,preview:{...preview,shape,directed:true}})
    assert.equal(area.material.uniforms.corners.value,corners)
    assert.equal(scene.children.filter(n=>n.name==='spell-ground-preview').length,1)
  }
  battle.sync({...data,preview:{...preview,spellId:undefined}})
  assert.equal(arc.parent,null)
  assert.equal(area.parent,null)
  assert.ok(scene.children.find(n=>n.isLineSegments).geometry.attributes.position.count>0)
  battle.sync(null)
  assert.equal(scene.children.length,0)
})

test('Боевой жест поднимает кисть мага, заряд и дуга совпадают, отмена и смена хода освобождают риг',async()=>{
  const {readFileSync}=await import('node:fs')
  const {GLTFLoader}=await import('three/examples/jsm/loaders/GLTFLoader.js')
  const file=readFileSync(new URL('../../public/assets/models/quaternius/heroes-d7ecad9ee5bd5e3f1283/mage-female.glb',import.meta.url))
  const loader=new GLTFLoader()
  loader.register(parser=>({name:'RigOnly',beforeRoot(){
    for(const node of parser.json.nodes){delete node.mesh;delete node.skin}
  }}))
  const {scene:model,animations}=await loader.parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.length),'')
  const mixer=new T.AnimationMixer(model)
  mixer.clipAction(T.AnimationClip.findByName(animations,'Idle_Loop')).play()
  mixer.update(.12)
  model.setPose=()=>{}
  const {battle,scene,local,state,hero,field}=setup()
  local.add(model)
  const frame=()=>{battle.beforePose();battle.update(.04)}
  frame()
  const hand=()=>palm(local,new T.Vector3())
  const rest=hand().y
  const cells=Array.from({length:100},(_,i)=>({x:i%10,y:Math.floor(i/10),blocked:false}))
  const data={...state,activeId:hero.id,casting:{spellId:'fireball'},cells,edges:[]}
  battle.sync(data)
  for(let i=0;i<10;i++)frame()
  assert.ok(hand().y>rest+.1)
  assert.equal(field.dataset.combatCharge,'fireball')
  const start={x:hero.x*1.524,z:hero.y*1.524},end={x:start.x+2.55,z:start.z-.18}
  const preview={spellId:'fireball',point:end,path:[start,end],radiusMeters:3.048,valid:true,label:'2,6 м'}
  battle.sync({...data,preview})
  frame()
  const orb=scene.getObjectByName('field-charge/fireball')
  const arc=scene.getObjectByName('spell-aim-arc')
  assert.ok(orb.position.distanceTo(hand())<1e-5)
  assert.ok(new T.Vector3().fromBufferAttribute(arc.geometry.attributes.position,0).distanceTo(hand())<.001)
  battle.sync({...data,casting:undefined})
  frame()
  assert.equal(orb.parent,null)
  assert.equal(arc.parent,null)
  for(let i=0;i<12;i++)frame()
  assert.ok(Math.abs(hand().y-rest)<1e-5)
  battle.sync(data)
  frame()
  battle.sync({...data,activeId:'e'})
  frame()
  assert.equal(scene.getObjectByName('field-charge/fireball'),undefined)
  assert.ok(Math.abs(hand().y-rest)<1e-5)
  battle.sync({...data,casting:{spellId:'light',color:'#ffffff'}})
  frame()
  const light=scene.getObjectByName('field-charge/light')
  assert.equal(light.children.find(n=>n.isPointLight).color.getHex(),0xffffff)
  battle.sync({...data,effects:[{id:'walk',kind:'move',actorId:'e',durationMs:600,path:[]}]})
  frame()
  assert.equal(light.parent,null)
  assert.equal(field.dataset.combatCharge,undefined)
  battle.sync(null)
})

test('Возврат с голосования без движения не заявляет прошлую точку повторно',()=>{
  const {battle,handlers,hovers,picks,state}=setup()
  const event={clientX:550,clientY:345,buttons:0}
  handlers.pointermove(event)
  battle.pick(event.clientX,event.clientY)
  const count=picks.length
  handlers.pointermove(event)
  assert.equal(hovers.length,1)
  assert.equal(picks.length,count)
  handlers.pointermove({...event,clientX:551})
  assert.equal(hovers.length,2)
  battle.sync({...state,activeId:'p',casting:{spellId:'fireball'}})
  handlers.pointermove({...event,clientX:551})
  assert.equal(hovers.length,3)
  battle.sync(null)
})

test('Бросок в лагере пролетает над склоном, завершается в точке сервера и не повторяется',()=>{
  for(const enabled of [true,false]){
    const {battle,hero,enemy,state,field,starts}=setup()
    const to={x:2,y:4}, from={x:enemy.x,y:enemy.y}
    const moved={...enemy,...to,prone:true,point:{x:3.21,z:6.14}}
    const log={id:'flight',type:'move',actorId:enemy.id,sourceActorId:hero.id,ally:false,from,to,actionId:'throw-creature'}
    const effects=publicWorldEffects(null,[log],new Set([hero.id,enemy.id]),()=>true)
    const next={...state,animationsEnabled:enabled,actors:[hero,moved],battleLog:[log],effects}
    const end=campPosition(next,moved)
    battle.sync(next)
    battle.update(.2)
    if(enabled){
      assert.equal(field.dataset.throwPhase,'lift')
      battle.sync({...next})
      battle.update(.55)
      assert.equal(field.dataset.throwPhase,'flight')
      assert(battle.actorRoot(enemy.id).position.y>end.y+1)
    }else assert.deepEqual(battle.actorRoot(enemy.id).position,end)
    battle.update(1.3)
    battle.update(.02)
    assert.deepEqual(battle.actorRoot(enemy.id).position,end)
    assert.equal(field.dataset.throwPhase,undefined)
    battle.sync(null)
    battle.sync(next)
    battle.update(.3)
    assert.deepEqual(battle.actorRoot(enemy.id).position,end)
    assert.deepEqual(starts,['flight'])
    battle.sync(null)
  }
})

test('Прыжок отталкивается, летит над склоном и заканчивается на уровне новой опоры',()=>{
  const {battle,hero,enemy,state,field,local,starts}=setup()
  const moved={...hero,x:5,y:2,point:{x:7.6,z:3.1}}
  const log={id:'leap',type:'move',actorId:hero.id,movementMode:'long_jump',from:{x:3,y:4},to:{x:5,y:2}}
  const effects=publicWorldEffects(null,[log],new Set([hero.id,enemy.id]),()=>true)
  const next={...state,actors:[moved,enemy],battleLog:[log],effects}
  const start=local.position.clone(),end=campPosition(next,moved)
  battle.sync(next)
  battle.update(.04)
  assert.equal(field.dataset.jumpPhase,'push')
  assert.deepEqual(local.position,start)
  battle.update(.39)
  assert.equal(field.dataset.jumpPhase,'flight')
  assert(local.position.y>Math.max(start.y,end.y))
  battle.update(.35)
  assert.equal(field.dataset.jumpPhase,'land')
  battle.update(.2)
  battle.update(.1)
  assert.equal(field.dataset.jumpPhase,undefined)
  assert.deepEqual(local.position,end)
  assert.deepEqual(starts,['leap'])
  battle.sync(null)
})

test('Один предмет в руке и на земле, после подбора метка уходит, при входе полёта нет',()=>{
  const {battle,scene,state,hero,field}=setup()
  const item={id:'on-ground',x:3,y:3,point:{x:4.71,z:4.39},catalog:'srd_5_2_1:torch',owner:hero.id}
  const next={...state,droppedItems:[item]}
  const meshes=()=>scene.children.filter(n=>n.name==='dropped-item')
  battle.sync(next)
  battle.update(.01)
  assert.equal(field.dataset.itemFlight,'true')
  assert.equal(meshes().length,1)
  const end=campPosition(state,item)
  assert(meshes()[0].position.y>end.y+.5)
  battle.sync({...next,animationsEnabled:false})
  battle.update(.01)
  assert.equal(field.dataset.itemFlight,undefined)
  assert.equal(meshes()[0].position.x,end.x)
  assert.equal(meshes()[0].position.z,end.z)
  battle.sync(null)
  assert.equal(meshes().length,0)
  battle.sync(next)
  battle.update(.01)
  assert.equal(field.dataset.itemFlight,undefined)
  assert.equal(meshes().length,1)
  battle.sync(state)
  assert.equal(meshes().length,0)
  battle.sync(null)
})

test('Воин замахивается факелом правой рукой, щит остаётся, при отмене возвращаются меч и поза',async()=>{
  const {readFileSync}=await import('node:fs')
  const {GLTFLoader}=await import('three/examples/jsm/loaders/GLTFLoader.js')
  const file=readFileSync(new URL('../../public/assets/models/quaternius/heroes-d7ecad9ee5bd5e3f1283/hero-male.glb',import.meta.url))
  const loader=new GLTFLoader()
  loader.register(parser=>({name:'RigOnly',beforeRoot(){
    for(const node of parser.json.nodes){delete node.mesh;delete node.skin}
  }}))
  const {scene:model,animations}=await loader.parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.length),'')
  const mixer=new T.AnimationMixer(model)
  mixer.clipAction(T.AnimationClip.findByName(animations,'Idle_Loop')).play()
  mixer.update(.12)
  const root=new T.Group(),scene=new T.Scene(),sword=new T.Group(),shield=new T.Group(),ring=new T.Group()
  root.add(model)
  sword.userData.equipmentSlot='main_hand'
  shield.userData.equipmentSlot='off_hand'
  model.getObjectByName('hand_r').add(sword,ring)
  model.getObjectByName('hand_l').add(shield)
  const hand=()=>model.getObjectByName('middle_01_r').getWorldPosition(new T.Vector3())
    .lerp(model.getObjectByName('middle_03_r').getWorldPosition(new T.Vector3()),.5)
  const rest=hand(),before=root.quaternion.clone()
  const items=createGroundItems(scene,1)
  const end=()=>new T.Vector3(4,0,1)
  items.sync([],end)
  items.sync([{id:'torch',catalog:'srd_5_2_1:torch',owner:'p'}],end,()=>root,0)
  items.update(200,true)
  const torch=scene.getObjectByName('dropped-item')
  const prop=readFileSync(new URL('../../public/assets/models/environment/quaternius/torch_metal.glb',import.meta.url))
  const propLoader=new GLTFLoader()
  propLoader.register(parser=>({name:'GeometryOnly',beforeRoot(){
    for(const mesh of parser.json.meshes)for(const primitive of mesh.primitives)delete primitive.material
  }}))
  const {scene:metal}=await propLoader.parseAsync(prop.buffer.slice(prop.byteOffset,prop.byteOffset+prop.length),'')
  const place=mountGroundItem(torch,metal,'srd_5_2_1:torch',1)
  place(0)
  const handle=()=>metal.getObjectByName('Torch_Metal').localToWorld(new T.Vector3(0,-.13,.232))
  assert(handle().distanceTo(hand())<1e-5)
  assert.equal(sword.visible,false)
  assert.equal(shield.visible,true)
  assert.equal(ring.visible,true)
  assert(hand().y>rest.y+.15)
  assert(hand().distanceTo(torch.position)<1e-5)
  assert(root.quaternion.angleTo(before)>.2)
  const cocked=hand()
  items.update(395,true)
  assert(hand().x>cocked.x+.3)
  assert(hand().distanceTo(torch.position)<1e-5)
  assert(handle().distanceTo(hand())<1e-5)
  items.update(403.2,true)
  const release=handle()
  items.update(403.21,true)
  place(.01/(1120*.58))
  assert(handle().distanceTo(release)<.001)
  items.update(680,true)
  assert(torch.position.y>hand().y)
  assert.equal(sword.visible,false)
  items.update(720,true,()=>false)
  assert.equal(sword.visible,true)
  assert(hand().distanceTo(rest)<1e-5)
  items.update(750,true)
  items.clear()
  assert.equal(sword.visible,true)
  assert(hand().distanceTo(rest)<1e-5)
  assert(root.quaternion.equals(before))
  assert.equal(torch.parent,null)
})
