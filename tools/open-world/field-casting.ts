import * as T from 'three'
import {createSpellGroundPreview,spellAimColor} from '../../src/spell-ground-preview'
import {createSpellAimArc} from '../../src/spell-aim-arc'
import {strikeLaunchProgress,strikeUsesProjectile} from '../../src/combat-animation'
import {strikeFrame} from '../../src/board3d-combat'
import type {ActorModel} from '../../src/actor-models'
import {castingPose,charge,createScorches,palm,type Scorch} from './field-magic'
import {createSpellEffect3D,visualPoint} from '../../src/board3d-spell-effects'
import {spellVisualProfile,systemPrefersReducedMotion} from '../../src/spell-effects'
import {tacticalMapFromCells} from '../../src/tactical-map-client'
import {fieldContact,fieldDurationMs,fieldStrikeDelay,type FieldEffect} from '../../src/field-effects'
import {meters} from '../../src/world-combat-measures'
import {toAtlas,toWorld} from './world-space'
import {heightAt,waterAt} from './terrain'
import {blocked as buildingAt,inside as interior} from './buildings'
import {craneBlocked} from './harbor'
import {storeWalls} from './harbor-plan'
import {partitionAt} from './inn-doors'
import {blocked as upstairs,floorHeight,innRoom,isStair} from './inn-floor'
import './field-casting.css'

type Floor=0|1
type Point={x:number,z:number,floor?:number}
type Aim={id:string,radiusFeet:number,rangeFeet:number}
type View={floor:Floor,allies:readonly Point[]}
type Options={
  scene:T.Scene,camera:T.PerspectiveCamera,field:HTMLCanvasElement,hero:T.Object3D,
  burstPhase?:(eventId:string)=>number|undefined,
  actorRoot?:(id:string)=>T.Object3D|undefined|null,inside?:(x:number,z:number)=>boolean,
  onPick:(point:{x:number,z:number,floor:Floor})=>void,onCancel:()=>void,onCue:(id:string,effect:FieldEffect)=>void
}

function ground(x:number,z:number,floor:Floor){
  return waterAt(x,z)?0:heightAt(x,z)+floorHeight(x,z,floor)
}
function position(p:Point){
  const [x,z]=toWorld(p.x,p.z)
  return new T.Vector3(x,ground(p.x,p.z,p.floor===1?1:0),z)
}

function surface(x:number,z:number,floor:Floor){
  if(isStair(x,z))return ground(x,z,floor)+.045
  if(floor===1)return innRoom.y
  if(waterAt(x,z))return 0
  const room=interior(x,z)
  return room?room.y+.02:heightAt(x,z)
}

// Только подсказка. Решение о видимости и составе целей принимает сервер.
function wallAt(x:number,z:number,floor:Floor){
  if(floor)return upstairs(x,z,1,0)
  if(partitionAt(x,z,0))return true
  if(!buildingAt(x,z,0))return false
  // В порту общий коллайдер включает также кран и груз.
  return !craneBlocked(x,z,0)||storeWalls.some(w=>Math.abs(x-w.x)<=w.width/2&&Math.abs(z-w.z)<=w.depth/2)
}

function obstruction(a:Point,b:Point){
  const steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.08))
  for(let i=1;i<=steps;i++){
    const x=a.x+(b.x-a.x)*i/steps,z=a.z+(b.z-a.z)*i/steps
    if(wallAt(x,z,b.floor===1?1:0))return i/steps
  }
}

