import {CatmullRomCurve3,Group,Mesh,Vector3,type Object3D} from 'three'
import {createActorModel} from '../../src/actor-models'
import {haulBankAt,haulDestination,haulDocks,type HaulBank} from './ferry-trip'
import {heightAt} from './terrain'
import {toWorld,worldScale} from './world-space'
import type {Interaction} from './interiors-layout'
import {worldLoader} from './world-loader'
import {applySurface} from './prop-surface'

const upper=['upstream','downstream'] as const
const lower=['portage','willow'] as const
const berth=11.65
const clip=(x:number)=>Math.max(0,Math.min(1,x))
function worldPoint(x:number,y:number,z:number){
  const [u,v]=toWorld(x,z)
  return new Vector3(u,y,v)
}
function local(bank:HaulBank,x:number,y:number,z:number){
  const dock=haulDocks[bank],c=Math.cos(dock.yaw),s=Math.sin(dock.yaw)
  if(bank==='willow')x=-x
  return new Vector3(dock.x+x*c+z*s,y,dock.z-x*s+z*c)
}

// В конце каждого рейса судно подходит к настилу бортом. Первый и последний
// отрезки параллельны причалам. В середине держимся стрежня до слияния рек.
const upperAtlas=new CatmullRomCurve3([
  local('upstream',0,0,-berth),local('upstream',-6,0,-berth),
  ...[[1010,664],[991,668],[973,676],[954,683],[934,691],[919,699],[902,710],[887,722]]
    .map(([x,z])=>new Vector3(x,0,z)),
  local('downstream',7,0,-berth),local('downstream',0,0,-berth),
])
// Ниже низкого моста свой лодочник. Оба судна остаются в своём плёсе,
// а до Ивового Брода держимся русла, огибая отмели у двух поворотов.
const lowerAtlas=new CatmullRomCurve3([
  local('portage',0,0,-berth),local('portage',-6,0,-berth),
  ...[[819,808],[811,821],[812,833],[805,846],[790,862],[778,875],
    [759,890],[739,901],[718,920],[695,944],[680,955],[669,973],[659,990]]
    .map(([x,z])=>new Vector3(x,0,z)),
  local('willow',7,0,-berth),local('willow',0,0,-berth),
])
// Преобразуем линию пути, а не размеры лодки. Частые отсчёты сохраняют
// фарватер в переходных полосах. Длину и касательную считаем уже в метрах.
function worldRoute(atlas:CatmullRomCurve3){
  atlas.arcLengthDivisions=6400
  if(worldScale===1)return atlas
  const samples=atlas.getSpacedPoints(Math.ceil(atlas.getLength()/2))
  const route=new CatmullRomCurve3(samples.map(p=>worldPoint(p.x,0,p.z)))
  route.arcLengthDivisions=2400
  return route
}
const course=worldRoute(upperAtlas),willowCourse=worldRoute(lowerAtlas)
export const haulLength=course.getLength()
export const willowLength=willowCourse.getLength()
export const haulSeconds=36*haulLength/upperAtlas.getLength()
export const willowSeconds=48*willowLength/lowerAtlas.getLength()
export function haulPosition(t:number,belowBridge=false){
  const route=belowBridge?willowCourse:course
  const direction=route.getTangentAt(t)
  return {point:route.getPointAt(t),yaw:Math.atan2(direction.x,direction.z)}
}
function passage(t:number){
  const ramp=.09
  return (t<ramp?t*t/(2*ramp):t>1-ramp?1-ramp-(1-t)**2/(2*ramp):t-ramp/2)/(1-ramp)
}
const actions:Record<HaulBank,Interaction>={
  upstream:{name:'Грузовая пристань',action:'Отправиться вниз по реке',text:''},
  downstream:{name:'Низовая пристань',action:'Груз и обратный рейс',text:''},
  portage:{name:'Волок',action:'Приём груза и рейсы',text:''},
  willow:{name:'Ивовый Брод',action:'Приём груза и рейсы',text:''},
}
type Assets={deck:Group,boat:Group,grain:Group,post:Group,coil:Group,lamp:Group,net:Group,pier:Object3D}

