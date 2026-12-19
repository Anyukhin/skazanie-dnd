import { Box3, Group, Mesh, Vector3, type Scene } from 'three'
import { worldLoader } from './world-loader'
import { applySurface } from './prop-surface'
import { createActorModel, type ActorModel } from '../../src/actor-models'
import type { RoadEvent } from '../../src/types'
import type { partyLink } from './party-link'
import type { Interaction } from './interiors-layout'
import type { Place } from './world'
import { heightAt } from './terrain'
import { lineClear, worldDelta, worldOffset } from './navigation'
import { roadDistanceTo, roadInReach, roadTarget } from './road-path'
import { toAtlas, toWorld } from './world-space'
import { createCaravanScene } from './caravan-scene'

type Link=ReturnType<typeof partyLink>
const el=(id:string)=>document.getElementById(id)!

// Не запоминаем варианты ответов между проекциями. Второй участник может
// завершить сцену, пока у первого открыто окно разговора.
function roadDialog(link:Link,id:string,close:()=>void,route?:(place:Place)=>void){
  const stock=link.stock
  let pending=false,error='',closed=false,previous=''
  function render(){
    if(closed)return
    const event=link.roads().find(e=>e.id===id)
    if(!event){close();return}
    const ready=link.ready()
    const signature=JSON.stringify([event,ready,pending,error])
    if(previous===signature)return
    previous=signature
    const done=event.stage==='done'
    el('read').hidden=false
    el('who').textContent=event.title
    el('role').textContent=done?'Дорожный журнал · Завершено':event.kind==='caravan'?'Караван · Стоянка':'Дикий лес · Засада'
    el('words').textContent=event.text||'Подойдите к месту встречи.'
    stock.replaceChildren()
    function button(label:string,action:()=>void,disabled=false){
      const node=document.createElement('button')
      node.type='button'
      node.textContent=label
      node.disabled=disabled
      node.onclick=action
      stock.append(node)
      return node
    }
    if(route&&!done)button('Отметить путь · F',()=>route(roadTarget(event)))
    else if(!done)for(const choice of event.choices){
      const node=button(choice.label,async()=>{
        if(pending||closed||!link.ready())return
        error='';pending=true;render()
        try{await link.advanceRoad(id,choice.id)}
        catch(e){error=e instanceof Error?e.message:'Действие не подтверждено.'}
        finally{pending=false;render()}
      },pending||!ready)
      node.dataset.roadAction=choice.id
    }
    const note=error||(pending?'Ждём ответа…':!ready?'Подтверждаем подход…':'')
    if(note){
      const status=document.createElement('p')
      status.setAttribute('role','status')
      status.textContent=note
      stock.append(status)
    }
    button(route?'Закрыть журнал':done?'Вернуться на дорогу':'Отойти',close)
  }
  const unsubscribe=link.subscribe(render)
  render()
  return ()=>{closed=true;unsubscribe();stock.replaceChildren()}
}