function weapon(event:FieldEffect,cue:NonNullable<FieldEffect['strike']>,root?:T.Object3D|null){
  const reduced=systemPrefersReducedMotion(),ranged=strikeUsesProjectile(cue)
  const duration=cue.durationMs/1000,launch=strikeLaunchProgress(cue)
  const contact=fieldStrikeDelay(cue.attackKind,reduced)/(reduced?.18:duration)
  const frame=new T.Group()
  frame.name='field-strike'
  const from=position(event.from),to=position(event.to)
  from.y+=1.2
  to.y+=1.05
  if(!cue.hit)to.y+=1.15
  const trail=stroke(1)
  trail.material.depthTest=true
  trail.material.color.setHex(0xffedb5)
  frame.add(trail)
  const tip=new T.Vector3(),tail=new T.Vector3()
  let released=false
  function animate(progress:number){
    if(reduced){trail.visible=false;return}
    const swing=strikeFrame(progress,false,cue.hit,cue.id)
    root?.traverseVisible(node=>{
      if('setPose' in node)(node as ActorModel).setPose(ranged?'ranged-attack':'attack',ranged?progress:swing.phase)
    })
    if(root&&!released)palm(root,from)
    released=progress>=launch
    const t=Math.max(0,Math.min(1,(progress-launch)/(contact-launch)))
    trail.visible=ranged&&progress>=launch&&progress<contact
    if(!trail.visible)return
    tip.lerpVectors(from,to,t)
    tip.y+=Math.sin(t*Math.PI)*.52
    tail.subVectors(from,to).setLength(.68).add(tip)
    const points=trail.geometry.attributes.position
    points.setXYZ(0,tip.x,tip.y,tip.z)
    points.setXYZ(1,tail.x,tail.y,tail.z)
    points.needsUpdate=true
  }
  function dispose(){
    if(root&&!reduced)root.userData.fieldStrikeEnded=true
    trail.geometry.dispose()
    trail.material.dispose()
  }
  return {frame,animate,visual:{dispose},missile:undefined,floor:event.to.floor,duration,contact,reduced}
}

// Штатный эффект использует шаги по пять футов. Локальное начало
// ставим относительно точки попадания, чтобы не округлять её координаты.
function burst(event:FieldEffect,root?:T.Object3D|null){
  if(event.strike)return weapon(event,event.strike,root)
  const from=root?palm(root,new T.Vector3()):position(event.from)
  if(!root)from.y+=1.2
  const to=position(event.to),step=meters(5)
  const dx=(from.x-to.x)/step,dz=(from.z-to.z)/step
  const pad=Math.ceil(event.radiusFeet/5)+2
  const center={x:Math.max(pad,Math.ceil(-dx)+1),y:Math.max(pad,Math.ceil(-dz)+1)}
  const origin={x:center.x+Math.round(dx),y:center.y+Math.round(dz)}
  const caster={id:event.actorId,...origin,combatPoint:{x:(center.x+dx)*step,z:(center.y+dz)*step}}
  const width=Math.max(center.x+pad,Math.ceil(origin.x)+2)
  const height=Math.max(center.y+pad,Math.ceil(origin.y)+2)
  if(!(width>0&&height>0&&width<=100&&height<=100))return
  const map=tacticalMapFromCells(Array.from({length:width*height},(_,i)=>({
    x:i%width,y:Math.floor(i/width),type:'floor',revealed:true
  })))
  if(!map)return
  const frame=new T.Group()
  frame.name='field-spell-effect'
  frame.scale.setScalar(step)
  frame.position.set(to.x-(center.x+.5)*step,to.y,to.z-(center.y+.5)*step)
  for(let i=0;i<width*height;i++){
    const [x,z]=toAtlas(to.x+(i%width-center.x)*step,to.z+(Math.floor(i/width)-center.y)*step)
    map.layers.elevation[i]=Math.round((ground(x,z,event.to.floor===1?1:0)-to.y)/meters(1))
  }
  const durationMs=fieldDurationMs(event.id)
  const visual=createSpellEffect3D({
    id:event.eventId,spellId:event.id,kind:'burst',actorId:event.actorId,targetIds:[],
    school:spellVisualProfile(event.id).school,origin,center,shape:'sphere',originMode:'point',
    sizeFeet:event.radiusFeet,durationMs
  },[caster],map)
  if(!visual)return
  frame.add(visual.group)
  const reduced=systemPrefersReducedMotion()
  const offset=from.clone().sub(visualPoint(map,origin,caster,.78).multiplyScalar(step).add(frame.position))
  const base=frame.position.clone()
  const missile=event.id==='fireball'||reduced?undefined:charge(event.id)
  if(missile)frame.add(missile.group)
  function animate(progress:number,elapsed:number){
    const t=Math.min(1,progress/fieldContact(event.id))
    // Родной шар отсчитывает высоту от дискретной клетки. К моменту удара поправка обнуляется.
    if(event.id==='fireball'&&!reduced)frame.position.copy(base).addScaledVector(offset,1-t**1.25)
    if(missile){
      missile.group.visible=t<1
      missile.group.scale.setScalar(1/step)
      missile.group.position.lerpVectors(from,to,t).sub(base)
      missile.group.position.y+=.65*Math.sin(Math.PI*t)+.18*t
      missile.group.position.divideScalar(step)
      missile.update(elapsed)
    }
    visual?.update(reduced ? .73 : progress)
  }
  return {frame,visual,animate,missile,floor:event.to.floor,duration:durationMs/1000,contact:fieldContact(event.id),reduced}
}

