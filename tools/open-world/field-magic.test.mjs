import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import * as T from 'three'
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier.endsWith('.css'))return {url:'data:text/javascript,export default {}',shortCircuit:true}
  if(specifier.endsWith('.json'))return {...next(specifier,context),importAttributes:{type:'json'}}
  if(specifier.startsWith('.')&&!specifier.split('/').pop().includes('.'))specifier+='.ts'
  return next(specifier,context)
}})
const {castingPose,palm,charge,scorchSurface,createScorches}=await import('./field-magic.ts')
const {waterAt,heightAt}=await import('./terrain.ts')
const {innRoom}=await import('./inn-floor.ts')
const {streetReactions}=await import('./street-reactions.ts')
const {fieldContact}=await import('../../src/field-effects.ts')
const {createCampEffects}=await import('./camp-battle-effects.ts')
const {createFieldCasting,damageLabel}=await import('./field-casting.ts')
const {toWorld,toAtlas}=await import('./world-space.ts')
hooks.deregister()

test('Огонь следует за видимой кистью при движении и смене модели',()=>{
  const root=new T.Group(),hidden=new T.Group(),wrist=new T.Bone()
  hidden.visible=false
  hidden.name='hand_r'
  wrist.name='handslot.r'
  root.add(hidden,wrist)
  wrist.position.set(.35,1,.1)
  root.position.set(6,0,9)
  const out=new T.Vector3()
  assert.equal(palm(root,out).x,6.35)
  root.position.x+=2
  assert.equal(palm(root,out).x,8.35)
  for(const id of ['fireball','shatter','circle-of-death']){
    const fx=charge(id)
    root.add(fx.group)
    fx.update(.1)
    const light=fx.group.children.find(c=>c.isPointLight)
    const before=light.intensity
    fx.update(.3)
    assert.notEqual(light.intensity,before)
    fx.dispose()
    assert.equal(fx.group.parent,null)
  }
})

test('Ожог не висит над водой или за краем второго этажа',()=>{
  const mark={id:'a',x:1033.6,z:640.1,radiusFeet:20,floor:0}
  assert.ok(waterAt(mark.x,mark.z))
  assert.equal(scorchSurface(mark,()=>false),undefined)
  assert.equal(scorchSurface({...mark,x:1104,z:216,floor:1},()=>false),undefined)
  const upstairs={...mark,x:1125,z:212,floor:1}
  const grid=scorchSurface(upstairs,()=>true)
  assert.ok(grid.index.count>0&&grid.index.count<48*48*6)
  for(const i of grid.index.array)assert.ok(Math.abs(grid.attributes.position.getY(i)-innRoom.y-.015)<.001)
  grid.dispose()
})

test('При переподключении след не дублируется и не вспыхивает повторно',t=>{
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture())
  const scene=new T.Scene(),marks=createScorches(scene,()=>false)
  const mark={id:'a',x:1104,z:216,radiusFeet:20,floor:0}
  marks.restore([mark])
  marks.add(mark)
  assert.equal(marks.update(.2,0),1)
  assert.equal(scene.children[0].children.length,0)
  assert.equal(marks.update(.2,1),0)
  marks.restore([])
  assert.equal(scene.children.length,0)
})

