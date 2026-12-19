import * as T from 'three'
import { createStreetSight } from './street-sight'
import './style.css'
import {breadOrder,stoneAction,useMill} from './mittlayd-mill'
import {docks,haulDocks,haulBankAt,haulDestination,type HaulBank} from './ferry-trip'
import {openHaulMenu,stationAt,stationId,landing,footGoal,sailLabel} from './haul-menu'
import {placeMittlaydFields} from './mittlayd-fields'
import {placeMittlaydRiver} from './mittlayd-river'
import {createRoadEncounters} from './road-encounters'
import {roadPath,roadInReach} from './road-path'
import {createGroundItems} from '../../src/ground-item-visuals'
import {createScoutVisuals} from '../../src/scout-visuals'
import {createCampBattle} from './camp-battle'
import {battleDistance,battleEyeHeight,streetCamera} from './street-camera'
import {turnControls} from './turn-controls'
import {cityJobPanel} from './city-jobs'
import {createJobSites} from './job-sites'
import {jobBlocked} from './job-collision'
import {createInnFloor,floorAt,floorHeight,isStair,cameraBlocked,innRoom} from './inn-floor'
import {kitchenDoors,partitionAt} from './inn-doors'
import {createWeather} from './weather'
import {createMotes} from './motes'
import {airColor,airStart,airEnd,atmosphere,hazeRange,sunVector,positionSun} from './atmosphere'
import {restPose} from './rest-pose'
import {nearestSeat} from './city-interactions'
import {shopOpen} from './resident-schedule'
import {nightLight,amberLight,lightingClock} from './daylight'
import {createTorches} from './city-torches'
import {worldInspection} from './world-inspection'
import {beginStreetTalk,StreetTalkError} from './street-talk-session'
import {meetingDoor} from './inspection-doors'
import {warmCity} from './warm-city'
import {readGraphics,observeGraphics,drawRange} from '../../src/world-graphics'
import {createOcclusion} from './ambient-occlusion'
import {cityPath,quarter,portGoal,citadelGoal,upperWard,haulGoal} from './city-guide'
import {createSigns} from './signs'
import {createChatter} from './chatter'
import {harborAt} from './harbor'
import {createPartyActors} from './party-actors'
import {partyLink,inParty} from './party-link'
import {acceptsFieldKey, combatKey, fieldSection} from '../../src/world-shortcuts'
import {createGroupFollow,followMessages,type FollowReason} from './group-follow'
import {createRadar} from './radar'
import {createAtlasIndex} from './atlas-index'
import {createFieldCasting} from './field-casting'
import type {FieldAim} from '../../src/field-casting'
import {PARTY_PING_TTL_MS} from '../../src/party-ping'
import './radar.css'
import {places, type Place} from './world'
import {createBuildings, buildings} from './buildings'
import {createInteriors} from './interiors'
import {createHero} from './hero'
import {buildVegetation} from './vegetation'
import {buildTerrain,heightAt,bridgeAt,roadDistance} from './terrain'
import {detour, itinerary, traversable, lineClear, pathHeading, worldDelta, worldOffset, type P} from './navigation'
import {toAtlas,toWorld,worldDistance,worldWidth,worldDepth,worldScale} from './world-space'

declare const __STORM_COMPARE__: boolean
const el=(id:string)=>document.getElementById(id)!
const field=el('world') as HTMLCanvasElement
const guide=el('guide') as HTMLDialogElement
const label=(key:string,value:string)=>{if(el(key).textContent!==value)el(key).textContent=value}
const {sin,cos,atan2,PI,min,max,hypot}=Math
const clamp=T.MathUtils.clamp
const wrap=(angle:number)=>atan2(sin(angle),cos(angle))
let noticeEnd=0
function notify(message:string){
  el('toast').hidden=false;label('toast',message);noticeEnd=performance.now()+3200
}
function fail(error:unknown){
  console.error(error)
  el('loading').hidden=false
  label('status','Не удалось открыть мир. '+String(error))
}

