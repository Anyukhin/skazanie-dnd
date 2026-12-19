import {AnimationMixer,Group,Mesh,type Object3D,type Scene} from 'three'
import {createActorModel,type ActorModel} from '../../src/actor-models'
import {caravanRoutes,sampleCaravan} from './caravan-routes'
import {caravanMotion,caravanPace,carriagePlane,yieldToWalker} from './caravan-motion'
import {toAtlas,toWorld} from './world-space'
import {worldLoader} from './world-loader'

type Site={id:string,site:{x:number,z:number}}
type Human={actor?:ActorModel,request?:AbortController}
type Stop={x:number,z:number,wx:number,wz:number,yaw:number,goods?:Object3D,merchant:Human}
const source=new URL('./caravan.glb',import.meta.url)
const {sin,cos,hypot}=Math

function release(h:Human){
  h.request?.abort()
  h.request=undefined
  h.actor?.removeFromParent()
  h.actor?.dispose()
  h.actor=undefined
}

// Декоративное движение не входит в навигационную сетку. Прилавок и купец
// видны исключительно по опубликованным сервером незавершённым встречам.
export function createCaravanScene(scene:Scene,ground:(x:number,z:number)=>number){
  const root=new Group()
  root.name='RoadCaravans'
  scene.add(root)
  const loader=worldLoader()
  const stops=new Map<string,Stop>()
  const trains=caravanRoutes.map((route,i)=>({
    route,delay:0,rate:1,offset:route.stops[1].meters/caravanPace-10-i*3,
    rig:undefined as ReturnType<typeof makeRig>|undefined,guide:{} as Human,porter:{} as Human
  }))
  let asset:Awaited<ReturnType<typeof loader.loadAsync>>|undefined
  let loading=false,disposed=false,last=0,retry=0
  function load(now:number){
    if(asset||loading||disposed||now<retry)return
    loading=true
    void loader.loadAsync(source.href).then(gltf=>{
      asset=gltf
      if(disposed)freeAsset()
    }).catch(()=>{retry=now+20}).finally(()=>{loading=false})
  }
  function freeAsset(){
    asset?.scene.traverse(o=>{
      if(o instanceof Mesh){
        o.geometry.dispose()
        for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose()
      }
    })
    asset=undefined
  }
  function prop(name:string){
    const object=asset!.scene.getObjectByName(name)!.clone()
    object.traverse(o=>{if(o instanceof Mesh)o.castShadow=o.receiveShadow=true})
    root.add(object)
    return object
  }
  function makeRig(){
    const cart=prop('Wain'),horse=prop('Gelding')
    const mixer=new AnimationMixer(horse)
    // Смешивание походки с нейтральной стойкой на привале.
    horse.traverse(o=>{
      if(o!==horse)o.quaternion.identity()
      if(/^(Fore|Hind)[LR]$/.test(o.name))o.position.y=1.17
    })
    const action=mixer.clipAction(asset!.animations[0]).play()
    const wheels=cart.children.filter(o=>o.name.startsWith('Wheel'))
    return {cart,horse,mixer,wheels,action}
  }
  function figure(h:Human,id:string,archetype:string,d:number){
    if(d>105){release(h);return}
    if(!h.request&&d<84){
      const request=h.request=new AbortController()
      void createActorModel({id,kind:'neutral',label:archetype,archetype},
        {height:1.72,signal:request.signal,loader}).then(actor=>{
          if(request.signal.aborted){actor.dispose();return}
          h.actor=actor
          actor.visible=false
          root.add(actor)
        }).catch(()=>{if(h.request===request)h.request=undefined})
    }
    return h.actor
  }
  function y(x:number,z:number){return ground(...toAtlas(x,z))}
  function place(o:Object3D,x:number,z:number,yaw:number,span=0,track=0){
    o.visible=true
    if(!span){
      o.position.set(x,y(x,z),z)
      o.rotation.y=yaw
      return
    }
    const plane=carriagePlane(y,x,z,yaw,span,track)
    o.position.set(x,plane.height,z)
    o.rotation.set(plane.pitch,yaw,plane.roll,'YXZ')
  }
  function setCamps(events:Site[]){
    for(const [id,s] of stops){
      if(events.some(event=>event.id===id))continue
      s.goods?.removeFromParent()
      release(s.merchant)
      stops.delete(id)
    }
    for(const {id,site} of events){
      if(stops.has(id))continue
      const route=caravanRoutes.find(r=>hypot(r.stops[1].x-site.x,r.stops[1].z-site.z)<1)
      if(!route)continue
      const {worldX,worldZ,yaw}=sampleCaravan(route,route.stops[1].meters)
      const wx=worldX+3*cos(yaw),wz=worldZ-3*sin(yaw)
      const [x,z]=toAtlas(wx-cos(yaw),wz+sin(yaw))
      stops.set(id,{x,z,wx,wz,yaw,merchant:{}})
    }
  }
  function update(seconds:number,x:number,z:number){
    if(disposed)return
    const [u,v]=toWorld(x,z)
    const delta=last?Math.max(0,seconds-last):0
    const dt=Math.min(.1,delta)
    last=seconds
    for(const [id,s] of stops){
      const d=hypot(u-s.wx,v-s.wz)
      if(d<155){
        load(seconds)
        if(asset&&!s.goods){
          s.goods=prop('TradingPost')
          place(s.goods,s.wx,s.wz,s.yaw,.54,.42)
        }
      }
      if(s.goods)s.goods.visible=d<155
      const merchant=figure(s.merchant,id,'городской купец',d)
      if(merchant){
        const [a,b]=toWorld(s.x,s.z)
        place(merchant,a,b,s.yaw-Math.PI/2)
        merchant.update(dt)
      }
    }
    let closest=50, moving: {cart:Object3D['position'],horse:Object3D['position']}|undefined
    for(const train of trains){
      const {route,offset}=train
      const clock=seconds+offset-train.delay
      const previous=caravanMotion(route,clock-delta)
      const nose=sampleCaravan(route,previous.meters+3*cos(previous.heading))
      const dx=u-nose.worldX,dz=v-nose.worldZ,dir=nose.yaw+previous.heading
      train.rate=previous.turn>0&&previous.turn<1?1:
        yieldToWalker(dx*sin(dir)+dz*cos(dir),dx*cos(dir)-dz*sin(dir),train.rate,delta)
      const held=delta*(1-train.rate)
      train.delay+=held
      const p=caravanMotion(route,clock-held)
      p.speed*=train.rate
      const {worldX:a,worldZ:b,yaw}=sampleCaravan(route,p.meters)
      const d=hypot(a-u,b-v)
      if(d>155){
        if(train.rig)train.rig.cart.visible=train.rig.horse.visible=false
        release(train.guide);release(train.porter)
        continue
      }
      load(seconds)
      if(!asset)continue
      const {cart,horse,wheels,mixer,action}=train.rig??=makeRig()
      const turning=p.turn>0&&p.turn<1
      // На развороте дышло описывает полукруг. В начале и конце дуги
      // положение совпадает с выборкой по дороге без скачка на кривой.
      function point(along:number){
        const q=sampleCaravan(route,p.meters+along*cos(p.heading))
        const side=along*sin(p.heading)
        return {x:q.worldX+side*cos(yaw),z:q.worldZ-side*sin(yaw),yaw:q.yaw+p.heading}
      }
      const ahead=point(3)
      const angle=Math.atan2(ahead.x-a,ahead.z-b)
      place(cart,a,b,angle,.88,.712)
      place(horse,a+3*sin(angle),b+3*cos(angle),ahead.yaw,.55,.214)
      for(const wheel of wheels)wheel.rotation.x=(p.travelled-wheel.position.x*p.heading)/.44
      const walk=p.speed>.01||turning
      if(walk && d<closest){
        closest=d
        moving={cart:cart.position,horse:horse.position}
      }
      action.setEffectiveWeight(turning?Math.min(1,Math.sqrt(Math.min(p.turn,1-p.turn)*24)):Math.min(1,p.speed/.8))
      mixer.setTime((p.travelled+3*p.heading)/1.52)
      function escort(h:Human,role:string,along:number,side:number){
        const actor=figure(h,route.id+role,role,d)
        if(!actor)return
        const pos=point(along),heading=pos.yaw
        place(actor,pos.x+side*cos(heading),pos.z-side*sin(heading),heading+(turning?Math.PI/2*Math.sign(along):0))
        actor.setPose(walk?'walk':'idle',walk?((p.travelled+Math.abs(along)*p.heading)/1.48+Math.abs(side))%1:undefined)
        actor.update(dt)
      }
      escort(train.guide,'возчик обоза',3.65,-.88)
      escort(train.porter,'портовая работница',-2.44,.45)
    }
    return moving
  }
  function dispose(){
    disposed=true
    setCamps([])
    for(const train of trains){release(train.guide);release(train.porter)}
    root.removeFromParent()
    freeAsset()
  }
  return {update,setCamps,dispose,merchant(id:string){
    const s=stops.get(id)
    return s?{x:s.x,z:s.z}:undefined
  }}
}
