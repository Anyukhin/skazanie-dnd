// Виртуальные экспорты этого модуля предоставляет city-model-audit.mjs.
import * as T from 'three'
import { buildings,createBuildings } from './buildings.ts'
import { facadeName } from './facades.ts'
import { streets,streetCast } from './interiors-streets.ts'
import { furnish } from './interiors-layout.ts'
import { model } from './interiors.ts'
import { refinedPropUrl } from './city-props.ts'
import { worldLoader } from './world-loader.ts'
import { applySurface } from './prop-surface.ts'
import { heightAt } from './terrain.ts'
import { gear,placedCargo,placedSpans,moorings } from './harbor.ts'
import { stores,ships } from './harbor-plan.ts'
import { harborPost,harborCast } from './harbor-life.ts'
import { warehouseRooms,furnishWarehouse } from './warehouse-room.ts'
import { citadelRoom,furnishCitadel } from './citadel-room.ts'
import { citadelYard } from './citadel-yard.ts'
import { walls,towers,gates } from './citadel.ts'
import { placements } from './city-torches.ts'
import { citadelPost,passersBy,streetOutfit } from './street-residents.ts'
import { eveningCast } from './resident-schedule.ts'
import { residentActor } from './resident-actor.ts'
import { astohanNpcStyle } from '../../src/astohan-npc-figures.ts'
import { createActorModel,loadActorModelManifest } from '../../src/actor-models.ts'
import { landscape,meadow,columns,patchSize } from './vegetation.ts'
import {northernMid} from './northern-trees.ts'
import { models,variant,simplified } from './vegetation-models.ts'