test('Отмена гасит ладонь, подтверждение даёт один пролёт, число и устойчивый след',t=>{
  const labels=[]
  globalThis.document={hidden:false,body:{append:node=>labels.push(node)},
    createElement:()=>({dataset:{},style:{},remove(){labels.splice(labels.indexOf(this),1)}})}
  t.after(()=>{delete globalThis.document})
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture())
  const scene=new T.Scene(),hero=new T.Group(),camera=new T.PerspectiveCamera()
  const [u,v]=toWorld(1104,216)
  hero.position.set(u,3,v)
  camera.position.set(u,12,v+6)
  camera.lookAt(hero.position)
  camera.updateMatrixWorld()
  const field={dataset:{},addEventListener(){}},view={floor:0,allies:[]}
  const caster=createFieldCasting({scene,camera,field,hero,actorRoot:()=>hero,onCancel(){},onCue(){}})
  caster.choose({id:'fireball',radiusFeet:20,rangeFeet:150})
  caster.update(.1,view)
  assert.equal(field.dataset.charge,'fireball')
  caster.cancel()
  assert.equal(field.dataset.charge,undefined)
  assert.equal(scene.getObjectByName('field-charge/fireball'),undefined)
  const to={x:1108,z:216,floor:0}
  const event={eventId:'a',id:'fireball',actorId:'self',from:{x:1104,z:216,floor:0},to,radiusFeet:20,damage:[{...to,amount:9}]}
  caster.play(event)
  caster.play(event)
  caster.restore([{id:event.eventId,...to,radiusFeet:event.radiusFeet}])
  caster.update(.4,view)
  assert.equal(field.dataset.fieldFlight,'1')
  assert.equal(field.dataset.scorches,'0')
  caster.update(1,view)
  assert.equal(field.dataset.fieldFlight,'0')
  assert.equal(field.dataset.scorches,'1')
  assert.equal(labels.filter(n=>n.textContent==='−9').length,1)
  caster.update(13,view)
  assert.equal(field.dataset.scorches,'1')
  assert.equal(scene.getObjectByName('field-spell-effect'),undefined)
  assert.equal(scene.getObjectByName('field-scorch/a').children.length,0)
  for(const id of ['shatter','circle-of-death']){
    caster.play({...event,eventId:id,id,radiusFeet:id==='shatter'?10:60})
    caster.update(.1,view)
    assert.ok(scene.getObjectByName('field-charge/'+id)?.visible)
    caster.update(2,view)
    assert.equal(scene.getObjectByName('field-charge/'+id),undefined)
    assert.equal(field.dataset.scorches,'1')
  }
  caster.play({...event,eventId:'unmarked'})
  caster.restore([{id:event.eventId,...to,radiusFeet:event.radiusFeet}])
  caster.update(3,view)
  assert.equal(scene.getObjectByName('field-scorch/unmarked'),undefined)
  const actor=new T.Group()
  const poses=[]
  actor.setPose=pose=>poses.push(pose)
  hero.add(actor)
  caster.play({...event,id:'weapon',eventId:'bow',strike:{id:'bow:strike',kind:'strike',attackKind:'ranged',hit:true,durationMs:1050}})
  caster.update(.4,view)
  assert.equal(poses[0],'ranged-attack')
  assert.equal(scene.getObjectByName('field-strike').children[0].visible,true)
  caster.update(.7,view)
  assert.equal(hero.userData.fieldStrikeEnded,true)
})

test('На реальном риге шаг и поворот не сбивают кисть, отмена плавно освобождает руку',async()=>{
  const {readFileSync}=await import('node:fs')
  const {GLTFLoader}=await import('three/examples/jsm/loaders/GLTFLoader.js')
  const file=readFileSync(new URL('../../public/assets/models/quaternius/heroes-d7ecad9ee5bd5e3f1283/mage-female.glb',import.meta.url))
  // Для проверки скелета достаточно узлов и исходных анимаций, без текстур и сетки.
  const loader=new GLTFLoader()
  loader.register(parser=>({name:'RigOnly',beforeRoot(){
    for(const node of parser.json.nodes){delete node.mesh;delete node.skin}
  }}))
  const {scene,animations}=await loader.parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.length),'')
  const root=new T.Group()
  root.add(scene)
  const mix=new T.AnimationMixer(scene)
  mix.clipAction(T.AnimationClip.findByName(animations,'Walk_Loop')).play()
  const pose=castingPose(root)
  const bones=['upperarm_r','lowerarm_r','hand_r'].map(name=>scene.getObjectByName(name))
  const local=node=>root.worldToLocal(node.getWorldPosition(new T.Vector3()))
  let previous,original
  for(let i=0;i<110;i++){
    pose.reset()
    if(original)for(let j=0;j<3;j++)assert.ok(bones[j].quaternion.angleTo(original[j])<1e-6)
    if(i<90)mix.update(.02)
    root.rotation.y=i*.065
    root.position.x=i*.055
    original=bones.map(b=>b.quaternion.clone())
    const before=bones.map(local)
    pose.update(.02,i<90,false)
    const [upper,lower,hand]=bones.map(local)
    assert.ok(upper.distanceTo(before[0])<1e-5)
    assert.ok(Math.abs(upper.distanceTo(lower)-before[0].distanceTo(before[1]))<1e-5)
    assert.ok(Math.abs(hand.distanceTo(lower)-before[1].distanceTo(before[2]))<1e-5)
    if(i>14&&i<90){
      assert.ok(hand.y>upper.y&&hand.z>upper.z+.24,JSON.stringify({upper,lower,hand}))
      assert.ok(root.worldToLocal(palm(root,new T.Vector3())).y>hand.y+.12)
    }
    if(previous)assert.ok(previous.distanceTo(hand)<.15,JSON.stringify({i,previous,hand}))
    previous=hand
  }
  for(let j=0;j<3;j++)assert.ok(bones[j].quaternion.angleTo(original[j])<1e-6)
})

