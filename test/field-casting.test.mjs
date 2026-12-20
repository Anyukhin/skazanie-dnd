import {strict as assert} from 'node:assert'
import test from 'node:test'
import * as T from 'three'
import {createServer} from 'vite'

const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
const load=name=>vite.ssrLoadModule('/tools/open-world/'+name+'.ts')
const [{createFieldCasting},{toWorld,toAtlas},{heightAt,waterAt},{innRoom,isStair,floorHeight},{inside}]=await Promise.all(['field-casting','world-space','terrain','inn-floor','buildings'].map(load)).finally(()=>vite.close())

function setup(t){
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture())
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(54,1,.05,180),hero=new T.Group()
  const labels=[],picks=[],cues=[],cancels=[]
  const field={dataset:{},addEventListener(){},getBoundingClientRect:()=>({left:0,top:0,width:800,height:800})}
  globalThis.document={body:{append:node=>labels.push(node)},createElement:()=>({style:{},dataset:{},remove(){this.removed=true}})}
  t.after(()=>{delete globalThis.document})
  const cast=createFieldCasting({scene,camera,hero,field,onPick:p=>picks.push(p),onCue:id=>cues.push(id),onCancel:()=>cancels.push(true)})
  function point(x,z){
    const [u,v]=toWorld(x,z)
    return new T.Vector3(u,heightAt(x,z),v)
  }
  function aimAt(x,z,allies=[],floor=0){
    camera.position.copy(point(x,z))
    camera.position.y+=20
    camera.lookAt(point(x,z))
    camera.updateMatrixWorld()
    cast.beforePose()
    cast.update(.016,{floor,allies})
  }
  hero.position.copy(point(1104,224))
  return {scene,cast,labels,picks,cues,cancels,aimAt,hero,point,field}
}

test('Прогулка — свободная точка на рельефе, союзники и отмена без эффекта',t=>{
  const {scene,cast,labels,picks,cues,cancels,aimAt,field}=setup(t)
  const spell={id:'fireball',rangeFeet:150,radiusFeet:20}
  cast.choose(spell)
  assert.equal(field.dataset.casting,'fireball')
  aimAt(1104,220)
  assert.match(labels[0].textContent,/Вы в зоне/)
  aimAt(1104,214,[{x:1104,z:214,floor:1}])
  assert.doesNotMatch(labels[0].textContent,/Союзники/)
  aimAt(1104,214,[{x:1104,z:214}])
  assert.match(labels[0].textContent,/Союзники/)
  cast.cancel()
  cast.cancel()
  cast.pick(400,400)
  assert.equal(cancels.length,1)
  assert.equal(scene.getObjectByName('field-spell-aim').visible,false)
  assert.equal(field.dataset.casting,undefined)
  assert.equal(picks.length,0)
  cast.choose(spell)
  aimAt(1104,275)
  cast.pick(400,400)
  assert.ok(cast.active())
  assert.match(labels[0].textContent,/Вне дальности/)
  aimAt(1104.32,213.73)
  cast.pick(400,400)
  assert.equal(cast.active(),false)
  assert.equal(picks.length,1)
  assert.ok(Math.abs(picks[0].x-1104.32)<.005&&Math.abs(picks[0].z-213.73)<.005)
  assert.equal(cues.length,0)
  assert.equal(scene.getObjectByName('field-spell-effect'),undefined)
})

test('Глухая стена удерживает заряд без зоны и предупреждения, край ворот у кисти не запрещает бросок',t=>{
  const {cast,scene,hero,point,aimAt,labels,picks,field}=setup(t)
  cast.choose({id:'fireball',rangeFeet:150,radiusFeet:20})
  const area=scene.getObjectByName('spell-ground-preview')
  const arc=scene.getObjectByName('spell-aim-arc')
  hero.position.copy(point(1110,180))
  aimAt(1110,179,[{x:1110,z:179}])
  assert.match(labels[0].textContent,/союзники/)
  assert.ok(area.visible)
  aimAt(1110,170,[{x:1110,z:170}])
  cast.pick(400,400)
  assert.deepEqual(picks,[])
  assert.ok(cast.active())
  assert.equal(field.dataset.charge,'fireball')
  assert.match(labels[0].textContent,/Преграда/)
  assert.doesNotMatch(labels[0].textContent,/союзники/i)
  assert.equal(area.visible,false)
  assert.equal(arc.visible,true)
  assert.equal(scene.getObjectByName('field-spell-aim').children.filter(n=>n.visible).length,1)
  // Центр героя уже в проёме, а вынесенная вправо ладонь ещё у кромки стены.
  hero.position.copy(point(1101.15,177))
  aimAt(1101.15,173)
  assert.ok(area.visible)
  assert.equal(arc.material.uniforms.blocked.value,true)
  assert.doesNotMatch(labels[0].textContent,/Преграда/)
  cast.pick(400,400)
  assert.equal(picks.length,1)
  assert.equal(cast.active(),false)
})

