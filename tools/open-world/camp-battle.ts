import { createAlarmBell } from '../../src/alarmBell'
import { combatCell } from '../../src/world-combat-measures'
import { createCampGuides } from './camp-guides'
import { createCombatFloatingResults } from '../../src/combat-floating-result'
import { createIllusionVisuals } from '../../src/illusion-visuals'
import { createScoutVisuals } from '../../src/scout-visuals'
import { createFigurePlacement, crawlStroke, onFloor, proneFrame, strikeFrame } from '../../src/board3d-combat'
import { attackOutcome, combatAnimationUsesReducedMotion, strikeImpactProgress, strikeUsesProjectile } from '../../src/combat-animation'
import { isSpellAnimationCue, systemPrefersReducedMotion } from '../../src/spell-effects'
import { createGroundItems } from '../../src/ground-item-visuals'
import { createThrowAim, jumpFrame, throwFrame } from '../../src/throw-motion'
import { combatCastFrame, combatDodgeReaction, combatHitReaction } from '../../src/astohan-combat-motion'
import { createCampCharge, createCampSpellAim } from './camp-spell-aim'
import { createCampEffects } from './camp-battle-effects'
import { toAtlas, toWorld } from './world-space'
import * as T from 'three'
import {
  actorFigureHeight, createActorModel, DEFAULT_ACTOR_MODEL_MANIFEST, loadActorModelManifest,
  resolveModelProfile, type ActorModel, type ActorPose,
} from '../../src/actor-models'
import type { WorldCombat, WorldCombatActor, WorldCombatPick } from '../../src/open-world-combat'
import { heightAt } from './terrain'
import { floorHeight } from './inn-floor'

type Point = { x:number; z:number }
type Cell = { x:number; y:number; point?:Point; side?:number }
type Figure = {
  data:WorldCombatActor
  root:T.Group
  request:AbortController
  model?:ActorModel
  label?:HTMLButtonElement
  height?:number
  pose?:ActorPose
  placement:ReturnType<typeof createFigurePlacement>
  transition?:{pose:ActorPose; time:number; rising?:boolean}
  stride:number
  forced?:string
  thrownFrom?:T.Vector3
  route:T.Vector3[]
}

function surfaceHeight(x:number,z:number,floor:0|1=0) {
  const [u,v]=toAtlas(x,z)
  return heightAt(u,v)+floorHeight(u,v,floor)
}

// Центр лагеря остаётся на месте заказа. Одна клетка равна пяти футам.
const spacing = 1.524
// Точка сервера задаёт опору, а модель и кольцо стоят в центре её площади.
function offset(cell:Cell) { return ((cell.side??1)-1)*spacing/2 }
export function campPosition(battle:WorldCombat, cell:Cell) {
  const [cx,cz]=toWorld(battle.center.x,battle.center.z)
  const x=cx+offset(cell)+(cell.point?.x??cell.x*spacing)-battle.originCell.x*spacing
  const z=cz+offset(cell)+(cell.point?.z??cell.y*spacing)-battle.originCell.y*spacing
  return new T.Vector3(x,surfaceHeight(x,z,battle.center.floor),z)
}

function localModel(root:T.Group) {
  return root.children.find((node):node is ActorModel => 'setPose' in node)
}

async function load(figure:Figure,input:WorldCombatActor['actor']) {
  const {signal}=figure.request
  const manifest=await loadActorModelManifest().catch(()=>DEFAULT_ACTOR_MODEL_MANIFEST)
  if(signal.aborted)return
  const height=actorFigureHeight(input,resolveModelProfile(input,manifest),figure.data.side??1,1.75)
  figure.height=height
  const model=await createActorModel(input,{manifest,signal,height})
  if(signal.aborted){model.dispose();return}
  figure.model=model
  figure.placement.body.add(model)
}

