import {BufferGeometry,Group,Line,LineDashedMaterial,Mesh,MeshBasicMaterial,RingGeometry,Vector3,type Scene,type Camera} from 'three'
import {approachState,canInspect,planApproach,stillHere,sameVisibleTarget,type ApproachTarget,type InspectionContext} from './approach'
import {worldHighlights,type HighlightPoint} from './world-highlights'
import {worldDelta,worldOffset,type P} from './navigation'
import {worldDistance,toWorld} from './world-space'
import type {Building} from './buildings'
import {visibleEntrances} from './inspection-doors'
import {citadelRoom} from './citadel-room'
import {heightAt} from './terrain'
import {floorHeight} from './inn-floor'
import './world-inspection.css'

type Adapter={
  context:()=>InspectionContext
  position:()=>P
  inside:(x:number,z:number)=>Building|undefined
  wall:(x:number,z:number)=>boolean
  highlights:()=>HighlightPoint[]
  refresh:(id:string)=>void
  canTalk:(id:string,at:P)=>boolean
  talk:(id:string)=>void
  route:(from:P,to:P)=>P[]|null
  through:(from:P,to:P)=>boolean
  walk:(path:P[])=>void
  stop:()=>void
  face:(target:ApproachTarget)=>void
  admitted:()=>boolean
  notify:(text:string)=>void
}
export function worldInspection(field:HTMLCanvasElement,scene:Scene,api:Adapter) {
  const state=approachState()
  const doc=field.ownerDocument
  const toggle=doc.createElement('button')
  toggle.id='inspect-world'
  toggle.title='Осмотр · удерживайте Alt для быстрой подсветки'
  toggle.setAttribute('aria-label','Осмотр')
  toggle.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3.5"/></svg><span>Осмотр</span>'
  doc.querySelector('header nav')!.prepend(toggle)
  const bar=doc.createElement('div')
  bar.id='world-inspection'
  bar.hidden=true
  doc.body.append(bar)
  const draw=worldHighlights(field,scene,point=>{if(!state.selection())choose(point)})
  const trail=new Group()
  const line=new Line(new BufferGeometry(),new LineDashedMaterial({color:0xffe39c,dashSize:.23,gapSize:.14}))
  const ring=new Mesh(new RingGeometry(.32,.38,40),new MeshBasicMaterial({color:0xffde86}))
  ring.rotation.x=-Math.PI/2
  trail.add(line,ring);trail.visible=false;scene.add(trail)
  let painted=false
  toggle.setAttribute('aria-pressed','false')
  let open=false,filter:'all'|'npc'|'door'='all',next=0
  let route:P[]=[],meters=0
  let retry:{id:string;floor:number}|undefined
  function ground([x,z]:P) {
    const [u,v]=toWorld(x,z)
    return new Vector3(u,heightAt(x,z)+floorHeight(x,z,api.context().floor===1?1:0)+.075,v)
  }
  function preview(from:P,path:P[]) {
    const points=[ground(from)]
    for(const to of path){
      const count=Math.ceil(worldDistance(...from,...to)/.25)
      for(let j=1;j<=count;j++)points.push(ground([from[0]+(to[0]-from[0])*j/count,from[1]+(to[1]-from[1])*j/count]))
      from=to
    }
    line.geometry.dispose()
    line.geometry=new BufferGeometry().setFromPoints(points)
    line.computeLineDistances()
    ring.position.copy(points[points.length-1])
    trail.visible=true
  }
  const doors=()=>visibleEntrances(api.position(),api.context().floor,api.inside,api.wall)
  function find(point:Pick<HighlightPoint,'kind'|'id'>):(ApproachTarget & {y:number})|undefined {
    if(point.kind==='door')return doors().find(p=>p.id===point.id)
    if(point.kind!=='npc'||!point.id)return
    api.refresh(point.id)
    const p=api.highlights().find(p=>p.kind==='npc'&&p.id===point.id)
    if(p)return {...p,id:point.id,kind:'npc'}
  }
  function available(p:ApproachTarget,at:P) {
    return p.kind==='npc'?api.canTalk(p.id,at):
      !!p.porch&&worldDistance(...at,...p.porch)<.48&&!api.inside(...at)
  }
  function button(text:string,id:string,run:()=>void) {
    const b=doc.createElement('button')
    b.id=id;b.textContent=text;b.onclick=run
    bar.append(b)
    return b
  }
  function render(note?:string){
    const active=state.selection()
    bar.hidden=!open
    toggle.setAttribute('aria-pressed',String(open))
    bar.replaceChildren()
    bar.dataset.stage=active?.stage??'browse'
    if(!open)return
    if(!active){
      for(const [kind,text] of [['all','Всё'],['npc','Люди'],['door','Входы']] as const){
        const b=button(text,'inspect-'+kind,()=>{filter=kind;next=0;render();doc.getElementById('inspect-'+kind)?.focus({preventScroll:true})})
        b.dataset.filter=kind;b.setAttribute('aria-pressed',String(filter===kind))
      }
    }else{
      const {stage,target}=active
      const info=doc.createElement('output')
      const detail=stage==='preview'?meters.toLocaleString('ru-RU',{maximumFractionDigits:1})+' м':
        stage==='walking'?'Идём':stage==='entering'?'Входим':stage==='ready'?'Рядом':'Нет прохода'
      info.textContent=note??target.name+' · '+detail
      bar.append(info)
      if(stage==='preview')button('Подойти','approach-start',start)
      if(stage==='ready')button(target.kind==='npc'?'Говорить':'Войти','approach-action',confirm)
    }
    button(active?'Отменить':'Закрыть','approach-cancel',()=>{api.stop();field.focus()})
  }
  function cancel(){
    retry=undefined
    if(!open)return
    open=false;filter='all';route=[];state.cancel();trail.visible=false;next=0;render()
  }
  function refuse(text:string){
    api.stop()
    api.notify(text)
  }
  function choose(point:HighlightPoint,walk=false){
    const frame=api.context()
    if(!canInspect(frame))return false
    const target=find(point)
    if(!target){refuse('Цель больше не видна');return false}
    api.stop();open=true
    const from=api.position()
    const plan=planApproach(from,target,{delta:worldDelta,offset:worldOffset,route:api.route,
      available:p=>available(target,p)})
    state.choose(target,frame.floor,!plan?'blocked':plan.path.length?'preview':'ready')
    if(!plan){render('Нет прохода · '+target.name);return false}
    route=plan.path;meters=plan.meters
    if(route.length)preview(from,route)
    next=0
    render()
    if(walk&&route.length){
      state.choose(target,frame.floor,'walking')
      api.walk(route.slice())
      render()
    }
    return true
  }
  function start(){
    const a=state.selection()
    if(a?.stage!=='preview')return
    const visible=find(a.target)
    if(!visible||!sameVisibleTarget(a.target,a.floor,api.context(),visible)){
      refuse('Цель ушла из виду');return
    }
    // Между подсветкой и нажатием человек мог пройти несколько метров.
    // Перестраиваем путь до него, сохраняя выбор и отдельную команду разговора.
    choose(visible,true)
  }
  function confirm(){
    const a=state.selection()
    if(!a||a.stage!=='ready')return
    const t=a.target,from=api.position()
    const visible=find(t)
    if(t.kind==='npc'&&visible&&sameVisibleTarget(t,a.floor,api.context(),visible)){
      if(!available(visible,from)){choose(visible);return}
      state.choose(visible,a.floor,'ready')
    }
    const action=state.confirm(api.context(),visible,available(t,from))
    if(action==='talk'){
      api.stop();api.talk(t.id);return
    }
    if(action!=='enter'||!t.interior){refuse('Цель уже не рядом');return}
    if(t.id===citadelRoom.id&&!api.admitted()){
      render('Нужно разрешение Берна или Инги');return
    }
    if(!api.through(from,t.interior)){render('Проход занят. Попробуйте ещё раз.');return}
    state.choose(t,a.floor,'entering')
    api.walk([t.interior]);render()
  }
  function arrive(){
    const a=state.selection()
    if(!a)return
    trail.visible=false
    const entered=a.stage==='entering'
    const visible=entered?undefined:find(a.target)
    if(a.target.kind==='npc'){
      if(!visible||!sameVisibleTarget(a.target,a.floor,api.context(),visible)){refuse('Житель ушёл из виду');return}
      if(!available(visible,api.position())){choose(visible);return}
      state.choose(visible,a.floor,'walking')
    }
    const ok=entered?api.inside(...api.position())?.id===a.target.id:
      sameVisibleTarget(a.target,a.floor,api.context(),visible)&&available(a.target,api.position())
    state.arrive(ok)
    if(entered){cancel();if(!ok)api.notify('Вход перекрыт');return}
    if(ok)api.face(visible??a.target)
    render(ok?undefined:'Цель уже не рядом')
  }
  toggle.onclick=()=>{
    if(!canInspect(api.context()))return
    const on=!open
    api.stop();open=on;render();field.focus()
  }
  return {
    cancel,arrive,confirm,
    retryTalk(id:string){retry={id,floor:api.context().floor}},
    open:()=>open,
    selected:state.selection,
    moving:state.moving,
    meet(id:string,walk:boolean){
      const p=doors().find(t=>t.id===id)
      return p?choose(p,walk):undefined
    },
    update(camera:Camera,alt:boolean,now:number) {
      const frame=api.context(),enabled=canInspect(frame)
      toggle.hidden=!enabled
      if(retry){
        const previous=retry
        retry=undefined
        // После закрытия крупного плана модель вернулась в слой видимых целей.
        const p=enabled&&frame.floor===previous.floor&&find({id:previous.id,kind:'npc'})
        if(p)choose(p)
      }
      if(open&&!enabled)api.stop()
      const show=enabled&&(alt||open)
      if(!show){if(painted){draw(camera,null);painted=false;next=0}return false}
      painted=true
      if(now<next)return true
      next=now+70
      const a=state.selection()
      if(a){
        const t=a.target
        if(a.stage==='entering'){
          if(frame.floor!==a.floor||t.id===citadelRoom.id&&!api.admitted())api.stop()
          draw(camera,null)
        }else if(a.stage!=='blocked'){
          const visible=find(t)
          if(!visible||!sameVisibleTarget(t,a.floor,frame,visible)){
            refuse(t.kind==='npc'?'Житель ушёл из виду':'Вход больше не виден')
          }else if(t.kind==='npc'){
            const near=available(visible,api.position())
            if(a.stage==='ready'&&!near||a.stage==='preview'&&(near||!stillHere(t,a.floor,frame,visible)))choose(visible)
          }else if(a.stage==='ready'&&!available(t,api.position()))refuse('Цель уже не рядом')
          draw(camera,visible&&open?[visible]:null)
        }else draw(camera,null)
      }else{
        const list=filter==='door'?[]:api.highlights().filter(p=>filter==='all'||p.kind==='npc')
        if(filter!=='npc')list.push(...doors())
        draw(camera,list)
      }
      return true
    }
  }
}