function stroke(segments:number){
  const points=new T.BufferAttribute(new Float32Array((segments+1)*3),3)
  const geometry=new T.BufferGeometry().setAttribute('position',points)
  const line=new T.Line(geometry,new T.LineBasicMaterial({transparent:true,opacity:.94,depthWrite:false,depthTest:false}))
  line.frustumCulled=false
  line.renderOrder=90
  return line
}

function label(name:string){
  const node=document.createElement('span')
  node.className=name
  node.hidden=true
  document.body.append(node)
  return node
}

type Box={left:number,right:number,top:number,bottom:number}

// Портреты живут над iframe, в системе координат страницы. Измеряем их
// только пока есть числа и переводим в локальные пиксели игрового окна.
function portraitBoxes(){
  const frame=globalThis.frameElement
  if(!frame)return []
  const bounds=frame.getBoundingClientRect()
  const boxes:Box[]=[]
  for(const node of frame.ownerDocument.querySelectorAll('.party-overlay .player-card .avatar,.world-party-rail > button,.initiative-ribbon.combat')){
    const r=node.getBoundingClientRect()
    if(r.width&&r.height)boxes.push({left:r.left-bounds.left,right:r.right-bounds.left,top:r.top-bounds.top,bottom:r.bottom-bounds.top})
  }
  return boxes
}

export function damageLabel(point:T.Vector3,head:T.Vector3,width:number,height:number,boxes:Box[]){
  if(Math.abs(point.x)>1||Math.abs(point.y)>1||Math.abs(point.z)>1)return
  const x=(1+point.x)*width/2,y=(1-head.y)*height/2
  // Учитываем высоту шрифта и весь подъём над головой за время появления.
  let left=T.MathUtils.clamp(x,30,width-30),top=T.MathUtils.clamp(y,86,height-4)
  for(const box of boxes){
    if(left+30<box.left||left-30>box.right||top<box.top||top-84>box.bottom)continue
    if(box.left<width*.18)left=box.right+32
    else top=box.bottom+86
  }
  return {left,top}
}

