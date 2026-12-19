import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

registerHooks({resolve(s,c,n){if(s.startsWith('.')&&!/\.[a-z0-9]+$/i.test(s))s+='.ts';return n(s,c)}})
const {buildings,blocked}=await import('./buildings.ts')
const {furnish}=await import('./interiors-layout.ts')
const {streets,streetCast,walkStreet}=await import('./interiors-streets.ts')
const {landscape}=await import('./vegetation.ts')
const {eveningCast,routine,onDuty,changeShift,commute,available,shopOpen}=await import('./resident-schedule.ts')
const data=name=>JSON.parse(readFileSync(new URL('../../data/'+name+'.json',import.meta.url)))
const catalog=data('open-world-residents').residents
const shops=data('stormberg-shops').vendors
const orders=data('stormberg-errands')
const vendors=catalog.filter(p=>p.merchant_id)
assert.deepEqual(vendors.map(p=>p.merchant_id).sort(),shops.map(p=>p.id).sort())
for(const vendor of vendors){
  const b=buildings.find(b=>b.id===vendor.merchant_id)
  for(const t of [0,479,480,1199,1200,1439]) {
    const expected=b.kind==='tavern'||(t>=480&&t<1200)
    assert.equal(shopOpen(b,t),expected)
    assert.equal(onDuty(vendor.open_minute===undefined?undefined:vendor,t),expected)
  }
}
for(const p of catalog)if(JSON.stringify(orders).includes('"'+p.id+'"'))assert.equal(p.open_minute,undefined,p.name)
const forest=landscape()
const yards=streets().flatMap((lot,i)=>{
  const b=buildings[i],c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  return lot.map(p=>{
    const [w,d]=(Math.round(b.yaw*2/Math.PI)+p.turn)%2?[p.d,p.w]:[p.w,p.d]
    return {x:b.x+c*p.x+s*p.z,z:b.z-s*p.x+c*p.z,w,d}
  })
})
let checked=0
for(const b of buildings.filter(b=>b.placeId==='astohan-stormberg')){
  const {cast,props}=furnish(b),c=Math.cos(b.yaw),s=Math.sin(b.yaw)
  cast.push(...streetCast(b))
  cast.push(...eveningCast(b,cast))
  const nearby=yards.filter(p=>Math.hypot(p.x-b.x,p.z-b.z)<40)
  function obstacle(u,v) {
    const x=b.x+c*u+s*v,z=b.z-s*u+c*v
    return blocked(x,z,.25)||forest.blocked(x,z)||
      nearby.some(p=>Math.abs(p.x-x)<p.w/2+.24&&Math.abs(p.z-z)<p.d/2+.24)||
      props.some(p=>!p.y&&Math.abs(p.x-u)<(p.turn%2?p.d:p.w)/2+.24&&Math.abs(p.z-v)<(p.turn%2?p.w:p.d)/2+.24)
  }
  const people=cast.map((p,i)=>({...p,phase:0,shift:routine(b,p,i)}))
  if (b.kind==='tavern') {
    const patrons=t=>people.filter(p=>!p.outside&&onDuty(p.shift?.hours,t)).length
    assert.ok(patrons(1080)>patrons(1079))
    assert.equal(patrons(0),patrons(1439))
    assert.equal(patrons(120),patrons(720))
  }
  for(const p of people){
    if (!p.shift) continue
    checked++
    const {open_minute:start,close_minute:end}=p.shift.hours
    const name=p.info.name
    changeShift(p,start,false)
    assert.ok(available(p),name)
    walkStreet(p,7.36)
    changeShift(p,end,true)
    assert.ok(!available(p),name)
    for (const entering of [false,true]) {
      if(entering)changeShift(p,start,true)
      let n=0
      while(p.shift.travel) {
        const {x,z}=p
        commute(p,b,.05)
        assert.ok(Math.hypot(p.x-x,p.z-z)<.077,name+' скачок')
        assert.ok(!obstacle(p.x,p.z),name+' пересёк препятствие '+p.x+', '+p.z)
        assert.ok(++n<1200,name+' не дошёл до двери')
      }
      assert.equal(available(p),entering,name)
      assert.equal(p.shift.hidden,!entering,name)
    }
    assert.deepEqual([p.x,p.z],p.shift.path[0],name)
  }
}
assert.equal(checked,catalog.filter(p=>p.open_minute!==undefined).length)
console.log('Проверено расписаний',checked,'торговцев',vendors.length)