export function createCampBattle(scene:T.Scene,camera:T.Camera,field:HTMLCanvasElement,
  onPick:(pick:WorldCombatPick)=>void,local:T.Group,startCue:(id:string)=>void=()=>{},
  onHover:(pick?:WorldCombatPick)=>void=()=>{},
  residentModel?:(id:string)=>WorldCombatActor['actor']|undefined,
  residentImpact?:(id:string)=>{pitch:number;dead:boolean}|undefined,
  inside:(x:number,z:number)=>boolean=()=>false) {
  const figures=new Map<string,Figure>()
  const labels=field.ownerDocument.createElement('div')
  labels.style.cssText='position:fixed;inset:0;pointer-events:none;overflow:hidden'
  field.ownerDocument.body.append(labels)
  const floating=createCombatFloatingResults(labels)
  const measure=field.ownerDocument.createElement('span')
  measure.className='pin'
  measure.style.pointerEvents='none'
  measure.hidden=true
  labels.append(measure)
  const ground=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({
    vertexColors:true,transparent:true,opacity:.83,depthWrite:false,toneMapped:false,
  }))
  const pointer=new T.Vector2(),raycaster=new T.Raycaster(),projected=new T.Vector3()
  let state:WorldCombat|null=null
  let lastPointer:{x:number;y:number}|undefined

  function groundHeight(x:number,z:number){ return surfaceHeight(x,z,state?.center.floor) }
  function position(cell:Cell) { return campPosition(state!,cell) }
  let bell:ReturnType<typeof createAlarmBell>|undefined
  const guides=createCampGuides(scene,field,groundHeight)
  const scouts=createScoutVisuals(scene)
  const illusions=createIllusionVisuals(scene)
  const heldSpell=createCampCharge(scene,local,field)
  let spellAim:ReturnType<typeof createCampSpellAim>|undefined
  const groundItems=createGroundItems(scene,1)
  const throwAim=createThrowAim(scene,1,field)
  const effects=createCampEffects(scene,position,spacing,startCue)
  function focus() {
    const target=state?.selectedId && figures.get(state.selectedId)
    if(target && target.root!==local && target.data.alive)return target.root.position
    let nearest:T.Vector3|undefined
    for(const {data,root} of figures.values()){
      if(data.kind!=='enemy'||!data.alive)continue
      if(!nearest || local.position.distanceToSquared(root.position)<local.position.distanceToSquared(nearest))nearest=root.position
    }
    return nearest
  }

  function remove(figure:Figure) {
    figure.request.abort()
    figure.label?.remove()
    if(figure.root===local){
      const actor=localModel(figure.placement.body)
      if(actor){local.add(actor);actor.setPose('idle')}
      figure.placement.body.removeFromParent()
      if(state)local.position.y=groundHeight(local.position.x,local.position.z)
    }
    else {
      figure.root.removeFromParent()
      figure.model?.dispose()
    }
    figures.delete(figure.data.id)
  }

  function add(data:WorldCombatActor) {
    const root=data.id===state?.heroId?local:new T.Group()
    const figure:Figure={data,root,request:new AbortController(),route:[],stride:0,
      placement:createFigurePlacement(root,(data.side??1)*spacing,true)}
    figures.set(data.id,figure)
    root.position.copy(position(data))
    if(root!==local) {
      root.name=data.actor.label
      scene.add(root)
      const label=field.ownerDocument.createElement('button')
      label.className='pin'
      label.dataset.campActor=data.id
      label.style.cssText='pointer-events:auto;font-weight:600;max-width:min(210px,45vw);overflow:hidden;text-overflow:ellipsis'
      label.title=data.actor.label
      label.onclick=()=>onPick({actorId:data.id})
      labels.append(label)
      figure.label=label
      const resident=data.residentId?residentModel?.(data.residentId):undefined
      void load(figure,resident??data.actor).catch(error=>{
        if(!figure.request.signal.aborted)console.warn('Не загрузился участник боя',error)
      })
    }
    return figure
  }

  // Все отметки повторяют рельеф. В сцене остаются исходная земля и её материалы.
  function paint() {
    if(!state)return
    const vertices:number[]=[],colors:number[]=[]
    const color=new T.Color()
    function point(x:number,z:number){
      vertices.push(x,groundHeight(x,z)+.085,z)
      colors.push(color.r,color.g,color.b)
    }
    function ring(p:T.Vector3,r:number) {
      for(let i=0;i<48;i++)for(const a of [i,i+1]){
        point(p.x+r*Math.cos(a*Math.PI/24),p.z+r*Math.sin(a*Math.PI/24))
      }
    }
    for (const actor of state.actors) for (const tile of actor.sight?.tiles ?? []) {
      const {x,z}=position(tile), r=spacing/2
      color.setHex(tile.close?0xff603b:tile.dim?0xb58d62:0xef985d)
      const corners=[[x-r,z-r],[x+r,z-r],[x+r,z+r],[x-r,z+r]]
      for(let i=0;i<4;i++)if(tile.border & (1<<i)){
        const a=corners[i], b=corners[(i+1)%4]
        for(let j=0;j<4;j++)for(const t of [j/4,(j+1)/4])point(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t)
      }
      // Штриховка различает ближнюю зону и полутень также без цвета.
      const count=tile.close?8:tile.dim?2:4
      for(let i=0;i<count;i++){
        const shift=spacing*((i+.5)/count-.5)
        point(x-r,z+shift);point(x+r,z+shift)
      }
    }
    const selected=state.actors.find(a=>a.id===state?.selectedId&&a.alive)
    if(selected){
      color.setHex(selected.kind==='enemy'?0xff885c:0xffdc86)
      ring(position(selected),offset(selected)+.56);ring(position(selected),offset(selected)+.6)
    }
    const hero=state.actors.find(a=>a.id===(state?.activeId??state?.heroId))
    const preview=state.preview
    const source=hero&&figures.get(hero.id)
    const spell=preview?.spellId&&preview.path.length&&source
    if(preview?.throwArc&&preview.path.length){
      const aim=(point:Point)=>position({x:0,y:0,point})
      throwAim(aim(preview.path[0]),aim(preview.point),preview.valid)
    }else throwAim()
    if(!spell)spellAim?.hide()
    if(spell&&preview&&source){
      spellAim??=createCampSpellAim(scene,groundHeight,inside)
      const aim=(point:Point)=>position({x:0,y:0,point})
      const label=spellAim.show(state,source.root,aim(preview.path[0]),aim(preview.point),position({x:0,y:0}))
      measure.textContent=label.text
      measure.style.color=label.color
    }else if(hero&&(state.selectedCell||preview)){
      const side=state.movementMode?hero.side:1
      const end=position({...(state.selectedCell??hero),side,point:preview?.point??state.selectedPoint})
      color.setHex(preview?.valid===false?0xff8468:0xffde8a)
      ring(end,.19);ring(end,.22)
      if(preview?.radiusMeters){
        const radius=preview.radiusMeters
        const base=position(hero)
        const angle=Math.atan2(end.z-base.z,end.x-base.x)
        const dx=Math.cos(angle),dz=Math.sin(angle)
        function segment(a:T.Vector3,b:T.Vector3){
          const n=Math.max(1,Math.ceil(a.distanceTo(b)*4))
          for(let i=0;i<n;i++)for(const t of [i/n,(i+1)/n])point(a.x+(b.x-a.x)*t,a.z+(b.z-a.z)*t)
        }
        if(preview.shape==='cone'){
          const arc=Math.atan(.5)
          let previous=base
          for(let i=0;i<=32;i++){
            const theta=angle-arc+2*arc*i/32
            const next=new T.Vector3(base.x+radius*Math.cos(theta),base.y,base.z+radius*Math.sin(theta))
            segment(previous,next)
            previous=next
          }
          segment(previous,base)
        }else if(preview.shape==='line'||preview.shape==='cube'||preview.shape==='square'){
          const square=preview.shape==='square',across=preview.shape==='line'&&preview.directed===false
          const origin=square||across?end:base
          const half=preview.shape==='line'?(preview.widthMeters??spacing)/2:radius/2
          const near=across||square?-half:0,far=across||square?half:radius,side=across?radius/2:half
          const x=square?1:dx,z=square?0:dz
          const corners=[[near,side],[far,side],[far,-side],[near,-side]].map(([u,v])=>
            new T.Vector3(origin.x+x*u-z*v,origin.y,origin.z+z*u+x*v))
          corners.forEach((corner,i)=>segment(corner,corners[(i+1)%4]))
        }else ring(end,radius)
      }
      const path=preview
        ? preview.path.map(point=>position({...hero,point,side}))
        : state.path?.length?[position(hero),...state.path.slice(0,-1).map(p=>position({...p,side})),end]:[]
      for(let i=1;i<path.length;i++){
        const a=path[i-1],b=path[i],dx=b.x-a.x,dz=b.z-a.z
        const segments=Math.max(1,Math.ceil(a.distanceTo(b)*4))
        const length=Math.hypot(dx,dz)
        if(length<1e-6)continue
        for(let s=0;s<segments;s++)for(const width of [-.018,0,.018]){
          const shift=width/length
          for(const t of [s/segments,(s+1)/segments])point(a.x+dx*t+dz*shift,a.z+dz*t-dx*shift)
        }
      }
    }
    ground.geometry.dispose()
    ground.geometry=new T.BufferGeometry()
    ground.geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    ground.geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  }

  function sync(next:WorldCombat|null) {
    if(next===state)return
    const previous=state&&next&&state.locationId===next.locationId
      &&state.center.x===next.center.x&&state.center.z===next.center.z&&state.center.floor===next.center.floor
      &&state.originCell.x===next.originCell.x&&state.originCell.y===next.originCell.y?state:null
    if(!previous||!next||next.heroId!==previous.heroId||next.activeId!==next.heroId)heldSpell.stop()
    if(!previous||next?.casting&&next.casting.spellId!==previous.casting?.spellId)lastPointer=undefined
    state=next
    guides.sync(next,next?.guides?position({x:0,y:0}):null)
    const alarm=next?.guides?.alarm?.[0]
    if(alarm){
      bell??=createAlarmBell(scene,1)
      bell.sync(position({x:0,y:0,point:alarm}),next?.guides?.alarmStatus)
    }else if(bell){
      bell.dispose()
      bell=undefined
    }
    if(next&&!previous)effects.sync(null)
    effects.sync(next)
    if(!next || previous?.heroId!==next.heroId || next.animationsEnabled===false)floating.clear()
    if(next){
      scouts.sync(next.scouts??[],position,spacing)
      illusions.sync(next.impressions??[],position,spacing)
    }else{
      scouts.dispose()
      illusions.dispose()
    }
    for(const figure of figures.values()){
      const actor=next?.actors.find(a=>a.id===figure.data.id)
      if(!previous||!actor||actor.residentId!==figure.data.residentId||actor.side!==figure.data.side||previous.heroId!==next?.heroId||
        JSON.stringify(actor.actor)!==JSON.stringify(figure.data.actor))remove(figure)
    }
    measure.hidden=true
    if(!next){
      groundItems.clear()
      throwAim()
      if(field.dataset){delete field.dataset.throwPhase;delete field.dataset.jumpPhase;delete field.dataset.itemFlight}
      spellAim?.dispose()
      spellAim=undefined
      field.style.cursor=''
      ground.removeFromParent()
      ground.geometry.dispose()
      ground.material.dispose()
      return
    }
    if(!ground.parent)scene.add(ground)
    const hero=next.actors.find(a=>a.id===next.heroId)
    const events=previous?next.battleLog.filter(e=>!previous.battleLog.some(old=>old.id===e.id)):[]
    for(const actor of next.actors){
      const figure=figures.get(actor.id)??add(actor)
      const old=figure.data
      if(actor.x!==old.x||actor.y!==old.y||actor.point?.x!==old.point?.x||actor.point?.z!==old.point?.z) {
        const move=events.slice().reverse().find(e=>e.type==='move'&&e.actorId===actor.id)
        const dest=position(actor)
        const preview=previous?.selectedCell
        const planned=previous?.heroId===actor.id&&preview?.x===actor.x&&preview.y===actor.y?previous:undefined
        const metric=move?.combatPath??(planned?.movementMode?planned.preview?.path:undefined)
        const forced=next.effects?.find(c=>c.kind==='move'&&(c.forced||c.jump)&&c.actorId===actor.id&&c.id===move?.id)
        figure.thrownFrom=forced?.kind==='move'&&(forced.thrownAlly!=null||forced.jump)?position(old):undefined
        figure.forced=forced?.id
        figure.stride=0
        if(move?.teleport||next.animationsEnabled===false||systemPrefersReducedMotion()){figure.route=[];figure.root.position.copy(dest)}
        else if(figure.thrownFrom)figure.route=[dest]
        else if(metric?.length)figure.route=[...metric.slice(1,-1).map(point=>position({...actor,point})),dest]
        else figure.route=[...(move?.path??planned?.path??[]).filter(p=>
          !(p.x===old.x&&p.y===old.y)&&!(p.x===actor.x&&p.y===actor.y)).map(p=>position({...p,side:actor.side})),dest]
      }
      figure.data=actor
      if(figure.label){
        const a=hero&&position(hero),b=position(actor)
        const distance=hero&&a&&Math.hypot(
          Math.max(0,Math.hypot(a.x-b.x,a.z-b.z)-offset(hero)-offset(actor)),
          (hero.altitudeMeters??0)-(actor.altitudeMeters??0),
        )
        figure.label.textContent=actor.actor.label+(distance!=null?' · '+distance.toFixed(1).replace('.',',')+' м':'')
        figure.label.setAttribute('aria-pressed',String(actor.id===next.selectedId))
        figure.label.classList.toggle('chosen',actor.id===next.selectedId)
        figure.label.style.color=actor.kind==='enemy'?'#ffbe99':'#bde6ef'
      }
      if(old.alive&&!actor.alive)figure.transition={pose:actor.kind==='hero'?'unconscious':'death',time:0}
      else if(actor.alive&&!!actor.prone!==!!old.prone)figure.transition={pose:'prone',time:0,rising:!actor.prone}
    }
    if(!previous)groundItems.clear()
    groundItems.sync(next.droppedItems??[],position,next.animationsEnabled===false||field.ownerDocument.hidden||systemPrefersReducedMotion()
      ?undefined:id=>figures.get(id)?.root)
    if(next.preview){
      measure.textContent=next.preview.label
      measure.style.color=next.preview.valid?'#ffde8a':'#ff8468'
    }
    paint()
  }

  function update(dt:number) {
    if(!state)return
    scouts.update(dt)
    illusions.update(dt)
    const playback=effects.update(dt)
    const now=performance.now()
    if(field.ownerDocument.hidden)floating.clear()
    if(playback){
      const {cue,progress}=playback
      const reduced=combatAnimationUsesReducedMotion(cue)
      const phase=isSpellAnimationCue(cue)?combatCastFrame(cue,progress,reduced).effectProgress:progress
      if(cue.kind!=='condition')floating.show(cue,progress,phase,reduced,now)
    }
    const ownTurn=state.activeId===state.heroId
    const casting=ownTurn&&!playback&&!field.ownerDocument.hidden?state.casting:undefined
    const target=casting&&state.preview?.spellId===casting.spellId
      ?position({x:0,y:0,point:state.preview.point}):focus()
    const taken:{x:number;y:number}[]=[]
    const width=field.clientWidth,height=field.clientHeight
    bell?.project(labels,camera,width,height,Boolean(state.guides?.alarmPassive||state.pointTarget),()=>{
      const point=state?.guides?.alarm?.[0]
      if(point)onPick({cell:combatCell(point),point})
    })
    if(state.preview){
      const actor=figures.get(state.activeId??state.heroId)
      const side=state.movementMode?actor?.data.side:1
      const v=projected.copy(position({x:0,y:0,side,point:state.preview.point}))
      v.y+=.24
      v.project(camera)
      measure.hidden=Math.abs(v.z)>1||Math.abs(v.x)>1||Math.abs(v.y)>1
      if(!measure.hidden){
        const x=(1+v.x)*width/2,y=(1-v.y)*height/2
        measure.style.left=x+'px'
        measure.style.top=y+'px'
        taken.push({x,y})
      }
    }
    const action=playback?.cue
    const thrown=action?.kind==='move'&&(action.jump||action.thrownAlly!=null&&action.sourceActorId)&&
      !combatAnimationUsesReducedMotion(action)?figures.get(action.actorId):undefined
    const source=action?.kind==='move'&&action.jump?thrown:action?.kind==='move'&&action.sourceActorId?figures.get(action.sourceActorId):undefined
    const flight=thrown&&source&&action?.kind==='move'&&playback
      ?action.jump?jumpFrame(thrown.thrownFrom??position(action.from),position(thrown.data),playback.progress,1)
      :throwFrame(thrown.thrownFrom??position(action.from),source.root.position,position(thrown.data),playback.progress,!!action.thrownAlly,1)
      :undefined
    if(field.dataset){
      const key=action?.kind==='move'&&action.jump?'jumpPhase':'throwPhase'
      if(flight)field.dataset[key]=flight.phase
      else if(field.dataset.throwPhase||field.dataset.jumpPhase){delete field.dataset.throwPhase;delete field.dataset.jumpPhase}
    }
    for(const figure of figures.values()){
      const {root,data,label,route,placement,transition}=figure
      const p=root.position
      const cue=playback?.cue, progress=playback?.progress??0
      const reduced=state.animationsEnabled===false || (cue?combatAnimationUsesReducedMotion(cue):systemPrefersReducedMotion())
      const forced=cue?.kind==='move'&&cue.actorId===data.id&&cue.forced
      const waiting=figure.forced && cue && cue.id!==figure.forced
      if(figure.thrownFrom&&!waiting&&(!flight||figure!==thrown||progress>=1)){
        p.copy(position(data))
        figure.thrownFrom=undefined
        figure.forced=undefined
        route.length=0
      }
      const walking=route.length>0 && !waiting && !figure.thrownFrom
      if(walking){
        const next=route[0]
        const dx=next.x-p.x,dz=next.z-p.z,dist=Math.hypot(dx,dz)
        if(dist>.01&&!forced)root.rotation.y=Math.atan2(dx,dz)
        const step=reduced?Infinity:dt*(forced?7:data.prone?2.45:5)
        figure.stride+=Math.min(step,dist)/spacing
        if(dist<=step){p.copy(next);route.shift()}
        else{p.x+=dx*step/dist;p.z+=dz*step/dist}
        if(!route.length)figure.forced=undefined
      }else if(!data.prone&&data.alive){
        const id=cue?.kind==='strike'&&cue.actorId===data.id?cue.targetId
          :cue?.kind==='condition'&&cue.sourceActorId===data.id?cue.targetId:undefined
        const look=(id&&figures.get(id)?.root.position)||(data.kind==='enemy'?local.position:target)
        if(!id && data.sight)root.rotation.y=data.sight.yaw
        else if(look && look!==p)root.rotation.y=Math.atan2(look.x-p.x,look.z-p.z)
      }
      p.y=groundHeight(p.x,p.z)+(data.altitudeMeters??0)
      if(flight&&figure===thrown)p.copy(flight.point)
      const actor=root===local?localModel(root)??localModel(placement.body):figure.model
      if(actor){
        if(actor.parent!==placement.body){placement.body.add(actor);figure.pose=undefined;placement.invalidate()}
        if(root.userData.fieldStrikeEnded){
          delete root.userData.fieldStrikeEnded
          figure.pose=undefined
        }
        const body=placement.body
        body.rotation.set(0,0,0)
        let pose:ActorPose=!data.alive?data.kind==='hero'?'unconscious':'death':data.prone?'prone':walking?'walk':'idle'
        let frame:number|undefined=onFloor(pose)?1:undefined
        let crawl=0, forward=0, sideways=0
        if(reduced)figure.transition=undefined
        else if(flight&&figure===thrown){
          figure.transition=undefined
          pose=flight.pose;frame=flight.frame
          root.rotation.y=flight.yaw
          body.rotation.z=flight.roll
          if('pitch' in flight)body.rotation.x=flight.pitch
        }else if(flight&&figure===source){
          pose='cast';frame=flight.reach
          root.rotation.y=flight.yaw
          body.rotation.x=-.16*flight.reach
        }else if(transition){
          const duration=transition.rising ? .78 : transition.pose==='prone' ? .66 : .86
          const matching=cue?.kind==='condition'&&cue.targetId===data.id&&cue.condition===(transition.rising?'stand-up':transition.pose)
          const defer=cue && !matching && (cue.kind==='strike'||(cue.kind==='condition'&&cue.condition==='shove')) && cue.targetId===data.id
          if(!defer)transition.time+=dt
          const t=matching?progress:Math.min(1,transition.time/duration)
          pose=transition.pose
          frame=pose==='prone'?proneFrame(t,transition.rising):t
          if(t>=1)figure.transition=undefined
        }else if(walking&&data.prone&&!forced) crawl=crawlStroke(figure.stride,.5)
        else if(forced&&!data.prone){
          pose='hit';frame=progress
          p.y+=Math.sin(Math.PI*progress)*.22
        }else if(cue?.kind==='strike'&&cue.actorId===data.id){
          const ranged=strikeUsesProjectile(cue)
          const swing=strikeFrame(progress,!!cue.critical,cue.hit,cue.id)
          if(data.prone)crawl=Math.sin(Math.PI*progress)
          else{
            pose=ranged?'ranged-attack':'attack'
            frame=ranged?progress:swing.phase
            if(!ranged){forward=swing.lunge*spacing;body.rotation.set(swing.lean,swing.twist,0)}
          }
        }else if(cue?.kind==='strike'&&cue.targetId===data.id&&pose==='idle'){
          const contact=strikeImpactProgress(cue), result=attackOutcome(cue)
          const source=figures.get(cue.actorId)?.root.position
          if(source){
            const from={x:source.x,y:source.z},to={x:p.x,y:p.z}
            const t=Math.max(0,(progress-contact)/(1-contact))
            const reaction=result==='miss'?combatDodgeReaction(from,to,progress,contact,1)
              :combatHitReaction(from,to,t,result==='critical')
            forward=(reaction.x*Math.sin(root.rotation.y)+reaction.y*Math.cos(root.rotation.y))*spacing
            sideways=(reaction.x*Math.cos(root.rotation.y)-reaction.y*Math.sin(root.rotation.y))*spacing
            body.rotation.x=-reaction.lean
            if(t>0&&cue.hit){pose='hit';frame=t}
          }
        }else if(cue?.kind==='condition'&&cue.condition==='shove'&&cue.sourceActorId===data.id&&pose==='idle'){
          const push=T.MathUtils.smoothstep(progress,0,.38)*(1-T.MathUtils.smoothstep(progress,.46,1))
          pose='attack';frame=.3*push;forward=.24*spacing*push;body.rotation.x=.18*push
        }else if(cue&&isSpellAnimationCue(cue)&&cue.actorId===data.id&&pose==='idle'){
          const gesture=combatCastFrame(cue,progress,reduced).poseProgress
          if(gesture!=null){pose='cast';frame=gesture}
        }
        if(!reduced&&pose==='idle'&&data.residentId){
          const impact=residentImpact?.(data.residentId)
          if(impact&&!impact.dead)body.rotation.x+=impact.pitch
        }
        if(frame!=null||figure.pose!==pose)placement.setPose(actor,pose,frame,crawl)
        if(!onFloor(pose)){body.position.z=forward;body.position.x=sideways}
        figure.pose=pose
        if(root!==local)actor.update(dt)
        actor.crouch?.(!!data.crouched,reduced?1:dt,!data.altitudeMeters)
      }
      if(label){
        const v=projected.copy(p)
        v.y+=(onFloor(figure.pose)?figure.placement.floorHeight??.48:figure.height??1.75)+.27
        v.project(camera)
        label.style.pointerEvents=state.pointTarget?'none':'auto'
        label.hidden=!data.alive||Math.abs(v.z)>1||Math.abs(v.x)>1||Math.abs(v.y)>1
        if(label.hidden)continue
        const x=T.MathUtils.clamp((1+v.x)*width/2,104,width-104)
        const minY=Math.abs(x-width/2)<310?Math.min(162,height*.42):76
        const base=T.MathUtils.clamp((1-v.y)*height/2,minY,height-12)
        let y=base
        for(let i=1;i<=12;i++){
          if(!taken.some(other=>Math.abs(other.x-x)<Math.min(212,width*.46)&&Math.abs(other.y-y)<33))break
          const offset=34*Math.ceil(i/2)*(i%2?1:-1)
          if(base+offset>=minY&&base+offset<height-10)y=base+offset
        }
        taken.push({x,y})
        label.style.left=x+'px'
        label.style.top=y+'px'
      }
    }
    const me=figures.get(state.heroId)
    if(ownTurn&&!playback&&me?.pose==='idle'&&me.data.alive&&!me.data.prone&&!field.ownerDocument.hidden){
      heldSpell.update(dt,casting,state.animationsEnabled===false||systemPrefersReducedMotion())
    }else heldSpell.stop()
    const itemFlight=groundItems.update(now,state.animationsEnabled!==false&&!field.ownerDocument.hidden&&!systemPrefersReducedMotion(),id=>{
      const figure=figures.get(id)
      return figure?.pose==='idle'&&!figure.route.length&&!(casting&&id===state?.heroId)
    })
    if(field.dataset){
      if(itemFlight)field.dataset.itemFlight='true'
      else delete field.dataset.itemFlight
    }
    spellAim?.tick(now/1000)
    if(floating.visible)floating.draw(now,width,height,id=>{
      const figure=figures.get(id)
      if(!figure?.root.visible)return
      const v=projected.copy(figure.root.position)
      v.y+=(onFloor(figure.pose)?figure.placement.floorHeight??.48:figure.height??1.75)+.27
      v.project(camera)
      if(Math.abs(v.z)>1 || Math.abs(v.x)>1 || Math.abs(v.y)>1)return
      const x=(1+v.x)*width/2
      let y=(1-v.y)*height/2-8
      while(taken.some(other=>Math.abs(other.x-x)<143 && y>other.y-35 && y<other.y+40))y-=38
      return {x,y:Math.max(40,y)}
    })
  }

  // Луч пересекает текущий рельеф, без дополнительной плоскости над склоном.
  function hit(clientX:number,clientY:number):WorldCombatPick|undefined {
    if(!state)return
    const rect=field.getBoundingClientRect()
    pointer.set((clientX-rect.left)*2/rect.width-1,1-(clientY-rect.top)*2/rect.height)
    raycaster.setFromCamera(pointer,camera)
    const ray=raycaster.ray
    const alarm=state.guides?.alarm?.[0]
    if(alarm&&!state.guides?.alarmPassive&&!state.pointTarget&&bell?.hit(ray))return {cell:combatCell(alarm),point:alarm}
    const bottom=new T.Vector3(),top=new T.Vector3(),point=new T.Vector3()
    let nearest=Infinity,actorId:string|undefined
    for(const {root,data,height} of figures.values()){
      if(state.pointTarget)break
      if(!data.alive||(state.movementMode!==false&&data.id===(state.activeId??state.heroId)))continue
      bottom.copy(root.position);bottom.y+=.25
      top.copy(bottom);top.y+=Math.max(.2,(height??1.75)-.39)
      if(ray.distanceSqToSegment(bottom,top,point)<(.44+offset(data))**2){
        const d=point.distanceTo(ray.origin)
        if(d<nearest){nearest=d;actorId=data.id}
      }
    }
    if(actorId)return {actorId}
    for(let d=.1;d<110;d+=.3) {
      ray.at(d,point)
      if(point.y>groundHeight(point.x,point.z))continue
      let step=.15
      while(step>.002){
        d+=point.y>groundHeight(point.x,point.z)?step:-step
        ray.at(d,point);step/=2
      }
      const [cx,cz]=toWorld(state.center.x,state.center.z)
      const mover=state.movementMode&&figures.get(state.activeId??state.heroId)
      const shift=mover?offset(mover.data):0
      const aim={x:point.x-cx+state.originCell.x*spacing-shift,z:point.z-cz+state.originCell.y*spacing-shift}
      const x=Math.round(aim.x/spacing),y=Math.round(aim.z/spacing)
      if(state.cells.some(c=>c.x===x&&c.y===y&&!c.blocked))return {cell:{x,y},point:aim}
      return
    }
  }
  function pick(clientX:number,clientY:number) {
    lastPointer={x:clientX,y:clientY}
    const selection=hit(clientX,clientY)
    if(selection)onPick(selection)
  }
  field.addEventListener('pointermove',event=>{
    if(!state||event.buttons)return
    // При закрытии голосования браузер может вернуть курсор на холст
    // без движения мыши. Не превращаем такой возврат в новую команду.
    if(lastPointer&&lastPointer.x===event.clientX&&lastPointer.y===event.clientY)return
    lastPointer={x:event.clientX,y:event.clientY}
    const selection=hit(event.clientX,event.clientY)
    field.style.cursor=selection?'pointer':''
    onHover(selection)
  })
  field.addEventListener('pointerleave',()=>{if(state)onHover()})
  return {sync,update,pick,hit,position,focus,beforePose:()=>{groundItems.restore();heldSpell.beforePose()},burstPhase:effects.burstPhase,actorRoot:(id:string)=>figures.get(id)?.root}
}
