import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'
import {test} from 'node:test'
import {Box3,Group,Vector3} from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'

// Те же импорты без расширений и JSON, что разрешает Vite в игре.
const hooks=registerHooks({resolve(specifier,context,next) {
  if(specifier.endsWith('.json')) return {...next(specifier,context),importAttributes:{type:'json'}}
  if(specifier.startsWith('.')&&!specifier.split('/').pop().includes('.')) specifier+='.ts'
  return next(specifier,context)
}})
const {landscape}=await import('./vegetation.ts')
const {heightAt,waterAt,roadDistance,plantingHeight}=await import('./terrain.ts')
const {toWorld,toAtlas,worldScale}=await import('./world-space.ts')
const {haulLength,willowLength,haulSeconds,willowSeconds,haulPosition}=await import('./river-haul.ts')
const {haulDocks,haulDestination}=await import('./ferry-trip.ts')
const {placeMittlaydRiver,ferryPosition}=await import('./mittlayd-river.ts')
hooks.deregister()

function positionAt(x,z){
  const [u,v]=toWorld(x,z)
  return new Vector3(u,heightAt(x,z),v)
}

test('Оба берега получают пять секунд на погрузку, обратный рейс без скачка',()=>{
  for(const t of [0,2.5,45.5,48]) assert.equal(ferryPosition(t),10.9)
  for(const t of [21.5,24,26.5]) assert.ok(Math.abs(ferryPosition(t)+49.5)<1e-8)
  for(let n=1;n<=480;n++) {
    const dz=ferryPosition(n/10)-ferryPosition((n-1)/10)
    assert.ok(Math.abs(dz)<.375)
    assert.ok(n<=240?dz<=0:dz>=0)
  }
})

test('Плёс расширяется только к северу, оба выхода сухие, русло и берег свободны',()=>{
  const {blocked}=landscape((x,z)=>{
    if(x>920&&x<1140&&z>540&&z<710)assert.ok(!waterAt(x,z),'Дерево или камень в воде')
  })
  for(const [x,z] of [[1017.25,602.5],[1046.7,670.3]]){
    assert.ok(heightAt(x,z)>.25&&!waterAt(x,z)&&!blocked(x,z))
    for(const delta of [-.5,.5]){
      assert.ok(Math.abs(heightAt(x+delta,z)-heightAt(x,z))<.25)
      assert.ok(Math.abs(heightAt(x,z+delta)-heightAt(x,z))<.25)
    }
  }
  assert.ok(waterAt(1033.6,640.1))
  for(let z=540;z<=710;z+=2)for(let x=920;x<=1140;x+=2){
    if(roadDistance(x,z)<3)continue
    const rise=heightAt(x,z)-plantingHeight(x,z)
    if(!rise)continue
    assert.ok(rise<0&&roadDistance(x,z)>8)
    assert.ok((x-1037)*Math.sin(.41)+(z-656)*Math.cos(.41)<0)
  }
})

async function riverFixture(t){
  // Читаем геометрию из настоящих GLB, без браузерного декодирования текстур.
  globalThis.self=globalThis
  globalThis.createImageBitmap=async()=>({width:1,height:1})
  t.mock.method(GLTFLoader.prototype,'loadAsync',async function(url){
    const data=await readFile(new URL(url))
    return this.parseAsync(Uint8Array.from(data).buffer,'')
  })
  const scene=new Group()
  const update=await placeMittlaydRiver(scene)
  const river=scene.children[0]
  return {river,update,scene}
}

test('Переправа в обоих направлениях сохраняет погрузку, пассажира на палубе и высадку на сушу',async t=>{
  const {river,update}=await riverFixture(t)
  const near=update.nearby(1045.4,672.7)
  const far=update.nearby(1017.25,602.5)
  assert.equal(near.action,'Переправиться')
  assert.ok(far)
  assert.equal(update.nearby(1037,656),undefined)
  assert.equal(update.departure(near,1037,656),undefined)
  assert.equal(update.departure({...near},1045.4,672.7),undefined)
  const boat=river.children.find(o=>o.position.z===ferryPosition(0))
  const sacks=river.getObjectByName('Зерно мельника')
  const bolts=river.getObjectByName('Сукно с дальнего берега')
  update(1045.4,672.7,1.5)
  assert.ok(sacks.position.y>1.3)
  const pos=positionAt(1045.4,672.7)
  for(const [sign,from,x,z,goods,stock] of [[near,'south',1017.25,602.5,sacks,bolts],[far,'north',1046.7,670.3,bolts,sacks]]){
    assert.equal(update.departure(sign,...toAtlas(pos.x,pos.z)),from)
    update.board(from,pos)
    let sailed=0
    for(let n=0;n<700;n++){
      const {stage,position}=update(...toAtlas(pos.x,pos.z),.05)
      assert.ok(position.distanceTo(pos)<.36,'Скачок при посадке или высадке')
      pos.copy(position)
      if(stage==='sailing'){
        sailed+=.05
        assert.ok(boat.parent.visible)
        const local=boat.worldToLocal(pos.clone())
        assert.ok(Math.abs(local.y-.519)<1e-6&&Math.abs(local.x)<1e-6)
        assert.ok(Math.abs(goods.position.x)<.02)
        assert.ok(stock.position.x>2)
      }
      if(stage==='done')break
    }
    assert.ok(Math.abs(sailed-16)<.06)
    assert.deepEqual(pos.toArray(),positionAt(x,z).toArray())
    assert.equal(waterAt(x,z),false)
    assert.equal(update(x,z,.1),undefined)
  }
})