export async function placeRiverHaul(scene:Object3D,assets:Assets){
  const loader=worldLoader()
  const [awning,boxes,pilot,porter,receiver,skipper,hauler,fisher,barrels,fish,crane]=await Promise.all([
    loader.loadAsync(new URL('../../public/assets/styles/stylized/props/detail_market_awning.glb',import.meta.url).href),
    loader.loadAsync(new URL('../../public/assets/styles/stylized/props/crate_stack_three.glb',import.meta.url).href),
    createActorModel({id:'mittlayd-haul-pilot',kind:'neutral',label:'Лодочник',archetype:'матрос порта'},{height:1.75/1.82,loader}),
    createActorModel({id:'mittlayd-haul-porter',kind:'neutral',label:'Грузчица',archetype:'портовая работница'},{height:1.68,loader}),
    createActorModel({id:'mittlayd-lower-wharf',kind:'neutral',label:'Приёмщик',archetype:'матрос порта'},{height:1.75,loader}),
    createActorModel({id:'willow-pilot',kind:'neutral',label:'Лодочница',archetype:'портовая работница'},{height:1.7/1.82,loader}),
    createActorModel({id:'willow-porter',kind:'neutral',label:'Носильщик',archetype:'матрос порта'},{height:1.78,loader}),
    createActorModel({id:'willow-wharf',kind:'neutral',label:'Приёмщица',archetype:'портовая работница'},{height:1.68,loader}),
    loader.loadAsync(new URL('../../public/assets/styles/stylized/props/barrel_pyramid.glb',import.meta.url).href),
    loader.loadAsync(new URL('../../public/assets/styles/stylized/props/detail_fish_rack.glb',import.meta.url).href),
    loader.loadAsync(new URL('../../public/assets/styles/stylized/props/extra_dock_crane.glb',import.meta.url).href),
  ])
  const workers={upstream:porter,downstream:receiver,portage:hauler,willow:fisher}
  const first=reach(upper,pilot,haulSeconds)
  const second=reach(lower,skipper,willowSeconds)
  function nearby(x:number,z:number){
    const bank=haulBankAt(x,z)
    if(bank)return actions[bank]
  }
  function haulDeparture(target:Interaction,x:number,z:number){
    const bank=haulBankAt(x,z)
    if(bank&&actions[bank]===target)return bank
  }
  function boardHaul(from:HaulBank,start:Vector3){
    const route=from==='upstream'||from==='downstream'?first:second
    route.boardHaul(from,start)
  }
  function update(x:number,z:number,dt:number){
    const rider=first.update(x,z,dt)
    const other=second.update(x,z,dt)
    return rider??other
  }
  return {nearby,haulDeparture,boardHaul,update,cancel:()=>{first.cancel();second.cancel()}}

  function reach(banks:typeof upper|typeof lower,pilot:typeof skipper,duration:number){
    const below=banks===lower
    const [origin,destination]=banks.map(id=>toWorld(haulDocks[id].x,haulDocks[id].z))
    const transport=new Group()
    transport.name='Речной грузовой путь'
    scene.add(transport)
    function put(parent:Object3D,source:Object3D,x:number,y:number,z:number,size=1,angle=0){
      const object=source.clone()
      object.position.set(x,y,z)
      object.scale.multiplyScalar(size)
      object.rotation.y=angle
      parent.add(object)
      return object
    }
    if(below){
      // Два фонаря на сухой стороне волока, вне колеи и поперечного тракта.
      const a=haulDocks.downstream,b=haulDocks.portage
      for(const t of [.2,.78]){
        const x=a.x+(b.x-a.x)*t+2,z=a.z+(b.z-a.z)*t+1.6
        const [u,v]=toWorld(x,z)
        put(transport,assets.lamp,u,heightAt(x,z)-.06,v,.92)
      }
    }
    const boat=put(transport,assets.boat,0,0,0,1.82)
    boat.name=below?'Лодка Ивового Брода':'Грузовая лодка'
    boat.add(pilot)
    pilot.position.set(0,.519,-.93)
    pilot.setPose('idle')
    put(boat,assets.coil,0,.519,-1.34,.49)
    const load=put(transport,assets.grain,0,0,0,.85)
    load.name=below?'Груз Ивового Брода':'Груз на рейсе'
    for(const id of banks){
      const bank=haulDocks[id]
      const wharf=new Group()
      wharf.position.copy(worldPoint(bank.x,0,bank.z))
      wharf.rotation.y=bank.yaw
      if(id==='willow')wharf.scale.x=-1
      wharf.name=actions[id].name
      transport.add(wharf)
      for(const z of [-4,-8]){
        for(const x of [0,-4]){
          put(wharf,assets.deck,x,.69,z)
          put(wharf,assets.pier,x,-1.25,z).scale.x=.63
        }
      }
      const rise=heightAt(bank.x,bank.z)-.69
      const ramp=put(wharf,assets.deck,0,.69+rise/2,-1)
      ramp.scale.set(.47,1,Math.hypot(2,rise)/4)
      ramp.rotation.x=-Math.atan2(rise,2)
      put(wharf,awning.scene,-3.85,.69,-4.47,.98)
      put(wharf,boxes.scene,-4.52,.69,-4.45,.95,.1)
      put(wharf,assets.grain,-3.28,.69,-4.89,1.07,-.15)
      put(wharf,assets.grain,-2.14,.69,-5.7,.91,.38)
      put(wharf,assets.lamp,1.72,.69,-3.12)
      put(wharf,assets.coil,1.28,.69,-6.57,.82)
      if(id==='portage')put(wharf,crane.scene,-4.55,.69,-8.12,.87,Math.PI/2)
      else if(id==='willow'){
        put(wharf,fish.scene,-4.68,.69,-8.68,.88,-.22)
        put(wharf,barrels.scene,-4.57,.69,-6.85,.78)
      }else put(wharf,assets.net,-4.57,.69,-8.25,.87)
      for(const x of [-5.62,1.74])put(wharf,assets.post,x,.69,-9.6,.72)
      wharf.add(workers[id])
    }
    transport.traverse(obj=>{
      if(obj instanceof Mesh){
        obj.castShadow=obj.receiveShadow=true
        for(const m of Array.isArray(obj.material)?obj.material:[obj.material])applySurface(m)
      }
    })
    let trip:{from:HaulBank,to:HaulBank,start:Vector3,time:number}|undefined
    let clock=0,progress=0,initialized=false
    function boardHaul(from:HaulBank,start:Vector3){
      trip={from,to:haulDestination(from),start:start.clone(),time:0}
    }
    function update(x:number,z:number,dt:number){
      clock+=dt
      const [u0,v0]=toWorld(x,z)
      const here=Math.hypot(u0-origin[0],v0-origin[1])
      const there=Math.hypot(u0-destination[0],v0-destination[1])
      transport.visible=!!trip||Math.min(here,there)<250
      if(!transport.visible){initialized=false;return}
      const target=trip?Number(trip.from===banks[1]):Number(there<here)
      // При входе и переподключении встречаем героя у ближайшей пристани.
      // Если он пришёл пешком, лодочник сам подводит лодку за ним.
      if(!initialized){progress=target;initialized=true}
      if(!trip||!trip.time)progress+=Math.sign(target-progress)*Math.min(Math.abs(target-progress),dt/(duration*.75))
      const waiting=!!trip&&trip.time===0&&Math.abs(progress-target)>.00001
      if(trip&&!waiting)trip.time+=dt
      const time=trip?.time??0
      const aboard=clip(time/4),way=clip((time-4)/duration),ashore=clip((time-duration-4)/4)
      if(trip&&!waiting)progress=target+(1-2*target)*passage(way)
      const {point,yaw}=haulPosition(clip(progress),below)
      boat.position.copy(point)
      boat.position.y=-.26+.034*Math.sin(clock*1.74)
      boat.rotation.set(0,yaw,.015*Math.sin(clock*1.31),'YXZ')
      const facing=(trip?target===1:target===0)?Math.PI:0
      pilot.rotation.y+=(facing-pilot.rotation.y)*(1-Math.exp(-dt*3))
      pilot.update(dt)
      load.visible=!!trip&&!waiting
      if(load.visible)load.position.copy(boat.localToWorld(new Vector3(0,.519,.92)))
      for(const id of banks){
        const worker=workers[id]
        const leaving=trip?.from===id
        const handling=trip&&!waiting&&(leaving?aboard<1:ashore>0)
        const transfer=handling?(leaving?aboard:1-ashore):0
        const returning=leaving&&time>=4
        const walk=returning?clip((7-time)/3):!leaving&&time<=duration+4?clip((time-duration-1)/3):clip(transfer/.68)
        const reach=clip((transfer-.68)/.32)
        worker.position.set(-1.75,.69,-6.65-walk*2.52)
        worker.rotation.set(.19*Math.sin(Math.PI*reach),returning||(!leaving&&ashore>.32)?0:Math.PI,0,'YXZ')
        worker.setPose(walk>0&&walk<1?'walk':'idle',walk*2%1)
        worker.update(dt)
        if(handling){
          const carry=clip(transfer/.2)
          const hand=worker.parent!.localToWorld(new Vector3(-1.75,.69+.89*carry,-5.7-walk*2.52-carry*1.42))
          load.position.lerp(hand,1-reach)
          load.position.y+=Math.sin(Math.PI*reach)*.42
        }
      }
      if(!trip)return
      if(waiting)return {stage:'waiting',position:trip.start}
      const seat=boat.localToWorld(new Vector3(0,.519,0))
      if(aboard===1&&ashore===0)return {stage:'sailing',position:seat}
      const landing=ashore>0
      const id=landing?trip.to:trip.from
      const {x:u,z:v}=haulDocks[id]
      const shore=landing?worldPoint(u,heightAt(u,v),v):trip.start
      if(ashore===1){trip=undefined;return {stage:'done',position:shore}}
      const dock=workers[id].parent!
      const approach=dock.localToWorld(new Vector3(0,.69,-2.25)),edge=dock.localToWorld(new Vector3(0,.69,-9.84))
      const first=shore.distanceTo(approach),pier=approach.distanceTo(edge),last=edge.distanceTo(seat)
      const d=(landing?1-ashore:aboard)*(first+pier+last)
      const leap=clip((d-first-pier)/last)
      const position=d<first?shore.clone().lerp(approach,d/first):d-first<pier?
        approach.lerp(edge,(d-first)/pier):edge.lerp(seat,leap)
      position.y+=.36*Math.sin(Math.PI*leap)
      return {stage:landing?'landing':'boarding',position}
    }
    return {boardHaul,update,cancel:()=>{trip=undefined;initialized=false}}
  }
}