export function createRoadEncounters(scene:Scene,link:Link,openJournal:(id:string)=>void,
  blocked:(x:number,z:number)=>boolean){
  const caravans=createCaravanScene(scene,heightAt)
  const pins=new Map<string,HTMLButtonElement>()
  const props=new Map<string,Promise<Group>>()
  const kit=worldLoader()
  let evidence:Group|undefined
  // Реквизит остаётся у обочины на время боя. Он не меняет проходимость.
  function clues(event:RoadEvent){
    const group=new Group()
    const {x,z}=event.site
    scene.add(group)
    function add(url:URL,dx:number,dz:number,size:number,yaw:number){
      let source=props.get(url.href)
      if(!source){
        source=kit.loadAsync(url.href).then(({scene})=>{
          scene.traverse(node=>{
            if(!(node instanceof Mesh))return
            node.castShadow=node.receiveShadow=true
            for(const material of Array.isArray(node.material)?node.material:[node.material])applySurface(material)
          })
          return scene
        })
        props.set(url.href,source)
        source.catch(()=>props.delete(url.href))
      }
      void source.then(original=>{
        if(!group.parent)return
        const part=original.clone()
        const bounds=new Box3().setFromObject(part)
        const extent=bounds.getSize(new Vector3())
        const center=bounds.getCenter(new Vector3()).setY(bounds.min.y)
        const base=new Group()
        part.position.sub(center)
        base.add(part)
        base.scale.setScalar(size/Math.max(extent.x,extent.y,extent.z))
        const [u,v]=worldOffset(x,z,dx,dz)
        const [a,b]=toWorld(u,v)
        base.position.set(a,heightAt(u,v),b)
        base.rotation.y=yaw
        group.add(base)
      }).catch(e=>console.warn('Не загрузилась деталь засады',e))
    }
    if(event.id==='snare'){
      add(new URL('./harbor-props/coil.glb',import.meta.url),-.52,2.85,.76,.35)
      add(new URL('./northern-meadow/fern.glb',import.meta.url),-.92,3.34,.94,1.5)
      add(new URL('./northern-meadow/fern.glb',import.meta.url),-.27,3.62,.75,-.42)
    }else if(event.id==='ford'){
      const bag=new URL('../../public/assets/models/environment/quaternius/bag.glb',import.meta.url)
      add(bag,1.35,2.9,.87,.7)
      add(bag,1.95,2.65,.78,1.8)
      add(bag,1.91,3.19,.68,-.22)
    }
    group.name=event.id
    return group
  }
  let scout:{id:string,request:AbortController,x:number,z:number,actor?:ActorModel,
    home:[number,number],patrol:[number,number],walking:boolean}|undefined
  let near:Interaction|undefined,nearId:string|undefined
  let passed:string|undefined
  function sync(){
    const events=link.roads()
    caravans.setCamps(events.filter(e=>e.kind==='caravan'&&e.stage!=='done'))
    for(const [id,pin] of pins)if(!events.some(e=>e.id===id)){
      pin.remove()
      pins.delete(id)
    }
    for(const event of events){
      let pin=pins.get(event.id)
      if(!pin){
        pin=document.createElement('button')
        pin.type='button'
        pin.className='pin'
        pin.dataset.road=event.id
        const id=event.id
        pin.onclick=()=>openJournal(id)
        el('markers').append(pin)
        pins.set(id,pin)
      }
      pin.textContent=event.title+(event.stage==='done'?' · Завершено':'')
      pin.title='Дорожный журнал · '+event.title
    }
  }
  link.subscribe(sync)

  // До боя виден один дозорный. Состав и позиции отряда в бою
  // берутся только из видимой части боевой проекции.
  function watch(event:RoadEvent){
    const {x,z}=event.site
    const [u,v]=[[-4.572,3.048],[4.572,-3.048],[1.65,-.65],[-1.65,.65]]
      .map(([dx,dz])=>worldOffset(x,z,dx,dz)).find(p=>!blocked(...p))??[x,z]
    const request=new AbortController()
    const patrol=[[-1.85,.58],[1.85,-.58],[0,-1.7]].map(([dx,dz])=>worldOffset(u,v,dx,dz))
      .find(end=>lineClear([u,v],end,blocked))
    scout={id:event.id,request,x:u,z:v,home:toWorld(u,v),patrol:patrol?toWorld(...patrol):toWorld(u,v),walking:false}
    void createActorModel({id:'sentry-'+event.id,kind:'enemy',label:'Дозорный',modelKey:'ranger-male'},
      {height:1.75,signal:request.signal}).then(actor=>{
        if(!scout||request.signal.aborted){actor.dispose();return}
        const [wx,wz]=toWorld(u,v)
        actor.position.set(wx,heightAt(u,v),wz)
        actor.setPose('idle')
        scene.add(actor)
        scout.actor=actor
      }).catch(e=>{if(!request.signal.aborted)console.warn('Не загрузился дозорный',e)})
  }
  function focus(event:RoadEvent){
    return (event.kind==='caravan'?caravans.merchant(event.id):scout)??event.site
  }
  return {
    update(x:number,z:number,dt:number,seconds:number){
      const moving=caravans.update(seconds,x,z)
      const forest=link.roads().find(e=>e.kind==='forest'&&e.stage!=='done'&&roadDistanceTo(e,x,z)<=32)
      if(evidence&&forest?.id!==evidence.name){evidence.removeFromParent();evidence=undefined}
      if(forest&&!evidence)evidence=clues(forest)
      const event=!link.locked()&&forest
      if(scout&&(!event||event.id!==scout.id)){
        scout.request.abort()
        scout.actor?.removeFromParent()
        scout.actor?.dispose()
        scout=undefined
      }
      if(event&&!scout)watch(event)
      if(event&&scout?.actor){
        // На подходе дозорный возвращается с обхода на своё место у тропы.
        const {actor,home,patrol}=scout
        const destination=roadDistanceTo(event,x,z)>16&&seconds%9<4.5?patrol:home
        const dx=destination[0]-actor.position.x,dz=destination[1]-actor.position.z
        const length=Math.hypot(dx,dz),walking=length>.005
        if(walking){
          const step=Math.min(1,dt*1.48/length)
          actor.position.x+=dx*step;actor.position.z+=dz*step
          ;[scout.x,scout.z]=toAtlas(actor.position.x,actor.position.z)
          actor.position.y=heightAt(scout.x,scout.z)
        }
        const [vx,vz]=walking?[dx,dz]:worldDelta(scout.x,scout.z,x,z)
        const angle=Math.atan2(vx,vz)-actor.rotation.y
        actor.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-10*dt))
        if(scout.walking!==walking)actor.setPose(walking?'walk':'idle')
        scout.walking=walking
        actor.update(dt)
      }
      return moving
    },
    mark(mark:(node:HTMLElement,u:number,v:number)=>void,selected:Place){
      for(const event of link.roads()){
        const pin=pins.get(event.id)!
        mark(pin,event.site.x,event.site.z)
        pin.classList.toggle('chosen',selected.id==='road-'+event.id)
      }
    },
    highlights(x:number,z:number){
      return link.roads().filter(event=>event.stage!=='done'&&roadDistanceTo(event,x,z)<=13).map(event=>{
        const {x,z}=focus(event)
        return {id:'road-'+event.id,name:event.title,kind:'npc' as const,x,z,y:heightAt(x,z)+2.05}
      })
    },
    nearby(x:number,z:number,stop?:(event:RoadEvent,yaw:number)=>void){
      const event=roadInReach(link.roads(),x,z)
      if(!event){
        if(!link.roads().some(e=>e.id===passed&&roadDistanceTo(e,x,z)<8))passed=undefined
        near=nearId=undefined
        return
      }
      if(passed!==event.id){
        passed=event.id
        const target=focus(event)
        const [dx,dz]=worldDelta(x,z,target.x,target.z)
        stop?.(event,Math.atan2(dx,-dz))
      }
      if(nearId!==event.id||!near||near.text!==event.text){
        nearId=event.id
        near={name:event.title,text:event.text,action:event.kind==='caravan'?'Заговорить':'Осмотреться'}
      }
      return near
    },
    open(thing:Interaction,close:()=>void){
      if(thing===near&&nearId)return roadDialog(link,nearId,close)
    },
    journal:(id:string,close:()=>void,select:(target:Place)=>void)=>roadDialog(link,id,close,select)
  }
}