test('Прицел — препятствие у ворот, радиус в метрах за пределами города',t=>{
  const {cast,scene,hero,point,aimAt,labels}=setup(t)
  cast.choose({id:'shatter',rangeFeet:60,radiusFeet:10})
  hero.position.copy(point(1110,180))
  aimAt(1110,170)
  const arc=scene.getObjectByName('spell-aim-arc')
  assert.ok(arc.material.uniforms.endAt.value<1)
  assert.equal(arc.material.uniforms.blocked.value,true)
  assert.match(labels[0].textContent,/Преграда/)
  hero.position.copy(point(1104,180))
  aimAt(1104,170)
  assert.equal(arc.material.uniforms.endAt.value,1)
  assert.doesNotMatch(labels[0].textContent,/Преграда/)
  hero.position.copy(point(1190,151))
  aimAt(1197,151)
  assert.match(labels[0].textContent,/Преграда/)
  aimAt(1190,157)
  assert.doesNotMatch(labels[0].textContent,/Преграда/)
  hero.position.copy(point(330,330))
  aimAt(335,330)
  const area=scene.getObjectByName('spell-ground-preview')
  const [u,v]=toWorld(335,330)
  assert.equal(area.material.uniforms.radius.value,3.048)
  assert.ok(area.material.uniforms.center.value.distanceTo(new T.Vector2(u,v))<.005)
  const {position,coverage}=area.geometry.attributes
  let low=Infinity,high=-Infinity
  for(let i=0;i<position.count;i++){
    if(!coverage.getX(i))continue
    const [x,z]=toAtlas(position.getX(i),position.getZ(i))
    const y=waterAt(x,z)?0:heightAt(x,z)
    assert.ok(Math.abs(position.getY(i)-y-.036)<.002)
    low=Math.min(low,y);high=Math.max(high,y)
  }
  assert.ok(high-low>.01)
})

test('Одна дуга от заряда до поверхности воды, земли и пола наверху',t=>{
  const {cast,scene,hero,point,aimAt}=setup(t)
  cast.choose({id:'fireball',rangeFeet:150,radiusFeet:20})
  const reticle=scene.getObjectByName('field-spell-aim')
  assert.deepEqual(reticle.children.map(o=>o.name),['spell-ground-preview','spell-aim-arc'])
  const [area,arc]=reticle.children
  assert.ok(waterAt(1033.6,640.1))
  for(const [x,z,floor,y] of [[1033.6,640.1,0,0],[1104,216,0,heightAt(1104,216)],
    [680,536,0,heightAt(680,536)],[1125,211,0,inside(1125,211).y+.02],[1125,211,1,innRoom.y]]){
    hero.position.copy(point(x,z+.4))
    hero.position.y=y
    aimAt(x,z,[],floor)
    const pos=arc.geometry.attributes.position
    const origin=new T.Vector3().fromBufferAttribute(pos,0)
    const end=new T.Vector3().fromBufferAttribute(pos,pos.count/2-1)
    assert.ok(origin.distanceTo(scene.getObjectByName('field-charge/fireball').position)<.001)
    assert.ok(Math.abs(end.y-y)<.002,JSON.stringify({x,z,floor,y,end}))
    assert.equal(area.material.uniforms.warning.value,1)
    if(floor===1){
      const {position,coverage}=area.geometry.attributes
      let clipped=0,painted=0
      for(let i=0;i<coverage.count;i++){
        if(!coverage.getX(i)){clipped++;continue}
        painted++
        const [u,v]=toAtlas(position.getX(i),position.getZ(i))
        const base=isStair(u,v)?heightAt(u,v)+floorHeight(u,v,1)+.045:innRoom.y
        assert.ok(Math.abs(position.getY(i)-base-.036)<.001)
      }
      assert.ok(clipped>0&&painted>0)
    }
  }
})

for(const [id,radiusFeet] of [['fireball',20],['shatter',10],['circle-of-death',60]]){
  test('Прогулка — один эффект и один подтверждённый урон для '+id,t=>{
    const {cast,scene,cues,labels}=setup(t)
    const to={x:1104.19,z:213.21,floor:0}
    const result={id,radiusFeet,eventId:'confirmed',actorId:'hero',from:{x:1104,z:224,floor:0},to,damage:[{...to,amount:8}]}
    const tick=()=>cast.update(.04,{floor:0,allies:[]})
    cast.play(result)
    cast.play(result)
    assert.equal(labels.length,1)
    const frame=scene.getObjectByName('field-spell-effect')
    assert.ok(frame?.children[0].children.length)
    cast.update(0,{floor:0,allies:[]})
    if(id==='fireball'){
      const orb=frame.children[0].children[0].getWorldPosition(new T.Vector3())
      const [x,z]=toWorld(1104,224)
      assert.ok(Math.hypot(orb.x-x,orb.z-z)<.001)
    }
    for(let i=0;i<40;i++)tick()
    if(id==='fireball'){
      const dome=frame.children[0].children[2]
      assert.ok(dome.visible)
      const blast=dome.getWorldPosition(new T.Vector3())
      const [x,z]=toWorld(to.x,to.z)
      assert.ok(Math.hypot(blast.x-x,blast.z-z)<.001)
    }
    assert.equal(labels[1].textContent,'−8')
    for(let i=0;i<50;i++)tick()
    assert.ok(labels[1].removed)
    cast.play(result)
    assert.equal(labels.length,2)
    assert.deepEqual(cues,[id])
    assert.equal(scene.getObjectByName('field-spell-effect'),undefined)
  })
}

test('Скрытая вкладка не проигрывает старый взрыв при возвращении',t=>{
  const {cast,scene,cues,labels}=setup(t)
  const from={x:1104,z:224,floor:0}
  const event={id:'fireball',radiusFeet:20,eventId:'hidden',actorId:'hero',from,to:from}
  document.hidden=true
  cast.play(event)
  document.hidden=false
  cast.play(event)
  assert.deepEqual(cues,[])
  assert.equal(scene.getObjectByName('field-spell-effect'),undefined)
  cast.play({...event,eventId:'visible'})
  assert.deepEqual(cues,['fireball'])
  for(let i=0;i<60;i++)cast.update(.05,{floor:0,allies:[]})
  assert.equal(labels.length,1)
})
