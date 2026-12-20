import { toAtlas, toWorld } from './world-space'
import { Box3, Group, Mesh, PointLight, Vector3, type Object3D } from 'three'
import { createActorModel, type ActorModel } from '../../src/actor-models'
import type { CityJob } from '../../src/types'
import type { WorldCombat } from '../../src/open-world-combat'
import { campPosition } from './camp-battle'
import { blocked, inside } from './buildings'
import { jobProps } from './job-collision'
import { applySurface } from './prop-surface'
import { heightAt } from './terrain'
import { worldLoader } from './world-loader'

const props = {
  tent:new URL('../../public/assets/styles/stylized/props/extra_scout_tent.glb',import.meta.url),
  stones:new URL('../../public/assets/styles/stylized/props/kenney_campfire_stones.glb',import.meta.url),
  fire:new URL('./city-props/sk_hearth_fire.glb',import.meta.url),
  bedroll:new URL('../../public/assets/styles/stylized/props/detail_bedroll_cluster.glb',import.meta.url),
  log:new URL('../../public/assets/styles/stylized/props/detail_rotten_log.glb',import.meta.url),
  stump:new URL('../../public/assets/styles/stylized/props/kenney_stump_old.glb',import.meta.url),
  logs:new URL('../../public/assets/styles/stylized/props/kenney_log_stack.glb',import.meta.url),
  rocks:new URL('../../public/assets/styles/stylized/props/rock_cluster.glb',import.meta.url),
  wheel:new URL('../../public/assets/styles/stylized/props/sk_wagon_wheel.glb',import.meta.url),
  boards:new URL('../../public/assets/styles/stylized/props/kaykit_resource_wood_planks_stack_medium.glb',import.meta.url),
  crate:new URL('../../public/assets/models/environment/quaternius/crate_metal.glb',import.meta.url),
  rope:new URL('./harbor-props/coil.glb',import.meta.url),
  bag:new URL('../../public/assets/models/environment/quaternius/bag.glb',import.meta.url),
  book:new URL('./city-props/book_5.glb',import.meta.url),
  fern:new URL('./northern-meadow/fern.glb',import.meta.url),
  flower:new URL('./northern-meadow/flower.glb',import.meta.url),
  blossom:new URL('./northern-meadow/blossom.glb',import.meta.url),
}

type Site = {
  root:Group
  actors:ActorModel[]
  abort:AbortController
  npc:boolean
  flame?:Group
}