test('У фонтана след прилегает к мостовой, угли остывают и остаётся сажа',t=>{
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture())
  const scene=new T.Scene(),marks=createScorches(scene,()=>false)
  const mark={id:'plaza',x:1098.2,z:214.48,radiusFeet:20,floor:0}
  marks.add(mark)
  const [mesh]=scene.children,heat=mesh.children[0]
  const points=mesh.geometry.attributes.position
  for(const i of mesh.geometry.index.array){
    const x=points.getX(i),z=points.getZ(i)
    assert.ok(Math.hypot(x,z)<=6.097)
    const [a,b]=toAtlas(x+mesh.position.x,z+mesh.position.z)
    assert.ok(Math.abs(points.getY(i)-heightAt(a,b)-.015)<.001)
  }
  marks.update(1,0)
  assert.ok(heat.material.opacity>.8)
  marks.update(7,0)
  assert.ok(heat.material.opacity<.45&&heat.material.opacity>0)
  marks.update(4,0)
  assert.equal(mesh.children.length,0)
  assert.equal(mesh.parent,scene)
})

test('Портреты не перекрывают урон у левого края, за границами кадра цифры исчезают',()=>{
  const boxes=[{left:12,right:100,top:64,bottom:152}]
  const chest=new T.Vector3(-.84,.32,.5),head=new T.Vector3(-.84,.55,.5)
  const spot=damageLabel(chest,head,1000,700,boxes)
  assert.ok(spot.left-30>100)
  assert.equal(damageLabel(new T.Vector3(-1.01,0,0),head,1000,700,boxes),undefined)
  assert.equal(damageLabel(new T.Vector3(0,0,1.1),head,1000,700,boxes),undefined)
  assert.equal(damageLabel(new T.Vector3(0,0,0),head,1000,700,boxes).left,500)
})

test('В бою жар появляется при попадании, при восстановлении видна только сажа',t=>{
  globalThis.document={hidden:false,body:{append(){}},createElement:()=>({dataset:{},style:{}})}
  t.after(()=>{delete globalThis.document})
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture())
  const scene=new T.Scene(),hero=new T.Group(),camera=new T.PerspectiveCamera()
  const field={dataset:{},addEventListener(){}},view={floor:0,allies:[]}
  const battle=createCampEffects(scene,({x,y})=>new T.Vector3(x,0,y),1.524,()=>{})
  const caster=createFieldCasting({scene,camera,field,hero,burstPhase:battle.burstPhase})
  const grid={locationId:'stormberg',heroId:'hero',actors:[{id:'hero',x:3,y:4,side:1}],
    cells:Array.from({length:225},(_,i)=>({x:i%15,y:Math.floor(i/15)}))}
  const cue={id:'a:burst',actorId:'hero',kind:'burst',spellId:'fireball',school:'evocation',targetIds:[],
    origin:{x:3,y:4},center:{x:7,y:7},shape:'sphere',originMode:'point',sizeFeet:20,durationMs:2400}
  const mark={id:'a',x:1098.2,z:214.48,radiusFeet:20,floor:0}
  battle.sync(grid)
  battle.sync({...grid,effects:[cue]})
  caster.restore([mark])
  assert.equal(scene.getObjectByName('field-scorch/a'),undefined)
  battle.update(.1)
  caster.update(.1,view)
  assert.equal(field.dataset.scorches,'0')
  for(let i=0;i<20;i++){battle.update(.1);caster.update(.1,view)}
  assert.equal(scene.getObjectByName('field-scorch/a').children.length,1)
  caster.restore([])
  battle.sync(null)
  battle.sync({...grid,effects:[cue]})
  caster.restore([mark])
  assert.equal(scene.getObjectByName('field-scorch/a').children.length,0)
})

