import {streetReactions, type Bystander, type StreetImpact} from './street-reactions'
import type {BattleEvent, GameState, WorldSpellPoint} from '../../src/types'
import type {WorldCombat} from '../../src/open-world-combat'
import { patrol, patrolStep, type PatrolTime } from './resident-patrol'
import { toAtlas, toWorld } from './world-space'
import { willowActivity, willowGreetings, willowOutfit } from './willow-rooms'
import { withMarketGoods } from './mittlayd-market'
import { breadOutcome, mittlaydAttention, mittlaydCall, mittlaydExchanges, mittlaydGreetings, mittlaydStreetActivity, mittlaydWorking, type BreadOrder } from './mittlayd-life'
import { innRoom, furnishInnFloor, blocked as innBlocked, wallBlocked as innWall } from './inn-floor'
import { attachTownHall } from './town-hall'
import { warehouseRooms, furnishWarehouse } from './warehouse-room'
import { available, routine, changeShift, commute, resetDoors, eveningCast, type Scheduled } from './resident-schedule'
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { astohanNpcStyle } from '../../src/astohan-npc-figures'
import { residentGait } from '../../src/resident-wardrobe'
import { validateEquipmentModelManifest } from '../../src/equipment-models'
import { bindActivity, residentActivity, type Activity } from './resident-activities'
import {residentActor} from './resident-actor'
import {citadelRoom, furnishCitadel} from './citadel-room'
import { crowdLod } from './crowd-lod'
import { citadelYard } from './citadel-yard'
import { citadelPost, passersBy, streetOutfit } from './street-residents'
import {applySurface} from './prop-surface'
import * as T from 'three'
import { refinedPropUrl } from './city-props'
import { propBatches } from './prop-batches'
import { worldLoader } from './world-loader'
import { actorClipInfo, createActorModel, createProceduralActorModel, loadActorModelManifest, type ActorModel } from '../../src/actor-models'
import { blocked, buildings, inside } from './buildings'
import { heightAt } from './terrain'
import { harborPost, harborCast } from './harbor-life'
import { furnish, type Interaction, type Prop, type Resident } from './interiors-layout'
import { exitsRelocated, streets, streetCast, walkStreet } from './interiors-streets'

const loader = worldLoader()
const library = new Map<string, Promise<T.Group>>()
async function model(key: string) {
  if (key==='light-hammer') {
    const catalog=validateEquipmentModelManifest(await (await fetch('/assets/models/equipment/manifest.json')).json())
    const tool=catalog.models.find(entry=>entry.key===key)
    if (!tool) throw new Error('В каталоге нет рабочего молотка')
    // Начало координат этой модели уже совпадает с хватом кисти.
    return (await loader.loadAsync(tool.url)).scene
  }
  const folder = /^(sk_|detail_|extra_|kenney_|map_table|fishing_crates|fruit_cart)/.test(key) ? 'styles/stylized/props' : 'models/environment/quaternius'
  const { scene, animations } = await loader.loadAsync(refinedPropUrl(key) ?? '/assets/' + folder + '/' + key + '.glb')
  const box = new T.Box3().setFromObject(scene)
  const size = box.getSize(new T.Vector3())
  const center = box.getCenter(new T.Vector3())
  scene.position.sub(center.setY(box.min.y))
  scene.traverse(n => {
    if (!(n instanceof T.Mesh)) return
    n.receiveShadow=true
    for(const mat of Array.isArray(n.material)?n.material:[n.material]) applySurface(mat)
  })
  const normalized = new T.Group()
  normalized.add(scene)
  normalized.animations = animations
  normalized.scale.set(1 / size.x, 1 / size.y, 1 / size.z)
  return normalized
}

function cachedModel(key: string) {
  if (!library.has(key)) library.set(key, model(key))
  return library.get(key)!
}

// Стена кухни тоньше шага героя. Проверяем весь отрезок до собеседника
// или предмета, оставляя открытыми проёмы с перемычками над головой.
function screened(props:Prop[],x:number,z:number,target:{x:number,z:number}) {
  const dx=target.x-x,dz=target.z-z
  for(const p of props) {
    if(p===target || p.y>.3 || p.h<1.6) continue
    const rx=(p.turn%2?p.d:p.w)/2,rz=(p.turn%2?p.w:p.d)/2
    const u=p.x-x,v=p.z-z
    if(Math.abs(u-dx/2)>rx+Math.abs(dx/2) || Math.abs(v-dz/2)>rz+Math.abs(dz/2))continue
    if(Math.abs(u*dz-v*dx)<=rx*Math.abs(dz)+rz*Math.abs(dx))return true
  }
  return false
}

function behindInnWall(x:number,z:number,u:number,v:number) {
  const count=Math.ceil(Math.hypot(u-x,v-z)/.08)
  for(let i=1;i<count;i++)if(innWall(x+(u-x)*i/count,z+(v-z)*i/count,1,0))return true
  return false
}