// Координаты и стадия приходят только с сервера. Смена точки расследования
// отменяет загрузку прежней сцены, даже если идентификатор заказа сохранился.
export async function createJobSites(scene:Object3D) {
  const loader=worldLoader()
  const cache=new Map<keyof typeof props,Promise<Group>>()
  const present=new Map<string,Site>()
  const glow=new PointLight(0xff9a43,0,5)
  let time=0

  function template(key:keyof typeof props) {
    let source=cache.get(key)
    if(!source){
      source=loader.loadAsync(props[key].href).then(({scene:group})=>{
        group.traverse(part=>{
          if(!(part instanceof Mesh))return
          part.castShadow=key!=='fire'
          part.receiveShadow=true
          for(const material of Array.isArray(part.material)?part.material:[part.material])applySurface(material)
        })
        return group
      })
      cache.set(key,source)
      source.catch(()=>cache.delete(key))
    }
    return source
  }

  function build(job:CityJob, point:NonNullable<CityJob['site']>,battle?:WorldCombat) {
    const {x,z,name}=point
    const root=new Group()
    root.name=name
    const [wx,wz]=toWorld(x,z)
    root.position.set(wx,heightAt(x,z),wz)
    scene.add(root)
    const second=job.stage==='investigating'
    const site:Site={root,actors:[],abort:new AbortController(),npc:job.kind==='rescue' && second}
    const {signal}=site.abort
    function place(obj:Object3D,u:number,v:number,yaw:number) {
      obj.position.set(u,heightAt(...toAtlas(wx+u,wz+v))-root.position.y,v)
      obj.rotation.y=yaw
      root.add(obj)
    }
    function item(key:keyof typeof props,u:number,v:number,size:number,yaw=0,tilt=0) {
      void template(key).then(source=>{
        if(signal.aborted)return
        const base=new Group(), model=source.clone()
        base.add(model)
        model.rotation.x=tilt
        const bounds=new Box3().setFromObject(model)
        const extent=bounds.getSize(new Vector3())
        model.position.sub(bounds.getCenter(new Vector3()).setY(bounds.min.y))
        base.scale.setScalar(size/Math.max(extent.x,extent.y,extent.z))
        place(base,u,v,yaw)
        if(key==='fire')site.flame=base
      }).catch(error=>{if(!signal.aborted)console.warn('Не загрузилась деталь заказа',key,error)})
    }
    function person(modelKey:string,label:string,u:number,v:number,yaw:number) {
      const kind=site.npc?'neutral':'enemy'
      void createActorModel({id:job.id+'-'+modelKey,kind,label,modelKey},{height:1.74,signal,loader})
        .then(actor=>{
          if(signal.aborted){actor.dispose();return}
          actor.setPose('idle')
          actor.update(Math.abs(u))
          place(actor,u,v,yaw)
          site.actors.push(actor)
        }).catch(error=>{if(!signal.aborted)console.warn('Не загрузился участник заказа',label,error)})
    }
    // Оставляем свободными точку назначения и подходы с четырёх сторон.
    const {tent,stones,crate}=jobProps
    switch(job.kind) {
      case 'bandits':
        // После начала боя сервер определяет положение укрытий и состав банды.
        if(battle){
          for(const prop of battle.props){
            const p=campPosition(battle,prop),u=p.x-wx,v=p.z-wz,yaw=-prop.rotation*Math.PI/180
            switch(prop.kind){
              case 'scout_tent':item('tent',u,v,2.7,yaw);break
              case 'campfire':
                item('stones',u,v,stones.size,yaw)
                item('fire',u,v,.84,.42)
                break
              case 'bedroll_cluster':item('bedroll',u,v,1.58,yaw);break
              case 'fallen_log':item('log',u,v,2.1,yaw);break
              case 'tree_stump':item('stump',u,v,.83,yaw);break
              case 'woodpile':case 'firewood_stack':item('logs',u,v,1.34,yaw);break
              case 'mossy_rock':case 'rock_large':case 'rock_small':item('rocks',u,v,1.26,yaw);break
              case 'crate':item('crate',u,v,.95,yaw);break
              case 'sack':item('bag',u,v,.56,yaw);break
            }
          }
          break
        }
        item('tent',tent.x,tent.z,tent.size,Math.PI/4)
        item('stones',stones.x,stones.z,stones.size)
        item('fire',stones.x,stones.z,.84,.42)
        item('bag',1.79,-.79,.48,.76)
        person('ranger-male','Дозорный',-1.37,1.13,1.47)
        person('hero-male','Разбойник',1.2,-1.4,-.1)
        break
      case 'cargo':
        if(second){
          item('crate',crate.x,crate.z,crate.size,.19)
          item('rope',1.01,-.81,.69,.8)
        }else{
          item('wheel',-.98,-.98,1.02,.42,-Math.PI/2)
          item('boards',1.18,-1.18,1.03,-.8)
          item('rope',-.86,.83,.67)
        }
        break
      case 'rescue':
        if(second)person('traveler',name,-.93,-.93,.77)
        else{
          item('bag',-.99,-.99,.89,-.53)
          item('book',.73,-.76,.43,.75)
        }
        break
      case 'samples':
        item('fern',-1.13,-1.08,1.22,1.2)
        for(let i=0;i<4;i++)item(second?'blossom':'flower',1.14+.32*Math.cos(i*1.6),-1.11+.32*Math.sin(i*1.6),.83+i*.1,i*2.7)
        break
    }
    return site
  }

  return {
    update(jobs:readonly CityJob[],x:number,z:number,dt:number,combat?:WorldCombat|null) {
      time+=dt
      const keep=new Set<string>()
      let nearest=36, light:Group|undefined
      for(const job of jobs){
        const {site}=job
        if(!site || (job.stage!=='active' && job.stage!=='investigating'))continue
        const distance=Math.hypot(site.x-x,site.z-z)
        const battle=job.kind==='bandits'&&combat?.center.x===site.x&&combat.center.z===site.z?combat:undefined
        const key=[job.id,job.stage,site.x,site.z,battle?.locationId,battle?.props.length].join('/')
        let current=present.get(key)
        if(!current){
          if(distance>135)continue
          current=build(job,site,battle)
          present.set(key,current)
        }
        keep.add(key)
        current.root.visible=distance<120
        if(distance>48)continue
        for(const actor of current.actors)actor.update(dt)
        if(current.flame && distance<nearest){
          nearest=distance
          light=current.flame
        }
      }
      if(light){
        if(glow.parent!==light)light.add(glow)
        glow.position.y=.69
        glow.intensity=3.8+.41*Math.sin(time*8)+.22*Math.sin(time*17)
      }else glow.removeFromParent()
      for(const [key,current] of present)if(!keep.has(key)){
        current.abort.abort()
        current.root.removeFromParent()
        for(const actor of current.actors)actor.dispose()
        present.delete(key)
      }
      if(light?.parent)return {x:light.parent.position.x+light.position.x,z:light.parent.position.z+light.position.z}
    },
    highlights(x:number,z:number){
      const points:{id:string,name:string,x:number,y:number,z:number,kind:'npc'|'prop'}[]=[]
      if(inside(x,z))return points
      for(const [id,{root,npc}] of present){
        const p=root.position
        const [ax,az]=toAtlas(p.x,p.z)
        const dx=ax-x,dz=az-z,d=Math.hypot(dx,dz)
        if(d>13)continue
        let hidden=false
        for(let s=.12;s<d;s+=.12)if(blocked(x+dx*s/d,z+dz*s/d,0)){hidden=true;break}
        if(!hidden)points.push({id,name:root.name,x:ax,y:p.y+(npc?2.05:1.32),z:az,kind:npc?'npc':'prop'})
      }
      return points
    },
  }
}