async function start(){
  const clock=lightingClock(inParty,new URLSearchParams(location.search).get('time'))
  field.dataset.light=clock.mode()
  const renderer=new T.WebGLRenderer({canvas:field,antialias:true,powerPreference:'high-performance'})
  renderer.toneMapping=T.ACESFilmicToneMapping
  renderer.toneMappingExposure=1.08
  let quality=readGraphics(),rangeSettings=drawRange(quality)
  const graphics=el('graphics-dialog') as HTMLDialogElement
  renderer.shadowMap.enabled=quality.shadows!==0
  renderer.shadowMap.type=T.PCFShadowMap
  const scene=new T.Scene()
  // Корень мира неподвижен. Динамические дочерние узлы обновляют матрицы сами.
  scene.matrixAutoUpdate=false
  const camera=new T.PerspectiveCamera(54,innerWidth/innerHeight,.08,4000)
  const key=new T.DirectionalLight(0xffe2b2,2.4)
  const occlusion=createOcclusion(renderer,scene,camera,key)
  window.addEventListener('pagehide',event=>{if(!event.persisted)occlusion.dispose()})
  const fog=atmosphere()
  scene.fog=fog
  const fill=new T.HemisphereLight(0xfff5e4,0xd19b79,1.43)
  key.castShadow=!!quality.shadows;key.shadow.mapSize.setScalar(quality.shadows||1024)
  Object.assign(key.shadow.camera,{near:1,far:170,left:-35,right:35,top:35,bottom:-35})
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.bias=-.00036;key.shadow.normalBias=.035
  // Рассеянный свет неба на ближнем плане сохраняет складки одежды в контровом свете.
  const bounce=new T.PointLight(0xffefd7,0,13,2)
  scene.add(key,key.target,fill,bounce)
  const sky=new T.Mesh(new T.SphereGeometry(2900,48,20),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,uniforms:{night:nightLight,amber:amberLight,t:{value:0},wide:{value:0},mistColor:airColor,skySun:{value:sunVector}},
    vertexShader:'varying vec3 dir; void main(){dir=position;gl_Position=(projectionMatrix*modelViewMatrix*vec4(position,1.)).xyww;}',
    fragmentShader:`
    varying vec3 dir;uniform float t;uniform float wide,night,amber,cloudCover,lightning,cloudDrift;uniform vec3 mistColor,skySun;
    float hash(vec2 p){return fract(sin(dot(mod(p,256.),vec2(57.32,21.9)))*3851.17);}
    float noise(vec2 p){vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
    void main(){
      vec3 d=normalize(dir);float h=max(.001,d.y);vec2 p=d.xz/(.12+h)*2.5+vec2(t*.012,0)-vec2(.91,.42)*cloudDrift;
      float c=noise(p)*.55+noise(p*2.7)*.29+noise(p*5.2)*.13+noise(p*13.)*.05;
      float sun=clamp(dot(d,skySun),0.,1.);
      vec3 base=mix(vec3(.77,.74,.65),vec3(.069,.31,.52),smoothstep(0.,.38,h));
      base=mix(base,vec3(.036,.16,.41),smoothstep(.32,.95,h));
      float clouds=smoothstep(.48,.609,c)*smoothstep(.012,.19,h);
      float rim=clamp(.65+2.9*(c-noise(p+vec2(-.037,.14))),0.,1.);
      vec3 vapour=mix(vec3(.46,.58,.68),vec3(1.,.939,.83),rim);
      base=mix(base,vapour,clouds);
      float glare=pow(sun,27.)*.28+pow(sun,357.)*.68+1.5*smoothstep(.99944,.99957,sun);
      vec3 color=base+vec3(1.,.74,.44)*glare*(1.-clouds*.65);
      vec3 evening=mix(vec3(1.,.39,.15),vec3(.11,.076,.24),smoothstep(.0,.56,h));
      color=mix(color,evening+clouds*vec3(.39,.17,.12)+glare*vec3(.9,.53,.2),amber*.89);
      if(night>.0){
        vec2 cell=d.xz/(1.+h)*238.;
        float stars=step(.992,hash(floor(cell)))*(1.-smoothstep(.025,.25,length(fract(cell)-.5)));
        float moon=length(d-normalize(vec3(-.26,.32,-1.)));
        vec3 glow=vec3(.63,.77,1.)*(.22*exp(-moon*9.)+1.6*(1.-smoothstep(.033,.035,moon)));
        vec3 dusk=mix(vec3(.067,.098,.165),vec3(.004,.012,.055),smoothstep(0.,.45,h));
        dusk+=vec3(.038,.048,.067)*clouds+(glow+stars*.73*smoothstep(.04,.25,h))*(1.-clouds*.84);
        color=mix(color,dusk,night);
      }
      float halo=pow(sun,8.)*.24+pow(sun,85.)*.51+pow(sun,600.)*.78;
      color+=mix(vec3(1.,.86,.57),vec3(1.,.57,.18),amber)*halo*(1.-night)*(1.-.61*clouds);
      color=mix(color,mistColor*(.38+.72*c+.2*rim)+vec3(.48,.63,1.)*lightning,cloudCover);
      color=mix(mistColor,color,smoothstep(.0,.145,h));
      gl_FragColor=vec4(color,1.);
      gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(.046,.036,.03)*(.55+.5*c),wide);
      #include <colorspace_fragment>
    }`
  }))
  sky.frustumCulled=false;sky.renderOrder=999;scene.add(sky)
  const animateTerrain=buildTerrain(scene,buildings)
  label('status','Зажигаем огни в Штормберге…')
  let floor:0|1=0
  const [town,life,forest,hero,torches,innFloor,serviceDoors]=await Promise.all([
    createBuildings(scene),createInteriors(scene,renderer,()=>floor,()=>link.errands()[breadOrder],!!quality.occlusion),buildVegetation(scene,renderer),
    createHero(scene),createTorches(scene),createInnFloor(scene),kitchenDoors(scene)
  ])
  const innerWall=(u:number,v:number,r:number)=>floor?cameraBlocked(u,v,floor,r):partitionAt(u,v,r)||serviceDoors.blocksCamera(u,v,r)
  const weather=createWeather(scene,sky.material,fog,key,fill,inParty,new URLSearchParams(location.search).get('weather'))
  const [jobSites,updateMittlaydRiver,updateFields]=await Promise.all([createJobSites(scene),placeMittlaydRiver(scene),placeMittlaydFields(scene)])
  const motes=createMotes(scene)
  const signs=createSigns(scene),chatter=createChatter(),actors=createPartyActors(scene,hero.root)
  const streetSight=createStreetSight(scene)
  let speakers:ReturnType<typeof life.speakers>=[],speechTick=0
  let x=places[0].x,z=places[0].z+8,yaw=0,tilt=-.035,range=7.3,speed=0,theta=PI,elapsed=0
  el('before').hidden=typeof __STORM_COMPARE__==='undefined'||!__STORM_COMPARE__
  let high=false,lift=0,altitude=103,angle=.32,pitch=.72
  function bird(on:boolean){
    openingView?.manual()
    high=on
    held.clear()
    el('high').setAttribute('aria-pressed',String(on))
    label('high',on?'К герою':'С высоты')
  }
  el('high').onclick=()=>{if(!crossing)bird(!high)}
  let previousGoal=places[1]
  let selected=places[1],overview=false,zooming=0,sound=false
  let path:P[]=[],following=false,travelled=0,previous=performance.now(),cameraDist=range
  let nearby:ReturnType<typeof life.nearby>,reading=false,turnTo:number|undefined
  const held=new Set<string>()
  let jump:{to:P,time:number}|undefined
  function land(){jump=undefined;hero.root.rotation.x=0;field.dataset.airborne='false'}
  const atlasCenter=worldDepth/2+41*worldScale
  const walkPos=new T.Vector3(),eye=new T.Vector3(),aim=new T.Vector3(),skyEye=new T.Vector3(),skyAim=new T.Vector3()
  let scale=1,panX=0,panZ=0
  const trailMaterial=new T.LineBasicMaterial({color:0xffe6a1,transparent:true,opacity:.83,depthTest:false,depthWrite:false})
  const trail=new T.Line(new T.BufferGeometry(),trailMaterial)
  trail.renderOrder=90;trail.visible=false;scene.add(trail)
  function showTrail(){
    const route=[[x,z] as P,...routeToTarget()]
    trail.geometry.dispose()
    trail.geometry=new T.BufferGeometry().setFromPoints(route.map(([u,v])=>{
      const [wx,wz]=toWorld(u,v)
      return new T.Vector3(wx,heightAt(u,v)+1.4,wz)
    }))
  }
  // Карта из пролога не раскрывает укрытия и тайны местности.
  const known=new Set(['stormberg','ash-watch','forgotten-cliffs','mittlayd','quiet-watch-camp','redstone','lomar-tower','wild-forest'].map(id=>'astohan-'+id))
  const atlasIndex=createAtlasIndex(p=>{select(p);showTrail()},()=>mapMode(false),id=>link.openCity(id))
  const pins=places.map(p=>{
    const node=document.createElement('button')
    node.className='pin';node.textContent=p.name;node.title='Выбрать цель · '+p.name;node.hidden=!known.has(p.id)
    node.onclick=()=>{select(p);showTrail()}
    el('markers').append(node)
    return {p,node}
  })
  const dot=document.createElement('div')
  dot.className='here';el('markers').append(dot)
  const ticks=Array.from({length:36},(_,i)=>{
    const node=document.createElement('span')
    node.textContent=['С','В','Ю','З'][i/9]??'·'
    el('scale').append(node);return node
  })
  let previousAspect=camera.aspect,resizedAt=-Infinity
  const resize=()=>{
    renderer.setPixelRatio(Math.min(quality.resolution,devicePixelRatio,renderer.capabilities.maxTextureSize/Math.max(innerWidth,innerHeight)))
    renderer.setSize(innerWidth,innerHeight,false)
    if(camera.aspect!==innerWidth/innerHeight){
      const now=performance.now()
      if(now-resizedAt>350)previousAspect=camera.aspect
      resizedAt=now
      camera.aspect=innerWidth/innerHeight
      camera.updateProjectionMatrix()
    }
    const fit=worldScale*Math.max(715,952/camera.aspect)/Math.tan(camera.fov*PI/360)
    skyEye.set(worldWidth/2,fit*.87,worldDepth/2+fit*.50)
  }
  resize();addEventListener('resize',resize)
  let started=0,frames=0
  el('fps').hidden=!quality.fps
  observeGraphics(next=>{
    const old=quality
    quality=next;rangeSettings=drawRange(next)
    if(next.resolution!==old.resolution)resize()
    el('fps').hidden=!next.fps
    started=frames=0
    if(next.shadows!==old.shadows){
      renderer.shadowMap.enabled=!!next.shadows
      key.castShadow=!!next.shadows
      key.shadow.map?.dispose()
      key.shadow.map=null
      key.shadow.mapSize.setScalar(Math.min(next.shadows||1024,renderer.capabilities.maxTextureSize))
      renderer.shadowMap.needsUpdate=true
    }
  })
  let mounted=false
  el('graphics').onclick=async()=>{
    held.clear()
    if(!mounted){
      const {mountSettings}=await import('./graphics-panel')
      if(!mounted)mountSettings(el('graphics-panel'))
      mounted=true
    }
    if(!graphics.open)graphics.showModal()
  }
  el('graphics-close').onclick=()=>graphics.close()
  graphics.addEventListener('close',()=>field.focus())
  const lockedDoor=(u:number,v:number)=>Math.abs(u-1004)<2.51&&v>=120.1&&v<=121.32&&!link.admitted()
  const blocked=(u:number,v:number,walking=false):boolean=>town.blocked(u,v,.31)||forest.blocked(u,v)||
    (walking?jobBlocked(link.jobs(),u,v,x,z):jobBlocked(link.jobs(),u,v))||
    (walking?life.blocked(u,v,false,x,z,floorAt(u,v,floor,x)):life.blocked(u,v))||lockedDoor(u,v)
  const companionBlocked=(u:number,v:number)=>blocked(u,v)||isStair(u,v)||town.doorBlocked(u,v,.31)
  function approachBlocked(u:number,v:number) {
    return companionBlocked(u,v)||town.inside(u,v)!==town.inside(x,z)
  }
  function approachRoute(from:P,to:P){
    if(approachBlocked(...to))return null
    return detour(from,to,approachBlocked)
  }
  const group=createGroupFollow({delta:worldDelta,offset:worldOffset,route:approachRoute})
  let aimingJump=false
  function stop(reason?:FollowReason){
    if(aimingJump)cancelJumpAim()
    inspection.cancel()
    if(group.target()){group.cancel(reason);link.followChanged(undefined,group.interruption())}
    following=false;path=[];turnTo=undefined;speed=0
  }
  let crossing=false,ferryYaw=0
  let hauling:HaulBank|undefined
  const link=partyLink(actors,(u,v,transition,level=0)=>{
    crossing=false;hauling=undefined;updateMittlaydRiver.cancel()
    if(!transition&&document.body.dataset.speaking&&(floor!==level||worldDistance(x,z,u,v)>.02))closeRead()
    floor=level
    if(transition){
      pointed=undefined;closeRead();guide.close();graphics.close()
      if(overview)mapMode(false)
      if(!link.combat()?.street){bird(false);lift=0}
      zooming=0
      if(!fighting&&!link.combat()){
        yaw=0;theta=link.venue()==='prison'?0:PI;tilt=link.venue()==='prison'?.15:.25;range=4.8;cameraDist=3.55
      }
    }
    land();stop();held.clear();x=u;z=v;updateWalker(0)
  },notify)
  const streetItems=createGroundItems(scene,1)
  let observedItems:ReturnType<typeof link.droppedItems>|undefined
  const streetScouts=createScoutVisuals(scene)
  let observedScouts:ReturnType<typeof link.scouts>|undefined
  const battle=createCampBattle(scene,camera,field,pick=>link.pickCombat(pick),hero.root,link.startCue,link.hoverCombat,id=>life.residentModel(id),id=>life.residentImpact(id),(u,v)=>!!town.inside(u,v))
  const turns=turnControls(link,()=>{stop();held.clear();field.focus()},notify)
  let fighting:ReturnType<typeof link.combat>=null
  let seenSession=false
  let oldCamera={range,tilt,yaw,altitude}
  let openingView:ReturnType<typeof streetCamera>|undefined
  let battlePan:{yaw:number,tilt:number,range:number,left:number}|undefined
  const routeKey=()=>inParty&&!overview?'Shift + F':'F'
  const jobs=cityJobPanel(link,()=>({x,z}),target=>{
    closeRead()
    select(target)
    notify(target.name+' · '+routeKey()+' — идти к цели')
  },closeRead)
  const radar=createRadar(buildings,()=>{if(!link.locked())mapMode(true)},inParty?()=>{
    stop();held.clear()
    link.shortcut('Rest')
  }:undefined)
  let openingChest=false
  let fieldAim:FieldAim|null=null
  // Голосование может длиться дольше перестройки окна. Берём ширину
  // обзора в момент выбора цели, пока хроника ещё не заняла часть кадра.
  let aimAspect:number|undefined
  let obscured=false
  const caster=createFieldCasting({
    scene,camera,field,hero:hero.root,
    inside:(u,v)=>!!town.inside(u,v),
    burstPhase:battle.burstPhase,
    actorRoot:id=>battle.actorRoot(id)??actors.actorRoot(id),
    onPick:p=>{
      if(fieldAim){aimAspect=camera.aspect;link.fieldPick(fieldAim.key,p)}
      fieldAim=null
    },
    onCancel:()=>{if(fieldAim)link.fieldCancel(fieldAim.key);fieldAim=null},
    onCue:(id,effect)=>link.fieldCue(id,effect.eventId)
  })
  const marker=document.createElement('span')
  marker.className='party-ground-ping'
  marker.hidden=true
  marker.setAttribute('aria-label','Отметка отряда')
  document.body.append(marker)
  let marked:{x:number,z:number,floor:0|1,end:number}|undefined
  const projection=new T.Vector3()
  function isOverlayOpen() {
    return Boolean(crossing||jump||reading||overview||conversation||guide.open||graphics.open||jobs.open())
  }
  let weapon:Pick<import('../../src/open-world-party').StreetWeapon,'key'|'armed'|'name'>|null=null
  const weaponHint=document.createElement('span')
  weaponHint.className='field-spell-hint'
  weaponHint.dataset.warning='true'
  weaponHint.setAttribute('role','status')
  weaponHint.hidden=true
  document.body.append(weaponHint)
  const effects:import('../../src/field-effects').FieldEffect[]=[]
  let scorches:import('../../src/types').GameState['worldScorches']
  let ctrl=false,ctrlCancelled=false
  function aimWeapon(name?:string){
    if(aimingJump)return
    const show=!!weapon&&(weapon.armed||ctrl)&&!isOverlayOpen()&&!link.overlay()&&!link.locked()
    weaponHint.hidden=!show
    field.style.cursor=show?'crosshair':''
    if(show)weaponHint.textContent=(name?'Атаковать · '+name:'Выберите жителя')+' · '+weapon!.name+' · Esc — отмена'
  }
  function cancelWeapon(){
    if(weapon?.armed){link.fieldCancel(weapon.key);weapon=null}
    ctrlCancelled=ctrl;ctrl=false;aimWeapon()
  }
  link.onField({
    endTalk(){if(document.body.dataset.speaking)closeRead()},
    street(residents,events,combat,unavailable){
      life.syncStreet(residents,events,combat,{phase:battle.burstPhase,damage:caster.showDamage},unavailable)
      const speaking=document.body.dataset.speaking
      if(speaking&&life.residentUnavailable(speaking))closeRead()
      if(nearby?.speaker&&life.residentUnavailable(nearby.speaker.id))nearby=undefined
      if(unavailable?.length){speakers=[];speechTick=0}
    },
    marks:marks=>{scorches=marks},
    weapon(next){
      if(next?.armed&&next.key!==weapon?.key){stop();held.clear();link.flushWalk();field.focus({preventScroll:true})}
      weapon=next
      aimWeapon()
    },
    chestLid(id){
      life.openChest(id)
      if(id)field.dataset.chest=id
      else delete field.dataset.chest
    },
    aim(next){
      if(next){stop();held.clear();link.flushWalk();field.focus({preventScroll:true})}
      fieldAim=next
      caster.choose(next)
    },
    act(command){
      if(isOverlayOpen()||link.locked())return
      caster.cancel()
      if(command==='start'||command==='end'||command==='stop')void turns.send(command)
      else if(command==='jump'){cancelWeapon();startJump(true)}
      else if(command==='interact')interact()
      else if(command==='chest'){
        const chest = options.find(option=>option.chestId)
        if(chest) openNearbyChest(chest.chestId!)
        else notify('В пределах руки нет предметов или сундука.')
      }
      else if(command==='overview')mapMode(true)
    },
    effect:fx=>effects.push(fx),
    meeting(id,walk){
      const frame=companionFrame()
      if(frame.paused||frame.blocked||fieldAim||weapon?.armed){notify('Сначала завершите текущее действие.');return}
      if(!meetAtBuilding(id,walk))notify('Сейчас к месту встречи не пройти.')
    },
    ping:p=>{if(p.floor===floor)marked={...p,end:performance.now()+PARTY_PING_TTL_MS}}
  })
  function refreshResident(id:string){
    if(inParty)life.refreshPatrol(id,link.residentTime(id,link.serverTime()))
  }
  const inspection=worldInspection(field,scene,{
    refresh:refreshResident,
    context:()=>({floor,combat:!!link.combat(),aiming:!!(fieldAim||caster.active()||weapon?.armed||ctrl),
      blocked:!!(isOverlayOpen()||openingChest||link.overlay()||link.locked()||link.draining||high||
        isStair(x,z)||zooming>.015||inParty&&!link.session()||link.turns()&&link.remaining()<=.001)}),
    position:()=>[x,z],inside:town.inside,wall:(u,v)=>town.blocked(u,v,0),
    highlights:()=>{
      const list=life.highlights(x,z)
      if(!floor&&!town.inside(x,z)){
        list.push(...jobSites.highlights(x,z),...roadEvents.highlights(x,z).filter(p=>
          lineClear([x,z],[p.x,p.z],(u,v)=>town.blocked(u,v,0)||!!town.inside(u,v))))
      }
      return list
    },
    canTalk:(id,[u,v])=>{
      if(id.startsWith('road-'))return id==='road-'+roadInReach(link.roads(),u,v)?.id
      const job=link.jobs().find(j=>j.site&&hypot(j.site.x-u,j.site.z-v)<=2.6)
      if(job&&id.startsWith(job.id+'/'))return true
      return !life.residentUnavailable(id)&&life.interactions(u,v).some(i=>i.speaker?.id===id)
    },
    talk(id){
      const guest=id.startsWith('road-')?roadEvents.nearby(x,z):
        link.jobs().some(j=>id.startsWith(j.id+'/'))?jobs.nearby(x,z):
        life.interactions(x,z).find(i=>i.speaker?.id===id)
      if(!guest||guest.speaker&&life.residentUnavailable(id))return
      nearby=focus=guest
      interact()
    },
    route:approachRoute,
    through:(from,to)=>lineClear(from,to,(u,v)=>blocked(u,v)||isStair(u,v)),
    walk(points){held.clear();path=points;field.focus({preventScroll:true})},
    stop(){stop();held.clear()},
    face(t){turnTo=atan2(t.x-x,z-t.z);link.flushWalk()},
    admitted:link.admitted,notify,
  })
  function meetAtBuilding(id:string,walk:boolean){
    const place=meetingDoor(id)
    if(!place||floor||town.inside(x,z))return false
    const local=inspection.meet(id,walk)
    if(local!==undefined)return local
    select(place)
    if(walk)follow()
    return !walk||following
  }
  function companionFrame(){
    return {self:link.session()?.actor,heroes:link.heroes(),x,z,floor,
      blocked:!inParty||!!(link.locked()||link.turns()||link.venue()||link.draining||crossing||jump||isStair(x,z)),
      paused:!link.canWalk()||overview||high||reading||guide.open||graphics.open||jobs.open()||document.hidden||zooming>=.015}
  }
  link.onFollow((id,catching)=>{
    stop();held.clear()
    if(!id){notify('Вы идёте самостоятельно');return}
    if(!group.start(id,companionFrame(),catching)){link.followChanged(undefined,group.interruption());return}
    link.followChanged(id,undefined,catching)
    field.focus({preventScroll:true})
  })
  function select(p:Place){
    if(!selected.id.startsWith('road-'))previousGoal=selected
    stop();selected=p;label('destination',p.name)
  }
  link.subscribe(()=>{
    if(!link.locked()&&selected.id.startsWith('road-')&&!link.roads().some(e=>'road-'+e.id===selected.id&&e.stage!=='done')){
      select(previousGoal)
      if(overview)showTrail()
    }
  })
  function mapMode(on:boolean){
    if((crossing||link.locked())&&on)return
    if(on)bird(false)
    closeRead();overview=on;held.clear();document.body.classList.toggle('overview',on)
    if(!on)atlasIndex.hide()
    if(on){scale=1;panX=0;panZ=0;showTrail()}
    el('atlas').innerHTML=on?'<kbd>M</kbd> К герою':'<kbd>M</kbd> Обзор мира'
    el('markers').hidden=!on;el('compass').hidden=on
    el('controls').innerHTML=on?'Выберите цель · <kbd>F</kbd> Идти по дороге · <kbd>Esc</kbd> К герою':'<kbd>WASD</kbd> Идти　<kbd>Shift</kbd> Бег　<kbd>Мышь</kbd> Камера　<kbd>E</kbd> Действие'
    if(on)notify('Отметьте место на карте. Путь пройдём пешком.')
    else el('toast').hidden=true
  }
  function routeToTarget(){
    if(selected.id.startsWith('road-'))return roadPath([x,z],selected)
    return places.includes(selected)?itinerary([x,z],selected):cityPath([x,z],selected,blocked)??[]
  }
  function follow(){
    if(crossing||jump||link.locked())return
    if(group.target()||inspection.open())stop()
    if(floor||isStair(x,z)){notify('Сначала спуститесь по лестнице в общий зал.');return}
    if(high)bird(false)
    if(following){stop();return}
    tilt=.22
    if(overview)mapMode(false)
    path=routeToTarget()
    const site=link.jobs().find(j=>'job-'+j.id===selected.id)?.site
    if(site){
      const offsets:P[]=[[0,2],[2,0],[0,-2],[-2,0]]
      const approaches=offsets.map(([u,v])=>({...selected,x:site.x+u,z:site.z+v}))
      approaches.sort((a,b)=>hypot(a.x-x,a.z-z)-hypot(b.x-x,b.z-z))
      for(const to of approaches){
        if(blocked(to.x,to.z))continue
        const leg=cityPath([x,z],to,blocked)
        if(leg?.length){path=leg;break}
      }
    }
    if((harborAt(x,z)||upperWard(x,z))&&places.includes(selected)){
      const exit=cityPath([x,z],places[0],blocked)
      path=exit?[...exit,...itinerary([places[0].x,places[0].z],selected)]:[]
    }
    if(!path.length){notify('Не удалось проложить путь. Отойдите от препятствия.');return}
    turnTo=undefined
    following=true
    notify('В путь · WASD или Esc для остановки')
  }
  el('follow').onclick=follow
  el('atlas').onclick=()=>mapMode(!overview)
  if(inParty && new URLSearchParams(location.search).get('overview')==='1'){
    // Открываем обзор один раз, когда получены координаты именно этого героя.
    const unsubscribe=link.subscribe(()=>{
      unsubscribe()
      if(!link.locked())mapMode(true)
    })
  }
  el('help').onclick=()=>{held.clear();guide.showModal()}
  el('resume').onclick=el('hide').onclick=()=>guide.close()
  el('sound').onclick=()=>{
    sound=!sound;hero.setSound(sound);el('sound').setAttribute('aria-pressed',String(sound))
    el('waves').setAttribute('d',sound?'M16 8Q20 12 16 16M19 5Q26 12 19 19':'m16 9 6 6m0-6-6 6')
  }
  let conversation: (()=>void)|undefined
  let seated:ReturnType<typeof restPose>,sitStart=0
  let seatView:{x:number;y:number;z:number;yaw:number;oldYaw:number;oldTilt:number;oldRange:number}|undefined
  const more=el('more') as HTMLButtonElement
  let readingId=0
  let talkSession:ReturnType<typeof beginStreetTalk>|undefined
  addEventListener('pagehide',()=>{if(talkSession)closeRead()})
  let pointed:Place|undefined
  let closeRoad:(()=>void)|undefined
  const roadEvents=createRoadEncounters(scene,link,id=>{
    if(reading||link.locked())return
    stop();held.clear();reading=true
    closeRoad=roadEvents.journal(id,closeRead,place=>{
      mapMode(false)
      select(place)
      notify(place.name+' · '+routeKey()+' — идти к месту встречи')
    })
  },blocked)
  function closeRead(){
    jobs.close()
    readingId++
    talkSession?.close();talkSession=undefined
    if(seatView){
      yaw=seatView.oldYaw;tilt=seatView.oldTilt;range=seatView.oldRange
      seatView=undefined
    }
    seated=undefined
    delete field.dataset.seated
    more.hidden=true;more.onclick=null;more.disabled=false
    closeRoad?.();closeRoad=undefined
    conversation?.()
    conversation=undefined
    delete document.body.dataset.speaking
    el('read').append(link.stock)
    link.display()
    reading=false;el('read').hidden=true
    if(pointed){
      select(pointed)
      notify(pointed.name+' · '+routeKey()+' — идти по подсказке')
      pointed=undefined
    }
    field.focus()
  }
  function openNearbyChest(id:string){
    if(!inParty||crossing||jump||reading||overview||openingChest||link.locked()||link.overlay())return
    stop();held.clear();caster.cancel()
    openingChest=true
    void link.openChest(id).catch(error=>notify(error instanceof Error ? error.message : 'Не удалось открыть сундук'))
      .finally(()=>{openingChest=false})
  }
  function interact(){
    if(inspection.selected()){inspection.confirm();return}
    if(crossing||jump||link.locked())return
    if(high)bird(false)
    if(reading){closeRead();return}
    if(!nearby||overview||openingChest||link.overlay())return
    if(nearby.speaker&&life.residentUnavailable(nearby.speaker.id))return
    if(inParty&&nearby.chestId) {
      openNearbyChest(nearby.chestId)
      return
    }
    stop();reading=true;held.clear()
    link.display(nearby.shop)
    closeRoad=roadEvents.open(nearby,closeRead)
    if(closeRoad||jobs.openSite(nearby))return
    if(nearby.speaker){
      const guest=nearby, ticket=++readingId
      const id=guest.speaker!.id,session=link.session()
      document.body.dataset.speaking=id
      // Сначала сервер подтверждает последний шаг и останавливает выбранного
      // прохожего. Чтение первой реплики не должно расходовать дистанцию.
      const pause=session&&life.onPatrol(id)?beginStreetTalk({
        ...session,id,waitForWalk:link.waitForWalk,now:link.serverNow,
        nearby(){
          refreshResident(id)
          return !link.locked()&&!link.combat()&&!link.draining&&life.interactions(x,z).some(i=>i.speaker?.id===id)
        },
        expired(){if(ticket===readingId){closeRead();notify('Собеседник вернулся к своим делам.')}},
      }):undefined
      talkSession=pause
      void Promise.all([import('./world-talk'),pause?.ready]).then(([{openConversation}])=>{
        if(ticket===readingId)conversation=openConversation(guest,link,closeRead,place=>{pointed=place},jobs.openClerk,pause?.renew)
      }).catch(error=>{
        if(ticket===readingId){
          closeRead()
          if(error instanceof StreetTalkError&&error.code==='NPC_TOO_FAR'){
            void link.syncClock()
            inspection.retryTalk(id)
          }
          notify(error instanceof StreetTalkError?error.message:'Не удалось открыть разговор. Попробуйте ещё раз.')
        }
      })
      return
    }
    const thing=nearby,ticket=++readingId
    const bank=updateMittlaydRiver.haulDeparture(thing,x,z)
    const stopId=bank??stationId(thing)
    if(stopId){
      el('read').hidden=false
      label('role',bank?'Грузовой рейс':'Ивовый Брод · Последний помол')
      label('who',thing.name)
      conversation=openHaulMenu(stopId,link,!inParty,more,el('words'),()=>{
        if(!bank)return
        closeRead()
        crossing=true
        hauling=bank
        void link.crossRiver(bank,haulDocks[haulDestination(bank)]).then(()=>{
          if(!crossing||hauling!==bank)return
          ferryYaw={upstream:-1.85,downstream:1.35,portage:-2.3,willow:.8}[bank]
          updateMittlaydRiver.boardHaul(bank,walkPos)
          notify('Посадка · '+sailLabel[bank])
        }).catch(error=>{crossing=false;hauling=undefined;notify(error.message)})
      },place=>{
        pointed=place
        closeRead()
      })
      return
    }
    const from=updateMittlaydRiver.departure(thing,x,z)
    if(from){
      closeRead()
      crossing=true
      const end=from==='south'?docks.north:docks.south
      void link.crossRiver(from,end).then(()=>{
        if(!crossing)return
        ferryYaw=from==='south'?.38:1.94
        updateMittlaydRiver.board(from,walkPos)
        notify('Ларс заметил вас. Дождитесь посадки у причала.')
      }).catch(error=>{crossing=false;notify(error.message)})
      return
    }
    if(thing.mill){
      closeRead()
      void useMill(link).then(notify).catch(e=>notify(e instanceof Error?e.message:'Сверьтесь с задачами отряда.'))
      return
    }
    if(thing.seat){
      const point=nearestSeat(thing.seat,x,z)
      if(!point){closeRead();notify('Подойдите к скамье поближе.');return}
      const [seatX,seatZ]=toWorld(point.x,point.z)
      const seat={...point,x:seatX,z:seatZ}
      seated=restPose(hero.root,seat)
      if(!seated){closeRead();notify('У этой формы героя нет сидячей позы.');return}
      seatView={...seat,oldYaw:yaw,oldTilt:tilt,oldRange:range}
      sitStart=elapsed;field.dataset.seated='true';return
    }
    el('read').hidden=false;label('role',thing.action);label('who',thing.name);label('words',thing.text)
    jobs.offerBoard(thing,x,z)
    if(thing.pages?.length){
      const pages=[thing.text,...thing.pages]
      let page=0
      const showPage=()=>{
        label('role',thing.action+' · '+(page+1)+' / '+pages.length)
        label('words',pages[page])
        more.textContent=page===pages.length-1?'С начала':'Дальше'
      }
      showPage()
      more.hidden=false
      more.onclick=()=>{page=(page+1)%pages.length;showPage()}
    }else if(thing.fountain){
      more.hidden=false
      more.textContent=inParty?'Наполнить бурдюк':'Попробовать набрать воду'
      more.onclick=async()=>{
        more.disabled=true
        try{
          await link.fillWater()
          if(ticket!==readingId)return
          label('words',inParty?'Бурдюк наполнен. Вода холодная и чистая.':'Чистая вода из каменной чаши. В партии здесь можно наполнить бурдюк из инвентаря.')
          more.hidden=true;field.focus()
        }catch(error){
          if(ticket!==readingId)return
          more.disabled=false;label('words',error instanceof Error?error.message:'Не удалось набрать воду.')
        }
      }
    }
  }
  el('close').onclick=closeRead;el('hint').onclick=interact
  let options:ReturnType<typeof life.interactions>=[]
  let focus:typeof nearby
  let threatHeld=false
  function releaseThreat(){
    if(!threatHeld)return
    threatHeld=false
    link.threatAlt(false)
  }
  addEventListener('blur',releaseThreat)
  document.addEventListener('visibilitychange',releaseThreat)
  document.addEventListener('focusin',e=>{
    if(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable=true],[role=textbox]'))releaseThreat()
  })
  addEventListener('keyup',e=>{if(e.key==='Alt'||!e.altKey)releaseThreat()},true)
  const motionKeys=['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowRight','ArrowLeft']
  addEventListener('keydown',e=>{
    if(openingChest||crossing||jobs.open()||graphics.open||guide.open||e.metaKey||e.isComposing||link.overlay())return
    if(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable=true]'))return
    if(aimingJump&&!e.repeat&&!e.altKey&&!e.shiftKey){cancelJumpAim();if(e.code==='Escape'||e.code==='KeyZ'){e.preventDefault();return}}
    if(e.code==='Escape'&&(weapon?.armed||ctrl)){e.preventDefault();cancelWeapon();return}
    if(e.key==='Control'&&weapon&&!e.repeat){ctrlCancelled=false;ctrl=true;aimWeapon()}
    if(fieldAim && e.code==='Escape'){e.preventDefault();caster.cancel();return}
    if(link.combat()&&acceptsFieldKey(e)){
      if(e.code==='KeyO'){e.preventDefault();bird(!high);return}
      if(combatKey(e.code)&&(!e.ctrlKey||e.code.startsWith('Control'))){
        e.preventDefault();link.shortcut(e.code,e.shiftKey);return
      }
    }
    if(e.ctrlKey||e.defaultPrevented)return
    if(e.key==='Alt'&&link.combat()&&!isOverlayOpen()){
      e.preventDefault()
      if(!e.repeat&&!threatHeld){threatHeld=true;link.threatAlt(true)}
      return
    }
    if(e.key==='Alt'&&!reading&&!overview&&!link.locked()){
      e.preventDefault();held.add(e.code);return
    }
    if(e.altKey&&!motionKeys.includes(e.code))return
    if(document.body.dataset.speaking){
      if(e.code==='Escape'&&!e.defaultPrevented){e.preventDefault();closeRead()}
      return
    }
    if(e.code==='Escape'){
      if(reading)closeRead();else if(overview)mapMode(false);else if(high)bird(false);else stop()
      return
    }
    if(link.locked()&&!['KeyP','KeyR'].includes(e.code))return
    const sceneFocused=document.activeElement===field||document.activeElement===document.body
    if(link.ribbon()&&acceptsFieldKey(e)&&!reading&&!overview&&!jump&&sceneFocused){
      if(e.shiftKey&&e.code==='KeyF') { e.preventDefault();caster.cancel();follow();return }
      if(combatKey(e.code)&&!['KeyZ','KeyT','KeyV'].includes(e.code)){
        e.preventDefault();link.shortcut(e.code,e.shiftKey);return
      }
      if(e.code==='Space'&&!e.shiftKey&&link.turns()){
        e.preventDefault();if(link.turns()?.actor_id===link.session()?.actor)void turns.send('end');return
      }
    }
    if(inParty&&acceptsFieldKey(e)&&!reading&&!overview&&!jump&&!e.shiftKey&&sceneFocused){
      if(e.code==='KeyG'){e.preventDefault();link.shortcut(e.code);return}
      if(fieldSection(e.code)){e.preventDefault();stop();held.clear();link.shortcut(e.code);return}
    }
    if((e.code==='Tab'||inParty&&e.code==='KeyQ')&&!reading&&!overview&&options.length>1&&nearby&&sceneFocused){
      e.preventDefault()
      focus=options[(options.indexOf(nearby)+(e.shiftKey?-1:1)+options.length)%options.length]
      nearby=focus
      return
    }
    if(link.turns()&&motionKeys.includes(e.code)){e.preventDefault();return}
    if(motionKeys.includes(e.code)){
      if(weapon?.armed)cancelWeapon()
      if(fieldAim)caster.cancel()
      if(high)bird(false)
      e.preventDefault()
      if(seated)closeRead()
      if(reading||overview)return
      if(path.length||turnTo!=null||group.target()||inspection.open())stop()
      if(document.activeElement!==field)field.focus({preventScroll:true})
      held.add(e.code)
    }
    if(e.repeat)return
    if(weapon?.armed&&['Space','KeyZ','KeyE','KeyB','KeyM','KeyH','KeyP'].includes(e.code))cancelWeapon()
    if(fieldAim&&['Space','KeyZ','KeyE','KeyB','KeyM','KeyH','KeyP'].includes(e.code))caster.cancel()
    if(e.code==='Space'&&e.shiftKey&&inParty&&!reading&&!overview&&sceneFocused){
      e.preventDefault();turns.toggle();return
    }
    if((e.code==='Space'||e.code==='KeyZ')&&!reading&&!overview&&!high&&sceneFocused){
      if(group.target())stop()
      e.preventDefault();startJump(e.code==='KeyZ');return
    }
    if(jump)return
    if(e.code==='KeyE'){e.preventDefault();interact()}
    if(reading)return
    if(e.code==='KeyB'&&!overview&&inParty&&!e.repeat){turns.toggle();return}
    if(e.code==='KeyJ'&&!overview){stop();held.clear();jobs.showLog();return}
    if((e.code==='KeyO'||!inParty&&e.code==='KeyG')&&!overview&&!town.inside(x,z))bird(!high)
    if(e.code==='KeyY'&&!overview&&!inParty)notify(weather.next())
    if(e.code==='KeyT'&&!overview){notify(clock.next());field.dataset.light=clock.mode()}
    if(e.code==='KeyP')el('graphics').click()
    if(e.code==='KeyM')mapMode(!overview)
    if(e.code==='KeyF')follow()
    if(e.code==='KeyV'&&!link.combat())el('sound').click()
    if(e.code==='KeyR'){openingView?.manual();tilt=.25;range=5.1;yaw=wrap(PI-theta)}
    if(e.code==='KeyH')el('help').click()
    if(e.code.startsWith('Shift'))held.add(e.code)
  })
  addEventListener('keyup',e=>{held.delete(e.code);if(e.key==='Control'){ctrlCancelled=ctrl=false;aimWeapon()}})
  addEventListener('blur',()=>{held.clear();ctrlCancelled=ctrl=false;aimWeapon()})
  const ray=new T.Raycaster()
  function residentUnderPointer(e:PointerEvent){
    ray.setFromCamera(new T.Vector2(e.clientX/innerWidth*2-1,1-e.clientY/innerHeight*2),camera)
    return life.pickResident(x,z,ray.ray)
  }
  function strike(e:PointerEvent){
    if(isOverlayOpen()||link.locked()||link.overlay())return
    if(!weapon){notify('Выберите оружие на ленте и проверьте экипировку');return}
    const target=residentUnderPointer(e)
    if(!target){notify('Укажите жителя на улице');return}
    stop();held.clear()
    if(!link.ready()){link.flushWalk();notify('Дождитесь остановки героя');return}
    aimAspect=camera.aspect
    link.residentAttack(weapon.key,target.id)
  }
  function clickGround(cx:number,cy:number,ping=false){
    if(openingChest||crossing||jump||link.locked()||link.overlay())return
    ray.setFromCamera(new T.Vector2(cx/innerWidth*2-1,1-cy/innerHeight*2),camera)
    const v=new T.Vector3()
    for(let i=.2;i<=(ping&&high?350:85);i+=.15){
      ray.ray.at(i,v)
      const dest=toAtlas(v.x,v.z)
      if(v.y>heightAt(...dest)+floorHeight(...dest,floor))continue
      if(ping){link.mark({x:dest[0],z:dest[1],floor});return}
      if(aimingJump){
        const meters=worldDistance(x,z,...dest)
        if(meters<.1||meters>link.jumpRange()){notify('Выберите место ближе');return}
        if(!link.canJump()||!safeJump(dest)){notify('Сюда нельзя прыгнуть');return}
        launchJump(dest)
        return
      }
      stop()
      if(blocked(...dest)||!traversable(dest,dest)){notify('Сюда не пройти');return}
      const planned=detour([x,z],dest,blocked)
      if(!planned){notify('Путь преграждён');return}
      path=planned
      return
    }
  }
  let drag:{x:number,z:number,total:number}|undefined
  field.onpointerdown=e=>{
    if(reading||link.overlay()||(!overview&&zooming>.01))return
    field.setPointerCapture(e.pointerId);drag={x:e.clientX,z:e.clientY,total:0}
  }
  field.onpointermove=e=>{
    if(!drag){
      if(weapon&&(weapon.armed||ctrl))aimWeapon(residentUnderPointer(e)?.name)
      return
    }
    const dx=e.clientX-drag.x,dy=e.clientY-drag.z
    drag.x=e.clientX;drag.z=e.clientY;drag.total+=Math.abs(dx)+Math.abs(dy)
    if(overview){
      const meters=2*Math.tan(camera.fov*PI/360)*skyEye.y/(innerHeight*scale)
      panX=clamp(panX-dx*meters,-790*worldScale,790*worldScale);panZ=clamp(panZ-dy*meters*1.3,-500*worldScale,500*worldScale);return
    }
    if(drag.total>=6){aimAspect=undefined;openingView?.manual()}
    if(high){angle=wrap(angle+dx*.0046);pitch=clamp(pitch+dy*.004,.32,1.52);return}
    turnTo=undefined;yaw=wrap(yaw+dx*.0046);tilt=clamp(tilt+dy*.004,-.11,1.32)
  }
  field.onpointerup=e=>{
    if(drag&&drag.total<6&&!overview&&!reading&&!link.overlay()){
      if(e.button===2&&aimingJump)cancelJumpAim()
      else if(e.button===2&&(weapon?.armed||ctrl))cancelWeapon()
      else if(e.button===2&&caster.active())caster.cancel()
      else if(e.button===2&&e.altKey&&link.ribbon())clickGround(e.clientX,e.clientY,true)
      else if(e.button===2&&link.combat())link.inspectCombat(battle.hit(e.clientX,e.clientY))
      else if(e.button===0){
        if(link.combat())battle.pick(e.clientX,e.clientY)
        else if(caster.active()){
          if(link.ready())caster.pick(e.clientX,e.clientY)
          else {link.flushWalk();notify('Дождитесь остановки героя')}
        }else if(inParty&&(e.ctrlKey&&!ctrlCancelled||weapon?.armed))strike(e)
        else if(!high)clickGround(e.clientX,e.clientY)
      }
    }
    drag=undefined
  }
  field.onpointercancel=()=>{drag=undefined}
  field.oncontextmenu=e=>e.preventDefault()
  field.onwheel=e=>{
    e.preventDefault()
    aimAspect=undefined
    openingView?.manual()
    if(high){altitude=clamp(altitude*Math.exp(e.deltaY*.0012),link.combat()?8:26,248);return}
    if(overview){
      const old=scale;scale=clamp(scale*Math.exp(-e.deltaY*.0015),1,10)
      const m=(1/old-1/scale)*2*Math.tan(camera.fov*PI/360)*skyEye.y/innerHeight
      panX=clamp(panX+(e.clientX-innerWidth*.5)*m,-780*worldScale,780*worldScale)
      panZ=clamp(panZ+(e.clientY-innerHeight*.5)*m*1.3,-500*worldScale,500*worldScale)
      if(scale===1){panX=0;panZ=0}
    }else range=clamp(range*Math.exp(e.deltaY*.0012),1.4,33)
  }
  function move(dx:number,dz:number){
    if(hypot(dx,dz)<1e-8)return false
    const from:P=[x,z],to=worldOffset(x,z,dx,dz)
    const meters=worldDistance(...from,...to)
    if(meters>link.remaining()+1e-7)return false
    if(!link.canWalk()||blocked(...to,true)||town.doorBlocked(...to,.31)||!traversable(from,to))return false
    if(inspection.moving()&&(isStair(...to)||inspection.selected()?.stage==='walking'&&town.inside(...to)!==town.inside(x,z)))return false
    if(group.target()&&(isStair(...to)||floorAt(to[0],to[1],floor,x)!==floor))return false
    floor=floorAt(to[0],to[1],floor,x)
    x=to[0];z=to[1];link.step(x,z,false,floor);travelled+=meters;return true
  }
  let stalled=0
  function direction():P{
    const has=(a:string,b:string)=>Number(held.has(a)||held.has(b))
    const f=has('KeyW','ArrowUp')-has('KeyS','ArrowDown'),s=has('KeyD','ArrowRight')-has('KeyA','ArrowLeft')
    return [sin(yaw)*f+cos(yaw)*s,-cos(yaw)*f+sin(yaw)*s]
  }
  function safeJump(to:P){
    if(blocked(...to)||jobBlocked(link.jobs(),...to,x,z)||!traversable([x,z],to))return false
    const room=town.inside(x,z)?.id,deck=harborAt(x,z)&&harborAt(...to)
    const n=Math.ceil(worldDistance(x,z,...to)/.07)
    let prev:P=[x,z]
    for(let i=1;i<=n;i++){
      const u=x+(to[0]-x)*i/n,v=z+(to[1]-z)*i/n
      if(isStair(u,v)||town.inside(u,v)?.id!==room||town.blocked(u,v,.31)||town.doorBlocked(u,v,.31)||
        forest.blocked(u,v)||life.blocked(u,v,true)||lockedDoor(u,v)||(!deck&&!traversable(prev,[u,v])))return false
      prev=[u,v]
    }
    return true
  }
  function cancelJumpAim(){
    aimingJump=false
    aimWeapon()
  }
  function launchJump(to:P){
    stop();jump={to,time:0};field.dataset.airborne='true'
  }
  function startJump(aim:boolean){
    if(aimingJump){cancelJumpAim();return}
    if(crossing||jump||floor||isStair(x,z)||!link.canJump()||zooming>.015||high||link.combat()){
      notify('Сейчас прыгнуть нельзя. Проверьте запас движения и место для прыжка.')
      return
    }
    const [dx,dz]=direction(),length=hypot(dx,dz)
    let to:P=[x,z]
    if(length){
      for(let d=link.jumpRange()-.005;d>.1;d-=.15){
        const p=worldOffset(x,z,dx*d/length,dz*d/length)
        if(worldDistance(x,z,...p)<=link.jumpRange()&&safeJump(p)){to=p;break}
      }
      if(to[0]===x&&to[1]===z){notify('Нет места для приземления');return}
      theta=atan2(dx,dz)
    }else if(aim){
      stop();held.clear();field.focus({preventScroll:true})
      aimingJump=true
      field.style.cursor='crosshair'
      weaponHint.hidden=false
      weaponHint.textContent='Укажите место прыжка · до '+link.jumpRange().toFixed(1).replace('.',',')+' м · Esc — отмена'
      return
    }
    launchJump(to)
  }
  function updateWalker(dt:number){
    if(jump){
      const {to}=jump
      jump.time+=dt
      const t=clamp((jump.time-.075)/.54,0,1),arc=4*t*(1-t)
      if(t<1){
        const [u,v]=toWorld(x+(to[0]-x)*t,z+(to[1]-z)*t)
        walkPos.set(u,heightAt(x,z)*(1-t)+heightAt(...to)*t+(town.inside(x,z)?.065:0),v)
        hero.root.position.copy(walkPos);hero.root.position.y+=arc*.62
        hero.root.rotation.set(.11*arc,theta,0,'YXZ')
        hero.update(dt,0,arc)
        return
      }
      if(worldDistance(x,z,...to)>.01&&safeJump(to)){
        travelled+=worldDistance(x,z,...to);[x,z]=to;link.step(x,z,true)
      }
      land()
    }
    let [dx,dz]=direction()
    if(path.length){
      while(path.length&&hypot(...worldDelta(x,z,...path[0]))<.24)path.shift()
      const obstacle=inspection.selected()?.stage==='walking'||group.target()?approachBlocked:blocked
      if(path.length&&!lineClear([x,z],path[0],obstacle)){
        let next=0,around:P[]|null=null
        while(next<Math.min(16,path.length)){
          if(!obstacle(...path[next]))around=detour([x,z],path[next],obstacle)
          if(around)break
          next++
        }
        if(!around){stop('path');notify('Нет прохода. Попробуйте обойти препятствие.')}
        else path.splice(0,next+1,...around)
      }
      if(path.length){
        ;[dx,dz]=pathHeading(x,z,path[0])
        if(following&&!drag)yaw+=wrap(atan2(dx,-dz)-yaw)*(1-Math.exp(-4.3*dt))
      }else{
        const arrived=following
        if(arrived)notify('Вы прибыли · '+selected.name)
        if(inspection.moving()){speed=0;inspection.arrive()}
        else if(group.target())speed=0
        else stop()
        if(arrived){
          const house=buildings.find(b=>b.placeId===selected.id||b.id===selected.id)
          turnTo=selected.id===citadelGoal.id?0:selected.id===portGoal.id?1.06:selected.id==='astohan-mirror-lake'?.41:house?atan2(house.x-x,z-house.z):undefined
          if(selected.id.startsWith('job-')){
            const job=link.jobs().find(j=>'job-'+j.id===selected.id)
            turnTo=job?.site?atan2(job.site.x-x,z-job.site.z):0
          }
        }
      }
    }
    if(turnTo!=null){
      yaw+=wrap(turnTo-yaw)*(1-Math.exp(-dt*3));theta=PI-yaw
      const targetTilt=selected.id===citadelGoal.id?-.11:selected.id===portGoal.id?-.09:selected.id.startsWith('job-')?.42:.21
      tilt+=(targetTilt-tilt)*(1-Math.exp(-dt*4))
      if(Math.abs(wrap(turnTo-yaw))<.003)turnTo=undefined
    }
    const l=hypot(dx,dz)
    const rate=town.inside(x,z)?2.7:following||held.has('ShiftLeft')||held.has('ShiftRight')?7.8:3.6
    speed+=(rate*(l>.001?1:0)-speed)*(1-Math.exp(-12*dt))
    const initial=travelled
    if(l>.001){
      const meters=min(speed*dt,path.length?l:1,link.remaining()),n=Math.ceil(meters/.16)
      for(let i=0;i<n;i++){
        const a=dx/l*meters/n,b=dz/l*meters/n
        if(!move(a,b)){
          const moved=(Math.abs(a)>.00001&&move(a,0))||(Math.abs(b)>.00001&&move(0,b))
          // Уступаем прохожему полшага, не проходим через него и не срезаем стены.
          if(!moved&&!path.length&&life.pedestrianAt(...worldOffset(x,z,a,b))){
            const side=life.avoid(x,z,a,b)
            if(side&&!move(...side))move(-side[0],-side[1])
          }
        }
      }
      theta+=wrap(atan2(dx,dz)-theta)*(1-Math.exp(-14*dt))
    }
    stalled=path.length&&travelled===initial&&link.canWalk()?stalled+dt:0
    if(stalled>=.35&&stalled-dt<.35&&path.length){
      const avoid=(u:number,v:number)=>(group.target()?approachBlocked(u,v):blocked(u,v))||town.doorBlocked(u,v,.34)
      const bypass=detour([x,z],path[0],avoid)
      if(bypass?.length)path.splice(0,1,...bypass)
    }
    if(stalled>1.8){stop('path');stalled=0;notify('Проход занят. Отойдите на шаг и повторите путь.')}
    const [wx,wz]=toWorld(x,z)
    walkPos.set(wx,heightAt(x,z)+floorHeight(x,z,floor)+(town.inside(x,z)?.065:0),wz)
    hero.root.position.copy(walkPos);hero.root.rotation.set(0,theta,0,'YXZ')
    hero.update(dt,dt>0?(travelled-initial)/dt:0)
  }
  const screenPoint=new T.Vector3(),fly=new T.Vector3()
  const labels:{left:number;right:number;top:number;bottom:number}[]=[]
  function mark(node:HTMLElement,u:number,v:number){
    if(node.hidden)return
    const [wx,wz]=toWorld(u,v)
    screenPoint.set(wx,heightAt(u,v)+3,wz).project(camera)
    const outside=screenPoint.z>1||Math.abs(screenPoint.x)>1.03||Math.abs(screenPoint.y)>1.03
    node.style.display=outside?'none':''
    if(outside)return
    const half=node.offsetWidth/2,h=node.offsetHeight
    const center=clamp((screenPoint.x+1)*innerWidth/2,half+6,innerWidth-half-6)
    const y=clamp((1-screenPoint.y)*innerHeight/2,70,innerHeight-35)
    let bottom=y
    if(node!==dot){
      // Поднимаем лишь подпись. Ромб остаётся над местом на ландшафте.
      bottom-=12
      const left=center-half,right=center+half
      for(const row of labels){
        if(left<row.right+5&&right>row.left-5&&bottom>row.top-5&&bottom-h<row.bottom+5)bottom=row.top-5
      }
      labels.push({left,right,top:bottom-h,bottom})
      labels.sort((a,b)=>b.bottom-a.bottom)
      node.style.setProperty('--pin-lift',y-bottom-6+'px')
    }
    node.style.left=center+'px'
    node.style.top=bottom+'px'
  }
  const skyColor=new T.Color(0xbacbd7),nightFog=new T.Color(0x3d5275),duskFog=new T.Color(0xe8a27a)
  const moonlight=new T.Color(0x9bbdff),sunset=new T.Color(0xffb664),coolSky=new T.Color(0xa6c0ff),warmSky=new T.Color(0xc3c5ed)
  const dayGround=new T.Color(0xd19b79),nightGround=new T.Color(0x928bb3)
  const atlasEye=new T.Vector3()
  let hudTime=0
  let lastBackdrop=0,shoulder=0,countTime=0
  let shadowTime=-Infinity,shadowX=NaN,shadowZ=NaN,shadowSpan=0
  function frame(now:number){
    // После прогрева первый rAF может иметь отметку раньше синхронного
    // стартового кадра. Камера и анимация не должны шагать назад.
    now=max(now,previous)
    if(conversation&&now-lastBackdrop<150){
      link.tick()
      requestAnimationFrame(frame)
      return
    }
    lastBackdrop=now
    const dt=min(.08,(now-previous)/1000);previous=now
    if(document.hidden){requestAnimationFrame(frame);return}
    battle.beforePose()
    caster.beforePose()
    const combat=link.combat()
    const restoring=!!combat&&!seenSession
    if(link.session())seenSession=true
    if(threatHeld&&(!combat||link.overlay()||isOverlayOpen()))releaseThreat()
    if(link.overlay())drag=undefined
    if(observedItems!==link.droppedItems()){
      observedItems=link.droppedItems()
      streetItems.sync(combat?[]:observedItems.filter(item=>item.world),item=>{
        const {x:u,z:v,floor:level}=item.world!
        const [wx,wz]=toWorld(u,v)
        return new T.Vector3(wx,heightAt(u,v)+floorHeight(u,v,level===1?1:0),wz)
      })
      streetItems.update(now,false)
    }
    const observed=link.scouts()
    if(observedScouts!==observed){
      observedScouts=observed
      streetScouts.sync(combat?[]:observed.filter(s=>s.world),s=>{
        const {x:u,z:v,floor:level}=s.world!
        const [wx,wz]=toWorld(u,v)
        return new T.Vector3(wx,heightAt(u,v)+floorHeight(u,v,level===1?1:0),wz)
      },1.524)
    }
    streetScouts.update(dt)
    if(fighting!==combat){
      const entering=!fighting&&combat
      const priorView={yaw,tilt,range}
      if(entering){
        oldCamera={range,tilt,yaw,altitude}
        if(restoring||!combat.street){range=8.5;tilt=.45;altitude=28}
      }
      if(!combat&&fighting){
        openingView=undefined
        bird(false);lift=0
        range=oldCamera.range;tilt=oldCamera.tilt;yaw=oldCamera.yaw;altitude=oldCamera.altitude
      }
      battle.sync(combat)
      const focus=battle.focus()
      if(entering&&combat.street&&!restoring){
        const heading=focus?atan2(focus.x-hero.root.position.x,hero.root.position.z-focus.z):yaw
        openingView=streetCamera(priorView,{yaw:heading,range:8.5,tilt:.45},
          aimAspect??(now-resizedAt<350?previousAspect:camera.aspect))
        aimAspect=undefined
        if(high||drag)openingView.manual()
        battlePan=undefined
      }else if(!openingView&&combat&&focus&&(entering||(!link.overlay()&&combat.selectedId!==fighting?.selectedId))){
        yaw=atan2(focus.x-hero.root.position.x,hero.root.position.z-focus.z)
        angle=yaw
      }
      // Место стычки остаётся под ногами героя. Меняется только ракурс.
      if(!restoring&&!openingView&&(entering||!combat&&fighting)&&elapsed>.1&&link.roads().some(e=>
          e.kind==='forest'&&hypot(...worldDelta(x,z,e.site.x,e.site.z))<32)){
        battlePan={yaw,tilt,range,left:.48}
        ;({yaw,tilt,range}=priorView)
      }else if(combat?.selectedId!==fighting?.selectedId)battlePan=undefined
      fighting=combat
      document.body.classList.toggle('in-battle',!!combat)
      field.dataset.combat=String(!!combat)
    }
    const opening=openingView?.update(dt,effects.length>0||caster.presenting(),camera.aspect)
    if(opening?.view){
      ;({yaw,tilt,range}=opening.view)
      angle=yaw
    }
    if(opening?.t===1)openingView=undefined
    const battleBlend=opening?.t??(combat?1:0)
    camera.zoom=opening?.zoom??1
    if(battlePan){
      if(drag||held.size||high)battlePan=undefined
      else{
        const t=min(1,dt/battlePan.left)
        yaw+=wrap(battlePan.yaw-yaw)*t
        range+=(battlePan.range-range)*t
        tilt+=(battlePan.tilt-tilt)*t
        battlePan.left-=dt
        if(battlePan.left<=0)battlePan=undefined
      }
    }
    if(inspection.open()&&(combat||ctrl||isOverlayOpen()||high||link.overlay()||link.locked()||link.draining))stop()
    const blockedHUD=isOverlayOpen()
    if(aimingJump&&(combat||ctrl||blockedHUD||link.overlay()||link.locked()||high||!link.canJump()))cancelJumpAim()
    if(inParty&&blockedHUD!==obscured){
      obscured=blockedHUD
      if(obscured){caster.cancel();if(weapon?.armed)cancelWeapon()}
      link.fieldOverlay(obscured,overview)
    }
    turns.update(crossing||!!combat||link.locked()||overview||reading||jobs.open())
    if(speed>0)aimAspect=undefined
    if(group.target()){
      const next=group.tick(companionFrame(),now)
      if(next)path=next
      if(!group.target()){
        speed=0
        const failure=group.interruption()
        link.followChanged(undefined,failure)
        if(failure)notify(followMessages[failure.reason])
      }
    }
    if(link.turns()&&link.remaining()<=.001)stop()
    if(jump&&link.locked()){land();stop();held.clear();updateWalker(0)}
    updateFields(x,z)
    const passenger=updateMittlaydRiver(x,z,dt)
    field.dataset.ferry=passenger?.stage??(crossing?'confirming':'')
    if(passenger){
      const {stage,position}=passenger
      if(stage==='boarding'&&!drag){
        const pan=1-Math.exp(-dt*1.6)
        yaw+=wrap(ferryYaw-yaw)*pan
        tilt+=(.29-tilt)*pan
      }
      const walking=stage==='boarding'||stage==='landing'
      const dx=position.x-walkPos.x,dz=position.z-walkPos.z
      speed=walking&&dt>0?hypot(dx,dz)/dt:0
      if(hypot(dx,dz)>.001)theta+=wrap(atan2(dx,dz)-theta)*(1-Math.exp(-dt*12))
      ;[x,z]=toAtlas(position.x,position.z)
      walkPos.copy(position)
      hero.root.position.copy(position);hero.root.rotation.set(0,theta,0,'YXZ')
      hero.update(dt,speed)
      if(stage==='done'){
        crossing=false;stop();held.clear()
        if(hauling){
          const bank=haulDestination(hauling)
          const walk=footGoal(bank,link.errands()['last-milling'],!inParty)
          select(walk??landing[bank])
          notify(landing[bank].name+(walk?' · '+routeKey()+' — '+walk.name:' · E — груз и рейсы'))
        }else notify('Паром пришвартован. Вы на другом берегу.')
        hauling=undefined
      }
    }else if(!crossing&&(jump||!jobs.open()&&!graphics.open&&!guide.open&&!reading&&!overview&&zooming<.015)&&link.canWalk())updateWalker(dt)
    else hero.update(dt,0)
    if(combat){
      actors.update(dt,0,floor,'battle')
      battle.update(dt)
      walkPos.copy(hero.root.position)
      ;[x,z]=toAtlas(walkPos.x,walkPos.z)
    }
    elapsed+=dt
    link.tick()
    animateTerrain(elapsed,overview||zooming>.4,max(rangeSettings.distance,quality.vegetationRange,quality.grassRange))
    zooming=clamp(zooming+(overview?1:-1)*dt*1.18,0,1)
    const blend=zooming*zooming*(3-2*zooming)
    const inside=town.inside(x,z)
    const rest=seatView?T.MathUtils.smoothstep(elapsed-sitStart,0,.68):0
    if(seatView&&elapsed-sitStart<.76&&!drag){
      yaw+=wrap(1.21-seatView.yaw-yaw)*(1-Math.exp(-7*dt))
      tilt+=(.31-tilt)*(1-Math.exp(-7*dt))
      range+=(3.35-range)*(1-Math.exp(-7*dt))
    }
    const cx=seatView?T.MathUtils.lerp(walkPos.x,seatView.x,rest):walkPos.x
    const cz=seatView?T.MathUtils.lerp(walkPos.z,seatView.z,rest):walkPos.z
    const h=combat?walkPos.y+1.48-.48*battleBlend:seatView?T.MathUtils.lerp(walkPos.y+1.48,seatView.y+.45,rest):walkPos.y+1.48
    // Улики небольшие, а камера за спиной может оказаться в соседней кроне.
    // Возвращаем выбранный игроком масштаб по мере удаления от места заказа.
    let wanted=inside?min(range,3.8):range
    if(battleBlend<1&&!inside)for(const job of link.jobs()){
      if(!job.site)continue
      const d=hypot(...worldDelta(x,z,job.site.x,job.site.z))
      wanted=T.MathUtils.lerp(min(wanted,3.35+max(0,d-2.6)),wanted,battleBlend)
    }
    if(crossing)wanted=max(wanted,4.6)
    const outdoorBattle=!!combat&&!inside&&!floor&&battleBlend>0
    let gap=wanted
    for(let i=.18;!passenger&&i<wanted;i+=.15){
      const [u,v]=toAtlas(cx-sin(yaw)*cos(tilt)*i,cz+cos(yaw)*cos(tilt)*i)
      const elevation=h+sin(tilt)*i-heightAt(u,v)
      if(innerWall(u,v,.1)||(inside&&!floor&&life.furnitureInView(inside.id,u,v,elevation,.14))||(!outdoorBattle&&(elevation<.19||i>.6&&elevation<5&&forest.blocked(u,v)))||(!inside&&town.inside(u,v)&&elevation<12)||((town.blocked(u,v,.09)||town.doorBlocked(u,v,.14))&&elevation<8)){
        gap=max(.24,i-.25);break
      }
    }
    cameraDist=battleDistance(gap,cameraDist,dt,restoring)
    hero.root.visible=!conversation&&(cameraDist>1.12||blend>.2)
    eye.set(cx-sin(yaw)*cos(tilt)*cameraDist,h+sin(tilt)*cameraDist,cz+cos(yaw)*cos(tilt)*cameraDist)
    aim.set(cx+sin(yaw)*1.5,h-sin(tilt)*1.5,cz-cos(yaw)*1.5)
    if(outdoorBattle){
      eye.y=T.MathUtils.lerp(eye.y,battleEyeHeight(h,tilt,cameraDist,d=>heightAt(...toAtlas(cx-sin(yaw)*d,cz+cos(yaw)*d))),battleBlend)
      // Оставляем место над целью для ленты инициативы.
      aim.y+=battleBlend*min(1.15,cameraDist*.14)*T.MathUtils.smoothstep(tilt,.12,.45)
    }
    // Смотрим над правым плечом. В проёме сдвиг ограничивают обе стены и створка.
    const side=(1-battleBlend)*(inside?.83:1.04)*(1-rest)
    let offset=side*(1-T.MathUtils.smoothstep(tilt,.25,.85))*T.MathUtils.smoothstep(cameraDist,1.15,2.8)
    for(let d=.12;d<offset+.12;d+=.12){
      const [u,v]=toAtlas(eye.x+cos(yaw)*d,eye.z+sin(yaw)*d)
      if(innerWall(u,v,.17)||forest.blocked(u,v)||town.blocked(u,v,.17)||town.doorBlocked(u,v,.19)||(!inside&&town.inside(u,v))){
        offset=max(0,d-.18);break
      }
    }
    shoulder=min(offset,shoulder+(offset-shoulder)*(1-Math.exp(-5*dt)))
    eye.x+=cos(yaw)*shoulder;eye.z+=sin(yaw)*shoulder
    aim.x+=cos(yaw)*shoulder*.52;aim.z+=sin(yaw)*shoulder*.52
    eye.y+=shoulder*(inside?.64:.52)
    lift=clamp(lift+(high?1:-1)*dt*1.52,0,1)
    const rise=lift*lift*(3-2*lift)
    if(rise>0){
      eye.lerp(fly.set(walkPos.x-sin(angle)*altitude*cos(pitch),h+altitude*sin(pitch),walkPos.z+cos(angle)*altitude*cos(pitch)),rise)
      aim.lerp(walkPos,rise)
    }
    skyAim.set(worldWidth/2+panX,0,atlasCenter+panZ)
    camera.position.copy(eye).lerp(atlasEye.set(skyAim.x,skyEye.y/scale,skyAim.z+(skyEye.z-atlasCenter)/scale),blend)
    sky.material.uniforms.wide.value=clamp((blend-.34)*2.5,0,1)
    trail.visible=blend>.92
    trailMaterial.opacity=clamp((blend-.92)*10,0,.8)
    aim.lerp(skyAim,blend);camera.lookAt(aim)
    camera.near=blend>.6?2:.075
    const horizon=rangeSettings.distance
    const landscapeRange=max(horizon,quality.vegetationRange,quality.grassRange)
    camera.far=landscapeRange+rise*altitude+blend*Math.max(4200,skyEye.length()+1950)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    sky.position.copy(camera.position);sky.material.uniforms.t.value=elapsed
    const rim=min(walkPos.x,walkPos.z,worldWidth-walkPos.x,worldDepth-walkPos.z)
    const haze=1-T.MathUtils.smoothstep(rim,90,330)
    const air=hazeRange(rise,altitude,blend,landscapeRange,haze)
    airStart.value=fog.near=air.start
    airEnd.value=fog.far=air.end
    clock.advance(dt,elapsed,link.minutes())
    positionSun(clock.hour(),dt)
    const night=nightLight.value,amber=amberLight.value
    fog.color.copy(skyColor).lerp(duskFog,amber).lerp(nightFog,night)
    key.color.setHex(0xffe2b2).lerp(sunset,amber).lerp(moonlight,night)
    key.intensity=2.65-1.67*night+.62*amber
    fill.color.setHex(0xdce9ff).lerp(warmSky,amber).lerp(coolSky,night)
    fill.groundColor.copy(dayGround).lerp(nightGround,night)
    fill.intensity=1.39-(inside ? .22 : .59)*night-.23*amber
    const facing=sin(yaw)*sunVector.x-cos(yaw)*sunVector.z
    const backlight=T.MathUtils.smoothstep(facing,.15,.78)
    bounce.position.copy(camera.position)
    bounce.position.y+=1.3
    bounce.color.setHex(0xfde5c5).lerp(coolSky,night)
    bounce.intensity=(1-rise)*(1-blend)*min(56,1+cameraDist*cameraDist)*(.46+.76*backlight)*(1-.66*night)*(inside ? .26 : 1)
    weather.update(dt,link.weather(),camera.position,!!inside,Math.max(rise,blend),night)
    if(field.dataset.weather!==weather.mode())field.dataset.weather=weather.mode()
    airColor.value.copy(fog.color)
    airStart.value=fog.near
    airEnd.value=fog.far
    torches(x,z,elapsed,(night+.24*amber)*(1-blend))
    const span=35+rise*min(110,altitude*.82)
    const sunCam=key.shadow.camera
    if(sunCam.right!==span){
      Object.assign(sunCam,{left:-span,right:span,top:span,bottom:-span,far:170+rise*250})
      sunCam.updateProjectionMatrix()
    }
    const reach=1+rise*1.7
    key.target.position.set(Math.round(walkPos.x),walkPos.y,Math.round(walkPos.z))
    key.position.copy(key.target.position).addScaledVector(sunVector,75*reach)
    // С высоты перемещение жителя за 50 мс меньше пикселя. После
    // перемещения источника или смены масштаба обновляем тени сразу.
    const overhead=rise>.98&&altitude>=65&&blend===0
    renderer.shadowMap.autoUpdate=false
    if(blend<.3&&quality.shadows&&(now-shadowTime>=(overhead?50:15)||shadowSpan!==span||
        shadowX!==key.position.x||shadowZ!==key.position.z)){
      shadowTime=now;shadowSpan=span;shadowX=key.position.x;shadowZ=key.position.z
      renderer.shadowMap.needsUpdate=true
    }
    const detail=rangeSettings.detail
    const scenery=detail*(horizon===180?1:1.28)
    const approach=inspection.selected()
    const waitingAt=approach?.target.kind==='door'&&approach.stage!=='entering'?approach.target.id:undefined
    town.update(x,z,dt,camera.position,blend>.18,scenery,horizon,link.admitted(),waitingAt)
    innFloor(x,z,floor,camera.position,blend>.18)
    serviceDoors.update(x,z,dt,blend>.18||floor===1)
    const campfire=jobSites.update(link.jobs(),x,z,dt,combat)
    const caravan=roadEvents.update(x,z,dt,elapsed)
    if(sound){
      const quiet=Boolean(conversation || reading || overview || high || guide.open || graphics.open || document.body.dataset.speaking)
      hero.sound.update(x,z,yaw,inside,quiet,{caravan,fire:inside?life.hearthAt(inside.id):campfire,upstairs:!!floor})
    }
    const minute=clock.minuteOfDay(link.minutes())
    life.update(x,z,dt,rise>.45&&blend<.18,blend>.18?.65:scenery,camera,link.admitted(),minute,inParty?link.serverTime():undefined,link.residentTime)
    streetSight(now,!combat && actors.crouched() && blend<.18,life,x,z,minute<300||minute>=1320)
    forest.update(x,z,elapsed,blend>.15,detail,quality.density,horizon,camera,quality.vegetationRange,quality.vegetationAA,quality.grassRange,quality.bladeRange,outdoorBattle&&rise<.5)
    motes(x,z,elapsed,!!inside||blend>.015||rise>.05||weather.raining())
    signs(x,z,blend>.18||!!inside,camera.position,minute)
    if(!combat)actors.update(dt,reading||overview?0:speed,floor,jump||seated?'airborne':'ground')
    if(marked){
      if(marked.end<now||marked.floor!==floor||combat){marked=undefined;marker.hidden=true}
      else{
        const [u,v]=toWorld(marked.x,marked.z)
        projection.set(u,heightAt(marked.x,marked.z)+floorHeight(marked.x,marked.z,floor)+.15,v).project(camera)
        marker.hidden=blockedHUD||Math.abs(projection.z)>1||Math.abs(projection.x)>1||Math.abs(projection.y)>1
        marker.style.left=(projection.x+1)*50+'%'
        marker.style.top=(1-projection.y)*50+'%'
      }
    }
    // После battle.sync доступны корни новых фигур, в том числе у спутников.
    if(effects.length){
      for(const effect of effects){
        caster.play(effect)
        if(effect.actorId===link.session()?.actor)aimAspect=undefined
      }
      effects.length=0
    }
    if(scorches){caster.restore(scorches);scorches=undefined}
    caster.update(dt,{floor,allies:fieldAim?link.heroes().filter(p=>p.id!==link.session()?.actor):[]})
    radar.update({x,z,yaw,combat,allies:combat?[]:actors.visiblePositions(),
      hidden:!!(overview||reading||conversation||guide.open||graphics.open||jobs.open()||crossing||
        inParty&&(!link.session()||link.overlay()||link.locked()&&!combat)),restAvailable:!link.turns()})
    if(reading||overview||isStair(x,z)){speakers=[];speechTick=0}
    else if(now>speechTick){speakers=life.speakers(x,z);speechTick=now+165}
    const showNames=inspection.update(camera,held.has('AltLeft')||held.has('AltRight'),now)
    chatter(dt,camera,showNames||high?speakers.filter(p=>p.alarm):speakers)
    if(seated)seated(elapsed-sitStart,()=>occlusion.render(quality.occlusion,blend>.6))
    else occlusion.render(quality.occlusion,blend>.6)
    if(quality.fps){
      if(!started)started=now
      else frames++
      if(now-started>=650){
        label('fps',Math.round(1000*frames/(now-started))+' FPS · '+((now-started)/frames).toFixed(1)+' мс')
        started=now;frames=0
      }
    }
    if(overview){
      atlasIndex.update(!link.locked(),places,known,selected,x,z,link.cityPlan(selected.id))
      labels.length=0
      for(const {node,p} of pins){
        mark(node,p.x,p.z)
        node.classList.toggle('chosen',p===selected)
      }
      roadEvents.mark(mark,selected)
      mark(dot,x,z)
    }
    if(now>noticeEnd&&!el('toast').hidden)el('toast').hidden=true
    const here=places.find(p=>hypot(x-p.x,z-p.z)<p.radius+5)
    const atHaul=haulBankAt(x,z)
    const atFerry=crossing||Object.values(docks).some(bank=>Math.hypot(x-bank.x,z-bank.z)<14)
    const ford=Math.hypot(x-612,z-985)<26
    const area=atFerry?'Переправа Митглайда':isStair(x,z)?'Лестница «Медного якоря»':floor?innRoom.name:inside?.name??(ford?'Ивовый Брод':upperWard(x,z)?'Штормберг':harborAt(x,z)?'Причал Штормберга':here?.name)??(bridgeAt(x,z)?'Переправа':roadDistance(x,z)<4?'Королевский тракт':'Открытая местность')
    label('region',overview?'Валедор':inside&&ford?'Ивовый Брод':inside&&here?here.name:quarter(x,z)??'Асстоханские равнины')
    const closed=inside?.placeId==='astohan-stormberg'&&['shop','forge'].includes(inside.kind)&&!shopOpen(inside,minute)
    label('area',overview?'Асстоханские равнины':hauling?'Грузовой рейс':atHaul?landing[atHaul].name:closed?area+' · Закрыто до 08:00':area)
    options=isStair(x,z)?[]:life.interactions(x,z).filter(target=>!target.seat||nearestSeat(target.seat,x,z))
    const pier=updateMittlaydRiver.nearby(x,z)
    if(pier&&!inside)options.unshift(pier)
    const station=stationAt(x,z,link.errands()['last-milling'])
    if(station&&!inside)options.unshift(station)
    const site=jobs.nearby(x,z)
    if(site&&!inside)options.unshift(site)
    if(!inside&&!link.locked()){
      const encounter=roadEvents.nearby(x,z,(event,heading)=>{
        if(inspection.open()||overview||drag||held.size||path.length&&!following)return
        if(following)notify(event.title+' · E — осмотреться · '+routeKey()+' — идти дальше')
        stop();turnTo=heading
      })
      if(encounter)options.unshift(encounter)
    }
    if(focus&&!options.includes(focus))focus=undefined
    const relevant=options.find(p=>p.speaker&&link.forResident(p.speaker.id))
    nearby=focus??(inParty?options.find(option=>option.chestId):undefined)??relevant??options[0]
    if(here&&!known.has(here.id)){
      known.add(here.id)
      for(const pin of pins)if(pin.p===here)pin.node.hidden=false
      notify('На карте отмечено место · '+here.name)
    }
    el('atlas').hidden=el('controls').hidden=el('meter').hidden=link.locked()
    el('high').hidden=crossing||!combat&&(overview||!!inside||reading||link.locked())
    const atDoor=!link.admitted()&&Math.abs(x-1004)<2.7&&z>=121&&z<126
    const casting=caster.active()||!weaponHint.hidden
    el('hint').hidden=inspection.open()||openingChest||link.overlay()||casting||crossing||overview||(!nearby&&!atDoor)||reading||link.locked()
    if(atDoor&&!nearby)label('hint','Вход по разрешению · обратитесь к Берну или Инге')
    if(nearby){
      const quest=nearby.speaker&&link.forResident(nearby.speaker.id)
      label('hint','E · '+(quest?'Поручение':nearby.mill?stoneAction(link):nearby.action)+' · '+nearby.name+(options.length>1?'   ·   '+(inParty?'Q':'Tab')+' — сменить цель':''))
    }
    if(seated&&!casting){el('hint').hidden=false;label('hint','E · Встать')}
    if(now>=countTime){
      const stats=life.crowdStats()
      field.dataset.minute=String(minute)
      field.dataset.night=night.toFixed(2)
      field.dataset.crowd=String(stats.visible)
      field.dataset.walking=String(stats.walking)
      countTime=now+500
    }
    const [targetX,targetZ]=worldDelta(x,z,selected.x,selected.z)
    const d=hypot(targetX,targetZ)
    label('distance',d<4?'На месте':Math.round(d)+' м по прямой')
    el('target').hidden=inspection.open()||openingChest||link.overlay()||casting||crossing||link.locked()||reading||!!inside&&!overview||(!overview&&d<4)
    label('follow',following?'Остановиться':routeKey()+' · Идти по дороге')
    label('meter',overview?'Колесо · Масштаб   /   Мышь · Сдвиг':Math.round(travelled)+' м пройдено')
    if(!overview&&now>=hudTime){
      hudTime=now+33
      const bearing=atan2(targetX,-targetZ)
      el('needle').style.left=clamp(50+wrap(bearing-yaw)*180/PI*.77,4,96)+'%'
      for(const [i,t] of ticks.entries()){
        const p=50+wrap(i*PI/18-yaw)*180/PI*.77
        t.style.display=p>=0&&p<=100?'':'none'
        if(p>=0&&p<=100)t.style.left=p+'%'
      }
    }
    if(combat){
      field.dataset.cameraRange=cameraDist.toFixed(2)
      field.dataset.cameraClearance=(camera.position.y-heightAt(...toAtlas(camera.position.x,camera.position.z))).toFixed(2)
      field.dataset.heroVisible=String(hero.root.visible)
    }
    field.dataset.venue=link.venue()??''
    field.dataset.admitted=String(link.admitted())
    field.dataset.floor=String(floor);field.dataset.height=floorHeight(x,z,floor).toFixed(2)
    field.dataset.area=area;field.dataset.x=x.toFixed(2);field.dataset.z=z.toFixed(2)
    field.dataset.inside=inside?.id??'';field.dataset.mode=overview?'overview':following?'travel':'walk'
    requestAnimationFrame(frame)
  }
  const route=inParty?null:new URLSearchParams(location.search).get('route')
  // В партии стартовая точка приходит только от сервера.
  if(!inParty){
    const view=new URLSearchParams(location.search).get('view')
    if(view==='meadow'){x=1104;z=334;yaw=1.36;tilt=.22;range=cameraDist=4.7;theta=PI-yaw}
    if(view==='grove'){x=1104;z=330;yaw=-1.1086;tilt=-.107;theta=PI-yaw}
    if(view==='hall'){x=1104;z=196.3;yaw=0;theta=PI;tilt=-.09;range=cameraDist=2.85}
    if(view==='kitchen'){x=1125;z=214.15;yaw=PI/2;theta=PI-yaw;tilt=.20;range=cameraDist=2.3}
    if(view==='rooms'){x=1128.55;z=211;floor=1;yaw=-PI/2;theta=PI-yaw;tilt=.12;range=cameraDist=1.5}
    if(view==='board'){x=1109.9;z=204.3;yaw=1.57;theta=PI-yaw;tilt=.1;range=cameraDist=3.3}
    if(view==='mittlayd'){x=1064;z=755;yaw=0;tilt=.1;range=cameraDist=5.1;theta=PI-yaw}
    if(view==='inn-mitt'){x=1064;z=739;yaw=0;tilt=.14;range=cameraDist=2.8;theta=PI-yaw}
    if(view==='mill'){x=1042.732;z=744.379;yaw=-1.38;tilt=.21;range=cameraDist=2.85;theta=PI-yaw}
    if(view==='river'){x=1045.4;z=672.7;yaw=-.205;tilt=.14;range=cameraDist=5;theta=PI-yaw}
    if(view==='haul'){x=haulDocks.upstream.x;z=haulDocks.upstream.z;yaw=-.34;tilt=.17;range=cameraDist=5;theta=PI-yaw;selected=haulGoal}
    if(view==='portage'){x=haulDocks.portage.x;z=haulDocks.portage.z;yaw=-1.24;tilt=.17;range=cameraDist=5;theta=PI-yaw;selected=landing.portage}
    if(view==='market-mitt'){x=1069.24;z=750;yaw=0;tilt=.2;range=cameraDist=3.1;theta=PI-yaw}
    if(['mittlayd','inn-mitt','mill','river','market-mitt'].includes(view??''))selected=places.find(p=>p.id==='astohan-mittlayd')!
    if(view==='inn'){x=1122.23;z=212.07;yaw=PI/2;tilt=.25;theta=PI-yaw;range=cameraDist=3.75}
    if(view==='forge'){x=1082.1;z=237.2;yaw=.32;tilt=.29;theta=PI-yaw;range=cameraDist=2.7}
    if(view==='docks'){x=1213.8;z=158;yaw=-2.71;tilt=.23;theta=PI-yaw;range=cameraDist=3.55}
    if(view==='wharf'){x=1200;z=216;yaw=1.62;tilt=.17;theta=PI-yaw;range=cameraDist=4.4}
    if(view==='market'){x=1149;z=218.6;yaw=-.48;tilt=.09;theta=PI-yaw;range=cameraDist=5}
    if(view==='square'){x=1104;z=208;range=cameraDist=5;tilt=.13}
  }
  select(route==='citadel'?citadelGoal:route==='port'?portGoal:selected);updateWalker(0)
  if(inParty){
    el('weather-guide').hidden=true
    el('party-keys').hidden=false
    el('preview-keys').hidden=true
    el('before').hidden=true
    label('saveGuide','Положение героя и покупки сохраняются в партии. Для возвращения нажмите «К карте».')
  }
  el('oldGuide').hidden=el('before').hidden
  clock.advance(0,0,link.minutes())
  positionSun(clock.hour(),0)
  torches(x,z,0,1)
  warmCity(renderer,scene,camera,town,life,forest,x,z,quality,rangeSettings,link.admitted(),clock.minuteOfDay(link.minutes()))
  previous=performance.now()
  el('loading').hidden=true;field.focus();frame(performance.now())
}
window.addEventListener('error',e=>fail(e.message))
start().catch(fail)