test('Настилы, опоры, груз и обе лодки не пересекают сушу или дорогу',async t=>{
  const {river,update}=await riverFixture(t)
  const point=new Vector3()
  function check(obj) {
    // Границы в локальных координатах реки, до поворота на карте.
    const box=new Box3().setFromObject(obj)
    for(const x of [box.min.x,box.max.x]) for(const z of [box.min.z,box.max.z]) {
      point.set(x,0,z).applyMatrix4(river.matrix)
      assert.ok(waterAt(...toAtlas(point.x,point.z)),JSON.stringify(point))
      assert.ok(roadDistance(...toAtlas(point.x,point.z))>3)
    }
  }
  river.updateMatrix()
  update(1045,673,0)
  for(const obj of river.children) check(obj)
  const boat=river.children.find(o=>o.position.z===ferryPosition(0))
  assert.ok(boat)
  for(let n=1;n<=192;n++){
    update(1045,673,.25)
    assert.equal(boat.position.z,ferryPosition(n/4))
    check(boat)
  }
})

test('Оба судна остаются в русле по разные стороны моста, внутри карты',()=>{
  assert.ok(haulLength+willowLength>470*worldScale&&haulLength+willowLength<550*worldScale)
  assert.ok(haulLength>170*worldScale&&haulLength<225*worldScale)
  assert.ok(Math.abs(haulLength/haulSeconds-5.32)<.01)
  assert.ok(Math.abs(willowLength/willowSeconds-6.12)<.01)
  for(const lower of [false,true])for(let i=0;i<=1000;i++){
    const {point,yaw}=haulPosition(i/1000,lower)
    // Габарит GLB с запасом на качку, курс и промежуток между сечениями.
    for(const side of [-1.4,0,1.4])for(const bow of [-3.3,0,3.3]){
      const [x,z]=toAtlas(point.x+Math.cos(yaw)*side+Math.sin(yaw)*bow,
        point.z-Math.sin(yaw)*side+Math.cos(yaw)*bow)
      assert.ok(waterAt(x,z)&&heightAt(x,z)<(lower?-1.5:-2)&&roadDistance(x,z)>(lower?11:25),JSON.stringify({x,z}))
      assert.ok(z<1010&&(lower?z>780:z<760))
    }
  }
})

test('Лодки держат ход в переходах масштаба, без скачков скорости и разворотов',()=>{
  for(const lower of [false,true]){
    const distance=lower?willowLength:haulLength
    const dt=(lower?willowSeconds:haulSeconds)/2000
    let previous=haulPosition(0,lower)
    for(let i=1;i<=2000;i++){
      const current=haulPosition(i/2000,lower)
      const delta=current.point.distanceTo(previous.point)
      assert.ok(Math.abs(delta*2000/distance-1)<.025)
      const angle=current.yaw-previous.yaw
      assert.ok(Math.abs(Math.atan2(Math.sin(angle),Math.cos(angle)))/dt<1)
      previous=current
    }
  }
})

test('Волок соединяет пристани по суше без переправы через мост',()=>{
  const {blocked}=landscape()
  const a=haulDocks.downstream,b=haulDocks.portage
  for(let i=0;i<=240;i++){
    const x=a.x+(b.x-a.x)*i/240,z=a.z+(b.z-a.z)*i/240
    assert.ok(!blocked(x,z)&&!waterAt(x,z)&&heightAt(x,z)>.5)
  }
})

test('Оба грузовых рейса везут пассажира и груз, короткая переправа остаётся доступной',async t=>{
  const {scene,update}=await riverFixture(t)
  const {blocked}=landscape()
  for(const from of ['upstream','downstream','portage','willow']){
    const lower=from==='portage'||from==='willow'
    const boat=scene.getObjectByName(lower?'Лодка Ивового Брода':'Грузовая лодка')
    const sacks=scene.getObjectByName(lower?'Груз Ивового Брода':'Груз на рейсе')
    const {x,z}=haulDocks[from]
    const end=haulDocks[haulDestination(from)]
    const pos=positionAt(x,z)
    for(let i=0;i<=10;i++){
      const u=x+Math.sin(haulDocks[from].yaw)*i/2,v=z+Math.cos(haulDocks[from].yaw)*i/2
      assert.ok(!blocked(u,v)&&!waterAt(u,v))
    }
    const action=update.nearby(x,z)
    assert.equal(update.haulDeparture(action,x,z),from)
    assert.equal(update.departure(action,x,z),undefined)
    assert.equal(update.haulDeparture(action,1046.7,670.3),undefined)
    update.boardHaul(from,pos)
    let sailed=0
    for(let i=0;i<(willowSeconds+10)*20;i++){
      const {stage,position}=update(...toAtlas(pos.x,pos.z),.05)
      assert.ok(position.distanceTo(pos)<.36,JSON.stringify({from,stage,pos,position}))
      pos.copy(position)
      if(stage==='sailing'){
        sailed+=.05
        assert.ok(sacks.visible&&boat.parent.visible)
        assert.equal(boat.getWorldScale(new Vector3()).x.toFixed(2),'1.82')
        assert.ok(boat.worldToLocal(pos.clone()).distanceTo(new Vector3(0,.519,0))<1e-6)
        assert.ok(boat.worldToLocal(sacks.position.clone()).distanceTo(new Vector3(0,.519,.92))<1e-6)
      }
      if(stage==='done')break
    }
    assert.ok(Math.abs(sailed-(lower?willowSeconds:haulSeconds))<.06)
    assert.deepEqual(pos.toArray(),positionAt(end.x,end.z).toArray())
    assert.equal(update(...toAtlas(pos.x,pos.z),.05),undefined)
    assert.equal(update.departure(update.nearby(1046.7,670.3),1046.7,670.3),'south')
  }
})