const city='astohan-stormberg'
const pretty={props:'Обстановка',architecture:'Архитектура',residents:'Жители',harbor:'Порт',nature:'Растительность и камни'}
const sourcePath=url=>decodeURI(new URL(url,location.href).pathname).replace(/^\/public\//,'/')
const baseProp=key=>'/assets/'+(/^(sk_|detail_|extra_|kenney_|map_table|fishing_crates|fruit_cart)/.test(key)
  ? 'styles/stylized/props/' : 'models/environment/quaternius/')+key+'.glb'

export async function collect(){
  const loader=worldLoader()
  const load=async (url,finish=true)=>{
    const {scene}=await loader.loadAsync(url)
    if(finish)scene.traverse(n=>{if(n.isMesh)for(const m of [n.material].flat())applySurface(m)})
    return scene
  }
  const registry=new Map(), people=[]
  function add(category,key,source,sample,count=1,place){
    const id=category+'/'+key
    if(!registry.has(id))registry.set(id,{category,key,source,id,sample,count:0,locations:{}})
    const item=registry.get(id)
    item.count+=count
    if(place)item.locations[place]=(item.locations[place]??0)+count
    return item
  }
  const town=new T.Scene()
  await createBuildings(town)
  const lots=streets(),manifest=await loadActorModelManifest()
  const rooms=[...buildings,harborPost,citadelPost,citadelRoom,...warehouseRooms]
  for(const [index,b] of rooms.entries()){
    if(b.placeId!==city)continue
    const base=index<buildings.length
    if(base||warehouseRooms.includes(b)){
      if(base)add('architecture',b.model+'Far','building-kit.glb',async()=>{
        const far=town.getObjectByName('Realm_'+b.model+'Far').clone()
        far.matrixAutoUpdate=true
        far.position.set(0,0,0)
        far.rotation.set(0,0,0)
        return far
      },1,b.name)
      const style=b.model+'/'+(base?facadeName(b):'HallWall0')
      add('architecture',style,'building-kit.glb',async()=>{
        const house=town.getObjectByName(b.name).clone()
        house.matrixAutoUpdate=true
        house.position.set(0,0,0)
        house.rotation.set(0,0,0)
        return house
      },1,b.name)
    }
    const {props,cast}=b===citadelRoom?furnishCitadel():warehouseRooms.includes(b)?furnishWarehouse(b)
      :base?furnish(b):{props:[],cast:b===citadelPost?passersBy(b):harborCast()}
    if(base)cast.push(...streetCast(b))
    const regular=cast.length
    cast.push(...eveningCast(b,cast))
    const yard=b===citadelPost?citadelYard(b,heightAt):lots[index]??[]
    for(const p of [...props,...yard]){
      const url=refinedPropUrl(p.key)
      const row=add('props',p.key,url?sourcePath(url):baseProp(p.key),async()=>{
        const t=await model(p.key)
        t.scale.multiply(new T.Vector3(p.w,p.h,p.d))
        return t
      },1,b.name)
      row.size??=[p.w,p.h,p.d]
      if(yard.includes(p))row.outside=(row.outside??0)+1
    }
    for(const [i,p] of cast.entries()){
      const id=b.id+'-resident-'+i
      const actor=residentActor(id,p.info.name,streetOutfit(p))
      const key=astohanNpcStyle(actor)?actor.id:actor.archetype
      people.push({id,name:p.info.name,place:b.name,key,evening:i>=regular})
      add('residents',key,'actor-models',async row=>{
        const npc=await createActorModel(actor,{manifest,height:1.74})
        npc.setPose('idle')
        npc.update(.016)
        row.source=npc.source+'/'+npc.modelKey
        return npc
      },1,b.name)
    }
  }
  function asset(category,name,url,count){
    return add(category,name,sourcePath(url),()=>load(url,category!=='nature'),count)
  }
  for(const [key,count] of [['keep',1],['gate',gates.length],['wall',walls.length],['tower',towers.length]]){
    const item=asset('architecture',key,'/tools/open-world/citadel/'+key+'.glb',count)
    if(key==='keep'){
      const model=item.sample
      item.sample=async()=>{
        const t=await model()
        t.children.forEach(n=>{if(n.name.startsWith('Hall'))n.visible=false})
        return t
      }
      add('architecture','HallFloor','citadel/keep.glb',async()=>{
        const t=await model()
        t.children.forEach(n=>{n.visible=['HallFloor','HallBack','HallWest','HallEast'].includes(n.name)})
        return t
      })
    }
  }
  asset('architecture','wall-torch','/tools/open-world/city-props/wall-torch.glb',placements().length)
  for(const key of ['Gate','BridgePier']){
    add('architecture',key,'building-kit.glb',async()=>town.getObjectByName('Realm_'+key).clone(),key==='Gate'?1:placedSpans.support)
  }
  for(const key of placedCargo)asset('harbor',key,gear[key].href,1)
  asset('harbor','rowboat','/tools/open-world/harbor-props/boat.glb',moorings.length)
  asset('harbor','deck','/tools/open-world/harbor-props/deck.glb',placedSpans.deck)
  asset('harbor','rack','/tools/open-world/harbor-props/rack.glb',stores.length*2)
  for(const ship of ships)asset('harbor',ship.model,'/tools/open-world/city-props/merchant-'+ship.model+'.glb',1)
  const forest=landscape()
  function plant(p){
    if(p.x<970||p.x>1270||p.z<82||p.z>297)return
    const key=variant(p)
    const file=models[key]
    const path=file.endsWith('.glb')?file:file+'.glb'
    const id='nature/'+key
    if(registry.has(id)){registry.get(id).count++;return}
    asset('nature',key,path,1)
  }
  for(const p of [...forest.cells.flat(),...forest.landmarks])plant(p)
  for(let i=Math.floor(970/patchSize);i<=Math.floor(1270/patchSize);i++){
    for(let j=Math.floor(82/patchSize);j<=Math.floor(297/patchSize);j++){
      for(const p of meadow(i+j*columns))plant(p)
    }
  }
  for(const [key,path] of Object.entries(northernMid))asset('nature',key+'-mid',path,0)
  for(const [key,path] of Object.entries(simplified))asset('nature',key+'-far',path,0)
  if(!placedSpans.deck||!placedCargo.length)throw new Error('В аудите не учтены причалы')
  const rows=[...registry.values()].sort((a,b)=>a.category.localeCompare(b.category)||b.count-a.count||a.key.localeCompare(b.key))
  return {index:()=>({rows:rows.map(({sample,...row})=>row),people}),sheet:studio(registry)}
}

function studio(registry){
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,alpha:true})
  const side=300, height=266
  renderer.setSize(side,height)
  renderer.toneMapping=T.ACESFilmicToneMapping
  renderer.toneMappingExposure=1.08
  const scene=new T.Scene()
  const key=new T.DirectionalLight(0xffe2b2,2.4)
  key.position.set(-42,55,30)
  scene.add(key,new T.HemisphereLight(0xfff5e4,0xd19b79,1.43))
  const camera=new T.OrthographicCamera(-1,1,1,-1,.01,800)
  return async ids=>{
    const page=document.createElement('canvas'),stats=[]
    page.width=side*6
    page.height=Math.ceil(ids.length/6)*330+62
    const ctx=page.getContext('2d',{willReadFrequently:true})
    ctx.fillStyle='#f0eadc'
    ctx.fillRect(0,0,page.width,page.height)
    ctx.fillStyle='#322e2b'
    ctx.font='bold 27px Georgia'
    ctx.fillText('Штормберг  /  '+pretty[registry.get(ids[0]).category],24,41)
    for(const [i,id] of ids.entries()){
      const row=registry.get(id)
      const item=await row.sample(row)
      // Отдельные поверхности догружают цвет после разбора GLB.
      const maps=new Set()
      item.traverse(n=>{if(n.isMesh)for(const m of [n.material].flat())if(m.map)maps.add(m.map)})
      for(let ticks=0;[...maps].some(m=>!m.image);ticks++){
        if(ticks>300)throw new Error('Не загружена текстура '+id)
        await new Promise(resolve=>requestAnimationFrame(resolve))
      }
      if (row.key.startsWith('kenney_town_banner_')) item.rotation.y=-Math.PI/2
      item.visible=true
      scene.add(item)
      item.updateMatrixWorld(true)
      const box=new T.Box3()
      item.traverseVisible(n=>{
        if(!n.isMesh)return
        if(n.isSkinnedMesh)n.computeBoundingBox()
        else n.geometry.computeBoundingBox()
        box.union((n.isSkinnedMesh?n.boundingBox:n.geometry.boundingBox).clone().applyMatrix4(n.matrixWorld))
      })
      const center=box.getCenter(new T.Vector3())
      const angle=row.category==='residents'?.11:row.category==='architecture'?.48:.35
      camera.position.copy(center).add(new T.Vector3(.38,angle,1).normalize().multiplyScalar(260))
      camera.lookAt(center)
      camera.updateMatrixWorld(true)
      const size=box.applyMatrix4(camera.matrixWorldInverse).getSize(new T.Vector3())
      const half=.56*Math.max(size.y,size.x*height/side)
      Object.assign(camera,{top:half,bottom:-half,left:-half*side/height,right:half*side/height})
      camera.updateProjectionMatrix()
      renderer.render(scene,camera)
      const x=i%6*side,y=62+Math.floor(i/6)*330
      ctx.clearRect(x,y,side,height)
      ctx.drawImage(renderer.domElement,x,y)
      const bytes=ctx.getImageData(x,y,side,height).data
      let visible=0
      for(let k=3;k<bytes.length;k+=4)if(bytes[k]>0)visible++
      ctx.globalCompositeOperation='destination-over'
      ctx.fillStyle='#f0eadc'
      ctx.fillRect(x,y,side,height)
      ctx.globalCompositeOperation='source-over'
      ctx.fillStyle='#292a27'
      ctx.font='bold 17px sans-serif'
      ctx.textAlign='center'
      ctx.fillText(row.key,x+side/2,y+height+17,side-18)
      ctx.fillStyle='#695b49'
      ctx.font='15px sans-serif'
      ctx.fillText((row.count?row.count+' шт.  ·  ':'')+renderer.info.render.triangles+' тр.',x+side/2,y+height+40)
      const stat={source:row.source,triangles:renderer.info.render.triangles,pixels:visible}
      stats.push(stat)
      scene.remove(item)
    }
    const mini=document.createElement('canvas')
    mini.width=page.width/2;mini.height=page.height/2
    mini.getContext('2d').drawImage(page,0,0,mini.width,mini.height)
    return {stats,png:page.toDataURL(),small:mini.toDataURL()}
  }
}
