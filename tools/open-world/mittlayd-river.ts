import { Box3, Group, Mesh, Vector3, type Object3D } from 'three'
import { createActorModel } from '../../src/actor-models'
import { harborDeck, harborPropUrls } from './harbor-props'
import { applySurface } from './prop-surface'
import type { Interaction } from './interiors-layout'
import { bankAt, docks, ferryTrip, type Bank } from './ferry-trip'
import { heightAt } from './terrain'
import { toWorld } from './world-space'
import { placeRiverHaul } from './river-haul'
import { worldLoader } from './world-loader'

// Ось Z поперёк русла. Паром подходит бортом, без разворота в тесном затоне.
export function ferryPosition(time:number) {
  const phase=time%48
  const t=Math.max(0,Math.min(1,((phase<24?phase:48-phase)-2.5)/19))
  // Разгон и торможение занимают по 15% рейса, между ними ход ровный.
  const ramp=.15
  const run=t<ramp?t*t/(2*ramp):t>1-ramp?1-ramp-(1-t)**2/(2*ramp):t-ramp/2
  return 10.9-60.4*run/(1-ramp)
}

export async function placeMittlaydRiver(scene:Object3D) {
  const loader=worldLoader()
  const load=async (url:string)=>(await loader.loadAsync(url)).scene
  const [deck,boat,kit,grain,net,post,coil,crane,lamp,cloth]=await Promise.all([
    load(harborDeck),load(harborPropUrls.detail_rowboat),
    load(new URL('./building-kit.glb',import.meta.url).href),
    load(new URL('../../public/assets/styles/stylized/props/grain_sacks.glb',import.meta.url).href),
    load(new URL('../../public/assets/styles/stylized/props/detail_fishing_nets.glb',import.meta.url).href),
    load(new URL('../../public/assets/styles/stylized/props/detail_mooring_post.glb',import.meta.url).href),
    load(harborPropUrls.extra_rope_coils),
    load(new URL('../../public/assets/styles/stylized/props/extra_dock_crane.glb',import.meta.url).href),
    load(new URL('./city-props/sk_lamp_post.glb',import.meta.url).href),
    load(harborPropUrls.detail_cloth_bolts),
  ])
  const river=new Group()
  river.name='Пристань Ларса'
  const [cx,cz]=toWorld(1037,656)
  river.position.set(cx,0,cz)
  river.rotation.y=.41
  scene.add(river)

  function set(parent:Object3D,source:Object3D,x:number,y:number,z:number,yaw=0) {
    const obj=source.clone()
    obj.position.set(x,y,z)
    obj.rotation.y=yaw
    parent.add(obj)
    return obj
  }
  function cargo(source:Group,x:number,z:number,size:number,yaw=0,parent:Object3D=river,y=.64) {
    const pivot=new Group()
    const model=source.clone()
    const bounds=new Box3().setFromObject(model)
    model.position.sub(bounds.getCenter(new Vector3()).setY(bounds.min.y))
    pivot.add(model)
    const extent=bounds.getSize(new Vector3())
    pivot.scale.setScalar(size/Math.max(extent.x,extent.y,extent.z))
    pivot.position.set(x,y,z)
    pivot.rotation.y=yaw
    parent.add(pivot)
    return pivot
  }

  // Даже крайняя секция заканчивается в воде. Берег и тракт остаются свободны.
  const pier=kit.getObjectByName('Realm_BridgePier')!
  for(const z of [8.9,12.9,-47.45,-51.45]) {
    set(river,deck,3.2,.64,z,Math.PI/2)
    set(river,pier,3.2,-1.30,z).scale.x=.63
  }
  for(const z of [7.28,14.4,-45.88,-53]) cargo(post,1.58,z,.82)
  cargo(lamp,4.7,14.1,2.7)
  cargo(lamp,4.7,-52.7,2.7)
  cargo(crane,3.74,8.48,2.9,Math.PI/2)
  cargo(grain,4.18,11.06,1.58,.2)
  cargo(grain,3.55,12.94,1.33,-.28)
  cargo(coil,1.96,8.58,.86)
  cargo(net,3.35,-52.1,1.52,.12)
  cargo(coil,4.21,-51.76,.94)
  cargo(grain,4.03,-50.16,1.47,-.17)

  const skiff=set(river,boat,6.42,-.22,10.45,.035)
  skiff.scale.setScalar(1.3)
  cargo(coil,0,-.95,.72,0,skiff,.519)
  const ferry=set(river,boat,0,-.25,ferryPosition(0))
  ferry.scale.setScalar(1.48)
  cargo(cloth,3.94,-47.56,1.24,.18)
  cargo(cloth,3.35,11.86,1.14,-.12)
  const sacks=cargo(grain,0,0,.91,.14)
  const bolts=cargo(cloth,0,0,.88,-.08)
  sacks.name='Зерно мельника'
  bolts.name='Сукно с дальнего берега'
  river.traverse(obj=>{
    if(obj instanceof Mesh) {
      obj.castShadow=obj.receiveShadow=true
      for(const m of Array.isArray(obj.material)?obj.material:[obj.material]) applySurface(m)
    }
  })

  const crew=await Promise.all(['матрос порта','портовая работница','матрос порта'].map((archetype,i)=>
    createActorModel({id:'mittlayd-ferry-'+i,kind:'neutral',label:['Перевозчик','Грузчица','Грузчик'][i],archetype},
      {height:i?1.69:1.75/1.48,loader})))
  const [pilot,near,far]=crew
  ferry.add(pilot)
  pilot.position.set(0,.519,0)
  river.add(near,far)
  for(const actor of crew) actor.setPose('idle')
  const banks=[{...docks.south,actor:near},{...docks.north,actor:far}]
  const sign:Interaction={name:'Паром Ларса',action:'Переправиться',text:''}
  const haul=await placeRiverHaul(scene,{deck,boat,grain,post,coil,lamp,net,pier})
  const nearby=(x:number,z:number)=>bankAt(x,z)?sign:haul.nearby(x,z)
  let time=0, clock=0
  let trip:ReturnType<typeof ferryTrip>|undefined
  const start=new Vector3()
  function board(from:Bank,position:Vector3){
    start.copy(position)
    trip=ferryTrip(from,time)
  }
  function passenger(state:ReturnType<ReturnType<typeof ferryTrip>>){
    const {from,to,board,exit,stage}=state
    const end=docks[to]
    const [u,v]=toWorld(end.x,end.z)
    const destination=new Vector3(u,heightAt(end.x,end.z),v)
    const side=docks[from].side
    const deck=new Vector3(0,.519,side*.74).applyMatrix4(ferry.matrix)
    const seat=river.localToWorld(deck)
    if(stage==='sailing')return {stage,position:seat}
    if(stage==='waiting')return {stage,position:start}
    if(stage==='done'){trip=undefined;return {stage,position:destination}}
    const arriving=stage==='landing'
    const bank=arriving?end:docks[from]
    const shore=arriving?destination:start
    const t=arriving?1-exit:board
    const edge=river.localToWorld(new Vector3(2.42,.64,bank.side===1?14.72:-53.34))
    const step=river.localToWorld(new Vector3(2.18,.64,ferryPosition(bank.phase)+side*1.095))
    const approach=shore.distanceTo(edge),pier=edge.distanceTo(step),gap=step.distanceTo(seat)
    const d=t*(approach+pier+gap)
    if(d<approach)return {stage,position:shore.clone().lerp(edge,d/approach)}
    if(d<approach+pier)return {stage,position:edge.lerp(step,(d-approach)/pier)}
    const leap=(d-approach-pier)/gap
    const position=step.lerp(seat,leap)
    position.y+=Math.sin(Math.PI*leap)*.38
    return {stage,position}
  }
  const smooth=(t:number)=>{
    t=Math.min(1,Math.max(0,t))
    return t*t*(3-2*t)
  }
  const onboard=new Vector3()
  const freight=[[sacks,1],[bolts,-1]] as const
  function update(x:number,z:number,dt:number) {
    const [u,v]=toWorld(x,z)
    river.visible=!!trip||Math.hypot(u-cx,v-cz)<260
    const rider=haul.update(x,z,dt)
    if(!river.visible)return rider
    clock+=dt
    const state=trip?.(dt)
    time=state?.time??time+dt
    ferry.position.z=ferryPosition(time)
    ferry.position.y=-.25+.027*Math.sin(clock*1.72)
    ferry.rotation.z=.018*Math.sin(clock*1.34)
    ferry.updateMatrix()
    skiff.position.y=-.22+.031*Math.sin(clock*1.6+.7)
    skiff.rotation.z=.024*Math.sin(clock*1.53)
    pilot.rotation.y=Math.PI*(.5+.5*Math.tanh(3*Math.sin(time*Math.PI/24)))
    for(const {phase,actor,side} of banks){
      const offset=(time+72-phase)%48-24
      const away=Math.abs(offset)
      const walk=smooth((away-3)/3)
      const cross=smooth((offset+.65)/1.3)
      const moving=(away>3&&away<6)||away<.65
      const reach=.48*(1-2*cross)
      actor.position.set(1.65+walk*.72,.64,ferryPosition(phase)+side*(reach*(1-walk)+walk*2.68))
      const faceAway=smooth((away-2.5)/.5)*(1-smooth((away-6)/.6))
      const turn=offset>0?Math.atan2(.72,side*3.16):Math.atan2(-.72,-side*2.2)
      actor.rotation.y=-Math.PI/2+faceAway*Math.atan2(Math.cos(turn),-Math.sin(turn))
      actor.setPose(moving?'walk':'idle',moving?((offset<0?1-walk:walk)*2+cross*1.4)%1:undefined)
      actor.rotation.x=.14*Math.sin(Math.PI*smooth((away-.65)/1.85))
      // На каждом берегу сперва принимают один товар, затем отдают другой.
      if(away>12)continue
      for(const [goods,direction] of freight) {
        const loading=direction===side
        const onboardShare=smooth(((loading?offset:-offset)-.65)/1.85)
        // Во время рейса непринятый товар скрыт в соответствующем штабеле.
        const stock=smooth((away-3)/2)*(1-onboardShare)
        goods.visible=stock<1
        if(!goods.visible)continue
        onboard.set(0,.519,-direction*.74).applyMatrix4(ferry.matrix)
        const stockX=side===1?(loading?4.18:3.35):(loading?3.94:4.03)
        const stockZ=side===1?(loading?11.06:11.86):(loading?-47.56:-50.16)
        const deckZ=ferryPosition(phase)-direction*1.095
        goods.position.set(2.35+(stockX-2.35)*stock,.64,deckZ+(stockZ-deckZ)*stock).lerp(onboard,onboardShare)
        goods.position.y+=Math.sin(Math.PI*onboardShare)*.97
      }
    }
    for(const actor of crew)actor.update(dt)
    if(state)return passenger(state)
    return rider
  }
  update(1037,656,0)
  haul.cancel()
  return Object.assign(update,{nearby,board,haulDeparture:haul.haulDeparture,boardHaul:haul.boardHaul,
    cancel:()=>{trip=undefined;haul.cancel()},
    departure:(target:Interaction,x:number,z:number)=>target===sign?bankAt(x,z):undefined})
}