type Highlight = {x:number; y:number; z:number; name:string; kind:'npc'|'prop'; id?:string}
type Figure = T.Group & Pick<ActorModel,'setPose'|'update'>
type Person = Scheduled & { patrol?:ReturnType<typeof patrol>; greetedAt?:number; activity?:Activity; pose?:ReturnType<typeof bindActivity>; key:string; shadowCasters?: T.Object3D[]; actor?: Figure; active?: boolean; offset: number; walking?: boolean; elapsed?: number }
export async function createInteriors(scene: T.Scene, renderer?: T.WebGLRenderer, getFloor:()=>0|1=()=>0, getBread:()=>BreadOrder|undefined=()=>undefined, occlusion=true) {
  const manifest = await loadActorModelManifest()
  const lots = streets()
  let openChestId: string | undefined
  const lids: Array<{id:string, action:T.AnimationAction}> = []
  const batches = propBatches(scene,cachedModel)
  const pv = new T.Matrix4(), view = new T.Frustum(), shade = new T.Frustum()
  const actorBounds = new T.Sphere(new T.Vector3(),1.42)
  const groundInn=buildings.find(b=>b.id==='astohan-stormberg-tavern-3')
  const rooms = [...buildings, harborPost, citadelPost, citadelRoom, ...warehouseRooms, innRoom].map((b, index) => {
    const warehouse = 'model' in b && warehouseRooms.includes(b)
    const { props, cast } = b===innRoom ? furnishInnFloor()
      : b===citadelRoom ? furnishCitadel()
      : warehouse ? furnishWarehouse(b)
      : 'model' in b ? furnish(b)
      : { props: [], cast: b === citadelPost ? passersBy(citadelPost) : harborCast() }
    const group = new T.Group()
    const [wx,wz]=toWorld(b.x,b.z)
    group.position.set(wx,b.y,wz)
    group.rotation.y = b.yaw
    group.name = b.name
    group.userData.market = b.placeId === 'astohan-stormberg'
    group.visible = false
    for (const prop of props) if (prop.key === 'chest_wood') {
      prop.info = { name: prop.info?.name ?? 'Запертый сундук', action: 'Осмотреть',
        text: [prop.info?.text, 'Сундук заперт.'].filter(Boolean).join(' ') }
    }
    const street = b === citadelPost ? citadelYard(b, heightAt) : lots[index] ?? []
    // Скелет с авторской анимацией крышки нельзя запечь в общую статическую сетку.
    for (const p of street) {
      const id = p.info?.chestId
      if (!id) continue
      void cachedModel(p.key).then(source => {
        const chest = clone(source)
        chest.position.set(p.x,p.y,p.z)
        chest.rotation.y = Math.PI*p.turn/2
        chest.scale.multiply(new T.Vector3(p.w,p.h,p.d))
        chest.traverse(node => { if (node instanceof T.Mesh) node.castShadow = true })
        group.add(chest)
        const clip = T.AnimationClip.findByName(source.animations,'Chest_Open')
        if (!clip) return
        const action = new T.AnimationMixer(chest).clipAction(clip)
        action.setLoop(T.LoopOnce,1).play()
        action.clampWhenFinished = true
        action.paused = true
        lids.push({id,action})
      })
    }
    if (b!==innRoom && !warehouse && b!==citadelRoom && 'model' in b && b.placeId === 'astohan-stormberg') cast.push(...streetCast(b))
    if (b!==innRoom) cast.push(...eveningCast(b,cast))
    const people: Person[] = cast.map((p, i) => ({
      shift: routine(b,p,i), patrol: patrol(b,p,i),
      activity: b.placeId==='astohan-willow-ford' ? willowActivity(p)
        : b.placeId==='astohan-mittlayd' && p.outside ? mittlaydStreetActivity(p) : residentActivity(b,p,props,i),
      ...p, key: '', phase: index * 2.4 + i * 3.13, offset: (index*.618034 + i*.414214)%1,
      info: { ...p.info, speaker: { id: b.id+'-resident-'+i, role: p.role, outfit:b.placeId==='astohan-willow-ford' ? willowOutfit(p) : streetOutfit(p), building:b.name, location:b.placeId, outside:p.outside } },
    }))
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw)
    return { b, group, furniture:batches.prepare(props,group,false), yard:batches.prepare(withMarketGoods(b, street.filter(p=>!p.info?.chestId)),group,true), props, people, c, s, street, reach: Math.max(b === harborPost ? 44 : b === citadelPost ? 34 : Math.hypot(b.width,b.depth)/2,
      ...people.flatMap(p => p.route?.map(([x,z]) => Math.hypot(x,z)) ?? [])) }
  })
  const cameraRooms = new Map(rooms.map(room=>[room.b.id,room] as const))
  const hall = rooms.find(r=>r.b.id==='astohan-stormberg-palace-0')
  const hallView = hall && await attachTownHall(hall.group)
  const distant = crowdLod(scene, rooms.reduce((sum,r) => sum+r.people.length,0))
  // Два постоянных источника у ближайшего входа. Состав света в шейдере не меняется.
  const hearth = new T.PointLight(0xffb360, 0, 10, 1.65)
  const glow = new T.PointLight(0xffcd86, 0, 9, 1.65)
  scene.add(hearth, glow)
  let admittedToKeep = false
  let time = 0, visibleCount = 0, walkingCount = 0

  // Шаблон хранит геометрию, одежду и исходные клипы. У каждого прохожего
  // собственные кости и часы. Смена улицы не уничтожает материалы соседей.
  const preview = new T.Group()
  const preparation = renderer && batches.warmup(preview,rooms
    .filter(r=>r.group.userData.market && r.b!==citadelRoom)
    .flatMap(r=>[r.yard,r.furniture]))
  const templates = new Map<string,Promise<{actor:ActorModel; clips:T.AnimationClip[]}>>()
  for (const {people} of rooms) for (const p of people) {
    const input = residentActor(p.info.speaker!.id,p.info.name,p.info.speaker!.outfit??p.role)
    p.key = astohanNpcStyle(input) ? input.id : input.archetype!
    if (templates.has(p.key)) continue
    const loader = new GLTFLoader()
    const clips:T.AnimationClip[] = []
    loader.register(() => ({
      name:'StreetMotion',
      afterRoot(gltf) { clips.push(...gltf.animations); return null },
    }))
    templates.set(p.key,createActorModel(input,{manifest,height:1.74,loader}).then(actor => ({actor,clips})))
  }
  const sources = new Map(await Promise.all([...templates].map(async ([key,pending]) => [key,await pending] as const)))
  // Считаем границы один раз на костюм. Иначе при первом появлении каждого
  // прохожего Three.js заново применяет скиннинг ко всем вершинам на CPU.
  for (const {actor} of sources.values()) {
    actor.updateMatrixWorld(true)
    actor.traverseVisible(node=>{
      if (node instanceof T.SkinnedMesh) {
        node.computeBoundingSphere()
        node.boundingSphere!.radius += .55
      }
    })
  }
  for (const {people} of rooms) for (const p of people) {
    if (p.outside) distant.prepare(p.key,sources.get(p.key)!.actor)
  }

  // Первый поворот не должен синхронно загружать изображения всех костюмов за спиной.
  if (renderer) {
    await preparation
    // Для предмета в руке и той же модели в обстановке нужны две программы.
    // Инстансы уже собраны в preview. Компилируем их для цели первого кадра,
    // пока герой ещё не подошёл к порогу видимости мебели.
    const mug=await cachedModel('mug').catch(()=>undefined)
    const previous=renderer.getRenderTarget()
    const target=occlusion ? new T.WebGLRenderTarget(1,1) : null
    const camera=new T.PerspectiveCamera()
    try {
      renderer.setRenderTarget(target)
      renderer.compile(preview,camera,scene)
      if (mug) renderer.compile(mug,camera,scene)
    } finally {
      renderer.setRenderTarget(previous)
      target?.dispose()
    }
    for (const {actor} of sources.values()) preview.add(actor)
    const textures = new Set<T.Texture>()
    preview.traverseVisible(node=>{
      if (!(node instanceof T.Mesh)) return
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        for (const value of Object.values(material)) if (value instanceof T.Texture) textures.add(value)
      }
    })
    for (const texture of textures) renderer.initTexture(texture)
    preview.clear()
  }

  function spawn(p:Person) {
    const {actor:source,clips} = sources.get(p.key)!
    if (source.source==='procedural') {
      p.actor = createProceduralActorModel(residentActor(p.info.speaker!.id,p.info.name,p.info.speaker!.outfit??p.role),manifest,1.74)
      p.actor.rotation.y = p.yaw
      return
    }
    const actor = clone(source) as Figure
    const gait = residentGait(p.info.speaker!.id, p.role)
    if (p.activity) p.pose=bindActivity(actor,p.activity,cachedModel)
    const mixer = new T.AnimationMixer(actor)
    const find = (pose:'idle'|'walk') => clips.find(clip => {
      const info=actorClipInfo(clip.name)
      return info?.pose===pose && !info.style
    })
    const idle = find('idle'), walk = find('walk')
    let current:T.AnimationAction|undefined
    actor.setPose = pose => {
      const clip = pose==='walk' ? walk ?? idle : idle
      if (!clip || current?.getClip()===clip) return
      const next = mixer.clipAction(clip).reset().play()
      next.timeScale = pose === 'walk' ? gait.pace : 1
      next.time = gait.phase * clip.duration
      if (current) current.crossFadeTo(next,.18,false)
      current = next
    }
    actor.update = dt => { mixer.update(dt) }
    const shadows:T.Object3D[]=[]
    // SkeletonUtils.clone создаёт скелет на каждую деталь костюма. Если
    // кости и исходные привязки совпадают, достаточно одной текстуры костей
    // на жителя. Между разными жителями скелеты не разделяются.
    const rigs = new Map<T.Matrix4[],T.Skeleton>()
    actor.traverse(node=>{
      if(node.castShadow)shadows.push(node)
      if (!(node instanceof T.SkinnedMesh)) return
      const {bones,boneInverses} = node.skeleton
      const rig = rigs.get(boneInverses)
      if (!rig) rigs.set(boneInverses,node.skeleton)
      else if (bones.length===rig.bones.length && bones.every((bone,i)=>bone===rig.bones[i])) node.skeleton=rig
    })
    p.shadowCasters=shadows
    actor.rotation.y = p.pose && !p.shift?.travel ? p.pose.yaw : p.yaw
    p.actor = actor
  }

  let minute:number|undefined
  let outcome:ReturnType<typeof breadOutcome>
  let exchanges=mittlaydExchanges(780,undefined)
  const castById=new Map(rooms.flatMap(room=>room.people.map(p=>[p.info.speaker!.id,p] as const)))
  const watchRoles=new Set(['дозорный','дозорная','привратник','караульный','капитан портовой стражи'])
  function clearLine(from:WorldSpellPoint&{id?:string},to:WorldSpellPoint,retreat:boolean) {
    if(from.floor!==to.floor)return false
    const room=from.floor===1?innRoom:inside(from.x,from.z)
    if(!from.floor&&room!==inside(to.x,to.z))return false
    const local=room&&cameraRooms.get(room.id)
    if(local) {
      const {b,c,s,props}=local
      const x=from.x-b.x,z=from.z-b.z,u=to.x-b.x,v=to.z-b.z
      if(screened(props,x*c-z*s,x*s+z*c,{x:u*c-v*s,z:u*s+v*c}))return false
    }
    const n=Math.ceil(Math.hypot(to.x-from.x,to.z-from.z)/.1)
    for(let i=1;i<=n;i++) {
      const u=from.x+(to.x-from.x)*i/n,v=from.z+(to.z-from.z)*i/n
      const radius=retreat ? .28 : 0
      if(from.floor ? innWall(u,v,1,radius) : blocked(u,v,radius)||(!room&&inside(u,v)))return false
      if(retreat&&query(u,v,true,undefined,false,undefined,undefined,from.floor,from.id)===true)return false
    }
    return true
  }
  const reactions=streetReactions(center=>{
    const candidates:Bystander[]=[]
    for(const {b,people,c,s,group} of rooms) {
      if(!group.visible||(b===innRoom)!==(center.floor===1))continue
      for(const p of people) {
        if(!available(p)||!p.actor?.visible||!p.actor.parent)continue
        const {id}=p.info.speaker!
        candidates.push({id,x:b.x+p.x*c+p.z*s,z:b.z-p.x*s+p.z*c,floor:center.floor,
          guard:watchRoles.has(p.role),patrol:!!p.patrol})
      }
    }
    return candidates
  },clearLine)
  const present=(p:Person)=>!reactions.unavailable(p.info.speaker!.id)&&(available(p)||!!reactions.injury(p.info.speaker!.id))
  function update(x: number, z: number, dt: number, elevated = false, detailRange = 1, camera?: T.Camera, admitted=false, minuteOfDay=780, serverTimeMs?:PatrolTime,residentTime?:(id:string,time:PatrolTime)=>PatrolTime) {
    const [worldX,worldZ]=toWorld(x,z)
    // Обратное воспроизведение с текущего кадра не дёргает крышку при быстром закрытии.
    for (const {id,action} of lids) {
      const next = T.MathUtils.clamp(action.time + (id === openChestId ? dt : -dt), 0, action.getClip().duration)
      if (next === action.time) continue
      action.time = next
      action.getMixer().update(0)
    }
    const shadowPass = !renderer || renderer.shadowMap.enabled && (renderer.shadowMap.autoUpdate || renderer.shadowMap.needsUpdate)
    admittedToKeep = admitted
    visibleCount = walkingCount = 0
    distant.begin()
    const draw = (elevated ? 83 : 43)*detailRange
    const crowd = Math.min(elevated ? 80 : 48,(elevated ? 60 : 32)*detailRange)
    const horizon = elevated ? crowd : Math.max(crowd,Math.min(76,60*detailRange))
    if (camera) {
      pv.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      view.setFromProjectionMatrix(pv)
      shade.setFromProjectionMatrix(pv)
      // Запас под тень при наклоне солнца и под рельеф у края кадра.
      for (const plane of shade.planes) plane.constant += 5.5
    }
    const speaking = typeof document === 'undefined' ? undefined : document.body.dataset.speaking
    resetDoors()
    const result=breadOutcome(getBread())
    if (minute!==minuteOfDay || outcome!==result) {
      outcome=result
      exchanges=mittlaydExchanges(minuteOfDay,outcome)
      for (const {people,b,reach,group} of rooms) {
        if (b.placeId==='astohan-willow-ford') willowGreetings(people,minuteOfDay)
        if (b.placeId==='astohan-mittlayd') mittlaydGreetings(b.name,people,minuteOfDay,outcome)
        if (minute===minuteOfDay) continue
        const animate=serverTimeMs===undefined && minute!==undefined && Math.hypot(worldX-group.position.x,worldZ-group.position.z)<horizon+reach
        for (const p of people) if (p.shift) changeShift(p,minuteOfDay,animate)
      }
      minute=minuteOfDay
    }
    time += dt
    reactions.expire(time)
    const floor=getFloor()
    let closest = 6
    glow.intensity = hearth.intensity = 0
    for (const room of rooms) {
      const { b, group, furniture, people, c, s } = room
      const dx = x - b.x, dz = z - b.z
      const origin=group.position
      const dist = Math.hypot(worldX-origin.x,worldZ-origin.z) - room.reach
      if (dist >= Math.max(draw,horizon)+12 && !group.visible) continue
      batches.preload(room.yard)
      // Three.js обходит даже невидимое поддерево при обновлении матриц.
      if (dist >= draw) group.removeFromParent()
      else if (!group.visible) scene.add(group)
      group.visible = dist < draw
      const lx = dx * c - dz * s, lz = dx * s + dz * c
      const gap = Math.max(0, Math.abs(lx) - b.width / 2, Math.abs(lz) - b.depth / 2)
      if (group.visible) batches.show(room.yard, camera ? shade : undefined)
      // Сверху обстановку закрывает крыша. У входа оставляем тот же запас,
      // с которым createBuildings снимает перекрытие над героем.
      const otherFloor=b===innRoom ? floor===0 : floor===1 && b===groundInn
      const concealed=otherFloor || b===citadelRoom&&(!admitted||gap>4)
      const covered = concealed || elevated && gap > .5
      if (room===hall) hallView?.(gap < 7 && !covered, camera?.position)
      if (gap < 16 && !concealed) batches.preload(furniture)
      if (gap < 7 && !covered) batches.show(furniture, camera ? view : undefined)
      if (!concealed && 'model' in b && gap < closest) {
        closest = gap
        const power = 1 - T.MathUtils.smoothstep(gap, 0, 6)
        const offset = b.width * .23
        const depth = b.depth * .19
        hearth.position.set(origin.x - offset*c - depth*s, b.y + 2.35, origin.z + offset*s - depth*c)
        glow.position.set(origin.x + offset*c + depth*s, b.y + 2.35, origin.z - offset*s + depth*c)
        hearth.intensity = (13 + .55 * Math.sin(time * 6.7)) * power
        glow.intensity = 10 * power
        if(b===citadelRoom){
          hearth.position.set(origin.x-4,b.y+2.6,origin.z-4)
          glow.position.set(origin.x+4,b.y+2.6,origin.z-4)
          hearth.intensity=23*power;glow.intensity=21*power
        }
      }
      for (const p of people) {
        const id=p.info.speaker!.id
        const reaction=reactions.pose(id,time)
        const travelling = !reaction && !!p.shift?.travel
        // Сменщик ждёт, пока предыдущий стражник освободит проход.
        if (!reaction && p.shift?.travel?.arriving && p.shift.hidden && p.route &&
            people.some(other=>other!==p && other.route===p.route && other.shift?.travel && !other.shift.hidden)) continue
        const moving = travelling && commute(p,b,dt)
        if (reactions.hidden(id)||(!reaction&&p.shift?.hidden)) {
          p.active=false
          if (p.actor) {
            p.actor.visible=false
            if (p.actor.parent) p.actor.removeFromParent()
          }
          continue
        }
        const wound=reactions.injury(id)
        const movingOnPatrol = !wound && serverTimeMs!==undefined && p.patrol && patrolStep(p,p.patrol,residentTime?.(id,serverTimeMs)??serverTimeMs)
        if(wound) {
          p.x=(wound.x-b.x)*c-(wound.z-b.z)*s
          p.z=(wound.x-b.x)*s+(wound.z-b.z)*c
        }
        const rx=reaction&&!reaction.patrol?(reaction.x-b.x)*c-(reaction.z-b.z)*s:undefined
        const rz=reaction&&!reaction.patrol?(reaction.x-b.x)*s+(reaction.z-b.z)*c:undefined
        const d = Math.hypot(lx - (rx??p.x), lz - (rz??p.z))
        const visible = !concealed && (p.outside ? d < horizon : gap < 7 && !covered)
        p.active = visible
        if (!p.actor && !concealed && (p.outside ? d < horizon + 10 : gap < 13)) spawn(p)
        const a = p.actor
        if (!a) continue
        a.visible = visible && speaking !== p.info.speaker?.id
        if (!visible) { if (a.parent) a.removeFromParent(); continue }
        const looking = !reaction && !travelling && (speaking === p.info.speaker!.id || (d < 2.8 && (!('model' in b) || p.outside === (gap > 0))))
        if (!looking && !travelling) p.phase += dt
        const walking = reaction&&!reaction.patrol ? reaction.walking : travelling ? moving : serverTimeMs!==undefined ? !!movingOnPatrol : !looking && !!p.route && walkStreet(p, p.phase)
        const river=b.placeId==='astohan-mittlayd'
        const greeting=river && mittlaydAttention(p,looking,speaking===p.info.speaker!.id,time)
        const working=!river || (mittlaydWorking(p,minuteOfDay) && (!greeting || p.activity?.seated))
        const busy = !reaction && !travelling && !walking && working ? p.pose : undefined
        const toward = looking ? Math.atan2(lx - p.x, lz - p.z) : p.yaw
        let yaw = reaction?.yaw!==undefined ? reaction.yaw-b.yaw : p.outside ? toward : busy?.yaw ?? toward
        if (!busy) p.pose?.reset()
        const ax=rx??p.x,az=rz??p.z
        if(reaction?.watch) {
          const u=reaction.watch.x-b.x,v=reaction.watch.z-b.z
          const glance=Math.atan2(u*c-v*s-ax,u*s+v*c-az)-yaw
          yaw+=T.MathUtils.clamp(Math.atan2(Math.sin(glance),Math.cos(glance)),-.65,.65)*reaction.tension
        }
        a.position.x = ax
        a.position.z = az
        if(p.outside||reaction) a.position.y=(p.outside ? heightAt(b.x+ax*c+az*s,b.z-ax*s+az*c)-b.y : 0)+(reaction?.lift??0)
        if(reaction||a.rotation.x) {
          a.rotation.order='YXZ'
          a.rotation.x=reaction ? reaction.pitch+reaction.tension*.105 : 0
        }
        const diff = yaw - a.rotation.y
        a.rotation.y += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-dt * 8))
        if (p.walking !== walking) { a.setPose(walking ? 'walk' : 'idle'); p.walking = walking }
        actorBounds.center.set(origin.x+ax*c+az*s,b.y+a.position.y+.9,origin.z-ax*s+az*c)
        const inView = a.visible && (!camera || view.intersectsSphere(actorBounds))
        if (inView) {
          visibleCount++
          if (walking) walkingCount++
        }
        const range = camera ? camera.position.distanceTo(actorBounds.center) : d
        // Прохожие за краем кадра нужны только при обновлении карты теней.
        // Дальняя группа не отбрасывает тени.
        const far = p.outside && (elevated ? range > 60 : d >= crowd || !group.visible)
        const render = inView || !far && a.visible && shadowPass && range < 42 && shade.intersectsSphere(actorBounds)
        if (render && far && !reaction) {
          if (a.parent) a.removeFromParent()
          const {x:wx,y:wy,z:wz} = actorBounds.center
          if (distant.show(p.key,walking,p.phase,wx,wy-.9,wz,b.yaw+a.rotation.y)) continue
        }
        if (render && !a.parent) group.add(a)
        if (!render && a.parent) a.removeFromParent()
        // Маршрут, поворот, разговор и столкновения считаются каждый кадр.
        // Вдали реже обновляем только кости и одежду, сохраняя темп ходьбы.
        p.elapsed = (p.elapsed ?? 0) + dt
        // При подъёме камеры расстояние от героя до прохожего уже не отражает размер в кадре.
        const shadows = range < 42
        if (p.shadowCasters?.length && p.shadowCasters[0].castShadow !== shadows) {
          for (const mesh of p.shadowCasters) mesh.castShadow = shadows
        }
        const fps = range > 38 ? (walking ? 12 : 5) : (walking ? 24 : 12)
        // Разные сдвиги не дают всем скелетам одновременно занимать один
        // и тот же кадр. Микшер получает всё прошедшее между отсчётами время.
        const tick = time * fps + p.offset
        if (render && (range < 14 || p.elapsed >= .25 || Math.floor(tick) !== Math.floor(tick-dt*fps))) {
          p.pose?.reset()
          if(!reaction?.still)a.update(p.elapsed)
          if (busy && Math.cos(yaw-a.rotation.y)>.995) {
            const glance=looking ? Math.atan2(Math.sin(toward-yaw),Math.cos(toward-yaw)) : 0
            busy.apply(time*(.91+.18*p.offset) + p.offset*7.5, T.MathUtils.clamp(glance,-1,1))
          }
          p.elapsed = 0
        } else if (!render) p.elapsed = Math.min(.25,p.elapsed)
      }
    }
    distant.flush()
    batches.flush()
  }

  function query(x: number, z: number, collision: boolean, all?: Array<{distance:number,info:Interaction}>, jumping=false, previousX?:number, previousZ?:number, floor:0|1=getFloor(),ignoreResident?:string) {
    let best = 2.6, interaction: Interaction | undefined
    for (const { b, c, s, props, people, street, reach } of rooms) {
      if ((b===innRoom)!==(floor===1)) continue
      const dx = x - b.x, dz = z - b.z
      if (Math.abs(dx) > reach + 16 || Math.abs(dz) > reach + 16) continue
      const lx = dx*c - dz*s, lz = dx*s + dz*c
      const inside = Math.abs(lx) < b.width / 2 && Math.abs(lz) < b.depth / 2
      const partitions = inside && (b===innRoom || b===groundInn)
      const hidden=(p:Prop|Person)=>partitions && (screened(props,lx,lz,p) ||
        b===innRoom && behindInnWall(x,z,b.x+p.x*c+p.z*s,b.z-p.x*s+p.z*c))
      // Препятствия двора уже учтены в геометрии цитадели, включая высоту декора.
      for (const p of inside ? props : b === citadelPost ? [] : street) {
        const u = Math.abs(lx - p.x), v = Math.abs(lz - p.z)
        if (collision) {
          if ((inside && p.y > 0) || (jumping && p.h <= .45)) continue
          const [w, d] = p.turn % 2 ? [p.d, p.w] : [p.w, p.d]
          if (Math.hypot(Math.max(0, u - w / 2), Math.max(0, v - d / 2)) >= .29) continue
          if (!jumping && p.relocated && previousX !== undefined && previousZ !== undefined) {
            const a = previousX-b.x, h = previousZ-b.z
            if (exitsRelocated(a*c-h*s-p.x, a*s+h*c-p.z, lx-p.x, lz-p.z, w, d)) continue
          }
          return true
        } else if (p.info) {
          const distance = Math.hypot(u, v)
          if(distance>=2.6 || (p.info.chestId && distance>1.8) || hidden(p)) continue
          all?.push({distance,info:p.info})
          if (distance < best) { interaction = p.info; best = distance }
        }
      }
      for (const p of people) {
        if (inside === p.outside || !present(p) || p.info.speaker!.id===ignoreResident) continue
        const distance = Math.hypot(lx - p.x, lz - p.z)
        if (collision) {
          if (distance < .61) return true
          continue
        }
        if (distance>=2.6 || hidden(p)) continue
        all?.push({distance,info:p.info})
        if (distance < best) { interaction = p.info; best = distance }
      }
    }
    return interaction
  }
  return {
    update,
    hearthAt(id:string){
      const room=cameraRooms.get(id)
      const fire=room?.props.find(p=>p.key==='sk_hearth_fire'||p.key==='copper_hearth'||p.key==='sk_fireplace')
      if(!room||!fire)return
      const {group,c,s}=room
      return {x:group.position.x+fire.x*c+fire.z*s,z:group.position.z-fire.x*s+fire.z*c}
    },
    clearLine,
    observers(x:number,z:number) {
      const floor=getFloor(), room=floor===1?innRoom:inside(x,z)
      const result:(WorldSpellPoint & {yaw:number; patrol:boolean})[]=[]
      for (const {b,group,people,c,s} of rooms) {
        if(!group.visible || (b===innRoom)!==(floor===1))continue
        for(const p of people){
          const a=p.actor
          if(!a?.visible||!a.parent?.visible||!present(p)||p.outside===!!room||reactions.hidden(p.info.speaker!.id))continue
          const u=b.x+a.position.x*c+a.position.z*s,v=b.z-a.position.x*s+a.position.z*c
          if(Math.hypot(u-x,v-z)>16||!clearLine({x,z,floor},{x:u,z:v,floor},false))continue
          result.push({x:u,z:v,floor,yaw:b.yaw+a.rotation.y,patrol:!!p.patrol})
        }
      }
      return result
    },
    syncStreet(residents:GameState['worldResidents'],events:BattleEvent[],combat:WorldCombat|null,impact?:StreetImpact,unavailable?:string[]) {
      const ids=combat?.actors.flatMap(a=>a.residentId?[a.residentId]:[])??[]
      reactions.sync(residents,events,ids,time,globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
        combat?{...combat.center,floor:combat.center.floor??0}:undefined,impact,unavailable)
    },
    residentUnavailable:reactions.unavailable,
    onPatrol:(id:string)=>!!castById.get(id)?.patrol,
    refreshPatrol(id:string,stamp:PatrolTime){
      const p=castById.get(id)
      if(p?.patrol&&!reactions.injury(id)&&present(p))patrolStep(p,p.patrol,stamp)
    },
    residentImpact(id:string) { return reactions.pose(id,time) },
    residentModel(id:string) {
      const p=castById.get(id)
      if(p)return residentActor(id,p.info.name,p.info.speaker!.outfit??p.role)
    },
    pickResident(x:number,z:number,ray:T.Ray) {
      const bottom=new T.Vector3(),top=new T.Vector3(),hit=new T.Vector3()
      let nearest=Infinity,chosen:{id:string;name:string;x:number;y:number;z:number}|undefined
      const floor=getFloor(),room=floor===1?innRoom:inside(x,z)
      for(const [id,p] of castById) {
        const a=p.actor
        if(!a?.visible||!a.parent?.visible||!present(p)||p.outside===!!room)continue
        bottom.setFromMatrixPosition(a.matrixWorld)
        bottom.y+=.25
        top.copy(bottom).y+=1.29
        if(ray.distanceSqToSegment(bottom,top,hit)>.38**2)continue
        const distance=hit.distanceToSquared(ray.origin)
        if(distance>=nearest)continue
        const [px,pz]=toAtlas(bottom.x,bottom.z)
        if(!clearLine({x,z,floor},{x:px,z:pz,floor},false))continue
        if(id.startsWith(innRoom.id+'-resident-')!==(floor===1))continue
        nearest=distance
        chosen={id,name:p.info.name,x:px,y:bottom.y-.25,z:pz}
      }
      return chosen
    },
    openChest(id: string | undefined) { openChestId = id },
    crowdStats: () => ({ visible: visibleCount, walking: walkingCount }),
    highlights(x:number,z:number): Highlight[] {
      const room = getFloor()===1 ? innRoom : inside(x,z)
      const result: Highlight[] = []
      if (room === citadelRoom && !admittedToKeep) return result
      for (const {b,group,c,s,people,street,props,reach} of rooms) {
        if (b===innRoom && room!==innRoom || !group.visible || (room && b !== room) || Math.hypot(x-b.x,z-b.z)>reach+16) continue
        const local = room ? props : street
        const add = (p:Person|Prop, height:number, kind:Highlight['kind']) => {
          if (!p.info) return
          const px = b.x+p.x*c+p.z*s, pz = b.z-p.x*s+p.z*c
          const dx = px-x, dz = pz-z, distance = Math.hypot(dx,dz)
          if (distance > 13) return
          if (room && screened(local,(x-b.x)*c-(z-b.z)*s,(x-b.x)*s+(z-b.z)*c,p))return
          if (b===innRoom && behindInnWall(x,z,px,pz))return
          // Стены и перегородки отсекают подписи даже при поднятой камере.
          for (let d=.12;d<distance-.08;d+=.12) {
            const u=x+dx*d/distance, v=z+dz*d/distance
            if (blocked(u,v,0) || (!room && inside(u,v))) return
          }
          result.push({x:px,y:b.y+height,z:pz,name:p.info.name,kind,id:p.info.speaker?.id})
        }
        for (const p of people) {
          if (p.outside === !!room || !present(p) || !p.actor?.visible || !p.actor.parent) continue
          add(p,p.actor.position.y+2.01,'npc')
        }
        for (const p of local) if (p.info) add(p,p.y+p.h+.18,'prop')
      }
      return result
    },
    speakers(x: number, z: number) {
      const result: { x: number; y: number; z: number; name: string; alarm?:string; exchanges?:typeof exchanges; call?:ReturnType<typeof mittlaydCall> }[] = []
      const floor=getFloor()
      for(const {b,group,people,c,s} of rooms) {
        if(!group.visible||(b===innRoom)!==(floor===1))continue
        for(const p of people) {
          if(!p.actor?.visible||!p.actor.parent||reactions.hidden(p.info.speaker!.id))continue
          const pose=reactions.pose(p.info.speaker!.id,time)
          if(!pose?.cry)continue
          const a=p.actor.position
          const at={x:b.x+a.x*c+a.z*s,z:b.z-a.x*s+a.z*c,floor}
          if(Math.hypot(at.x-x,at.z-z)>23||!clearLine({x,z,floor},at,false))continue
          if(pose.watch&&!clearLine(pose.watch,at,false))continue
          result.push({name:p.info.name,x:at.x,z:at.z,y:b.y+a.y+1.74,alarm:pose.cry})
        }
      }
      if(result.length||reactions.quiet({x,z,floor}))return result
      if (floor===1 || inside(x,z)) {
        for(const p of this.highlights(x,z))if(p.kind==='npc'&&!reactions.quiet({x:p.x,z:p.z,floor}))result.push({x:p.x,y:p.y-.27,z:p.z,name:p.name,exchanges})
        return result
      }
      for (const { b, group, people, c, s } of rooms) {
        if (!group.visible) continue
        for (const p of people) {
          if (!p.outside || !present(p) || !p.active || !p.actor?.visible) continue
          const px = b.x + p.x*c + p.z*s, pz = b.z - p.x*s + p.z*c
          const dx = px - x, dz = pz - z
          const distance = Math.hypot(dx, dz)
          if (distance > 23 || reactions.quiet({x:px,z:pz,floor})) continue
          // Стена между героем и собеседником скрывает уличную реплику.
          let clear = true
          for (let d = .4; d < distance; d += .4) {
            if (blocked(x + dx*d/distance, z + dz*d/distance, 0)) { clear = false; break }
          }
          if (!clear) continue
          const call=b.placeId==='astohan-mittlayd' && distance<4
            ? mittlaydCall(b.name,p,minute ?? 780,outcome) : undefined
          result.push({ x: px, y: b.y + p.actor.position.y + 1.74, z: pz, name: p.info.name, call })
        }
      }
      return result
    },
    blocked(x:number,z:number,jumping=false,previousX?:number,previousZ?:number,targetFloor:0|1=getFloor()) {
      if (innBlocked(x,z,targetFloor,.29,previousX,previousZ)) return true
      return targetFloor===0 && query(x,z,true,undefined,jumping,previousX,previousZ,targetFloor)===true
    },
    furnitureInView(id:string,x:number,z:number,height:number,r:number){
      const room=cameraRooms.get(id)
      if(!room)return false
      const {b,c,s,props}=room,u=x-b.x,v=z-b.z
      return props.some(p=>p.h>=1.55 && height<=p.y+p.h+r && height>=p.y-r &&
        Math.abs(u*c-v*s-p.x)<(p.turn%2?p.d:p.w)/2+r &&
        Math.abs(u*s+v*c-p.z)<(p.turn%2?p.w:p.d)/2+r)
    },
    pedestrianAt(x:number,z:number){
      if(getFloor()===1)return false
      return rooms.some(({b,c,s,people,reach})=>{
        const u=x-b.x,v=z-b.z
        return Math.abs(u)<=reach+1&&Math.abs(v)<=reach+1&&people.some(p=>p.outside&&present(p)&&Math.hypot(u*c-v*s-p.x,u*s+v*c-p.z)<.61)
      })
    },
    avoid(x:number,z:number,dx:number,dz:number):[number,number]|undefined {
      if(getFloor()===1)return
      for(const {b,c,s,people,reach} of rooms){
        if(Math.abs(x-b.x)>reach+1||Math.abs(z-b.z)>reach+1)continue
        for(const p of people){
          if(!p.outside||!present(p))continue
          const a=x-b.x-p.x*c-p.z*s,h=z-b.z+p.x*s-p.z*c
          if(Math.hypot(a+dx,h+dz)>=.61)continue
          const k=Math.hypot(dx,dz)/Math.max(.01,Math.hypot(a,h))
          const t=dx*h-dz*a>0?1:-1
          return [t*h*k,-t*a*k]
        }
      }
    },
    interactions(x:number,z:number){
      const all:Array<{distance:number,info:Interaction}>=[]
      query(x,z,false,all)
      return all.sort((a,b)=>a.distance-b.distance).map(p=>p.info)
    },
    nearby(x: number, z: number) {
      const value = query(x, z, false)
      return value === true ? undefined : value
    },
  }
}