// Настоящие проёмы, створки, мебель и выбор E. Заглушки нужны только для
// отображения фигур и декоративных инстансов в Node без WebGL.
registerHooks({load(url,context,next){
  const stub=source=>({format:'module',source,shortCircuit:true})
  if(url.endsWith('/src/actor-models.ts'))return stub(`
    import {Group} from 'three'
    export function loadActorModelManifest() {}
    export function actorClipInfo() {}
    export function pointBoneAt() {}
    export function createProceduralActorModel() {return Object.assign(new Group(),{setPose(){},update(){}})}
    export function createActorModel() {return Promise.resolve(createProceduralActorModel())}
  `)
  if(url.endsWith('/src/astohan-npc-figures.ts'))return stub('export function astohanNpcStyle() {}')
  if(url.endsWith('/prop-batches.ts'))return stub('export function propBatches(){return {prepare(){return []},show(){},flush(){},preload(){}}}')
  return next(url,context)
}})
const {Scene,DefaultLoadingManager}=await import('three')
const localUrl=url=>url.startsWith('/assets/')?new URL('../../public'+url,import.meta.url).href:url
DefaultLoadingManager.setURLModifier(localUrl)
const {createInteriors}=await import('./interiors.ts')
const {createBuildings}=await import('./buildings.ts')
globalThis.self=globalThis
globalThis.createImageBitmap=async()=>({width:4,height:4,close(){}})
globalThis.ProgressEvent=class{}
const nativeFetch=globalThis.fetch
globalThis.fetch=async req=>{
  const url=new URL(localUrl(req.url??req))
  if(url.protocol==='blob:')return nativeFetch(req)
  assert.equal(url.protocol,'file:')
  return new Response(readFileSync(url))
}
const town=await createBuildings(new Scene())
for(const minute of [780,0]){
  const life=await createInteriors(new Scene())
  let visited=0
  for(const shop of shops){
    const b=buildings.find(b=>b.id===shop.id)
    const s=Math.sin(b.yaw),c=Math.cos(b.yaw)
    const position=(u,v)=>[b.x+u*c+v*s,b.z-u*s+v*c]
    const entry=b.depth/2+1.4
    const start=position(0,entry)
    town.update(...start,.6)
    life.update(...start,0,false,1,undefined,false,minute)
    const closed=(x,z)=>town.blocked(x,z,.31)||town.doorBlocked(x,z,.31)||forest.blocked(x,z)||life.blocked(x,z)
    const talks=(x,z)=>town.inside(x,z)===b&&life.interactions(x,z).some(info=>info.shop===b.id)
    if(!shopOpen(b,minute)){
      assert.ok(!talks(shop.x,shop.z),b.name)
      continue
    }
    const queue=[{a:0,h:0,path:[start]}],seen=new Set()
    let route
    for(const {a,h,path} of queue){
      const key=a+','+h
      if(seen.has(key)||Math.abs(a*.2)>b.width/2||h>0||h*.2< -b.depth-1.4)continue
      seen.add(key)
      const point=path.at(-1)
      if(closed(...point))continue
      if(talks(...point)){route=path;break}
      for(const [u,v] of [[a,h-1],[a+1,h],[a-1,h],[a,h+1]]){
        queue.push({a:u,h:v,path:[...path,position(u*.2,entry+v*.2)]})
      }
    }
    assert.ok(route,b.name+' нет подхода к прилавку в '+minute)
    for(const [x,z] of [...route,...route.slice().reverse()]){
      town.update(x,z,.12)
      life.update(x,z,.12,false,1,undefined,false,minute)
      assert.ok(!closed(x,z),b.name+' путь занят в '+minute+' '+x+','+z)
    }
    assert.ok(talks(...route.at(-1)),b.name+' пропал разговор')
    visited++
  }
  assert.equal(visited,minute===0?4:19)
  console.log('Доступных прилавков с выходом обратно в',minute,'минут',visited)
}

// При смене времени на глазах караул приходит через дверь, после полуночи
// не перезапускается. Уличные реплики не проходят в зал через стену.
const life=await createInteriors(new Scene())
const names=(x,z)=>life.highlights(x,z).map(p=>p.name)
function advance(x,z,minute,n=1) {
  for(let i=0;i<n;i++)life.update(x,z,.1,false,1,undefined,false,minute)
}
advance(1106,205,1199)
assert.ok(names(1106,205).includes('Городская дозорная'))
advance(1106,205,1200)
assert.ok(!names(1106,205).includes('Стражник Эмиль'))
advance(1106,205,1200,180)
assert.ok(names(1106,205).includes('Стражник Эмиль'))
assert.ok(!names(1106,205).includes('Городская дозорная'))
advance(1106,205,0)
assert.ok(names(1106,205).includes('Стражник Эмиль'))
advance(1106,205,360,180)
assert.ok(names(1106,205).includes('Городская дозорная'))
advance(1122.3,212,780,180)
assert.equal(life.speakers(1122.3,212).length,2)
advance(1122.3,212,1170,180)
const voices=life.speakers(1122.3,212).map(p=>p.name)
assert.ok(voices.includes('Скрипачка Мира')&&voices.includes('Боцман Эгиль'))
assert.ok(!voices.includes('Посудомойка Минна'))
advance(1122.3,212,0)
assert.equal(life.speakers(1122.3,212).length,voices.length)
advance(1122.3,212,120,180)
assert.equal(life.speakers(1122.3,212).length,2)
console.log('Караул и «Медный якорь» прошли смену дня и ночи')

// Один и тот же герой доходит от входа к прилавку и через проём на кухню.
// Проходимость проверяем с радиусом героя на всём отрезке, включая повороты.
const anchor=buildings.find(b=>b.id==='astohan-stormberg-tavern-3')
const world=(x,z)=>[anchor.x+x*Math.cos(anchor.yaw)+z*Math.sin(anchor.yaw),
  anchor.z-x*Math.sin(anchor.yaw)+z*Math.cos(anchor.yaw)]