for(const spellId of ['fireball','shatter','circle-of-death']){
  test('Повторный удар в бою по прохожим без второго эффекта и звука · '+spellId,t=>{
    const nodes=[],sounds=[]
    globalThis.document={hidden:false,body:{append:n=>nodes.push(n)},
      createElement:()=>({dataset:{},style:{},remove(){}})}
    t.after(()=>{delete globalThis.document})
    const scene=new T.Scene(),hero=new T.Group(),camera=new T.PerspectiveCamera(54,1,.05,180)
    const field={dataset:{},clientWidth:800,clientHeight:800,addEventListener(){}}
    const battle=createCampEffects(scene,({x,y})=>new T.Vector3(x,0,y),1.524,id=>sounds.push(id))
    const caster=createFieldCasting({scene,camera,field,hero,burstPhase:battle.burstPhase,onCue:id=>sounds.push(id)})
    const city=streetReactions(()=>[],()=>true)
    const impact={phase:battle.burstPhase,damage:caster.showDamage}
    const grid={locationId:'stormberg',heroId:'hero',actors:[{id:'hero',x:3,y:4,side:1}],
      cells:Array.from({length:1089},(_,i)=>({x:i%33,y:Math.floor(i/33)}))}
    const cue={id:'repeat:burst',actorId:'hero',kind:'burst',spellId,school:'evocation',targetIds:[],
      origin:{x:3,y:4},center:{x:16,y:16},shape:'sphere',originMode:'point',
      sizeFeet:spellId==='shatter'?10:spellId==='fireball'?20:60,durationMs:2400}
    const position={x:1098.2,z:214.48,floor:0}
    const [x,z]=toWorld(position.x,position.z)
    camera.position.set(x,7,z+8)
    camera.lookAt(x,heightAt(position.x,position.z)+1,z)
    camera.updateMatrixWorld()
    const hit={residentId:'a',position,damage:17,hp:0,dead:true}
    const entry={id:'repeat',type:'spell',spellId,worldHits:[hit]}
    const residents=[{...hit,id:'a',maxHp:8}]
    battle.sync(grid)
    city.sync([],[],[],0,false,position,impact)
    battle.sync({...grid,effects:[cue]})
    city.sync(residents,[{...entry,worldHits:[hit,{...hit,residentId:'hidden',damage:7}]}],[],0,false,position,impact)
    city.sync(residents,[entry],[],0,false,position,impact)
    const damage=()=>nodes.filter(n=>n.className==='field-spell-damage')
    let contact
    for(let i=1;i<=52;i++){
      battle.update(.05)
      city.expire(i*.05)
      caster.update(.05,{floor:0,allies:[]})
      if(!damage().length)assert.equal(city.pose('a',i*.05).still,false)
      else if(!contact){
        contact=i
        assert.equal(damage()[0].hidden,false)
        assert.ok(battle.burstPhase(entry.id)>=fieldContact(spellId))
        assert.equal(scene.getObjectByName('field-spell-effect'),undefined)
      }
    }
    assert.ok(contact>1)
    assert.ok(city.pose('a',4).still)
    assert.deepEqual(sounds,['repeat:burst'])
    assert.deepEqual(damage().map(n=>n.textContent),['−17'])
    city.sync(residents,[entry],[],4,false,position,impact)
    city.expire(5)
    assert.equal(damage().length,1)
  })
}
