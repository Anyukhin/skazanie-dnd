import * as T from 'three'
import {createSpellAimArc} from '../../src/spell-aim-arc'
import {createSpellGroundPreview,spellAimColor} from '../../src/spell-ground-preview'
import {spellFootprint} from '../../src/spell-footprint'
import {systemPrefersReducedMotion} from '../../src/spell-effects'
import {castingPose,charge,palm} from './field-magic'
import {innRoom,isStair} from './inn-floor'
import {toAtlas} from './world-space'
import type {WorldCombat} from '../../src/open-world-combat'
import {SCENE_UNIT_METERS as unit} from '../../src/board3d-metric'

type Point={x:number;z:number}

// Пересечение границ открытой части карты без округления цели до шага.
// У диагонали проверяем обе стороны угла, включая тонкие закрытые двери.
export function spellObstacles(state:Pick<WorldCombat,'cells'|'edges'>,zero:Point){
  let width=0,height=0
  for(const c of state.cells){width=Math.max(width,c.x+1);height=Math.max(height,c.y+1)}
  const open=new Uint8Array(width*height)
  for(const c of state.cells)if(!c.blocked)open[c.x+width*c.y]=1
  for(const e of state.edges)if(e.blocksSight||e.kind==='door'&&e.blocksMove)
    open[e.x+width*e.y]|=e.dir==='e'?2:4
  const at=(x:number,y:number)=>x>=0&&y>=0&&x<width&&y<height?open[x+width*y]:0
  return (origin:Point,x:number,z:number)=>{
    const a=(origin.x-zero.x)/unit+.5,b=(origin.z-zero.z)/unit+.5
    const dx=(x-origin.x)/unit,dy=(z-origin.z)/unit
    let i=Math.floor(a),j=Math.floor(b)
    if(!(at(i,j)&1))return 0
    const sx=Math.sign(dx),sy=Math.sign(dy)
    let tx=dx?(i+(sx>0?1:0)-a)/dx:Infinity,ty=dy?(j+(sy>0?1:0)-b)/dy:Infinity
    while(Math.min(tx,ty)<1){
      const t=Math.min(tx,ty),east=tx<=t+1e-9,south=ty<=t+1e-9
      if(east&&(!(at(i+sx,j)&1)||(at(Math.min(i,i+sx),j)&2)))return t
      if(south&&(!(at(i,j+sy)&1)||(at(i,Math.min(j,j+sy))&4)))return t
      if(east){i+=sx;tx+=Math.abs(1/dx)}
      if(south){j+=sy;ty+=Math.abs(1/dy)}
      if(!(at(i,j)&1))return t
    }
    return undefined
  }
}

export function createCampSpellAim(scene:T.Scene,groundHeight:(x:number,z:number)=>number,
  inside:(x:number,z:number)=>boolean){
  const area=createSpellGroundPreview(),arc=createSpellAimArc(),hand=new T.Vector3()
  const heights=new Map<number,number>()
  let floor:0|1=0
  let flight:Parameters<typeof arc.update>[0]|undefined
  let source:T.Group|undefined

  // Общая сетка проекции кратна 1/32 м. Высота статична при движении
  // прицела, видимость при этом пересчитываем от новой точки взрыва.
  function heightAt(x:number,z:number){
    const key=Math.round(x*32)*131072+Math.round(z*32)
    let y=heights.get(key)
    if(y===undefined){
      const [u,v]=toAtlas(x,z)
      y=floor&&!isStair(u,v)?innRoom.y:groundHeight(x,z)+(inside(u,v)?.065:0)
      if(heights.size>=65536)heights.clear()
      heights.set(key,y)
    }
    return y
  }

  function show(state:WorldCombat,actor:T.Group,start:T.Vector3,end:T.Vector3,zero:Point){
    const preview=state.preview!
    const nextFloor=state.center.floor??0
    if(nextFloor!==floor){floor=nextFloor;heights.clear()}
    const trace=spellObstacles(state,zero)
    const blockedAt=trace(start,end.x,end.z)
    const blocked=blockedAt!=null||(!preview.valid&&/преград|стен|видно|видимост|перекрыт/i.test(preview.note??''))
    const invalid=!preview.valid||blocked
    const {spellId,color,danger}=preview
    const reducedMotion=state.animationsEnabled===false||systemPrefersReducedMotion()
    const tint=spellAimColor(spellId,color,invalid,danger)
    const base=preview.directed||preview.shape==='cone'?start:end
    if(!area.mesh.parent)scene.add(area.mesh,arc)
    if(blocked)area.mesh.visible=false
    else area.update({...spellFootprint(preview,start,end),spellId,color,danger,invalid,reducedMotion,
      heightAt,visibleAt:(x,z)=>trace(base,x,z)==null})
    end.y=heightAt(end.x,end.z)+.045
    // Повторный разряд может исходить из ранее созданной области.
    source=Math.hypot(actor.position.x-start.x,actor.position.z-start.z)<.1?actor:undefined
    if(!source)hand.copy(start).y+=.35
    flight={from:hand,to:end,color:tint,blocked,blockedAt,reducedMotion}
    const warning=invalid?(preview.note||'Преграда'):danger?'В области союзник':undefined
    return {text:[preview.label,warning].filter(Boolean).join(' · '),color:tint}
  }
  function tick(seconds:number){
    if(!flight)return
    if(source)palm(source,hand)
    flight.time=seconds
    arc.update(flight)
    area.tick(seconds)
  }
  function hide(){
    flight=source=undefined
    area.mesh.removeFromParent()
    arc.removeFromParent()
  }
  function dispose(){
    hide()
    heights.clear()
    area.dispose()
    arc.dispose()
  }
  return {show,tick,hide,dispose}
}

// Жест живёт на локальном риге. Кости возвращаем до обновления микшера,
// свечение и начало дуги читают одну и ту же уже поднятую кисть.
export function createCampCharge(scene:T.Scene,local:T.Group,field:HTMLCanvasElement){
  const pose=castingPose(local)
  let held:ReturnType<typeof charge>|undefined
  let spellId:string|undefined
  let time=0
  function clear(){
    if(!held)return
    held.dispose()
    held=undefined
    spellId=undefined
    if(field.dataset)delete field.dataset.combatCharge
  }
  function stop(){
    clear()
    pose.update(0,false,true)
  }
  function update(dt:number,casting:WorldCombat['casting'],reduced:boolean){
    pose.update(dt,!!casting,reduced)
    if(casting?.spellId!==spellId)clear()
    if(!casting)return
    if(!held){
      spellId=casting.spellId
      held=charge(spellId,casting.color)
      time=0
      scene.add(held.group)
      if(field.dataset)field.dataset.combatCharge=spellId
    }
    time+=dt
    palm(local,held.group.position)
    held.group.visible=local.visible
    held.update(reduced?0:time)
  }
  return {beforePose:pose.reset,update,stop}
}