const {floorAt,floorHeight}=await import('./inn-floor.ts')
let floor=0
const inn=await createInteriors(new Scene(),undefined,()=>floor)
function routeThroughInn(...path) {
  for(let i=1;i<path.length;i++){
    const [x,z]=path[i-1],[u,v]=path[i]
    const n=Math.ceil(Math.hypot(x-u,z-v)/.08)
    for(let j=0;j<=n;j++){
      const point=world(x+(u-x)*j/n,z+(v-z)*j/n)
      town.update(...point,.15)
      const previous=world(x+(u-x)*Math.max(0,j-1)/n,z+(v-z)*Math.max(0,j-1)/n)
      const next=floorAt(...point,floor,previous[0])
      assert(!town.blocked(...point,.31)&&!town.doorBlocked(...point,.31)&&!inn.blocked(...point,false,...previous,next),
        'Преграда в таверне '+point)
      assert(Math.abs(floorHeight(...point,next)-floorHeight(...previous,floor))<.08)
      floor=next
      inn.update(...point,.03,false,1,undefined,false,780)
    }
  }
}
const counter=world(-1.35,-1.2),kitchen=world(1.86,-2.62)
routeThroughInn([0,5.9],[0,-.55],[-1.35,-.55],[-1.35,-1.2])
assert(inn.interactions(...counter).some(target=>target.shop===anchor.id))
routeThroughInn([-1.35,-1.2],[-1.35,-.55],[2.15,-.55],[2.15,-2.62],[1.86,-2.62])
assert(inn.interactions(...kitchen).some(target=>target.name==='Плита Матильды'))
assert(!inn.interactions(...kitchen).some(target=>target.name==='Книга долгов'))
assert(!inn.highlights(...kitchen).some(target=>target.name==='Книга долгов'||target.name.startsWith('Матильда,')))
const ascent=[[0,-.55],[0,2.65],[-1.53,2.65],[-1.53,3.8],[-4.57,3.8],[-4.57,-3.65],[-1,-3.65],[-1,-1.2]]
routeThroughInn([1.86,-2.62],[2.15,-2.62],[2.15,-.55],...ascent)
assert.equal(floor,1)
assert(!inn.interactions(...counter).some(target=>target.shop||target.speaker))
assert(!inn.highlights(...counter).some(target=>target.kind==='npc'))
assert.deepEqual(inn.speakers(...counter),[])
const berth=world(-1.35,1.35)
routeThroughInn(ascent.at(-1),[-1.35,-1.2],[-1.35,1.35])
assert(inn.interactions(...berth).some(target=>target.name==='Окованный сундук'))
assert(inn.highlights(...berth).some(target=>target.name==='Окованный сундук'&&target.y>anchor.y+4))
routeThroughInn([-1.35,1.35],[-1.35,-1.2],...ascent.slice().reverse(),[-1.35,-.55],[-1.35,-1.2])
assert.equal(floor,0)
assert(inn.interactions(...counter).some(target=>target.shop===anchor.id))
console.log('Проверены проходы к Матильде и на кухню, перегородка и разделение этажей')

// Два кадра у ратуши в партии Руны. Между отрисовкой подсказки и кликом
// прохожая уже вышла из досягаемости. Цель остаётся видимой для нового подхода.
{
  const {residentClocks}=await import('./resident-patrol.ts')
  const {detour,worldDelta,worldOffset}=await import('./navigation.ts')
  const {planApproach}=await import('./approach.ts')
  const actors=await createInteriors(new Scene())
  const clocks=residentClocks()
  const start=[1106.8471747151714,202.9517354699243]
  const id='astohan-stormberg-palace-0-resident-11'
  const first=1797690860845,click=1797690863098
  const nearby=p=>actors.interactions(...p).some(i=>i.speaker?.id===id)
  const target=()=>actors.highlights(...start).find(p=>p.id===id)
  town.update(...start,.1)
  actors.update(...start,.1,false,1,undefined,false,780,first,clocks.read)
  assert(nearby(start))
  actors.refreshPatrol(id,clocks.read(id,click))
  assert(!nearby(start))
  assert.equal(target().name,'Печатница Хельга')
  const obstacle=(x,z)=>town.blocked(x,z,.31)||town.doorBlocked(x,z,.31)||forest.blocked(x,z)||actors.blocked(x,z)||!!town.inside(x,z)
  const plan=planApproach(start,target(),{delta:worldDelta,offset:worldOffset,available:nearby,
    route:(a,b)=>obstacle(...b)?null:detour(a,b,obstacle)})
  assert(plan?.meters>2 && plan.meters<2.2)
  assert(nearby(plan.path.at(-1)))
  clocks.sync([{id,heldAt:click,expiresAt:click+75000}],click)
  actors.refreshPatrol(id,clocks.read(id,click+30000))
  assert(nearby(plan.path.at(-1)))
  console.log('Проверены уход собеседницы, повторный подход и ожидание у ратуши')
}