export function createFieldCasting({scene,camera,field,hero,actorRoot,burstPhase,inside=()=>false,onPick,onCancel,onCue}:Options){
  const pose=castingPose(hero)
  const delayed=new Map<string,Scorch>()
  const scorches=createScorches(scene,inside)
  let held:ReturnType<typeof charge>|undefined,time=0
  const hand=new T.Vector3()
  const reticle=new T.Group(),area=createSpellGroundPreview(),arc=createSpellAimArc()
  reticle.name='field-spell-aim'
  reticle.add(area.mesh,arc)
  reticle.visible=false
  scene.add(reticle)
  const warningRing=new T.Mesh(new T.RingGeometry(.39,.46,40),new T.MeshBasicMaterial({
    color:0xff5940,depthTest:false,depthWrite:false,transparent:true,side:T.DoubleSide
  }))
  warningRing.rotation.x=-Math.PI/2
  warningRing.renderOrder=91
  const warnings:T.Mesh[]=[]
  function warn(index:number,at:T.Vector3){
    if(!warnings[index]){
      warnings[index]=warningRing.clone()
      reticle.add(warnings[index])
    }
    warnings[index].position.copy(at)
    warnings[index].position.y+=.08
    warnings[index].visible=true
  }
  const hint=label('field-spell-hint')
  const mouse=new T.Vector2(),ray=new T.Raycaster(),sample=new T.Vector3()
  let aim:Aim|null=null,view:View={floor:0,allies:[]}
  const seen=new Set<string>()
  const playing=new Set<NonNullable<ReturnType<typeof burst>> & {elapsed:number,damage:FieldEffect['damage'],mark?:Scorch}>()
  const numbers=new Set<{node:HTMLElement,at:T.Vector3,age:number,floor:Floor}>()
  const aimHeight=(u:number,v:number)=>surface(...toAtlas(u,v),view.floor)
  const aimVisible=(u:number,v:number)=>{
    const [x,z]=toAtlas(u,v)
    return x>=3&&x<=1597&&z>=3&&z<=1021&&!wallAt(x,z,view.floor)
  }
  function pointer(x:number,y:number){
    const rect=field.getBoundingClientRect()
    mouse.set((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2)
  }
  field.addEventListener('pointermove',e=>{if(aim)pointer(e.clientX,e.clientY)})
  function choose(next:Aim|null){
    held?.dispose()
    held=next?charge(next.id):undefined
    if(held)scene.add(held.group)
    if(!next)delete field.dataset.charge
    aim=next
    mouse.set(0,0)
    reticle.visible=false
    hint.hidden=true
    if(next)field.dataset.casting=next.id
    else delete field.dataset.casting
  }
  function cancel(){
    if(!aim)return
    choose(null)
    onCancel()
  }
  function hit(){
    ray.setFromCamera(mouse,camera)
    const floor=view.floor
    function above(d:number){
      ray.ray.at(d,sample)
      return sample.y>aimHeight(sample.x,sample.z)
    }
    const limit=camera.position.distanceTo(hero.position)+Math.max(90,meters(aim!.rangeFeet))
    let low=0
    for(let d=.1;d<limit;d+=.25){
      if(above(d)){low=d;continue}
      let high=d
      for(let i=0;i<12;i++){
        const mid=(low+high)/2
        if(above(mid))low=mid
        else high=mid
      }
      ray.ray.at(high,sample)
      const [x,z]=toAtlas(sample.x,sample.z)
      if(floor===1&&(Math.abs(x-innRoom.x)>innRoom.depth/2||Math.abs(z-innRoom.z)>innRoom.width/2))return
      if(x>=3&&x<=1597&&z>=3&&z<=1021)return {x,z,floor}
      return
    }
  }
  // Линию прицеливания проверяем от позиции героя. Кисть задаёт только
  // видимую дугу, а распространение взрыва за углы решает сервер после выбора.
  function aimCheck(target:Point,spell:Aim){
    const from=hero.position,to=position(target)
    const distance=Math.hypot(from.x-to.x,from.z-to.z)
    const [x,z]=toAtlas(from.x,from.z)
    return {from,to,distance,far:distance>meters(spell.rangeFeet),wall:obstruction({x,z},target)}
  }
  function pick(cx:number,cy:number){
    if(!aim)return
    pointer(cx,cy)
    const target=hit()
    if(!target)return
    const {far,wall}=aimCheck(target,aim)
    if(far||wall!==undefined)return
    choose(null)
    onPick(target)
  }
  function preview(spell:Aim){
    const target=hit()
    reticle.visible=!!target
    hint.hidden=false
    if(!target){
      hint.textContent='Укажите точку на земле'
      hint.dataset.warning='false'
      return
    }
    const {from,to,distance,far,wall}=aimCheck(target,spell)
    const radius=meters(spell.radiusFeet)
    const [hx,hz]=toAtlas(hand.x,hand.z)
    const blockedAt=obstruction({x:hx,z:hz},target)??wall
    const self=wall===undefined&&distance<=radius
    let count=0
    if(self)warn(count++,from)
    if(wall===undefined)for(const p of view.allies){
      if((p.floor??0)!==view.floor)continue
      const [u,v]=toWorld(p.x,p.z)
      if(Math.hypot(u-to.x,v-to.z)<=radius)warn(count++,position(p))
    }
    for(let i=count;i<warnings.length;i++)warnings[i].visible=false
    const ally=count>Number(self)
    const warning=[far?'Вне дальности':wall?'Преграда':'',self&&ally?'Вы и союзники в зоне':self?'Вы в зоне':ally?'Союзники в зоне':''].filter(Boolean).join(' · ')
    const invalid=far||wall!==undefined,danger=self||ally,reducedMotion=systemPrefersReducedMotion()
    const color=spellAimColor(spell.id,undefined,invalid,danger)
    hint.dataset.warning=String(!!warning)
    const text=[distance.toFixed(1)+' м','радиус '+radius.toFixed(1)+' м',warning].filter(Boolean).join(' · ').replaceAll('.',',')
    if(hint.textContent!==text)hint.textContent=text
    to.y=aimHeight(to.x,to.z)
    if(wall!==undefined)area.mesh.visible=false
    else{
      area.update({center:to,radius,spellId:spell.id,invalid,danger,reducedMotion,
        heightAt:aimHeight,visibleAt:aimVisible,lift:.036})
      area.tick(time)
    }
    arc.update({from:hand,to,color,blocked:blockedAt!==undefined,blockedAt,reducedMotion,time})
  }
  function showDamage(damage:FieldEffect['damage']){
    for(const p of damage??[]){
      if(!(p.amount>0)||!Number.isFinite(p.amount))continue
      const node=label('field-spell-damage')
      node.textContent='−'+p.amount
      numbers.add({node,at:position(p),floor:p.floor,age:0})
    }
  }
  function play(event:FieldEffect){
    if(!event.eventId||seen.has(event.eventId))return
    seen.add(event.eventId)
    if(seen.size>512)seen.delete(seen.values().next().value!)
    const mark=event.id==='fireball'?{...event.to,id:event.eventId,radiusFeet:event.radiusFeet}:undefined
    const fx=document.hidden||event.to.floor!==view.floor?undefined:burst(event,actorRoot?.(event.actorId))
    if(!fx){if(mark)scorches.add(mark,false);return}
    onCue(event.id,event)
    scene.add(fx.frame)
    playing.add({...fx,mark,elapsed:0,damage:event.damage})
  }
  function update(dt:number,next:View){
    if(view.floor!==next.floor)area.invalidate()
    view=next
    pose.update(dt,!!aim,systemPrefersReducedMotion())
    if(aim&&held){
      time+=dt
      held.group.position.copy(palm(hero,hand))
      held.group.visible=hero.visible
      if(held.group.visible&&field.dataset.charge!==aim.id)field.dataset.charge=aim.id
      if(!held.group.visible)delete field.dataset.charge
      held.update(systemPrefersReducedMotion()?0:time)
      preview(aim)
    }
    let flights=0
    for(const fx of playing){
      fx.elapsed+=dt
      const {reduced}=fx
      const progress=document.hidden?1:Math.min(1,fx.elapsed/(reduced ? .18 : fx.duration))
      fx.frame.visible=fx.floor===view.floor
      fx.animate(progress,fx.elapsed)
      if(fx.frame.visible&&!reduced&&progress<fx.contact&&fx.frame.name==='field-spell-effect')flights++
      if(fx.mark&&progress>=fx.contact){
        scorches.add(fx.mark,!reduced&&!document.hidden)
        fx.mark=undefined
      }
      if(fx.damage&&progress>=fx.contact){
        if(!document.hidden&&fx.frame.visible)showDamage(fx.damage)
        fx.damage=undefined
      }
      if(progress>=1){
        fx.missile?.dispose()
        fx.visual.dispose()
        fx.frame.removeFromParent()
        playing.delete(fx)
      }
    }
    for(const [id,mark] of delayed){
      const phase=burstPhase?.(id)
      if(phase!==undefined&&phase<fieldContact('fireball'))continue
      scorches.add(mark,phase!==undefined&&!systemPrefersReducedMotion())
      delayed.delete(id)
    }
    const count=String(scorches.update(dt,view.floor))
    if(field.dataset.scorches!==count)field.dataset.scorches=count
    if(field.dataset.fieldFlight!==String(flights))field.dataset.fieldFlight=String(flights)
    const boxes=numbers.size?portraitBoxes():[]
    for(const n of numbers){
      n.age+=dt
      if(n.age>=1.35||document.hidden||n.floor!==view.floor){n.node.remove();numbers.delete(n);continue}
      sample.copy(n.at)
      sample.y+=.9
      sample.project(camera)
      const head=n.at.clone()
      head.y+=2
      const spot=damageLabel(sample,head.project(camera),field.clientWidth,field.clientHeight,boxes)
      n.node.hidden=!spot
      if(!spot)continue
      n.node.style.left=spot.left+'px'
      n.node.style.top=spot.top+'px'
      n.node.style.opacity=String(Math.min(1,(1.35-n.age)*3))
    }
  }
  function restore(marks:readonly Scorch[]){
    // Проекция приходит сразу за событием. Ещё летящий шар оставит след при контакте.
    const pending=new Set<string>()
    for(const fx of playing){
      if(!fx.mark)continue
      const id=fx.mark.id
      fx.mark=marks.find(mark=>mark.id===id)
      if(fx.mark)pending.add(id)
    }
    delayed.clear()
    for(const mark of marks){
      if(pending.has(mark.id))continue
      const phase=burstPhase?.(mark.id)
      if(phase===undefined)continue
      if(phase<fieldContact('fireball'))delayed.set(mark.id,mark)
      else scorches.add(mark,!systemPrefersReducedMotion())
    }
    scorches.restore(marks.filter(mark=>!pending.has(mark.id)&&!delayed.has(mark.id)))
  }
  return {showDamage,presenting:()=>playing.size>0||numbers.size>0,beforePose:pose.reset,restore,choose,active:()=>!!aim,cancel,pick,play,update}
}
